/* SunEnergy XT500 external power output.
 * EMS calculations and measured AC-port power: + charging, - discharging.
 * RequestedPower_W / GS: + discharging, - charging. No grid-meter emulation.
 * SunEnergy GP is AC export-positive and is inverted here. BP/DC battery
 * power is intentionally NOT interchangeable with GP (PV and losses differ).
 * A successful write is not a hardware watchdog: production remains an
 * explicitly armed, attended integration until the device supplies one.
 */
'use strict';

const BATTERY_RESERVE_RECOVERY_W = 1000;

let batteryOwnershipInitialized = false;
let batteryOutputOwned = false;
let batteryOwnedSetpointId = '';
let batteryLastCommandW = 0;
let batteryLastCommandAt = 0;
let batteryWriteGeneration = 0;
let batteryPendingCommand = null;
let batteryStopPending = false;
let batteryOutputFault = '';
let batteryUnobservedCommandW = 0;
let batteryUnobservedCommandSince = 0;
let batteryReservedChargeW = 0;
let batteryTemperatureSelection = null;
let batteryTemperatureSelectionInitialized = false;
let batteryTemperatureLastEffectiveMinimum;
let batteryPlanningLastSignature;
let batteryForecastSocObservation = null;
let batteryForecastReserveOutputWasActive = false;

function batteryTemperatureConfig() {
    const read = (name, nativeName, fallback) => {
        const state = getState(`${CFG.root}.Config.${name}`);
        if (state) return state.val;
        return typeof nativeConfig === 'object' && nativeConfig[nativeName] !== undefined
            ? nativeConfig[nativeName] : fallback;
    };
    return {
        batteryTemperatureMinSocEnabled: read('BatteryTemperatureMinSoCEnabled', 'batteryTemperatureMinSocEnabled', false),
        batteryTemperatureForecastId: read('BatteryTemperatureForecastId', 'batteryTemperatureForecastId', ''),
        batteryTemperatureLowerThresholdC: read('BatteryTemperatureLowerThreshold_C', 'batteryTemperatureLowerThresholdC', 0),
        batteryTemperatureUpperThresholdC: read('BatteryTemperatureUpperThreshold_C', 'batteryTemperatureUpperThresholdC', 5),
        batteryTemperatureColdMinSocPct: read('BatteryTemperatureColdMinSoC_pct', 'batteryTemperatureColdMinSocPct', 30),
        batteryTemperatureCoolMinSocPct: read('BatteryTemperatureCoolMinSoC_pct', 'batteryTemperatureCoolMinSocPct', 20),
        batteryTemperatureWarmMinSocPct: read('BatteryTemperatureWarmMinSoC_pct', 'batteryTemperatureWarmMinSocPct', 10),
        batteryTemperatureForecastMaxAgeH: read('BatteryTemperatureForecastMaxAge_h', 'batteryTemperatureForecastMaxAgeH', 24),
        batteryMinSocPct: read('BatteryMinSoC_pct', 'batteryMinSocPct', 15),
        batteryMaxSocPct: read('BatteryMaxSoC_pct', 'batteryMaxSocPct', 100)
    };
}

function batteryTemperatureMinimumSoc(now = Date.now()) {
    const config = batteryTemperatureConfig();
    // Isolated legacy test contexts may not import the optional helper. An
    // enabled feature may never silently bypass its checked reserve contract.
    if (typeof batteryTemperatureReserve === 'undefined')
        return config.batteryTemperatureMinSocEnabled === true ? null : batteryNumber(config.batteryMinSocPct);
    const base = `${CFG.root}.Devices.Battery`;
    if (!batteryTemperatureSelectionInitialized) {
        batteryTemperatureSelectionInitialized = true;
        const persisted = getState(`${base}.TemperatureReserveSelection_JSON`);
        if (persisted && persisted.ack === true
            && (persisted.q === undefined || batteryNumber(persisted.q) === 0)
            && batteryNumber(persisted.ts) > 0 && persisted.ts <= now) {
            try { batteryTemperatureSelection = JSON.parse(persisted.val); } catch { /* No reconstructed success. */ }
        }
    }
    const sourceId = typeof config.batteryTemperatureForecastId === 'string'
        ? config.batteryTemperatureForecastId.trim() : '';
    const result = batteryTemperatureReserve.evaluate({now, config,
        source: sourceId ? getState(sourceId) : null, previous: batteryTemperatureSelection});
    // Disabling clears the retained claim. Re-enabling starts a fresh checked
    // selection, while an unknown source during normal operation holds proof.
    batteryTemperatureSelection = result.enabled ? result.selection : null;
    const labels = {
        'disabled-static-minimum': 'Aus: fester Mindest-SoC',
        'invalid-temperature-reserve-settings': 'Gesperrt: Temperaturreserve-Einstellungen oder SoC-Grenzen ungueltig',
        'daily-selection-retained': 'Gueltige Tagesauswahl bis zum naechsten 20-Uhr-Slot (Europe/Berlin)',
        'source-unknown-held-selection': 'Prognose unbekannt/ungueltig/veraltet: letzte gueltige Temperaturreserve gehalten',
        'source-unknown-static-fallback': 'Prognose unbekannt/ungueltig/veraltet: fester Mindest-SoC als Fallback; keine Temperaturauswahl belegt',
        'temperature-selection-applied': 'Temperaturreserve aus gueltiger Prognose angewendet'
    };
    write(`${base}.TemperatureReserveStatus`, labels[result.reason] || result.reason);
    write(`${base}.TemperatureReserveValid`, result.valid);
    write(`${base}.TemperatureReserveHeld`, result.held);
    write(`${base}.TemperatureForecast_C`, result.temperatureC);
    write(`${base}.TemperatureForecastAge_h`, result.sourceAgeMs === null ? null
        : Math.round(result.sourceAgeMs / 3600) / 1000);
    write(`${base}.TemperatureReserveLastSelectionAt`, result.selection?.selectedAt || 0);
    write(`${base}.TemperatureReservePeriod`, result.selection?.periodKey || '');
    write(`${base}.TemperatureReserveSelection_JSON`, JSON.stringify(batteryTemperatureSelection || {}));
    if (batteryTemperatureLastEffectiveMinimum !== undefined
        && batteryTemperatureLastEffectiveMinimum !== result.effectiveMinSoc
        && typeof getActualState !== 'function' // Shadow context must never schedule a live forecast.
        && typeof requestForecastRebuild === 'function' && typeof setTimeout === 'function')
        requestForecastRebuild();
    batteryTemperatureLastEffectiveMinimum = result.effectiveMinSoc;
    return result.effectiveMinSoc;
}

function batteryForecastReserve(now = Date.now()) {
    const plan = `${CFG.root}.Plan`;
    if (getState(`${plan}.Valid`)?.val !== true || getState(`${plan}.BatteryForecastValid`)?.val !== true)
        return null;
    const source = getState(`${plan}.BatteryForecastReserve_JSON`);
    if (source?.ack !== true || source.q) return null;
    let reserve;
    try { reserve = JSON.parse(source.val); } catch { return null; }
    if (!reserve || ![reserve.plannedAt, reserve.lowFrom, reserve.lowUntil, reserve.chargeAt, reserve.deadlineAt]
        .every(Number.isFinite) || reserve.plannedAt <= 0 || reserve.plannedAt > now + 1000
        || now - reserve.plannedAt > 20 * 60000 || reserve.lowUntil <= now
        || reserve.lowFrom < reserve.plannedAt || reserve.lowUntil - reserve.lowFrom <= BATTERY_FORECAST_LOW_SOC_MS)
        return null;
    return reserve;
}

function batteryEffectiveMinimumSoc(now = Date.now(), includeForecast = true) {
    const base = batteryTemperatureMinimumSoc(now);
    const forecast = batteryForecastReserve(now);
    const effective = base !== null && forecast ? Math.max(base, BATTERY_FORECAST_RESERVE_SOC) : base;
    if (forecast || typeof batteryTemperatureReserve !== 'undefined')
        write(`${CFG.root}.Devices.Battery.EffectiveMinimumSoC_pct`, effective);
    return includeForecast ? effective : base;
}

function observeBatteryForecastSoc(state, now) {
    const soc = state.heads?.length ? Math.min(...state.heads.map(head => head.minPackSoc)) : state.soc;
    if (!state.eligible || !Number.isFinite(soc) || soc < 0 || soc > 100) {
        batteryForecastSocObservation = null;
        return;
    }
    const below = soc < BATTERY_FORECAST_RESERVE_SOC;
    const previous = batteryForecastSocObservation;
    const continuous = previous && now >= previous.at && now - previous.at <= state.measurementAgeMs;
    // Count from the previous good reading at or above the floor. If the
    // beginning of the deficit is unknown, there is no safe waiting window.
    const since = below && continuous ? previous.below ? previous.since : previous.at : 0;
    batteryForecastSocObservation = {at: now, below, since, maxAgeMs: state.measurementAgeMs};
}

function batteryForecastReserveBelowSince(now) {
    const observation = batteryForecastSocObservation;
    return observation?.below && now >= observation.at && now - observation.at <= observation.maxAgeMs
        ? observation.since : 0;
}

function batteryForecastReserveNeedsCharge(state) {
    if (!Number.isFinite(state.soc) || !Number.isFinite(state.maxSoc)) return false;
    return state.heads?.length
        ? state.heads.every(head => head.valid) && state.heads.some(head =>
            head.minPackSoc < batteryReserveRecoverySoC(state, head, 0, true))
        : state.soc < Math.min(state.maxSoc, BATTERY_FORECAST_RESERVE_SOC);
}

function batteryForecastReserveDemandW(state, reserve, capW, now) {
    if (!reserve || !state.canCharge || !batteryForecastReserveNeedsCharge(state)) return 0;
    const powerW = Math.min(capW, BATTERY_RESERVE_RECOVERY_W);
    if (!(powerW > 0)) return 0;
    if (now < reserve.chargeAt
        && !(getState(`${CFG.root}.Control.BatteryForecastReserveGridCharge_W`)?.val > 0)) {
        const since = batteryForecastReserveBelowSince(now);
        const deadlineAt = Math.min(reserve.deadlineAt, since + BATTERY_FORECAST_LOW_SOC_MS);
        const capacity = state.heads?.length ? state.capacityKWh : batterySetting('BatteryCapacity_kWh', 10);
        const lowest = state.heads?.length ? Math.min(...state.heads.map(head => head.minPackSoc)) : state.soc;
        const missingKWh = (Math.min(state.maxSoc, BATTERY_FORECAST_RESERVE_SOC) - lowest) / 100 * capacity;
        const finishAt = reserve.chargeAt + missingKWh / batteryPlanningEfficiency() * 3600000000 / powerW;
        if (since > 0 && capacity > 0 && finishAt <= deadlineAt
            && evaluatePriceAt(now).valid && evaluatePriceAt(reserve.chargeAt).valid) return 0;
    }
    return powerW;
}

function batteryForecastReserveOutputCapW(state, now = Date.now()) {
    const control = `${CFG.root}.Control`;
    const grant = getState(`${control}.BatteryForecastReserveCharge_W`);
    const gridGrant = getState(`${control}.BatteryForecastReserveGridCharge_W`);
    if (grant?.ack !== true || grant.q || !Number.isFinite(grant.val) || grant.val <= 0
        || gridGrant?.ack !== true || gridGrant.q || !Number.isFinite(gridGrant.val) || gridGrant.val < 0
        || !batteryForecastReserve(now)
        || !batteryForecastReserveNeedsCharge(state)) return 0;
    const grid = realtimeGridMeasurement();
    if (!grid.valid || grid.held) return 0;
    // A queued PV-backed command must lose the watts removed by a fresher
    // NVP reading. The separate net grant bounds deliberate import.
    const availablePvW = batteryMeasuredSurplusW(state, grid, readNumber(`${control}.TargetGridPower_W`, 0));
    return Math.min(grant.val, Math.min(BATTERY_RESERVE_RECOVERY_W, gridGrant.val) + availablePvW);
}

function createBatteryStates() {
    const r = CFG.root;
    const base = `${r}.Devices.Battery`;
    const settings = [
        ['BatteryFineStep_W', 100, 'W', 'Speicher: maximale Erhoehung je Feinschritt'],
        ['BatteryDeadband_W', 50, 'W', 'Speicher: Totband des Feinreglers'],
        ['BatteryCycle_s', 1, 's', 'Speicher: Abstand der Feinschritte und bestaetigten Sollwertauffrischung'],
        ['BatteryFeedbackTimeout_s', 15, 's', 'Speicher: Frist fuer echte Leistungsrueckmeldung'],
        ['BatteryMeasurementMaxAge_s', 30, 's', 'Speicher: maximale Messwert-/Heartbeat-Alterung'],
        ['BatterySoCMaxAge_s', 300, 's', 'Speicher: maximales Alter des SoC'],
        ['BatteryTemperatureMax_C', 50, '°C', 'Speicher: Abschaltgrenze optionaler Temperaturquelle']
    ];
    settings.forEach(([name, value, unit, label]) =>
        configDef(`${r}.Config.${name}`, value, 'number', 'value', unit, label));
    if (batteryHeadsMode())
        configDef(`${r}.Config.BatteryPvFeedbackObservationEnabled`, false, 'boolean', 'switch', '',
            'SunEnergy: ausstehende PV-Laderueckmeldung beobachten und bei PV-Schwankungen warnen');
    if (batteryHeadsMode()) {
        stateDef(`${base}.ReserveRecoveryActive`, false, 'boolean', 'indicator', '', 'Speicher-Nachladung unter Mindest-SoC');
    }
    stateDef(`${r}.Control.BatteryReserveGridCharge_W`, 0, 'number', 'value.power', 'W', 'Freigegebene Speicher-Nachladung');
    stateDef(`${r}.Control.BatteryForecastReserveCharge_W`, 0, 'number', 'value.power', 'W', 'Freigegebene Gesamtladung bis zur 20-%-Prognosereserve');
    stateDef(`${r}.Control.BatteryForecastReserveGridCharge_W`, 0, 'number', 'value.power', 'W', 'Freigegebene Netzladung bis zur 20-%-Prognosereserve');
    const definitions = [
        ['DriverReady', false, 'boolean', 'indicator', '', 'Ausgang und externer Treibermodus geprueft'],
        ['DriverStatus', 'Nicht geprueft', 'string', 'text', '', 'Validierung des Speicher-Treibers'],
        ['SingleHeadVerified', false, 'boolean', 'indicator', '', 'Genau ein konfigurierter SunEnergy-Kopf fuer total-Messwerte geprueft'],
        ['RegulationAvailable', false, 'boolean', 'indicator', '', 'Speicher kann aktiv fein regeln'],
        ['CanCharge', false, 'boolean', 'indicator', '', 'Speicherladung derzeit zulaessig'],
        ['CanDischarge', false, 'boolean', 'indicator', '', 'Speicherentladung derzeit zulaessig'],
        ['RequestedPower_W', 0, 'number', 'value.power', 'W', 'SunEnergy-Anforderung: positiv Entladen, negativ Laden'],
        ['OutputCommand_W', 0, 'number', 'value.power', 'W', 'Letzter GS-Befehl: positiv Entladen, negativ Laden'],
        ['OutputCommandInternal_W', 0, 'number', 'value.power', 'W', 'Interner Befehl: positiv Laden, negativ Entladen'],
        ['OutputReservedCharge_W', 0, 'number', 'value.power', 'W', 'Reservierte Ladeleistung einschliesslich noch nicht beobachteter hoeherer Befehle'],
        ['OutputUnobservedCommand_W', 0, 'number', 'value.power', 'W', 'Noch nicht physisch beobachteter Befehl: positiv Laden, negativ Entladen'],
        ['OutputUnobservedCommandSince', 0, 'number', 'value.time', '', 'Zeitpunkt des noch nicht physisch beobachteten Befehls'],
        ['ActualPower_W', 0, 'number', 'value.power', 'W', 'Echte AC-Netzportleistung GP: positiv Laden, negativ Entladen'],
        ['OutputOwned', false, 'boolean', 'indicator', '', 'EMS traegt Verantwortung bis zum erfolgreichen Nullbefehl'],
        ['OutputActive', false, 'boolean', 'indicator', '', 'Nichtnull-Befehl vom EMS angefordert'],
        ['OutputSetpointId', '', 'string', 'text', '', 'Datenpunkt des tatsaechlich uebernommenen Ausgangs'],
        ['OutputLastWrite', 0, 'number', 'value.time', '', 'Letzter gesendeter Speicherbefehl'],
        ['OutputStatus', 'Gesperrt', 'string', 'text', '', 'Begruendung des Speicherausgangs'],
        ['Fault', '', 'string', 'text', '', 'Verriegelter Speicherfehler: Freigabe aus oder ResetFault zum Quittieren'],
        ['ActuatorSettled', false, 'boolean', 'indicator', '', 'Echte Leistung folgt dem letzten Befehl'],
        ['ActuatorDifference_W', 0, 'number', 'value.power', 'W', 'Istleistung minus interner Befehl'],
        ['CommandAge_s', 0, 'number', 'value.interval', 's', 'Alter des letzten Befehls'],
        ['EffectiveStep_W', 0, 'number', 'value.power', 'W', 'Aktuelle Speicher-Schrittweite']
    ];
    definitions.forEach(([name, value, type, role, unit, label]) =>
        stateDef(`${base}.${name}`, value, type, role, unit, label));
    const temperatureDiagnostics = [
        ['EffectiveMinimumSoC_pct', null, 'number', 'value', '%', 'Wirksamer operativer Mindest-SoC; null bei ungueltigen Grenzen'],
        ['TemperatureReserveStatus', 'Noch nicht geprueft', 'string', 'text', '', 'Auswahl/Halten/Fallback der Temperaturreserve'],
        ['TemperatureReserveValid', false, 'boolean', 'indicator', '', 'Gueltige Temperaturauswahl belegt; AUS/Fallback ist kein Temperaturnachweis'],
        ['TemperatureReserveHeld', false, 'boolean', 'indicator', '', 'Letzte gueltige Auswahl trotz unbekannter Prognose gehalten'],
        ['TemperatureForecast_C', null, 'number', 'value.temperature', '°C', 'Originaltemperatur der aktuell gelesenen Prognose; null bei unbekanntem Wert'],
        ['TemperatureForecastAge_h', null, 'number', 'value.interval', 'h', 'Alter des originalen Prognosezeitstempels'],
        ['TemperatureReserveLastSelectionAt', 0, 'number', 'value.time', '', 'Tatsaechlicher Zeitpunkt der letzten gueltigen Auswahl'],
        ['TemperatureReservePeriod', '', 'string', 'text', '', 'Berlin-Datum des letzten 20-Uhr-Slots der Auswahl'],
        ['TemperatureReserveSelection_JSON', '{}', 'string', 'json', '', 'Validierbarer Originalnachweis fuer Neustart und Tagesauswahl']
    ];
    temperatureDiagnostics.forEach(([name, value, type, role, unit, label]) =>
        stateDef(`${base}.${name}`, value, type, role, unit, label));
    createBatteryHeadsStates(base);
    configDef(`${base}.ResetFault`, false, 'boolean', 'button', '',
        'Speicherfehler nach erfolgreichem Nullbefehl quittieren');
    configDef(`${base}.ConfirmPhysicalStop`, false, 'boolean', 'button', '',
        'NUR bei globaler Freigabe AUS: unabhaengig bestaetigter Geraetestopp UND alter Stellauftrag sicher ausgeschlossen; keine automatische Softwarebestaetigung');
}

function batteryNumber(value) {
    if (!['number', 'string'].includes(typeof value)
        || (typeof value === 'string' && !value.trim())) return null;
    const result = Number(value);
    return Number.isFinite(result) ? result : null;
}

function batteryInput(id, maximumAgeMs = null) {
    if (!id || !existsState(id)) return null;
    const state = getState(id);
    if (!state || state.val === null || state.val === undefined || state.ack !== true
        || (state.q !== undefined && Number(state.q) !== 0)) return null;
    const timestamp = batteryNumber(state.ts);
    if (timestamp === null || timestamp <= 0 || timestamp > Date.now() + 1000) return null;
    if (maximumAgeMs !== null && Date.now() - timestamp > maximumAgeMs) return null;
    return state;
}

function batteryBoolean(id) {
    const state = batteryInput(id);
    if (!state) return null;
    if ([true, 1, '1'].includes(state.val)) return true;
    if ([false, 0, '0'].includes(state.val)) return false;
    return null;
}

function batteryTargetInDeadband(targetW, deadbandW) {
    const inDeadband = targetW > 0 ? targetW < deadbandW : -targetW <= deadbandW;
    return inDeadband && !(targetW < 0
        && (nativeConfig.batteryPvPriorityEnabled === true || nativeConfig.batteryWallboxHalfStepEnabled === true
            || nativeConfig.bhkwWallboxCycleEnabled === true)
        && batteryNumber(getState(`${CFG.root}.Control.BatteryWallboxBuffer_W`)?.val) > 0);
}

function batteryChargeImportReductionW(state, grid, targetGridW, targetW, commandW) {
    if (!grid?.valid || grid.held || grid.sourceTs?.length !== 2) return 0;
    const importW = Math.round(grid.gridW - targetGridW);
    if (!Number.isFinite(importW) || importW <= 0 || importW > commandW) return 0;
    if (state.actualW >= 0 && importW <= state.deadbandW) return importW;
    if (targetW > 0 && !batteryTargetInDeadband(targetW, state.deadbandW)) return 0;
    // A new meter value can already contain the last charge while GP still
    // shows the preceding operating point. Only deduct from the active GS.
    const pending = batteryHeadsMode()
        ? state.heads?.length === 1 && batteryHeadOwners.some(head => head.owned && head.commandW === commandW
            && (head.pending || head.unobservedCommandW !== 0))
        : batteryPendingCommand?.commandW === commandW;
    return pending ? importW : 0;
}

function batteryGridAfterCommand(grid, at) {
    return grid?.valid && !grid.held && grid.sourceTs?.length === 2 && grid.sourceTs.some(ts => ts > at);
}

function batteryPendingGridTargetW(state, grid, targetGridW) {
    if (!state.eligible || state.heads?.length !== 1 || !grid?.valid || grid.held || grid.sourceTs?.length !== 2) return null;
    const snapshot = state.heads[0];
    const head = batteryHeadOwners.find(owner => owner.owned && owner.setpointId === snapshot.setpointId);
    if (!head?.pending?.commandW || head.settled) return null;
    const receiptClock = head.pending.receiptClock || head.liveFeedback && batteryHeadClockLeads(snapshot);
    const clock = receiptClock ? batteryLiveClockSample(head, snapshot, state) : null;
    const sampleAt = receiptClock ? clock?.sourceTs : snapshot.deviceTs ?? snapshot.sourceTs;
    if (Math.abs(Math.max(...grid.sourceTs) - sampleAt) <= BATTERY_HOUSEHOLD_PAIR_SKEW_MS
        && head.liveFeedback?.commands.some(command => command.completedAt < (clock?.previousSourceTs ?? sampleAt)
            && batteryLivePowerMatches(command.watts, snapshot, state))) return null;
    const commandW = head.pending.commandW;
    if (!batteryGridAfterCommand(grid, head.pending.completedAt ?? head.commandAt)) return commandW;
    const correctionW = Math.round(targetGridW - grid.gridW);
    const measuredTargetW = state.actualW + correctionW;
    // Use the sent order as the expected response. Bound the correction by
    // measured power so a slow actuator cannot accumulate repeated ramps.
    return Math.max(Math.min(commandW, measuredTargetW),
        Math.min(Math.max(commandW, measuredTargetW), commandW + correctionW));
}

// A fresh grid reading can already include a charge change that the slower
// head has yet to report. Recalculate from measured power once the two readings
// describe the same operating point. A new grid import can trim charging sooner.
function batteryPvWallboxChargeW(state, grid, targetGridW, residualW) {
    const snapshot = state.heads[0];
    const owner = batteryHeadOwners.find(head => head.owned && head.setpointId === snapshot.setpointId);
    if (!(residualW > 0) || !(owner?.commandW > 0) || snapshot.acPowerW < 0
        || !grid?.valid || grid.held || grid.sourceTs?.length !== 2
        || !batteryHeadDriverAcquisition(owner, snapshot, 0, state)) return residualW;
    const afterWrite = grid.sourceTs.every(ts => ts > owner.commandAt);
    const paired = grid.sourceTs.every(ts => Math.abs(ts - snapshot.deviceTs) <= BATTERY_DISCHARGE_GRID_SKEW_MS);
    const settled = snapshot.gsW === -owner.commandW && snapshot.acPowerW === owner.commandW;
    if (afterWrite && snapshot.deviceTs > owner.commandAt && (paired || settled)) return residualW;
    const importW = Math.round(grid.gridW - targetGridW);
    if (!afterWrite || importW <= 0) return owner.commandW;
    return Math.max(0, Math.min(owner.commandW, Math.max(owner.commandW, snapshot.acPowerW) - importW));
}

function batteryDirectReversalW(state, targetW, previousW, grid) {
    const charging = targetW > 0;
    // Zero is a valid decision to skip the switch. Null means a safety check failed.
    if (state.actualW * previousW < 0 || !grid.valid || grid.held
        || !Number.isFinite(grid.gridW) || grid.sourceTs?.length !== 2) return null;
    if (targetW * previousW >= 0) return 0;
    if (!(charging ? state.canCharge : state.canDischarge)) return null;
    const targetGridW = batteryNumber(getState(`${CFG.root}.Control.TargetGridPower_W`)?.val) ?? 0;
    const gridErrorW = grid.gridW - (charging ? targetGridW : Math.max(0, targetGridW));
    const previousSign = Math.sign(previousW);
    // The meter may still include the previous setting, even if GP has started to move.
    const priorPowerW = Math.max(previousSign * state.actualW, Math.abs(previousW));
    const availableW = Math.round(previousSign * gridErrorW - priorPowerW);
    const commandW = -previousSign * Math.max(0, Math.min(availableW, Math.abs(targetW), state.stepW));
    return batteryTargetInDeadband(commandW, state.deadbandW) ? 0 : commandW;
}

function canWaitForBatteryReversal(state, commandW, sentAt) {
    const charging = commandW > 0;
    if (!(charging ? state.canCharge : state.canDischarge)
        || Math.abs(commandW) > (charging ? state.maxChargeW : state.maxDischargeW)
        || Date.now() - sentAt >= Math.min(state.feedbackTimeoutMs, BATTERY_START_ECHO_GRACE_MS)) return false;
    const grid = realtimeGridMeasurement();
    const targetGridW = batteryNumber(getState(`${CFG.root}.Control.TargetGridPower_W`)?.val) ?? 0;
    const gridErrorW = grid.gridW - (charging ? targetGridW : Math.max(0, targetGridW));
    return grid.valid && !grid.held && Math.sign(commandW) * gridErrorW <= Math.abs(commandW) + state.deadbandW;
}

function batterySetting(name, fallback) {
    const state = getState(`${CFG.root}.Config.${name}`);
    return state ? batteryNumber(state.val) : fallback;
}

