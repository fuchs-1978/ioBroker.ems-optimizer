/*
 * Vehicle-Manager fuer drei Wallboxen.
 * Ladeentscheidungen verwenden ausschliesslich den qualifizierten EMS-SoC.
 * Externes socfrei bleibt ein optionaler Vergleichswert ohne Steuerwirkung.
 * Reiner Beobachter: keine Schreibzugriffe auf konfigurierte Geraeteobjekte.
 */

'use strict';

function vehicleSetting(wb, name, fallback) {
    return nativeConfig[`wb${wb}${name}`] ?? fallback;
}

function vehiclePriceActualState(id) {
    return typeof getActualState === 'function' ? getActualState(id) : getState(id);
}

function vehicleReportedSocSample(wb, now = Date.now()) {
    const state = vehiclePriceActualState(CFG.dp.wallboxSoc[wb]);
    return vehicleSocEstimator.reportedSocSample(state, now);
}

// Re-evaluate the fallback charge on every poll. Reserve ten minutes for
// starting and settling in addition to the charge window's 20% derating.
function canWaitForMorningReport(wb, now, previous, lower) {
    const floor = configuredVehicleMinimumSoc(wb);
    const deadline = nextDepartureTimestamp('06:00', now);
    if (!(previous >= floor && lower < floor && lower >= morningReserveSoc(wb, floor))
        || !wallboxConnectionSince(wb) || morningTripBlocksCoordination(wb, now)
        || deadline - now > 3600000) return false;
    const target = configuredVehicleTargetSoc(wb, floor);
    const window = wallboxChargeWindow(wb, now, lower, floor, deadline, target, 1);
    return window.hours > 0 && now + window.hours * 3600000 + 10 * 60000 < deadline;
}

function vehicleSocSample(wb, now = Date.now()) {
    // Callers may carry the start time of a cycle which has since refreshed
    // another SoC ledger. Always evaluate current cache contents at current time.
    now = Math.max(now, Date.now());
    const r = `${CFG.root}.Vehicles.Wallbox${wb}`;
    const capacityKWh = Number(vehicleSetting(wb, 'CapacityKWh', 0));
    const efficiencyPct = Number(vehicleSetting(wb, 'SocEfficiencyPct', 90));
    const signature = JSON.stringify([CFG.dp.wallboxSoc[wb], CFG.dp.wallboxSocEnergy[wb],
        CFG.dp.wallboxSocMeasuredAt[wb], capacityKWh, efficiencyPct]);
    const result = vehicleSocEstimator.estimateSoc({now, capacityKWh, efficiencyPct, signature,
        morningPacing: wallboxMorningEnabled(wb),
        canWaitForReport: (previous, lower) => canWaitForMorningReport(wb, now, previous, lower),
        useStateTimestamp: true, estimationEnabled: vehicleSetting(wb, 'SocEstimationEnabled', false) === true,
        reported: vehiclePriceActualState(CFG.dp.wallboxSoc[wb]),
        counter: vehiclePriceActualState(CFG.dp.wallboxSocEnergy[wb]),
        car: vehiclePriceActualState(CFG.dp.wallboxCar[wb]),
        measurementTime: vehiclePriceActualState(CFG.dp.wallboxSocMeasuredAt[wb]),
        measurementTimeConfigured: Boolean(CFG.dp.wallboxSocMeasuredAt[wb]),
        ledgerText: getState(`${r}.SocEstimateLedger_JSON`)?.val || ''});
    write(`${r}.SocEstimateLedger_JSON`, JSON.stringify(result.ledger));
    if (vehicleSetting(wb, 'SocEstimationEnabled', false) !== true) {
        write(`${r}.ReportedSoC_pct`, result.reported);
        write(`${r}.EstimatedSoC_pct`, null);
        write(`${r}.SocEstimateStatus`, 'disabled');
        return result;
    }
    write(`${r}.SoCCorrectionActive`, Boolean(result.ledger.manual || result.ledger.pendingManual?.connectedAt));
    if (result.manualCleared && getState(`${r}.SoCCorrection_pct`)?.val !== -1) {
        write(`${r}.SoCCorrection_pct`, -1);
        write(`${r}.SoCCorrectionStatus`, result.correctionStatus || 'Manuelle SoC-Korrektur aufgehoben: Fahrzeug abgesteckt');
    }
    if (result.correctionStatus) write(`${r}.SoCCorrectionStatus`, result.correctionStatus);
    if (result.automaticRecovery) write(`${r}.SoCCorrectionStatus`,
        'Fahrzeugquelle automatisch uebernommen: geaenderter SoC passt zur manuellen Ladefortschreibung (max. 1 Prozentpunkt Abweichung)');
    if (result.socWarning && getState(`${r}.SoCWarning`)?.val !== true)
        log(`Wallbox ${wb}: vehicle state of charge missing, invalid or inconsistent; check the vehicle app and SoCWarningText`, 'warn');
    write(`${r}.SoCWarning`, result.socWarning === true);
    write(`${r}.SoCWarningText`, result.socWarningText || '');
    write(`${r}.ReportedSoC_pct`, result.reported);
    write(`${r}.EstimatedSoC_pct`, result.valid && result.estimated ? Math.round(result.value * 100) / 100 : null);
    write(`${r}.SocEstimateStatus`, result.reason);
    return result;
}

function vehiclePriceSocSample(wb, now = Date.now(), soc = vehicleSocSample(wb, now)) {
    // Price accounting adds its own metered charging progress. Use the same
    // winning observation, before that progress, rather than an older raw
    // cloud percentage or an estimate which would count the charge twice.
    return soc.observation ? {valid: soc.valid, ...soc.observation} : vehicleReportedSocSample(wb, now);
}

function vehiclePriceSetting(wb, suffix, nativeSuffix, fallback) {
    const state = getState(`${CFG.root}.Config.Wallbox${wb}${suffix}`);
    return state ? state.val : vehicleSetting(wb, nativeSuffix, fallback);
}

// A manually entered no-SoC quota belongs to one observed plug session.
// Integrate unique *measured* AC-power samples, including PV charging. Neither
// a forecast rebuild nor an adapter restart may refill that quota. A long
// unobserved interval invalidates its accounting instead of guessing energy.
function updateVehiclePriceSession(wb, {socValid, gridEnergyKWh, departureTimestamp = 0,
    deadlineEnabled = false, capacityKWh, efficiency, now = Date.now()} = {}) {
    const r = `${CFG.root}.Vehicles.Wallbox${wb}`;
    const enabled = vehiclePriceSetting(wb, 'PriceChargingEnabled', 'PriceChargingEnabled', false) === true;
    const trip = datedWallboxTrip(wb);
    if (wallboxMorningEnabled(wb)) {
        departureTimestamp = wallboxDepartureAt(wb, now, trip);
        deadlineEnabled = departureTimestamp > 0;
    }
    const trackBooking = deadlineEnabled && activeWallboxTrip(trip, now)
        && (trip.allowGrid ?? vehicleSetting(wb, 'DeadlineTargetSocEnabled', false)) === true;
    let editableDeparture = deadlineEnabled && (wallboxReadinessEnabled(wb) || Boolean(trip));
    let departureTime = null;
    if (editableDeparture) {
        const configuredTime = String(getState(`${r}.DepartureTime`)?.val ?? '').trim().padStart(5, '0');
        // Use the input even before updateVehicles has published the new timestamp.
        departureTimestamp = wallboxDepartureAt(wb, now, trip);
        departureTime = trip ? trip.clock : departureTimestamp > 0 ? configuredTime : '';
    }
    const manualKWh = numericValue(vehiclePriceSetting(wb, 'PriceEnergy_kWh', 'PriceEnergyKWh', 0));
    const maximumCt = numericValue(vehiclePriceSetting(wb, 'PriceMax_ct_kWh', 'PriceMaxCt', 0));
    const horizonState = getState(`${CFG.root}.Config.PriceChargingHorizon_h`);
    const horizonH = numericValue(horizonState ? horizonState.val : nativeConfig.priceChargingHorizonH ?? 24);
    const present = getState(`${CFG.root}.Devices.Wallbox${wb}.Present`)?.val === true;
    const car = vehiclePriceActualState(CFG.dp.wallboxCar[wb]);
    const carValue = numericValue(car?.val), carTs = numericValue(car?.ts);
    // The car status is retained until it changes; an old timestamp alone is
    // no disconnect. Missing/invalid status must not renew a previous quota.
    const carValid = car?.ack === true && !car.q && [1, 2, 3, 4].includes(carValue)
        && carTs !== null && carTs > 0 && carTs <= now + 1000;
    const connected = carValid && [2, 3, 4].includes(carValue);
    const maxAgeMs = Math.max(5, Math.min(120,
        Number(nativeConfig.wallboxMeasurementMaxAgeS) || 30)) * 1000;
    const maxGapMs = maxAgeMs * 2;
    const sample = vehiclePriceActualState(CFG.dp.wallboxesKW[wb]);
    const rawPower = numericValue(sample?.val), sampleTs = numericValue(sample?.ts);
    const powerValid = sample?.ack === true && !sample.q && rawPower !== null && rawPower >= -0.02
        && sampleTs !== null && sampleTs > 0 && sampleTs <= now + 1000 && now - sampleTs <= maxAgeMs;
    const powerKW = powerValid ? Math.max(0, rawPower) : null;
    const socSample = vehiclePriceSocSample(wb, now);
    socValid = socValid === true && socSample.valid;
    // One persisted record is authoritative; separate diagnostics may be
    // written at different times and are never combined after a restart.
    const ledgerText = getState(`${r}.PriceSessionLedger_JSON`)?.val;
    let ledger = null, ledgerInvalid = false;
    if (ledgerText) {
        try {
            ledger = JSON.parse(ledgerText);
            if (!ledger || ledger.version !== 1) { ledger = null; ledgerInvalid = true; }
        } catch (_) { ledgerInvalid = true; }
    }
    const retained = suffix => ledger ? ledger[suffix] : getState(`${r}.${suffix}`)?.val;
    let sessionId = String(retained('PriceSessionId') || '');
    let startedAt = numericValue(retained('PriceSessionStartedAt')) ?? 0;
    let deadline = numericValue(retained('PriceDeadlineTimestamp')) ?? 0;
    let deadlineMode = String(retained('PriceDeadlineMode') || '');
    let fixedDepartureTime = typeof ledger?.departureTime === 'string' ? ledger.departureTime : null;
    if (!editableDeparture && deadlineEnabled && fixedDepartureTime?.includes('T')) {
        editableDeparture = true;
        departureTime = String(getState(`${r}.DepartureTime`)?.val ?? '').trim();
        departureTimestamp = wallboxDepartureAt(wb, now, trip);
    }
    let charged = numericValue(retained('PriceChargedEnergy_kWh')) ?? 0;
    let lastAt = numericValue(retained('PriceLastMeasurementAt')) ?? 0;
    let lastPower = numericValue(retained('PriceLastPower_kW')) ?? 0;
    let trackingValid = retained('PriceEnergyTrackingValid') !== false;
    let sessionConnected = retained('PriceSessionConnected') === true;
    let usesSoC = retained('PriceSessionUsesSoC') === true;
    let socSampleAt = numericValue(retained('PriceSoCSampleAt')) ?? 0;
    let socSamplePct = numericValue(retained('PriceSoCSample_pct')) ?? -1;
    let energyAtSoCSample = numericValue(retained('PriceEnergyAtSoCSample_kWh')) ?? 0;
    let status = '';

    if (carValid && !connected) sessionConnected = false;
    const needsSession = !sessionId || !sessionConnected;
    if (!ledgerInvalid && (enabled || trackBooking) && present && connected && needsSession && horizonH !== null && horizonH >= 6 && horizonH <= 48
        && (socValid || powerValid)) {
        // A first opt-in on an already plugged vehicle starts one baseline.
        // Subsequent disable/enable cycles keep this same energy record.
        startedAt = Math.max(now, startedAt + 1);
        sessionId = `${wb}:${startedAt}`;
        deadlineMode = deadlineEnabled ? 'departure' : 'flexible';
        deadline = deadlineEnabled
            ? departureTimestamp > now ? departureTimestamp : 0
            : now + 48 * 3600000;
        fixedDepartureTime = departureTime;
        charged = 0;
        lastAt = powerValid ? Math.max(startedAt, sampleTs) : 0;
        lastPower = powerValid ? powerKW : 0;
        trackingValid = powerValid;
        sessionConnected = true;
        usesSoC = false;
        socSampleAt = 0;
        socSamplePct = -1;
        energyAtSoCSample = 0;
    }

    if (!ledgerInvalid && sessionId) {
        if (!deadlineEnabled) {
            // Without an explicit departure, future PV gets the complete 48h
            // forecast. This is a rolling planning boundary, never a new plug
            // session or energy allowance. It also migrates alpha.25's implicit
            // fixed horizon without altering charged energy or SoC references.
            deadline = now + 48 * 3600000;
            deadlineMode = 'flexible';
            fixedDepartureTime = null;
        } else {
            // Preserve the absolute deadline across clock rollover and restarts.
            // A different configured time is an explicit edit of this session.
            const departureEdited = editableDeparture && (fixedDepartureTime !== null
                ? fixedDepartureTime !== departureTime
                // Older ledgers contain only the absolute deadline. Resolve
                // the configured clock on that date to distinguish an edit.
                : deadline > 0 && nextDepartureTimestamp(departureTime, deadline - 1) !== deadline);
            if (deadlineMode === 'flexible' || deadline <= 0 || departureEdited)
                deadline = departureTimestamp > now ? departureTimestamp : 0;
            deadlineMode = 'departure';
            if (editableDeparture) fixedDepartureTime = departureTime;
        }
    }

    const metadataValid = !ledgerInvalid && Boolean(sessionId) && startedAt > 0 && startedAt <= now + 1000
        && (deadline > startedAt || editableDeparture && deadline === 0) && Number.isFinite(charged) && charged >= 0;
    const previousMeasurementAt = lastAt, previousPower = lastPower, previousCharged = charged;
    if (metadataValid && sessionConnected) {
        if (powerValid && sampleTs > lastAt) {
            const elapsedMs = sampleTs - lastAt;
            if (lastAt > 0 && elapsedMs <= maxGapMs && trackingValid) {
                const energy = (lastPower + powerKW) / 2 * elapsedMs / 3600000;
                if (Number.isFinite(energy) && energy >= 0 && Number.isFinite(charged + energy)) charged += energy;
                else trackingValid = false;
            } else trackingValid = false;
            lastAt = sampleTs;
            lastPower = powerKW;
        } else if (lastAt > 0 && now - lastAt > maxGapMs) trackingValid = false;
    }

    if (metadataValid && sessionConnected && socValid) {
        usesSoC = true;
        const newSample = socSample.timestamp > socSampleAt
            || socSample.timestamp === socSampleAt && socSample.value !== socSamplePct;
        if (newSample) {
            // An unchanged app poll does not erase continuous metered progress.
            const reanchor = !editableDeparture || socSample.value !== socSamplePct || !trackingValid;
            if (reanchor && socSample.timestamp >= lastAt) {
                energyAtSoCSample = charged;
                // A genuinely fresh SoC sample accounts for energy during a
                // prior telemetry gap. It may re-establish a known-SoC ledger.
                if (powerValid) {
                    trackingValid = true;
                    lastAt = Math.max(startedAt, sampleTs);
                    lastPower = powerKW;
                }
            } else if (reanchor && trackingValid && previousMeasurementAt > 0
                && socSample.timestamp >= previousMeasurementAt && lastAt > previousMeasurementAt) {
                const fraction = (socSample.timestamp - previousMeasurementAt) / (lastAt - previousMeasurementAt);
                const powerAtSoc = previousPower + (lastPower - previousPower) * fraction;
                energyAtSoCSample = previousCharged + (previousPower + powerAtSoc) / 2
                    * (socSample.timestamp - previousMeasurementAt) / 3600000;
            }
            // A late SoC message older than the previous power sample cannot
            // erase already observed charging; retain the conservative reference.
            socSampleAt = socSample.timestamp;
            socSamplePct = socSample.value;
        }
    }

    const chargedSinceSocSample = Math.max(0, charged - energyAtSoCSample);
    const socAccounted = socValid && socSample.timestamp >= socSampleAt;
    const remaining = metadataValid && sessionConnected
        ? socValid && Number.isFinite(gridEnergyKWh)
            ? Math.max(0, gridEnergyKWh - chargedSinceSocSample)
            : !usesSoC && manualKWh !== null && manualKWh > 0 ? Math.max(0, manualKWh - charged) : 0
        : 0;
    const sessionTrackingValid = (enabled || trackBooking) && present && connected && metadataValid && sessionConnected
        && trackingValid && powerValid;
    let valid = enabled && sessionTrackingValid && deadline > now
        && horizonH !== null && horizonH >= 6 && horizonH <= 48
        && (socAccounted || !usesSoC && manualKWh !== null && manualKWh > 0);
    // The same measured energy that reduces the target budget also covers the
    // minimum. An active SoC estimator already accounts for charge and overrides.
    const readinessSocPct = editableDeparture && sessionTrackingValid && socAccounted
        && energyAtSoCSample >= 0 && energyAtSoCSample <= charged
        && vehicleSetting(wb, 'SocEstimationEnabled', false) !== true
        && Number.isFinite(capacityKWh) && capacityKWh > 0 && Number.isFinite(efficiency) && efficiency > 0
        ? Math.min(100, socSample.value + chargedSinceSocSample * efficiency / capacityKWh * 100) : null;
    if (!enabled) status = 'Preisladung deaktiviert; bestehende Sitzung bleibt erhalten';
    else if (!present) status = 'Wallbox deaktiviert';
    else if (!carValid) status = 'Fahrzeugstatus fehlt/ungueltig; keine Preisladung';
    else if (!connected) status = 'Fahrzeug abgesteckt; naechster Anschluss startet neue Sitzung';
    else if (horizonH === null || horizonH < 6 || horizonH > 48) status = 'Preis-Ladehorizont ungueltig (6 bis 48 Stunden)';
    else if (deadlineEnabled && deadline <= 0) status = 'Aktivierte Abfahrt fehlt/ungueltig; keine Preisladung';
    else if (!metadataValid) status = !socValid && !powerValid
        ? 'Warte auf frische Leistungsmessung fuer neue Preisladesitzung'
        : 'Preisladesitzung fehlt/ungueltig';
    else if (deadline <= now) status = `Preisladefrist abgelaufen; ${remaining.toFixed(3)} kWh offen`;
    else if (usesSoC && !socValid) status = 'SoC dieser Sitzung fehlt/veraltet; kein Wechsel auf manuelles Energiebudget';
    else if (socValid && socSample.timestamp < socSampleAt) status = 'SoC-Rueckmeldung ist aelter als der bestaetigte Sitzungsstand';
    else if (!socValid && !(manualKWh > 0)) status = 'Kein SoC und kein manuelles AC-Energiebudget';
    else if (!trackingValid) status = usesSoC
        ? 'Energieaufzeichnung hat eine Luecke; warte auf frischen SoC und Leistung'
        : 'Energieaufzeichnung hat eine Luecke; Preisladung bis erneutem Anstecken gesperrt';
    else if (!powerValid) status = 'Leistungsmessung fehlt/veraltet; keine Preisladung';
    else if (remaining <= 0) status = socValid ? 'Ziel-SoC erreicht' : 'Manuelles AC-Energiebudget dieser Sitzung verbraucht';
    else status = `${socValid ? 'SoC-Ziel' : 'Manuelles AC-Budget'}: ${remaining.toFixed(3)} kWh fuer Preisplanung offen`;
    if (maximumCt === null) { valid = false; status = 'Preisgrenze ungueltig'; }
    const nextLedger = {PriceSessionId: sessionId, PriceSessionStartedAt: startedAt,
        PriceChargedEnergy_kWh: charged, PriceRemainingEnergy_kWh: remaining, PriceDeadlineTimestamp: deadline,
        PriceDeadlineMode: deadlineMode,
        PriceLastMeasurementAt: lastAt, PriceLastPower_kW: lastPower, PriceEnergyTrackingValid: trackingValid,
        PriceSessionUsesSoC: usesSoC, PriceSoCSampleAt: socSampleAt, PriceSoCSample_pct: socSamplePct,
        PriceEnergyAtSoCSample_kWh: energyAtSoCSample,
        PriceSessionConnected: sessionConnected, PriceSessionValid: valid, PriceSessionStatus: status};
    if (!ledgerInvalid || carValid && !connected)
        write(`${r}.PriceSessionLedger_JSON`, JSON.stringify({version: 1, ...nextLedger,
            ...(fixedDepartureTime === null ? {} : {departureTime: fixedDepartureTime})}));
    for (const [suffix, value] of Object.entries(nextLedger)) write(`${r}.${suffix}`, value);
    return {priceChargingEnabled: enabled, priceSessionId: sessionId, priceSessionValid: Boolean(valid),
        priceRemainingKWh: valid ? remaining : 0, priceDeadlineTimestamp: deadline, priceDeadlineMode: deadlineMode,
        priceMaximumCt: maximumCt,
        priceChargedEnergyKWh: charged, priceStatus: status,
        ...(readinessSocPct === null ? {} : {readinessSocPct})};
}

function vehiclePhaseControl(wb, now = Date.now()) {
    const r = `${CFG.root}.Vehicles.Wallbox${wb}`;
    const phaseSwitchEnabled = getState(`${r}.PhaseSwitchEnabled`)?.val === true;
    const phaseControlMode = vehicleSetting(wb, 'PhaseControlMode', 'script');
    const id = String(vehicleSetting(wb, 'PhaseModeId', '')).trim()
        || CFG.dp.wallboxPhaseModes?.[wb];
    const state = id ? getState(id) : null;
    // go-e psm is a retained mode, not a periodically sampled measurement.
    // Its old timestamp is legitimate, but command echoes, bad quality and
    // unknown/automatic modes must never be guessed as one-phase charging.
    const validState = state && state.ack === true && !state.q
        && Number.isFinite(state.ts) && state.ts > 0 && state.ts <= now + 1000;
    const rawMode = validState ? state.val : null;
    const confirmedPhases = rawMode === 1 || rawMode === '1' ? 1
        : rawMode === 2 || rawMode === '2' ? 3 : 0;
    const maximumPhases = readNumber(`${r}.MaximumPhases`, wb === 0 ? 1 : 3);
    const phaseFeedbackValid = confirmedPhases > 0 && confirmedPhases <= maximumPhases;
    const phaseControlValid = !phaseSwitchEnabled || phaseControlMode === 'ems'
        || (phaseControlMode === 'script' && phaseFeedbackValid);
    return {phaseControlMode, confirmedPhases, phaseFeedbackValid, phaseControlValid};
}

function taperCurrentLimit(wb, soc, target, maximumA) {
    if (!vehicleSetting(wb, 'TaperEnabled', false)) return maximumA;
    for (const stage of [1, 2]) {
        const distance = Number(vehicleSetting(wb, `Taper${stage}DeltaPct`, stage === 1 ? 5 : 2));
        const cap = Number(vehicleSetting(wb, `Taper${stage}MaxA`, stage === 1 ? 13 : 8));
        if (Number.isFinite(distance) && distance >= 0 && Number.isFinite(cap) && soc >= target - distance)
            maximumA = Math.min(maximumA, Math.max(0, Math.floor(cap)));
    }
    return maximumA;
}

