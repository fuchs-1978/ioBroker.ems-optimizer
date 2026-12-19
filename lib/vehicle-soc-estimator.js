'use strict';

const TRIP_CORRECTION_WINDOW_MS = 30 * 60 * 1000;
const PENDING_CORRECTION_MAX_AGE_MS = 30 * 60 * 1000;

// Cumulative AC energy is counted exactly once from a time-aligned vehicle
// report. Missing alignment/reset/session evidence never invents charged kWh.
function numeric(value) {
    return ['number', 'string'].includes(typeof value) && String(value).trim() !== ''
        && Number.isFinite(Number(value)) ? Number(value) : null;
}
function sample(state, now, age, min, max) {
    const value = numeric(state?.val), ts = numeric(state?.ts);
    return state?.ack === true && !state.q && value !== null && value >= min && value <= max
        && ts !== null && ts > 0 && ts <= now + 1000 && now - ts <= age ? {value, ts} : null;
}
// The go-e AC counter can jitter down by a fraction of a Wh at zero load.
// Hold the persisted high-water mark within 1 Wh, rather than counting the
// rebound as new energy. A larger or cumulative drop remains a real reset.
function chargeCounterSample(counter, now, highWater) {
    const energy = sample(counter, now, 60000, 0, 1e9);
    return energy && Number.isFinite(highWater) && energy.value < highWater
        && highWater - energy.value <= 0.001 + 1e-12 ? {...energy, value: highWater} : energy;
}
// A vehicle/cloud report is retained telemetry, not a fast electrical meter.
// Its age is diagnostic; it does not turn a known battery level into zero.
// A malformed value, command echo, bad quality or future timestamp still fails.
function reportedSocSample(reported, now) {
    const raw = sample(reported, now, Infinity, 0, 100);
    return {valid: Boolean(raw), value: raw?.value ?? null, timestamp: raw?.ts ?? 0,
        stale: Boolean(raw && now - raw.ts > 7200000),
        ageS: raw ? Math.max(0, Math.floor((now - raw.ts) / 1000)) : null};
}
function socStatus(sample, reported) {
    if (sample.reason === 'morning-drop-pending') return 'Mindestladung erreicht. Niedrigerer SoC wartet auf Bestätigung.';
    if (sample.reason === 'manual-held' || sample.reason === 'retained-report' || sample.reason === 'retained-newer-soc'
        || sample.reason?.startsWith('retained-estimate:reported-soc-invalid')
        || sample.reason?.startsWith('retained-estimate:energy-invalid-or-stale'))
        return 'Letzter plausibler SoC wird gehalten; SoC in der App pruefen';
    if (sample.reason?.startsWith('manual-')) return sample.valid
        ? 'Manuell korrigierter SoC; alte Cloud-Meldungen gesperrt'
        : 'Manuelle SoC-Basis ungeprueft; neue Korrektur oder Fahrzeugmessung erforderlich';
    if (!sample.valid) return 'SoC unbekannt/ungueltig';
    if (sample.reason === 'cloud-after-unplug') return 'Cloud-SoC nach Sitzungsende; Ladebasis wartet auf gemessene Ladeenergie'
        + (reported.stale ? '; Fahrzeugbericht aelter als 2 Stunden' : '');
    if (sample.reason === 'energy-estimate-provisional-trip')
        return 'Vorlaeufige Ladefortschreibung ab SoC vor dem Abstecken';
    if (sample.reason === 'energy-estimate-pending-report')
        return 'SoC mit gemessener Ladeenergie fortgeschrieben. Zur verspaeteten Fahrzeugmeldung fehlt der passende Zaehlerstand.';
    if (sample.reason === 'energy-estimate') return 'Gemeldeter SoC mit gemessener Ladeenergie fortgeschrieben'
        + (reported.stale ? '; Fahrzeugbericht aelter als 2 Stunden' : '');
    return reported.stale ? 'Letzter gueltiger SoC bleibt wirksam; Fahrzeugbericht aelter als 2 Stunden'
        : sample.estimated ? 'Gemeldeter SoC mit gemessener Ladeenergie fortgeschrieben' : 'Gemeldeter SoC';
}
function estimateReportedSoc({now, reported, counter, car, measurementTime, measurementTimeConfigured = false,
    capacityKWh, efficiencyPct, signature, ledgerText = '', supersededManual = false, morningPacing = false}) {
    const report = reportedSocSample(reported, now);
    const raw = report.valid ? {value: report.value, ts: report.timestamp} : null;
    const connection = sample(car, now, Infinity, 1, 4);
    let ledger;
    try { if (typeof ledgerText === 'string' && ledgerText.length <= 30000) ledger = JSON.parse(ledgerText); } catch { /* no retained basis */ }
    const sane = ledger?.version === 1 && ledger.signature === signature
        && Array.isArray(ledger.samples) && ledger.samples.length <= 256
        && ledger.samples.every(p => Array.isArray(p) && p.length === 2
            && Number.isFinite(p[0]) && Number.isFinite(p[1]) && p[0] > 0 && p[0] <= now + 1000 && p[1] >= 0)
        && ledger.samples.every((p, i) => i === 0 || p[0] > ledger.samples[i-1][0] && p[1] >= ledger.samples[i-1][1])
        && Number.isFinite(ledger.blockedAfter) && ledger.blockedAfter >= 0 && ledger.blockedAfter <= now + 1000
        && Number.isFinite(ledger.lastAt) && ledger.lastAt > 0 && ledger.lastAt <= now + 1000
        && (ledger.preTripSoc === undefined
            || Number.isFinite(ledger.preTripSoc) && ledger.preTripSoc >= 0 && ledger.preTripSoc <= 100)
        && (ledger.basis === null || ledger.basis && Number.isFinite(ledger.basis.soc)
            && ledger.basis.soc >= 0 && ledger.basis.soc <= 100
            && Number.isFinite(ledger.basis.kwh) && ledger.basis.kwh >= 0
            && Number.isFinite(ledger.basis.at) && ledger.basis.at > ledger.blockedAfter
            && Number.isFinite(ledger.basis.reportTs) && ledger.basis.reportTs > 0
            && (ledger.basis.sessionSeed === undefined || typeof ledger.basis.sessionSeed === 'boolean')
            && (ledger.basis.continuous === undefined || typeof ledger.basis.continuous === 'boolean')
            && (ledger.basis.continuous !== true || Number.isFinite(ledger.basis.through)
                && ledger.basis.through >= ledger.basis.at && ledger.basis.through <= now + 1000)
            && ledger.basis.at <= now + 1000 && ledger.basis.reportTs <= now + 1000);
    if (!sane) ledger = {version: 1, signature, samples: [], basis: null, blockedAfter: 0, lastAt: now};
    const energy = chargeCounterSample(counter, now, ledger.samples.at(-1)?.[1]);
    const result = reason => {
        const held = ledger.lastEstimate;
        const missingReport = !raw && connection?.value >= 2 && reason === 'reported-soc-invalid';
        const missingCounter = connection?.value >= 2 && reason === 'energy-invalid-or-stale';
        const retainEstimate = !ledger.cloudAfterUnplug && held
            && (missingReport || (missingCounter || report.stale) && held.reportTs === raw?.ts)
            && Number.isFinite(held.value) && held.value >= (raw?.value ?? 0) && held.value <= 100
            && Number.isFinite(held.timestamp) && held.timestamp >= (raw?.ts ?? 1) && held.timestamp <= now + 1000;
        const previousReport = ledger.lastKnownReport;
        const retainReport = !raw && connection?.value >= 2 && previousReport
            && Number.isFinite(previousReport.value) && previousReport.value >= 0 && previousReport.value <= 100
            && Number.isFinite(previousReport.ts) && previousReport.ts > 0 && previousReport.ts <= now + 1000;
        const known = retainEstimate ? held : retainReport ? previousReport : null;
        return {...report, valid: report.valid || Boolean(known), value: known?.value ?? report.value,
            timestamp: known?.timestamp ?? known?.ts ?? report.timestamp,
            estimated: Boolean(retainEstimate),
            reason: retainEstimate ? `retained-estimate:${reason}` : retainReport ? 'retained-report' : reason,
            reported: raw?.value ?? null, ledger};
    };
    // Older ledgers retained a blocked boundary without recording its source.
    // Conservatively return to cloud authority across that boundary too. This
    // repairs an already re-anchored old 100% report without another unplug.
    if (ledger.cloudAfterUnplug === undefined) ledger.cloudAfterUnplug = ledger.blockedAfter > 0;
    if (connection?.value === 1) {
        if (!ledger.disconnected && raw && (numeric(reported.lc) ?? raw.ts) < (numeric(car.lc) ?? connection.ts))
            ledger.preTripSoc = raw.value;
        else if (!ledger.disconnected || raw?.value !== ledger.preTripSoc) delete ledger.preTripSoc;
        ledger.disconnected = true;
        ledger.cloudAfterUnplug = true;
        ledger.blockedAfter = now;
        delete ledger.manual;
        delete ledger.lastKnownReport;
    }
    const cloudOnly = () => {
        ledger.basis = null; ledger.samples = []; ledger.lastAt = now;
        delete ledger.lastEstimate; delete ledger.socWarning;
        return result('cloud-after-unplug');
    };
    if (connection?.value === 1) return cloudOnly();
    const wasDisconnected = ledger.disconnected === true;
    delete ledger.disconnected;
    if (measurementTimeConfigured || ledger.manual) delete ledger.preTripSoc;
    const capacity = numeric(capacityKWh), efficiency = numeric(efficiencyPct);
    if (capacity === null || capacity < 1 || capacity > 300 || efficiency === null || efficiency < 50 || efficiency > 99) {
        if (ledger.basis) ledger.basis.continuous = false;
        delete ledger.preTripSoc;
        return result('invalid-settings');
    }
    if (!connection || ![2, 3, 4].includes(connection.value)) {
        delete ledger.preTripSoc;
        delete ledger.lastKnownReport;
        ledger.basis = null; ledger.samples = []; ledger.blockedAfter = now; ledger.lastAt = now;
        return result('disconnected-or-unknown');
    }
    // A connection transition during an unobserved restart interval cannot
    // prove that the same vehicle/session remained connected.
    if (sane && !wasDisconnected && now - ledger.lastAt > 60000 && numeric(car.lc) > ledger.lastAt) {
        delete ledger.preTripSoc;
        delete ledger.lastKnownReport;
        ledger.basis = null; ledger.samples = []; ledger.blockedAfter = numeric(car.lc);
        ledger.cloudAfterUnplug = true;
        if (!ledger.manual) return cloudOnly();
    }
    if (raw && !measurementTimeConfigured) ledger.lastKnownReport = raw;
    if (!energy || !raw && (!ledger.basis || ledger.cloudAfterUnplug)) {
        if (!raw || ledger.basis) delete ledger.preTripSoc;
        if (ledger.cloudAfterUnplug && !ledger.manual) return cloudOnly();
        if (ledger.basis) ledger.basis.continuous = false;
        ledger.lastAt = now;
        return result(!raw ? 'reported-soc-invalid' : 'energy-invalid-or-stale');
    }
    let reportAt = raw?.ts;
    if (raw && measurementTimeConfigured) {
        const measured = sample(measurementTime, now, Infinity, 1, now + 1000);
        if (!measured || measured.value > raw.ts + 1000) {
            if (ledger.cloudAfterUnplug && !ledger.manual) return cloudOnly();
            if (ledger.basis) ledger.basis.continuous = false;
            return {...result('measurement-time-invalid'), valid: false, value: null, timestamp: 0};
        }
        reportAt = measured.value;
        ledger.lastKnownReport = raw;
    }
    const previous = ledger.samples.at(-1);
    if (ledger.cloudAfterUnplug && !ledger.manual) {
        if (raw.value !== ledger.preTripSoc) delete ledger.preTripSoc;
        // The reported percentage stays authoritative until we witness new
        // energy in this session. A changed app value while waiting replaces
        // the seed. The earlier counter then excludes pre-session charge.
        const seconds = previous ? (energy.ts - previous[0]) / 1000 : 0;
        const delta = previous ? energy.value - previous[1] : 0;
        const sameReport = !ledger.basis && previous && previous[0] > ledger.blockedAfter
            && raw.value === ledger.cloudReportValue && (!measurementTimeConfigured || reportAt <= previous[0]);
        const witnessedCharge = sameReport && connection.value === 2
            && now >= ledger.lastAt && now - ledger.lastAt <= 60000 && seconds > 0 && seconds <= 60
            && delta > 0 && delta <= seconds / 3600 * 100 + 0.02;
        if (!witnessedCharge) {
            const pending = cloudOnly();
            if (energy.ts > ledger.blockedAfter && (energy.ts >= reportAt || sameReport && seconds >= 0)) {
                ledger.samples = [[energy.ts, energy.value]];
                ledger.cloudReportValue = raw.value;
            }
            return pending;
        }
        ledger.cloudAfterUnplug = false;
        ledger.basis = {reportedSoc: raw.value, soc: raw.value, kwh: previous[1],
            at: previous[0], reportTs: raw.ts, continuous: true, through: previous[0], sessionSeed: true};
    }
    // Keep the original anchor; advancing its time would count old energy again.
    // A separate watermark proves the observed counter chain beyond two hours.
    // Legacy ledgers without that evidence cannot extend an expired anchor.
    if (ledger.basis?.continuous === true) {
        if (!previous || ledger.basis.through !== previous[0] || now - ledger.lastAt > 60000
            || energy.ts - previous[0] > 60000 || energy.ts < previous[0] || energy.value < previous[1])
            ledger.basis.continuous = false;
        else ledger.basis.through = energy.ts;
    }
    // Only the observed start of the next charge can use this one-time
    // exception. A newer confirmed anchor or a broken chain closes it.
    if (ledger.basis && (ledger.basis.continuous !== true
        || now - ledger.basis.at > TRIP_CORRECTION_WINDOW_MS)) delete ledger.preTripSoc;
    if (previous && (energy.ts < previous[0] || energy.value < previous[1])) {
        ledger.basis = null; ledger.samples = []; ledger.blockedAfter = now;
    }
    const last = ledger.samples.at(-1);
    if (!last || energy.ts > last[0]) ledger.samples.push([energy.ts, energy.value]);
    else if (energy.value !== last[1]) {
        if (ledger.basis) ledger.basis.continuous = false;
        delete ledger.preTripSoc;
        return result('inconsistent-energy-sample');
    }
    ledger.samples = ledger.samples.filter(p => now - p[0] <= 7200000).slice(-256);
    ledger.lastAt = now;
    // Publication time is not a new vehicle measurement. Preserve a proven
    // continuous charging chain when an unchanged percentage is re-published.
    // A changed value or an explicit source measurement clock remains authority.
    let deferredReport = false, pendingPace;
    const repeatedPublication = raw && !measurementTimeConfigured && ledger.basis?.continuous === true
        && ledger.basis.through === energy.ts
        && raw.value === (ledger.basis.reportedSoc ?? numeric(ledger.cloudReportValue) ?? Math.round(ledger.basis.soc));
    if (raw && !repeatedPublication && (!ledger.basis || raw.ts > ledger.basis.reportTs)) {
        // Use a sample at/after the report, not energy already reflected in it.
        // A delayed report can use retained aligned samples, but never current
        // energy with an old report. Re-polls without a new measurement time do
        // not rebase a report which already has an explicit source timestamp.
        if (!ledger.basis || reportAt > ledger.basis.at
            || reportAt === ledger.basis.at && raw.value !== ledger.basis.soc) {
            const aligned = ledger.samples.find(p => p[0] >= reportAt && p[0] - reportAt <= 60000);
            const oldBasis = ledger.basis;
            const tripCorrection = oldBasis?.sessionSeed === true && raw.value < ledger.preTripSoc;
            const predict = kwh => oldBasis
                ? Math.min(100, oldBasis.soc + (kwh - oldBasis.kwh) * efficiency / capacity) : NaN;
            const agrees = (kwh, at) => oldBasis && (now - oldBasis.at <= 7200000
                || oldBasis.continuous === true && oldBasis.through === energy.ts)
                && at >= oldBasis.at && kwh >= oldBasis.kwh && kwh - oldBasis.kwh <= capacity * 1.5
                && Number.isInteger(raw.value) && Math.round(predict(kwh)) === raw.value;
            // Whole reports within a percent can describe either end of the
            // vehicle's quantization interval. Use only witnessed AC energy.
            const compatiblePace = (kwh, at) => {
                if (!morningPacing || supersededManual || tripCorrection || !Number.isInteger(raw.value)
                    || oldBasis?.continuous !== true || oldBasis.reportTs < oldBasis.at || oldBasis.through !== energy.ts
                    || at < oldBasis.at || kwh < oldBasis.kwh) return undefined;
                const expected = predict(kwh), offset = oldBasis.pacingOffset ?? 0;
                const paced = Math.min(100, expected + offset);
                return Number.isFinite(offset) && Math.abs(offset) <= 1
                    && Math.abs(expected - raw.value) < 1 && Math.abs(paced - raw.value) < 1 ? paced : undefined;
            };
            // Without a vehicle measurement clock a changed cloud percentage
            // may describe an earlier point of this same observed charge.
            // Preserve proven counter progress rather than assigning that old
            // percentage to today's counter. A genuine unplug/gap/reset or an
            // explicit measurement timestamp still invalidates this protection.
            const reportConflict = kwh => {
                if (tripCorrection || measurementTimeConfigured || oldBasis?.continuous !== true
                    || oldBasis.through !== energy.ts || kwh < oldBasis.kwh) return null;
                const difference = predict(kwh) - raw.value;
                if (difference > 1) return 'delayed-lower-report';
                return oldBasis.sessionSeed === true && difference < -1 ? 'session-report-disagrees' : null;
            };
            const warnConflict = (kwh, reason) => {ledger.socWarning = {at: now, reported: raw.value,
                expected: predict(kwh), reason};};
            if (!aligned || reportAt <= ledger.blockedAfter) {
                // The report often arrives just before the next counter poll.
                // Preserve the still-valid matching estimate while awaiting it,
                // but do not refresh the anchor or manufacture missing energy.
                const conflict = reportConflict(energy.value);
                const ahead = !aligned && reportAt > ledger.blockedAfter && reportAt > energy.ts && reportAt - energy.ts <= 60000;
                const awaitingCounter = ahead && (tripCorrection || agrees(energy.value, energy.ts) || conflict);
                if (ahead) pendingPace = compatiblePace(energy.value, energy.ts);
                // This report falls inside the witnessed charge, but its counter sample has
                // aged out. Only the original anchor can account for that energy exactly once.
                deferredReport = oldBasis?.continuous === true && oldBasis.through === energy.ts
                    && oldBasis.at < reportAt && reportAt < ledger.samples[0][0] && !tripCorrection
                    && Number.isFinite(oldBasis.reportedSoc) && oldBasis.reportedSoc >= 0 && oldBasis.reportedSoc <= 100;
                if (deferredReport && supersededManual) {
                    // This automatic anchor predates the superseded manual observation.
                    ledger.basis = null;
                    delete ledger.lastEstimate;
                    deferredReport = false;
                }
                if (!awaitingCounter && !deferredReport) return {...result('waiting-for-aligned-report'), morningPacingSoc: pendingPace};
                if (awaitingCounter && conflict) warnConflict(energy.value, conflict);
            } else {
                const conflict = reportConflict(aligned[1]);
                if (conflict) {
                    warnConflict(aligned[1], conflict);
                } else {
                    delete ledger.preTripSoc;
                    // Keep fractional progress when the rounded report agrees.
                    ledger.basis = {reportedSoc: raw.value,
                        soc: agrees(aligned[1], aligned[0]) ? predict(aligned[1]) : raw.value,
                        kwh: aligned[1], at: reportAt, reportTs: raw.ts,
                        continuous: ledger.samples.filter(p => p[0] >= aligned[0])
                            .every((p, i, points) => i === 0 || p[0] - points[i - 1][0] <= 60000),
                        through: energy.ts, ...(oldBasis?.sessionSeed === true ? {sessionSeed: true} : {})};
                    // Some vehicles publish only whole percentages. Retain the AC energy
                    // between compatible observations for morning current selection only.
                    // Precise readings, real corrections and broken chains start afresh.
                    const paced = compatiblePace(aligned[1], aligned[0]);
                    if (Number.isFinite(paced) && paced !== ledger.basis.soc) ledger.basis.pacingOffset = paced - ledger.basis.soc;
                    if (['delayed-lower-report', 'session-report-disagrees'].includes(ledger.socWarning?.reason)) delete ledger.socWarning;
                }
            }
        }
    }
    const b = ledger.basis;
    if (!b || energy.value < b.kwh || now - b.at > 7200000
        && !(b.continuous === true && b.through === energy.ts))
        return result(raw ? 'basis-invalid-or-stale' : 'reported-soc-invalid');
    const delta = energy.value - b.kwh;
    // An implausible counter jump is not battery energy. Require a new report.
    if (delta > capacity * 1.5 || (previous && energy.ts > previous[0]
        && energy.value - previous[1] > (energy.ts - previous[0]) / 3600000 * 100 + 0.02)) {
        ledger.basis = null; ledger.samples = []; ledger.blockedAfter = now;
        delete ledger.preTripSoc;
        return result(raw ? 'energy-jump' : 'reported-soc-invalid');
    }
    const value = Math.min(100, b.soc + delta * efficiency / 100 / capacity * 100);
    ledger.lastEstimate = {reportTs: deferredReport ? b.reportTs : raw?.ts ?? b.reportTs, value, timestamp: energy.ts};
    return {...report, valid: true, value, ...(Number.isFinite(pendingPace) ? {morningPacingSoc: pendingPace} : {}),
        timestamp: energy.ts, estimated: true, reported: raw?.value ?? null,
        reason: deferredReport ? 'energy-estimate-pending-report'
            : Number.isFinite(ledger.preTripSoc) ? 'energy-estimate-provisional-trip' : 'energy-estimate', ledger};
}
function manualBasis(soc, now, kwh, report, ledger) {
    return {cloudValue: report.valid ? report.value : numeric(ledger.cloudReportValue),
        cloudTs: report.valid ? report.timestamp : now, recoveryCandidate: null,
        soc, at: now, kwh, lastKwh: kwh, lastTs: now, lastValue: soc, lastAt: now,
        suspended: false, blockedAfter: 0};
}