function batteryDispatchLimits() {
    const maximum = batterySetting('BatteryMaxSoC_pct', 100);
    const operatingWindow = typeof currentBatteryOperatingLimits === 'function' ? currentBatteryOperatingLimits() : null;
    return {maxSoc: Number.isFinite(maximum) && operatingWindow ? Math.min(maximum, operatingWindow.chargeCeiling) : maximum,
        operatingWindow};
}

function batteryTimingSettings() {
    const measurementAgeS = batterySetting('BatteryMeasurementMaxAge_s', 30);
    const socAgeS = batterySetting('BatterySoCMaxAge_s', 300);
    const cycleS = batterySetting('BatteryCycle_s', 1);
    const feedbackS = batterySetting('BatteryFeedbackTimeout_s', 15);
    const stepW = batterySetting('BatteryFineStep_W', 100);
    const deadbandW = batterySetting('BatteryDeadband_W', 50);
    const valid = measurementAgeS !== null && measurementAgeS >= 1 && measurementAgeS <= 300
        && socAgeS !== null && socAgeS >= 1 && socAgeS <= 3600
        && cycleS !== null && cycleS >= 1 && cycleS <= 60
        && feedbackS !== null && feedbackS >= cycleS && feedbackS <= 300
        && stepW !== null && stepW >= 1 && stepW <= 1000
        && deadbandW !== null && deadbandW >= 0 && deadbandW <= 1000;
    return {valid, measurementAgeMs: measurementAgeS * 1000, socAgeMs: socAgeS * 1000,
        cycleMs: cycleS * 1000, feedbackTimeoutMs: feedbackS * 1000,
        stepW, deadbandW, toleranceW: Math.max(1, Math.min(25, stepW / 4))};
}

function batteryMeasuredPowerW() {
    if (batteryHeadsMode()) return batteryHeadsSnapshot().actualW;
    const settings = batteryTimingSettings();
    if (!settings.valid) return null;
    const id = batteryAcMeasurementId();
    const selected = String(nativeConfig.batterySetpointId || '')
        .match(/^(sunenergyxt500\.\d+)\.(heads\.\d+)\.control\.GS$/);
    if (!selected || ![`${selected[1]}.${selected[2]}.grid.GP`, `${selected[1]}.total.gridPower`].includes(id))
        return null;
    const state = batteryCoherentMeasurement(id, settings.measurementAgeMs);
    const powerW = state ? batteryNumber(state.val) : null;
    return powerW === null ? null : powerW === 0 ? 0 : -powerW;
}

function batteryAcMeasurementId() {
    return String(CFG.dp.batteryAcPower || nativeConfig.batteryAcPowerId || '').trim();
}

function batteryCoherentSources(id) {
    // SunEnergy publishes unchanged readings with setStateChanged. Its fresh
    // completed-poll heartbeat can therefore validate unchanged measurements,
    // but only inside the same identified driver instance, never an alias or
    // unrelated adapter whose stale data the heartbeat cannot vouch for.
    const match = String(nativeConfig.batterySetpointId || '')
        .match(/^(sunenergyxt500\.\d+)\.(heads\.\d+)\.control\.GS$/);
    if (!match) return false;
    const head = `${match[1]}.${match[2]}.`;
    const ownHead = source => typeof source === 'string' && source.startsWith(head);
    const correctTelemetry = ownHead(id)
        || typeof id === 'string' && id.startsWith(`${match[1]}.total.`)
            && getState(`${CFG.root}.Devices.Battery.SingleHeadVerified`)?.val === true;
    return correctTelemetry && nativeConfig.batteryHeartbeatId === `${match[1]}.info.lastUpdate`
        && [nativeConfig.batteryOnlineId, nativeConfig.batteryManualModeId,
            nativeConfig.batteryLocalModeId].every(ownHead);
}

function batteryCoherentMeasurement(id, maximumAgeMs) {
    if (batteryCoherentSources(id) && batteryHeartbeatFresh(batteryTimingSettings().measurementAgeMs))
        return batteryInput(id);
    return batteryInput(id, maximumAgeMs);
}

function batteryHeartbeatFresh(maximumAgeMs) {
    const state = batteryInput(nativeConfig.batteryHeartbeatId);
    if (!state) return false;
    const numeric = batteryNumber(state.val);
    const timestamp = numeric === null && typeof state.val === 'string'
        ? Date.parse(state.val) : numeric;
    return Number.isFinite(timestamp) && timestamp > 0
        && timestamp <= Date.now() + 1000 && Date.now() - timestamp <= maximumAgeMs;
}

function initializeBatteryOwnership() {
    initializeBatteryHeadsOwnership();
    if (batteryHeadOwners.some(head => head.owned)) return;
    if (batteryOwnershipInitialized) return;
    batteryOwnershipInitialized = true;
    const base = `${CFG.root}.Devices.Battery`;
    const persistedReserve = batteryNumber(getState(`${base}.OutputReservedCharge_W`)?.val) ?? 0;
    const persistedUnobserved = batteryNumber(getState(`${base}.OutputUnobservedCommand_W`)?.val) ?? 0;
    if (getState(`${base}.OutputOwned`)?.val !== true && persistedReserve <= 0 && persistedUnobserved === 0) return;
    batteryOutputOwned = true;
    batteryOwnedSetpointId = String(getState(`${base}.OutputSetpointId`)?.val || '').trim();
    batteryLastCommandW = batteryNumber(getState(`${base}.OutputCommandInternal_W`)?.val) ?? 0;
    batteryLastCommandAt = batteryNumber(getState(`${base}.OutputLastWrite`)?.val) ?? 0;
    batteryReservedChargeW = Math.max(0, batteryNumber(getState(`${base}.OutputReservedCharge_W`)?.val) ?? 0);
    batteryUnobservedCommandW = batteryNumber(getState(`${base}.OutputUnobservedCommand_W`)?.val) ?? 0;
    batteryUnobservedCommandSince = batteryNumber(getState(`${base}.OutputUnobservedCommandSince`)?.val)
        ?? batteryLastCommandAt;
    if (batteryUnobservedCommandW === 0 && batteryReservedChargeW > 0)
        batteryUnobservedCommandW = batteryReservedChargeW;
    // Upgrade/crash without a durable observation marker cannot prove that an
    // earlier nonzero request already took effect or was discarded.
    if (batteryUnobservedCommandW === 0 && batteryLastCommandW !== 0)
        batteryUnobservedCommandW = batteryLastCommandW;
    batteryReservedChargeW = Math.max(batteryReservedChargeW, batteryUnobservedCommandW, 0);
    // Unlike the wallbox, GS has no restart handoff or device watchdog. A
    // previous owner must be driven to zero before this process can re-arm.
    batteryOutputFault = 'Vorherige Speicher-Ausgangsverantwortung: zuerst sicherer Nullbefehl';
}

function hasOwnedBatteryOutput() {
    initializeBatteryOwnership();
    return batteryOutputOwned || batteryStopPending || batteryHeadOwners.some(head => head.owned);
}

const BATTERY_REVERSE_TO_ZERO = 'Richtungswechsel: zuerst Nullbefehl';
const BATTERY_START_ECHO_GRACE_MS = 6000;
const BATTERY_PARTIAL_CHARGE_MIN_SPAN_MS = 3000;
const BATTERY_PARTIAL_CHARGE_MAX_CHANGE_W = 50;
const BATTERY_PARTIAL_CHARGE_RETRY_MS = 60000;
const BATTERY_PARTIAL_CHARGE_PROBE_W = 50;
const BATTERY_PV_OBSERVATION_LOG_INTERVAL_MS = 30000;
const BATTERY_HEADS_HANDOFF_MAX_AGE_MS = 30000;
const BATTERY_HEADS_ZERO_RETURN_SPAN_MS = 10000;
const BATTERY_WALLBOX_TIMER_TRIM_W = 60;
const BATTERY_DISCHARGE_GRID_SKEW_MS = 1000;
const BATTERY_HOUSEHOLD_PAIR_SKEW_MS = 3000;
const BATTERY_HOUSEHOLD_FEEDBACK_TOLERANCE_W = 100;
const BATTERY_LIVE_FEEDBACK_MISSES = 10;
const BATTERY_LIVE_CLOCK_SMALL_POWER_W = 100;
const BATTERY_LIVE_CLOCK_MAX_LEAD_MS = 10000;
const BATTERY_DISCHARGE_CEILING_MATCH_RATIO = 0.98;
const BATTERY_DISCHARGE_CEILING_MIN_RATIO = 0.95;
const BATTERY_DISCHARGE_CEILING_SAMPLE_SPAN_MS = 3000;
const BATTERY_HEADS_FEEDBACK_TIMEOUT = 'Kopf folgt GS/GP nicht innerhalb der Rueckmeldefrist';
const BATTERY_HEADS_RESTART_RETURN = 'Vorherige Kopf-Ausgangsverantwortung: zuerst bestaetigte Rueckgabe aller Koepfe';
const BATTERY_HEADS_REVERSE_TO_ZERO = 'Richtungswechsel: echte Nullantwort aller Koepfe zuerst';

function batteryWallboxReversing(pending, settings) {
    return pending?.wallboxReversal === true && pending.transportComplete === true
        && Date.now() >= pending.at && Date.now() - pending.at < settings.feedbackTimeoutMs;
}

function batteryRegulationState(forWallbox = false) {
    if (batteryHeadsMode()) return batteryHeadsRegulationState(forWallbox);
    initializeBatteryOwnership();
    const r = CFG.root;
    const settings = batteryTimingSettings();
    const result = {configured: Boolean(nativeConfig.batterySetpointId), available: false,
        eligible: false, active: hasOwnedBatteryOutput(), reason: '', actualW: null,
        soc: null, minSoc: batteryEffectiveMinimumSoc(Date.now(), false),
        forecastReserve: Boolean(batteryForecastReserve()),
        ...batteryDispatchLimits(),
        maxChargeW: batterySetting('BatteryMaxCharge_W', 2400),
        maxDischargeW: batterySetting('BatteryMaxDischarge_W', 2400),
        canCharge: false, canDischarge: false, ...settings};
    const blocked = reason => ({...result, reason});
    if (forWallbox && typeof phaseTestActive === 'function' && phaseTestActive())
        return blocked('Speicher waehrend Phasentest fuer normale Verteilung pausiert');
    if (batteryHeadOwners.some(head => head.owned) || batteryHeadsOwnershipFault)
        return blocked('Fruehere Mehrkopf-Ausgaenge zuerst bestaetigt zurueckgeben');
    if (nativeConfig.globalWriteEnabled !== true
        || getState(`${r}.System.RealOutputsEnabled`)?.val !== true)
        return blocked('globale Schreibfreigabe aus');
    if (nativeConfig.batteryPresent !== true
        || getState(`${r}.Devices.Battery.Present`)?.val !== true)
        return blocked('Speicher nicht vorhanden');
    if (nativeConfig.batteryControlEnabled !== true
        || getState(`${r}.Devices.Battery.ControlEnabled`)?.val !== true)
        return blocked('Speicher-Steuerfreigabe aus');
    if (nativeConfig.batteryProductionArmed !== true)
        return blocked('Speicher-Produktionstest nicht bestaetigt');
    if (!result.configured) return blocked('kein Speicher-Sollwertdatenpunkt konfiguriert');
    if (getState(`${r}.Devices.Battery.DriverReady`)?.val !== true)
        return blocked('Speichertreiber/Ausgang nicht fuer externe Sollwerte freigegeben');
    if (!batteryCoherentSources(CFG.dp.batterySoc) || !batteryCoherentSources(batteryAcMeasurementId()))
        return blocked('Speichermessung/MM/LM/Online passen nicht zum GS-Kopf; total.* erfordert genau einen geprueften Kopf');
    if (batteryOutputFault) return blocked(batteryOutputFault);
    const reversing = batteryStopPending && forWallbox && batteryWallboxReversing(batteryPendingCommand, settings);
    if (batteryStopPending && !reversing) return blocked('vorheriger Nullbefehl noch offen');
    if (!settings.valid) return blocked('Speicher-Regelparameter ungueltig');
    if (!batteryHeartbeatFresh(settings.measurementAgeMs))
        return blocked('Speicher-Heartbeat fehlt oder ist veraltet');
    if (batteryBoolean(nativeConfig.batteryOnlineId) !== true)
        return blocked('Speicher nicht bestaetigt online');
    if (batteryBoolean(nativeConfig.batteryManualModeId) !== false
        || batteryBoolean(nativeConfig.batteryLocalModeId) !== true)
        return blocked('Speicher muss MM=false und LM=true bestaetigen (externe GS-Steuerung)');
    if (nativeConfig.batteryFaultId && batteryBoolean(nativeConfig.batteryFaultId) !== false)
        return blocked('Speicherstoerung oder ungueltige Stoerungsrueckmeldung');
    if (nativeConfig.batteryTemperatureId) {
        const state = batteryInput(nativeConfig.batteryTemperatureId, settings.measurementAgeMs);
        const temperature = state ? batteryNumber(state.val) : null;
        const limit = batterySetting('BatteryTemperatureMax_C', 50);
        if (temperature === null || temperature < -50 || temperature > 120
            || limit === null || limit < 0 || limit > 100 || temperature >= limit)
            return blocked('Speichertemperatur ungueltig oder Abschaltgrenze erreicht');
    }
    const socState = batteryCoherentMeasurement(CFG.dp.batterySoc, settings.socAgeMs);
    result.soc = socState ? batteryNumber(socState.val) : null;
    result.actualW = batteryMeasuredPowerW();
    const dc = result.soc === 100 && batteryCoherentSources(CFG.dp.batteryPower)
        ? batteryCoherentMeasurement(CFG.dp.batteryPower, settings.measurementAgeMs) : null;
    const dcW = batteryNumber(dc?.val);
    const heartbeat = batteryInput(nativeConfig.batteryHeartbeatId);
    const sampledAt = batteryNumber(heartbeat?.val) ?? Date.parse(heartbeat?.val);
    observeBatteryFullCharge(result.soc === 100 && dcW !== null && Math.abs(dcW) <= 50
        && Number.isFinite(result.actualW) && Math.abs(result.actualW) <= 50,
    sampledAt, CFG.dp.batterySoc, Date.now(), settings.measurementAgeMs);
    if (result.soc === null || result.soc < 0 || result.soc > 100)
        return blocked('Speicher-SoC fehlt, ist veraltet oder ungueltig');
    if (result.actualW === null) return blocked('echte AC-Netzportleistung GP fehlt oder ist ungueltig; DC-BP ist keine GS-Rueckmeldung');
    if (!hasOwnedBatteryOutput() && Math.abs(result.actualW) > settings.toleranceW)
        return blocked('Warte auf echte Nullleistung vor Uebernahme/Richtungswechsel');
    if (result.minSoc === null || result.minSoc < 0 || result.minSoc >= 100
        || result.maxSoc === null || result.maxSoc <= result.minSoc || result.maxSoc > 100
        || result.maxChargeW === null || result.maxChargeW < 0 || result.maxChargeW > 100000
        || result.maxDischargeW === null || result.maxDischargeW < 0 || result.maxDischargeW > 100000)
        return blocked('Speicher-Leistungs- oder SoC-Grenzen ungueltig');
    result.reversing = reversing;
    result.canCharge = !reversing && result.soc < result.maxSoc && result.maxChargeW > 0;
    result.canDischarge = result.minSoc > 0 && result.soc > result.minSoc
        && (typeof batteryPriceDischargeFloor !== 'function' || result.soc > batteryPriceDischargeFloor())
        && result.maxDischargeW > 0
        && getState(`${r}.Config.BatterySelfConsumptionEnabled`)?.val === true;
    result.available = result.canCharge || result.canDischarge;
    result.eligible = true;
    result.reason = result.minSoc <= 0
        ? 'Laden moeglich; Entladen gesperrt: positive Mindest-SoC-Reserve erforderlich'
        : result.available ? 'Speicher fuer feine Restleistungsregelung bereit' : 'SoC-/Leistungsgrenzen erreicht';
    return result;
}

function publishBatteryStatus(status) {
    const base = `${CFG.root}.Devices.Battery`;
    write(`${base}.OutputOwned`, hasOwnedBatteryOutput());
    write(`${base}.OutputActive`, batteryOutputOwned && !batteryStopPending
        && !batteryOutputFault && batteryLastCommandW !== 0);
    write(`${base}.OutputStatus`, status);
    write(`${base}.Fault`, batteryOutputFault);
    write(`${base}.OutputReservedCharge_W`, batteryReservedChargeW);
    write(`${base}.OutputUnobservedCommand_W`, batteryUnobservedCommandW);
    write(`${base}.OutputUnobservedCommandSince`, batteryUnobservedCommandSince);
    write(`${base}.CommandAge_s`, batteryLastCommandAt ? Math.max(0, (Date.now() - batteryLastCommandAt) / 1000) : 0);
    const otherOwned = ['HeatPump', 'MyPV_DHW', 'MyPV_Heating', 'Wallbox0', 'Wallbox1', 'Wallbox2']
        .some(device => getState(`${CFG.root}.Devices.${device}.OutputOwned`)?.val === true);
    write(`${CFG.root}.System.NoActuation`, !hasOwnedBatteryOutput() && !otherOwned);
    if (hasOwnedBatteryOutput() || getState(`${CFG.root}.Devices.MyPV_Heating.OutputOwned`)?.val === true)
        write(`${CFG.root}.Control.Mode`, 'ALPHA_ENERGY_COORDINATED');
}

function observeBatteryOutstandingCommand() {
    if (batteryUnobservedCommandW === 0) return true;
    const settings = batteryTimingSettings();
    const heartbeat = getState(nativeConfig.batteryHeartbeatId)?.val;
    const heartbeatAt = batteryNumber(heartbeat) ?? (typeof heartbeat === 'string' ? Date.parse(heartbeat) : NaN);
    const actualW = batteryMeasuredPowerW();
    const thresholdW = Math.max(1, Math.abs(batteryUnobservedCommandW) - settings.toleranceW);
    const reached = actualW !== null && Math.sign(actualW) === Math.sign(batteryUnobservedCommandW)
        && Math.abs(actualW) >= thresholdW;
    if (settings.valid && batteryCoherentSources(batteryAcMeasurementId())
        && batteryBoolean(nativeConfig.batteryOnlineId) === true
        && batteryHeartbeatFresh(settings.measurementAgeMs)
        && Number.isFinite(heartbeatAt) && heartbeatAt > batteryUnobservedCommandSince && reached) {
        batteryUnobservedCommandW = 0;
        batteryUnobservedCommandSince = 0;
        // Seeing a rise does not make a commanded reduction instantaneous.
        // Keep its high-water reserve until the latest lower command itself
        // settles (or the later zero is confirmed), including response ramps.
        publishBatteryStatus('Zuvor ausstehender Speicherbefehl physisch beobachtet');
        return true;
    }
    return false;
}

function confirmBatteryZero() {
    if (!batteryStopPending || !batteryPendingCommand
        || batteryPendingCommand.commandW !== 0 || !batteryPendingCommand.transportComplete) return false;
    if (batteryOwnedSetpointId !== String(nativeConfig.batterySetpointId || '').trim()) {
        batteryOutputFault = 'Frueherer Speicher-Ausgang genullt, aber geaenderte Messzuordnung beweist dessen Stillstand nicht; manuell pruefen';
        return false;
    }
    observeBatteryOutstandingCommand();
    if (batteryUnobservedCommandW !== 0) {
        publishBatteryStatus(`Frueherer Speicherbefehl ${batteryUnobservedCommandW} W noch nicht physisch beobachtet; Nullmessung beweist keinen verworfenen Stellauftrag; Reserve bleibt bestehen`);
        return false;
    }
    const settings = batteryTimingSettings();
    const heartbeat = getState(nativeConfig.batteryHeartbeatId)?.val;
    const heartbeatAt = batteryNumber(heartbeat) ?? (typeof heartbeat === 'string' ? Date.parse(heartbeat) : NaN);
    const actualW = batteryMeasuredPowerW();
    if (settings.valid && batteryCoherentSources(batteryAcMeasurementId())
        && batteryBoolean(nativeConfig.batteryOnlineId) === true
        && batteryHeartbeatFresh(settings.measurementAgeMs)
        && Number.isFinite(heartbeatAt) && heartbeatAt > batteryPendingCommand.at
        && actualW !== null && Math.abs(actualW) <= settings.toleranceW) {
        batteryOutputOwned = false;
        batteryStopPending = false;
        batteryPendingCommand = null;
        batteryOwnedSetpointId = '';
        batteryReservedChargeW = 0;
        publishBatteryStatus('Nullbefehl und anschliessende echte Nullleistung bestaetigt');
        return true;
    }
    if (settings.valid && Date.now() - batteryPendingCommand.at >= settings.feedbackTimeoutMs)
        batteryOutputFault = 'Speicher-Nullleistung nicht bestaetigt; Ausgangsverantwortung bleibt, Anlage manuell pruefen';
    return false;
}

function confirmBatteryPhysicalStop() {
    const base = `${CFG.root}.Devices.Battery`;
    const confirmation = getState(`${base}.ConfirmPhysicalStop`);
    if (confirmation?.val !== true) return false;
    write(`${base}.ConfirmPhysicalStop`, false);
    if (confirmation.ack !== false) return false;
    const settings = batteryTimingSettings();
    const heartbeat = getState(nativeConfig.batteryHeartbeatId)?.val;
    const heartbeatAt = batteryNumber(heartbeat) ?? (typeof heartbeat === 'string' ? Date.parse(heartbeat) : NaN);
    const actualW = batteryMeasuredPowerW();
    const allowed = nativeConfig.globalWriteEnabled === false
        && getState(`${CFG.root}.System.RealOutputsEnabled`)?.val === false
        && batteryStopPending && batteryPendingCommand?.commandW === 0
        && batteryPendingCommand.transportComplete === true
        && Number(confirmation.ts) > batteryPendingCommand.at
        && Number(confirmation.ts) <= Date.now() + 1000
        && batteryOwnedSetpointId === String(nativeConfig.batterySetpointId || '').trim()
        && settings.valid && batteryCoherentSources(batteryAcMeasurementId())
        && batteryBoolean(nativeConfig.batteryOnlineId) === true
        && batteryHeartbeatFresh(settings.measurementAgeMs)
        && Number.isFinite(heartbeatAt) && heartbeatAt > batteryPendingCommand.at
        && actualW !== null && Math.abs(actualW) <= settings.toleranceW;
    if (!allowed) {
        publishBatteryStatus('Manuelle Stoppbestaetigung abgelehnt: beide globalen Freigaben muessen AUS sein, Nullschreiben beendet und zugeordnete frische Nullleistung online bestaetigt');
        return false;
    }
    // This is an explicit operator statement based on independent evidence,
    // not a conclusion derived from a timeout or one zero sample. Invalidate
    // all old callbacks before clearing its durable outstanding reservation.
    ++batteryWriteGeneration;
    batteryUnobservedCommandW = 0;
    batteryUnobservedCommandSince = 0;
    batteryReservedChargeW = 0;
    batteryOutputOwned = false;
    batteryStopPending = false;
    batteryPendingCommand = null;
    batteryOwnedSetpointId = '';
    batteryOutputFault = '';
    write(`${base}.RequestedPower_W`, 0);
    publishBatteryStatus('Benutzer hat unabhaengig Geraetestopp und Ausschluss alter Stellauftraege bestaetigt; keine automatische Softwaregarantie');
    return true;
}

function sendBatteryCommand(commandW, reason, reversalFromW = 0) {
    const base = `${CFG.root}.Devices.Battery`;
    if (commandW > 0 && nativeConfig.par14aAccountingMode !== undefined
        && nativeConfig.par14aAccountingMode !== 'legacyGross') {
        const group = typeof gridGroupCommandCheck === 'function'
            ? gridGroupCommandCheck('Battery', commandW) : {allowed: false, reason: 'Gruppenbilanzpruefung fehlt'};
        if (!group.allowed) {
            write(`${base}.RequestedPower_W`, 0);
            publishBatteryStatus(group.reason);
            return false;
        }
    }
    const setpointId = batteryOwnedSetpointId || String(nativeConfig.batterySetpointId || '').trim();
    if (!setpointId) {
        batteryOutputFault = 'Kein verifizierbarer Speicher-Ausgang fuer Nullbefehl';
        write(`${base}.RequestedPower_W`, 0);
        publishBatteryStatus(batteryOutputFault);
        return false;
    }
    const generation = ++batteryWriteGeneration;
    const previousUnobservedW = batteryUnobservedCommandW;
    const previousUnobservedSince = batteryUnobservedCommandSince;
    batteryOutputOwned = true;
    batteryOwnedSetpointId = setpointId;
    batteryStopPending = commandW === 0;
    batteryLastCommandW = commandW;
    batteryLastCommandAt = Date.now();
    const commandAt = batteryLastCommandAt;
    const recordsOutstanding = reversalFromW || commandW !== 0 && Math.abs(commandW) >= Math.abs(batteryUnobservedCommandW);
    if (recordsOutstanding) {
        batteryUnobservedCommandW = commandW;
        batteryUnobservedCommandSince = batteryLastCommandAt;
    }
    batteryReservedChargeW = Math.max(batteryReservedChargeW, commandW, 0);
    batteryPendingCommand = {generation, commandW, reversalFromW, at: batteryLastCommandAt, transportComplete: false,
        wallboxReversal: reason === BATTERY_REVERSE_TO_ZERO && nativeConfig.batteryWallboxHalfStepEnabled === true
            && getState(`${CFG.root}.Control.BatteryWallboxBuffer_W`)?.val > 0};
    write(`${base}.OutputSetpointId`, setpointId);
    write(`${base}.RequestedPower_W`, commandW === 0 ? 0 : -commandW);
    write(`${base}.OutputCommand_W`, commandW === 0 ? 0 : -commandW);
    write(`${base}.OutputCommandInternal_W`, commandW);
    write(`${base}.OutputLastWrite`, batteryLastCommandAt);
    publishBatteryStatus(reason);
    const completed = (error, receipt) => {
        const discardOutstanding = error && receipt?.notDispatched === true && recordsOutstanding
            && batteryUnobservedCommandW === commandW && batteryUnobservedCommandSince === commandAt;
        if (discardOutstanding) {
            batteryUnobservedCommandW = previousUnobservedW;
            batteryUnobservedCommandSince = previousUnobservedSince;
        }
        if (generation !== batteryWriteGeneration) {
            if (discardOutstanding) publishBatteryStatus(getState(`${base}.OutputStatus`)?.val);
            return;
        }
        if (error) {
            batteryPendingCommand = null;
            batteryStopPending = false;
            batteryOutputOwned = true;
            if (error.code === 'BATTERY_LIVE_REPLAN' && receipt?.notDispatched === true)
                return stopBatteryLegacyOutput(error.message);
            batteryOutputFault = `Speicher-Ausgangsschreibfehler: ${String(error.message || error)}`;
            write(`${base}.RequestedPower_W`, 0);
            publishBatteryStatus(`${batteryOutputFault}; Nullbefehl erforderlich`);
        } else if (commandW === 0 && batteryPendingCommand) {
            batteryPendingCommand.transportComplete = true;
            // DB acceptance alone does not prove that the inverter stopped.
            // Keep this ownership persisted across unload/crash until a later
            // successful poll confirms the measured physical zero.
            if (!confirmBatteryZero()) publishBatteryStatus(`Nullbefehl geschrieben; warte auf echte Nullleistung: ${reason}`);
        } else if (batteryPendingCommand) {
            batteryPendingCommand.transportComplete = true;
        }
    };
    let accepted;
    try {
        accepted = writeForeignState(setpointId, commandW === 0 ? 0 : -commandW, completed);
    } catch (error) {
        completed(error);
        return false;
    }
    if (!accepted) {
        batteryOutputFault = 'Speicher-Ausgang vom Schreibschutz blockiert';
        batteryPendingCommand = null;
        batteryStopPending = false;
        write(`${base}.RequestedPower_W`, 0);
        publishBatteryStatus(`${batteryOutputFault}; Ausgangsverantwortung bleibt bestehen`);
    }
    return accepted;
}