function manualMinimumCurrent(wb) {
    if (typeof phaseTestWallboxCurrent === 'function' && phaseTestWallboxCurrent(wb) !== null)
        return phaseTestWallboxCurrent(wb);
    const id = CFG.dp.wallboxManualMinCurrent[wb];
    if (!id || !existsState(id)) return 0;
    const value = Number(getState(id)?.val);
    if (!Number.isFinite(value) || value <= 0) return 0;
    return Math.max(6, Math.min(32, Math.floor(value)));
}

function lowSocMinimumCurrent(wb, soc, socStage) {
    if (socStage !== 2 || !vehicleSetting(wb, 'LowSocStepsEnabled', true)) return 0;
    const defaults = wb === 0
        ? [[30, 10], [10, 16], [0, 0]]
        : [[50, 10], [30, 16], [10, 25]];
    let result = 0;
    for (let stage = 1; stage <= 3; stage++) {
        const [defaultThreshold, defaultCurrent] = defaults[stage - 1];
        const threshold = Number(vehicleSetting(wb, `LowSoc${stage}ThresholdPct`, defaultThreshold));
        const current = Number(vehicleSetting(wb, `LowSoc${stage}MinA`, defaultCurrent));
        if (Number.isFinite(threshold) && Number.isFinite(current) && current > 0 && soc <= threshold)
            result = Math.max(result, Math.max(6, Math.min(32, Math.floor(current))));
    }
    return result;
}

function appliedMinimumCurrent(baseMinimumA, requestedMinimumA, maximumA) {
    if (maximumA < baseMinimumA) return 0;
    return Math.min(maximumA, Math.max(baseMinimumA, requestedMinimumA));
}

function wallboxReadinessEnabled(wb) {
    return !wallboxMorningEnabled(wb) && vehicleSetting(wb, 'MinimumSocByDepartureEnabled', false) === true
        && vehicleSetting(wb, 'DeadlineEnabled', false) === true;
}

function wallboxMobilityReserve(wb, minimumSocPct, now) {
    if (!wallboxReadinessEnabled(wb)) return null;
    const source = getState(`${CFG.root}.Vehicles.Wallbox${wb}.MobilityReserve_pct`);
    const reserve = numericValue(source?.val);
    if (typeof source?.ack !== 'boolean' || source.q || !(source.ts > 0 && source.ts <= now + 1000)
        || !Number.isFinite(minimumSocPct)
        || !(reserve > 0 && reserve < minimumSocPct && minimumSocPct <= 100)) return null;
    return reserve;
}

function wallboxReadinessSettings(wb, minimumSocPct, departureAt, priceSession, now) {
    if (priceSession?.priceSessionValid !== true || !priceSession.priceSessionId
        || priceSession.priceDeadlineTimestamp !== departureAt || !(departureAt > now)) return null;
    const reservePct = wallboxMobilityReserve(wb, minimumSocPct, now);
    return reservePct === null ? null : {reservePct, minimumSocPct, departureAt, sessionId: priceSession.priceSessionId};
}

function wallboxConnectionSince(wb) {
    const state = getState(`${CFG.root}.Vehicles.Wallbox${wb}.Connected`);
    const since = state?.lc ?? state?.ts;
    return state?.val === true && Number.isSafeInteger(since) && since > 0 ? since : null;
}

function wallboxReadinessPolicy(wb, minimumSocPct, now = Date.now(), session = null, departureAt = null,
    soc = readNumber(`${CFG.root}.Vehicles.Wallbox${wb}.SoC_pct`, NaN)) {
    if (wallboxMorningEnabled(wb) || datedWallboxTrip(wb) || !vehicleSetting(wb, 'DeadlineEnabled', false) || typeof freshPlanItem !== 'function') return null;
    const r = `${CFG.root}.Vehicles.Wallbox${wb}`;
    const currentDeparture = departureAt ?? wallboxDepartureAt(wb, now);
    if (!(currentDeparture > now)) return null;
    const plan = freshPlanItem(`Wallbox${wb}`, null, now);
    if (!plan) return null;
    const pv = plan.departurePv;
    if (pv && getState(`${CFG.root}.Config.Wallbox${wb}PriceChargingEnabled`)?.val === false) {
        const capacity = readNumber(`${CFG.root}.Config.Wallbox${wb}VehicleCapacity_kWh`, 0);
        const efficiency = readNumber(`${CFG.root}.Config.VehicleChargingEfficiency_pct`, 90) / 100;
        const mobility = readNumber(`${r}.MobilityReserve_pct`, 0);
        const available = pv.backupUntil ? pv.backupAcKWh
            : pv.futureAcKWh + plan.valueW * Math.max(0, plan.timestamp + 900000 - now) / 3600000000;
        if (pv.index !== wb || pv.departureAt !== currentDeparture || pv.minimumSocPct !== minimumSocPct
            || pv.minimumByDeparture && (!pv.backupUntil || vehicleSetting(wb, 'DeadlineTargetSocEnabled', false)
                || pv.reservePct !== wallboxMobilityReserve(wb, minimumSocPct, now) || soc < pv.reservePct)
            || pv.connectedSince !== undefined && pv.connectedSince !== wallboxConnectionSince(wb)
            || pv.backupUntil && !(pv.connectedSince > 0 && pv.backupUntil > pv.releaseAt
                && pv.backupUntil <= currentDeparture - departureFinishReserveMs)
            || pv.departureAt !== wallboxDepartureAt(wb, now)
            || configuredVehicleMinimumSoc(wb) !== minimumSocPct || configuredVehicleTargetSoc(wb, minimumSocPct) !== pv.targetSocPct
            || !(now < pv.releaseAt && pv.releaseAt < currentDeparture - departureFinishReserveMs)
            || !(pv.reservePct >= mobility && pv.reservePct >= 0 && pv.reservePct < minimumSocPct)
            || !(capacity > 0 && capacity === pv.capacityKWh && efficiency > 0 && efficiency === pv.efficiency)
            || !Number.isFinite(soc) || !(soc >= 0 && soc <= 100) || !Number.isFinite(available)
            || (minimumSocPct - soc) * capacity / (100 * efficiency) > available + 0.001
            || manualMinimumCurrent(wb) > 0 || lowSocMinimumCurrent(wb, soc, 2) > 0) return null;
        return pv;
    }
    if (!wallboxReadinessEnabled(wb) || typeof evaluatePriceAt !== 'function') return null;
    const priceSession = session ?? {priceSessionValid: getState(`${r}.PriceSessionValid`)?.val,
        priceSessionId: getState(`${r}.PriceSessionId`)?.val,
        priceDeadlineTimestamp: getState(`${r}.PriceDeadlineTimestamp`)?.val};
    // Recompute the actual departure from the user input. A late edit must
    // invalidate old permissions even before the next observer publishes it.
    const settings = wallboxReadinessSettings(wb, minimumSocPct, currentDeparture, priceSession, now);
    if (!settings || getState(`${CFG.root}.Config.Wallbox${wb}PriceChargingEnabled`)?.val !== true) return null;
    if (!plan?.readyBy || Object.keys(settings).some(key => plan.readyBy[key] !== settings[key])
        || !Number.isFinite(soc) || !Number.isFinite(plan.readyBy.confirmBy)
        || plan.readyBy.confirmBy > settings.departureAt
        || soc < minimumSocPct && now >= plan.readyBy.confirmBy) return null;
    const proof = plan.readyBy;
    if (soc < minimumSocPct && proof.futureAcKWh !== undefined) {
        const capacity = readNumber(`${r}.Capacity_kWh`, 0);
        const efficiency = Math.max(0.5, Math.min(1, readNumber(`${CFG.root}.Config.VehicleChargingEfficiency_pct`, 90) / 100));
        const needed = (minimumSocPct - soc) * capacity / (100 * efficiency);
        const remaining = proof.futureAcKWh + proof.plannedW * Math.max(0, proof.until - now) / 3600000000;
        if (!(capacity > 0 && Number.isFinite(remaining) && remaining + 0.001 >= needed)) return null;
    }
    const price = evaluatePriceAt(now);
    if (!price.valid || !Number.isFinite(price.totalCt)
        || plan.readinessPurchase === true && (!(Number.isFinite(plan.priceLimitCt))
            || price.totalCt > plan.priceLimitCt + 0.001)) return null;
    return settings;
}

function configuredVehicleMinimumSoc(wb) {
    return Math.max(0, Math.min(100, vehicleSetting(wb, 'SocLimitsSource', 'external') === 'admin'
        ? Number(vehicleSetting(wb, 'MinSocPct', 20)) : readNumber(CFG.dp.wallboxMinSoc[wb], 0)));
}

function configuredVehicleTargetSoc(wb, minimumSoc) {
    return Math.max(minimumSoc, Math.min(100, vehicleSetting(wb, 'SocLimitsSource', 'external') === 'admin'
        ? Number(vehicleSetting(wb, 'TargetSocPct', 80)) : readNumber(CFG.dp.wallboxSocTarget[wb], 100)));
}

// AC power needed from now to departure. Reserve the time required by any
// slower taper stages before spreading the remaining energy over the window.
const departureFinishReserveMs = 15 * 60000;
const departureStepDownMarginMs = 5 * 60000;
const liveDepartureGrants = [null, null, null];
const qualifiedDepartureSoc = [null, null, null];
const wallboxDepartureZone = Intl.DateTimeFormat().resolvedOptions().timeZone;

function wallboxDepartureMeter(wb, now, booking = datedWallboxTrip(wb), sample = null) {
    const r = `${CFG.root}.Vehicles.Wallbox${wb}`, id = `${r}.DepartureMeter_JSON`;
    const stored = getState(id)?.val;
    const counterId = CFG.dp.wallboxSocEnergy?.[wb];
    const connectedSince = activeWallboxTrip(booking, now) && wallboxConnectionSince(wb);
    const car = counterId && booking ? vehiclePriceActualState(CFG.dp.wallboxCar[wb]) : null;
    if (!connectedSince || connectedSince > now + 1000 || booking.soc == null || !counterId || !vehicleSetting(wb, 'DeadlineEnabled', false)
        || !(booking.allowGrid ?? vehicleSetting(wb, 'DeadlineTargetSocEnabled', false))
        || car?.ack !== true || car.q || !(car.ts > 0 && car.ts <= now + 1000) || ![2, 3, 4].includes(numericValue(car.val))) {
        if (stored) write(id, '');
        return null;
    }
    const capacity = readNumber(`${CFG.root}.Config.Wallbox${wb}VehicleCapacity_kWh`, 0);
    const efficiency = readNumber(`${CFG.root}.Config.VehicleChargingEfficiency_pct`, 90) / 100;
    const maxPowerW = readNumber(`${CFG.root}.Config.Wallbox${wb}MaxPower_W`, 0);
    if (!(capacity > 0 && efficiency >= 0.5 && efficiency <= 1 && maxPowerW > 0)) return null;
    const key = JSON.stringify([booking.at, booking.soc, connectedSince, counterId, CFG.dp.wallboxSoc[wb],
        CFG.dp.wallboxSocMeasuredAt?.[wb], capacity, efficiency]);
    let prior;
    try { prior = stored ? JSON.parse(stored) : null; } catch (_) { /* Start with qualified live inputs. */ }
    const counter = vehiclePriceActualState(counterId);
    if (!counter) return null;
    const meter = departureMeterPolicy.updateDepartureMeter(prior, {key, now, counter,
        sample: sample ?? vehicleSocSample(wb, now), capacity, efficiency, target: booking.soc, maxPowerW});
    if (!meter) return null;
    if (Number.isFinite(meter.soc)) {
        const device = `${CFG.root}.Devices.Wallbox${wb}`;
        const amps = readNumber(`${device}.OutputCommand_A`, 0);
        const phases = readNumber(`${device}.ConfirmedPhases`, 0);
        const settled = getState(`${device}.OutputOwned`)?.val === true && getState(`${device}.OutputActive`)?.val === true
            && readNumber(`${device}.FeedbackCurrent_A`, 0) === amps && getState(`${device}.ResponsePending`)?.val !== true
            && readNumber(`${device}.OutputPhases`, 0) === phases && getState(`${device}.PhaseTransitionActive`)?.val !== true;
        if (settled) meter.uptake = departureMeterPolicy.observeUptake(prior?.key === key ? prior.uptake : null,
            {power: vehiclePriceActualState(CFG.dp.wallboxesKW[wb]), amps, phases,
                since: readNumber(`${device}.OutputLastWrite`, 0), now});
    }
    write(id, JSON.stringify(meter));
    return Number.isFinite(meter.soc) ? meter : null;
}

function bookedChargeSoc(booking, sample, meter, fallback) {
    // An authoritative goal report can round a fractional estimate upwards.
    if (activeWallboxTrip(booking, Date.now()) && booking.soc != null && sample.valid && sample.observation?.value >= booking.soc)
        return Math.max(booking.soc, fallback ?? 0);
    return meter?.soc ?? fallback;
}

function departurePowerForWindow(vehicle, now, voltage, phases, reserveMs) {
    const tripW = bookedDeparturePower(vehicle, now, voltage, phases, reserveMs);
    const morning = vehicle.datedTrip?.morning;
    if (!morning || !vehicle.socValid || !(vehicle.socPct < morning.target) || !morningChargeActive(morning, now)) return tripW;
    const maxA = phases === 3 ? vehicle.baseMaxCurrent3pA : vehicle.baseMaxCurrent1pA;
    const stepW = voltage * phases;
    const slot = morning.windows.find(w => w.from <= now && now < w.until);
    const belowReserve = vehicle.socPct < vehicle.datedTrip.reserve;
    let watts = belowReserve ? morning.powerW : slot?.powerW ?? morning.powerW;
    // A qualified one-amp increase waits only 30 seconds. Project its
    // requested power after that wait, including in later forecast quarters.
    if (!belowReserve && slot?.raiseToW > watts && now >= slot.raiseSince + 30000)
        watts = Math.min(morning.powerW, slot.raiseToW);
    if (belowReserve && !slot && vehicle.capacityKWh > 0 && vehicle.efficiency > 0) {
        // The original latest start can fall inside an ongoing reserve charge.
        // Pace only the energy still missing at this live or projected SoC.
        const hours = (morning.at - now - reserveMs) / (3600000 * (morning.sequentialVehicles ?? 1));
        const capW = Math.floor(Math.min(morning.powerW, vehicle.maximumPowerW) / stepW) * stepW;
        const minA = phases === 3 ? vehicle.baseMinCurrent3pA : vehicle.baseMinCurrent1pA;
        const neededW = powerForRemainingCharge(vehicle, morning.target, hours, voltage, phases, capW);
        watts = Math.min(capW, Math.max((minA ?? 6) * stepW, neededW));
    }
    const amps = Math.min(taperCurrentLimit(vehicle.index, vehicle.socPct, vehicle.targetSocPct, maxA),
        Math.floor(Math.min(watts, vehicle.maximumPowerW) / stepW));
    return Math.max(tripW, amps * stepW);
}

function bookedDeparturePower(vehicle, now, voltage, phases, reserveMs) {
    const {socPct, capacityKWh, departureTimestamp, efficiency} = vehicle;
    const plan = vehicle.datedTrip;
    if (plan?.tariffManaged || plan?.morning && !plan.overdue && !(plan.at > now && plan.latestStart > 0 && now >= plan.latestStart)) return 0;
    const minimumSocPct = plan?.morning ? plan.gridGoal : vehicle.minimumSocPct;
    if (!vehicle.deadlineEnabled || !vehicle.socValid || vehicle.readyBy
        || ![socPct, minimumSocPct, capacityKWh, departureTimestamp, efficiency, now, voltage].every(Number.isFinite)
        || socPct < 0 || minimumSocPct > 100 || socPct >= minimumSocPct || capacityKWh <= 0
        || efficiency <= 0 || voltage <= 0 || departureTimestamp <= now && !plan?.overdue) return 0;
    const hours = (departureTimestamp - now - reserveMs) / 3600000;
    return powerForRemainingCharge(vehicle, minimumSocPct, hours, voltage, phases, vehicle.maximumPowerW);
}

function powerForRemainingCharge(vehicle, minimumSocPct, hours, voltage, phases, powerLimitW) {
    const {index, socPct, capacityKWh, efficiency} = vehicle;
    const stepW = voltage * phases;
    const maxA = phases === 3 ? vehicle.baseMaxCurrent3pA : vehicle.baseMaxCurrent1pA;
    const capAt = pct => Math.min(powerLimitW,
        taperCurrentLimit(index, pct, vehicle.targetSocPct, maxA) * stepW);
    if (hours <= 0) return Math.max(0, Math.floor(capAt(socPct) / stepW)) * stepW;
    const whPerPct = capacityKWh * 10 / efficiency;
    let energyWh = (minimumSocPct - socPct) * whPerPct;
    if (vehicleSetting(index, 'TaperEnabled', false)) {
        const stages = [1, 2].map(stage => vehicle.targetSocPct - Number(vehicleSetting(index,
            `Taper${stage}DeltaPct`, stage === 1 ? 5 : 2))).filter(pct => pct > socPct && pct < minimumSocPct);
        let end = minimumSocPct;
        for (const start of [...new Set(stages)].sort((a, b) => b - a)) {
            const cap = capAt(start);
            if (cap >= energyWh / hours) break;
            const wh = (end - start) * whPerPct;
            if (cap <= 0 || hours <= wh / cap) return Math.max(0, Math.floor(capAt(socPct) / stepW)) * stepW;
            hours -= wh / cap;
            energyWh -= wh;
            end = start;
        }
    }
    const amps = Math.min(Math.floor(capAt(socPct) / stepW), Math.ceil(energyWh / hours / stepW - 1e-9));
    return Number.isFinite(amps) ? Math.max(0, amps) * stepW : 0;
}

// Only a previously granted ampere from this vehicle's own departure demand
// may be held. Optional PV, price purchases and a peer's demand cannot latch.
function departureGrant(vehicle, personalW, grantedW, phases, voltage, now, validUntil, previous = null) {
    if (!(personalW > 0 && grantedW > 0)) return null;
    const stepW = phases * voltage;
    const watts = Math.floor(Math.min(personalW, grantedW) / stepW + 1e-9) * stepW;
    const meter = vehicle.departureMeter;
    const sameStep = meter && previous?.meterKey === meter.key && previous.validUntil >= now
        && previous.watts === watts && previous.phases === phases && previous.voltage === voltage
        && previous.anchorKWh === meter.anchorKWh && previous.anchorSoc === meter.anchorSoc;
    return watts > 0 ? {watts, now, validUntil, phases, voltage, index: vehicle.index,
        ...(meter ? {meterKey: meter.key, anchorKWh: meter.anchorKWh, anchorSoc: meter.anchorSoc,
            stepSince: sameStep ? previous.stepSince : now} : {}),
        departureTimestamp: vehicle.departureTimestamp, minimumSocPct: vehicle.minimumSocPct,
        targetSocPct: vehicle.targetSocPct} : null;
}

function rememberLiveDepartureGrant(vehicle, personalW, grantedW, phases, voltage, now) {
    const validUntil = now + Math.max(10000, readNumber(`${CFG.root}.Config.SlowControlCycle_s`, 5) * 2000);
    liveDepartureGrants[vehicle.index] = departureGrant(vehicle, personalW, grantedW, phases, voltage, now, validUntil,
        liveDepartureGrants[vehicle.index]);
}

function departureMinimumPower(vehicle, now, voltage, phases = 1, previous = null) {
    const requiredW = departurePowerForWindow(vehicle, now, voltage, phases, departureFinishReserveMs);
    if (!requiredW || !previous || previous.index !== vehicle.index || previous.phases !== phases
        || previous.voltage !== voltage || now < previous.now || now > previous.validUntil
        || previous.departureTimestamp !== vehicle.departureTimestamp || previous.minimumSocPct !== vehicle.minimumSocPct
        || previous.targetSocPct !== vehicle.targetSocPct) return requiredW;
    const meter = vehicle.departureMeter, uptake = meter?.uptake;
    const step = phases * voltage;
    if (vehicle.datedTrip?.allowGrid && !vehicle.datedTrip.tariffManaged && vehicle.datedTrip.latestStart > 0
        && now >= vehicle.datedTrip.latestStart && meter && meter.key === previous.meterKey
        && meter.anchorKWh === previous.anchorKWh && meter.anchorSoc === previous.anchorSoc) {
        const maxA = phases === 3 ? vehicle.baseMaxCurrent3pA : vehicle.baseMaxCurrent1pA;
        const cap = Math.floor(Math.min(vehicle.maximumPowerW / step,
            taperCurrentLimit(vehicle.index, vehicle.socPct, vehicle.targetSocPct, maxA))) * step;
        const timeLeft = vehicle.departureTimestamp - departureFinishReserveMs - now;
        // Apply the measured delivery per commanded ampere only to this live
        // topology. The allocator/output still enforce their own hard ceilings.
        // A 6 A start or newly released external restriction is not a learned
        // cruising current. Let the normal allocator ramp to the nominal duty.
        if (requiredW > previous.watts + step) return Math.min(requiredW, cap);
        const measured = uptake?.phases === phases && uptake.amps * step === previous.watts
            && now >= uptake.at && now - uptake.at <= 30000;
        if (!measured || uptake.samples < 3 || uptake.at - uptake.started < 20000) {
            if (requiredW >= cap || timeLeft <= 60000 || now - previous.stepSince > 60000) return requiredW;
            return Math.min(previous.watts, cap);
        }
        const factor = Math.max(0.1, Math.min(1.15, uptake.watts / previous.watts));
        const actual = {...vehicle, efficiency: vehicle.efficiency * factor};
        const needed = departurePowerForWindow(actual, now, voltage, phases, departureFinishReserveMs);
        if (needed >= cap || timeLeft <= 60000) return Math.min(needed, cap);
        if (needed > previous.watts) return Math.min(needed, previous.watts + step);
        const withMargin = departurePowerForWindow(actual, now, voltage, phases,
            departureFinishReserveMs + departureStepDownMarginMs);
        return Math.min(cap, Math.max(needed, Math.min(previous.watts, Math.max(previous.watts - step, withMargin))));
    }
    if (Math.abs(previous.watts - requiredW - step) > 1e-6) return requiredW;
    // Increase immediately. Release a single step only when the lower current
    // also covers five extra minutes of headroom, including any slower taper.
    return Math.min(previous.watts, departurePowerForWindow(vehicle, now, voltage, phases,
        departureFinishReserveMs + departureStepDownMarginMs));
}

function departureReservation(vehicle, now, voltage, previous = null) {
    const fixedThree = vehicle.phaseControlMode === 'script' && vehicle.confirmedPhases === 3;
    const oneW = departureMinimumPower(vehicle, now, voltage, 1, previous);
    const threeW = (fixedThree || vehicle.phaseSwitchEnabled && vehicle.maximumPhases >= 3
        && vehicle.phaseControlMode === 'ems') ? departureMinimumPower(vehicle, now, voltage, 3, previous) : 0;
    const plannedThree = vehicle.datedTrip?.morning?.windows?.some(s => s.phases === 3 && s.from <= now && now < s.until);
    const phases = fixedThree || threeW > vehicle.maxCurrent1pA * voltage && threeW > oneW
        || plannedThree && threeW >= vehicle.baseMinCurrent3pA * voltage * 3 && threeW >= oneW ? 3 : 1;
    return {departureW: phases === 3 ? threeW : oneW, departurePhases: phases};
}