// Manual correction is a separate, persisted authority. Publication timestamps
// from the cloud cannot release it. Only a qualified measurement newer than the
// correction/session boundary, or an explicit operator reset, may do so.
function estimateLegacySoc(input) {
    const result = estimateReportedSoc(input);
    const ledger = result.ledger;
    delete ledger.manual;
    const unplugged = sample(input.car, input.now, Infinity, 1, 1);
    let prior;
    try { prior = JSON.parse(input.ledgerText || '{}'); } catch { /* no correction */ }
    const sameSource = prior?.signature === input.signature;
    const cloud = reportedSocSample(input.reported, input.now);
    const meter = sample(input.counter, input.now, 60000, 0, 1e9);
    const connected = sample(input.car, input.now, Infinity, 2, 4);
    const pending = ledger.pendingManual;
    if (pending) {
        const valid = Number.isFinite(pending.soc) && pending.soc >= 0 && pending.soc <= 100
            && Number.isFinite(pending.at) && pending.at > 0 && pending.at <= input.now + 1000
            && (pending.connectedAt === undefined || Number.isFinite(pending.connectedAt)
                && pending.connectedAt >= pending.at && pending.connectedAt <= input.now + 1000);
        const expired = pending.connectedAt === undefined && input.now - pending.at >= PENDING_CORRECTION_MAX_AGE_MS;
        const sessionLost = pending.connectedAt !== undefined && (unplugged
            || connected && input.now - prior.lastAt > 60000 && numeric(input.car?.lc) > prior.lastAt);
        if (!valid || expired || sessionLost) {
            delete ledger.pendingManual;
            result.manualCleared = true;
            if (expired) result.correctionStatus = 'Vorgemerkte SoC-Korrektur abgelaufen';
        } else if (connected && connected.ts >= pending.at) {
            pending.connectedAt ??= connected.ts;
            // The entered SoC is authoritative from the first decision. Only a
            // counter sampled in the new session may anchor energy progression.
            const anchored = meter && meter.ts >= pending.connectedAt;
            if (anchored) {
                ledger.manual = {...manualBasis(pending.soc, pending.at, meter.value, cloud, ledger),
                    lastTs: input.now, lastAt: input.now};
                delete ledger.pendingManual;
            }
            ledger.lastAt = input.now;
            delete ledger.socWarning;
            const correctionStatus = anchored
                ? `Vorgemerkten SoC von ${pending.soc} % uebernommen; Cloud-Ruecksetzung gesperrt`
                : `Vorgemerkte ${pending.soc} % wirksam; warte auf frischen Ladeenergiezaehler`;
            return {...result, valid: true, value: pending.soc, timestamp: pending.connectedAt,
                estimated: true, manual: true, socWarning: false, socWarningText: '', correctionStatus,
                reason: anchored ? 'manual-energy-estimate' : 'manual-awaiting-counter'};
        }
    }
    if (unplugged) return {...result, socWarning: false, socWarningText: '', manualCleared: !ledger.pendingManual};
    const m = sameSource ? prior.manual : null;
    const b = sameSource ? prior.basis : null;
    const last = prior?.samples?.at(-1);
    const warn = (value, message) => ({...value, socWarning: true,
        socWarningText: `${message} Bitte den Akkustand in der App pruefen.`});
    const warnIfMissingReport = value => connected && !cloud.valid
        ? warn(value, 'Fahrzeug-SoC fehlt oder ist ungueltig.') : value;
    const capacity = numeric(input.capacityKWh), efficiency = numeric(input.efficiencyPct);
    const predicted = b && meter && capacity >= 1 && efficiency >= 50
        ? b.soc + (meter.value - b.kwh) * efficiency / capacity : null;
    // A repeated cloud percentage with a new publication timestamp contradicts
    // an uninterrupted measured charging chain. This is suspicion, not proof
    // of the physical battery level, and never changes a charge permission.
    const suspect = !m && !input.measurementTimeConfigured && cloud.valid && connected
        && b?.continuous === true && last && prior.lastAt <= input.now
        && input.now - prior.lastAt <= 60000 && b.through === last[0]
        && meter && meter.ts >= last[0] && meter.ts - last[0] <= 60000
        && meter.value >= last[1] && meter.value - last[1] <= (meter.ts - last[0]) / 3600000 * 100 + 0.02
        && !(numeric(input.car?.lc) > prior.lastAt)
        && cloud.timestamp > b.reportTs && cloud.value === (prior.cloudReportValue ?? Math.round(b.soc))
        && predicted !== null && predicted - cloud.value >= 3;
    if (suspect && !(cloud.value < result.ledger.preTripSoc)
        && result.ledger.basis?.reportTs !== cloud.timestamp) result.ledger.socWarning = {at: input.now, reported: cloud.value,
        expected: Math.min(100, predicted)};
    result.ledger.cloudReportValue = cloud.value;
    if (m) delete result.ledger.socWarning;
    result.socWarning = Boolean(result.ledger.socWarning);
    result.socWarningText = result.socWarning
        ? `${result.ledger.socWarning.reason === 'session-report-disagrees'
            ? 'Fahrzeug-SoC weicht von der gemessenen Ladefortschreibung ab.'
            : 'Fahrzeug-SoC unplausibel niedrig gegenueber gemessener Ladeenergie.'} SoC am Fahrzeug/in der App pruefen und unter SoCCorrection_pct eintragen.` : '';
    // Only a qualified explicit unplug clears the operator correction.
    // Missing/bad telemetry is uncertainty, not proof of a disconnected car.
    if (!m || result.reason === 'cloud-after-unplug') {
        if (connected && result.reason.endsWith('energy-invalid-or-stale'))
            return warn(result, 'Ladeenergiezaehler fehlt oder ist ungueltig.');
        return warnIfMissingReport(result);
    }
    const invalidManual = !Number.isFinite(m.soc) || m.soc < 0 || m.soc > 100
        || !Number.isFinite(m.at) || m.at <= 0 || m.at > input.now + 1000
        || !Number.isFinite(m.kwh) || m.kwh < 0
        || !Number.isFinite(m.lastKwh) || m.lastKwh < m.kwh
        || !Number.isFinite(m.lastTs) || m.lastTs < m.at || m.lastTs > input.now + 1000
        || !Number.isFinite(m.lastValue) || m.lastValue < 0 || m.lastValue > 100
        || !Number.isFinite(m.lastAt) || m.lastAt < m.at || m.lastAt > input.now + 1000
        || typeof m.suspended !== 'boolean';
    if (invalidManual) {
        // Keep operator authority visible; malformed/future evidence may block
        // charging but must never silently authorize an old cloud percentage.
        result.ledger.manual = m;
        return {...result, valid: false, value: null, estimated: false, manual: true,
            reason: 'manual-invalid-basis'};
    }
    if (m.lastAt > input.now || m.at > input.now || prior.lastAt > input.now) {
        // Another evaluation in this same control cycle already advanced the
        // persisted ledger. A caller's older cycle clock cannot roll it back.
        return warnIfMissingReport({...result, ledger: prior, valid: !m.sessionUncertain,
            value: m.sessionUncertain ? null : m.lastValue, timestamp: m.lastTs,
            estimated: true, manual: true, reason: 'manual-retained-newer-evaluation'});
    }
    const manual = {...m};
    const energy = chargeCounterSample(input.counter, input.now, m.lastKwh);
    const transition = connected && input.now - m.lastAt > 60000 && numeric(input.car?.lc) > m.lastAt;
    if (transition) {
        manual.suspended = true;
        manual.sessionUncertain = true;
        manual.blockedAfter = input.now;
    }
    const measured = input.measurementTimeConfigured
        ? sample(input.measurementTime, input.now, Infinity, 1, input.now) : null;
    const report = reportedSocSample(input.reported, input.now);
    if (connected && measured && report.valid
        && measured.value > Math.max(m.at, manual.blockedAfter || 0)
        && measured.value <= report.timestamp + 1000 && result.estimated
        && result.ledger.basis?.at === measured.value) return result;
    let reason = 'manual-energy-estimate';
    if (!manual.suspended && connected && energy && capacity >= 1 && capacity <= 300 && efficiency >= 50 && efficiency <= 99) {
        const gap = energy.ts - m.lastTs;
        if (energy.ts < m.at && energy.value === m.kwh) {
            result.ledger.manual = manual;
            return warnIfMissingReport({...result, valid: true, value: m.lastValue, estimated: true,
                timestamp: m.at, manual: true, reason: 'manual-awaiting-counter'});
        }
        // A later cumulative sample can bridge a missing counter poll if
        // connection observations continued and the counter change is plausible.
        if (energy.value < m.lastKwh || gap < 0 || input.now - m.lastAt > 60000
            || gap === 0 && energy.value !== m.lastKwh
            || energy.value - m.lastKwh > gap / 3600000 * 100 + 0.02
            || energy.ts < m.at || energy.value - m.kwh > capacity * 1.5) {
            reason = 'manual-held';
        } else {
            manual.lastValue = Math.min(100, m.soc + (energy.value - m.kwh) * efficiency / capacity);
            manual.lastKwh = energy.value;
            manual.lastTs = energy.ts;
        }
    } else reason = 'manual-held';
    // Without a source measurement clock, a changed publication is only a
    // recovery candidate. Align its SoC to the counter at that publication,
    // and compare against the uninterrupted manual energy estimate there.
    // Never treat repeated publications of the same percentage as new proof.
    const previousCloud = numeric(m.cloudValue) ?? numeric(prior.cloudReportValue);
    const previousCloudTs = numeric(m.cloudTs) ?? m.at;
    if (report.valid && report.timestamp > previousCloudTs) {
        manual.recoveryCandidate = !input.measurementTimeConfigured
            && previousCloud !== null && report.value !== previousCloud && report.timestamp > m.at
            ? {value: report.value, ts: report.timestamp} : null;
        manual.cloudValue = report.value;
        manual.cloudTs = report.timestamp;
    }
    const candidate = manual.recoveryCandidate;
    if (!input.measurementTimeConfigured && reason === 'manual-energy-estimate' && energy
        && capacity >= 1 && capacity <= 300 && efficiency >= 50 && efficiency <= 99
        && candidate && report.valid && candidate.value === report.value
        && candidate.ts === report.timestamp && candidate.ts > m.at
        && input.now - candidate.ts <= 60000 && result.estimated
        && result.ledger.basis?.at === candidate.ts) {
        const aligned = result.ledger.samples.find(p => p[0] >= candidate.ts && p[0] - candidate.ts <= 60000);
        const expected = aligned && aligned[1] >= m.kwh
            ? Math.min(100, m.soc + (aligned[1] - m.kwh) * efficiency / capacity) : null;
        if (expected !== null && Math.abs(candidate.value - expected) <= 1) {
            delete result.ledger.socWarning;
            return {...result, socWarning: false, socWarningText: '', automaticRecovery: true,
                reason: 'automatic-cloud-recovery'};
        }
    }
    if (connected) manual.lastAt = input.now;
    result.ledger.manual = manual;
    const value = {...result, valid: !manual.sessionUncertain, value: manual.sessionUncertain ? null : manual.lastValue,
        estimated: true, timestamp: manual.lastTs, manual: true,
        reason: manual.sessionUncertain ? 'manual-suspended' : reason};
    return reason === 'manual-held'
        ? warn(value, 'SoC-Fortschreibung wartet auf plausible Fahrzeug- und Ladeenergiedaten.')
        : warnIfMissingReport(value);
}