function stopBatteryOutput(reason = 'Adapter wird beendet') {
    initializeBatteryHeadsOwnership();
    if (batteryHeadsMode() || batteryHeadOwners.some(head => head.owned)) return stopBatteryHeadsOutput(reason);
    return stopBatteryLegacyOutput(reason);
}

function stopBatteryLegacyOutput(reason) {
    initializeBatteryOwnership();
    confirmBatteryZero();
    const base = `${CFG.root}.Devices.Battery`;
    write(`${base}.RequestedPower_W`, 0);
    write(`${base}.RegulationAvailable`, false);
    write(`${base}.CanCharge`, false);
    write(`${base}.CanDischarge`, false);
    if (batteryStopPending) return publishBatteryStatus(batteryUnobservedCommandW !== 0
        ? `Nullbefehl noch offen: frueherer Befehl ${batteryUnobservedCommandW} W noch nicht physisch beobachtet; Reserve bleibt bestehen`
        : `Nullbefehl noch offen: ${reason}`);
    if (hasOwnedBatteryOutput()) return sendBatteryCommand(0, reason);
    publishBatteryStatus(`Gesperrt: ${reason}`);
}

function batteryHeadGridPhase(index) {
    const phase = Number(nativeConfig[`batteryHead${index}GridPhase`] ?? 0);
    return [1, 2, 3].includes(phase) ? phase : 0;
}

function batteryHeadPhaseRoom(heads) {
    if (!batteryHeadsMode() || !heads.length || heads.some(head => !batteryHeadGridPhase(head.index))
        || typeof phaseTestActive === 'function' && phaseTestActive()) return null;
    const reservations = coordinatedPhaseReservations('Battery');
    const limitA = batterySetting('HouseConnectionWorkingLimit_A', 46);
    if (!reservations.valid || !(limitA > 0) || !Array.isArray(reservations.otherW)
        || reservations.otherW.length !== 3 || reservations.otherW.some(w => !Number.isFinite(w) || w < 0)) return [];
    const groups = [];
    for (const phase of [1, 2, 3]) {
        const members = heads.filter(head => batteryHeadGridPhase(head.index) === phase);
        if (!members.length) continue;
        const imp = batteryInput(CFG.dp.haPhaseImportW?.[phase - 1], SMA_GRID_MAX_AGE_MS);
        const exp = batteryInput(CFG.dp.haPhaseExportW?.[phase - 1], SMA_GRID_MAX_AGE_MS);
        const current = batteryInput(CFG.dp.myPvDhwHaCurrentA?.[phase - 1], SMA_GRID_MAX_AGE_MS);
        const directional = CFG.dp.haPhaseImportW?.some(Boolean) || CFG.dp.haPhaseExportW?.some(Boolean);
        const measuredA = directional && typeof imp?.val === 'number' && imp.val >= 0
            && typeof exp?.val === 'number' && exp.val >= 0 ? (imp.val - exp.val) / 230
            : !directional && typeof current?.val === 'number' && current.val >= 0 ? current.val : null;
        if (measuredA === null || !Number.isFinite(measuredA)
            || directional && Math.abs(imp.ts - exp.ts) > 2000
            || members.some(head => !head.valid || !Number.isFinite(head.acPowerW))) return [];
        const actualW = members.reduce((sum, head) => sum + head.acPowerW, 0);
        groups.push({phase, heads: members, capW: Math.max(0, Math.floor(actualW
            + (limitA - measuredA) * 230 - reservations.otherW[phase - 1]))});
    }
    return groups;
}

function batteryHeadPhaseLimits(state, heads) {
    const rooms = batteryHeadPhaseRoom(heads);
    if (rooms === null) return heads;
    const caps = new Map();
    for (const room of rooms) {
        const allocation = sunEnergyHeads.allocate(room.capW, room.heads, batteryHeadsAllocationOptions(state));
        for (const command of allocation.commands || []) caps.set(command.index, Math.max(0, command.internalW));
    }
    return heads.map(head => ({...head, maxChargeW: Math.min(head.maxChargeW, caps.get(head.index) || 0)}));
}

function batteryHouseConnectionCapW(actualW) {
    if (batteryHeadsMode()) {
        const snapshot = batteryHeadsSnapshot();
        const rooms = snapshot.valid ? batteryHeadPhaseRoom(snapshot.heads) : [];
        if (rooms !== null) return rooms.length ? rooms.reduce((sum, room) => sum + room.capW, 0) : null;
    }
    const imports = CFG.dp.haPhaseImportW || [];
    const exports = CFG.dp.haPhaseExportW || [];
    const currents = CFG.dp.myPvDhwHaCurrentA || [];
    const directional = [...imports, ...exports].some(Boolean);
    if (directional && (imports.length !== 3 || exports.length !== 3
        || [...imports, ...exports].some(id => !id))) return null;
    if (!directional && (currents.length !== 3 || currents.some(id => !id))) return null;
    const maximumA = batterySetting('HouseConnectionWorkingLimit_A', 46);
    const reservations = typeof coordinatedPhaseReservations === 'function'
        ? coordinatedPhaseReservations('Battery') : null;
    if (maximumA === null || maximumA <= 0 || maximumA > 1000 || !reservations?.valid
        || !Array.isArray(reservations.otherW) || reservations.otherW.length !== 3) return null;
    const measuredNumber = id => {
        // The shared SMA phase measurements have their own source contract;
        // SunEnergy's device/heartbeat age setting must not widen this gate.
        const state = batteryInput(id, SMA_GRID_MAX_AGE_MS);
        return state ? batteryNumber(state.val) : null;
    };
    const headroom = [0, 1, 2].map(p => {
        let measuredA;
        if (directional) {
            const importW = measuredNumber(imports[p]);
            const exportW = measuredNumber(exports[p]);
            if (importW === null || importW < 0 || exportW === null || exportW < 0) return null;
            measuredA = (importW - exportW) / 230;
        } else measuredA = measuredNumber(currents[p]);
        const pendingW = batteryNumber(reservations.otherW[p]);
        if (measuredA === null || pendingW === null || pendingW < 0) return null;
        // The battery's physical grid phase is not assumed. Reserve each
        // positive power change conservatively against EVERY grid phase.
        return actualW + (maximumA - measuredA) * 230 - pendingW;
    });
    return headroom.some(value => value === null) ? null : Math.max(0, Math.floor(Math.min(...headroom)));
}

function updateBatteryProductionOutput() {
    if (!batteryHeadsMode()) batteryPlanningProfile();
    initializeBatteryHeadsOwnership();
    if (batteryHeadsMode() || batteryHeadOwners.some(head => head.owned) || batteryHeadsOwnershipFault)
        return updateBatteryHeadsOutput();
    initializeBatteryOwnership();
    observeBatteryOutstandingCommand();
    confirmBatteryPhysicalStop();
    confirmBatteryZero();
    if (typeof phaseTestActive === 'function' && phaseTestActive())
        return stopBatteryLegacyOutput('Speicher waehrend Phasentest pausiert');
    const r = CFG.root;
    const base = `${r}.Devices.Battery`;
    const released = nativeConfig.globalWriteEnabled === true
        && nativeConfig.batteryPresent === true && nativeConfig.batteryControlEnabled === true
        && getState(`${r}.System.RealOutputsEnabled`)?.val === true
        && getState(`${base}.Present`)?.val === true
        && getState(`${base}.ControlEnabled`)?.val === true
        && nativeConfig.batteryProductionArmed === true;
    if (!hasOwnedBatteryOutput() && (!released || getState(`${base}.ResetFault`)?.val === true)) {
        batteryOutputFault = '';
        write(`${base}.ResetFault`, false);
    }
    const state = batteryRegulationState();
    write(`${base}.RegulationAvailable`, state.available);
    write(`${base}.CanCharge`, state.canCharge);
    write(`${base}.CanDischarge`, state.canDischarge);
    if (state.actualW !== null) write(`${base}.ActualPower_W`, Math.round(state.actualW));
    if (!state.eligible) return stopBatteryOutput(state.reason);
    const forecastRecovery = getState(`${r}.Control.BatteryForecastReserveCharge_W`)?.val > 0;
    if (getState(`${r}.System.DataValid`)?.val !== true
        || getState(`${r}.Control.Valid`)?.val !== true)
        return stopBatteryOutput('EMS-Eingangsdaten oder Echtzeitregler ungueltig');
    if (CFG.dp.haCritical && batteryBoolean(CFG.dp.haCritical) !== false)
        return stopBatteryOutput('Hausanschlussschutz aktiv oder ungueltig');
    const controlUpdate = batteryNumber(getState(`${r}.Control.LastUpdate`)?.val);
    if (controlUpdate === null || controlUpdate <= 0 || controlUpdate > Date.now() + 1000
        || Date.now() - controlUpdate > state.measurementAgeMs)
        return stopBatteryOutput('EMS-Echtzeitregler ist veraltet');
    const rawTarget = batteryNumber(getState(`${r}.Control.Targets.Battery_W`)?.val);
    if (rawTarget === null) return stopBatteryOutput('ungueltiger Speicher-Sollwert');
    const vehiclePriority = !forecastRecovery && typeof batteryVehicleOutputPriority === 'function'
        && batteryVehicleOutputPriority(rawTarget);
    const vehicleCapW = vehiclePriority ? batteryVehicleOutputCapW(state, vehiclePriority) : Infinity;
    if (vehiclePriority && (rawTarget <= 0 || vehicleCapW <= 0)) return stopBatteryOutput(vehiclePriority);
    if (rawTarget < 0 && typeof batteryWallboxSupportExpired === 'function' && batteryWallboxSupportExpired(state))
        return stopBatteryOutput(batteryWallboxReserveReason());
    const forecastCapW = forecastRecovery ? batteryForecastReserveOutputCapW(state) : 0;
    if (forecastRecovery && (rawTarget <= 0 || forecastCapW <= 0))
        return stopBatteryOutput('Prognose-Speichernachladung nicht mehr freigegeben');
    const priceSafeTarget = forecastRecovery ? Math.min(rawTarget, forecastCapW)
        : typeof batteryPriceSafeTarget === 'function' ? batteryPriceSafeTarget(rawTarget) : rawTarget;
    let targetW = Math.round(Math.max(state.canDischarge ? -state.maxDischargeW : 0,
        Math.min(state.canCharge ? state.maxChargeW : 0, priceSafeTarget)));
    const houseCapW = batteryHouseConnectionCapW(state.actualW);
    if (houseCapW === null) return stopBatteryOutput('Hausanschlussmessung oder gemeinsame Phasenreserve ungueltig');
    let chargeCapW = Math.min(houseCapW, vehicleCapW);
    // The allocator's limit can change between its calculation and this
    // output. Charge competes with heaters and wallboxes for the same gross
    // consumption budget; real/pending peer load must not be counted as zero.
    if (typeof currentConsumptionLimit !== 'function')
        return stopBatteryOutput('gemeinsame Netzbetreibergrenze nicht verfuegbar');
    const consumption = currentConsumptionLimit();
    if (!consumption.valid) return stopBatteryOutput(consumption.reason || 'Netzbetreibergrenze ungueltig');
    if (consumption.groupNet) {
        const group = typeof gridGroupDeviceLimit === 'function'
            ? gridGroupDeviceLimit('Battery', consumption) : {valid: false, reason: 'Gruppenbilanzpruefung fehlt'};
        if (!group.valid) return stopBatteryOutput(group.reason);
        if (group.maximumW !== null) chargeCapW = Math.min(chargeCapW, Math.floor(group.maximumW));
    } else if (consumption.budgetW !== null) {
        const budgetW = batteryNumber(consumption.budgetW);
        const loads = typeof coordinatedConsumptionLoads === 'function'
            ? coordinatedConsumptionLoads() : null;
        const values = loads ? [loads.dhwW, loads.heatingW, loads.wallboxW] : [];
        if (budgetW === null || budgetW < 0 || !loads || loads.valid === false
            || values.some(value => batteryNumber(value) === null || Number(value) < 0))
            return stopBatteryOutput('gemeinsames Verbraucherbudget oder Restlasten ungueltig');
        const remainingW = Math.max(0, budgetW - values.reduce((sumW, valueW) => sumW + Number(valueW), 0));
        chargeCapW = Math.min(chargeCapW, Math.floor(remainingW));
    }
    targetW = Math.min(targetW, chargeCapW);
    if (batteryTargetInDeadband(targetW, state.deadbandW)) targetW = 0;
    const wallboxBufferW = batteryNumber(getState(`${r}.Control.BatteryWallboxBuffer_W`)?.val) ?? 0;
    if (batteryPendingCommand?.reversalFromW && state.actualW * batteryLastCommandW <= 0) {
        if (!forecastRecovery && wallboxBufferW === 0 && (batteryLastCommandW < 0 || batteryLastCommandW <= chargeCapW)
            && canWaitForBatteryReversal(state, batteryLastCommandW, batteryPendingCommand.at))
            return publishBatteryStatus('Direkter Richtungswechsel gesendet; AC-Rueckmeldung folgt');
        return stopBatteryOutput('Direkter Richtungswechsel: Rueckmeldung oder Netzbudget entfallen');
    }
    // A genuine zero or smaller magnitude is immediate.
    if (targetW === 0) {
        const reason = rawTarget > 0 && !state.canCharge ? 'Laden gesperrt: maximaler SoC oder Ladeleistungsgrenze'
            : rawTarget < 0 && !state.canDischarge ? state.minSoc <= 0
                ? 'Entladen gesperrt: positive Mindest-SoC-Reserve erforderlich'
                : 'Entladen gesperrt: Mindest-SoC, Entladegrenze oder Eigenverbrauchsfreigabe'
                : rawTarget > 0 && houseCapW <= 0 ? 'Laden gesperrt: gemeinsame Hausanschluss-Phasenreserve ausgeschoepft'
                    : 'Speicher-Sollwert null, im Totband oder gemeinsames Verbraucherbudget ausgeschoepft';
        stopBatteryOutput(reason);
        // Zero demand is not a broken controller. Keep availability visible
        // for allocator/debug users while no previous stop remains pending.
        if (!batteryStopPending) {
            write(`${base}.RegulationAvailable`, state.available);
            write(`${base}.CanCharge`, state.canCharge);
            write(`${base}.CanDischarge`, state.canDischarge);
        }
        return;
    }
    const differenceW = state.actualW - batteryLastCommandW;
    const settled = Math.abs(differenceW) <= state.toleranceW;
    write(`${base}.ActuatorDifference_W`, Math.round(differenceW));
    write(`${base}.ActuatorSettled`, settled);
    const reverse = batteryLastCommandW !== 0 && Math.sign(targetW) !== Math.sign(batteryLastCommandW);
    if (reverse) {
        if (!forecastRecovery && wallboxBufferW === 0) {
            const previousW = batteryLastCommandW > 0 ? batteryReservedChargeW
                : Math.min(batteryLastCommandW, batteryUnobservedCommandW);
            const commandW = batteryDirectReversalW(state, targetW, previousW, realtimeGridMeasurement());
            if (commandW) {
                write(`${base}.EffectiveStep_W`, Math.abs(batteryLastCommandW - commandW));
                return sendBatteryCommand(commandW, 'Direkter Richtungswechsel am Speicher', previousW);
            }
        }
        return stopBatteryOutput(BATTERY_REVERSE_TO_ZERO);
    }
    // A previous stop being delivered successfully does not mean the physical
    // inverter has already stopped. Do not ramp into an unowned residual load.
    if (!hasOwnedBatteryOutput() && Math.abs(state.actualW) > state.toleranceW) {
        write(`${base}.RequestedPower_W`, 0);
        return publishBatteryStatus('Warte auf echte Nullleistung vor Uebernahme/Richtungswechsel');
    }
    const reduction = batteryLastCommandW !== 0 && Math.abs(targetW) < Math.abs(batteryLastCommandW);
    if (!reduction && batteryPendingCommand) {
        const heartbeat = getState(nativeConfig.batteryHeartbeatId)?.val;
        const heartbeatAt = batteryNumber(heartbeat) ?? (typeof heartbeat === 'string' ? Date.parse(heartbeat) : NaN);
        if (batteryPendingCommand.transportComplete && settled
            && (Number(getState(batteryAcMeasurementId())?.ts) >= batteryPendingCommand.at
                || batteryCoherentSources(batteryAcMeasurementId())
                    && Number.isFinite(heartbeatAt) && heartbeatAt >= batteryPendingCommand.at)) {
            batteryPendingCommand = null;
            if (batteryUnobservedCommandW === 0) {
                batteryReservedChargeW = Math.max(0, batteryLastCommandW);
                publishBatteryStatus('Aktueller Speicherbefehl physisch bestaetigt; vorherige Mehrleistungsreserve reduziert');
            }
        } else {
            if (Date.now() - batteryPendingCommand.at >= state.feedbackTimeoutMs) {
                batteryOutputFault = 'Speicher folgt Sollwert nicht innerhalb der Rueckmeldefrist';
                return stopBatteryOutput(batteryOutputFault);
            }
            return publishBatteryStatus('Warte auf bestaetigte echte Speicherleistung; keine weitere Erhoehung');
        }
    }
    if (!reduction && batteryLastCommandAt && Date.now() - batteryLastCommandAt < state.cycleMs)
        return publishBatteryStatus('Speicher-Regelschritt wartet auf Mindestabstand');
    // Keep the external GS demand fresh at the configured cadence, even at a
    // constant target. The completed transport AND real feedback check above
    // must pass first: refreshing an unobserved request would reset its timeout
    // forever and could accumulate writes to an unresponsive actuator.
    if (targetW === batteryLastCommandW && hasOwnedBatteryOutput()) {
        write(`${base}.EffectiveStep_W`, 0);
        return sendBatteryCommand(targetW, 'Speicher-Sollwert physisch bestaetigt; zyklische Auffrischung');
    }
    const maximumMagnitudeW = reduction ? Math.abs(targetW) : Math.abs(batteryLastCommandW) + state.stepW;
    const commandW = Math.sign(targetW) * Math.round(Math.min(Math.abs(targetW), maximumMagnitudeW));
    write(`${base}.EffectiveStep_W`, Math.abs(commandW - batteryLastCommandW));
    sendBatteryCommand(commandW, reduction ? 'Speicher-Budget sofort reduziert'
        : `Speicher-Feinschritt ${Math.round(state.stepW)} W; GS ${-commandW} W`);
}

/* Multi-head standard-adapter transport. Each head has its own durable claim,
 * original /read snapshot and electrical confirmation. Aggregate cancellation
 * is never evidence that individual inverters have stopped. */
let batteryHeadOwners = [];
let batteryHeadsOwnershipInitialized = false;
let batteryHeadsOwnershipFault = '';
let batteryHeadsFault = '';
let batteryHeadsGeneration = 0;
let batteryHeadsGsConflict = null;
let batteryLiveClock = null;
const batteryHeadForeignGsWrites = new Map();

function batteryHeadsMode() { return nativeConfig.batteryDispatchMode === 'sunenergy-heads'; }

function createBatteryHeadsStates(base) {
    stateDef(`${base}.HeadsVerified`, false, 'boolean', 'indicator', '', 'Konfigurierte SunEnergy-Koepfe und exklusive Treiberzustaendigkeit geprueft');
    stateDef(`${base}.HeadOwnership_JSON`, '{"version":1,"heads":[]}', 'string', 'json', '', 'Dauerhafte Ausgangsverantwortung je Kopf, auch nach Zuordnungswechsel');
    stateDef(`${base}.HeadAllocation_JSON`, '{}', 'string', 'json', '', 'SoC- und kapazitaetsgewichtete begrenzte Kopfverteilung');
    if (batteryHeadsMode() && Number(nativeConfig.batteryHeadCount) > 1)
        stateDef(`${base}.LastLowPowerHead`, 0, 'number', 'value', '', 'Letzter bei kleiner Gesamtleistung bestaetigter Speicherkopf');
    for (let index = 1; index <= 3; index++) {
        const headBase = `${base}.Heads.${index}`;
        const definitions = [
            ['Valid', false, 'boolean', 'indicator', '', 'Frischer vollstaendiger Original-Snapshot dieses Kopfes'],
            ['Status', 'Nicht geprueft', 'string', 'text', '', 'Rueckmeldung und Ausgangsstatus dieses Kopfes'],
            ['SoC_pct', null, 'number', 'value', '%', 'SoC aus dem Original-Snapshot'],
            ['Packs', null, 'number', 'value', '', 'Kapazitaetsgewicht ON'],
            ['ActualPower_W', null, 'number', 'value.power', 'W', 'AC GP: positiv Laden, negativ Entladen'],
            ['ReportedSetpoint_W', null, 'number', 'value.power', 'W', 'GS-Rueckmeldung: positiv Entladen, negativ Laden'],
            ['SnapshotAt', 0, 'number', 'value.time', '', 'Originalzeitstempel des vollstaendigen /read-Snapshots'],
            ['OutputOwned', false, 'boolean', 'indicator', '', 'Verantwortung fuer diesen Ausgang'],
            ['OutputSetpointId', '', 'string', 'text', '', 'Tatsaechlich uebernommener GS-Ausgang'],
            ['OutputCommandInternal_W', 0, 'number', 'value.power', 'W', 'Befehl: positiv Laden, negativ Entladen'],
            ['OutputReservedCharge_W', 0, 'number', 'value.power', 'W', 'Ladeleistungsreserve einschliesslich ungeklaerter Altbefehle'],
            ['OutputUnobservedCommand_W', 0, 'number', 'value.power', 'W', 'Noch nicht physisch beobachteter Altbefehl'],
            ['OutputUnobservedCommandSince', 0, 'number', 'value.time', '', 'Originalzeitpunkt des unbeobachteten Befehls'],
            ['OutputLastWrite', 0, 'number', 'value.time', '', 'Letzter GS-Schreibauftrag'],
            ['ActuatorSettled', false, 'boolean', 'indicator', '', 'GS und elektrische GP-Antwort nach Schreibauftrag bestaetigt']
        ];
        definitions.forEach(([name, value, type, role, unit, label]) =>
            stateDef(`${headBase}.${name}`, value, type, role, unit, label));
    }
}

function batteryHeadId(id) {
    const match = typeof id === 'string' && id.match(/^(sunenergyxt500\.\d+)\.heads\.([1-3])\.control\.GS$/);
    return match ? {index: Number(match[2]), setpointId: id,
        baseId: `${match[1]}.heads.${match[2]}`} : null;
}

function batteryHeadGsConflictReason(setpointId) {
    return `Kopf ${batteryHeadId(setpointId).index}: bestaetigter GS-Wert weicht ohne offenen EMS-Auftrag ab; Reglerzustaendigkeit pruefen`;
}

function initializeBatteryHeadsOwnership() {
    if (batteryHeadsOwnershipInitialized) return;
    batteryHeadsOwnershipInitialized = true;
    const base = `${CFG.root}.Devices.Battery`;
    const persisted = getState(`${base}.HeadOwnership_JSON`);
    if (persisted && persisted.val) {
        try {
            const body = JSON.parse(persisted.val);
            if (body.version !== 1 || !Array.isArray(body.heads) || body.heads.length > 6)
                throw new Error('ungueltiges Format');
            if (body.gsConflictId !== undefined) {
                if (!batteryHeadId(body.gsConflictId)) throw new Error('ungueltiger GS-Konflikt');
                // A retained zero predating this process cannot release a restored conflict.
                latchBatteryHeadGsConflict(body.gsConflictId);
            }
            const ids = new Set();
            for (const saved of body.heads) {
                const parsed = batteryHeadId(saved.setpointId);
                const commandW = batteryNumber(saved.commandW), commandAt = batteryNumber(saved.commandAt);
                const reserved = batteryNumber(saved.reservedChargeW), unobserved = batteryNumber(saved.unobservedCommandW);
                const since = batteryNumber(saved.unobservedSince);
                const echoAt = batteryNumber(saved.unobservedEchoAt);
                if (!parsed || parsed.index !== saved.index || ids.has(parsed.setpointId)
                    || typeof saved.owned !== 'boolean' || [commandW, commandAt, reserved, unobserved, since].some(v => v === null)
                    || Math.abs(commandW) > 2400 || reserved < 0 || reserved > 2400
                    || Math.abs(unobserved) > 2400 || commandAt < 0 || since < 0)
                    throw new Error('ungueltiger Kopfanspruch');
                ids.add(parsed.setpointId);
                if (saved.owned || reserved > 0 || unobserved !== 0 || commandW !== 0) batteryHeadOwners.push({...parsed,
                    owned: true, commandW, commandAt, reservedChargeW: Math.max(reserved, commandW, 0),
                    // An owned ledger with zero unseen debt already records the
                    // previous command as observed. A reserve alone is not debt.
                    unobservedCommandW: saved.owned ? unobserved : unobserved || commandW || reserved,
                    unobservedSince: since || commandAt, pending: null, requirePostWriteZero: true,
                    handoffAt: persisted.ack === true && !persisted.q && saved.owned && unobserved === 0
                        ? batteryNumber(saved.handoffAt) : null,
                    unobservedEchoAt: saved.owned && unobserved !== 0 && echoAt > since
                        && echoAt <= Date.now() ? echoAt : 0});
            }
        } catch {
            batteryHeadsOwnershipFault = 'Dauerhafte Kopf-Ausgangsverantwortung ungueltig; keine freie Zuordnung rekonstruieren, manuell pruefen';
            return;
        }
    }
    // A legacy owned single-head actuator is a former output, even when its ID
    // is also part of the newly selected topology. Return it before re-arming.
    if (batteryHeadsMode() && !batteryHeadOwners.length
        && (getState(`${base}.OutputOwned`)?.val === true
            || (batteryNumber(getState(`${base}.OutputReservedCharge_W`)?.val) || 0) > 0
            || (batteryNumber(getState(`${base}.OutputUnobservedCommand_W`)?.val) || 0) !== 0)) {
        const parsed = batteryHeadId(String(getState(`${base}.OutputSetpointId`)?.val || ''));
        if (!parsed) {
            batteryHeadsOwnershipFault = 'Alter Speicher-Ausgangsanspruch ohne gueltige GS-Zuordnung; manuelle Rueckgabe erforderlich';
            return;
        }
        const commandW = batteryNumber(getState(`${base}.OutputCommandInternal_W`)?.val) || 0;
        const commandAt = batteryNumber(getState(`${base}.OutputLastWrite`)?.val) || 0;
        const reserved = batteryNumber(getState(`${base}.OutputReservedCharge_W`)?.val) || 0;
        batteryHeadOwners.push({...parsed, owned: true, commandW, commandAt,
            reservedChargeW: Math.max(reserved, commandW, 0),
            unobservedCommandW: batteryNumber(getState(`${base}.OutputUnobservedCommand_W`)?.val) || commandW || reserved,
            unobservedSince: batteryNumber(getState(`${base}.OutputUnobservedCommandSince`)?.val) || commandAt,
            pending: null});
    }
    if (batteryHeadOwners.length) {
        batteryHeadsFault ||= BATTERY_HEADS_RESTART_RETURN;
        publishBatteryHeadsStatus(batteryHeadsFault);
    }
}