function departurePhasesWithinBudget(vehicle, watts, voltage) {
    return vehicle.departurePhases === 3 && (vehicle.phaseControlMode === 'script'
        || watts >= vehicle.minCurrent3pA * voltage * 3) ? 3 : 1;
}

function compareDepartureMinima(a, b) {
    const deadline = v => v.departureW > 0 ? Math.min(v.departureTimestamp || Infinity,
        v.datedTrip?.morning && v.socPct < v.datedTrip.morning.target ? v.datedTrip.morning.at : Infinity) : Infinity;
    return deadline(a) - deadline(b) || 0;
}

function untimedMinimum(vehicle) {
    if (vehicle.datedTrip?.morning) return vehicle.belowMinimum && vehicle.socPct < vehicle.datedTrip.reserve;
    return vehicle.belowMinimum && (!vehicle.deadlineEnabled || !vehicle.departureTimestamp);
}

// Final output uses the current user entry and qualified SoC even if the
// previous grouped grant or observer snapshot is still fresh.
function liveDepartureMinimumW(wb, soc, minimum, phases, voltage, now, requestedW = 0, sample = null) {
    if (!(Number.isFinite(soc) && Number.isFinite(minimum))
        || !wallboxMorningEnabled(wb) && !vehicleSetting(wb, 'DeadlineEnabled', false)) return 0;
    const r = `${CFG.root}.Vehicles.Wallbox${wb}`;
    const departureTimestamp = wallboxDepartureAt(wb, now);
    const trip = datedWallboxChargePlan(wb, now, soc, datedWallboxTrip(wb), true, sample);
    if ((!departureTimestamp && !trip?.morning) || departureTimestamp !== readNumber(`${r}.DepartureTimestamp`, 0)) return 0;
    minimum = Math.min(minimum, trip?.floor ?? configuredVehicleMinimumSoc(wb));
    if (soc >= minimum) return 0;
    const dutyW = departureMinimumPower({index: wb, deadlineEnabled: true, socValid: true, socPct: soc,
        departureMeter: trip?.allowGrid ? wallboxDepartureMeter(wb, now) : null,
        minimumSocPct: minimum, targetSocPct: wallboxChargeTarget(wb, now), departureTimestamp, datedTrip: trip,
        capacityKWh: readNumber(`${r}.Capacity_kWh`, 0), maximumPowerW: readNumber(`${r}.MaximumPower_W`, 0),
        baseMinCurrent1pA: readNumber(`${r}.MinCurrent1P_A`, 6), baseMinCurrent3pA: readNumber(`${r}.MinCurrent3P_A`, 6),
        baseMaxCurrent1pA: readNumber(`${r}.MaxCurrent1P_A`, 0), baseMaxCurrent3pA: readNumber(`${r}.MaxCurrent3P_A`, 0),
        efficiency: Math.max(0.5, Math.min(1, readNumber(`${CFG.root}.Config.VehicleChargingEfficiency_pct`, 90) / 100))
    }, now, voltage, phases, liveDepartureGrants[wb]);
    if (requestedW > dutyW && dutyW > 0 && [0, 1, 2].some(peer => {
        if (peer === wb || !wallboxMorningEnabled(peer) && !vehicleSetting(peer, 'DeadlineEnabled', false)) return false;
        const v = vehicleState(peer);
        return v.release && v.connected && v.departureW > 0 && v.departureTimestamp === wallboxDepartureAt(peer, now);
    })) return Math.min(requestedW, readNumber(`${r}.MaximumPower_W`, 0));
    return dutyW;
}

// An explicitly preferred, booked PV-only trip may defer a soft storage
// charging target. Neither a routine morning minimum nor an expired booking
// is an instruction to take PV away from the battery.
function priorityPvDeparture(vehicle, now, soc = vehicle?.departureSocPct) {
    const trip = vehicle?.datedTrip;
    return vehicle?.selectedPriority === true && vehicle.connected && vehicle.release
        && vehicle.socValid && vehicle.deadlineEnabled && !vehicle.mustCharge
        && trip?.allowGrid === false && Number.isFinite(trip.requestedSoc)
        && trip.at > now && !trip.overdue
        && Number.isFinite(soc) && soc < vehicle.targetSocPct;
}

function plannedVehicleAtSoc(vehicle, remainingBatteryKWh, timestamp = Date.now(), previous = null) {
    const currentSoc = vehicle.datedTrip?.morning ? vehicle.socPct : vehicle.readinessSocPct ?? vehicle.departureSocPct ?? vehicle.socPct;
    const soc = Number.isFinite(remainingBatteryKWh)
        ? Math.max(currentSoc, vehicle.targetSocPct - remainingBatteryKWh / vehicle.capacityKWh * 100)
        : currentSoc;
    const pv = vehicle.departurePv && timestamp < vehicle.departurePv.releaseAt ? vehicle.departurePv : null;
    const readyBy = pv ?? vehicle.readyBy;
    const trip = vehicle.datedTrip;
    const minimumSocPct = trip ? scheduledWallboxFloor(trip, timestamp)
        : readyBy?.reservePct ?? vehicle.minimumSocPct;
    const belowMinimum = vehicle.socValid && soc + (pv ? 0.001 : 0) < minimumSocPct;
    const lowSocA = lowSocMinimumCurrent(vehicle.index, soc, belowMinimum ? 2 : 1);
    const requestedMinimumA = Math.max(vehicle.manualMinimumCurrentA, lowSocA);
    const maxCurrent1pA = taperCurrentLimit(vehicle.index, soc, vehicle.targetSocPct, vehicle.baseMaxCurrent1pA);
    const maxCurrent3pA = taperCurrentLimit(vehicle.index, soc, vehicle.targetSocPct, vehicle.baseMaxCurrent3pA);
    const manualMinimumActive = vehicle.socValid && soc < vehicle.targetSocPct
        && vehicle.manualMinimumCurrentA > 0;
    const targetDeadlineDue = vehicle.deadlineTargetSocEnabled === true && !readyBy
        && soc < vehicle.targetSocPct && timestamp >= vehicle.latestStartTimestamp && timestamp < vehicle.departureTimestamp;
    const planned = {...vehicle, readyBy, socPct: soc, minimumSocPct, targetDeadlineDue,
        ...(vehicle.bookedConnection ? {departureTimestamp: trip.at - departureFinishReserveMs} : {}),
        minimumDeferred: trip ? soc >= minimumSocPct && soc < Math.max(trip.gridGoal, trip.morning?.target ?? 0)
            : pv?.minimumByDeparture === true && soc < vehicle.minimumSocPct,
        belowMinimum, mustCharge: belowMinimum || manualMinimumActive || targetDeadlineDue,
        lowSocMinimumCurrentA: lowSocA, requestedMinimumCurrentA: requestedMinimumA,
        maxCurrent1pA, maxCurrent3pA,
        minCurrent1pA: appliedMinimumCurrent(vehicle.baseMinCurrent1pA, requestedMinimumA, maxCurrent1pA),
        minCurrent3pA: appliedMinimumCurrent(vehicle.baseMinCurrent3pA, requestedMinimumA, maxCurrent3pA)};
    return {...planned, ...departureReservation(planned, timestamp, vehicle.nominalVoltage, previous)};
}

// A dated booking owns its clock and permissions in a single writable state.
// Even an expired or invalid booking masks the recurring clock until cleared.
const departureEngineStartedAt = Date.now();
const departurePlanCache = [];
function previousDeparturePlan(wb) {
    const raw = getState(`${CFG.root}.Vehicles.Wallbox${wb}.DeparturePlan_JSON`)?.val;
    if (departurePlanCache[wb]?.raw === raw) return departurePlanCache[wb]?.plan;
    let plan;
    try { plan = JSON.parse(raw); } catch (_) { /* No persisted plan. */ }
    departurePlanCache[wb] = {raw, plan};
    return plan;
}

function activeWallboxTrip(trip, now) {
    return trip && (trip.at > now || trip.overdue === true);
}

function departureMeterForSession(wb, at, goal, since) {
    try {
        const meter = JSON.parse(getState(`${CFG.root}.Vehicles.Wallbox${wb}.DepartureMeter_JSON`)?.val);
        const [meterAt, meterGoal, session, counterId] = JSON.parse(meter.key);
        if (at === meterAt && goal === meterGoal && since === session && Number.isFinite(meter.lastKWh))
            return {counterId, counterKWh: meter.lastKWh, soc: meter.soc};
    } catch (_) { /* No matching metered session. */ }
    return null;
}

function legacyPendingDeparture(wb, previous, trip, since) {
    // Pre-361 plans did not save a separate continuation. An open grid duty
    // and a session-bound morning plan or departure meter can prove it.
    if (!trip || !previous?.controlEnabled || previous.at !== trip.at || previous.requestedSoc !== trip.soc
        || !previous.allowGrid || !(previous.latestStart > 0) || Object.hasOwn(previous, 'pendingDeparture')) return null;
    const goal = trip.soc ?? previous.gridGoal;
    if (!(goal > 0)) return null;
    const root = `${CFG.root}.Vehicles.Wallbox${wb}`;
    const measured = departureMeterForSession(wb, trip.at, trip.soc, since);
    if (Number.isFinite(measured?.soc) && measured.soc >= goal) return null;
    if (!Number.isFinite(measured?.soc) && previous.morning?.connectedSince !== since) return null;
    return {clock: trip.clock, at: trip.at, goal, connectedSince: since, carChangedAt: getState(`${root}.CarState`)?.ts};
}

function pendingWallboxTrip(wb, now, clock, trip = null) {
    const since = wallboxConnectionSince(wb);
    if (!since || !vehicleSetting(wb, 'DeadlineEnabled', false)) return trip;
    const previous = previousDeparturePlan(wb);
    const pending = previous?.pendingDeparture ?? legacyPendingDeparture(wb, previous, trip, since);
    if (!pending || pending.clock !== clock || !(pending.at > 0 && pending.at <= now)
        || (trip && (trip.at !== pending.at || trip.soc !== previous.requestedSoc))
        || since !== pending.connectedSince || since > pending.at) return trip;
    const car = vehiclePriceActualState(CFG.dp.wallboxCar[wb]);
    if (car?.ack === true && !car.q && numericValue(car.val) === 1) return trip;
    if (pending.engineStartedAt !== departureEngineStartedAt) {
        // After a controller outage, Connected.lc alone cannot identify the
        // physical session if the charger changed state while unobserved.
        if (car?.ack === true && !car.q && Number.isFinite(pending.carChangedAt) && car.lc > pending.carChangedAt) return trip;
        const counter = CFG.dp.wallboxSocEnergy?.[wb];
        if (counter) {
            const measured = departureMeterForSession(wb, pending.at, trip?.soc ?? pending.goal, since);
            const highWater = Math.max(pending.counterId === counter ? pending.counterKWh : 0,
                measured?.counterId === counter ? measured.counterKWh : 0);
            const energy = vehicleSocEstimator.chargeCounterSample(vehiclePriceActualState(counter), now, highWater);
            if (energy && energy.value < highWater) return trip;
        }
    }
    if (trip) return {...trip, overdue: true};
    // A recurring departure has an absolute deadline for this connection too.
    // The following day's time becomes eligible once this duty is discharged.
    const minimum = configuredVehicleMinimumSoc(wb);
    const allowGrid = vehicleSetting(wb, 'DeadlineTargetSocEnabled', false) === true;
    const target = configuredVehicleTargetSoc(wb, minimum);
    const goal = Math.min(pending.goal, allowGrid ? target : minimum);
    return {clock, at: pending.at, soc: allowGrid ? goal : target, continuationGoal: goal,
        allowGrid, overdue: true};
}

function pendingDepartureForSession(wb, now, booking, at, enabled, target, minimum, soc, car) {
    const since = wallboxConnectionSince(wb);
    if (!enabled || !since || !(at >= since) || !booking && wallboxMorningEnabled(wb)) return null;
    const goal = booking?.continuationGoal ?? booking?.soc ?? ((booking?.allowGrid ?? vehicleSetting(wb, 'DeadlineTargetSocEnabled', false)) ? target : minimum);
    const clock = booking?.clock ?? String(getState(`${CFG.root}.Vehicles.Wallbox${wb}.DepartureTime`)?.val ?? '').trim();
    if (!clock || goal <= 0 || Number.isFinite(soc) && soc >= goal) return null;
    const previous = previousDeparturePlan(wb)?.pendingDeparture;
    const same = previous?.clock === clock && previous.at === at && previous.connectedSince === since;
    if (soc == null && !booking?.overdue || car?.ack !== true || car.q || ![2, 3, 4].includes(numericValue(car.val)))
        return same ? previous : null;
    if (at <= now && !booking?.overdue) return null;
    const counterId = CFG.dp.wallboxSocEnergy?.[wb];
    const energy = counterId && vehicleSocEstimator.chargeCounterSample(vehiclePriceActualState(counterId), now);
    // The departure meter retains individual Wh when enabled. Other bookings
    // checkpoint in 0.1 kWh steps so meter ticks do not rewrite the entire plan.
    const lastKWh = same && previous.counterId === counterId ? previous.counterKWh : null;
    const counterKWh = energy ? Math.floor(energy.value * 10) / 10 : lastKWh;
    return {at, clock, goal, connectedSince: since, engineStartedAt: departureEngineStartedAt,
        ...(Number.isSafeInteger(car.lc) ? {carChangedAt: car.lc} : {}),
        ...(Number.isFinite(counterKWh) ? {counterId, counterKWh} : {})};
}

function datedWallboxTrip(wb, now = Date.now()) {
    const state = getState(`${CFG.root}.Vehicles.Wallbox${wb}.DepartureTrip_JSON`);
    if (state?.val == null || state.val === '') {
        if (wallboxMorningEnabled(wb) || !vehicleSetting(wb, 'DeadlineEnabled', false)) return null;
        const clock = String(getState(`${CFG.root}.Vehicles.Wallbox${wb}.DepartureTime`)?.val ?? '').trim();
        return clock ? pendingWallboxTrip(wb, now, clock) : null;
    }
    try {
        const v = JSON.parse(state.val);
        if (!state.q && v && typeof v.date === 'string' && typeof v.time === 'string'
            && /^\d{4}-\d{2}-\d{2}$/.test(v.date) && /^([01]\d|2[0-3]):[0-5]\d$/.test(v.time)
            && (v.soc == null || Number.isInteger(v.soc) && v.soc >= 0 && v.soc <= 100)
            && (v.allowGrid == null || typeof v.allowGrid === 'boolean')) {
            const clock = v.date + 'T' + v.time;
            const at = new Date(clock);
            if (Number.isFinite(at.getTime()) && localDateKey(at) === v.date
                && at.toTimeString().slice(0, 5) === v.time) {
                const trip = {clock, at: at.getTime(), soc: v.soc ?? null, allowGrid: v.allowGrid ?? null};
                return trip.at <= now ? pendingWallboxTrip(wb, now, clock, trip) : trip;
            }
        }
    } catch (_) { /* Invalid settings cannot authorize charging. */ }
    return {clock: '', at: 0, soc: null, allowGrid: false};
}

function wallboxDepartureAt(wb, now, trip = datedWallboxTrip(wb, now)) {
    if (wallboxMorningEnabled(wb))
        return vehicleSetting(wb, 'DeadlineEnabled', false) && trip?.soc != null && activeWallboxTrip(trip, now) ? trip.at : 0;
    return trip ? (activeWallboxTrip(trip, now) ? trip.at : 0)
        : nextDepartureTimestamp(getState(`${CFG.root}.Vehicles.Wallbox${wb}.DepartureTime`)?.val, now);
}

function wallboxChargeTarget(wb, now = Date.now(), trip = datedWallboxTrip(wb, now), minimum = configuredVehicleMinimumSoc(wb)) {
    if (activeWallboxTrip(trip, now) && trip.soc !== null && vehicleSetting(wb, 'DeadlineEnabled', false))
        return Math.max(minimum, trip.soc);
    return configuredVehicleTargetSoc(wb, minimum);
}

// A one-phase car uses its mapped grid leg. Unknown mappings are charged
// against every possible leg. Keep the site-wide operator limit separate.
function morningPhaseCapacityA(wb, phases, peers, limitA, now) {
    const duties = [wb, ...peers].map(index => {
        const topology = vehiclePhaseControl(index, now);
        const fixedThree = topology.phaseControlMode === 'script' && topology.confirmedPhases === 3;
        const leg = Number(nativeConfig[`wb${index}SinglePhaseGridPhase`] ?? 1);
        const switchable = topology.phaseControlMode === 'ems' && topology.phaseFeedbackValid
            && getState(`${CFG.root}.Vehicles.Wallbox${index}.PhaseSwitchEnabled`)?.val === true
            && readNumber(`${CFG.root}.Vehicles.Wallbox${index}.MaximumPhases`, 1) >= 3;
        const maxA = Math.min(Number(vehicleSetting(index, 'CommissioningMaxA', 6)),
            readNumber(`${CFG.root}.Vehicles.Wallbox${index}.MaxCurrent${fixedThree ? 3 : 1}P_A`, 16));
        return {index, leg: fixedThree || ![1, 2, 3].includes(leg) ? 0 : leg, maxA, switchable};
    });
    const upgradeCount = duties.filter(d => d.switchable).length;
    const available = [1, 2, 3].map(leg => {
        const onLeg = duties.filter(d => d.leg === 0 || d.leg === leg);
        const share = limitA / Math.max(1, onLeg.length);
        const own = onLeg.find(d => d.index === wb);
        if (phases === 1) return own ? share : Infinity;
        // A 3P upgrade can reuse its own reservation. Only spare amperes
        // beyond all 1P/fixed reservations can be promised to other legs.
        const reserved = onLeg.reduce((sum, d) => sum + Math.min(share, d.maxA), 0);
        const ownA = own ? Math.min(share, own.maxA) : 0;
        return ownA + Math.max(0, limitA - reserved) / Math.max(1, upgradeCount);
    });
    return Math.min(...available);
}

// Use confirmed/configured topology, commissioning and taper limits when
// reserving grid time. A fifth of the capacity stays available for delays.
function wallboxChargeWindow(wb, now, soc, gridGoal, deadline, target, morningPhases = 0, tariffCapW = null) {
    const r = `${CFG.root}.Vehicles.Wallbox${wb}`;
    const capacity = readNumber(`${CFG.root}.Config.Wallbox${wb}VehicleCapacity_kWh`, 50);
    const efficiency = Math.max(0.5, Math.min(1, readNumber(`${CFG.root}.Config.VehicleChargingEfficiency_pct`, 90) / 100));
    const voltage = Math.max(200, readNumber(`${CFG.root}.Config.WallboxNominalVoltage_V`, 230));
    const fixedThree = vehicleSetting(wb, 'PhaseControlMode', '') === 'script'
        && vehiclePhaseControl(wb, now).confirmedPhases === 3;
    const phases = fixedThree ? 3 : morningPhases || 1;
    const maxA = Math.min(readNumber(`${r}.MaxCurrent${phases}P_A`, 16),
        Number(vehicleSetting(wb, 'CommissioningMaxA', 6)));
    const minA = readNumber(`${r}.MinCurrent${phases}P_A`, 6);
    const peers = [0, 1, 2].filter(index => {
        if (index === wb) return false;
        const peer = `${CFG.root}.Vehicles.Wallbox${index}`;
        if (getState(`${peer}.Connected`)?.val !== true || getState(`${peer}.SoCValid`)?.val !== true) return false;
        const base = configuredVehicleMinimumSoc(index);
        const displayed = readNumber(`${peer}.SoC_pct`, 0);
        const measured = qualifiedDepartureSoc[index];
        const peerSoc = Number.isFinite(measured) && Math.round(measured * 10) / 10 === displayed ? measured : displayed;
        if (wallboxMorningEnabled(index) && peerSoc < base && nextDepartureTimestamp('06:00', now) <= deadline) return true;
        if (!vehicleSetting(index, 'DeadlineEnabled', false)) return false;
        const booking = datedWallboxTrip(index);
        const at = wallboxDepartureAt(index, now, booking);
        if (!at || at > deadline) return false;
        const allowed = booking?.allowGrid ?? vehicleSetting(index, 'DeadlineTargetSocEnabled', false);
        const needed = allowed ? booking?.soc ?? configuredVehicleTargetSoc(index, base) : base;
        return peerSoc < Math.max(base, needed);
    });
    const count = peers.length + 1;
    const workingA = readNumber(`${CFG.root}.Config.HouseConnectionWorkingLimit_A`, 46);
    const fuseA = readNumber(`${CFG.root}.Config.HouseConnectionFuse_A`, 50);
    const budget = readNumber(`${CFG.root}.Control.GridOperatorBudget_W`, -1);
    const limitA = Math.min(workingA, fuseA);
    const perPhaseA = morningPhases && peers.length && parallelWallboxChargingEnabled()
        ? morningPhaseCapacityA(wb, phases, peers, limitA, now) : limitA / count;
    const operatorW = budget >= 0 && getState(`${CFG.root}.Control.GridOperatorLimitActive`)?.val === true ? budget : Infinity;
    const capW = Math.min(readNumber(`${CFG.root}.Config.Wallbox${wb}MaxPower_W`, 11000),
        tariffCapW ?? Math.min(perPhaseA * phases * voltage, operatorW / count));
    const sequential = count > 1 && !parallelWallboxChargingEnabled() ? count : 1;
    const known = Number.isFinite(soc) && soc >= 0 && soc <= 100;
    const stepW = voltage * phases;
    const powerW = Math.max(0, Math.min(capW, maxA * stepW));
    const stages = [];
    if (known && soc < gridGoal) {
        // Split at each taper threshold, including fractional percentage SoCs.
        const thresholds = [1, 2].map(stage => target - Number(vehicleSetting(wb, `Taper${stage}DeltaPct`, stage === 1 ? 5 : 2)))
            .filter(x => x > soc && x < gridGoal).sort((a, b) => a - b);
        let from = soc;
        for (const to of [...new Set(thresholds), gridGoal]) {
            const amps = Math.floor(Math.min(taperCurrentLimit(wb, from, target, maxA), capW / stepW));
            stages.push({maxW: amps >= minA ? amps * stepW : 0, wh: sequential * (to - from) * capacity * 10 / efficiency});
            from = to;
        }
    }
    const hoursAt = watts => stages.reduce((sum, stage) => sum + stage.wh / Math.min(watts, stage.maxW), 0);
    const hours = hoursAt(powerW) / 0.8;
    const latestStart = !known || soc >= gridGoal ? 0 : Number.isFinite(hours)
        ? Math.max(1, Math.floor((deadline - departureFinishReserveMs - hours * 3600000) / 900000) * 900000) : now;
    // The rolling planner reconstructs SoC from the upper target and the
    // battery deficit published to 0.01 kWh. Cover either rounding direction
    // when sizing whole quarters, without rounding the live charge target.
    const upperWh = (target - soc) * capacity * 10;
    const forecastWh = (Math.round(upperWh / 10) * 10 - (target - gridGoal) * capacity * 10) / efficiency;
    return {hours, latestStart, powerW, minA, stepW, hoursAt, forecastWh, sequential, phases, peers, operatorW, limitA};
}

function wallboxMorningEnabled(wb) {
    return vehicleSetting(wb, 'MinimumSocByDepartureEnabled', false) === true
        && nativeConfig.wallboxMinimumSchedule !== 'departure';
}