// Debounce one contradictory unclocked observation after a metered morning
// charge, including a one-point whole-percent rollback at the floor.
// A small whole-percent rollback may be delayed; only that new case
// gets a bounded receipt-time window. Larger drops keep their source-time limit.
// Polling the same frame must neither confirm it nor extend the timeout.
function pendingMorningDrop(input, ledger, authority, incoming, retained) {
    const drop = authority?.value - incoming?.value;
    const roundedRollback = Number.isInteger(incoming?.value) && drop >= 1 - 1e-9 && drop < 2;
    if (!input.morningPacing || input.estimationEnabled === false || input.measurementTimeConfigured
        || !incoming || !retained || incoming.ts <= retained.ts || authority?.source !== 'reported'
        || !authority.estimated || ledger.manual || ledger.pendingManual
        || !(drop >= 2 || roundedRollback)
        || !sample(input.car, input.now, Infinity, 4, 4)) return null;
    const last = Array.isArray(ledger.samples) && ledger.samples.at(-1);
    const meter = chargeCounterSample(input.counter, input.now, last?.[1]);
    const basis = ledger.basis;
    if (!meter || !last || !basis?.continuous || basis.through !== last[0]
        || meter.ts < last[0] || meter.ts - last[0] > 60000 || input.now - ledger.lastAt > 60000
        || meter.value !== last[1] || meter.value <= basis.kwh
        || !input.canWaitForReport?.(authority.value, incoming.value)) return null;
    const pending = ledger.pendingMorningDrop;
    if (pending && (pending.ts !== incoming.ts || pending.value !== incoming.value)) return null;
    if (!roundedRollback) return input.now - incoming.ts < 20 * 60000 ? incoming : null;
    // Very old small rollbacks still go through the ordinary estimator.
    const firstSeenAt = pending ? pending.firstSeenAt ?? incoming.ts : input.now;
    if (!pending && input.now - incoming.ts >= 20 * 60000) return null;
    if (!Number.isFinite(firstSeenAt) || firstSeenAt < incoming.ts - 1000
        || firstSeenAt > input.now || input.now - firstSeenAt >= 20 * 60000) return null;
    return {...incoming, firstSeenAt};
}