function batteryHeadTelemetryGap(snapshot) {
    if (!batteryHeadsMode()) return false;
    const maxAge = batteryTimingSettings().measurementAgeMs;
    if (!snapshot) {
        // Fast output ticks normally need only the heartbeat and poll time.
        const {heads} = sunEnergyHeads.readTopology(nativeConfig);
        if (!heads.some(head => getState(head.onlineId)?.val === false
            || Date.now() - getState(head.rawResponseId)?.ts > maxAge)) return false;
        snapshot = batteryHeadsSnapshot();
    }
    const {valid, heads} = snapshot;
    return !valid && heads.length > 0 && heads.every(head => {
        if (head.valid) return true;
        if (head.reason === 'head-source-stale-or-invalid-time')
            return head.sourceTs > 0 && head.sourceAgeMs > maxAge;
        const online = getState(head.onlineId);
        return head.reason === 'head-offline-or-online-feedback-invalid'
            && online?.ack === true && !online.q && online.val === false
            && online.ts > 0 && online.ts <= Date.now();
    });
}

function batteryHeadsSnapshot() {
    const topology = sunEnergyHeads.readTopology(nativeConfig);
    const settings = batteryTimingSettings();
    if (!topology.valid || !settings.valid) return {valid: false, reason: topology.reason || 'ungueltige Regelfristen',
        topology, heads: [], actualW: null, soc: null};
    const heads = topology.heads.map(head => ({...head,
        ...sunEnergyHeads.parseHeadSnapshot(getState(head.rawResponseId), {now: Date.now(),
            maxAgeMs: settings.measurementAgeMs, index: head.index, onlineState: getState(head.onlineId),
            includeDiagnostics: topology.count === 1})}));
    const valid = heads.every(head => head.valid);
    const packs = valid ? heads.reduce((sum, head) => sum + head.packs, 0) : 0;
    return {valid, reason: valid ? 'Alle Kopf-Snapshots frisch' : heads.filter(head => !head.valid)
        .map(head => `Kopf ${head.index}: ${head.reason}`).join('; '), topology, heads,
        actualW: valid ? heads.reduce((sum, head) => sum + head.acPowerW, 0) : null,
        soc: valid ? heads.reduce((sum, head) => sum + head.soc * head.packs, 0) / packs : null};
}

// Device telemetry and operator policy remain separate. Never overwrite the
// configured manual capacity or power caps with a transient online profile.
let fullChargeObservation = null;

function observeBatteryFullCharge(full, sampleAt, sourceKey, now = Date.now(), maxGap = 30000) {
    if (typeof measuredBatteryFullAt !== 'function' || typeof getActualState === 'function') return; // Replays cannot update the real calibration clock.
    if (!full || !Number.isSafeInteger(sampleAt) || sampleAt <= 0 || sampleAt > now || now - sampleAt > maxGap) {
        fullChargeObservation = null;
        return;
    }
    const previous = fullChargeObservation;
    if (!previous || previous.sourceKey !== sourceKey || sampleAt < previous.at || sampleAt - previous.at > maxGap)
        fullChargeObservation = {since: sampleAt, at: sampleAt, sourceKey};
    else if (sampleAt > previous.at) {
        previous.at = sampleAt;
        if (!previous.recorded && sampleAt - previous.since >= 30000) {
            previous.recorded = true;
            if (sampleAt > measuredBatteryFullAt(now)) {
                write(`${CFG.root}.Devices.Battery.LastFullChargeAt`, sampleAt);
                if (typeof requestForecastRebuild === 'function' && typeof setTimeout === 'function') requestForecastRebuild();
            }
        }
    }
}

function batteryPlanningProfile(snapshot = null) {
    if (!batteryHeadsMode()) {
        const base = `${CFG.root}.Devices.Battery.Profile`;
        if (getState(`${base}.Valid`)?.val === true || getState(`${base}.CapacityValid`)?.val === true) {
            write(`${base}.Valid`, false); write(`${base}.CapacityValid`, false);
            write(`${base}.Status`, 'Nicht aktiv: SunEnergy-Kopfprofil im gewaehlten Betriebsmodus nicht verwendet');
            for (const field of ['SoC_pct', 'ActualPower_W', 'OnlinePacks', 'Capacity_kWh',
                'MaxCharge_W', 'MaxDischarge_W', 'DeviceMinSoC_pct', 'DeviceMaxSoC_pct'])
                write(`${base}.${field}`, null);
            write(`${base}.SourceAt`, 0); write(`${base}.OldestSourceAt`, 0);
        }
        batteryPlanningLastSignature = undefined;
        return null;
    }
    snapshot = snapshot || batteryHeadsSnapshot();
    const configuredSource = getState(`${CFG.root}.Config.BatteryCapacitySource`);
    const profile = sunEnergyHeads.deviceProfile(snapshot.heads, {
        topology: snapshot.topology,
        capacitySource: configuredSource ? configuredSource.val : nativeConfig.batteryCapacitySource || 'manual',
        manualCapacityKWh: batterySetting('BatteryCapacity_kWh', 10),
        packCapacityKWh: batterySetting('BatteryPackCapacity_kWh', 0),
        maxChargeW: batterySetting('BatteryMaxCharge_W', 2400),
        maxDischargeW: batterySetting('BatteryMaxDischarge_W', 2400)
    });
    if (!snapshot.valid) {
        profile.valid = false;
        profile.reason = snapshot.reason;
    }
    const full = snapshot.valid && snapshot.heads.length > 0 && snapshot.heads.every(head =>
        head.settledFull && head.sourceFrom === batteryHeadDriver(head) && Number.isFinite(head.deviceTs)
        && head.deviceTs <= head.sourceTs + 1000 && Date.now() - head.deviceTs <= batteryTimingSettings().measurementAgeMs);
    observeBatteryFullCharge(full, full ? Math.min(...snapshot.heads.map(head => Math.min(head.deviceTs, head.sourceTs))) : 0,
        full ? snapshot.heads.map(head => head.setpointId + '/' + head.packs).join(',') : '');
    const base = `${CFG.root}.Devices.Battery.Profile`;
    const number = value => profile.valid && Number.isFinite(value) ? value : null;
    write(`${base}.Valid`, profile.valid);
    write(`${base}.Status`, !profile.valid ? `Nicht bewertbar: ${profile.reason}`
        : !profile.capacityValid ? `Geraetedaten gueltig; Kapazitaet unbekannt: ${profile.capacityReason}`
        : profile.capacitySource === 'sunenergy-packs'
            ? 'Aus frischen Kopf-Snapshots; kWh aus Online-Packs und bestaetigter Packgroesse'
            : 'Aus frischen Kopf-Snapshots; Gesamtkapazitaet manuell');
    write(`${base}.SoC_pct`, number(profile.soc));
    write(`${base}.ActualPower_W`, number(profile.actualW));
    write(`${base}.OnlinePacks`, number(profile.packs));
    write(`${base}.Capacity_kWh`, profile.valid && profile.capacityValid ? profile.capacityKWh : null);
    write(`${base}.CapacityValid`, profile.valid && profile.capacityValid);
    write(`${base}.MaxCharge_W`, number(profile.maxChargeW));
    write(`${base}.MaxDischarge_W`, number(profile.maxDischargeW));
    write(`${base}.DeviceMinSoC_pct`, number(profile.deviceMinSoc));
    write(`${base}.DeviceMaxSoC_pct`, number(profile.deviceMaxSoc));
    write(`${base}.SourceAt`, profile.valid ? profile.sourceTsMax : 0);
    write(`${base}.OldestSourceAt`, profile.valid ? profile.sourceTsMin : 0);
    // SOC/power updates do not start a new 48-hour calculation every poll.
    // Topology/capacity/operator limits and loss/recovery of proof invalidate its
    // basis. Dynamic LP use affects the next scheduled forecast, not a rebuild
    // on every power poll; actual dispatch always rechecks current limits.
    const signature = JSON.stringify([profile.valid, profile.capacityValid,
        profile.capacitySource, profile.capacityKWh, profile.packs,
        batterySetting('BatteryMaxCharge_W', 2400), batterySetting('BatteryMaxDischarge_W', 2400),
        profile.deviceMinSoc, profile.deviceMaxSoc,
        snapshot.heads.map(head => [head.index, head.modelMaxDischargeW,
            snapshot.topology?.heads.find(item => item.index === head.index)?.maxChargeW,
            snapshot.topology?.heads.find(item => item.index === head.index)?.maxDischargeW])]);
    if (batteryPlanningLastSignature !== undefined && signature !== batteryPlanningLastSignature
        && typeof getActualState !== 'function'
        && typeof requestForecastRebuild === 'function' && typeof setTimeout === 'function')
        requestForecastRebuild();
    batteryPlanningLastSignature = signature;
    return profile;
}

function batteryHeadsRegulationState(forWallbox = false) {
    initializeBatteryHeadsOwnership();
    const r = CFG.root, base = `${r}.Devices.Battery`;
    const snapshot = batteryHeadsSnapshot(), settings = batteryTimingSettings();
    const profile = batteryPlanningProfile(snapshot);
    const result = {configured: snapshot.topology?.valid === true, available: false, eligible: false,
        active: batteryHeadOwners.some(head => head.owned), reason: '', actualW: snapshot.actualW,
        soc: snapshot.soc, heads: snapshot.heads, topology: snapshot.topology, capacityKWh: profile?.capacityKWh,
        minSoc: batteryEffectiveMinimumSoc(Date.now(), false), ...batteryDispatchLimits(),
        maxChargeW: batterySetting('BatteryMaxCharge_W', 2400),
        maxDischargeW: batterySetting('BatteryMaxDischarge_W', 2400),
        canCharge: false, canDischarge: false, ...settings};
    const blocked = reason => ({...result, reason});
    if (forWallbox && typeof phaseTestActive === 'function' && phaseTestActive())
        return blocked('Speicher waehrend Phasentest fuer normale Verteilung pausiert');
    if (nativeConfig.globalWriteEnabled !== true || getState(`${r}.System.RealOutputsEnabled`)?.val !== true)
        return blocked('globale Schreibfreigabe aus');
    if (nativeConfig.batteryPresent !== true || getState(`${base}.Present`)?.val !== true)
        return blocked('Speicher nicht vorhanden');
    if (nativeConfig.batteryControlEnabled !== true || getState(`${base}.ControlEnabled`)?.val !== true)
        return blocked('Speicher-Steuerfreigabe aus');
    if (nativeConfig.batteryProductionArmed !== true) return blocked('Speicher-Produktionstest nicht bestaetigt');
    if (getState(`${base}.DriverReady`)?.val !== true || getState(`${base}.HeadsVerified`)?.val !== true)
        return blocked('Mehrkopf-Treiber und exklusive Zustaendigkeit nicht geprueft');
    const restoring = batteryHeadsFault === BATTERY_HEADS_RESTART_RETURN
        && batteryHeadOwners.some(head => head.owned && head.handoffAt > 0);
    if (batteryHeadsOwnershipFault || batteryHeadsFault && !restoring)
        return blocked(batteryHeadsOwnershipFault || batteryHeadsFault);
    if (!snapshot.valid) return blocked(snapshot.reason);
    if (batteryHeadOwners.some(head => head.owned && !snapshot.topology.heads.some(h => h.setpointId === head.setpointId)))
        return blocked('Frueherer Kopf-Ausgang noch nicht zurueckgegeben');
    const pendingStops = batteryHeadOwners.filter(head => head.pending?.commandW === 0);
    const reversing = pendingStops.length > 0 && forWallbox
        && pendingStops.every(head => batteryWallboxReversing(head.pending, settings));
    if (pendingStops.length > 0 && !reversing) return blocked('Kopf-Nullbefehl noch offen');
    if (nativeConfig.batteryFaultId && batteryBoolean(nativeConfig.batteryFaultId) !== false)
        return blocked('Speicherstoerung oder ungueltige Stoerungsrueckmeldung');
    if (nativeConfig.batteryTemperatureId) {
        const source = batteryInput(nativeConfig.batteryTemperatureId, settings.measurementAgeMs);
        const temperature = source ? batteryNumber(source.val) : null;
        const limit = batterySetting('BatteryTemperatureMax_C', 50);
        if (temperature === null || temperature < -50 || temperature > 120
            || limit === null || limit < 0 || limit > 100 || temperature >= limit)
            return blocked('Speichertemperatur ungueltig oder Abschaltgrenze erreicht');
    }
    if (result.minSoc === null || result.minSoc < 0 || result.minSoc >= 100
        || result.maxSoc === null || result.maxSoc <= result.minSoc || result.maxSoc > 100
        || result.maxChargeW === null || result.maxChargeW < 0 || result.maxChargeW > 100000
        || result.maxDischargeW === null || result.maxDischargeW < 0 || result.maxDischargeW > 100000)
        return blocked('Speicher-Leistungs- oder SoC-Grenzen ungueltig');
    if (snapshot.heads.some(head => !batteryHeadOwners.some(owner => owner.owned && owner.setpointId === head.setpointId)
        && (head.gsW !== 0 || Math.abs(head.acPowerW) > settings.toleranceW)))
        return blocked('Uebernahme erfordert GS=0 und echte Nullleistung je Kopf');
    const options = batteryHeadsAllocationOptions(result);
    const charge = sunEnergyHeads.allocate(result.maxChargeW, batteryHeadsLimitedSnapshots(result), options);
    const discharge = sunEnergyHeads.allocate(-result.maxDischargeW, batteryHeadsLimitedSnapshots(result), options);
    result.availableChargeW = charge.valid ? charge.acceptedW : 0;
    result.availableDischargeW = discharge.valid ? -discharge.acceptedW : 0;
    result.reversing = reversing;
    result.canCharge = !reversing && result.availableChargeW > 0;
    result.canDischarge = result.minSoc > 0 && result.availableDischargeW > 0
        && getState(`${r}.Config.BatterySelfConsumptionEnabled`)?.val === true;
    result.available = result.canCharge || result.canDischarge;
    if (restoring) {
        const owned = batteryHeadOwners.filter(head => head.owned);
        const now = Date.now();
        if (!owned.every(head => head.handoffAt >= head.commandAt && head.handoffAt <= now
            && now - head.handoffAt <= BATTERY_HEADS_HANDOFF_MAX_AGE_MS
            && snapshot.heads.some(item => item.setpointId === head.setpointId && item.sourceTs > head.handoffAt))
            || !batteryHeadsHandoffMatches(result, owned))
            return {...result, available: false, canCharge: false, canDischarge: false, reason: BATTERY_HEADS_RESTART_RETURN};
        for (const head of owned) {
            head.handoffAt = null;
            head.settled = true;
            head.lastConfirmedAt = snapshot.heads.find(item => item.setpointId === head.setpointId).sourceTs;
        }
        batteryHeadsFault = '';
        publishBatteryHeadsStatus('SunEnergy-Stellauftrag nach Neustart uebernommen');
    }
    result.eligible = true;
    result.reason = result.available ? 'SoC- und kapazitaetsgewichtete Mehrkopfregelung bereit' : 'SoC-/Leistungsgrenzen erreicht';
    return result;
}

function batteryHeadsAllocationOptions(state) {
    return {minSoc: state.minSoc, maxSoc: state.maxSoc,
        priceFloor: Math.max(state.minSoc, typeof batteryPriceDischargeFloor === 'function' ? batteryPriceDischargeFloor() : state.minSoc),
        maxChargeW: state.maxChargeW, maxDischargeW: state.maxDischargeW,
        resumingCharge: state.heads.filter(head => !batteryHeadOwners.some(owner => owner.setpointId === head.setpointId
            && owner.commandW > 0)).map(head => head.index),
        resumingDischarge: state.heads.filter(head => !batteryHeadOwners.some(owner => owner.setpointId === head.setpointId
            && owner.commandW < 0)).map(head => head.index)};
}

function batterySingleHeadDemandW(state, targetW) {
    const threshold = Math.min(2400, batteryNumber(nativeConfig.batterySingleHeadThresholdW) ?? 500);
    const watts = Math.abs(targetW);
    return state.heads.length > 1 && watts <= threshold ? watts : 0;
}

function batterySingleHeadSelection(state, budget, owned) {
    const targetW = batterySingleHeadDemandW(state, budget.targetW);
    if (!targetW) return null;
    const active = owned.filter(head => head.commandW * budget.targetW > 0);
    const lastIndex = batteryNumber(batteryInput(`${CFG.root}.Devices.Battery.LastLowPowerHead`)?.val);
    return {targetW, activeIndex: active.length === 1 ? active[0].index : 0,
        lastIndex: [1, 2, 3].includes(lastIndex) ? lastIndex : 0,
        socHysteresisPct: Math.max(0, Math.min(100, batteryNumber(nativeConfig.batterySingleHeadSocHysteresisPct) ?? 5))};
}

function batteryHeadsLimitedSnapshots(state) {
    const heads = state.heads.map(head => ({...head,
        maxChargeW: Math.min(head.maxChargeW, state.topology.heads.find(h => h.index === head.index).maxChargeW),
        maxDischargeW: Math.min(head.maxDischargeW, state.topology.heads.find(h => h.index === head.index).maxDischargeW)}));
    if (typeof phaseTestActive === 'function' && phaseTestActive() && phaseTest.kind === 'battery')
        return heads.map(head => head.index === phaseTest.index ? head : {...head, maxChargeW: 0, maxDischargeW: 0});
    return batteryHeadPhaseLimits(state, heads);
}

function batteryReserveRecoveryRequired(state) {
    if (!batteryHeadsMode() || !state.heads?.length || !Number.isFinite(state.minSoc)
        || !Number.isFinite(state.maxSoc)) return null;
    const recovering = getState(`${CFG.root}.Devices.Battery.ReserveRecoveryActive`);
    const margin = recovering?.ack === true && !recovering.q && recovering.val === true ? 2 : 0;
    if (state.heads.some(head => !head.valid || !Number.isFinite(head.minPackSoc))) return null;
    return state.heads.some(head => head.minPackSoc < batteryReserveRecoverySoC(state, head, margin));
}

function batteryReserveRecoverySoC(state, head, margin, forecast = false) {
    const target = forecast ? BATTERY_FORECAST_RESERVE_SOC : Math.max(state.minSoc, head.minSoc) + margin;
    return Math.min(target, state.maxSoc, head.maxSoc);
}

function publishBatteryHeadsStatus(reason) {
    const base = `${CFG.root}.Devices.Battery`;
    const owned = batteryHeadOwners.filter(head => head.owned);
    const sum = key => owned.reduce((value, head) => value + head[key], 0);
    const claim = {version: 1, ...(batteryHeadsGsConflict ? {gsConflictId: batteryHeadsGsConflict.setpointId} : {}),
        heads: owned.map(head => ({index: head.index, setpointId: head.setpointId,
        owned: true, commandW: head.commandW, commandAt: head.commandAt,
        reservedChargeW: head.reservedChargeW, unobservedCommandW: head.unobservedCommandW,
        unobservedSince: head.unobservedSince,
        ...(head.handoffAt > 0 ? {handoffAt: head.handoffAt} : {}),
        ...(head.unobservedCommandW !== 0 && head.unobservedEchoAt
            ? {unobservedEchoAt: head.unobservedEchoAt} : {})}))};
    if (batteryHeadsOwnershipFault) {
        // Invalid durable proof is retained verbatim for diagnosis; clearing
        // it or its prior reserve would fabricate a returned actuator.
        write(`${base}.OutputOwned`, true); write(`${base}.OutputActive`, false);
        write(`${base}.RequestedPower_W`, 0); write(`${base}.OutputStatus`, reason);
        write(`${base}.Fault`, batteryHeadsOwnershipFault);
        write(`${CFG.root}.System.NoActuation`, false);
        return;
    }
    write(`${base}.HeadOwnership_JSON`, JSON.stringify(claim));
    write(`${base}.OutputOwned`, owned.length > 0 || Boolean(batteryHeadsOwnershipFault));
    write(`${base}.OutputActive`, owned.some(head => head.commandW !== 0) && !batteryHeadsFault);
    write(`${base}.OutputSetpointId`, '');
    write(`${base}.OutputCommandInternal_W`, sum('commandW'));
    write(`${base}.OutputCommand_W`, -sum('commandW') || 0);
    write(`${base}.RequestedPower_W`, batteryHeadsFault ? 0 : -sum('commandW') || 0);
    write(`${base}.OutputReservedCharge_W`, sum('reservedChargeW'));
    write(`${base}.OutputUnobservedCommand_W`, sum('unobservedCommandW'));
    write(`${base}.OutputUnobservedCommandSince`, owned.filter(head => head.unobservedCommandW !== 0)
        .reduce((earliest, head) => Math.min(earliest, head.unobservedSince), Infinity) === Infinity ? 0
        : Math.min(...owned.filter(head => head.unobservedCommandW !== 0).map(head => head.unobservedSince)));
    write(`${base}.OutputLastWrite`, Math.max(0, ...owned.map(head => head.commandAt)));
    write(`${base}.OutputStatus`, reason);
    write(`${base}.Fault`, batteryHeadsOwnershipFault || batteryHeadsFault);
    for (let index = 1; index <= 3; index++) {
        const head = owned.find(owner => owner.index === index);
        const hb = `${base}.Heads.${index}`;
        write(`${hb}.OutputOwned`, Boolean(head));
        write(`${hb}.OutputSetpointId`, head?.setpointId || '');
        write(`${hb}.OutputCommandInternal_W`, head?.commandW || 0);
        write(`${hb}.OutputReservedCharge_W`, head?.reservedChargeW || 0);
        write(`${hb}.OutputUnobservedCommand_W`, head?.unobservedCommandW || 0);
        write(`${hb}.OutputUnobservedCommandSince`, head?.unobservedSince || 0);
        write(`${hb}.OutputLastWrite`, head?.commandAt || 0);
    }
    const otherOwned = ['HeatPump', 'MyPV_DHW', 'MyPV_Heating', 'Wallbox0', 'Wallbox1', 'Wallbox2']
        .some(device => getState(`${CFG.root}.Devices.${device}.OutputOwned`)?.val === true);
    write(`${CFG.root}.System.NoActuation`, !owned.length && !batteryHeadsOwnershipFault && !otherOwned);
    if (owned.length || getState(`${CFG.root}.Devices.MyPV_Heating.OutputOwned`)?.val === true)
        write(`${CFG.root}.Control.Mode`, 'ALPHA_ENERGY_COORDINATED');
    const latestAt = Math.max(0, ...owned.map(head => head.commandAt));
    write(`${base}.CommandAge_s`, latestAt ? Math.max(0, (Date.now() - latestAt) / 1000) : 0);
}

function batteryHeadOwnerSnapshot(head) {
    const settings = batteryTimingSettings();
    return sunEnergyHeads.parseHeadSnapshot(getState(`${head.baseId}.info.rawResponse`),
        {now: Date.now(), maxAgeMs: settings.measurementAgeMs, index: head.index,
            onlineState: getState(`${head.baseId}.info.online`)});
}

function batteryHeadDriver(head) {
    return `system.adapter.${head.baseId.split('.heads.')[0]}`;
}

function observeForeignBatteryHeadGsWrite(id) {
    if (batteryHeadsMode() && sunEnergyHeads.readTopology(nativeConfig).heads.some(head => head.setpointId === id))
        batteryHeadForeignGsWrites.set(id, Date.now());
}

function batteryHeadHasForeignGsWrite(head, since) {
    const state = getState(head.setpointId);
    return batteryHeadForeignGsWrites.get(head.setpointId) >= since
        || state?.ack === false && state.from !== `system.adapter.${CFG.root}`
        || state?.ack === true && state.ts >= since && state.from !== batteryHeadDriver(head);
}

function batteryHeadDriverZero(head, completedAt, sourceTs) {
    const ack = getState(head.setpointId);
    return ack?.ack === true && !ack.q && ack.val === 0 && ack.from === batteryHeadDriver(head)
        && ack.ts > completedAt && ack.ts <= sourceTs;
}

function batteryHeadDriverAcquisition(head, actual, after, settings) {
    return actual.sourceFrom === batteryHeadDriver(head) && actual.sourceTs > after
        && actual.deviceTs > after && actual.deviceTs <= actual.sourceTs + 1000
        && Date.now() - actual.deviceTs <= settings.measurementAgeMs;
}

function batteryHeadPreviousGsFeedback(head) {
    if (head.owned) return head.gsFeedback?.commandAt === head.commandAt ? head.gsFeedback : null;
    const idle = batteryHeadOwnerSnapshot(head), settings = batteryTimingSettings();
    return idle.valid && idle.gsW === 0 && idle.acPowerW === 0 && batteryHeadDriverAcquisition(head, idle, 0, settings)
        ? {commandW: 0, commandAt: 0, deviceTs: idle.deviceTs} : null;
}

function latchBatteryHeadGsConflict(setpointId) {
    if (batteryHeadsGsConflict || batteryHeadsFault && batteryHeadsFault !== BATTERY_HEADS_RESTART_RETURN) return;
    batteryHeadsFault = batteryHeadGsConflictReason(setpointId);
    batteryHeadsGsConflict = {setpointId, since: Date.now(), after: new Map()};
}

// A fresh original /read from the head proves standstill independently of which
// earlier GS caused the conflict. Order it after the stop transport, newer
// nonzero observations and external writes, including across reordered polls.
function batteryHeadConflictZero(head, actual, settings) {
    const conflict = batteryHeadsGsConflict;
    if (!conflict || !actual.valid || !settings.valid) return false;
    const after = Math.max(conflict.since, conflict.after.get(head.setpointId) || 0);
    if (!batteryHeadDriverAcquisition(head, actual, after, settings)) return false;
    if (actual.gsW !== 0 || actual.acPowerW !== 0) {
        conflict.after.set(head.setpointId, actual.deviceTs);
        return false;
    }
    const online = getState(`${head.baseId}.info.online`), gs = getState(head.setpointId);
    return online?.ack === true && !online.q && online.val === true
        && !batteryHeadHasForeignGsWrite(head, actual.deviceTs)
        && !(gs?.ts >= actual.sourceTs && gs.val !== 0);
}

function observeBatteryHeadsGsRecovery() {
    const conflict = batteryHeadsGsConflict, base = `${CFG.root}.Devices.Battery`;
    if (!conflict || batteryHeadsOwnershipFault || batteryHeadsFault !== batteryHeadGsConflictReason(conflict.setpointId)
        || !batteryHeadsMode() || getState(`${base}.DriverReady`)?.val !== true
        || getState(`${base}.HeadsVerified`)?.val !== true) return false;
    const snapshot = batteryHeadsSnapshot(), timing = batteryTimingSettings();
    let stopped = snapshot.valid && snapshot.heads.some(head => head.setpointId === conflict.setpointId);
    for (const [index, actual] of snapshot.heads.entries()) {
        if (!batteryHeadConflictZero(snapshot.topology.heads[index], actual, timing)) stopped = false;
    }
    return stopped && batteryHeadOwners.every(head => !head.owned && !head.pending
        && head.unobservedCommandW === 0 && head.reservedChargeW === 0);
}