function confirmedMorningSoc(wb, sample) {
    const minimum = configuredVehicleMinimumSoc(wb);
    return sample.valid && sample.observation?.value >= minimum ? Math.max(minimum, sample.value) : sample.value;
}

function morningReserveSoc(wb, minimum) {
    const state = getState(`${CFG.root}.Vehicles.Wallbox${wb}.MobilityReserve_pct`);
    const reserve = numericValue(state?.val);
    return state && !state.q && reserve !== null && reserve >= 0 && reserve <= 100
        ? Math.min(reserve, minimum) : minimum;
}

// These quarters authorize only the daily minimum. Optional price charging
// and a booked trip keep their own energy and grid permissions.
let morningPriceCurve = null;

function morningTariffSlots(now, deadline, priceContext) {
    const minute = Math.floor(now / 60000);
    const key = JSON.stringify([priceContext.energyDynamic, priceContext.gridDynamic, priceContext.energySource,
        priceContext.gridSource, priceContext.fixedEnergy, priceContext.fixedGrid, priceContext.adders, priceContext.vatPct,
        priceContext.energyBasis, priceContext.energySeries?.sourceTs, priceContext.gridSeries?.sourceTs,
        priceContext.tariff?.year, priceContext.tariff?.values, nativeConfig.gridTariffRules, nativeConfig.gridTariffBasis]);
    const current = evaluatePriceAt(now, priceContext);
    if (!current.valid) return [];
    if (morningPriceCurve?.minute === minute && morningPriceCurve.deadline === deadline
        && morningPriceCurve.key === key && morningPriceCurve.currentCt === current.totalCt) return morningPriceCurve.slots;
    const end = deadline - departureFinishReserveMs;
    const slots = [];
    for (let at = Math.floor(now / 900000) * 900000; at < end; at += 900000) {
        const from = Math.max(now, at), until = Math.min(at + 900000, end);
        const price = evaluatePriceAt(from, priceContext, until - from);
        if (!price.valid || !Number.isFinite(price.totalCt)) return [];
        slots.push({from: at, until, ct: price.totalCt});
    }
    slots.sort((a, b) => a.ct - b.ct || b.from - a.from);
    morningPriceCurve = {minute, deadline, key, currentCt: current.totalCt, slots};
    return slots;
}

function mergeMorningTariffQuarters(quarters) {
    const windows = [];
    for (const slot of [...quarters].sort((a, b) => a.from - b.from)) {
        const last = windows.at(-1);
        if (last && last.until === slot.from && last.ct === slot.ct) last.until = slot.until;
        else windows.push({...slot});
    }
    return windows;
}

function selectMorningTariffWindows(slots, needed, available) {
    let usable = 0;
    const selected = [];
    for (const slot of slots) {
        usable += available(slot.from, slot.until);
        selected.push(slot);
        if (usable >= needed) break;
    }
    return usable >= needed ? mergeMorningTariffQuarters(selected) : [];
}

function morningTariffWindows(now, deadline, window, priceContext, running = null, grantedW = 0, pacingHoursAt = null) {
    if (!(window.hours > 0 && Number.isFinite(window.hours))) return [];
    let slots = morningTariffSlots(now, deadline, priceContext);
    if (!slots.length) return [];
    if (running) {
        // Keep an already started, equally cheap contiguous window while the
        // SoC rises. A newly cheaper tariff can still displace its quarters.
        const inRun = s => s.ct === running.ct && s.from < running.until && s.until > now;
        slots = [...slots].sort((a, b) => a.ct - b.ct || Number(inRun(b)) - Number(inRun(a))
            || (inRun(a) ? a.from - b.from : b.from - a.from));
    }
    const available = (from, until) => Math.max(0, until - Math.max(now, from));
    // Slot boundaries use integer milliseconds. A duration capped at the end
    // of the cheap block must still fit after converting hours back to ms.
    const fastest = selectMorningTariffWindows(slots, Math.round(window.hours * 3600000), available);
    if (!fastest.length) return fastest;
    const cheapest = slots[0].ct;
    const mixed = fastest.some(w => w.ct !== cheapest);
    const active = fastest.find(w => w.ct === cheapest && w.from <= now && now < w.until);
    const continuing = running?.ct === cheapest && running.from <= now && now < running.until;
    if (mixed && !(active && continuing)) return fastest;
    const cheapSlots = slots.filter(s => s.ct === cheapest);
    // Keep every quarter reserved with the 20% allowance. In a running cheap
    // block that allowance alone can cross into a dearer tier. Pace the actual
    // remaining energy if this block alone can finish it with room to recover.
    const blocks = mixed ? [active] : mergeMorningTariffQuarters(cheapSlots)
        .filter(b => fastest.some(w => w.from < b.until && w.until > b.from));
    const room = blocks.reduce((ms, b) => ms + available(b.from, b.until), 0);
    // A rounding correction may pace the running block. Future reservations
    // across a tariff gap still use the full, independently qualified demand.
    const hoursAt = active && continuing && blocks.length === 1 && pacingHoursAt || window.hoursAt;
    const fullMs = window.hoursAt(window.powerW) * 3600000;
    if (mixed && fullMs + 60000 >= room) return fastest;
    const eligible = mixed ? null : cheapSlots.filter(s => blocks.some(b => s.from >= b.from && s.until <= b.until));
    const heldW = continuing && blocks.some(b => b.from <= now && now < b.until)
        ? Math.min(grantedW, running.powerW ?? window.powerW, Math.floor(window.powerW / window.stepW) * window.stepW) : 0;
    for (let amps = Math.max(6, Math.ceil(window.minA)); amps * window.stepW <= window.powerW; amps++) {
        const watts = amps * window.stepW;
        const hours = hoursAt(watts);
        const needed = Math.round((mixed ? hours : Math.max(window.hours, hours)) * 3600000);
        // In a single block the extra minute for a reduction covers actual
        // charging time. Keep split reservations across gaps conservative.
        const lowerMs = blocks.length === 1 ? Math.round(hours * 3600000) : needed;
        if (needed > room || watts < heldW && room - lowerMs < 60000) continue;
        const selected = mixed ? fastest : selectMorningTariffWindows(eligible, needed, available);
        let powerW = watts, raiseSince;
        // A few Wh near a whole-amp threshold can reverse the request on the
        // next meter tick. Qualify only a recoverable one-amp increase, and
        // only on the current grant. A larger deficit or tightening cap wins now.
        if (active && blocks.length === 1 && heldW === grantedW && running?.powerW === heldW
            && heldW >= Math.max(6, window.minA) * window.stepW && watts === heldW + window.stepW
            && fullMs + 60000 < room && hoursAt(heldW) * 3600000 <= room + 20000) {
            const since = Number.isFinite(running.raiseSince) && running.raiseSince <= now ? running.raiseSince : now;
            if (now - since < 30000) { powerW = heldW; raiseSince = since; }
        }
        return selected.map(w => {
            if (w.from <= now && now < w.until && w.ct === cheapest)
                return {...w, powerW, ...(raiseSince == null ? {} : {raiseSince, raiseToW: watts})};
            return mixed ? w : {...w, powerW: watts};
        });
    }
    return fastest;
}

function morningPowerFits(duty, watts) {
    return Math.abs(duty.window.hoursAt(watts) * watts - duty.window.hoursAt(1)) < 0.001;
}

function morningGridPeak(now, house, placements, averaged) {
    return Math.max(...house.map(h => h.valueW + placements.reduce((sum, {duty, slot}) => {
        const from = Math.max(now, slot.from);
        const until = Math.min(slot.until, from + duty.window.hoursAt(slot.powerW) * 3600000);
        const overlap = Math.max(0, Math.min(until, h.timestamp + 900000) - Math.max(from, h.timestamp));
        return sum + slot.powerW * (averaged ? overlap / 900000 : Number(overlap > 0));
    }, 0)));
}

// The last valid, aligned site plan includes storage, thermal and appliance
// load. Keep the forecast-only comparison as a second guard: neither a
// stale residual nor an unrelated flexible load may justify a higher peak.
function morningPeakProfiles(now, house) {
    if (!house?.length) return [];
    const residual = morningTrioResidual(now, house);
    return residual ? [house, residual] : [house];
}

function morningPeakComparison(now, profiles, original, candidate) {
    if (!profiles.length) return null;
    const scores = profiles.map(series => ({
        before: morningGridPeak(now, series, original, true),
        after: morningGridPeak(now, series, candidate, true),
        reservedBefore: morningGridPeak(now, series, original, false),
        reservedAfter: morningGridPeak(now, series, candidate, false)
    }));
    if (scores.some(s => s.after > s.before + 1e-6 || s.reservedAfter > s.reservedBefore + 1e-6)) return null;
    return scores.at(-1);
}

// Larger minimum-current plans can overlap at the end of one cheap block.
// Try advancing one flexible duty at a higher current without moving its peer.
function morningPeakChoice(now, a, b, block, house) {
    const duties = [a, b];
    if (duties.some(d => d.slot.ct !== block.ct || d.slot.from < block.from
        || d.slot.until > block.until || d.slot.from >= d.due || !Number.isFinite(d.slot.powerW))) return null;
    // Keep an accepted reservation across rolling forecasts/SoC updates, as
    // long as it still fits and the peer's independent window has not moved
    // into it. Never swap the running cars just to improve a forecast peak.
    for (const [d, peer] of [[a, b], [b, a]]) {
        const held = d.held;
        if (!held || held.peer !== peer.index || held.ct !== block.ct || held.from < block.from
            || held.until > peer.slot.from || held.until <= now || held.from >= d.due
            || (!house && held.from > now)
            || held.powerW > d.window.powerW || held.powerW < Math.max(6, d.window.minA) * d.window.stepW
            || held.powerW % d.window.stepW !== 0 || !morningPowerFits(d, held.powerW)) continue;
        const needed = Math.max(d.window.hours, d.window.hoursAt(held.powerW)) * 3600000;
        if (needed <= held.until - Math.max(now, held.from)) {
            const original = duties.map(duty => ({duty, slot: duty.slot}));
            const candidate = [{duty: d, slot: held}, {duty: peer, slot: peer.slot}];
            if (held.from <= now || d.running || morningPeakComparison(now, morningPeakProfiles(now, house), original, candidate))
                return {index: d.index, slot: held};
        }
    }
    if (!house || duties.some(d => d.running || d.slot.from <= now) || a.slot.until <= b.slot.from || b.slot.until <= a.slot.from) return null;
    // The full stages remain in hoursAt(). A newly shifted duty is considered
    // only if its planned current is attainable throughout the missing SoC
    // range, so the partial final quarter uses the same energy as before.
    if (duties.some(d => !morningPowerFits(d, d.slot.powerW)
        || d.window.hoursAt(d.slot.powerW) * 3600000 > d.slot.until - d.slot.from)) return null;
    const original = duties.map(d => ({duty: d, slot: d.slot}));
    const profiles = morningPeakProfiles(now, house);
    let best = null;
    for (const [d, peer] of [[a, b], [b, a]]) {
        const from = Math.max(block.from, Math.ceil(now / 900000) * 900000);
        const until = peer.slot.from;
        if (from >= d.slot.from || from >= d.due || until <= from) continue;
        for (let amps = Math.max(6, Math.ceil(d.window.minA)); amps * d.window.stepW <= d.window.powerW; amps++) {
            const powerW = amps * d.window.stepW;
            const needed = Math.max(d.window.hours, d.window.hoursAt(powerW)) * 3600000;
            // Leave time for the normal current ramp and stop response; do not
            // use the next car's reserved quarter as a contingency buffer.
            if (needed + 300000 > until - from || !morningPowerFits(d, powerW)) continue;
            const slot = {from, until, ct: block.ct, powerW, peakShift: true, peer: peer.index};
            const candidate = [{duty: d, slot}, {duty: peer, slot: peer.slot}];
            const score = morningPeakComparison(now, profiles, original, candidate);
            if (score && score.after < score.before - 1e-6 && (!best || score.after < best.peak))
                best = {index: d.index, slot, peak: score.after};
            break; // Higher current cannot reduce the peak of this placement.
        }
    }
    return best;
}

let morningPeakForecast = null;
function morningPeakHouse(now, block) {
    const r = `${CFG.root}.Forecast`;
    const updated = getState(`${r}.LastUpdate`)?.val;
    if (!(updated > 0 && updated <= now && now - updated <= 1800000)) return null;
    const houseText = getState(`${r}.HouseLoad_48h_JSON`)?.val;
    const pvText = getState(`${r}.PV_48h_JSON`)?.val;
    if (!morningPeakForecast || morningPeakForecast.houseText !== houseText || morningPeakForecast.pvText !== pvText) {
        try {
            const houseSlots = JSON.parse(houseText), pvSlots = JSON.parse(pvText);
            const house = new Map(houseSlots.map(s => [s.timestamp, s.valueW]));
            const pv = new Map(pvSlots.map(s => [s.timestamp, s.valueW]));
            if (house.size !== houseSlots.length || pv.size !== pvSlots.length) return null;
            morningPeakForecast = {houseText, pvText, house, pv};
        } catch (_) { return null; }
    }
    const result = [];
    const observed = getState(`${CFG.root}.Actual.Baseload_W`);
    const observedAt = getState(`${CFG.root}.System.LastUpdate`)?.val;
    const observedValid = getState(`${CFG.root}.System.DataValid`)?.val === true
        && observed?.ack === true && !observed.q && Number.isFinite(observed.val) && observed.val >= 0
        && Number.isFinite(observedAt) && observedAt <= now && now - observedAt <= CFG.dataMaxAgeMs
        && observed.ts <= now && now - observed.ts <= CFG.dataMaxAgeMs;
    for (let timestamp = Math.max(block.from, Math.floor(now / 900000) * 900000); timestamp < block.until; timestamp += 900000) {
        let valueW = morningPeakForecast.house.get(timestamp);
        if (Number.isFinite(valueW) && timestamp <= now && now < timestamp + 900000 && observedValid)
            valueW = Math.max(valueW, observed.val);
        // This narrow optimization is for night-time grid charging. Leave PV
        // and mixed-price optimization to the existing planner.
        if (!Number.isFinite(valueW) || valueW < 0 || morningPeakForecast.pv.get(timestamp) !== 0) return null;
        result.push({timestamp, valueW});
    }
    return result.length ? result : null;
}

function morningTripBlocksCoordination(wb, now) {
    const trip = datedWallboxTrip(wb, now);
    // Keep an invalid booking or an overdue, session-bound duty independent.
    // A completed booking may still be displayed by the dashboard for days.
    return trip && (!trip.at || activeWallboxTrip(trip, now));
}

function morningPeakEligible(wb, now, soc) {
    return wallboxMorningEnabled(wb) && !morningTripBlocksCoordination(wb, now) && wallboxConnectionSince(wb)
        && getState(`${CFG.root}.Devices.Wallbox${wb}.Present`)?.val === true
        && [2, 3, 4].includes(readNumber(CFG.dp.wallboxCar[wb], 1))
        && Boolean(readNumber(CFG.dp.wallboxAllow[wb], 1))
        && getState(`${CFG.root}.Devices.Wallbox${wb}.NoDrawPaused`)?.val !== true
        && vehiclePhaseControl(wb, now).phaseControlValid && !manualMinimumCurrent(wb)
        && !vehiclePriceSetting(wb, 'PriceChargingEnabled', 'PriceChargingEnabled', false)
        && Number.isFinite(soc) && soc >= morningReserveSoc(wb, configuredVehicleMinimumSoc(wb))
        && soc < configuredVehicleMinimumSoc(wb);
}

function morningPeakDuty(index, now, morning, window) {
    const last = previousDeparturePlan(index)?.morning;
    const same = last?.at === morning.at && last.target === morning.target && last.connectedSince === morning.connectedSince;
    const previous = same ? last.windows?.find(s => s.until > now) : null;
    const first = morning.windows[0];
    if (!first || morning.windows.length > 1 && (!previous?.peakShift && !Number.isInteger(previous?.smoothPeer) && !previous?.smoothGroup && !previous?.smoothCompanion
        || morning.windows.some(s => s.ct !== first.ct || s.powerW !== first.powerW))) return null;
    return {index, slot: {...first, until: morning.windows.at(-1).until}, due: morning.latestStart, window,
        held: previous?.peakShift ? previous : null,
        groupHeld: same ? (last.windows || []).filter(s => s.until > now && s.smoothGroup) : [],
        companionHeld: same ? (last.windows || []).filter(s => s.until > now && s.smoothCompanion) : [],
        smoothHeld: same ? (last.windows || []).filter(s => s.until > now && Number.isInteger(s.smoothPeer)) : [],
        running: previous?.from <= now || getState(`${CFG.root}.Devices.Wallbox${index}.OutputActive`)?.val === true};
}

// Two independent one-phase duties can share a cheap block more evenly by
// increasing the longer duty before its peer starts, then reducing it during
// the overlap. This never borrows a more expensive quarter or changes a phase.
// Accept only untapered, positively identified separate phase reservations;
// keep the existing operator-budget and multi-car planning paths independent.
function smoothMorningPair(now, duties, block, house) {
    if (!house || duties.length !== 2) return null;
    const [long, short] = [...duties].sort((a, b) => b.window.hoursAt(1) - a.window.hoursAt(1) || a.index - b.index);
    const step = long.window.stepW, quarter = 900000;
    const legs = [long, short].map(d => Number(nativeConfig[`wb${d.index}SinglePhaseGridPhase`]));
    if (!legs.every(leg => [1, 2, 3].includes(leg)) || legs[0] === legs[1]
        || !(step > 0) || duties.some(d => d.window.phases !== 1 || d.window.stepW !== step
            || d.window.operatorW !== Infinity || !Number.isFinite(d.window.limitA)
            || !Number.isFinite(d.window.hoursAt(1)) || d.window.hoursAt(1) <= 0)) return null;
    const minimum = d => Math.max(6, Math.ceil(d.window.minA)) * step;
    const capacity = slots => slots.reduce((wh, s) => wh + s.powerW * Math.max(0, s.until - Math.max(now, s.from)) / 3600000, 0);
    const valid = (d, slots, peer) => slots.length && slots.every((s, i) => s.ct === block.ct
        && s.smoothPeer === peer.index && Math.max(s.from, Math.floor(now / quarter) * quarter) >= block.from
        && s.until <= block.until && s.until > Math.max(s.from, now) && (!i || slots[i - 1].until === s.from)
        && s.from % quarter === 0 && s.until % quarter === 0
        && s.powerW >= minimum(d) && s.powerW <= d.window.powerW && s.powerW % step === 0
        && morningPowerFits(d, s.powerW))
        && slots.at(-1).until - Math.max(now, slots[0].from) >= d.window.hours * 3600000
        && capacity(slots) + 1e-6 >= d.window.hoursAt(1);
    const profiles = morningPeakProfiles(now, house);
    const original = duties.map(duty => ({duty, slot: duty.slot}));
    const baselines = profiles.map(series => morningGridPeak(now, series, original, true));
    function reservedScore(ls, ss) {
        const peak = profiles.map(() => -Infinity);
        let square = 0;
        for (const [i, h] of house.entries()) {
            const activeW = slots => slots.find(s => s.from < h.timestamp + quarter && s.until > Math.max(now, h.timestamp))?.powerW ?? 0;
            const lw = activeW(ls), sw = activeW(ss);
            if (h.valueW + lw > long.window.limitA * 230 || h.valueW + sw > short.window.limitA * 230) return null;
            profiles.forEach((series, k) => {
                const total = series[i].valueW + lw + sw;
                peak[k] = Math.max(peak[k], total);
                if (k === profiles.length - 1) square += total * total;
            });
        }
        return {peak, square};
    }
    const heldLong = long.smoothHeld || [], heldShort = short.smoothHeld || [];
    if (valid(long, heldLong, short) && valid(short, heldShort, long)) {
        const score = reservedScore(heldLong, heldShort);
        // Keep a started, feasible reservation. Before its start, changing
        // storage/heat/appliance plans may make the independent schedule safer.
        if (score && (duties.some(d => d.running) || score.peak.every((p, i) => p <= baselines[i] + 1e-6)))
            return {[long.index]: heldLong, [short.index]: heldShort};
    }
    // Do not reshuffle an established charge to chase a forecast. A changed
    // connection, price or remaining energy that invalidates a held plan
    // falls back to the existing independently qualified schedules.
    if (duties.some(d => d.running || d.slot.from <= now || d.slot.ct !== block.ct
        || d.slot.from < block.from || d.slot.until > block.until
        || !morningPowerFits(d, d.slot.powerW)
        || d.window.hoursAt(d.slot.powerW) * 3600000 > d.slot.until - d.slot.from)) return null;
    const from = Math.max(block.from, Math.ceil(now / quarter) * quarter), split = short.slot.from, end = block.until;
    if (split <= from || split >= end || short.slot.until !== end || long.slot.until !== end
        || long.slot.from >= split || short.slot.powerW !== minimum(short)
        || (split - from) % quarter || (end - split) % quarter || from >= long.due) return null;
    const solo = (split - from) / quarter, overlap = (end - split) / quarter;
    const shortSlots = [{...short.slot, smoothPeer: long.index}];
    if (!valid(short, shortSlots, long)) return null;
    const minA = Math.ceil(minimum(long) / step), maxA = Math.floor(long.window.powerW / step);
    const neededWh = long.window.hoursAt(1);
    let best = null;
    for (let a = minA; a <= maxA; a++) {
        for (let b = minA; b <= maxA; b++) {
            // At most one extra one-amp stage, and only in the solo section.
            // This bounds changes even when forecast house load fluctuates.
            const high = Math.max(0, Math.ceil((neededWh + b * step / 60) * 4 / step - a * solo - b * overlap));
            if (high > solo || high > 0 && a >= maxA) continue; // one minute for normal pickup
            const wh = step * (a * solo + high + b * overlap) / 4;
            for (const highFirst of high && high < solo ? [true, false] : [true]) {
                const slots = [];
                const add = (start, until, amps) => {
                    if (until <= start) return;
                    const powerW = amps * step, last = slots.at(-1);
                    if (last?.powerW === powerW) last.until = until;
                    else slots.push({from: start, until, powerW, ct: block.ct, smoothPeer: short.index});
                };
                if (highFirst) {
                    add(from, from + high * quarter, a + 1);
                    add(from + high * quarter, split, a);
                } else {
                    add(from, split - high * quarter, a);
                    add(split - high * quarter, split, a + 1);
                }
                add(split, end, b);
                if (!valid(long, slots, short)) continue;
                const score = reservedScore(slots, shortSlots);
                if (!score || score.peak.some((p, i) => p > baselines[i] + 1e-6)) continue;
                const peak = score.peak.at(-1);
                if (!(peak < baselines.at(-1) - 1e-6) || best && (peak > best.peak || peak === best.peak
                    && (slots.length > best.slots.length || slots.length === best.slots.length
                        && (score.square > best.square || score.square === best.square && wh >= best.wh)))) continue;
                best = {peak, square: score.square, slots, wh};
            }
        }
    }
    return best ? {[long.index]: best.slots, [short.index]: shortSlots} : null;
}