// Native state.ts is the measurement clock, including for adapters without a
// separate clock datapoint. Persist both the newest report and the authority
// (vehicle measurement or manual observation). Charging advances the value's
// time, never the observation's priority over a later vehicle measurement.
function estimateSoc(input) {
    if (!input.useStateTimestamp) return estimateLegacySoc(input);
    let prior;
    try { if (typeof input.ledgerText === 'string' && input.ledgerText.length <= 30000) prior = JSON.parse(input.ledgerText); } catch { /* no retained authority */ }
    if (prior?.version !== 1 || prior.signature !== input.signature) prior = null;
    const known = (value, at) => Number.isFinite(value) && value >= 0 && value <= 100
        && Number.isFinite(at) && at > 0 && at <= input.now + 1000;
    const nativeClock = prior?.sourceClock === 'state-ts-v1';
    const raw = reportedSocSample(input.reported, input.now);
    const explicitClock = input.measurementTimeConfigured && input.estimationEnabled !== false;
    const measured = explicitClock
        ? sample(input.measurementTime, input.now, Infinity, 1, input.now + 1000) : null;
    const validClock = !explicitClock || measured && measured.value <= raw.timestamp + 1000;
    const incoming = raw.valid && validClock
        ? {value: raw.value, ts: measured?.value ?? raw.timestamp} : null;
    const previousReport = nativeClock && prior.latestReport;
    const retainedReport = previousReport && known(previousReport.value, previousReport.ts) ? previousReport : null;
    const newest = retainedReport && (!incoming || incoming.ts < retainedReport.ts) ? retainedReport : incoming;
    const saved = nativeClock && prior.latestSoc;
    const authority = saved && ['manual', 'reported'].includes(saved.source) && known(saved.value, saved.at)
        && known(saved.observedValue, saved.at)
        && known(saved.value, saved.valueAt) && saved.valueAt >= saved.at && typeof saved.estimated === 'boolean' ? saved : null;
    const ledger = prior || {version: 1, signature: input.signature, samples: [], basis: null, blockedAfter: 0, lastAt: input.now};
    if (!nativeClock) {
        // Older ledgers used adapter publication times. They cannot establish
        // a measurement watermark after an adapter switches to source clocks.
        // Keep the operator's observation and its measured charging progress.
        ledger.basis = null;
        delete ledger.lastEstimate;
        delete ledger.lastKnownReport;
        delete ledger.preTripSoc;
    }
    const pending = pendingMorningDrop(input, ledger, authority, incoming, retainedReport);
    const latestReport = pending ? retainedReport : newest;
    const manual = ledger.manual;
    const newerMeasurement = latestReport && manual && latestReport.ts > manual.at;
    if (newerMeasurement) delete ledger.manual;
    const newerPendingMeasurement = latestReport && ledger.pendingManual && latestReport.ts > ledger.pendingManual.at;
    if (newerPendingMeasurement) delete ledger.pendingManual;
    const reported = latestReport ? {val: latestReport.value, ts: latestReport.ts, ack: true} : input.reported;
    const effectiveInput = {...input, reported, measurementTimeConfigured: true,
        supersededManual: newerMeasurement || newerPendingMeasurement,
        measurementTime: latestReport ? {val: latestReport.ts, ts: latestReport.ts, ack: true} : input.measurementTime,
        ledgerText: JSON.stringify(ledger)};
    const result = input.estimationEnabled === false
        ? {...reportedSocSample(reported, input.now), reported: latestReport?.value ?? null,
            estimated: false, reason: 'disabled', ledger}
        : estimateLegacySoc(effectiveInput);
    const activeManual = result.ledger.manual;
    const pendingManual = result.ledger.pendingManual;
    const source = result.manual ? 'manual' : 'reported';
    const deferredBasis = result.reason === 'energy-estimate-pending-report' ? result.ledger.basis : null;
    const appliedReport = deferredBasis ? {ts: deferredBasis.reportTs, value: deferredBasis.reportedSoc} : latestReport;
    const at = result.manual ? activeManual?.at ?? pendingManual?.at : appliedReport?.ts;
    const observedValue = result.manual ? activeManual?.soc ?? pendingManual?.soc : appliedReport?.value;
    let selected = result.valid && known(result.value, at) && known(result.value, result.timestamp)
        ? {source, at, observedValue, value: result.value, valueAt: Math.max(at, result.timestamp), estimated: result.estimated === true} : null;
    // A confirmed unplug ends energy accounting, but cannot make an older
    // cloud observation newer than the last manual correction. Hold its value
    // without carrying charging energy across an unobserved driving interval.
    const heldManual = !authority && manual && known(manual.lastValue, manual.at)
        && known(manual.lastValue, manual.lastTs) && manual.lastTs >= manual.at
        ? {source: 'manual', at: manual.at, observedValue: manual.soc,
            value: manual.lastValue, valueAt: manual.lastTs, estimated: true} : null;
    const previous = authority || heldManual;
    const blocked = result.reason === 'manual-invalid-basis' || result.reason === 'manual-suspended';
    // Older versions may have published the pending report as their effective SoC.
    const restoresEstimate = deferredBasis && previous?.source === 'reported' && !previous.estimated
        && previous.at <= latestReport.ts && previous.valueAt <= selected?.valueAt;
    const retain = !blocked && !restoresEstimate && previous && (!selected || selected.at < previous.at
        || selected.at === previous.at && (previous.source === 'manual' && selected.source !== 'manual'
            || selected.source === previous.source && selected.valueAt < previous.valueAt));
    if (retain) {
        selected = previous;
        Object.assign(result, {valid: true, value: previous.value, timestamp: previous.valueAt,
            estimated: previous.estimated, manual: previous.source === 'manual', reason: 'retained-newer-soc'});
    }
    result.ledger.sourceClock = 'state-ts-v1';
    if (pending) {
        result.ledger.pendingMorningDrop = pending;
        result.reason = 'morning-drop-pending';
    } else delete result.ledger.pendingMorningDrop;
    result.ledger.latestReport = latestReport;
    result.ledger.latestSoc = selected || authority;
    result.sourceTimestamp = selected?.at ?? 0;
    result.observation = selected ? {value: selected.observedValue, timestamp: selected.at} : null;
    const basis = result.ledger.basis;
    if (!input.morningPacing || !raw.valid || !validClock || retain || source !== 'reported') delete result.morningPacingSoc;
    else if (result.reason === 'energy-estimate' && basis?.continuous === true && basis.through === result.timestamp
        && basis.reportTs === selected?.at && Number.isFinite(basis.pacingOffset) && Math.abs(basis.pacingOffset) <= 1)
        result.morningPacingSoc = Math.max(0, Math.min(100, result.value + basis.pacingOffset));
    if (input.estimationEnabled === false && !raw.valid) {
        // Without estimation, invalid live input still blocks new control
        // decisions. Keep the observation ledger for a subsequent valid read.
        Object.assign(result, {valid: false, value: null, timestamp: 0});
    }
    // Diagnostics describe the received report; a retained observation must
    // never acquire the arrival/publication time of the rejected older frame.
    result.reported = raw.valid ? raw.value : null;
    if (newerMeasurement || newerPendingMeasurement) {
        result.manualCleared = true;
        result.correctionStatus = 'Neuere Fahrzeugmessung automatisch uebernommen; manuelle SoC-Korrektur abgeloest';
    }
    if (!raw.valid && sample(input.car, input.now, Infinity, 2, 4)) {
        result.socWarning = true;
        result.socWarningText = 'Fahrzeug-SoC fehlt oder ist ungueltig. Bitte den Akkustand in der App pruefen.';
    }
    return result;
}