function observeBatteryHeadZeroReturn(head, actual, settings) {
    const pending = head.pending;
    if (head.commandW !== 0 || head.unobservedCommandW === 0 || pending?.transportComplete !== true
        || !actual.valid || !settings.valid || actual.sourceTs <= pending.completedAt
        || actual.gsW !== 0 || Math.abs(actual.acPowerW) > settings.toleranceW) {
        if (head.zeroReturn && pending?.commandW === 0 && actual.valid && (actual.gsW !== 0 || Math.abs(actual.acPowerW) > settings.toleranceW))
            pending.retryZero = true;
        head.zeroReturn = null;
        return false;
    }
    const topology = batteryHeadsMode() ? sunEnergyHeads.readTopology(nativeConfig) : null;
    const online = getState(`${head.baseId}.info.online`);
    if (!topology?.valid || !topology.heads.some(item => item.setpointId === head.setpointId)
        || online?.ack !== true || online.q || online.val !== true) {
        head.zeroReturn = null;
        return false;
    }
    if (!head.zeroReturn || actual.sourceTs - head.zeroReturn.lastAt > settings.measurementAgeMs)
        head.zeroReturn = {firstAt: actual.sourceTs, lastAt: 0, samples: 0};
    const proof = head.zeroReturn;
    if (actual.sourceTs <= proof.lastAt) return false;
    proof.lastAt = actual.sourceTs;
    proof.samples++;
    return proof.samples >= 3 && proof.lastAt - proof.firstAt >= BATTERY_HEADS_ZERO_RETURN_SPAN_MS;
}

function observeBatteryHeadReversalStop(head, actual, settings) {
    const pending = head.pending;
    const reversal = pending?.reversalStop;
    if (!reversal || head.unobservedCommandW === 0 || !pending.transportComplete) return false;
    const online = getState(`${head.baseId}.info.online`);
    if (!actual.valid || !settings.valid || online?.ack !== true || online.q || online.val !== true
        || actual.sourceTs <= pending.completedAt) {
        reversal.rampAt = 0;
        return false;
    }
    if (actual.gsW !== 0 || !batteryHeadDriverZero(head, pending.completedAt, actual.sourceTs)) {
        if (reversal.rampAt && actual.gsW !== 0) pending.retryZero = true;
        reversal.rampAt = 0;
        return false;
    }
    // A driver-confirmed zero followed by same-direction rundown shows the
    // zero reached the head even if the final nonzero GS echo was skipped.
    const powerW = Math.abs(actual.acPowerW);
    if (powerW > settings.toleranceW) {
        if (actual.sourceTs === reversal.rampAt) return false;
        if (Math.sign(actual.acPowerW) !== Math.sign(head.unobservedCommandW)
            || powerW >= reversal.powerW) {
            if (reversal.rampAt && powerW > reversal.powerW) pending.retryZero = true;
            reversal.rampAt = 0;
            return false;
        }
        reversal.rampAt = actual.sourceTs;
        reversal.powerW = powerW;
        return false;
    }
    return reversal.rampAt > pending.completedAt && actual.sourceTs > reversal.rampAt
        && actual.sourceTs - reversal.rampAt <= settings.measurementAgeMs;
}

function batteryHeadDischargeCeiling(head, actual, topology = sunEnergyHeads.readTopology(nativeConfig),
    maxDischargeW = batterySetting('BatteryMaxDischarge_W', 2400)) {
    const configured = topology.heads.find(item => item.setpointId === head.setpointId);
    return configured && maxDischargeW !== null
        ? Math.floor(Math.min(actual.maxDischargeW, configured.maxDischargeW, maxDischargeW)) : 0;
}

function batteryHeadAtDischargeCeiling(head, actual, topology, maxDischargeW) {
    // At the effective discharge ceiling, a confirmed GS can yield slightly
    // less AC power. Only allow a shortfall, never overshoot or wrong direction.
    return head.commandW < 0 && actual.acPowerW > head.commandW
        && actual.acPowerW <= head.commandW * BATTERY_DISCHARGE_CEILING_MATCH_RATIO
        && -head.commandW === batteryHeadDischargeCeiling(head, actual, topology, maxDischargeW);
}

function householdDischargeFollowsGs(commandW, snapshot) {
    return snapshot.gsW === -commandW && snapshot.acPowerW <= 0
        && Math.abs(snapshot.acPowerW - commandW) <= BATTERY_HOUSEHOLD_FEEDBACK_TOLERANCE_W;
}

function settleBatteryHeadResponse(head, actual, settings) {
    const pending = head.pending;
    if (pending) {
        head.lastConfirmedAt = actual.sourceTs;
        head.gsFeedback = batteryHeadDriverAcquisition(head, actual, pending.completedAt, settings)
            && (head.commandW !== 0 || actual.acPowerW === 0)
            ? {commandW: head.commandW, commandAt: head.commandAt, deviceTs: actual.deviceTs} : null;
        if (pending.lowPower && actual.acPowerW * head.commandW > 0) {
            const id = `${CFG.root}.Devices.Battery.LastLowPowerHead`;
            if (getState(id)?.val !== head.index) write(id, head.index);
        }
    }
    if (head.chargeLimit && (pending?.limitedCharge || head.commandW > head.chargeLimit.watts)) {
        head.chargeLimit.watts = Math.max(head.chargeLimit.watts, head.commandW);
        head.chargeLimit.probeAt = Date.now() + BATTERY_PARTIAL_CHARGE_RETRY_MS;
    }
    head.reservedChargeW = Math.max(0, head.commandW);
    if (head.commandW === 0) {
        head.owned = false;
        head.requirePostWriteZero = false;
    }
    head.pending = null;
}

function observeBatteryHeads(preserveHouseholdResponse = false) {
    const settings = batteryTimingSettings();
    for (const head of batteryHeadOwners.filter(owner => owner.owned)) {
        const actual = batteryHeadOwnerSnapshot(head);
        const singleHeadStop = head.commandW === 0 && Number(nativeConfig.batteryHeadCount ?? 1) === 1 && head.index === 1;
        const clockedOrder = head.pending?.receiptClock || (head.liveFeedback || singleHeadStop)
            && batteryHeadClockLeads(actual, head.setpointId);
        let sample;
        if (clockedOrder) {
            if (head.pending) head.pending.receiptClock = true;
            sample = settings.valid && batteryLiveClockSample(head, actual, settings);
            // Return-to-zero counts distinct original reads, including the first after a write.
            if (sample) actual.sourceTs = sample.sourceTs;
            else actual.valid = false;
        }
        const zeroReturn = observeBatteryHeadZeroReturn(head, actual, settings);
        const reversalReturn = observeBatteryHeadReversalStop(head, actual, settings);
        if (!actual.valid || !settings.valid) {
            head.partialCharge = null;
            continue;
        }
        if (sample && head.pending && (!head.pending.transportComplete || sample.previousSourceTs <= head.pending.completedAt
            || head.commandW && sample.maxLeadMs > BATTERY_LIVE_CLOCK_MAX_LEAD_MS
                && !batteryLiveClockSmallPower(head, actual, head.commandW))) continue;
        if (!head.pending && !(head.handoffAt > 0) && actual.sourceTs > head.commandAt && actual.gsW !== -head.commandW)
            latchBatteryHeadGsConflict(head.setpointId);
        const stoppedCommand = head.pending?.stoppedCommand;
        const lateEcho = stoppedCommand && stoppedCommand.generation === head.unobservedGeneration
            && actual.sourceTs > stoppedCommand.completedAt
            && actual.acPowerW * head.unobservedCommandW >= 0;
        // A matching GS proves delivery even while AC power is still ramping.
        // Retain the peak until the newer command's physical response settles.
        if (head.unobservedCommandW !== 0 && actual.sourceTs > head.unobservedSince
            && actual.gsW === -head.unobservedCommandW
            && (head.pending?.commandW === head.unobservedCommandW && head.pending.transportComplete === true
                && actual.sourceTs > head.pending.completedAt || lateEcho))
            head.unobservedEchoAt ||= actual.sourceTs;
        const pending = head.pending;
        const delivered = pending ? pending.transportComplete === true : head.lastConfirmedAt > 0;
        const freshAfterWrite = actual.sourceTs > (pending?.completedAt ?? head.commandAt);
        const matchingPower = pending?.exactZero ? actual.acPowerW === 0
            && (actual.deviceTs === null || actual.deviceTs > pending.completedAt)
            : Math.abs(actual.acPowerW - head.commandW) <= settings.toleranceW
                && (!(pending?.reversalFromW || clockedOrder && head.commandW !== 0) || actual.acPowerW * head.commandW > 0);
        const matchingCeiling = delivered && freshAfterWrite && batteryHeadAtDischargeCeiling(head, actual);
        const ceilingResponse = head.commandW < 0 && head.commandW === head.unobservedCommandW
            && matchingCeiling;
        const physicalResponse = Math.sign(actual.acPowerW) === Math.sign(head.unobservedCommandW)
            && (Math.abs(actual.acPowerW) >= Math.max(1, Math.abs(head.unobservedCommandW) - settings.toleranceW)
                || ceilingResponse);
        if (head.unobservedCommandW !== 0 && actual.sourceTs > head.unobservedSince
            && actual.gsW === -head.unobservedCommandW && (physicalResponse || lateEcho)) {
            if (lateEcho) head.requirePostWriteZero = true;
            head.unobservedCommandW = 0;
            head.unobservedSince = 0;
            head.unobservedGeneration = undefined;
            head.unobservedEchoAt = 0;
        }
        const echoed = actual.sourceTs > head.commandAt && actual.gsW === -head.commandW;
        const matching = echoed && (matchingPower || matchingCeiling);
        if (delivered && echoed && freshAfterWrite && head.commandW > 0 && !matching
            && actual.acPowerW > settings.deadbandW && actual.acPowerW < head.commandW) {
            const previous = head.partialCharge;
            if (!previous || actual.sourceTs > previous.at) {
                const stable = previous
                    && Math.abs(actual.acPowerW - previous.anchorW) <= BATTERY_PARTIAL_CHARGE_MAX_CHANGE_W;
                head.partialCharge = {at: actual.sourceTs, watts: actual.acPowerW,
                    since: stable ? previous.since : actual.sourceTs,
                    anchorW: stable ? previous.anchorW : actual.acPowerW};
            }
        } else head.partialCharge = null;
        const needsPostWriteZero = head.commandW === 0 && (head.requirePostWriteZero || head.unobservedEchoAt > 0);
        const continueHouseholdFeedback = preserveHouseholdResponse && !pending && head.commandW < 0
            && head.householdFeedback?.accepted === true && head.settled && echoed
            && householdDischargeFollowsGs(head.commandW, actual);
        const settled = (matching || continueHouseholdFeedback) && delivered
            && (!needsPostWriteZero || actual.sourceTs > pending?.completedAt);
        const conflictReturn = settled && head.unobservedCommandW !== 0 && pending?.commandW === 0
            && batteryHeadConflictZero(head, actual, settings);
        if (settled && head.commandW === 0 && (conflictReturn || reversalReturn || zeroReturn
            || head.unobservedEchoAt > head.unobservedSince && actual.sourceTs > head.unobservedEchoAt)) {
            if (reversalReturn && typeof log === 'function')
                log(`SunEnergy head ${head.index}: direction change released after confirmed zero command and AC standstill`, 'info');
            else if (zeroReturn && typeof log === 'function')
                log(`SunEnergy head ${head.index}: previous ${head.unobservedCommandW} W command released after ${head.zeroReturn.samples} fresh zero feedback samples`, 'info');
            head.zeroReturn = null;
            head.unobservedCommandW = 0;
            head.unobservedSince = 0;
            head.unobservedGeneration = undefined;
            head.unobservedEchoAt = 0;
        }
        head.settled = settled && head.unobservedCommandW === 0;
        head.responseLostSince = head.settled ? 0 : head.responseLostSince || Date.now();
        write(`${CFG.root}.Devices.Battery.Heads.${head.index}.ActuatorSettled`, Boolean(settled));
        if (head.settled) settleBatteryHeadResponse(head, actual, settings);
    }
}

function confirmBatteryHeadsPhysicalStop() {
    const base = `${CFG.root}.Devices.Battery`, source = getState(`${base}.ConfirmPhysicalStop`);
    if (source?.val !== true) return false;
    write(`${base}.ConfirmPhysicalStop`, false);
    const owned = batteryHeadOwners.filter(head => head.owned), timing = batteryTimingSettings();
    const globalDisabled = nativeConfig.globalWriteEnabled === false
        && getState(`${CFG.root}.System.RealOutputsEnabled`)?.val === false;
    const batteryDisabled = nativeConfig.batteryControlEnabled === false
        && getState(`${base}.ControlEnabled`)?.val === false;
    const allowed = source.ack === false && Number(source.ts) <= Date.now() + 1000
        && (globalDisabled || batteryDisabled) && !batteryHeadsOwnershipFault
        && timing.valid && owned.length > 0 && owned.every(head => {
            const proof = batteryHeadOwnerSnapshot(head);
            return head.commandW === 0 && head.pending?.transportComplete === true
                && Number(source.ts) > head.pending.at && proof.valid && proof.sourceTs > head.pending.at
                && proof.gsW === 0 && Math.abs(proof.acPowerW) <= timing.toleranceW;
        });
    if (!allowed) {
        publishBatteryHeadsStatus('Manuelle Rueckgabe abgelehnt: Speichersteuerung oder globale Ausgabe AUS sowie Nullschreiben und frische GS/GP-Nullantwort jedes Kopfes erforderlich');
        return false;
    }
    for (const head of owned) {
        ++head.generation;
        head.owned = false; head.pending = null; head.reservedChargeW = 0;
        head.requirePostWriteZero = false;
        head.unobservedCommandW = 0; head.unobservedSince = 0; head.unobservedEchoAt = 0;
    }
    batteryHeadsFault = '';
    batteryHeadsGsConflict = null;
    publishBatteryHeadsStatus('Benutzer bestaetigt unabhaengig Stillstand und Ausschluss alter Stellauftraege je Kopf');
    return true;
}

function batteryHeadCommandEchoed(head, snapshot = batteryHeadOwnerSnapshot(head)) {
    const pending = head.pending;
    if (pending && (pending.receiptClock || head.liveFeedback && batteryHeadClockLeads(snapshot, head.setpointId))) {
        const clock = batteryLiveClockSample(head, snapshot, batteryTimingSettings());
        if (!clock || clock.previousSourceTs <= pending.completedAt) return false;
    }
    return head.commandW !== 0 && pending?.commandW === head.commandW && pending.transportComplete
        && snapshot.valid && snapshot.sourceTs > Math.max(head.commandAt, pending.completedAt)
        && snapshot.gsW === -head.commandW && snapshot.acPowerW * head.commandW >= 0;
}

function batteryLivePowerMatches(watts, snapshot, state) {
    return -snapshot.gsW === watts && snapshot.acPowerW * watts > 0
        && Math.abs(snapshot.acPowerW - watts) <= (watts < 0 ? BATTERY_HOUSEHOLD_FEEDBACK_TOLERANCE_W : state.toleranceW);
}

function observeBatteryLiveFeedback(head, snapshot, clock = null) {
    const feedback = head.liveFeedback;
    if (!feedback || !snapshot.valid || snapshot.sourceFrom !== batteryHeadDriver(head)) return 0;
    const sampleAt = clock?.sourceTs ?? snapshot.deviceTs ?? snapshot.sourceTs;
    // With independent clocks, only compare writes with local receipt times.
    // An advancing second reading can acknowledge writes preceding the first.
    const through = clock?.previousSourceTs ?? sampleAt;
    if (sampleAt > feedback.lastSampleAt && sampleAt <= snapshot.sourceTs + 1000) {
        const delivered = feedback.commands.filter(command => command.completedAt < through);
        if (delivered.length) {
            feedback.lastSampleAt = sampleAt;
            const match = delivered.findLast(command => command.watts === -snapshot.gsW);
            if (match && match.generation > feedback.confirmedGeneration) {
                feedback.confirmedGeneration = match.generation;
                feedback.commands = feedback.commands.filter(command => command.generation >= match.generation);
                feedback.unansweredSamples = 0;
            } else if (clock && delivered.some(command => command.generation > feedback.confirmedGeneration)) {
                // An unchanged order is sent once; distinct unanswered polls still count.
                feedback.unansweredSamples = (feedback.unansweredSamples || 0) + 1;
            }
            feedback.misses = delivered.filter(command => command.generation > feedback.confirmedGeneration).length;
        }
    }
    if (clock) feedback.misses = Math.max(feedback.unansweredSamples || 0,
        feedback.commands.filter(command => command.generation > feedback.confirmedGeneration).length);
    return feedback.misses;
}

function sendBatteryHeadCommand(head, commandW, reason, {limitedCharge = false, orderedReduction = false,
    exactZero = false, dischargeCeilingW = 0, householdFeedbackAfter = null, householdReplacement = false,
    chargeReduction = false, reversalFromW = 0, liveReplacement = false, lowPower = false} = {}) {
    if (commandW !== 0 && !limitedCharge && !orderedReduction && !householdReplacement && !chargeReduction && !reversalFromW
        && !liveReplacement && (head.pending || head.unobservedCommandW !== 0))
        return sendBatteryHeadCommand(head, 0, 'Unbestaetigter Nichtnullauftrag: weiterer Auftrag durch Null ersetzt');
    if (commandW > 0 && nativeConfig.par14aAccountingMode !== undefined
        && nativeConfig.par14aAccountingMode !== 'legacyGross') {
        // The new head must share the same whole-battery allowance with all
        // other heads. Existing per-head high waters remain in the snapshot.
        const groupChargeW = batteryHeadOwners.reduce((sum, peer) => sum
            + Math.max(0, peer === head ? commandW : peer.owned ? peer.commandW : 0), 0);
        const group = typeof gridGroupCommandCheck === 'function'
            ? gridGroupCommandCheck('Battery', groupChargeW) : {allowed: false, reason: 'Gruppenbilanzpruefung fehlt'};
        if (!group.allowed) {
            publishBatteryHeadsStatus(group.reason);
            return false;
        }
    }
    const generation = ++batteryHeadsGeneration;
    // The previous pending object can receive its transport receipt while
    // the following setpoint waits for the per-head output queue.
    const previous = {...head};
    const {commandW: previousCommandW, commandAt: previousCommandAt, pending: previousPending} = previous;
    const previousWriteAt = Math.max(previousCommandAt, previousPending?.completedAt || 0);
    let previousGsFeedback = commandW !== 0 ? batteryHeadPreviousGsFeedback(head) : null;
    if (!previousGsFeedback && orderedReduction && previousCommandW < commandW && commandW < 0) {
        const snapshot = batteryHeadOwnerSnapshot(head);
        const settings = batteryTimingSettings();
        // A fresh GS echo orders a reduction even while the previous AC
        // response is still rising. Keep that echo as evidence during the wait.
        if (batteryHeadCommandEchoed(head, snapshot)
            && batteryHeadDriverAcquisition(head, snapshot, previousWriteAt, settings))
            previousGsFeedback = {commandW: previousCommandW, commandAt: previousCommandAt, deviceTs: snapshot.deviceTs};
    }
    const stoppedCommand = commandW === 0 && (previousPending?.stoppedCommand
        || (previousCommandW !== 0 && previousPending?.transportComplete === true
            && previousPending.generation === previous.unobservedGeneration
            ? {generation: previousPending.generation, completedAt: previousPending.completedAt} : null));
    const reversalSnapshot = reason === BATTERY_HEADS_REVERSE_TO_ZERO && stoppedCommand
        ? batteryHeadOwnerSnapshot(head) : null;
    const reversalStop = reversalSnapshot?.valid
        && Math.sign(-reversalSnapshot.gsW) === Math.sign(previousCommandW)
        && Math.sign(reversalSnapshot.acPowerW) === Math.sign(previousCommandW)
        ? {rampAt: 0, powerW: Math.abs(reversalSnapshot.acPowerW)} : null;
    head.owned = true; head.commandW = commandW; head.commandAt = Date.now(); head.generation = generation;
    head.handoffAt = null;
    if (commandW >= 0) head.householdFeedback = null;
    head.zeroReturn = null;
    if (commandW <= 0) head.chargeLimit = null;
    if (commandW >= 0) head.dischargeLimit = null;
    if (commandW === 0 && (orderedReduction || exactZero)) head.requirePostWriteZero = true;
    if (limitedCharge) head.chargeLimit = {watts: Math.floor(head.partialCharge.watts), probeAt: Infinity};
    head.partialCharge = null;
    head.ceilingFeedback = null;
    // The transport serializes replacements to the same GS. The previous
    // peak charge stays reserved until the replacement is seen in GS and GP.
    if (limitedCharge || orderedReduction || householdReplacement || chargeReduction || reversalFromW || liveReplacement
        || commandW !== 0 && Math.abs(commandW) >= Math.abs(head.unobservedCommandW)) {
        head.unobservedCommandW = commandW;
        head.unobservedSince = commandW === 0 ? 0 : head.commandAt;
        head.unobservedGeneration = commandW === 0 ? undefined : generation;
        head.unobservedEchoAt = 0;
    }
    // Only credit the reduction once GS and GP confirm the lower command.
    head.reservedChargeW = Math.max(head.reservedChargeW, commandW, 0);
    head.settled = false; head.responseLostSince = 0;
    head.pending = {generation, commandW, previousCommandW, at: head.commandAt, transportComplete: false,
        limitedCharge, orderedReduction, exactZero, dischargeCeilingW, householdFeedbackAfter, householdReplacement,
        chargeReduction, reversalFromW, liveReplacement, lowPower,
        previousCommandAt, previousWriteAt, previousGsFeedback,
        stoppedCommand, reversalStop, receiptClock: Boolean(previousPending?.receiptClock
            || batteryLiveClock?.setpointId === head.setpointId && batteryHeadClockLeads(batteryHeadOwnerSnapshot(head), head.setpointId)),
        wallboxReversal: reason === BATTERY_HEADS_REVERSE_TO_ZERO && nativeConfig.batteryWallboxHalfStepEnabled === true
            && getState(`${CFG.root}.Control.BatteryWallboxBuffer_W`)?.val > 0};
    // Transport awaits these durable writes before accepting a nonzero GS.
    publishBatteryHeadsStatus(reason);
    const dispatch = head.pending;
    const tracksLiveFeedback = commandW !== 0 && Number(nativeConfig.batteryHeadCount ?? 1) === 1
        && getState(`${CFG.root}.Control.CoordinationActive`)?.val === true;
    head.liveFeedback = tracksLiveFeedback
        ? head.liveFeedback ?? {commands: [], lastSampleAt: 0, confirmedGeneration: 0, misses: 0} : null;
    const feedback = head.liveFeedback;
    const completed = (error, receipt) => {
        if (!error) {
            dispatch.transportComplete = true;
            dispatch.completedAt = Date.now();
            if (commandW === 0 && batteryHeadsGsConflict && head.generation === generation) {
                const after = batteryHeadsGsConflict.after;
                after.set(head.setpointId, Math.max(after.get(head.setpointId) || 0, dispatch.completedAt));
            }
            if (feedback && head.liveFeedback === feedback) {
                feedback.commands.push({watts: commandW, generation, completedAt: dispatch.completedAt});
                if (feedback.commands.length > BATTERY_LIVE_FEEDBACK_MISSES + 1) feedback.commands.shift();
            }
        }
        if (error && receipt?.notDispatched === true && commandW !== 0 && head.owned) {
            if (head.generation !== generation) {
                // A later stop can still carry the earlier unsent claim.
                // Keep the newer command and its peak until it returns to zero.
                if (head.unobservedGeneration === generation) {
                    head.unobservedCommandW = previous.unobservedCommandW;
                    head.unobservedSince = previous.unobservedSince;
                    head.unobservedGeneration = previous.unobservedGeneration;
                    head.unobservedEchoAt = previous.unobservedEchoAt;
                    head.requirePostWriteZero = true;
                }
                return;
            }
            // Roll back the unissued setpoint before evaluating GS again. The
            // previous command and its reservation still describe the device.
            const reservedChargeW = head.reservedChargeW;
            for (const key of Object.keys(head)) {
                if (!Object.hasOwn(previous, key)) delete head[key];
            }
            Object.assign(head, previous);
            const replan = ['BATTERY_DISCHARGE_REPLAN', 'BATTERY_CHARGE_REPLAN', 'BATTERY_LIVE_REPLAN'].includes(error.code);
            if (replan) {
                if (!head.owned)
                    return publishBatteryHeadsStatus('Stellauftrag vor Ausgabe verworfen. Speicherauftrag wird neu bewertet');
                if (head.pending?.transportComplete === true || !head.pending && head.lastConfirmedAt > head.commandAt)
                    return publishBatteryHeadsStatus('Neueres Leistungsbudget. Vorherigen Auftrag weiter beobachten');
            }
            // A protective return retains the existing reservation until a
            // fresh zero. An idle head's prior setpoint for that return is 0.
            if (!head.owned) {
                head.owned = true;
                head.reservedChargeW = reservedChargeW;
            }
            head.requirePostWriteZero = true;
            stopBatteryHeadsOutput(`Kopf ${head.index}: Stellauftrag vor Ausgabe verworfen`);
            return;
        }
        if (head.generation !== generation || !head.pending) return;
        if (error) {
            head.pending = null;
            batteryHeadsFault = `Kopf ${head.index}: Ausgangsschreibfehler ${String(error.message || error)}`;
            publishBatteryHeadsStatus(`${batteryHeadsFault}; Nullbefehl erforderlich, Reserve bleibt`);
        } else {
            if (dischargeCeilingW > 0) head.dischargeLimit = {watts: -commandW, ceilingW: dischargeCeilingW};
        }
    };
    let accepted;
    try { accepted = writeForeignState(head.setpointId, commandW === 0 ? 0 : -commandW, completed); }
    catch (error) { completed(error); return false; }
    if (!accepted) completed(new Error('Schreibschutz blockiert Ausgang'), {notDispatched: true});
    return accepted;
}

function batteryHeadsHandoffMatches(state, owned) {
    const direction = Math.sign(owned[0]?.commandW);
    if (direction === 0 || (direction > 0 ? !state.canCharge : !state.canDischarge)) return false;
    const totalW = owned.reduce((sum, head) => sum + head.commandW, 0);
    if (Math.abs(totalW) > (direction > 0 ? state.maxChargeW : state.maxDischargeW)) return false;
    const snapshots = batteryHeadsLimitedSnapshots(state);
    const options = batteryHeadsAllocationOptions(state);
    return owned.every(head => {
        if (Math.sign(head.commandW) !== direction || head.unobservedCommandW !== 0) return false;
        const snapshot = snapshots.find(item => item.setpointId === head.setpointId);
        if (!snapshot || snapshot.sourceTs <= head.commandAt || snapshot.gsW !== -head.commandW
            || (Math.abs(snapshot.acPowerW - head.commandW) > state.toleranceW
                && !batteryHeadAtDischargeCeiling(head, snapshot, state.topology, state.maxDischargeW))) return false;
        const allocation = sunEnergyHeads.allocate(head.commandW, [snapshot], options);
        return allocation.valid && allocation.acceptedW === head.commandW;
    });
}