// Compare both arrangements on the last complete grid forecast. Removing the
// three published wallbox loads retains scheduled storage, heating and other
// consumption. Start-up without a previous grid plan uses the house forecast.
function morningTrioResidual(now, house) {
    const root = CFG.root + '.Plan.';
    const update = getState(root + 'LastUpdate');
    if (typeof parsePlanSeries !== 'function' || !house?.length || getState(root + 'Valid')?.val !== true || update?.ack !== true || update.q
        || !Number.isSafeInteger(update.val) || update.val > now || now - update.val > 20 * 60000) return null;
    const series = [];
    for (const name of ['GridPower', 'Wallbox0', 'Wallbox1', 'Wallbox2']) {
        const id = root + name + '_48h_JSON';
        const source = getState(id);
        if (source?.ack !== true || source.q) return null;
        series.push(parsePlanSeries(id));
    }
    const grid = series[0];
    const start = grid.findIndex(p => p?.timestamp === house[0].timestamp);
    if (start < 0) return null;
    const residual = [];
    for (const [i, h] of house.entries()) {
        const rows = series.map(s => s[start + i]);
        if (!rows.every(p => p?.timestamp === h.timestamp && Number.isFinite(p.valueW))) return null;
        const valueW = rows[0].valueW - rows[1].valueW - rows[2].valueW - rows[3].valueW;
        residual.push({timestamp: h.timestamp, valueW});
    }
    return residual;
}

// One unit is 1 A for one full quarter. Offset unusually busy quarters and
// place the rounding correction in a single run that minimizes the grid peak.
function morningTrioCurrents(units, {room, profiles}, step) {
    const n = room.length, center = Math.round(units / n);
    const means = profiles.map(loads => loads.reduce((sum, w) => sum + w, 0) / n);
    const busy = room.map((_, i) => profiles.some((loads, k) => loads[i] > means[k] + step));
    let best = null;
    for (const relieveBusy of busy.some(Boolean) ? [true, false] : [false]) {
        const amps = room.map((watts, i) => Math.min(Math.floor(watts / step),
            center - Number(relieveBusy && busy[i])));
        if (amps.some(a => a < center - 1)) return null;
        const delta = units - amps.reduce((sum, a) => sum + a, 0);
        const length = Math.abs(delta), direction = Math.sign(delta);
        for (let start = 0; start + length <= n; start++) {
            const candidate = amps.map((a, i) => i >= start && i < start + length ? a + direction : a);
            if (candidate.some((a, i) => a * step > room[i] || Math.abs(a - center) > 1
                || i && Math.abs(a - candidate[i - 1]) > 1)) continue;
            const grid = profiles.flatMap(loads => candidate.map((a, i) => loads[i] + a * step));
            const peak = Math.max(...grid);
            const spread = grid.reduce((sum, w) => sum + w * w, 0);
            if (!best || peak < best.peak || peak === best.peak && spread < best.spread)
                best = {amps: candidate, peak, spread};
            if (!length) break;
        }
    }
    return best?.amps ?? null;
}

function morningTrioBudget(now, house, duties, from, end, running) {
    const original = duties.map(duty => ({duty, slot: duty.slot}));
    const profiles = [], room = [];
    for (const series of [house, morningTrioResidual(now, house)]) {
        if (!series) continue;
        let peak = morningGridPeak(now, series, original, true);
        if (running) {
            const held = series.map(h => h.valueW + duties.reduce((sum, d) => sum +
                (d.groupHeld.find(s => s.from <= h.timestamp && h.timestamp < s.until)?.powerW ?? 0), 0));
            peak = Math.max(peak, ...held);
        }
        const loads = series.filter(h => h.timestamp >= from && h.timestamp < end).map(h => h.valueW);
        profiles.push(loads);
        for (const [i, w] of loads.entries()) room[i] = Math.min(room[i] ?? Infinity, peak - w);
    }
    return {room, profiles};
}

// Keep the current quarter intact during a correction. For a new reservation
// the shortest duty joins the other two as late as its minimum current allows.
function flexibleMorningTrio(now, cars, block, from, end, budget, step, fits, running) {
    const quarter = 900000, n = budget.room.length;
    if (!n || n * quarter !== end - from || budget.room.some(w => !Number.isFinite(w))) return null;
    for (const car of cars) {
        const w = car.d.window;
        const current = running && car.d.groupHeld[0];
        car.start = current ? Math.max(0, (current.from - from) / quarter) : 0;
        car.prefix = current && now < from && current.from < from ? {...current, until: from} : null;
        const pendingAh = car.prefix ? current.powerW / step * (from - now) / 3600000 : 0;
        car.neededWh = Math.max(car.ah * step, w.forecastWh ?? 0);
        const neededAh = car.neededWh / step;
        // An urgent reallocation can start in a partly elapsed quarter.
        // Size it with the average current and check the actual first stage
        // below, so elapsed minutes never count as delivered energy.
        const elapsed = !car.start ? Math.max(0, now - from) / 3600000 : 0;
        const correction = elapsed * Math.ceil(neededAh / (n / 4 - elapsed));
        car.units = Math.ceil(4 * (neededAh - pendingAh + correction) - 1e-8);
        if (car.units <= 0 || car.start >= n) return null;
    }
    // Keep an already reserved join time even if a different car now needs
    // the least energy. Never stop and restart a running charge to fill a gap.
    const [later, first, second] = [...cars].sort((a, b) => b.start - a.start);
    if (!running) later.start = Math.max(0, n - Math.max(1, Math.floor(later.units / later.min)));
    if (first.start || second.start) return null;
    for (const car of cars) {
        const start = from + car.start * quarter, count = n - car.start;
        if ((!running || car.start) && (start >= car.d.due || car.d.window.hours * 3600000 > end - start)) return null;
        if (car.units > count * car.max || !running && car.units < count * car.min) return null;
        car.units = Math.max(car.units, count * car.min);
    }
    const total = morningTrioCurrents(later.units + first.units + second.units, budget, step);
    if (!total) return null;
    const tail = n - later.start;
    later.amps = total.map((_, i) => i < later.start ? 0 : Math.floor(later.units / tail));
    const order = total.map((_, i) => i).slice(later.start).sort((a, b) => total[b] - total[a]);
    for (const i of order.slice(0, later.units % tail)) later.amps[i]++;
    // Divide the balance proportionally, then transfer whole amp-quarters
    // between the two cars without changing the common power in any slot.
    const rest = total.map((a, i) => a - later.amps[i]);
    first.amps = rest.map(a => Math.max(first.min, a - second.max,
        Math.min(first.max, a - second.min, Math.round(a * first.units / (first.units + second.units)))));
    let delta = first.units - first.amps.reduce((sum, a) => sum + a, 0);
    // Spread rounding across the span. Never put a multi-amp correction
    // into the first quarter while other quarters can share it.
    while (delta) {
        const change = Math.sign(delta), before = delta;
        for (let i = 0; delta && i < n; i++) {
            const a = first.amps[i] + change;
            if (!fits(first, a) || !fits(second, rest[i] - a)) continue;
            first.amps[i] = a;
            delta -= change;
        }
        if (delta === before) return null;
    }
    second.amps = rest.map((a, i) => a - first.amps[i]);
    const smoothGroup = [from, end, ...cars.map(c => [c.d.index, ...c.amps].join(','))].join('|');
    const plan = {};
    for (const car of cars) {
        const slots = plan[car.d.index] = car.prefix ? [{...car.prefix, smoothGroup}] : [];
        for (let i = car.start; i < n; i++) {
            const amps = car.amps[i], powerW = amps * step;
            if (!fits(car, amps)) return null;
            const start = from + i * quarter, until = start + quarter;
            if (slots.at(-1)?.powerW === powerW) slots.at(-1).until = until;
            else slots.push({from: start, until, ct: block.ct, powerW, smoothGroup});
        }
        const wh = slots.reduce((sum, s) => sum + s.powerW * (s.until - Math.max(now, s.from)) / 3600000, 0);
        if (wh + 1e-6 < car.neededWh) return null;
    }
    return plan;
}

// Two cars share the first stage. When the third joins, the first two give
// up precisely its current. Bound the total by the original grid peak and
// leave the last cheap quarter free for pickup delays and live recovery.
function smoothMorningTrio(now, duties, block, house, holdOnly = false) {
    if (!house?.length || !duties.length || getState(`${CFG.root}.Control.GridOperatorLimitActive`)?.val === true) return null;
    // Before the first group stage a revised house or flexible-load forecast
    // can still make the independent schedule better. Re-evaluate the choice.
    const started = duties.some(d => d.groupHeld?.some(s => s.from <= now));
    if (holdOnly && !started) return null;
    const quarter = 900000;
    const recovering = started && duties.every(d => d.groupHeld?.at(-1)?.until === block.until);
    const end = recovering ? block.until : block.until - departureFinishReserveMs;
    const legs = [0, 1, 2].map(wb => Number(nativeConfig[`wb${wb}SinglePhaseGridPhase`]));
    if (new Set(legs).size !== 3 || !legs.every(p => [1, 2, 3].includes(p)) || end <= now) return null;
    const step = duties[0].window.stepW;
    const peakHouse = Math.max(...house.filter(h => h.timestamp < end).map(h => h.valueW));
    if (!(step > 0) || !Number.isFinite(peakHouse)) return null;
    const cars = duties.map(d => {
        const w = d.window;
        return {d, ah: w.hoursAt(1) / step, min: Math.max(6, Math.ceil(w.minA)),
            // The forecast phase ceiling uses 230 V; a lower configured
            // voltage also bounds the actual amperes available to this car.
            max: Math.floor(Math.min(w.powerW, w.limitA * Math.min(step, 230) - peakHouse) / step)};
    }).sort((a, b) => a.ah / a.min - b.ah / b.min || a.d.index - b.d.index);
    if (cars.some(({d, ah, min, max}) => d.window.phases !== 1 || d.window.stepW !== step
        || d.window.operatorW !== Infinity || !Number.isFinite(ah) || ah <= 0
        || !Number.isFinite(max) || max < min)) return null;
    const fits = (car, amps) => Number.isInteger(amps) && amps >= car.min && amps <= car.max
        && morningPowerFits(car.d, amps * step);
    // Each participant must have observed the same group reservation in its
    // own plugged-in session. Recheck remaining energy and every live cap.
    // Once charging starts, the spare quarter can absorb a slow pickup.
    const group = cars[0].d.groupHeld?.[0]?.smoothGroup;
    const from = Math.max(block.from, Math.ceil(now / quarter) * quarter);
    let recoverable = true, changed = false;
    const holding = started && group && cars.every(car => {
        const slots = car.d.groupHeld;
        if (!slots?.length || slots.at(-1).until !== end || slots[0].from > now && slots[0].from >= car.d.due) return false;
        let remainingAh = 0;
        for (const [i, s] of slots.entries()) {
            const amps = s.powerW / step;
            if (s.smoothGroup !== group || s.ct !== block.ct || !fits(car, amps)
                || s.from % quarter || s.until % quarter || s.until <= Math.max(now, s.from)
                || Math.max(s.from, Math.floor(now / quarter) * quarter) < block.from
                || s.until > end || i && slots[i - 1].until !== s.from) return false;
            remainingAh += amps * (s.until - Math.max(now, s.from)) / 3600000;
        }
        const lastA = slots.at(-1).powerW / step;
        // Ignore small meter jumps and normal pickup delays. A surplus at
        // the minimum current cannot be reassigned without stopping a car.
        const gap = car.ah - remainingAh;
        if (gap > lastA * (block.until - end) / 3600000 + 1e-8) recoverable = false;
        if (Math.abs(gap) > Math.max(0.25, lastA * 3 / 60)
            && (gap > 0 || slots.some(s => s.powerW > car.min * step))) changed = true;
        return true;
    });
    if (holding && (changed || !recoverable) && cars.length === 3) {
        // Try to regain the spare quarter first. Only an otherwise missed
        // target justifies changing the running quarter immediately.
        const spans = [[from, block.until - departureFinishReserveMs]];
        if (!recoverable || recovering) spans.push([from, block.until]);
        if (!recoverable && from > now) spans.push([from - quarter, block.until]);
        for (const [start, finish] of spans) {
            if (finish <= start) continue;
            const budget = morningTrioBudget(now, house, duties, start, finish, true);
            const revised = flexibleMorningTrio(now, cars, block, start, finish, budget, step, fits, true);
            if (revised) return revised;
        }
    }
    if (holding && recoverable) return Object.fromEntries(cars.map(({d}) => [d.index, d.groupHeld]));
    if (holdOnly || cars.length !== 3 || cars.some(({d}) => d.running || d.slot.from <= now
        || d.slot.ct !== block.ct || d.slot.from < block.from || d.slot.until > block.until
        || !morningPowerFits(d, d.slot.powerW) || d.window.hoursAt(d.slot.powerW) * 3600000 > d.slot.until - d.slot.from)) return null;
    const hours = (end - from) / 3600000;
    if (hours <= 0 || from % quarter || end % quarter) return null;
    const original = duties.map(duty => ({duty, slot: duty.slot}));
    const baseline = morningGridPeak(now, house, original, true);
    const lateBaseline = duties.some(d => d.slot.from + d.window.hoursAt(d.slot.powerW) * 3600000 > end);
    const [later, first, second] = cars;
    const minimumTotal = Math.ceil(cars.reduce((sum, car) => sum + car.ah, 0) / hours - 1e-8);
    const budget = morningTrioBudget(now, house, duties, from, end, false);
    if (budget.room.length !== hours * 4) return null;
    const maxTotal = Math.floor(Math.min(...budget.room) / step);
    const laterA = Math.max(later.min, Math.ceil(later.ah / hours));
    if (!fits(later, laterA) || from >= Math.min(first.d.due, second.d.due)
        || first.d.window.hours > hours || second.d.window.hours > hours) return null;
    // Start the shortest duty at the latest whole quarter that fits. For
    // each tail current only the energy still owed in the first stage must
    // be assigned; the other car takes the complement of the total.
    const latest = Math.floor((end - later.ah / laterA * 3600000) / quarter) * quarter;
    for (let total = minimumTotal; total <= maxTotal; total++) {
        if (total * step + peakHouse === baseline && !lateBaseline) break;
        for (let split = latest; split > from; split -= quarter) {
            if (split >= later.d.due || later.d.window.hours * 3600000 > end - split) continue;
            const headHours = (split - from) / 3600000, tailHours = (end - split) / 3600000;
            for (let a = first.min; a <= Math.min(first.max, total - laterA - second.min); a++) {
                const b = total - laterA - a;
                if (!fits(first, a) || !fits(second, b)) continue;
                // Both initial currents are at least their later currents.
                const headA = Math.max(a, total - second.max, Math.ceil((first.ah - a * tailHours) / headHours - 1e-8));
                const headB = total - headA;
                if (headB < b || !fits(first, headA) || !fits(second, headB)
                    || headB * headHours + b * tailHours + 1e-8 < second.ah
                    || headA * headHours >= first.ah || headB * headHours >= second.ah) continue;
                // Wallbox rows publish one at a time. Never combine stages
                // from two different proposals at a rolling-plan boundary.
                const smoothGroup = [from, split, end, later.d.index, first.d.index, laterA, headA, a, headB, b].join(',');
                const slot = (start, until, amps) => ({from: start, until, powerW: amps * step, ct: block.ct, smoothGroup});
                const stages = (head, tail) => head === tail ? [slot(from, end, head)] : [slot(from, split, head), slot(split, end, tail)];
                return {[later.d.index]: [slot(split, end, laterA)], [first.d.index]: stages(headA, a), [second.d.index]: stages(headB, b)};
            }
        }
    }
    return flexibleMorningTrio(now, cars, block, from, end, budget, step, fits, false);
}

// Prefer one vehicle at a time at its minimum stable current. Use whole planner
// quarters so the real-time controller and the quarter-hour forecast agree on
// the handover. Reserve one quarter at the end of the cheap block for recovery.
function staggerMorningMinima(wb, now, duties, block, house, connected, companion = null) {
    const quarter = 900000;
    const priority = wallboxPriorityRequest(now).index;
    const ordered = [...duties].sort((a, b) => Number(b.index === priority) - Number(a.index === priority)
        || a.slot.from - b.slot.from || a.index - b.index);
    const order = ordered.map(d => d.index);
    function duration(d, powerW) {
        return Math.max(d.window.hours, d.window.hoursAt(powerW)) * 3600000;
    }
    const validHeld = d => {
        const s = d.held;
        if (!Array.isArray(s?.nightOrder) || s.preference !== priority || s.ct !== block.ct
            || Math.max(s.from, now) < block.from || s.until > block.until - departureFinishReserveMs || s.until <= now || s.from >= d.due
            || s.powerW !== Math.max(6, Math.ceil(d.window.minA)) * d.window.stepW || s.powerW > d.window.powerW
            || (!house && s.from > now)) return false;
        return s.nightOrder.includes(d.index) && s.nightOrder.every(i => connected.includes(i))
            && order.every(i => s.nightOrder.includes(i))
            && duration(d, s.powerW) <= s.until - Math.max(now, s.from);
    };
    // updateVehicles publishes one car at a time. A new series is computed
    // identically for each caller, and only a complete, compatible set is held.
    // Once a preceding car reaches its goal its follower keeps its own slot.
    if (duties.every(validHeld)) {
        const windows = duties.map(d => d.held).sort((a, b) => a.from - b.from);
        if (windows.every((s, i) => !i || windows[i - 1].until <= s.from)) {
            const original = duties.map(duty => ({duty, slot: duty.slot}));
            const candidate = duties.map(duty => ({duty, slot: duty.held}));
            if (companion) {
                original.push({duty: companion, slot: companion.slot});
                candidate.push({duty: companion, slot: companion.slot});
            }
            if (duties.some(d => d.running || d.held.from <= now)
                || morningPeakComparison(now, morningPeakProfiles(now, house), original, candidate))
                return duties.find(d => d.index === wb).held;
        }
    }
    if (duties.length < 2 || !house || duties.some(d => d.running || d.slot.from <= now)
        || !duties.some((d, i) => duties.slice(i + 1).some(other => d.slot.from < other.slot.until && other.slot.from < d.slot.until))) return null;
    let until = block.until - departureFinishReserveMs;
    const slots = new Map();
    for (const d of ordered.reverse()) {
        const powerW = Math.max(6, Math.ceil(d.window.minA)) * d.window.stepW;
        if (powerW > d.window.powerW) return null;
        const ms = duration(d, powerW);
        // Keep room for the wallbox start ramp, including at exact quarter boundaries.
        const from = Math.floor((until - ms - 60000) / quarter) * quarter;
        if (!Number.isFinite(from) || from < Math.max(now, block.from) || from >= d.due
            || !morningPowerFits(d, powerW)) return null;
        slots.set(d.index, {from, until, ct: block.ct, powerW, peakShift: true, nightOrder: order, preference: priority});
        until = from;
    }
    // A high household load in the earlier quarters can outweigh the
    // reduction at the wallboxes. Compare the same forecast and AC energy.
    const original = duties.map(d => ({duty: d, slot: d.slot}));
    const staged = duties.map(d => ({duty: d, slot: slots.get(d.index)}));
    if (companion) {
        const fixed = {duty: companion, slot: companion.slot};
        original.push(fixed);
        staged.push(fixed);
    }
    return morningPeakComparison(now, morningPeakProfiles(now, house), original, staged) ? slots.get(wb) : null;
}