function correctSoc({value, now, timestamp = now, signature, counter, car, reported, ledgerText = ''}) {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < -1 || value > 100
        || value < 0 && value !== -1) return {ok: false, reason: 'Korrektur muss 0 bis 100 oder -1 sein'};
    if (!Number.isFinite(timestamp) || timestamp <= 0 || timestamp > now + 1000 || now - timestamp > 60000)
        return {ok: false, reason: 'Ungueltiger oder veralteter Korrekturbefehl'};
    const at = Math.min(now, timestamp);
    let ledger;
    try { ledger = JSON.parse(ledgerText); } catch { /* new ledger */ }
    if (!ledger || ledger.signature !== signature || ledger.version !== 1)
        ledger = {version: 1, signature, samples: [], basis: null, blockedAfter: 0, lastAt: now};
    delete ledger.socWarning;
    if (value === -1) {
        delete ledger.manual;
        delete ledger.pendingManual;
        if (ledger.latestSoc?.source === 'manual') delete ledger.latestSoc;
        if (ledger.sourceClock === 'state-ts-v1') {
            ledger.basis = null;
            delete ledger.lastEstimate;
        }
        return {ok: true, ledger, reason: 'Manuelle Korrektur aufgehoben; Fahrzeugquelle gilt wieder'};
    }
    if (sample(car, now, Infinity, 1, 1)) {
        delete ledger.manual;
        ledger.pendingManual = {soc: value, at};
        return {ok: true, ledger, reason: `SoC ${value} % fuer das naechste Anstecken vorgemerkt (30 Minuten)`};
    }
    const energy = sample(counter, now, 60000, 0, 1e9);
    const connected = sample(car, now, Infinity, 2, 4);
    if (!energy || !connected) return {ok: false,
        reason: 'Korrektur abgelehnt: angeschlossenes Fahrzeug und frischer Ladeenergiezaehler erforderlich'};
    // A retained counter predating this command is allowed only if recent;
    // no historical charge is added to the manually observed current SoC.
    ledger.manual = {...manualBasis(value, at, energy.value, reportedSocSample(reported, now), ledger),
        lastTs: now, lastAt: now};
    if (ledger.sourceClock === 'state-ts-v1') ledger.latestSoc = {
        source: 'manual', at, observedValue: value, value, valueAt: now, estimated: true};
    delete ledger.pendingManual;
    return {ok: true, ledger, reason: `SoC auf ${value} % korrigiert; Cloud-Ruecksetzung gesperrt`};
}
module.exports = {estimateSoc, reportedSocSample, socStatus, correctSoc, chargeCounterSample};