function prepareBatteryHeadsRestartHandoff() {
    initializeBatteryHeadsOwnership();
    if (!batteryHeadsMode() || batteryHeadsOwnershipFault || batteryHeadsFault) return false;
    observeBatteryHeads();
    const owned = batteryHeadOwners.filter(head => head.owned);
    if (!owned.length || owned.some(head => head.pending || !head.settled)) return false;
    const state = batteryHeadsRegulationState();
    if (!state.eligible || !batteryHeadsHandoffMatches(state, owned)) return false;
    const budget = batteryHeadsBudget(state);
    const totalW = owned.reduce((sum, head) => sum + head.commandW, 0);
    if (!budget.valid || Math.sign(totalW) !== Math.sign(budget.targetW)
        || Math.abs(totalW) > Math.abs(budget.targetW)) return false;
    const now = Date.now();
    for (const head of owned) head.handoffAt = now;
    publishBatteryHeadsStatus('SunEnergy-Stellauftrag fuer Neustart gespeichert');
    return true;
}

function nearBatteryDischargeGridSample(grid, snapshot) {
    // For holding a small existing command, pair GP with the latest meter
    // publication. The validated pair can contain an older unchanged zero leg.
    const meterAt = Math.max(...(grid.sourceTs || []));
    return grid.valid && !grid.held && Date.now() - meterAt < BATTERY_START_ECHO_GRACE_MS
        && Math.abs(meterAt - snapshot.sourceTs) <= BATTERY_DISCHARGE_GRID_SKEW_MS;
}

function batteryDischargeGridAfter(grid, responseAt) {
    return grid.valid && !grid.held && grid.sourceTs?.length === 2
        && grid.sourceTs.every(ts => ts >= responseAt);
}

function canUseHouseholdDischargeFeedback(state, budget) {
    return budget.householdDischarge && state.heads.length === 1 && budget.targetW < 0 && !budget.wallboxStopDelay
        && (typeof storageWallboxCycle !== 'object' || !storageWallboxCycle?.granted);
}

function batteryHeadDirectReversalW(state, budget, head, snapshot, previousW, previousAt) {
    if (state.heads.length !== 1 || !snapshot?.valid || snapshot.gsW * previousW > 0
        || batteryHeadHasForeignGsWrite(head, previousAt)) return null;
    if (budget.targetW < 0) {
        if (!canUseHouseholdDischargeFeedback(state, budget)) return null;
    } else if (!budget.pvChargeTarget || typeof storageWallboxCycle === 'object'
        && (storageWallboxCycle?.granted || storageWallboxCycle?.stopping)) return null;
    const priorW = previousW > 0 ? Math.max(previousW, -snapshot.gsW) : Math.min(previousW, -snapshot.gsW);
    return batteryDirectReversalW(state, budget.targetW, priorW, realtimeGridMeasurement());
}

function householdDischargeMeasuredBudget(budget, snapshot, grid) {
    const targetGridW = Math.max(0, batteryNumber(getState(`${CFG.root}.Control.TargetGridPower_W`)?.val) ?? 0);
    return Math.min(-budget.targetW, Math.floor(grid.gridW - snapshot.acPowerW - targetGridW));
}

function householdDischargeCommandBudget(budget, snapshot, grid, previousW) {
    const watts = householdDischargeMeasuredBudget(budget, snapshot, grid);
    // If SMA still includes some of the import the previous step covered,
    // allow a small trim and leave a larger increase to the next meter pair.
    return batteryDischargeGridAfter(grid, snapshot.deviceTs) ? watts
        : Math.min(watts, -previousW + BATTERY_HOUSEHOLD_FEEDBACK_TOLERANCE_W);
}

function householdDischargeMeterAt(state, head, snapshot, grid, after) {
    if (!batteryHeadDriverAcquisition(head, snapshot, after, state)) return null;
    const now = Date.now();
    if (!grid.valid || grid.held || grid.sourceTs?.length !== 2 || !Number.isFinite(grid.gridW)
        || grid.sourceTs.some(ts => !Number.isFinite(ts) || ts <= after || ts > now
            || now - ts > state.measurementAgeMs) || snapshot.deviceTs > now) return null;
    const meterAt = Math.max(...grid.sourceTs);
    if (Math.abs(meterAt - snapshot.deviceTs) > BATTERY_HOUSEHOLD_PAIR_SKEW_MS) return null;
    return meterAt;
}

function householdDischargeReplacement(state, budget, head, snapshot, previousW, previousCommandAt, after) {
    const grid = realtimeGridMeasurement();
    const stop = reason => ({stop: true, reason});
    if (!grid.valid || !Number.isFinite(grid.gridW)) return stop('Netzmessung fuer Haushaltsentladung ungueltig');
    if (snapshot.sourceFrom !== batteryHeadDriver(head) || snapshot.gsW < 0 || snapshot.acPowerW > state.toleranceW
        || batteryHeadHasForeignGsWrite(head, previousCommandAt))
        return stop('Haushaltsentladung: Zustaendigkeit oder Entladerichtung entfallen');
    const now = Date.now();
    const diagnostics = snapshot.deviceDiagnostics;
    if (diagnostics?.upsMode === 1 || Object.values(diagnostics?.faultMasks || {}).some(mask => mask !== 0)
        || snapshot.deviceTs !== null && (snapshot.deviceTs > now || now - snapshot.deviceTs > state.measurementAgeMs))
        return stop('Haushaltsentladung: Kopfstoerung oder ungueltige Geraetemessung');
    const limitW = batteryHeadDischargeCeiling(head, snapshot, state.topology, state.maxDischargeW);
    if (-snapshot.acPowerW > Math.max(-previousW, snapshot.gsW, limitW) + state.toleranceW)
        return stop('Haushaltsentladung: Istleistung oberhalb der Kopfgrenze');
    const hold = Math.max(-previousW, snapshot.gsW, -snapshot.acPowerW) > limitW
        ? stop('Haushaltsentladung: Kopfgrenze erfordert eine sofortige Senkung') : {watts: 0};
    if (grid.held || grid.sourceTs?.length !== 2
        || grid.sourceTs.some(ts => !Number.isFinite(ts) || ts <= 0 || ts > now || now - ts > state.measurementAgeMs))
        return hold;
    const supportedW = householdDischargeMeasuredBudget(budget, snapshot, grid);
    if (supportedW <= state.deadbandW) {
        // A lagging GP can still show the previous ramp. Net export paired
        // with current discharge can prove that there is no demand left.
        if (grid.gridW < -state.deadbandW && nearBatteryDischargeGridSample(grid, snapshot))
            return stop('Haushaltsentladung: kein Restbedarf bei gemessener Einspeisung');
        return hold;
    }
    const watts = Math.min(supportedW, limitW, head.dischargeLimit?.watts ?? Infinity);
    // Absolute reductions are ordered by the GS output and may use the
    // current load estimate with an older inverter reading. Raising power
    // needs independent fresh readings after the last write to avoid stacking.
    if (watts <= -previousW) return {watts};
    if (householdDischargeMeterAt(state, head, snapshot, grid, after) === null) return hold;
    return {watts: Math.min(watts, -previousW + state.stepW,
        householdDischargeCommandBudget(budget, snapshot, grid, previousW))};
}

function updatePendingHouseholdDischarge(state, budget, head, snapshot) {
    const pending = head.pending;
    const correction = householdDischargeReplacement(state, budget, head, snapshot,
        head.commandW, head.commandAt, pending?.completedAt ?? head.commandAt);
    if (correction.stop) return stopBatteryHeadsOutput(correction.reason);
    if (pending && !pending.transportComplete)
        return publishBatteryHeadsStatus('Haushaltsentladung: vorherige Ausgabe wird uebertragen');
    const nextW = -correction.watts;
    if (!correction.watts || nextW === head.commandW || nextW < head.commandW && Date.now() - head.commandAt < state.cycleMs)
        return publishBatteryHeadsStatus('Haushaltsentladung: laufenden GS gehalten');
    const stepW = Math.abs(nextW - head.commandW);
    if (sendBatteryHeadCommand(head, nextW, 'Haushaltsentladung: neuen GS in gleicher Richtung ausgegeben',
        {householdReplacement: true}))
        write(`${CFG.root}.Devices.Battery.EffectiveStep_W`, stepW);
}

function observeHouseholdDischargePair(state, head, snapshot, grid) {
    const pending = head.pending;
    const after = pending?.completedAt ?? head.commandAt;
    const meterAt = householdDischargeMeterAt(state, head, snapshot, grid, after);
    const feedback = head.householdFeedback ||= {deviceAt: 0, meterAt: 0, good: false, accepted: false};
    const good = meterAt !== null && householdDischargeFollowsGs(head.commandW, snapshot);
    if (meterAt !== null && snapshot.deviceTs > feedback.deviceAt && meterAt > feedback.meterAt)
        Object.assign(feedback, {deviceAt: snapshot.deviceTs, meterAt});
    // A repeated acquisition must not count twice towards the watchdog.
    if (good && feedback.deviceAt === snapshot.deviceTs && feedback.meterAt === meterAt && !head.settled) {
        // GS proves command order. Use the measured AC output even if it
        // differs from the requested watts. This path only owns one inverter.
        if (head.unobservedCommandW === head.commandW) {
            head.unobservedCommandW = 0;
            head.unobservedSince = 0;
            head.unobservedGeneration = undefined;
            head.unobservedEchoAt = 0;
        }
        head.settled = head.unobservedCommandW === 0;
        if (head.settled) {
            head.responseLostSince = 0;
            settleBatteryHeadResponse(head, snapshot, state);
        }
    }
    feedback.good = good && feedback.deviceAt === snapshot.deviceTs && feedback.meterAt === meterAt && head.settled;
    feedback.accepted = feedback.good || feedback.accepted && head.settled
        && householdDischargeFollowsGs(head.commandW, snapshot);
    return feedback;
}

function canHoldBatteryDischargeTrim(state, head, snapshot, desired, wallboxTimer) {
    const deadbandW = wallboxTimer ? BATTERY_WALLBOX_TIMER_TRIM_W : state.deadbandW;
    const trimW = wallboxTimer ? BATTERY_WALLBOX_TIMER_TRIM_W : deadbandW + state.toleranceW;
    const changeW = Math.abs(desired.internalW - head.commandW);
    if (!head.settled || head.pending || head.unobservedCommandW !== 0 || head.commandW >= 0
        || desired.internalW >= 0 || changeW === 0 || changeW > trimW
        || -head.commandW > Math.min(state.maxDischargeW, desired.limitW) || snapshot.gsW !== -head.commandW
        || snapshot.acPowerW >= 0 || Math.abs(snapshot.acPowerW - desired.internalW) > deadbandW
        || snapshot.sourceTs < head.lastConfirmedAt || !batteryHeadDriverAcquisition(head, snapshot, head.commandAt, state)
        || batteryHeadHasForeignGsWrite(head, head.commandAt)) return false;
    const grid = realtimeGridMeasurement();
    const targetGridW = batteryNumber(getState(`${CFG.root}.Control.TargetGridPower_W`)?.val) ?? 0;
    if (nearBatteryDischargeGridSample(grid, snapshot) && Math.abs(grid.gridW - targetGridW) <= deadbandW) return true;
    if (wallboxTimer || changeW > deadbandW || !grid.valid || grid.held || grid.sourceTs?.length !== 2) return false;
    // Holding a trim within the deadband needs only a recent match. This
    // never uses a split update to confirm an actuator or issue another write.
    const now = Date.now();
    return Math.abs(grid.gridW - targetGridW) <= deadbandW && snapshot.deviceTs <= now
        && now - snapshot.deviceTs <= BATTERY_HOUSEHOLD_PAIR_SKEW_MS
        && grid.sourceTs.every(ts => Number.isFinite(ts) && ts <= now
            && now - ts <= Math.min(state.measurementAgeMs, BATTERY_HOUSEHOLD_PAIR_SKEW_MS)
            && Math.abs(ts - snapshot.deviceTs) <= BATTERY_HOUSEHOLD_PAIR_SKEW_MS);
}

function canWaitForBatteryDischargeEcho(state, budget, head) {
    const pending = head?.pending;
    const now = Date.now();
    if (!budget.valid || !state.canDischarge || !pending?.transportComplete || head.commandW >= 0
        || head.unobservedCommandW !== head.commandW || head.unobservedEchoAt
        || now - pending.completedAt >= BATTERY_START_ECHO_GRACE_MS
        || now - pending.at >= state.feedbackTimeoutMs) return false;
    const headSnapshot = state.heads[0];
    if (state.heads.length !== 1 || headSnapshot.gsW === -head.commandW
        || state.actualW > state.toleranceW) return false;
    const grid = realtimeGridMeasurement();
    if (!grid.valid || grid.held) return false;
    const wallboxTimer = budget.wallboxStopDelay && budget.targetW < 0 && pending.previousCommandW < head.commandW
        && -pending.previousCommandW <= batteryHeadDischargeCeiling(head, headSnapshot, state.topology, state.maxDischargeW)
        && pending.previousGsFeedback?.commandW === pending.previousCommandW
        && headSnapshot.gsW === -pending.previousCommandW && headSnapshot.acPowerW < 0
        && Math.abs(headSnapshot.acPowerW - pending.previousCommandW) <= Math.max(state.toleranceW, BATTERY_WALLBOX_TIMER_TRIM_W)
        && head.lastConfirmedAt > pending.previousCommandAt
        && batteryHeadDriverAcquisition(head, headSnapshot, pending.previousCommandAt, state)
        && nearBatteryDischargeGridSample(grid, headSnapshot)
        && !batteryHeadHasForeignGsWrite(head, pending.previousCommandAt);
    if (wallboxTimer && budget.targetW - pending.previousCommandW <= BATTERY_WALLBOX_TIMER_TRIM_W
        && grid.gridW >= -BATTERY_WALLBOX_TIMER_TRIM_W) {
        const allocation = sunEnergyHeads.allocate(pending.previousCommandW, batteryHeadsLimitedSnapshots(state),
            batteryHeadsAllocationOptions(state));
        if (allocation.valid && allocation.acceptedW === pending.previousCommandW) return true;
    }
    if (grid.gridW < -state.deadbandW) {
        const previousW = pending.previousCommandW;
        const exportLimitW = state.deadbandW + state.toleranceW;
        if (!budget.householdDischarge || budget.targetW >= 0 || previousW >= 0
            || headSnapshot.gsW !== -previousW || headSnapshot.sourceTs <= pending.previousWriteAt
            || grid.gridW < -exportLimitW || grid.gridW - state.actualW <= state.deadbandW
            || -previousW > batteryHeadDischargeCeiling(head, headSnapshot, state.topology, state.maxDischargeW)) return false;
        // The SMA reading can still include the previous, physically confirmed
        // output. Let an in-flight trim take effect for a small further drop.
        const confirmedTrim = previousW < head.commandW && budget.targetW - previousW <= exportLimitW
            && head.lastConfirmedAt > pending.previousWriteAt && headSnapshot.acPowerW < 0
            && Math.abs(headSnapshot.acPowerW - previousW) <= state.toleranceW
            && batteryHeadDriverAcquisition(head, headSnapshot, pending.previousWriteAt, state)
            && nearBatteryDischargeGridSample(grid, headSnapshot)
            && !batteryHeadHasForeignGsWrite(head, pending.previousCommandAt);
        if (!confirmedTrim && !grid.sourceTs?.every(ts => ts > pending.completedAt && ts >= headSnapshot.sourceTs))
            return false;
    }
    const allocation = sunEnergyHeads.allocate(head.commandW, batteryHeadsLimitedSnapshots(state),
        batteryHeadsAllocationOptions(state));
    return allocation.valid && allocation.acceptedW === head.commandW;
}

function batteryDischargeReduction(state, budget, snapshot, previousWriteAt, grid = realtimeGridMeasurement()) {
    if (state.heads.length !== 1 || !grid.valid || grid.held) return {watts: 0};
    if (budget.wallboxStopDelay) {
        if (grid.gridW < -BATTERY_WALLBOX_TIMER_TRIM_W
            || !nearBatteryDischargeGridSample(grid, snapshot) || snapshot.acPowerW >= 0
            || !grid.sourceTs?.some(ts => ts >= snapshot.sourceTs && ts > previousWriteAt)) return {watts: 0};
        // With the smaller GS already echoed, wait for GP on small trims
        // instead of sending another correction or interrupting the ramp.
        if (Math.abs(grid.gridW) <= BATTERY_WALLBOX_TIMER_TRIM_W
            && snapshot.gsW > -budget.targetW && snapshot.gsW + budget.targetW <= BATTERY_WALLBOX_TIMER_TRIM_W
            && -snapshot.acPowerW > snapshot.gsW + state.toleranceW) return {watts: 0, awaitingGrid: true};
        return {watts: Math.max(0, Math.min(-budget.targetW, Math.floor(grid.gridW - snapshot.acPowerW)))};
    }
    if (!budget.householdDischarge) return {watts: grid.gridW >= -state.deadbandW ? -budget.targetW : 0};
    if (grid.sourceTs?.length !== 2) return {watts: 0};
    // Remove the measured battery discharge from the net reading. Even during
    // export, some household deficit may remain after reducing the battery.
    const deficitW = Math.floor(grid.gridW - snapshot.acPowerW);
    const watts = Math.min(-budget.targetW, deficitW);
    if (watts <= state.deadbandW) return {watts: 0};
    if (grid.sourceTs.some(ts => ts <= previousWriteAt)) {
        // GS can echo before the next SMA telegram. This pair cannot authorize
        // a new output, but a recent pair without material export can wait.
        const awaitingGrid = snapshot.acPowerW < 0 && grid.gridW >= -state.deadbandW
            && nearBatteryDischargeGridSample(grid, snapshot)
            && grid.sourceTs.every(ts => ts >= snapshot.sourceTs - BATTERY_DISCHARGE_GRID_SKEW_MS);
        return {watts: 0, awaitingGrid};
    }
    // An earlier net reading may still describe a different AC output.
    return grid.sourceTs.some(ts => ts < snapshot.sourceTs) ? {watts: 0, awaitingGrid: true} : {watts};
}

function batteryDischargeCeilingPower(head, state, snapshot, ceilingW, after) {
    const feedback = snapshot.deviceDiagnostics;
    const watts = -snapshot.acPowerW;
    return ceilingW > 0 && snapshot.gsW === ceilingW && watts <= ceilingW
        && watts >= ceilingW * BATTERY_DISCHARGE_CEILING_MIN_RATIO
        && batteryHeadDischargeCeiling(head, snapshot, state.topology, state.maxDischargeW) === ceilingW
        && batteryHeadDriverAcquisition(head, snapshot, after, state)
        && feedback?.upsMode !== 1
        && !Object.values(feedback?.faultMasks || {}).some(mask => mask !== 0) ? Math.floor(watts) : 0;
}

function batteryDischargeCeilingBudget(state, budget, snapshot, ceilingW, after) {
    if (!budget.householdDischarge || -budget.targetW < ceilingW) return 0;
    const grid = realtimeGridMeasurement();
    const targetGridW = batteryNumber(getState(`${CFG.root}.Control.TargetGridPower_W`)?.val) ?? 0;
    if (!(grid.gridW > Math.max(0, targetGridW) + state.deadbandW)) return 0;
    return batteryDischargeReduction(state, budget, snapshot, after, grid).watts;
}

function observeBatteryDischargeCeiling(head, state, budget, snapshot) {
    const pending = head.pending;
    const ceilingW = -head.commandW;
    const after = pending?.completedAt ?? head.commandAt;
    const watts = budget.householdDischarge && !head.dischargeLimit
        && !batteryHeadHasForeignGsWrite(head, head.commandAt)
        && (pending ? pending.transportComplete === true : head.lastConfirmedAt > head.commandAt)
        ? batteryDischargeCeilingPower(head, state, snapshot, ceilingW, after) : 0;
    if (!watts) {
        head.ceilingFeedback = null;
        return 0;
    }
    const maxAgeMs = Math.min(state.measurementAgeMs, state.feedbackTimeoutMs);
    let proof = head.ceilingFeedback;
    const ts = snapshot.deviceTs;
    if (!proof || ts < proof.lastAt || ts - proof.firstAt > maxAgeMs)
        proof = head.ceilingFeedback = {firstAt: ts, lastAt: 0, samples: 0, shortfalls: 0};
    const shortfall = watts < ceilingW * BATTERY_DISCHARGE_CEILING_MATCH_RATIO
        && ceilingW - watts > state.toleranceW;
    if (ts > proof.lastAt) {
        proof.lastAt = ts;
        proof.samples++;
        proof.shortfalls = shortfall ? proof.shortfalls + 1 : 0;
    }
    // Confirm a real partial response before asking for the observed watts.
    // Repeated publications of a single acquisition do not count as samples.
    if (shortfall && proof.samples >= 3 && proof.shortfalls >= 2
        && ts - proof.firstAt >= BATTERY_DISCHARGE_CEILING_SAMPLE_SPAN_MS && Date.now() - ts <= maxAgeMs
        && watts <= batteryDischargeCeilingBudget(state, budget, snapshot, ceilingW, after)) return watts;
    return 0;
}

function batteryHasUnconfirmedWriteOnRestart() {
    if (!batteryHeadsMode() || batteryHeadsOwnershipFault || batteryHeadsFault
        || getState(`${CFG.root}.System.RealOutputsEnabled`)?.val !== true
        || getState(`${CFG.root}.Devices.Battery.ControlEnabled`)?.val !== true) return false;
    observeBatteryHeads();
    const owned = batteryHeadOwners.filter(head => head.owned);
    if (!owned.length || !owned.some(head => head.commandW !== 0 && head.pending?.commandW === head.commandW
        && head.unobservedCommandW !== 0 && !head.unobservedEchoAt)) return false;
    const state = batteryHeadsRegulationState();
    if (!state.eligible) return false;
    const budget = batteryHeadsBudget(state);
    if (owned.length === 1 && owned[0].commandW < 0)
        return canWaitForBatteryDischargeEcho(state, budget, owned[0]);
    if (!state.canCharge || owned.some(head => head.commandW <= 0)) return false;
    const reservedW = owned.reduce((sum, head) => sum + head.reservedChargeW, 0);
    const allocation = sunEnergyHeads.allocate(reservedW, batteryHeadsLimitedSnapshots(state),
        batteryHeadsAllocationOptions(state));
    return budget.valid && reservedW <= budget.hardChargeLimitW && allocation.valid
        && allocation.acceptedW === reservedW;
}

function stopBatteryHeadsOutput(reason = 'Mehrkopfregelung wird beendet', requireExactZero = false) {
    initializeBatteryHeadsOwnership();
    observeBatteryHeads();
    const base = `${CFG.root}.Devices.Battery`, timing = batteryTimingSettings();
    write(`${base}.RegulationAvailable`, false); write(`${base}.CanCharge`, false); write(`${base}.CanDischarge`, false);
    if (batteryHeadsOwnershipFault) return publishBatteryHeadsStatus(batteryHeadsOwnershipFault);
    for (const head of batteryHeadOwners.filter(owner => owner.owned)) {
        if (head.pending?.commandW === 0 && !head.pending.retryZero
            && (Date.now() - head.pending.at < timing.feedbackTimeoutMs
                || head.zeroReturn && Date.now() - head.zeroReturn.lastAt <= timing.measurementAgeMs)) continue;
        // Zero can retire an older command only if its GS was already observed.
        const orderedReduction = batteryHeadCommandEchoed(head);
        const exactZero = requireExactZero || head.pending?.exactZero || Boolean(batteryHeadsGsConflict);
        sendBatteryHeadCommand(head, 0, reason, {orderedReduction, exactZero});
    }
    publishBatteryHeadsStatus(batteryHeadOwners.some(head => head.owned)
        ? `Nullbefehl/Rueckgabe je Kopf offen: ${reason}; unbeobachtete Altbefehle bleiben reserviert` : `Gesperrt: ${reason}`);
}