// Keep the two short reservations unchanged. Fill the remaining grid-load
// valleys with the long, independently qualified duty in whole amp-quarters.
// Unlike a single constant current this can use the entire equal-price block
// without stacking the 6 A companions on top of its highest current.
function smoothMorningCompanion(now, long, pair, shortSlots, block, house, order) {
    const quarter = 900000, w = long.window, step = w.stepW;
    const duties = [long, ...pair];
    const legs = duties.map(d => Number(nativeConfig[`wb${d.index}SinglePhaseGridPhase`]));
    if (!house?.length || !order?.length || order.includes(long.index)
        || getState(`${CFG.root}.Control.GridOperatorLimitActive`)?.val === true
        || new Set(legs).size !== legs.length || !legs.every(p => [1, 2, 3].includes(p))
        || !(step > 0) || duties.some(d => d.window.phases !== 1 || d.window.stepW !== step
            || d.window.operatorW !== Infinity || !Number.isFinite(d.window.limitA)
            || d.slot.ct !== block.ct || !morningPowerFits(d, d.slot.powerW))
        || shortSlots.length !== pair.length || shortSlots.some((s, i) => !s || s.ct !== block.ct
            || s.powerW > pair[i].window.powerW || !morningPowerFits(pair[i], s.powerW))) return null;
    const marker = order.join(',');
    const held = (long.companionHeld || []).filter(s => s.smoothCompanion === marker && s.ct === block.ct && s.until <= block.until);
    const started = held.some(s => s.from <= now);
    if (!started && (long.running || long.slot.from <= now)) return null;
    const start = started ? Math.max(block.from, Math.floor(now / quarter) * quarter)
        : Math.max(block.from, Math.ceil(now / quarter) * quarter);
    const end = block.until;
    if (start >= end || start % quarter || end % quarter || !started && start >= long.due) return null;
    const minA = Math.max(6, Math.ceil(w.minA)), maxA = Math.floor(w.powerW / step);
    const need = Math.max(w.hoursAt(1), w.forecastWh ?? 0);
    if (!Number.isFinite(need) || need <= 0 || !Number.isFinite(maxA) || maxA < minA) return null;
    const profiles = morningPeakProfiles(now, house);
    const original = [{duty: long, slot: long.slot}, ...pair.map((duty, i) => ({duty, slot: shortSlots[i]}))];
    const occupied = (slots, timestamp) => slots.find(s => s.from <= timestamp && timestamp < s.until)?.powerW ?? 0;
    const loads = profiles.map(series => series.map(h => h.valueW +
        shortSlots.reduce((sum, s) => sum + occupied([s], h.timestamp), 0)));
    const bounds = profiles.map((series, k) => Math.max(morningGridPeak(now, series, original, false),
        ...(started ? series.map((h, i) => loads[k][i] + occupied(held, h.timestamp)) : [])));
    const usable = [];
    for (const [i, h] of house.entries()) {
        if (h.timestamp < start || h.timestamp >= end) continue;
        const max = Math.min(maxA, Math.floor((w.limitA * Math.min(step, 230) - h.valueW) / step),
            ...loads.map((series, k) => Math.floor((bounds[k] - series[i] + 1e-6) / step)));
        const peerFits = shortSlots.every((s, j) => h.valueW + occupied([s], h.timestamp)
            <= pair[j].window.limitA * Math.min(step, 230));
        if (!peerFits || max < minA) return null;
        const current = started && h.timestamp <= now ? occupied(held, h.timestamp) / step : 0;
        if (current && (!Number.isInteger(current) || current < minA || current > max || !morningPowerFits(long, current * step))) return null;
        usable.push({timestamp: h.timestamp, loads: loads.map(series => series[i]), max,
            current, hours: (h.timestamp + quarter - Math.max(now, h.timestamp)) / 3600000});
    }
    if (!usable.length || usable.length * quarter !== end - start) return null;
    const fits = a => a >= minA && a <= maxA && Number.isInteger(a) && morningPowerFits(long, a * step);
    // Keep an active quarter's accepted current. Replan subsequent quarters
    // using the latest demand and forecast, or use the independent deadline
    // fallback if that frozen quarter no longer leaves enough capacity.
    function fill(rows) {
        if (!rows.length || rows.length * quarter < w.hours * 3600000 && !started) return null;
        const amps = rows.map(r => r.current || minA);
        if (!amps.every(fits)) return null;
        const energy = () => rows.reduce((wh, r, i) => wh + amps[i] * step * r.hours, 0);
        const initial = energy();
        if (!started && initial > need) return null;
        // Allow one minute at the maximum current for start/response delays.
        // If a whole recovery quarter fits at the same peak, prefer it.
        const margin = maxA * step / 60;
        const required = need + margin;
        const increases = [];
        for (const [i, r] of rows.entries()) {
            if (r.current || r.hours !== 0.25) continue;
            for (let a = minA + 1; a <= r.max && fits(a); a++) {
                const peak = Math.max(...r.loads) + a * step;
                const spread = r.loads.reduce((sum, load) => sum + load + a * step, 0);
                increases.push({i, a, peak, spread});
            }
        }
        increases.sort((a, b) => a.peak - b.peak || a.spread - b.spread || a.i - b.i);
        let wh = initial;
        for (const {i, a} of increases) {
            if (wh + 1e-6 >= required) break;
            amps[i] = a;
            wh += step / 4;
        }
        // The minute of pickup margin is important for a new schedule,
        // but an already running duty may use it to recover a shortfall.
        if (wh + 1e-6 < (started ? need : required)) return null;
        const score = profiles.map((series, k) => Math.max(...series.map((h, i) => {
            const j = (h.timestamp - start) / quarter;
            return loads[k][i] + (j >= 0 && j < amps.length ? amps[j] * step : 0);
        })));
        if (score.some((p, k) => p > bounds[k] + 1e-6)) return null;
        return {amps, score, peak: Math.max(...score)};
    }
    const full = fill(usable), spare = fill(usable.slice(0, -1));
    const best = spare && (!full || spare.peak <= full.peak && spare.score.every((p, k) => p <= full.score[k])) ? spare : full;
    if (!best) return null;
    if (!started) {
        let owed = w.hoursAt(1);
        const averaged = usable.map((r, i) => {
            const wh = Math.min(owed, (best.amps[i] ?? 0) * step * r.hours);
            owed -= wh;
            return wh * 4;
        });
        if (profiles.some(series => Math.max(...series.map(h => {
            const i = (h.timestamp - start) / quarter;
            const shortW = pair.reduce((sum, d, j) => {
                const s = shortSlots[j], from = Math.max(now, s.from);
                const until = Math.min(s.until, from + d.window.hoursAt(s.powerW) * 3600000);
                return sum + s.powerW * Math.max(0, Math.min(until, h.timestamp + quarter) - Math.max(from, h.timestamp)) / quarter;
            }, 0);
            return h.valueW + shortW + (averaged[i] ?? 0);
        })) > morningGridPeak(now, series, original, true) + 1e-6)) return null;
    }
    // Before charging starts, only adopt an actual improvement over the
    // staggered baseline on both forecast profiles. Keep a feasible running
    // reservation when rolling estimates differ by less than one amp-step.
    if (!started && !best.score.some((p, k) => p < bounds[k] - 1e-6)) return null;
    if (started && held.length && held.every((s, i) => s.ct === block.ct && s.until <= end
        && s.from % quarter === 0 && s.until % quarter === 0 && (!i || held[i - 1].until === s.from)
        && fits(s.powerW / step))) {
        const previous = usable.map(r => occupied(held, r.timestamp) / step);
        const wh = usable.reduce((sum, r, i) => sum + previous[i] * step * r.hours, 0);
        const peaks = profiles.map((series, k) => Math.max(...series.map((h, i) => loads[k][i] + occupied(held, h.timestamp))));
        if (previous.every((a, i) => !a || a <= usable[i].max)
            && wh >= need && wh <= need + maxA * step / 60 + step / 4 + maxA * step * 3 / 60
            && peaks.every((p, k) => p <= bounds[k] + 1e-6 && p <= best.score[k] + step))
            return held;
    }
    const slots = [];
    for (const [i, a] of best.amps.entries()) {
        const from = usable[i].timestamp, until = from + quarter, powerW = a * step;
        if (slots.at(-1)?.powerW === powerW) slots.at(-1).until = until;
        else slots.push({from, until, ct: block.ct, powerW, smoothCompanion: marker});
    }
    return slots;
}

function coordinateMorningPeak(wb, now, soc, morning, window, prices) {
    if (!parallelWallboxChargingEnabled() || window.sequential !== 1 || !morning.windows.length
        || !morningPeakEligible(wb, now, soc)) return morning.windows;
    const own = morningPeakDuty(wb, now, morning, window);
    if (!own) return morning.windows;
    const duties = [own], connected = [wb];
    for (const index of [0, 1, 2]) {
        if (index === wb || !wallboxConnectionSince(index)
            || getState(`${CFG.root}.Devices.Wallbox${index}.Present`)?.val !== true
            || ![2, 3, 4].includes(readNumber(CFG.dp.wallboxCar[index], 1))
            || !Boolean(readNumber(CFG.dp.wallboxAllow[index], 1))) continue;
        connected.push(index);
        const sample = vehicleSocSample(index, now);
        const peerSoc = confirmedMorningSoc(index, sample);
        if (!sample.valid || morningTripBlocksCoordination(index, now) || manualMinimumCurrent(index)
            || vehiclePriceSetting(index, 'PriceChargingEnabled', 'PriceChargingEnabled', false)) return morning.windows;
        if (peerSoc >= configuredVehicleMinimumSoc(index)) {
            if (getState(`${CFG.root}.Devices.Wallbox${index}.OutputActive`)?.val === true
                && !own.held?.nightOrder?.includes(index) && !own.groupHeld.length && !own.companionHeld.length) return morning.windows;
            continue;
        }
        if (!morningPeakEligible(index, now, peerSoc)) return morning.windows;
        const peer = datedWallboxChargePlan(index, now, peerSoc, null, false, sample)?.morning;
        if (!peer || peer.at !== morning.at) return morning.windows;
        const peerWindow = wallboxChargeWindow(index, now, peerSoc, peer.target, peer.at, wallboxChargeTarget(index, now, null), peer.phases || 1);
        const other = morningPeakDuty(index, now, peer, peerWindow);
        if (peerWindow.sequential !== 1 || !other) return morning.windows;
        duties.push(other);
    }
    if (duties.length === 1 && !own.held?.nightOrder && !own.groupHeld.length && !own.companionHeld.length) return morning.windows;
    const slots = morningTariffSlots(now, morning.at, prices);
    const block = mergeMorningTariffQuarters(slots.filter(s => s.ct === slots[0]?.ct))
        .find(s => duties.every(d => d.slot.ct === s.ct && d.slot.from >= s.from && d.slot.until <= s.until));
    if (!block) return morning.windows;
    const house = morningPeakHouse(now, block);
    if (connected.length === 3 && own.groupHeld.length) {
        const held = smoothMorningTrio(now, duties, block, house, true);
        if (held) return held[wb];
    }
    if (duties.length === 2 && duties.some(d => d.smoothHeld.length)) {
        const held = smoothMorningPair(now, duties, block, house);
        if (held) return held[wb];
    }
    const fixedDuty = d => d.window.phases === 3 || d.due <= now;
    const staged = duties.some(fixedDuty) ? null : staggerMorningMinima(wb, now, duties, block, house, connected);
    if (staged) return [staged];
    // A long independent charge can occupy most of the cheap block. Keep
    // its original current and topology; the other two can often take turns.
    // Remember the pairing from their published reservations across replans
    // and after the first short charge reaches its target.
    const heldPair = duties.find(d => d.held?.nightOrder?.length === 2)?.held.nightOrder
        ?? duties.find(d => d.companionHeld.length)?.companionHeld[0].smoothCompanion.split(',').map(Number);
    let companion = heldPair && duties.find(d => !heldPair.includes(d.index));
    if (!companion && duties.length === 3) {
        const atMinimum = d => d.window.hoursAt(Math.max(6, Math.ceil(d.window.minA)) * d.window.stepW);
        companion = [...duties].sort((a, b) => atMinimum(b) - atMinimum(a) || a.index - b.index)[0];
    }
    if (companion && Number.isFinite(companion.slot.powerW)) {
        const pair = duties.filter(d => d !== companion);
        if (!pair.some(fixedDuty)) {
            const isCompanion = wb === companion.index;
            const shortSlots = pair.map(d => staggerMorningMinima(d.index, now, pair, block, house, connected, companion));
            if (shortSlots.every(Boolean) && (pair.length || companion.companionHeld.length)) {
                if (!isCompanion) return [shortSlots[pair.findIndex(d => d.index === wb)]];
                const order = heldPair ?? shortSlots[0]?.nightOrder;
                return smoothMorningCompanion(now, companion, pair, shortSlots, block, house, order) ?? morning.windows;
            }
        }
    }
    if (duties.some(fixedDuty)) return morning.windows;
    if (duties.length === 3) return smoothMorningTrio(now, duties, block, house)?.[wb] ?? morning.windows;
    if (duties.length !== 2) return morning.windows;
    // Larger sessions may still benefit from advancing one car at a higher
    // current without reducing the other car's independent reservation.
    for (const d of duties) d.held = d.held && !d.held.nightOrder
        ? {...d.held, from: Math.max(d.held.from, block.from)} : null;
    const choice = morningPeakChoice(now, own, duties[1], block, house);
    if (choice) return choice.index === wb ? [choice.slot] : morning.windows;
    return smoothMorningPair(now, duties, block, house)?.[wb] ?? morning.windows;
}

// Reserve whole amperes for simultaneous morning demands on their actual legs.
// Meet the minimum stable currents first, then each car's energy requirement.
// Non-morning bookings and manual controls retain their independent reservations.
function morningTariffDuties(wb, soc, now, hours, one, voltage) {
    if (one.sequential !== 1) return null;
    const efficiency = Math.max(0.5, Math.min(1, readNumber(`${CFG.root}.Config.VehicleChargingEfficiency_pct`, 90) / 100));
    const duties = [];
    for (const index of [wb, ...one.peers].sort((a, b) => a - b)) {
        const r = `${CFG.root}.Vehicles.Wallbox${index}`;
        const floor = configuredVehicleMinimumSoc(index);
        // Vehicles publish one by one. A resumed controller can already
        // have fresh observations for peers whose published row is still old.
        const sample = index === wb ? null : vehicleSocSample(index, now);
        const charge = index === wb ? soc : sample.valid ? confirmedMorningSoc(index, sample) : NaN;
        if (!wallboxMorningEnabled(index) || morningTripBlocksCoordination(index, now) || manualMinimumCurrent(index)
            || !Number.isFinite(charge) || charge < morningReserveSoc(index, floor)) return null;
        const wh = Math.max(0, floor - charge) * 10 * readNumber(`${CFG.root}.Config.Wallbox${index}VehicleCapacity_kWh`, 50) / efficiency;
        const leg = Number(nativeConfig[`wb${index}SinglePhaseGridPhase`] ?? 1);
        const topology = vehiclePhaseControl(index, now);
        const commission = Number(vehicleSetting(index, 'CommissioningMaxA', 6));
        const maxW = readNumber(`${CFG.root}.Config.Wallbox${index}MaxPower_W`, 11000);
        const max = phases => Math.floor(Math.min(commission, readNumber(`${r}.MaxCurrent${phases}P_A`, 16), maxW / (voltage * phases)));
        duties.push({index, soc: charge, goal: floor, leg: [1, 2, 3].includes(leg) ? leg : 0, need: wh / (hours * voltage),
            fixed: topology.phaseControlMode === 'script' && topology.confirmedPhases === 3,
            canSwitch: topology.phaseControlMode === 'ems' && topology.phaseFeedbackValid
                && getState(`${r}.PhaseSwitchEnabled`)?.val === true && readNumber(`${r}.MaximumPhases`, 1) >= 3,
            min1: Math.max(6, Math.ceil(readNumber(`${r}.MinCurrent1P_A`, 6))),
            min3: Math.max(6, Math.ceil(readNumber(`${r}.MinCurrent3P_A`, 6))), max1: max(1), max3: max(3)});
    }
    return duties;
}

function sharedMorningTariffWatts(duties, wb, phases, availableA, budgetW, voltage) {
    const legs = [availableA, availableA, availableA];
    let remaining = Math.floor(budgetW / voltage);
    const cars = duties.map(d => {
        const p = d.fixed || (d.index === wb ? phases === 3
            : d.canSwitch && d.need > Math.min(availableA, d.max1)) ? 3 : 1;
        return {index: d.index, p, legs: p === 3 || !d.leg ? [0, 1, 2] : [d.leg - 1],
            min: p === 3 ? d.min3 : d.min1, max: p === 3 ? d.max3 : d.max1, need: d.need, amps: 0};
    });
    const fits = (d, a) => a <= d.max - d.amps && a * d.p <= remaining && d.legs.every(i => legs[i] >= a);
    const grant = (d, a) => { d.amps += a; remaining -= a * d.p; for (const i of d.legs) legs[i] -= a; };
    for (const d of cars) {
        // If not every minimum fits, preserve the conservative equal share.
        if (!fits(d, d.min)) {
            const own = cars.find(c => c.index === wb);
            const count = Math.max(...own.legs.map(i => cars.filter(c => c.legs.includes(i)).length));
            const amps = Math.floor(Math.min(own.max, availableA / count, budgetW / (voltage * own.p * cars.length)));
            return Math.max(0, amps) * own.p * voltage;
        }
        grant(d, d.min);
    }
    // A one-ampere step consumes one or three amperes of the common budget.
    // Once the demands fit, divide the remaining contingency by charge time.
    for (;;) {
        let next = null, priority = -Infinity;
        for (const d of cars) {
            if (!fits(d, 1)) continue;
            const score = d.need / (d.amps * d.p);
            if (score > priority) { next = d; priority = score; }
        }
        if (!next) break;
        grant(next, 1);
    }
    return cars.find(d => d.index === wb).amps * phases * voltage;
}

// A common operator budget can fit the long charge alongside either short
// charge, even when it cannot supply all three together. Only use that extra
// headroom after both disjoint companion reservations have been validated.
function pairedMorningTariff(wb, now, at, duties, one, cheap, voltage) {
    if (duties?.length !== 3 || !Number.isFinite(one.operatorW)) return null;
    const blocks = mergeMorningTariffQuarters(cheap);
    if (blocks.length !== 1 || duties.some(d => !morningPeakEligible(d.index, now, d.soc))) return null;
    const block = blocks[0];
    const [long, ...short] = [...duties].sort((a, b) => b.need / b.min1 - a.need / a.min1 || a.index - b.index);
    const held = previousDeparturePlan(long.index)?.morning?.windows?.find(s => s.from <= now && now < s.until);
    const phases = long.fixed || (held?.phases === 3 || long.need > long.max1) && long.canSwitch ? 3 : 1;
    const requiredA = Math.max(phases === 3 ? long.min3 : long.min1, Math.ceil(long.need / phases));
    const minimumW = d => (d.fixed ? 3 * d.min3 : d.min1) * voltage;
    if (requiredA * phases * voltage + short.reduce((sum, d) => sum + minimumW(d), 0) <= one.operatorW) return null;
    const house = morningPeakHouse(now, block);
    if (!house) return null;
    const availableA = Math.floor(Math.max(0, one.limitA * 230 - Math.max(...house.map(h => h.valueW))) / voltage);
    const model = (d, p, cap) => wallboxChargeWindow(d.index, now, d.soc, d.goal, at,
        wallboxChargeTarget(d.index, now, null), p, cap);
    const primary = {...long, fixed: phases === 3, canSwitch: false};
    const longW = Math.min(...short.map(d => sharedMorningTariffWatts([primary, d], long.index, phases,
        availableA, one.operatorW, voltage)));
    const main = model(long, phases, longW);
    const room = block.until - Math.max(block.from, now);
    if (main.hoursAt(main.powerW) * 3600000 + 60000 > room) return null;
    const placements = [];
    for (const d of short) {
        const p = d.fixed ? 3 : 1, powerW = minimumW(d);
        if (sharedMorningTariffWatts([primary, d], d.index, p, availableA, one.operatorW, voltage) < powerW) return null;
        const window = model(d, p, powerW);
        if (window.powerW < powerW || window.hours * 3600000 >= room) return null;
        const from = Math.floor((block.until - window.hours * 3600000) / 900000) * 900000;
        const slot = {from, until: block.until, ct: block.ct, powerW};
        const morning = {at, target: d.goal, connectedSince: wallboxConnectionSince(d.index),
            latestStart: window.latestStart, windows: [slot]};
        placements.push(morningPeakDuty(d.index, now, morning, window));
    }
    const connected = duties.map(d => d.index);
    let staged = placements.map(d => staggerMorningMinima(d.index, now, placements, block, house, connected));
    if (staged.some(s => !s)) {
        // A restart can lose the paired slots while the first companion is
        // already charging. Give that car the current quarter and validate
        // the complete handover before restoring the long car's headroom.
        const active = placements.filter(d => d.running);
        if (active.length !== 1 || now < block.from || now >= block.until) return null;
        const first = active[0], next = placements.find(d => d !== first), quarter = 900000;
        const handover = Math.ceil((now + first.window.hours * 3600000 + 60000) / quarter) * quarter;
        const end = block.until - departureFinishReserveMs;
        if (handover >= next.due || handover + next.window.hours * 3600000 + 60000 > end) return null;
        const order = [first.index, next.index], preference = wallboxPriorityRequest(now).index;
        staged = placements.map(d => ({...d.slot,
            from: d === first ? Math.floor(now / quarter) * quarter : handover,
            until: d === first ? handover : end, peakShift: true, nightOrder: order, preference}));
    }
    if (wb === long.index) {
        const window = {...main, hours: Math.min(main.hours, room / 3600000)};
        return {window, cheapest: block.ct, paired: true};
    }
    const i = short.findIndex(d => d.index === wb);
    return {window: placements[i].window, cheapest: block.ct, paired: true, windows: [staged[i]]};
}

// A running, session-bound coordinated one-phase reservation must not
// disappear merely because a peer or a forecast invalidates peak coordination.
// Only the long companion is allowed to recover a just-ended stage; a short
// staggered duty must never reclaim its deliberate handover.
function morningContinuity(wb, now, soc, last, at, minimum, connectedSince, prices) {
    if (!connectedSince || last?.connectedSince !== connectedSince || last.at !== at || last.target !== minimum
        || !morningPeakEligible(wb, now, soc) || !parallelWallboxChargingEnabled()
        || getState(`${CFG.root}.Control.GridOperatorLimitActive`)?.val === true
        || getState(`${CFG.root}.Devices.Wallbox${wb}.OutputActive`)?.val !== true
        || vehiclePhaseControl(wb, now).confirmedPhases !== 1) return null;
    const long = s => s.smoothCompanion || s.ntContinuity;
    const active = last.windows?.find(s => s.from <= now && now < s.until
        && (long(s) || s.peakShift || s.smoothGroup || Number.isInteger(s.smoothPeer)))
        ?? last.windows?.findLast(s => long(s) && s.until <= now && now - s.until <= 60000);
    if (!active || active.phases === 3) return null;
    const slots = morningTariffSlots(now, at, prices);
    const block = mergeMorningTariffQuarters(slots.filter(s => s.ct === slots[0]?.ct))
        .find(s => s.from <= now && now < s.until && s.ct === active.ct);
    return block ? {block, long: !!long(active)} : null;
}

// A fallback stays in the already running cheap block, spreading the
// remaining tapered demand over it at the lowest feasible whole amperage.
// Do not retain obsolete coordination markers or buy across a tariff gap.
function continuousMorningWindows(now, window, block) {
    const room = block.until - now;
    for (let a = Math.max(6, Math.ceil(window.minA)); a * window.stepW <= window.powerW; a++) {
        const powerW = a * window.stepW;
        if (window.hoursAt(powerW) * 3600000 + 60000 <= room)
            return [{...block, powerW, ntContinuity: true}];
    }
    return null;
}

// A very small remaining minimum is a poor reason to interrupt an already
// running one-phase charge for a phase switch in the last tariff quarter.
// Only allow a brief immediate spill when one phase can still meet the
// actual morning deadline; a genuine larger deficit retains phase escalation.
function morningSinglePhaseTail(now, at, soc, minimum, window, continuity, prices) {
    if (!continuity || window.phases !== 1 || minimum - soc > 1
        || continuity.block.until - now > 900000) return null;
    const physicalMs = window.hoursAt(window.powerW) * 3600000;
    if (!(physicalMs > 0 && physicalMs <= 600000)
        || physicalMs <= continuity.block.until - now || now + physicalMs + 60000 > at - departureFinishReserveMs)
        return null;
    const powerW = Math.floor(window.powerW / window.stepW) * window.stepW;
    if (powerW < Math.max(6, window.minA) * window.stepW
        || !(window.hoursAt(powerW) * 3600000 <= 600000)) return null;
    const finish = now + window.hoursAt(powerW) * 3600000 + 60000;
    const slots = morningTariffSlots(now, at, prices).filter(s => s.until > now && s.from < finish);
    if (!slots.length) return null;
    return mergeMorningTariffQuarters(slots).map(s => ({...s, powerW, ntContinuity: true}));
}

// Compare the physical tapered energy with the remaining cheap quarters.
// Include modeled clipping in the duration at each possible whole-amp setting.
function morningTariffCapacity(wb, now, soc, target, morningGoal, at, prices, one, running, continuity = null) {
    const slots = morningTariffSlots(now, at, prices);
    if (!slots.length) return {window: one};
    const cheapest = slots[0].ct;
    const cheap = slots.filter(s => s.ct === cheapest);
    const duration = s => Math.max(0, s.until - Math.max(now, s.from)) / 3600000;
    const cheapHours = cheap.reduce((sum, s) => sum + duration(s), 0);
    const voltage = one.stepW / one.phases;
    const duties = morningTariffDuties(wb, soc, now, cheapHours, one, voltage);
    const paired = pairedMorningTariff(wb, now, at, duties, one, cheap, voltage);
    if (paired) return paired;
    const byLeg = new Map();
    for (const block of mergeMorningTariffQuarters(cheap)) {
        for (const load of morningPeakHouse(now, block) || [])
            byLeg.set(load.timestamp, Math.max(0, one.limitA * 230 - load.valueW) / voltage);
    }
    const candidate = phases => {
        const hardware = phases === one.phases ? one : wallboxChargeWindow(wb, now, soc, morningGoal, at, target, phases);
        const budgets = new Map();
        for (const s of cheap) {
            const a = Math.floor(byLeg.get(s.from) ?? one.limitA);
            budgets.set(a, (budgets.get(a) || 0) + duration(s));
        }
        const limits = [...budgets].map(([a, hours]) => ({hours, watts: duties
            ? sharedMorningTariffWatts(duties, wb, phases, a, one.operatorW, voltage)
            : Math.min(hardware.powerW, Math.floor(a / Math.max(1, one.peers.length + 1)) * voltage * phases)}));
        const cap = Math.max(...limits.map(s => s.watts));
        const model = wallboxChargeWindow(wb, now, soc, morningGoal, at, target, phases, cap);
        const hoursAt = watts => {
            if (!(watts > 0)) return model.hoursAt(watts);
            const effective = Math.min(watts, model.powerW);
            const lost = limits.reduce((sum, s) => {
                const usable = s.watts < model.minA * model.stepW ? 0 : s.watts;
                return sum + s.hours * (1 - Math.min(1, usable / effective));
            }, 0);
            return model.hoursAt(watts) + lost;
        };
        return {...model, hoursAt, hours: hoursAt(model.powerW) / 0.8};
    };
    let window = candidate(one.phases);
    const oneHours = window.hoursAt(window.powerW);
    const keepThree = running?.phases === 3 && running.ct === cheapest;
    if ((oneHours > cheapHours || keepThree) && one.phases !== 3
        && getState(`${CFG.root}.Vehicles.Wallbox${wb}.PhaseSwitchEnabled`)?.val === true
        && readNumber(`${CFG.root}.Vehicles.Wallbox${wb}.MaximumPhases`, 1) >= 3) {
        const topology = vehiclePhaseControl(wb, now);
        if (topology.phaseControlMode === 'ems' && topology.phaseFeedbackValid) {
            const three = candidate(3);
            if (three.hoursAt(three.powerW) < oneHours || keepThree && three.hoursAt(three.powerW) <= cheapHours) {
                const tail = morningSinglePhaseTail(now, at, soc, morningGoal, window, continuity, prices);
                if (tail) return {window, windows: tail, tail: true};
                window = three;
            }
        }
    }
    const physical = window.hoursAt(window.powerW);
    if (physical > cheapHours || !Number.isFinite(physical)) return {window};
    return {window: window.hours > cheapHours ? {...window, hours: cheapHours} : window, cheapest};
}