function batteryHeadsBudget(state, queuedCommandW = null) {
    const r = CFG.root;
    const fail = (reason, code) => ({valid: false, reason, targetW: 0, code});
    const testTarget = typeof phaseTestBatteryTarget === 'function' ? phaseTestBatteryTarget() : null;
    const forecastRecovery = testTarget === null && getState(`${r}.Control.BatteryForecastReserveCharge_W`)?.val > 0;
    if (getState(`${r}.System.DataValid`)?.val !== true || getState(`${r}.Control.Valid`)?.val !== true)
        return fail('EMS-Eingangsdaten oder Echtzeitregler ungueltig');
    if (CFG.dp.haCritical && batteryBoolean(CFG.dp.haCritical) !== false)
        return fail('Hausanschlussschutz aktiv oder ungueltig');
    const at = batteryNumber(getState(`${r}.Control.LastUpdate`)?.val);
    if (at === null || at <= 0 || at > Date.now() + 1000 || Date.now() - at > state.measurementAgeMs)
        return fail('EMS-Echtzeitregler ist veraltet');
    const raw = testTarget ?? batteryNumber(getState(`${r}.Control.Targets.Battery_W`)?.val);
    if (raw === null) return fail('ungueltiger Speicher-Sollwert');
    const vehiclePriority = testTarget === null && !forecastRecovery
        && typeof batteryVehicleOutputPriority === 'function'
        && batteryVehicleOutputPriority(queuedCommandW > 0 ? queuedCommandW : raw);
    const vehicleCapW = vehiclePriority ? batteryVehicleOutputCapW(state, vehiclePriority) : Infinity;
    if (vehiclePriority && (raw <= 0 || vehicleCapW <= 0)) return fail(vehiclePriority, 'BATTERY_LIVE_REPLAN');
    if (raw < 0 && typeof batteryWallboxSupportExpired === 'function' && batteryWallboxSupportExpired(state))
        return fail(batteryWallboxReserveReason(), 'BATTERY_LIVE_REPLAN');
    const reserve = getState(`${r}.Control.BatteryReserveGridCharge_W`);
    const forecastCapW = forecastRecovery ? batteryForecastReserveOutputCapW(state) : 0;
    if (forecastRecovery && (raw <= 0 || forecastCapW <= 0))
        return fail('Prognose-Speichernachladung nicht mehr freigegeben', 'BATTERY_LIVE_REPLAN');
    const recovery = forecastRecovery || testTarget === null && reserve?.val > 0;
    if (recovery && !forecastRecovery) {
        const grid = realtimeGridMeasurement();
        if (reserve.ack !== true || reserve.q || raw <= 0 || !grid.valid || grid.held
            || batteryReserveRecoveryRequired(state) !== true)
            return fail('Speicher-Nachladefreigabe entfallen');
    }
    const now = Date.now();
    const pvStage = testTarget === null && typeof batteryPvChargeStage === 'function' ? batteryPvChargeStage(now, state) : null;
    const priceSafe = testTarget !== null ? raw : forecastRecovery ? Math.min(raw, forecastCapW)
        : typeof batteryPriceSafeTarget === 'function' ? batteryPriceSafeTarget(raw, now) : raw;
    const chargeLimitW = state.canCharge ? state.maxChargeW : 0;
    let targetW = Math.round(Math.max(state.canDischarge ? -state.maxDischargeW : 0,
        Math.min(chargeLimitW, recovery && !forecastRecovery
            ? Math.min(priceSafe, reserve.val, BATTERY_RESERVE_RECOVERY_W) : priceSafe)));
    const houseCap = batteryHouseConnectionCapW(state.actualW);
    if (houseCap === null) return fail('Hausanschlussmessung oder gemeinsame Phasenreserve ungueltig');
    let hardChargeLimitW = Math.min(chargeLimitW, houseCap, vehicleCapW);
    if (typeof currentConsumptionLimit !== 'function') return fail('gemeinsame Netzbetreibergrenze nicht verfuegbar');
    const limit = currentConsumptionLimit();
    if (!limit.valid) return fail(limit.reason || 'Netzbetreibergrenze ungueltig');
    if (targetW < 0 && typeof batteryWallboxTransitionLimitW === 'function')
        targetW = Math.max(targetW, -batteryWallboxTransitionLimitW(state, limit, now));
    if (targetW !== 0 && typeof storageWallboxCycle === 'object' && storageWallboxCycle?.granted) {
        const {wb, at} = storageWallboxCycle;
        const cycle = storageWallboxCycleBacking(wb, at, state, limit);
        if (targetW < 0) targetW = cycle ? Math.max(targetW, -cycle.dischargeW) : 0;
        else if (wb === 1) targetW = Math.min(targetW, cycle?.chargeW ?? 0);
    }
    if (pvStage?.refill && !recovery && targetW > 0
        && !(Number(getState(`${r}.Control.BatteryPriceGridCharge_W`)?.val) > 0)) {
        targetW = Math.min(targetW, batteryMeasuredSurplusW(state, realtimeGridMeasurement(),
            readNumber(`${r}.Control.TargetGridPower_W`, 0)));
    }
    if (limit.groupNet) {
        const group = typeof gridGroupDeviceLimit === 'function'
            ? gridGroupDeviceLimit('Battery', limit) : {valid: false, reason: 'Gruppenbilanzpruefung fehlt'};
        if (!group.valid) return fail(group.reason);
        if (group.maximumW !== null) hardChargeLimitW = Math.min(hardChargeLimitW, Math.floor(group.maximumW));
    } else if (limit.budgetW !== null) {
        const budgetW = batteryNumber(limit.budgetW);
        const loads = typeof coordinatedConsumptionLoads === 'function' ? coordinatedConsumptionLoads() : null;
        const peers = loads ? [loads.dhwW, loads.heatingW, loads.wallboxW] : [];
        if (budgetW === null || budgetW < 0 || !loads || loads.valid === false
            || peers.some(value => batteryNumber(value) === null || Number(value) < 0))
            return fail('gemeinsames Verbraucherbudget oder Restlasten ungueltig');
        hardChargeLimitW = Math.min(hardChargeLimitW,
            Math.floor(Math.max(0, budgetW - peers.reduce((sum, value) => sum + Number(value), 0))));
    }
    targetW = Math.min(targetW, hardChargeLimitW);
    const wallboxStopDelay = targetW < 0 && typeof batteryWallboxStopDelayActive === 'function' && batteryWallboxStopDelayActive(now);
    const wallboxBuffer = Number(getState(`${r}.Control.BatteryWallboxBuffer_W`)?.val) > 0;
    const pvChargeTarget = testTarget === null && !recovery && priceSafe === raw && !(Number(getState(`${r}.Control.BatteryPriceGridCharge_W`)?.val) > 0);
    const followLiveSetpoints = state.heads.length === 1 && pvChargeTarget && !pvStage?.refill && !wallboxBuffer
        && !wallboxStopDelay && getState(`${r}.Control.CoordinationActive`)?.val === true
        && !(typeof storageWallboxCycle === 'object' && (storageWallboxCycle?.granted || storageWallboxCycle?.stopping));
    return {valid: true, targetW: batteryTargetInDeadband(targetW, state.deadbandW) ? 0 : targetW,
        rawTargetW: raw, hardChargeLimitW, recovery, forecastRecovery, vehiclePriority, wallboxStopDelay,
        householdDischarge: targetW < 0 && !wallboxBuffer, pvChargeTarget, followLiveSetpoints,
        ...(limit.groupNet ? {groupNet: true} : {})};
}

function batteryHeadClockLeads(snapshot, setpointId = snapshot?.setpointId) {
    if (!snapshot) return false;
    return snapshot.deviceTs > snapshot.sourceTs + 1000 || Boolean(batteryLiveClock
        && setpointId === batteryLiveClock.setpointId && (snapshot.deviceTs == null || snapshot.deviceTs <= batteryLiveClock.deviceTs));
}

function batteryLiveClockSmallPower(head, snapshot, targetW) {
    return Math.max(Math.abs(targetW), Math.abs(head.commandW || 0), Math.abs(head.unobservedCommandW || 0),
            head.reservedChargeW || 0, Math.abs(head.pending?.previousCommandW || 0),
            Math.abs(snapshot.gsW), Math.abs(snapshot.acPowerW)) <= BATTERY_LIVE_CLOCK_SMALL_POWER_W
        && !head.liveFeedback?.commands.some(command => command.generation > head.liveFeedback.confirmedGeneration
            && Math.abs(command.watts) > BATTERY_LIVE_CLOCK_SMALL_POWER_W);
}

function batteryLiveClockSample(head, snapshot, state) {
    if (!snapshot?.valid || snapshot.sourceFrom !== batteryHeadDriver(head) || snapshot.deviceTs == null) return null;
    const {setpointId} = head;
    const {deviceTs, sourceTs, gsW, acPowerW} = snapshot;
    const previous = batteryLiveClock?.setpointId === setpointId ? batteryLiveClock : null;
    if (!previous || deviceTs !== previous.deviceTs) {
        if (previous && (sourceTs <= previous.sourceTs || deviceTs < previous.deviceTs
            && Date.now() - previous.sourceTs <= state.measurementAgeMs)) return null;
        const elapsed = previous ? sourceTs - previous.sourceTs : 0;
        const advancing = previous && deviceTs > previous.deviceTs && elapsed <= state.measurementAgeMs
            && Math.abs(deviceTs - previous.deviceTs - elapsed) <= state.measurementAgeMs;
        batteryLiveClock = {setpointId, deviceTs, sourceTs, gsW, acPowerW,
            maxLeadMs: advancing ? Math.max(deviceTs - sourceTs, previous.deviceTs - previous.sourceTs) : Infinity,
            previousSourceTs: advancing ? previous.sourceTs : 0};
    }
    // Republishing the same device measurement cannot extend its lifetime.
    const sample = batteryLiveClock;
    return sample.previousSourceTs && sourceTs >= sample.sourceTs && Date.now() - sample.previousSourceTs <= state.measurementAgeMs
        && gsW === sample.gsW && acPowerW === sample.acPowerW ? sample : null;
}

function batteryLiveHeadSafetyReason(head, snapshot, state, since, targetW) {
    if (batteryHeadHasForeignGsWrite(head, since)) return 'Fremder GS-Auftrag erkannt';
    const diagnostics = snapshot?.deviceDiagnostics;
    if (!snapshot?.valid || diagnostics?.upsMode === 1 || Object.values(diagnostics?.faultMasks || {}).some(mask => mask !== 0)
        || snapshot?.deviceTs != null && Date.now() - snapshot.deviceTs > state.measurementAgeMs)
        return 'Kopfstoerung oder ungueltige Geraetemessung';
    if (head.pending?.receiptClock || batteryHeadClockLeads(snapshot, head.setpointId)) {
        const sample = batteryLiveClockSample(head, snapshot, state);
        const higherPower = Number.isFinite(targetW) && !batteryLiveClockSmallPower(head, snapshot, targetW);
        if (higherPower && (snapshot.deviceTs - snapshot.sourceTs > BATTERY_LIVE_CLOCK_MAX_LEAD_MS
            || sample?.maxLeadMs > BATTERY_LIVE_CLOCK_MAX_LEAD_MS))
            return 'Geraetezeit mehr als 10 s voraus: Leistung ueber 100 W gesperrt';
        if (!Number.isFinite(targetW) || !sample) return 'Geraetezeit: Zwei frische fortlaufende Originalmessungen erforderlich';
        if (higherPower) {
            const grid = realtimeGridMeasurement();
            if (!grid.valid || grid.held) return 'Geraetezeit: Frische Netzmessung fuer Leistung ueber 100 W erforderlich';
        }
    }
    return '';
}

function updatePendingLiveBatteryHead(head, state, budget, snapshot, misses) {
    const currentW = head.commandW;
    const targetW = budget.targetW;
    const grid = realtimeGridMeasurement();
    const status = `Laufender GS ${-currentW} W. ${misses}/${BATTERY_LIVE_FEEDBACK_MISSES} fehlende GS-Rueckmeldungen`
        + (head.pending?.receiptClock || batteryHeadClockLeads(snapshot) ? ' (lokale Empfangszeit)' : '');
    if (!grid.valid) return stopBatteryHeadsOutput('Netzmessung fuer Einzelkopf-Regelung ungueltig');
    if (!targetW) return stopBatteryHeadsOutput('Speicher-Sollwert null, SoC-Grenze oder gemeinsames Budget');
    const reverse = targetW * currentW < 0;
    const reduction = !reverse && Math.abs(targetW) < Math.abs(currentW);
    if (!reduction && (!batteryGridAfterCommand(grid, head.pending?.completedAt ?? head.commandAt)
        || Date.now() - head.commandAt < state.cycleMs)) return publishBatteryHeadsStatus(status);
    const previousW = reverse ? (currentW > 0 ? head.reservedChargeW
        : Math.min(currentW, head.unobservedCommandW, head.pending?.previousCommandW ?? 0)) : 0;
    const requestedW = reverse ? batteryHeadDirectReversalW(state, budget, head, snapshot, previousW, head.commandAt)
        : Math.sign(targetW) * Math.min(Math.abs(targetW), Math.abs(currentW) + state.stepW,
            targetW < 0 ? head.dischargeLimit?.watts ?? Infinity : Infinity);
    if (reverse && !requestedW) {
        // A GS echo alone does not establish the old AC direction. If a
        // second reversal remains inadmissible, use the normal measured
        // zero-return path after the existing feedback deadline instead of
        // retaining an obsolete command and charge reservation indefinitely.
        if (head.pending?.transportComplete === true && snapshot.gsW === -currentW
            && snapshot.sourceTs > head.pending.completedAt && state.actualW * currentW < 0
            && Date.now() - head.pending.completedAt >= state.feedbackTimeoutMs)
            return stopBatteryHeadsOutput('Richtungswechsel nach Rueckmeldefrist offen: Null vor neuem Sollwert', true);
        return publishBatteryHeadsStatus(status);
    }
    const allocation = sunEnergyHeads.allocate(requestedW, batteryHeadsLimitedSnapshots(state), batteryHeadsAllocationOptions(state));
    if (!allocation.valid) return stopBatteryHeadsOutput(allocation.reason);
    const nextW = allocation.acceptedW;
    if (batteryTargetInDeadband(nextW, state.deadbandW)) return stopBatteryHeadsOutput('Einzelkopf-Leistung unter Mindestwert');
    write(`${CFG.root}.Devices.Battery.HeadAllocation_JSON`, JSON.stringify(allocation));
    if (nextW === currentW) return publishBatteryHeadsStatus(status);
    write(`${CFG.root}.Devices.Battery.EffectiveStep_W`, Math.abs(currentW - nextW));
    const reason = reverse ? 'Direkter Richtungswechsel am Speicher'
        : `Neuen GS trotz offener Rueckmeldung gesendet (${misses}/${BATTERY_LIVE_FEEDBACK_MISSES})`;
    return sendBatteryHeadCommand(head, nextW, reason, {liveReplacement: true, reversalFromW: previousW});
}

function batteryHeadsQueuedCheck(id, value) {
    initializeBatteryHeadsOwnership();
    const fail = reason => ({allowed: false, reason});
    if (!batteryHeadsMode()) return fail('Mehrkopfmodus nicht mehr aktiv');
    const commandW = batteryNumber(value) === null ? null : -Number(value);
    const owner = batteryHeadOwners.find(head => head.owned && head.setpointId === id);
    if (commandW === null || commandW === 0 || !owner || owner.commandW !== commandW
        || owner.pending?.commandW !== commandW) return fail('Kopfauftrag nicht mehr aktuell');
    let persisted;
    const persistedState = getState(`${CFG.root}.Devices.Battery.HeadOwnership_JSON`);
    if (!persistedState || persistedState.ack !== true || persistedState.q !== undefined && batteryNumber(persistedState.q) !== 0)
        return fail('Dauerhafter Kopfauftrag nicht bestaetigt');
    try { persisted = JSON.parse(persistedState.val); } catch { /* denied below */ }
    const claim = persisted?.version === 1 && persisted.heads?.find(head => head.setpointId === id && head.owned === true);
    const hb = `${CFG.root}.Devices.Battery.Heads.${owner.index}`;
    if (!claim || claim.commandW !== commandW || claim.commandAt !== owner.commandAt
        || getState(`${hb}.OutputOwned`)?.val !== true || getState(`${hb}.OutputSetpointId`)?.val !== id
        || getState(`${hb}.OutputCommandInternal_W`)?.val !== commandW)
        return fail('Dauerhafter Kopfauftrag stimmt nicht ueberein');
    const state = batteryHeadsRegulationState();
    if (!state.eligible) return fail(state.reason);
    const budget = batteryHeadsBudget(state, commandW);
    if (!budget.valid) return {...fail(budget.reason), code: budget.code};
    if (commandW > 0 && !state.canCharge || commandW < 0 && !state.canDischarge)
        return {...fail('Lade-/Entladerichtung nicht freigegeben'),
            ...((commandW < 0 && batteryForecastReserve() || commandW > 0 && state.operatingWindow)
                ? {code: 'BATTERY_LIVE_REPLAN'} : {})};
    const all = batteryHeadOwners.filter(head => head.owned);
    const sum = all.reduce((total, head) => total + Math.abs(head.commandW), 0);
    if (budget.vehiclePriority && (commandW < 0 || sum > budget.targetW))
        return {...fail(budget.vehiclePriority), code: 'BATTERY_LIVE_REPLAN'};
    const pending = owner.pending;
    const reduction = pending.previousCommandW !== 0 && Math.sign(pending.previousCommandW) === Math.sign(commandW)
        && Math.abs(commandW) < Math.abs(pending.previousCommandW);
    const withinBudget = Math.sign(commandW) === Math.sign(budget.targetW) && sum <= Math.abs(budget.targetW);
    const householdReduction = commandW < 0 && reduction && pending.orderedReduction && budget.targetW < 0
        && budget.householdDischarge && state.heads.length === 1;
    const fromMeasuredDischarge = commandW < 0 && Number.isFinite(pending.householdFeedbackAfter);
    const smallerPvBudget = pending.chargeReduction && state.heads.length === 1 && budget.targetW > 0
        && owner.reservedChargeW <= budget.hardChargeLimitW;
    const singleHeadConflict = !reduction && sum > Math.abs(commandW) && batterySingleHeadDemandW(state, budget.targetW) > 0;
    if (singleHeadConflict || (!withinBudget && !householdReduction && !fromMeasuredDischarge
        && !pending.householdReplacement && !pending.reversalFromW && !smallerPvBudget && !pending.liveReplacement)) {
        const reason = singleHeadConflict ? 'Kleine Speicherleistung wird einem Kopf neu zugeteilt'
            : 'Aktuelles Gesamtbudget oder Richtung geaendert';
        if (commandW > 0 && sum > budget.hardChargeLimitW) return fail(reason);
        const previousW = pending.previousCommandW;
        if (previousW === 0 || Math.sign(previousW) === Math.sign(budget.targetW)
            && sum - Math.abs(commandW) + Math.abs(previousW) <= Math.abs(budget.targetW))
            return {allowed: false, code: commandW < 0 ? 'BATTERY_DISCHARGE_REPLAN' : 'BATTERY_CHARGE_REPLAN', reason};
        return fail(reason);
    }
    const peerPeak = state.heads.filter(head => head.setpointId !== id).reduce((total, head) => {
        const peer = all.find(owned => owned.setpointId === head.setpointId);
        const direction = Math.sign(commandW);
        const directional = value => Math.max(0, direction * value);
        return total + Math.max(directional(head.acPowerW), directional(peer?.commandW || 0),
            directional(peer?.unobservedCommandW || 0), commandW > 0 ? peer?.reservedChargeW || 0 : 0);
    }, 0);
    // Reductions improve a pending violation immediately; a peer increase may
    // not reuse budget that another head has not yet physically relinquished.
    if (!reduction && !fromMeasuredDischarge && !pending.householdReplacement && !pending.reversalFromW && !pending.liveReplacement
        && Math.abs(commandW) + peerPeak > Math.abs(budget.targetW))
        return fail('Physische oder unbeobachtete Kopfreserve beansprucht Gesamtbudget');
    if (budget.groupNet && commandW > 0) {
        const groupChargeW = all.reduce((total, head) => total + Math.max(0, head.commandW), 0);
        const group = typeof gridGroupCommandCheck === 'function'
            ? gridGroupCommandCheck('Battery', groupChargeW) : {allowed: false, reason: 'Gruppenbilanzpruefung fehlt'};
        if (!group.allowed) return fail(group.reason);
    }
    const snapshot = batteryHeadsLimitedSnapshots(state).find(head => head.setpointId === id);
    if (pending.receiptClock || budget.followLiveSetpoints && (pending.liveReplacement || batteryHeadClockLeads(snapshot))) {
        const reason = batteryLiveHeadSafetyReason(owner, snapshot, state, pending.previousCommandAt, budget.targetW);
        if (reason) return fail(reason);
        if (batteryHeadClockLeads(snapshot)) pending.receiptClock = true;
    }
    if (budget.recovery && snapshot?.minPackSoc >= batteryReserveRecoverySoC(state, snapshot, 2, budget.forecastRecovery))
        return {...fail('Kopf hat Nachladeziel erreicht'), code: 'BATTERY_LIVE_REPLAN'};
    if (pending.chargeReduction && (!reduction || commandW <= 0 || !budget.pvChargeTarget
        || batteryHeadHasForeignGsWrite(owner, pending.previousCommandAt)))
        return fail('Ladereduktion am eigenen GS-Ausgang nicht mehr freigegeben');
    if ((pending.limitedCharge || pending.orderedReduction)
        && (!snapshot?.valid || snapshot.gsW !== -pending.previousCommandW
            || snapshot.sourceTs <= pending.previousWriteAt
            || snapshot.acPowerW * commandW < 0 || pending.limitedCharge && snapshot.acPowerW <= state.deadbandW
            || commandW > 0 && !budget.pvChargeTarget))
        return fail('Rueckmeldung oder Freigabe des vorherigen Kopfauftrags hat sich vor der Korrektur geaendert');
    const options = batteryHeadsAllocationOptions(state);
    const capacity = sunEnergyHeads.allocate(commandW, [snapshot], options);
    if (!capacity.valid || capacity.acceptedW !== commandW) return fail('Kopfgrenze oder SoC-Reserve geaendert');
    if (commandW < 0 && state.heads.length === 1 && owner.dischargeLimit && -commandW > owner.dischargeLimit.watts)
        return fail('Entladeauftrag ueberschreitet die beobachtete Kopfleistung');
    if (pending.liveReplacement) {
        if (!budget.followLiveSetpoints || all.length !== 1) return fail('Einzelkopf-Liveregelung nicht mehr freigegeben');
        if (commandW > budget.hardChargeLimitW) return fail('Hartes Ladebudget vor Ausgabe gesunken');
        const grid = realtimeGridMeasurement();
        if (!grid.valid) return fail('Netzmessung fuer Einzelkopf-Regelung ungueltig');
        const reversalW = pending.reversalFromW
            ? batteryHeadDirectReversalW(state, budget, owner, snapshot, pending.reversalFromW, pending.previousCommandAt) : commandW;
        if (!withinBudget || !reduction && !batteryGridAfterCommand(grid, pending.previousWriteAt)
            || Math.sign(reversalW) !== Math.sign(commandW) || Math.abs(reversalW) < Math.abs(commandW)) {
            const previous = sunEnergyHeads.allocate(pending.previousCommandW, [snapshot], options);
            if (!previous.valid || previous.acceptedW !== pending.previousCommandW
                || Math.max(pending.previousCommandW, snapshot.acPowerW) > budget.hardChargeLimitW)
                return fail('Vorheriger GS ueberschreitet die aktuellen Schutzgrenzen');
            return {allowed: false, code: 'BATTERY_LIVE_REPLAN', reason: 'Neuere Messwerte erfordern einen anderen GS'};
        }
        return {allowed: true, reason: 'Aktueller Einzelkopfauftrag innerhalb der Schutzgrenzen'};
    }
    if (pending.reversalFromW) {
        const currentW = batteryHeadDirectReversalW(state, budget, owner, snapshot, pending.reversalFromW, pending.previousCommandAt);
        if (currentW === null || (currentW !== 0 && Math.sign(currentW) !== Math.sign(commandW)))
            return fail('Messdaten oder Freigabe fuer direkten Richtungswechsel entfallen');
        if (!withinBudget || Math.abs(commandW) > Math.abs(currentW)) {
            if (commandW > budget.hardChargeLimitW) return fail('Hartes Ladebudget vor Richtungswechsel gesunken');
            if (currentW === 0) {
                const safetyReason = batteryLiveHeadSafetyReason(owner, snapshot, state, pending.previousCommandAt,
                    budget.followLiveSetpoints ? budget.targetW : undefined);
                if (safetyReason) return fail(safetyReason);
                const previousW = pending.reversalFromW > 0
                    ? Math.max(pending.reversalFromW, -snapshot.gsW, snapshot.acPowerW)
                    : Math.min(pending.reversalFromW, -snapshot.gsW, snapshot.acPowerW);
                const previous = sunEnergyHeads.allocate(previousW, [snapshot], options);
                if (!previous.valid || previous.acceptedW !== previousW || previousW > budget.hardChargeLimitW)
                    return fail('Vorheriger GS ueberschreitet die aktuellen Schutzgrenzen');
                return {allowed: false, code: 'BATTERY_LIVE_REPLAN', reason: 'Aktuelle Messwerte erfordern keinen direkten Richtungswechsel'};
            }
            return {allowed: false, code: commandW < 0 ? 'BATTERY_DISCHARGE_REPLAN' : 'BATTERY_CHARGE_REPLAN',
                reason: 'Aktuelle Messwerte erfordern einen kleineren Richtungswechsel'};
        }
    } else if (!withinBudget && smallerPvBudget) {
        return {allowed: false, code: 'BATTERY_CHARGE_REPLAN', reason: 'Aktuelles PV-Budget erfordert eine kleinere Ladung'};
    } else if (pending.householdReplacement) {
        if (commandW >= 0 || pending.previousCommandW >= 0 || all.length !== 1 || !canUseHouseholdDischargeFeedback(state, budget))
            return fail('Laufende Einzelkopf-Haushaltsentladung entfallen');
        const correction = householdDischargeReplacement(state, budget, owner, snapshot, pending.previousCommandW,
            pending.previousCommandAt, pending.previousWriteAt);
        if (correction.stop) return fail(correction.reason);
        if (!withinBudget || -commandW > correction.watts)
            return {allowed: false, code: 'BATTERY_DISCHARGE_REPLAN',
                reason: 'Aktuelle Messwerte erfordern eine andere Haushaltsentladung'};
    } else if (fromMeasuredDischarge) {
        if (all.length !== 1 || !canUseHouseholdDischargeFeedback(state, budget)
            || batteryHeadHasForeignGsWrite(owner, pending.previousCommandAt))
            return fail('Haushaltsentladung oder exklusive Reglerzustaendigkeit entfallen');
        const grid = realtimeGridMeasurement();
        const previousW = pending.previousCommandW;
        const limitW = batteryHeadDischargeCeiling(owner, snapshot, state.topology, state.maxDischargeW);
        const previousMatches = householdDischargeFollowsGs(previousW, snapshot)
            && Math.max(-previousW, -snapshot.acPowerW) <= limitW;
        if (!previousMatches || !grid.valid) return fail('Vorherige Entladung oder Netzmessung ungueltig');
        const meterAt = householdDischargeMeterAt(state, owner, snapshot, grid, pending.householdFeedbackAfter);
        const watts = householdDischargeCommandBudget(budget, snapshot, grid, previousW);
        if (!withinBudget || meterAt === null || -commandW > watts) {
            if (watts > state.deadbandW && grid.gridW >= -BATTERY_HOUSEHOLD_FEEDBACK_TOLERANCE_W)
                return {allowed: false, code: 'BATTERY_DISCHARGE_REPLAN',
                    reason: 'Neues Messpaar erfordert eine andere Haushaltsentladung'};
            return fail('Netzmessung stuetzt die Haushaltsentladung nicht mehr');
        }
    } else if (pending.dischargeCeilingW > 0) {
        const ceilingW = pending.dischargeCeilingW;
        const watts = batteryDischargeCeilingPower(owner, state, snapshot, ceilingW, pending.previousWriteAt);
        if (!householdReduction || !withinBudget || all.length !== 1
            || batteryHeadHasForeignGsWrite(owner, pending.previousCommandAt)
            || !watts || -commandW > watts + state.toleranceW
            || -commandW > batteryDischargeCeilingBudget(state, budget, snapshot, ceilingW, pending.previousWriteAt))
            return fail('Entladeleistung am Limit vor Ausgabe nicht mehr belegt');
    } else if (commandW < 0 && pending.orderedReduction) {
        const correction = batteryDischargeReduction(state, budget, snapshot, pending.previousWriteAt);
        if (!reduction || !withinBudget || -commandW > correction.watts) {
            if (householdReduction && (correction.watts > 0 || correction.awaitingGrid)
                && Date.now() - pending.previousCommandAt < state.feedbackTimeoutMs
                && Date.now() - pending.previousWriteAt < BATTERY_START_ECHO_GRACE_MS
                && sunEnergyHeads.allocate(pending.previousCommandW, [snapshot], options).acceptedW === pending.previousCommandW)
                return {allowed: false, code: 'BATTERY_DISCHARGE_REPLAN',
                    reason: 'Frische Messung erfordert eine neue Haushalts-Entladekorrektur'};
            return fail('Netzmessung stuetzt die Entladekorrektur nicht mehr');
        }
    } else if (commandW < pending.previousCommandW && pending.previousCommandW < 0
        && state.heads.length === 1 && budget.householdDischarge
        && pending.previousGsFeedback && owner.lastConfirmedAt > pending.previousWriteAt) {
        const grid = realtimeGridMeasurement();
        if (!batteryDischargeGridAfter(grid, owner.lastConfirmedAt)) {
            const reason = 'Netzmessung nach letzter bestaetigter Entladung steht noch aus';
            if (grid.valid && grid.gridW >= -state.deadbandW && snapshot.gsW === -pending.previousCommandW
                && snapshot.acPowerW < 0 && Math.abs(snapshot.acPowerW - pending.previousCommandW) <= state.toleranceW
                && !batteryHeadHasForeignGsWrite(owner, pending.previousCommandAt)
                && sunEnergyHeads.allocate(pending.previousCommandW, [snapshot], options).acceptedW === pending.previousCommandW)
                return {allowed: false, code: 'BATTERY_DISCHARGE_REPLAN', reason};
            return fail(reason);
        }
    }
    return {allowed: true, reason: 'Frischer Kopfauftrag innerhalb Gesamtbudget und Schutzgrenzen'};
}