function morningChargeActive(morning, now) {
    return morning && (morning.latestStart > 0 && now >= morning.latestStart
        || morning.windows.some(slot => slot.from <= now && now < slot.until));
}

function scheduledWallboxFloor(plan, now) {
    let floor = !plan.tariffManaged && plan.latestStart > 0 && now >= plan.latestStart ? Math.max(plan.reserve, plan.gridGoal) : plan.reserve;
    if (morningChargeActive(plan.morning, now)) floor = Math.max(floor, plan.morning.target);
    return floor;
}

function datedWallboxChargePlan(wb, now, soc, trip = datedWallboxTrip(wb), coordinate = true, sample = null) {
    const daily = wallboxMorningEnabled(wb);
    const booked = activeWallboxTrip(trip, now) && vehicleSetting(wb, 'DeadlineEnabled', false) && (!daily || trip.soc != null);
    if (!daily && !booked) return null;
    const previous = previousDeparturePlan(wb);
    const minimum = configuredVehicleMinimumSoc(wb);
    const target = wallboxChargeTarget(wb, now, trip, minimum);
    const allowGrid = !!booked && (trip.allowGrid ?? vehicleSetting(wb, 'DeadlineTargetSocEnabled', false));
    const gridGoal = allowGrid ? (daily ? trip.soc : target) : minimum;
    const key = booked ? JSON.stringify([trip.clock, trip.soc, allowGrid, gridGoal]) : '';
    const reserve = daily ? morningReserveSoc(wb, minimum) : wallboxMobilityReserve(wb, minimum, now) ?? minimum;
    let latestStart = booked && (!daily || allowGrid) ? wallboxChargeWindow(wb, now, soc, gridGoal, trip.at, target).latestStart : 0;
    if (latestStart && previous?.key === key && previous.latestStart > 0 && previous.latestStart <= now)
        latestStart = Math.min(latestStart, previous.latestStart);
    const plan = {key, clock: booked ? trip.clock : '', at: booked ? trip.at : 0,
        requestedSoc: booked ? trip.soc : null, target, gridGoal, reserve, allowGrid, latestStart,
        ...(booked && trip.overdue ? {overdue: true} : {})};
    if (daily) {
        const connectedSince = wallboxConnectionSince(wb);
        const last = previous?.morning;
        // Keep an overdue minimum for the same plugged-in session until it
        // is reached. A car arriving after 06:00 gets the next local morning.
        const continued = connectedSince && last?.connectedSince === connectedSince && last.target === minimum
            && Number.isFinite(soc) && soc < minimum && last.latestStart > 0 && last.latestStart <= now;
        const at = continued && last.at <= now ? last.at : nextDepartureTimestamp('06:00', now);
        let window = wallboxChargeWindow(wb, now, soc, minimum, at, target, 1);
        let due = continued && last.at === at ? Math.min(last.latestStart, window.latestStart) : window.latestStart;
        let windows = [];
        let paired = false;
        let continuity, tail;
        let prices;
        if (reserve < minimum && window.hours > 0 && at > now && typeof readPriceContext === 'function') {
            prices = readPriceContext(now);
            if (prices.gridDynamic === true || prices.energyDynamic === true) {
                const running = connectedSince && last?.connectedSince === connectedSince && last.at === at && last.target === minimum
                    && last.windows?.find(slot => slot.from <= now && now < slot.until);
                continuity = !booked && morningContinuity(wb, now, soc, last, at, minimum, connectedSince, prices);
                const tariff = soc >= reserve ? morningTariffCapacity(wb, now, soc, target, minimum, at, prices, window, running, continuity) : {window};
                tail = tariff.tail === true;
                window = tariff.window;
                paired = tariff.paired === true;
                due = continued && last.at === at ? Math.min(last.latestStart, window.latestStart) : window.latestStart;
                if (due > now || Number.isFinite(tariff.cheapest) || tail) {
                    const grant = liveDepartureGrants[wb];
                    const grantedW = grant && grant.now <= now && now <= grant.validUntil
                        && grant.minimumSocPct === minimum && grant.phases * grant.voltage === window.stepW ? grant.watts : 0;
                    // Metered progress can pace a running charge; target and
                    // affordability always use the validated vehicle SoC.
                    let pacingHoursAt;
                    if (running && !booked && soc >= reserve && sample?.valid && sample.value === soc
                        && Number.isFinite(sample.morningPacingSoc) && sample.timestamp <= now + 1000 && now - sample.timestamp <= 60000) {
                        pacingHoursAt = wallboxChargeWindow(wb, now, sample.morningPacingSoc, minimum, at, target, window.phases, window.powerW).hoursAt;
                    }
                    windows = tariff.windows ?? morningTariffWindows(now, at, window, prices, running, grantedW, pacingHoursAt);
                    if (window.phases === 3) windows = windows.map(s => ({...s, phases: 3}));
                    // An older latest-start (also on upgrade) must not enable
                    // expensive gaps when future cheap quarters cover the duty.
                    if (windows.length && windows.every(s => s.ct === tariff.cheapest))
                        due = Math.max(due, windows.at(-1).from);
                }
            }
        }
        plan.morning = {at, target: minimum, latestStart: due, powerW: window.powerW, connectedSince, windows,
            ...(window.phases === 3 ? {phases: 3} : {}),
            ...(window.sequential > 1 ? {sequentialVehicles: window.sequential} : {})};
        if (coordinate && !paired && !tail && prices && windows.length && window.phases !== 3)
            plan.morning.windows = coordinateMorningPeak(wb, now, soc, plan.morning, window, prices);
        if (!tail && continuity?.long && window.phases === 1 && !paired
            && !plan.morning.windows.some(s => s.peakShift)) {
            const selected = plan.morning.windows;
            const active = selected.find(s => s.from <= now && now < s.until);
            const contiguous = active && selected.slice(selected.indexOf(active)).every((s, i, all) =>
                s.ct === continuity.block.ct && s.until <= continuity.block.until && (!i || all[i - 1].until === s.from));
            if (contiguous) {
                if (!active.smoothCompanion && !active.smoothGroup && !Number.isInteger(active.smoothPeer))
                    plan.morning.windows = selected.map(s => ({...s, ntContinuity: true}));
            } else {
                const fallback = continuousMorningWindows(now, window, continuity.block);
                if (fallback) plan.morning.windows = fallback;
            }
        }
    }
    if (booked && !trip.overdue && allowGrid && Number.isFinite(soc) && typeof freshPlanItem === 'function') {
        const point = freshPlanItem(`Wallbox${wb}`, null, now);
        const tariff = point?.bookedTariff;
        // A booking edit, reconnect, tariff revision or missed charge must not
        // postpone the independent latest-start fallback.
        if (tariff && tariff.key === key && tariff.connectedSince === wallboxConnectionSince(wb)
            && now < tariff.finish && (now < latestStart || soc + 0.01 >= tariff.startSoc
                || point.bookedPurchase && now < point.priceChargeUntil)
            && tariff.capacityKWh === readNumber(`${CFG.root}.Config.Wallbox${wb}VehicleCapacity_kWh`, 0)
            && tariff.efficiency === readNumber(`${CFG.root}.Config.VehicleChargingEfficiency_pct`, 90) / 100) {
            const price = evaluatePriceAt(now);
            if (price.valid && Number.isFinite(price.totalCt) && Math.abs(price.totalCt - tariff.ct) < 0.001)
                plan.tariffManaged = true;
        }
    }
    plan.floor = scheduledWallboxFloor(plan, now);
    return plan;
}

function nextDepartureTimestamp(timeText, now) {
    const text = String(timeText ?? '').trim();
    if (!text) return 0;
    const match = /^(\d{1,2}):(\d{2})$/.exec(text);
    if (!match) return 0;
    const hour = Number(match[1]), minute = Number(match[2]);
    if (hour > 23 || minute > 59) return 0;
    const departure = new Date(now);
    departure.setHours(hour, minute, 0, 0);
    if (departure.getTime() <= now) departure.setDate(departure.getDate() + 1);
    return departure.getTime();
}

function vehicleState(wb) {
    const r = `${CFG.root}.Vehicles.Wallbox${wb}`;
    const present = Boolean(getState(`${CFG.root}.Devices.Wallbox${wb}.Present`)?.val);
    const phaseControl = vehiclePhaseControl(wb);
    const now = Date.now();
    const booking = datedWallboxTrip(wb);
    const targetSoc = wallboxChargeTarget(wb, now, booking);
    const baseMinCurrent1pA = readNumber(`${r}.MinCurrent1P_A`, 6);
    const baseMinCurrent3pA = readNumber(`${r}.MinCurrent3P_A`, wb === 0 ? 0 : 6);
    const baseMaxCurrent1pA = readNumber(`${r}.MaxCurrent1P_A`, 32);
    const baseMaxCurrent3pA = readNumber(`${r}.MaxCurrent3P_A`, 16);
    const maximumPowerW = readNumber(`${r}.MaximumPower_W`, 11000);
    const requestedMinimumCurrentA = readNumber(`${r}.RequestedMinimumCurrent_A`, 0);
    const maxCurrent1pA = taperCurrentLimit(wb, readNumber(`${r}.SoC_pct`, 0),
        targetSoc, baseMaxCurrent1pA);
    const maxCurrent3pA = taperCurrentLimit(wb, readNumber(`${r}.SoC_pct`, 0),
        targetSoc, baseMaxCurrent3pA);
    const liveSoc = vehicleSocSample(wb, now);
    const currentSoc = vehiclePriceSocSample(wb, now, liveSoc);
    const efficiency = Math.max(0.5, Math.min(1,
        readNumber(`${CFG.root}.Config.VehicleChargingEfficiency_pct`, 90) / 100));
    const capacityKWh = readNumber(`${r}.Capacity_kWh`, 0);
    const deadlineEnabled = Boolean(vehicleSetting(wb, 'DeadlineEnabled', false));
    const priceSession = updateVehiclePriceSession(wb, {socValid: currentSoc.valid,
        gridEnergyKWh: Math.max(0, (targetSoc - currentSoc.value) / 100
            * capacityKWh / efficiency),
        departureTimestamp: readNumber(`${r}.DepartureTimestamp`, 0),
        deadlineEnabled, capacityKWh, efficiency});
    const nominalVoltage = Math.max(200, readNumber(`${CFG.root}.Config.WallboxNominalVoltage_V`, 230));
    const meter = booking ? wallboxDepartureMeter(wb, now, booking, liveSoc) : null;
    // The published SoC is rounded for display. A tenth of a percent can be
    // several amps when only a few minutes of the cheap window remain.
    const routineMorning = wallboxMorningEnabled(wb) && !wallboxDepartureAt(wb, now, booking);
    const morningSoc = routineMorning && liveSoc.valid ? confirmedMorningSoc(wb, liveSoc) : null;
    const chargeSoc = bookedChargeSoc(booking, liveSoc, meter,
        morningSoc ?? (booking ? priceSession.readinessSocPct ?? liveSoc.value : null) ?? numericValue(getState(`${r}.SoC_pct`)?.val));
    const trip = datedWallboxChargePlan(wb, now, getState(`${r}.SoCValid`)?.val === true ? chargeSoc : null, booking, true, liveSoc);
    const vehicle = {
        ...(trip ? {datedTrip: trip} : {}),
        ...(meter ? {departureMeter: meter} : {}),
        index: wb, nominalVoltage, efficiency,
        connected: Boolean(getState(`${r}.Connected`)?.val),
        socValid: Boolean(getState(`${r}.SoCValid`)?.val),
        socPct: morningSoc ?? readNumber(`${r}.SoC_pct`, 0),
        minimumSocPct: trip?.floor ?? readNumber(`${r}.MinimumSoC_pct`, 0),
        targetSocPct: targetSoc,
        release: present && phaseControl.phaseControlValid && Boolean(getState(`${r}.Release`)?.val)
            && getState(`${CFG.root}.Devices.Wallbox${wb}.NoDrawPaused`)?.val !== true
            && !(currentSoc.valid && priceSession.priceChargingEnabled && priceSession.priceSessionValid
                && priceSession.priceRemainingKWh <= 0)
            && (Boolean(getState(`${r}.SoCValid`)?.val)
                || getState(`${CFG.root}.Config.WallboxPlanWithoutSoC`)?.val === true
                || priceSession.priceSessionValid && priceSession.priceRemainingKWh > 0),
        mustCharge: Boolean(getState(`${r}.MustCharge`)?.val),
        belowMinimum: Boolean(getState(`${r}.BelowMinimum`)?.val),
        deadlineEnabled,
        ...(!wallboxMorningEnabled(wb) && !booking && deadlineEnabled && vehicleSetting(wb, 'DeadlineTargetSocEnabled', false) === true
            ? {deadlineTargetSocEnabled: true} : {}),
        capacityKWh,
        energyRequiredKWh: readNumber(`${r}.EnergyRequired_kWh`, 0),
        gridEnergyRequiredKWh: readNumber(`${r}.GridEnergyRequired_kWh`, 0),
        minimumPowerW: readNumber(`${r}.MinimumPower_W`, 1380),
        maximumPowerW,
        departureTimestamp: readNumber(`${r}.DepartureTimestamp`, 0),
        latestStartTimestamp: readNumber(`${r}.LatestStartTimestamp`, 0),
        priority: readNumber(`${r}.Priority`, 0),
        detectedPhases: readNumber(`${r}.DetectedPhases`, 1),
        selectedPriority: Boolean(getState(`${r}.SelectedPriority`)?.val),
        effectivePriorityScore: readNumber(`${r}.EffectivePriorityScore`, 0),
        maximumPhases: readNumber(`${r}.MaximumPhases`, wb === 0 ? 1 : 3),
        phaseSwitchEnabled: Boolean(getState(`${r}.PhaseSwitchEnabled`)?.val),
        ...priceSession,
        ...phaseControl,
        baseMinCurrent1pA, baseMaxCurrent1pA, maxCurrent1pA,
        minCurrent1pA: appliedMinimumCurrent(baseMinCurrent1pA, requestedMinimumCurrentA,
            Math.min(maxCurrent1pA, Math.floor(maximumPowerW / 230))),
        baseMinCurrent3pA, baseMaxCurrent3pA, maxCurrent3pA,
        minCurrent3pA: appliedMinimumCurrent(baseMinCurrent3pA, requestedMinimumCurrentA,
            Math.min(maxCurrent3pA, Math.floor(maximumPowerW / (230 * 3)))),
        manualMinimumCurrentA: readNumber(`${r}.ManualMinimumCurrent_A`, 0),
        lowSocMinimumCurrentA: readNumber(`${r}.LowSocMinimumCurrent_A`, 0),
        requestedMinimumCurrentA,
        legacyRelease: readNumber(`${r}.LegacySoCRelease`, 0),
        status: String(getState(`${r}.Status`)?.val || '')
    };
    const soc = (booking ? chargeSoc : trip?.morning ? vehicle.socPct : vehicle.readinessSocPct)
        ?? (vehicle.deadlineEnabled && vehicle.departureTimestamp ? qualifiedDepartureSoc[wb] : null) ?? vehicle.socPct;
    const readiness = vehicle.deadlineEnabled && wallboxReadinessPolicy(wb, vehicle.minimumSocPct, now,
        priceSession, vehicle.departureTimestamp, soc);
    return {...vehicle, departureSocPct: soc, minimumDeferred: trip ? soc >= trip.floor && soc < Math.max(trip.gridGoal, trip.morning?.target ?? 0)
        : readiness?.minimumByDeparture === true && soc < vehicle.minimumSocPct,
        ...departureReservation({...vehicle, socPct: soc, readyBy: readiness}, now, nominalVoltage, liveDepartureGrants[wb])};
}

function wallboxMeasuredReadinessSoc(wb, live = null) {
    const trip = datedWallboxTrip(wb);
    const booked = activeWallboxTrip(trip, Date.now()) && vehicleSetting(wb, 'DeadlineEnabled', false)
        && (trip.allowGrid ?? vehicleSetting(wb, 'DeadlineTargetSocEnabled', false));
    if (booked) {
        const sample = live ?? vehicleSocSample(wb);
        const soc = bookedChargeSoc(trip, sample, wallboxDepartureMeter(wb, Date.now(), trip, sample), null);
        if (soc !== null) return soc;
    }
    if (vehicleSetting(wb, 'SocEstimationEnabled', false) === true) {
        if (wallboxMorningEnabled(wb) && !wallboxDepartureAt(wb, Date.now(), trip))
            return confirmedMorningSoc(wb, live ?? vehicleSocSample(wb));
        return null;
    }
    if (!booked && (!wallboxReadinessEnabled(wb)
        || vehiclePriceSetting(wb, 'PriceChargingEnabled', 'PriceChargingEnabled', false) !== true)) return null;
    return vehicleState(wb).readinessSocPct ?? null;
}

// The parallel policy is explicitly configurable. Missing configuration keeps
// the previous sequence contract; installation supplies the new native default.
function parallelWallboxChargingEnabled() {
    const state = getState(`${CFG.root}.Config.WallboxParallelChargingEnabled`);
    return typeof state?.val === 'boolean' ? state.val
        : nativeConfig.wallboxParallelChargingEnabled === true;
}

function parallelWallboxVehicle(vehicle) {
    if (!vehicle?.belowMinimum) return vehicle;
    // Reserve each mandatory car's hardware or manual minimum first. The
    // single-phase WB0 SoC step can use remaining capacity afterwards.
    return {...vehicle,
        minCurrent1pA: Math.max(6, vehicle.baseMinCurrent1pA || 6,
            Math.min(vehicle.maxCurrent1pA, vehicle.manualMinimumCurrentA || 0)),
        minCurrent3pA: Math.max(6, vehicle.baseMinCurrent3pA || 6,
            Math.min(vehicle.maxCurrent3pA, vehicle.manualMinimumCurrentA || 0))};
}

function parallelLowSocTargetW(vehicle, voltage, availableW) {
    if (vehicle?.index !== 0 || vehicle.maximumPhases !== 1 || !vehicle.belowMinimum
        || !(vehicle.lowSocMinimumCurrentA > 0)) return 0;
    const availableA = Math.floor(Math.min(availableW, vehicle.maximumPowerW) / voltage);
    return Math.max(0, Math.min(vehicle.lowSocMinimumCurrentA, vehicle.maxCurrent1pA, availableA)) * voltage;
}

function allocateParallelWallboxWatts(candidates, budgetW, hardBudgetW = Infinity, phaseBudgetW = null) {
    const hard = Number.isFinite(hardBudgetW) ? Math.max(0, hardBudgetW) : Infinity;
    const watts = [0, 0, 0], admitted = [], waiting = [];
    const entries = candidates.filter(c => Number.isInteger(c.wb) && c.wb >= 0 && c.wb < 3)
        .filter((c, i, all) => all.findIndex(other => other.wb === c.wb) === i)
        .map(c => ({...c, capW: Math.max(0, Number(c.capW) || 0),
            minimumW: Math.max(0, Number(c.minimumW) || 0)}));
    let remaining = hard, minimumTotalW = 0;
    const phaseW = phaseBudgetW?.slice();
    // Admit the departure obligation before discretionary priority. A hard
    // ceiling can reduce a 9 A request to 8 A without dropping a usable car.
    const due = entries.filter(c => c.departureW > 0).sort(compareDepartureMinima);
    const room = c => {
        const phases = c.minimumPhases || 1;
        const phaseCap = !phaseW ? Infinity : phases === 3 ? Math.min(...phaseW) * 3 : phaseW[c.gridPhase] ?? 0;
        return Math.min(c.capW - watts[c.wb], remaining, phaseCap);
    };
    const add = (c, power) => {
        watts[c.wb] += power;
        minimumTotalW += power;
        remaining -= power;
        if (phaseW) {
            const phases = c.minimumPhases || 1;
            if (phases === 3) phaseW.forEach((_, phase) => { phaseW[phase] -= power / 3; });
            else phaseW[c.gridPhase] -= power;
        }
    };
    const admit = c => {
        if (c.minimumW <= 0) return;
        if (c.minimumW > room(c)) waiting.push(c.wb);
        else { admitted.push(c.wb); add(c, c.minimumW); }
    };
    due.forEach(admit);
    // If the hardware minima cannot run concurrently, finish the admitted
    // departure earlier so the waiting car can actually use the freed time.
    const sharingTime = waiting.length > 0;
    for (const c of due) {
        if (!watts[c.wb]) continue;
        const additional = Math.min(room(c), Math.max(0, (sharingTime ? c.capW : c.departureW) - watts[c.wb]));
        add(c, Math.floor(additional / c.stepW) * c.stepW);
    }
    entries.filter(c => !(c.departureW > 0)).forEach(admit);
    let extra = Math.max(0, Math.min(hard, Math.max(0, Number(budgetW) || 0),
        entries.reduce((sum, c) => sum + c.capW, 0)) - minimumTotalW);
    for (const c of entries) {
        if (waiting.includes(c.wb)) continue;
        const add = Math.min(extra, Math.max(0, c.capW - watts[c.wb]));
        watts[c.wb] += add;
        extra -= add;
    }
    return {watts, minimumTotalW, admitted, waiting};
}

function wallboxPriorityRequest(now = Date.now()) {
    const configured = numericValue(nativeConfig.wallboxPriority ?? -2);
    const source = String(nativeConfig.wallboxPrioritySource || 'auto');
    const external = source === 'external' || source === 'auto' && configured === -2;
    const state = external ? getState(CFG.dp.wallboxPriority) : null;
    const value = external ? numericValue(state?.val) : configured;
    const sourceLabel = external ? `extern: ${CFG.dp.wallboxPriority || 'nicht konfiguriert'}` : 'intern';
    // A preference is a retained user command, so ack=false is legitimate and
    // an unchanged timestamp does not expire it. It is not an actuator ACK.
    const sourceValid = ['auto', 'internal', 'external'].includes(source)
        && (!external || state && typeof state.ack === 'boolean' && !state.q
            && Number.isFinite(state.ts) && state.ts > 0 && state.ts <= now + 1000);
    const valid = Boolean(sourceValid && Number.isInteger(value) && [-2, -1, 0, 1, 2].includes(value));
    const explicit = valid && [0, 1, 2].includes(value);
    return {index: explicit ? value : -1, explicit, valid, source: sourceLabel,
        reason: !valid ? `Prioritaetsvorgabe ungueltig (${sourceLabel}); automatische Auswahl`
            : explicit ? `Manuelle Prioritaet Wallbox ${value} (${sourceLabel})`
                : `Automatische Auswahl (${sourceLabel}; keine manuelle Wallbox)`};
}

function wallboxPriorityVehicleUnplugged(priority, now) {
    if (!priority.explicit) return false;
    const car = vehiclePriceActualState(CFG.dp.wallboxCar[priority.index]);
    // The last acknowledged car state can remain unchanged while unplugged.
    return car?.ack === true && !car.q && Number.isFinite(car.ts)
        && car.ts > 0 && car.ts <= now + 1000 && numericValue(car.val) === 1;
}

function allWallboxesUnplugged(now) {
    const maximumAgeMs = Math.max(5, Number(nativeConfig.wallboxMeasurementMaxAgeS) || 30) * 1000;
    const confirmed = state => state?.ack === true && !state.q && Number.isFinite(state.ts)
        && state.ts > 0 && state.ts <= now + 1000;
    return [0, 1, 2].every(wb => {
        if (nativeConfig[`wb${wb}Present`] !== true
            && getState(`${CFG.root}.Devices.Wallbox${wb}.Present`)?.val !== true) return true;
        const car = vehiclePriceActualState(CFG.dp.wallboxCar[wb]);
        if (!confirmed(car) || now - car.ts > maximumAgeMs || numericValue(car.val) !== 1) return false;
        const connectionId = nativeConfig[`wb${wb}ConnectionId`];
        if (!connectionId) return true;
        const connection = vehiclePriceActualState(connectionId);
        return confirmed(connection) && [true, 1, '1'].includes(connection.val);
    });
}

function compareWallboxSocGap(a, b) {
    const gap = vehicle => vehicle.socValid ? Math.max(0, vehicle.targetSocPct - vehicle.socPct) : -1;
    return gap(b) - gap(a);
}

function updateVehicles() {
    const now = Date.now();
    const parallelCharging = parallelWallboxChargingEnabled();
    const parallelVoltage = Math.max(200, readNumber(`${CFG.root}.Config.WallboxNominalVoltage_V`, 230));
    const planWithoutSoc = Boolean(getState(`${CFG.root}.Config.WallboxPlanWithoutSoC`)?.val);
    const efficiency = Math.max(0.5, Math.min(1,
        readNumber(`${CFG.root}.Config.VehicleChargingEfficiency_pct`, 90) / 100));
    const priorityRequest = wallboxPriorityRequest(now);
    const selectedPriorityIndex = priorityRequest.index;
    write(`${CFG.root}.Control.WallboxPrioritySource`, priorityRequest.source);
    const legacyBasePriority = [0.02, 0.01, 0.03];
    const groupPlans = [];

    for (let wb = 0; wb < 3; wb++) {
        const r = `${CFG.root}.Vehicles.Wallbox${wb}`;
        const configuredPresent = Boolean(getState(`${CFG.root}.Devices.Wallbox${wb}.Present`)?.val);
        const car = vehiclePriceActualState(CFG.dp.wallboxCar[wb]);
        const carState = numericValue(car?.val);
        const connectionKnown = car?.ack === true && !car.q && car.ts > 0 && car.ts <= now + 1000 && [1, 2, 3, 4].includes(carState);
        const connected = configuredPresent && connectionKnown && carState !== 1;
        const socSample = vehicleSocSample(wb, now);
        const socValid = socSample.valid;
        const soc = socSample.value;
        const baseMinimum = configuredVehicleMinimumSoc(wb);
        const baseTarget = configuredVehicleTargetSoc(wb, baseMinimum);
        const booking = datedWallboxTrip(wb);
        const targetSoc = booking ? wallboxChargeTarget(wb, now, booking, baseMinimum) : baseTarget;
        const departureTimestamp = wallboxDepartureAt(wb, now, booking);
        const deadlineEnabled = Boolean(vehicleSetting(wb, 'DeadlineEnabled', false));
        const deadlineTargetSocEnabled = !wallboxMorningEnabled(wb) && !booking && deadlineEnabled && vehicleSetting(wb, 'DeadlineTargetSocEnabled', false) === true;
        const legacyRelease = Math.max(0, Math.min(2,
            Math.round(readNumber(CFG.dp.wallboxSocRelease[wb], 0))));
        const userRelease = Boolean(readNumber(CFG.dp.wallboxAllow[wb], 1));
        const capacity = Math.max(0.1,
            readNumber(`${CFG.root}.Config.Wallbox${wb}VehicleCapacity_kWh`, 50));
        const maximumPower = Math.max(0,
            readNumber(`${CFG.root}.Config.Wallbox${wb}MaxPower_W`, 11000));
        const reportedSoc = vehiclePriceSocSample(wb, now, socSample);
        const priceSession = updateVehiclePriceSession(wb, {socValid: reportedSoc.valid,
            gridEnergyKWh: Math.max(0, (targetSoc - reportedSoc.value) / 100 * capacity / efficiency), departureTimestamp,
            deadlineEnabled, capacityKWh: capacity, efficiency, now});
        const meter = wallboxDepartureMeter(wb, now, booking, socSample);
        const routineMorning = wallboxMorningEnabled(wb) && !departureTimestamp;
        const chargeSoc = bookedChargeSoc(booking, socSample, meter, routineMorning ? confirmedMorningSoc(wb, socSample)
            : (booking ? priceSession.readinessSocPct : null) ?? soc);
        const trip = datedWallboxChargePlan(wb, now, socValid ? chargeSoc : null, booking, true, socSample);
        const minimumSoc = trip?.floor ?? baseMinimum;
        const readinessSoc = trip?.morning || booking ? chargeSoc : priceSession.readinessSocPct ?? soc;
        const readiness = wallboxReadinessPolicy(wb, minimumSoc, now, priceSession, departureTimestamp, readinessSoc);
        const belowMinimum = socValid && readinessSoc < (readiness?.reservePct ?? minimumSoc);
        const phaseControl = vehiclePhaseControl(wb, now);
        const scriptPhases = getState(`${r}.PhaseSwitchEnabled`)?.val === true
            && phaseControl.phaseControlMode === 'script' && phaseControl.phaseFeedbackValid
            ? phaseControl.confirmedPhases : 0;
        const measuredPhaseCount = CFG.dp.wallboxPhaseCurrents[wb]
            .map(id => readNumber(id, 0))
            .filter(currentA => currentA > 5).length;
        const detectedPhases = measuredPhaseCount > 0 ? measuredPhaseCount
            : Math.max(1, Math.min(3, Math.round(readNumber(CFG.dp.wallboxPhases[wb], 1))));
        const phases = scriptPhases || detectedPhases;
        const manualMinimumA = manualMinimumCurrent(wb);
        // Legacy scripts may be stopped during EMS production. Their retained
        // socfrei=2 must not force grid charging all the way to target SoC.
        // The live, configured minimum is authoritative for low-SoC stages.
        const lowSocMinimumA = lowSocMinimumCurrent(wb, soc, belowMinimum ? 2 : 1);
        // Parallel service reserves one-phase minima for every below-minimum
        // car. The WB0 SoC boost uses capacity after these reservations.
        const parallelMinimum = parallelCharging && belowMinimum;
        const minimumPhases = parallelMinimum ? 1 : phases;
        const minimumVoltage = parallelMinimum ? parallelVoltage : 230;
        const baseMinimumA = Math.max(parallelMinimum ? 6 : 0,
            readNumber(`${r}.${minimumPhases === 3 ? 'MinCurrent3P_A' : 'MinCurrent1P_A'}`, 6));
        const requestedMinimumA = parallelMinimum ? Math.max(baseMinimumA, manualMinimumA)
            : Math.max(manualMinimumA, lowSocMinimumA);
        const configuredMaximumA = readNumber(`${r}.${minimumPhases === 3 ? 'MaxCurrent3P_A' : 'MaxCurrent1P_A'}`, 16);
        const taperedMaximumA = taperCurrentLimit(wb, soc, targetSoc, configuredMaximumA);
        const safeMaximumA = Math.max(0, Math.min(taperedMaximumA,
            Math.floor(maximumPower / (minimumVoltage * minimumPhases))));
        const effectiveMinimumA = appliedMinimumCurrent(baseMinimumA, requestedMinimumA, safeMaximumA);
        const minimumPower = effectiveMinimumA <= 0 ? 0 : parallelMinimum
            ? effectiveMinimumA * minimumVoltage : Math.max(
                readNumber(`${r}.DefaultMinimumPower_W`, 1380), effectiveMinimumA * 230 * phases);
        const missingBatteryKWh = socValid
            ? Math.max(0, (targetSoc - soc) / 100 * capacity)
            : 0;
        const gridEnergyKWh = missingBatteryKWh / efficiency;
        // An ordinary departure reserves only the minimum. Keep the upper
        // target for PV, price charging and the explicitly selected target deadline.
        const departureEnergyKWh = deadlineEnabled && !deadlineTargetSocEnabled
            ? Math.max(0, minimumSoc - readinessSoc) / 100 * capacity / efficiency : gridEnergyKWh;
        const chargingDurationMs = maximumPower > 0
            ? departureEnergyKWh / (maximumPower / 1000) * 60 * 60 * 1000
            : 0;
        const latestStartTimestamp = trip ? trip.latestStart : departureTimestamp > 0 && (!deadlineEnabled || socValid && chargingDurationMs > 0)
            ? departureTimestamp - chargingDurationMs : 0;
        const targetDeadlineDue = deadlineTargetSocEnabled && !readiness && latestStartTimestamp > 0
            && now >= latestStartTimestamp && !(priceSession.readinessSocPct !== undefined && readinessSoc >= minimumSoc);
        const socTargetReached = socValid && (soc >= targetSoc || booking && chargeSoc >= targetSoc);
        const manualPriceEligible = priceSession.priceSessionValid && priceSession.priceRemainingKWh > 0;
        const energyTargetReached = socValid && priceSession.priceChargingEnabled && priceSession.priceSessionValid
            && priceSession.priceRemainingKWh <= 0;
        const targetReached = socTargetReached || energyTargetReached;
        // socfrei is comparison telemetry only. A missing/stale legacy script
        // cannot veto a manual minimum or authorize import with invalid EMS SoC.
        // The same qualified (optionally energy-estimated) SoC and target gates
        // apply to ordinary charging and the explicit manual minimum.
        const manualMinimumActive = socValid && manualMinimumA > 0;
        const noDrawPaused = getState(`${CFG.root}.Devices.Wallbox${wb}.NoDrawPaused`)?.val === true;
        const mustCharge = configuredPresent && connected && userRelease && !targetReached && !noDrawPaused
            && phaseControl.phaseControlValid
            && (belowMinimum || manualMinimumActive || targetDeadlineDue);
        const release = configuredPresent && connected && userRelease && !targetReached && !noDrawPaused
            && phaseControl.phaseControlValid
            && (socValid || planWithoutSoc || manualPriceEligible);
        qualifiedDepartureSoc[wb] = socValid ? soc : null;
        if (!release || !socValid || readiness || readinessSoc >= minimumSoc
            || !trip?.morning && (!departureTimestamp || !deadlineEnabled)) liveDepartureGrants[wb] = null;
        const selectedPriority = selectedPriorityIndex === wb;
        // Keep the existing priority weights, using EMS minimum/must-charge
        // state and explicit user permission rather than external socfrei.
        let effectivePriorityScore = legacyBasePriority[wb];
        if (belowMinimum) effectivePriorityScore += 10;
        else if (mustCharge) effectivePriorityScore += 2;
        if (selectedPriority) effectivePriorityScore += 1;
        if (!userRelease) effectivePriorityScore -= 5;
        if (!connected) effectivePriorityScore -= 5;

        let status;
        if (!configuredPresent) status = 'Wallbox in Adapterkonfiguration deaktiviert';
        else if (!connected) status = 'Kein Fahrzeug angeschlossen';
        else if (!userRelease) status = 'Wallbox durch alw-Freigabe gesperrt';
        else if (!phaseControl.phaseControlValid) status = phaseControl.phaseControlMode === 'script'
            ? 'Skript-Phasensteuerung: bestaetigter go-e-Phasenmodus fehlt oder ist ungueltig'
            : 'Phasensteuerungsmodus ungueltig';
        else if (!socValid && !planWithoutSoc && !manualPriceEligible) status = 'SoC fehlt oder ist ungueltig';
        else if (noDrawPaused) status = wallboxAllocationPolicy.finishedPause(
            getState(`${CFG.root}.Devices.Wallbox${wb}.NoDrawPause_JSON`)?.val, now)
            ? 'Ladeende von Wallbox gemeldet; andere Fahrzeuge haben Vorrang; SoC und Fahrzeug-Ladelimit bitte pruefen'
            : '15 Minuten ohne Leistungsaufnahme; Ladeversuch pausiert, andere Fahrzeuge haben Vorrang';
        else if (socTargetReached) status = `Ziel-SoC erreicht (${soc} >= ${targetSoc} %)`;
        else if (energyTargetReached) status = 'Gemessene Ladeenergie deckt den Zielbedarf; warte auf naechsten SoC-Wert';
        else if (trip?.overdue && socValid && readinessSoc < trip.target)
            status = belowMinimum ? `Abfahrtszeit erreicht; Nachladung bis ${trip.gridGoal} %`
                : `Abfahrtszeit erreicht; PV-Ladung bis ${trip.target} % moeglich`;
        else if (trip?.morning && socValid && soc < trip.reserve)
            status = `Sofortladung bis zur Mobilitaetsreserve von ${trip.reserve} %`;
        else if (trip?.morning && socValid && soc < minimumSoc && trip.latestStart > 0 && now >= trip.latestStart)
            status = `Nachladung zur gebuchten Abfahrt auf ${trip.gridGoal} %`;
        else if (trip?.morning && socValid && soc < baseMinimum)
            status = morningChargeActive(trip.morning, now)
                ? `Morgenladung auf ${baseMinimum} % bis 06:00 Uhr` : `PV nutzbar, Mindest-SoC ${baseMinimum} % bis 06:00 Uhr`;
        else if (readiness?.backupUntil && socValid && readinessSoc < minimumSoc)
            status = (readiness.minimumByDeparture ? 'PV-Ueberschuss freigegeben, ' : 'Warten auf PV; ')
                + 'abgesicherte Nachladung ab '
                + new Date(readiness.releaseAt).toTimeString().slice(0, 5) + `, Mindest-SoC ${minimumSoc} % bis Abfahrt`;
        else if (readiness?.releaseAt && socValid && readinessSoc < minimumSoc)
            status = (belowMinimum ? 'Laden bis ' + readiness.reservePct + ' %' : 'Warten auf PV')
                + `; PV-Fenster ab ${new Date(readiness.releaseAt).toTimeString().slice(0, 5)}, Mindest-SoC ${minimumSoc} % bis Abfahrt`;
        else if (mustCharge && belowMinimum && readiness)
            status = `Pflichtladung: unter Mobilitaetsreserve ${readiness.reservePct} %`;
        else if (mustCharge && belowMinimum)
            status = parallelMinimum
                ? effectiveMinimumA > 0
                    ? `Parallele Mindestladung: unter Mindest-SoC; mindestens ${effectiveMinimumA} A einphasig angefordert; Mehrleistung nach Prioritaet`
                    : 'Parallele Mindestladung wartet: wirksame Stromgrenze unter zulaessigem Mindeststrom'
                : `Pflichtladung: unter Mindest-SoC; mindestens ${effectiveMinimumA} A`;
        else if (manualMinimumActive) status = `Manueller Mindeststrom aktiv: ${effectiveMinimumA} A`;
        else if (mustCharge && targetDeadlineDue) status = `Netzladung bis zum Ziel-SoC zur Abfahrt freigegeben (${targetSoc} %)`;
        else if (readiness && socValid && readinessSoc < minimumSoc)
            status = `Mindest-SoC ${minimumSoc} % bis Abfahrt; Preisfahrplan aktiv`;
        else if (manualPriceEligible && !socValid && !planWithoutSoc) status = priceSession.priceStatus;
        else if (release) status = `PV-flexibel: ${missingBatteryKWh.toFixed(1)} kWh fehlen bis ${targetSoc} %`;
        else status = 'Keine EMS-Ladefreigabe';

        // A missing telegram blocks control. Only a witnessed unplug ends the
        // physical session, including for a booking held across its deadline.
        if (connectionKnown || !configuredPresent) write(`${r}.Connected`, connected);
        write(`${r}.CarState`, carState ?? 1);
        write(`${r}.SoC_pct`, socValid ? Math.round(soc * 10) / 10 : null);
        write(`${r}.SoCValid`, socValid);
        const reportedQuality = vehicleReportedSocSample(wb, now);
        write(`${r}.SoCStale`, reportedQuality.stale);
        write(`${r}.SoCAge_s`, reportedQuality.ageS);
        write(`${r}.SoCReportedAt`, reportedQuality.timestamp);
        write(`${r}.SoCStatus`, vehicleSocEstimator.socStatus({...socSample, valid: socValid}, reportedQuality));
        write(`${r}.SoCSource`, socSample.manual ? 'manual-correction' : socSample.estimated ? 'energy-estimate' : CFG.dp.wallboxSoc[wb]);
        const pendingDeparture = pendingDepartureForSession(wb, now, booking, departureTimestamp,
            deadlineEnabled, targetSoc, baseMinimum, socValid ? chargeSoc : null, car);
        const departurePlan = JSON.stringify({controlEnabled: deadlineEnabled, zone: wallboxDepartureZone,
            gridDefault: vehicleSetting(wb, 'DeadlineTargetSocEnabled', false) === true,
            configuredMin: baseMinimum, configuredMax: baseTarget, ...trip, ...(departureTimestamp > 0 ? {pendingDeparture} : {})});
        // All three re-evaluations must see the same previous reservation.
        if (trip?.morning?.windows?.some(s => s.smoothGroup)) groupPlans.push([r, departurePlan]);
        else write(`${r}.DeparturePlan_JSON`, departurePlan);
        write(`${r}.MinimumSoC_pct`, baseMinimum);
        write(`${r}.TargetSoC_pct`, targetSoc);
        write(`${r}.LegacySoCRelease`, legacyRelease);
        write(`${r}.UserRelease`, userRelease);
        write(`${r}.Release`, release);
        write(`${r}.MustCharge`, mustCharge);
        write(`${r}.BelowMinimum`, belowMinimum);
        write(`${r}.SocLimitsSource`, vehicleSetting(wb, 'SocLimitsSource', 'external') === 'admin' ? 'admin' : 'external');
        write(`${r}.TaperCurrentLimit_A`, taperCurrentLimit(wb, soc, targetSoc, 32));
        write(`${r}.ManualMinimumCurrent_A`, manualMinimumA);
        write(`${r}.LowSocMinimumCurrent_A`, lowSocMinimumA);
        write(`${r}.RequestedMinimumCurrent_A`, requestedMinimumA);
        const minimumConstraint = requestedMinimumA > safeMaximumA
            ? `Anforderung ${requestedMinimumA} A durch Fahrzeug-/Phasen-/Sicherheitsgrenze auf ${safeMaximumA} A begrenzt`
            : `Basis ${baseMinimumA} A; manuell ${manualMinimumA} A; ${parallelMinimum ? 'paralleles Minimum' : `niedriger SoC ${lowSocMinimumA} A`}; wirksam ${effectiveMinimumA} A`;
        const lowSocMode = lowSocMinimumA > 0 && wb === 0 && readNumber(`${r}.MaximumPhases`, 1) === 1
            ? 'bei freier Netzreserve nach den Mindeststroemen' : 'nur im sequenziellen Betrieb';
        write(`${r}.CurrentConstraintStatus`, minimumConstraint + (parallelMinimum
            ? `; niedriger-SoC-Boost ${lowSocMinimumA} A ${lowSocMode}; Mindestanforderung ${Math.round(minimumPower)} W einphasig` : ''));
        write(`${r}.Capacity_kWh`, capacity);
        write(`${r}.EnergyRequired_kWh`, Math.round(missingBatteryKWh * 100) / 100);
        write(`${r}.GridEnergyRequired_kWh`, Math.round(gridEnergyKWh * 100) / 100);
        write(`${r}.MinimumPower_W`, Math.round(minimumPower));
        write(`${r}.DetectedPhases`, detectedPhases);
        write(`${r}.SelectedPriority`, selectedPriority);
        write(`${r}.EffectivePriorityScore`, Math.round(effectivePriorityScore * 100) / 100);
        write(`${r}.MaximumPower_W`, Math.round(maximumPower));
        write(`${r}.DepartureTimestamp`, departureTimestamp);
        write(`${r}.LatestStartTimestamp`, Math.round(latestStartTimestamp));
        write(`${r}.HoursRemaining`, departureTimestamp > 0
            ? Math.max(0, Math.round((departureTimestamp - now) / 36000) / 100) : 0);
        write(`${r}.Status`, status);
    }
    for (const [r, plan] of groupPlans) write(`${r}.DeparturePlan_JSON`, plan);
}

// Invoked by a live ack=false command, never by replaying the retained value.
function applyVehicleSocCorrection(wb, state) {
    if (!state || state.ack !== false) return;
    const r = `${CFG.root}.Vehicles.Wallbox${wb}`;
    const now = Date.now();
    const capacityKWh = Number(vehicleSetting(wb, 'CapacityKWh', 0));
    const efficiencyPct = Number(vehicleSetting(wb, 'SocEfficiencyPct', 90));
    const signature = JSON.stringify([CFG.dp.wallboxSoc[wb], CFG.dp.wallboxSocEnergy[wb],
        CFG.dp.wallboxSocMeasuredAt[wb], capacityKWh, efficiencyPct]);
    const result = vehicleSetting(wb, 'SocEstimationEnabled', false) !== true
        ? {ok: false, reason: 'SoC-Schaetzung muss aktiviert sein'}
        : state.q || !Number.isFinite(state.ts) || state.ts > now + 1000 || now - state.ts > 60000
            ? {ok: false, reason: 'Ungueltiger oder veralteter Korrekturbefehl'}
            : vehicleSocEstimator.correctSoc({value: state.val, now, timestamp: state.ts, signature,
                reported: vehiclePriceActualState(CFG.dp.wallboxSoc[wb]),
                counter: vehiclePriceActualState(CFG.dp.wallboxSocEnergy[wb]),
                car: vehiclePriceActualState(CFG.dp.wallboxCar[wb]),
                ledgerText: getState(`${r}.SocEstimateLedger_JSON`)?.val || ''});
    if (result.ok) write(`${r}.SocEstimateLedger_JSON`, JSON.stringify(result.ledger));
    write(`${r}.SoCCorrectionStatus`, result.reason);
    // Always acknowledge, including same-value commands. write() suppresses
    // equal values and would otherwise leave a command pending.
    setState(`${r}.SoCCorrection_pct`, state.val, true);
    if (result.ok) {
        updateVehicles();
        requestForecastRebuild();
    }
}