function observePendingSunEnergyPvCharge(state, budget, owned, reason, nextChargeW = 0) {
    if (getState(`${CFG.root}.Config.BatteryPvFeedbackObservationEnabled`)?.val !== true
        || state.heads.length !== 1 || owned.length !== 1 || !budget.pvChargeTarget
        || budget.rawTargetW < 0 || !state.canCharge) return false;
    const head = owned[0];
    if (head.commandW <= 0 || head.settled || head.pending && !head.pending.transportComplete
        || Math.max(head.reservedChargeW, state.actualW) > budget.hardChargeLimitW) return false;
    const allocation = sunEnergyHeads.allocate(head.reservedChargeW,
        batteryHeadsLimitedSnapshots(state), batteryHeadsAllocationOptions(state));
    if (!allocation.valid || allocation.acceptedW !== head.reservedChargeW) return false;
    const grid = realtimeGridMeasurement();
    // A changing PV budget is an observation during this test. Keep only
    // the existing charge and its reservation; never send another unseen GS.
    if (!grid.valid || grid.held || state.actualW < 0) return false;
    const now = Date.now();
    const snapshot = state.heads[0];
    if (nextChargeW > head.commandW && state.actualW === 0 && head.commandW <= state.toleranceW
        && now - head.pending?.completedAt >= state.feedbackTimeoutMs && head.unobservedEchoAt > 0
        && head.unobservedCommandW === head.commandW && head.unobservedGeneration === head.pending.generation
        && grid.sourceTs?.every(ts => ts >= head.unobservedEchoAt) && batteryHeadCommandEchoed(head, snapshot)
        && !batteryHeadHasForeignGsWrite(head, head.commandAt)
        && (snapshot.deviceTs === null || batteryHeadDriverAcquisition(head, snapshot, head.pending.completedAt, state))) {
        const targetGridW = batteryNumber(getState(`${CFG.root}.Control.TargetGridPower_W`)?.val) ?? 0;
        const availableW = Math.min(nextChargeW, Math.floor(targetGridW - grid.gridW));
        if (availableW - head.commandW >= Math.max(state.deadbandW, state.toleranceW)) {
            if (typeof log === 'function')
                log(`SunEnergy head ${head.index}: ${head.commandW} W confirmed, 0 W AC with ${availableW} W available surplus; retry after zero`, 'info');
            sendBatteryHeadCommand(head, 0, 'Bestaetigter Kleinladeauftrag ohne AC-Leistung: Null vor neuem Ueberschussauftrag',
                {orderedReduction: true, exactZero: true});
            return true;
        }
    }
    if (head.observationLoggedAt === undefined || now - head.observationLoggedAt >= BATTERY_PV_OBSERVATION_LOG_INTERVAL_MS) {
        head.observationLoggedAt = now;
        const ageS = Math.round((now - head.commandAt) / 1000);
        const observationReason = {
            'PV-Ziel null bei offener Rueckmeldung': 'PV target zero while feedback is pending',
            'PV-Ziel gesunken bei offener Rueckmeldung': 'PV target decreased while feedback is pending',
            'Rueckmeldefrist fuer GS/GP abgelaufen': 'GS/GP feedback deadline exceeded'
        }[reason] || 'pending PV charge feedback';
        log(`SunEnergy observation head ${head.index}: ${observationReason}; command ${head.commandW} W for ${ageS} s; GS ${state.heads[0].gsW} W; AC charge ${state.actualW} W; PV target ${budget.targetW} W; grid ${Math.round(grid.gridW)} W (+import); reserve ${head.reservedChargeW} W`, 'warn');
    }
    publishBatteryHeadsStatus(`SunEnergy Beobachtung: ${reason}; laufender PV-Ladeauftrag bleibt aktiv`);
    return true;
}

function updateBatteryHeadsOutput() {
    initializeBatteryHeadsOwnership();
    observeBatteryHeads(true);
    confirmBatteryHeadsPhysicalStop();
    const base = `${CFG.root}.Devices.Battery`;
    const owned = batteryHeadOwners.filter(head => head.owned);
    if (!owned.length && !batteryHeadsGsConflict
        && [BATTERY_HEADS_RESTART_RETURN, BATTERY_HEADS_FEEDBACK_TIMEOUT].includes(batteryHeadsFault)) {
        batteryHeadsFault = '';
        publishBatteryHeadsStatus('Kopf-Rueckgabe bestaetigt; Regler wieder bereit');
    }
    const released = nativeConfig.globalWriteEnabled === true && getState(`${CFG.root}.System.RealOutputsEnabled`)?.val === true;
    if (!owned.length && !batteryHeadsOwnershipFault && (!released || getState(`${base}.ResetFault`)?.val === true)) {
        batteryHeadsFault = ''; batteryHeadsGsConflict = null; write(`${base}.ResetFault`, false);
    }
    if (observeBatteryHeadsGsRecovery()) {
        if (typeof log === 'function') log('SunEnergy: GS feedback conflict released after confirmed GS/GP standstill', 'info');
        batteryHeadsFault = ''; batteryHeadsGsConflict = null;
        publishBatteryHeadsStatus('Kopf-Rueckgabe nach GS-Rueckmeldekonflikt bestaetigt; Regler wieder bereit');
    }
    if (!batteryHeadsMode()) return owned.length ? stopBatteryHeadsOutput('Betriebsmodus geaendert: alte Koepfe zuerst zurueckgeben')
        : undefined;
    const state = batteryHeadsRegulationState();
    for (const head of state.heads || []) {
        const hb = `${base}.Heads.${head.index}`;
        write(`${hb}.Valid`, head.valid); write(`${hb}.Status`, head.reason);
        write(`${hb}.SoC_pct`, head.valid ? head.soc : null); write(`${hb}.Packs`, head.valid ? head.packs : null);
        write(`${hb}.ActualPower_W`, head.valid ? head.acPowerW : null);
        write(`${hb}.ReportedSetpoint_W`, head.valid ? head.gsW : null);
        write(`${hb}.SnapshotAt`, head.sourceTs || 0);
    }
    write(`${base}.RegulationAvailable`, state.available);
    write(`${base}.CanCharge`, state.canCharge); write(`${base}.CanDischarge`, state.canDischarge);
    write(`${base}.ActualPower_W`, state.actualW);
    if (!state.eligible) return stopBatteryHeadsOutput(state.reason);
    const budget = batteryHeadsBudget(state);
    const wasForecastRecovery = batteryForecastReserveOutputWasActive;
    batteryForecastReserveOutputWasActive = budget.valid && budget.forecastRecovery && budget.targetW > 0;
    if (!budget.valid) return stopBatteryHeadsOutput(budget.reason);
    if (wasForecastRecovery && !batteryForecastReserveOutputWasActive && budget.targetW === 0)
        return stopBatteryHeadsOutput('Prognose-Speichernachladung beendet');
    const head = owned[0], pendingBefore = head?.pending;
    const snapshot = state.heads[0];
    const clockLeads = budget.followLiveSetpoints && (pendingBefore?.receiptClock || batteryHeadClockLeads(snapshot));
    if (budget.followLiveSetpoints && (head?.commandW || clockLeads && budget.targetW)) {
        const safetyReason = batteryLiveHeadSafetyReason(head ?? snapshot, snapshot, state,
            pendingBefore?.previousCommandAt ?? head?.commandAt ?? Date.now(), budget.targetW);
        if (safetyReason) return stopBatteryHeadsOutput(safetyReason);
    }
    if (budget.followLiveSetpoints && head?.commandW) {
        const misses = observeBatteryLiveFeedback(head, snapshot, clockLeads ? batteryLiveClock : null);
        if (misses >= BATTERY_LIVE_FEEDBACK_MISSES) {
            batteryHeadsFault = BATTERY_HEADS_FEEDBACK_TIMEOUT;
            return stopBatteryHeadsOutput(`${BATTERY_LIVE_FEEDBACK_MISSES} fehlende GS-Rueckmeldungen in Folge`);
        }
        if (clockLeads || pendingBefore || !head.settled || head.unobservedCommandW)
            return updatePendingLiveBatteryHead(head, state, budget, snapshot, misses);
    }
    if (pendingBefore?.reversalFromW && batteryHeadHasForeignGsWrite(head, pendingBefore.previousCommandAt))
        return stopBatteryHeadsOutput('Direkter Richtungswechsel: fremder GS-Auftrag erkannt');
    // A fresh echo with no AC power in the old direction ends the reversal
    // wait. Actual power still has to settle through the regular feedback path.
    if (pendingBefore?.reversalFromW && !batteryHeadCommandEchoed(head, snapshot)) {
        const allowance = sunEnergyHeads.allocate(head.commandW, batteryHeadsLimitedSnapshots(state), batteryHeadsAllocationOptions(state));
        if (allowance.valid && allowance.acceptedW === head.commandW && head.commandW <= budget.hardChargeLimitW
            && (head.commandW < 0 || budget.pvChargeTarget)
            && canWaitForBatteryReversal(state, head.commandW, pendingBefore.at))
            return publishBatteryHeadsStatus('Direkter Richtungswechsel gesendet; AC-Rueckmeldung folgt');
        return stopBatteryHeadsOutput('Direkter Richtungswechsel: Rueckmeldung oder Netzbudget entfallen');
    }
    const singleHouseholdDischarge = budget.householdDischarge && state.heads.length === 1 && owned.length === 1;
    const ongoingHouseholdDischarge = singleHouseholdDischarge && head.commandW < 0 && canUseHouseholdDischargeFeedback(state, budget);
    const headLimitW = singleHouseholdDischarge
        ? batteryHeadDischargeCeiling(head, snapshot, state.topology, state.maxDischargeW) : 0;
    // The dedicated ceiling observer still handles clipping at the device limit.
    const tolerantDischarge = ongoingHouseholdDischarge && -head.commandW < headLimitW && -snapshot.acPowerW <= headLimitW
        && snapshot.gsW <= headLimitW
        && (pendingBefore?.previousCommandW < 0 || head.gsFeedback?.commandAt === head.commandAt
            || pendingBefore?.transportComplete === true && snapshot.gsW === -head.commandW);
    let feedback = null;
    const dischargeGrid = tolerantDischarge ? realtimeGridMeasurement() : null;
    if (tolerantDischarge && dischargeGrid.valid && !dischargeGrid.held && snapshot.acPowerW <= 0
        && !batteryHeadHasForeignGsWrite(head, pendingBefore?.previousCommandAt ?? head.commandAt)) {
        if (!pendingBefore || pendingBefore.transportComplete)
            feedback = observeHouseholdDischargePair(state, head, snapshot, dischargeGrid);
        if (feedback?.good)
            write(`${base}.Heads.${head.index}.ActuatorSettled`, true);
    } else if (head?.householdFeedback) {
        head.householdFeedback.accepted = false;
        if (!tolerantDischarge) head.householdFeedback = null;
        observeBatteryHeads();
    }
    const pending = head?.pending;
    const current = owned.reduce((total, head) => total + head.commandW, 0);
    const targetGridW = batteryNumber(getState(`${CFG.root}.Control.TargetGridPower_W`)?.val) ?? 0;
    const gridImportW = budget.pvChargeTarget && current > 0 && budget.rawTargetW < current
        ? batteryChargeImportReductionW(state, realtimeGridMeasurement(), targetGridW, budget.rawTargetW, current) : 0;
    const importReduction = gridImportW > 0 && budget.rawTargetW === current - gridImportW;
    const directPvReduction = importReduction || state.heads.length === 1 && budget.pvChargeTarget
        && budget.targetW > 0 && budget.targetW < current;
    const canAwaitStartEcho = state.heads.length === 1 && owned.length === 1
        && budget.pvChargeTarget && budget.rawTargetW >= 0
        && pending?.previousCommandW === 0 && pending.commandW > 0
        && pending.commandW > budget.targetW && pending.transportComplete === true
        && Date.now() - pending.completedAt < BATTERY_START_ECHO_GRACE_MS
        && Date.now() - pending.at < state.feedbackTimeoutMs
        && snapshot.gsW === 0 && Math.abs(snapshot.acPowerW) <= state.toleranceW;
    // A command from idle may have reached the head between polls. Leave it
    // time to echo before following a lower PV target, only inside hard limits.
    if (canAwaitStartEcho && !directPvReduction) {
        const safeStart = sunEnergyHeads.allocate(pending.commandW,
            batteryHeadsLimitedSnapshots(state), batteryHeadsAllocationOptions(state));
        if (safeStart.valid && safeStart.acceptedW === pending.commandW
            && head.reservedChargeW <= budget.hardChargeLimitW)
            return publishBatteryHeadsStatus('PV-Sollwert gesunken: warte kurz auf GS-Bestaetigung des Ladestarts');
    }
    if (!ongoingHouseholdDischarge && owned.length === 1 && head.commandW < budget.targetW && budget.targetW <= 0
        && canWaitForBatteryDischargeEcho(state, budget, head))
        return publishBatteryHeadsStatus('Entlade-Sollwert gesunken: warte kurz auf GS-Bestaetigung');
    if (budget.targetW === 0) {
        if (!importReduction && observePendingSunEnergyPvCharge(state, budget, owned, 'PV-Ziel null bei offener Rueckmeldung')) return;
        stopBatteryHeadsOutput('Speicher-Sollwert null, SoC-Grenze oder gemeinsames Budget');
        if (!batteryHeadOwners.some(head => head.owned)) {
            write(`${base}.RegulationAvailable`, state.available);
            write(`${base}.CanCharge`, state.canCharge); write(`${base}.CanDischarge`, state.canDischarge);
        }
        return;
    }
    write(`${base}.ActuatorDifference_W`, state.actualW - current);
    write(`${base}.ActuatorSettled`, owned.every(head => head.settled === true));
    if (owned.some(head => head.commandW !== 0 && Math.sign(head.commandW) !== Math.sign(budget.targetW))) {
        if (owned.length === 1 && state.heads.length === 1) {
            const previousW = current > 0 ? head.reservedChargeW
                : Math.min(current, head.unobservedCommandW, head.pending?.previousCommandW ?? 0);
            const nextW = batteryHeadDirectReversalW(state, budget, head, snapshot, previousW, head.commandAt);
            if (nextW) {
                const allowance = sunEnergyHeads.allocate(nextW, batteryHeadsLimitedSnapshots(state), batteryHeadsAllocationOptions(state));
                if (allowance.valid && allowance.acceptedW && !batteryTargetInDeadband(allowance.acceptedW, state.deadbandW)) {
                    write(`${base}.EffectiveStep_W`, Math.abs(current - allowance.acceptedW));
                    return sendBatteryHeadCommand(head, allowance.acceptedW, 'Direkter Richtungswechsel am Speicher',
                        {reversalFromW: previousW});
                }
            }
        }
        return stopBatteryHeadsOutput(BATTERY_HEADS_REVERSE_TO_ZERO);
    }
    if (singleHouseholdDischarge && head.commandW < 0) {
        const watts = observeBatteryDischargeCeiling(head, state, budget, snapshot);
        if (watts > state.deadbandW) {
            const ceilingW = -head.commandW;
            sendBatteryHeadCommand(head, -watts, `Entladeleistung am Limit: ${watts} W von ${ceilingW} W; Sollwert reduziert`,
                {orderedReduction: true, dischargeCeilingW: ceilingW});
            return;
        }
    } else if (head?.ceilingFeedback) head.ceilingFeedback = null;
    if (ongoingHouseholdDischarge && (head.pending || head.unobservedCommandW !== 0 || !head.settled))
        return updatePendingHouseholdDischarge(state, budget, head, snapshot);
    const supportedW = feedback ? householdDischargeMeasuredBudget(budget, snapshot, dischargeGrid) : 0;

    const reduction = Math.abs(budget.targetW) < Math.abs(current);
    const singlePvCharge = state.heads.length === 1 && budget.pvChargeTarget && budget.targetW > 0;
    const rampBaseW = singlePvCharge && current > 0 ? Math.min(current, Math.max(0, state.actualW)) : Math.abs(current);
    const ramp = reduction ? Math.abs(budget.targetW)
        : Math.min(Math.abs(budget.targetW), Math.max(Math.abs(current), rampBaseW + state.stepW));
    const chargeLimit = singlePvCharge ? owned[0]?.chargeLimit : null;
    const probeW = chargeLimit && Date.now() >= chargeLimit.probeAt ? BATTERY_PARTIAL_CHARGE_PROBE_W : 0;
    let correctedChargeW = null;
    if (singlePvCharge && head?.settled && state.actualW > 0
        && getState(`${CFG.root}.Config.BatteryPvFeedbackObservationEnabled`)?.val === true) {
        const grid = realtimeGridMeasurement();
        const lastFeedbackAt = head.lastConfirmedAt;
        // A reading from before the last confirmed response can contain the
        // error that the previous step already corrected.
        if (grid.valid && !grid.held && grid.sourceTs?.every(ts => ts >= lastFeedbackAt)) {
            const errorW = Math.round(targetGridW - grid.gridW);
            const correctionW = Math.max(-state.stepW, Math.min(state.stepW, errorW));
            const measuredBudgetW = errorW > 0 ? Math.floor(state.actualW + Math.min(state.stepW, errorW)) : Infinity;
            correctedChargeW = Math.min(budget.targetW, measuredBudgetW, Math.max(1, current + correctionW));
        } else {
            correctedChargeW = Math.min(current, budget.targetW);
        }
    }
    // The learned ceiling limits increases. It must not undo a probe that
    // has already been sent and is still within the current power budget.
    const dischargeLimit = state.heads.length === 1 && owned.length === 1 ? head.dischargeLimit : null;
    const measuredDischarge = feedback?.good && supportedW > state.deadbandW
        && Math.abs(snapshot.acPowerW - head.commandW) > state.toleranceW;
    const dischargeOptions = measuredDischarge ? {householdFeedbackAfter: head.commandAt} : undefined;
    // Accept the fresh sample as a bound on the new dispatch. A lagging GP
    // must not change the sign of the command or bypass the current budget.
    const measuredDischargeW = measuredDischarge
        ? householdDischargeCommandBudget(budget, snapshot, dischargeGrid, head.commandW) : Infinity;
    const requestedW = correctedChargeW ?? (chargeLimit ? Math.min(ramp, Math.max(current, chargeLimit.watts + probeW))
        : Math.sign(budget.targetW) * Math.min(ramp, dischargeLimit?.watts ?? Infinity, measuredDischargeW));
    const snapshots = batteryHeadsLimitedSnapshots(state);
    if (budget.recovery) {
        for (const item of snapshots)
            if (item.minPackSoc >= batteryReserveRecoverySoC(state, item, 2, budget.forecastRecovery)) item.maxChargeW = 0;
    }
    const allocation = sunEnergyHeads.allocate(requestedW, snapshots, {
        ...batteryHeadsAllocationOptions(state), singleHead: batterySingleHeadSelection(state, budget, owned)});
    write(`${base}.HeadAllocation_JSON`, JSON.stringify(allocation));
    if (!allocation.valid) return stopBatteryHeadsOutput(allocation.reason);
    const pvDropW = current - budget.targetW;
    if (!importReduction && correctedChargeW === null && state.heads.length === 1 && budget.pvChargeTarget && budget.targetW > 0
        && pvDropW > 0 && pvDropW <= state.toleranceW && owned[0]?.settled
        && state.actualW <= budget.targetW + state.toleranceW
        && current <= Math.min(budget.hardChargeLimitW, allocation.commands[0].limitW))
        return publishBatteryHeadsStatus('PV-Sollwert innerhalb der Messtoleranz; Ladeauftrag gehalten');
    if ((singleHouseholdDischarge || budget.wallboxStopDelay && state.heads.length === 1 && owned.length === 1)
        && canHoldBatteryDischargeTrim(state, head, snapshot, allocation.commands[0], budget.wallboxStopDelay))
        return publishBatteryHeadsStatus('Netzleistung im Totband; bestaetigten Entladeauftrag gehalten');
    const needsReduction = allocation.commands.some(desired => {
        const descriptor = state.topology.heads.find(head => head.index === desired.index);
        const owner = owned.find(head => head.setpointId === descriptor.setpointId);
        return owner && Math.abs(desired.internalW) < Math.abs(owner.commandW);
    });
    // A direct reduction goes to the same serialized GS output. The previous
    // charge stays reserved until feedback confirms the smaller command.
    const partial = head?.partialCharge;
    const now = Date.now();
    const timedOut = pending ? now - pending.at >= state.feedbackTimeoutMs
        : head?.responseLostSince > 0 && now - head.responseLostSince >= state.feedbackTimeoutMs;
    const pendingReduction = needsReduction && owned.some(head => head.pending || head.unobservedCommandW !== 0);
    // A fresh matching GS echo orders the correction after the old request.
    // Retain the old peak until the new GS and physical GP both confirm it.
    if (state.heads.length === 1 && budget.pvChargeTarget && (timedOut || pendingReduction)
        && partial && partial.at - partial.since >= BATTERY_PARTIAL_CHARGE_MIN_SPAN_MS
        && now - partial.at <= Math.min(state.measurementAgeMs, state.feedbackTimeoutMs)
        && current <= Math.min(budget.hardChargeLimitW, allocation.commands[0].limitW)) {
        const lowerW = Math.min(Math.floor(partial.watts), allocation.commands[0].internalW);
        if (lowerW > state.deadbandW && lowerW < current
            && sendBatteryHeadCommand(head, lowerW, 'Kopf nimmt weniger Leistung auf: Ladeauftrag reduziert', {limitedCharge: true}))
            return;
    }
    if (pendingReduction && (!directPvReduction || timedOut)) {
        const waiting = owned[0]?.pending;
        const lowerW = allocation.commands[0].internalW;
        if (current < lowerW && lowerW < 0 && !timedOut && batteryHeadCommandEchoed(head, snapshot)) {
            const correction = batteryDischargeReduction(state, budget, snapshot, waiting.completedAt);
            if (correction.awaitingGrid && now - waiting.completedAt < BATTERY_START_ECHO_GRACE_MS
                && -current <= Math.min(state.maxDischargeW, allocation.commands[0].limitW))
                return publishBatteryHeadsStatus('Entladeauftrag: warte auf Netzmessung nach AC-Rueckmeldung');
            if (correction.watts > 0) {
                sendBatteryHeadCommand(head, Math.max(lowerW, -correction.watts),
                    'Bestaetigten Entladeauftrag reduziert; AC-Rueckmeldung folgt', {orderedReduction: true});
                return;
            }
        }
        if (observePendingSunEnergyPvCharge(state, budget, owned, 'PV-Ziel gesunken bei offener Rueckmeldung')) return;
        return stopBatteryHeadsOutput('Reduktion bei unbeobachtetem Kopfauftrag: Null statt weiterem Nichtnullauftrag');
    }
    let reduced = false;
    for (const desired of allocation.commands) {
        const descriptor = state.topology.heads.find(head => head.index === desired.index);
        const owner = batteryHeadOwners.find(head => head.owned && head.setpointId === descriptor.setpointId);
        if (owner && Math.abs(desired.internalW) < Math.abs(owner.commandW)) {
            const directCharge = directPvReduction && desired.internalW > 0;
            sendBatteryHeadCommand(owner, desired.internalW, directCharge
                ? 'PV-Ladeauftrag direkt reduziert' : 'Kopfverteilung: zuerst Leistungsreduzierung',
            {...(directCharge ? {chargeReduction: true} : dischargeOptions), lowPower: allocation.singleHeadIndex === owner.index});
            reduced = true;
        }
    }
    // A redistribution cannot increase another inverter until each reduction
    // has a later GS echo AND physical GP response; otherwise budget overlaps.
    if (reduced) return;
    if (owned.some(head => head.pending || head.unobservedCommandW !== 0 || head.settled !== true)) {
        if (owned.some(head => head.pending && Date.now() - head.pending.at >= state.feedbackTimeoutMs
            || !head.pending && head.responseLostSince && Date.now() - head.responseLostSince >= state.feedbackTimeoutMs)) {
            if (observePendingSunEnergyPvCharge(state, budget, owned, 'Rueckmeldefrist fuer GS/GP abgelaufen',
                allocation.commands[0].internalW)) return;
            batteryHeadsFault = BATTERY_HEADS_FEEDBACK_TIMEOUT;
            return stopBatteryHeadsOutput(batteryHeadsFault);
        }
        return publishBatteryHeadsStatus('Warte auf GS und echte GP-Antwort jedes Kopfes; keine Erhoehung');
    }
    // The previous SMA reading can still include the import that the last
    // command just covered. Use a later meter pair before increasing again.
    if (singleHouseholdDischarge && head.commandW < 0 && allocation.acceptedW < head.commandW
        && head.gsFeedback?.commandAt === head.commandAt && !measuredDischarge) {
        const grid = realtimeGridMeasurement();
        if (!grid.valid) return stopBatteryHeadsOutput('Netzmessung fuer Entladeerhoehung ungueltig');
        if (!batteryDischargeGridAfter(grid, head.lastConfirmedAt))
            return publishBatteryHeadsStatus('Entladeerhoehung wartet auf Netzmessung nach bestaetigter AC-Antwort');
    }
    const latestAt = Math.max(0, ...owned.map(head => head.commandAt));
    if (latestAt && Date.now() - latestAt < state.cycleMs)
        return publishBatteryHeadsStatus('Mehrkopf-Regelschritt wartet auf Mindestabstand');
    for (const desired of allocation.commands) {
        if (desired.internalW === 0) continue;
        const descriptor = state.topology.heads.find(head => head.index === desired.index);
        let owner = batteryHeadOwners.find(head => head.setpointId === descriptor.setpointId);
        // Standard mode OFF has no renewable command lease. A confirmed
        // unchanged GS needs no rewrite; this avoids uncorrelatable identical
        // HTTP requests accumulating in the downstream driver.
        if (owner?.owned && owner.commandW === desired.internalW) continue;
        if (!owner) {
            owner = {...descriptor, owned: false, commandW: 0, commandAt: 0,
                reservedChargeW: 0, unobservedCommandW: 0, unobservedSince: 0, pending: null};
            batteryHeadOwners.push(owner);
        }
        const lowPower = allocation.singleHeadIndex === owner.index;
        sendBatteryHeadCommand(owner, desired.internalW, lowPower ? `Kleine Speicherleistung auf Kopf ${owner.index}`
            : 'SoC- und kapazitaetsgewichteter Speicher-Feinschritt', {...dischargeOptions, lowPower});
    }
    write(`${base}.EffectiveStep_W`, Math.abs(allocation.acceptedW - current));
    publishBatteryHeadsStatus(allocation.acceptedW === current
        ? dischargeLimit && -current === dischargeLimit.watts
            ? `Entladeleistung am Limit: ${dischargeLimit.watts} W von ${dischargeLimit.ceilingW} W; Sollwert gehalten`
            : 'Bestaetigte Kopf-Sollwerte gehalten; unveraenderte GS werden nicht erneut geschrieben'
        : 'SoC- und kapazitaetsgewichtete Kopfverteilung angefordert');
}
