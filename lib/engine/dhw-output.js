/* Guarded production output for the my-PV DHW heater.
 * No write is possible unless global, device and data-valid gates are true.
 */
'use strict';

let dhwOutputWasActive = false;
let dhwLastCommandW = 0;
let dhwLastCommandAt = 0;
let dhwStage2LockUntil = 0;
let dhwStage3LockUntil = 0;
let dhwWriteGeneration = 0;
let dhwLastWriteFailure = '';
let dhwStopPending = false;
let dhwOwnershipInitialized = false;
let dhwOwnedSetpointId = '';
let dhwStableDeviation = null;
const heaterReservationRecords = new Map();
const heaterReservationEvidence = new Map();

// A stable positive power offset is not an actuator ACK. Permit only one
// ordinary ramp step after independent fresh samples; never accept missing
// response, large overshoot, a reduced budget or physical-stop evidence here.
function stableDhwPositiveDeviation(actualW, commandW, commandAt, capW, toleranceW, timeoutMs) {
    const now = Date.now();
    const samples = (CFG.dp.myPvDhwOutputW || []).map(id => ({
        value: validDhwOutputNumber(id), ts: Number(getState(id)?.ts)
    }));
    const differenceW = actualW - commandW;
    const boundedW = Math.min(600, Math.max(toleranceW, commandW * 0.15));
    if (commandW <= 0 || commandAt <= 0 || actualW > capW
        || differenceW <= toleranceW || differenceW > boundedW
        || samples.length !== 3 || samples.some(s => s.value === null
            || !Number.isFinite(s.ts) || s.ts <= commandAt || s.ts > now || now - s.ts > 30000)) {
        dhwStableDeviation = null;
        return false;
    }
    const sampleAt = Math.min(...samples.map(s => s.ts));
    if (!dhwStableDeviation || dhwStableDeviation.commandAt !== commandAt
        || dhwStableDeviation.commandW !== commandW
        || sampleAt - dhwStableDeviation.lastAt > 30000
        || Math.abs(actualW - dhwStableDeviation.referenceW) > 100) {
        dhwStableDeviation = {commandAt, commandW, referenceW: actualW,
            firstAt: sampleAt, lastAt: sampleAt, count: 1};
    } else if (sampleAt > dhwStableDeviation.lastAt) {
        dhwStableDeviation.lastAt = sampleAt;
        dhwStableDeviation.count++;
    }
    return now - commandAt >= timeoutMs && dhwStableDeviation.count >= 3
        && dhwStableDeviation.lastAt - dhwStableDeviation.firstAt >= Math.max(15000, timeoutMs);
}

function heaterConfiguredSink(name) {
    return String(name === 'MyPV_DHW' ? CFG.dp.myPvDhwSetpoint || '' : nativeConfig.heatingSetpointId || '');
}

function heaterCommandPhases(commandW, stageW) {
    const watts = Math.max(0, Math.min(stageW * 3, Number(commandW) || 0));
    return watts <= stageW ? [watts, 0, 0] : watts <= stageW * 2
        ? [watts - stageW, stageW, 0] : [watts - stageW * 2, stageW, stageW];
}

function heaterReservationRecord(name, ids, stageW) {
    if (heaterReservationRecords.has(name)) return heaterReservationRecords.get(name);
    const base = `${CFG.root}.Devices.${name}`;
    let stored = null;
    try { stored = JSON.parse(getState(`${base}.OutputReservationState_JSON`)?.val || '{}'); }
    catch (_) { /* Invalid persisted metadata remains unknown. */ }
    const array = value => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);
    const validStored = stored && array(stored.highW) && array(stored.seenAt)
        && array(stored.commandW) && Number.isFinite(stored.commandAt)
        && Array.isArray(stored.ids) && stored.ids.length === 3 && stored.ids.every(id => typeof id === 'string');
    const owned = getState(`${base}.OutputOwned`)?.val === true || getState(`${base}.OutputActive`)?.val === true;
    const currentW = heaterCommandPhases(owned ? getState(`${base}.OutputCommand_W`)?.val : 0, stageW);
    const persistedPhases = [1, 2, 3].map(p => Math.max(0,
        Number(getState(`${base}.OutputReservedPhase${p}_W`)?.val) || 0));
    const record = validStored ? stored : {highW: currentW.map((watts, p) => Math.max(watts, persistedPhases[p])),
        seenAt: [0, 0, 0], commandW: currentW, commandAt: Number(getState(`${base}.OutputLastWrite`)?.val) || 0,
        ids: [...ids]};
    if (typeof record.sinkId !== 'string')
        record.sinkId = String(getState(`${base}.OutputSetpointId`)?.val || heaterConfiguredSink(name));
    // Older records do not retain the phase's positive-command timestamp.
    // Their latest command is a conservative boundary, never inferred proof.
    if (!Array.isArray(record.effectEvidence) || record.effectEvidence.length !== 3) record.effectEvidence = [null, null, null];
    if (!array(record.riseAt)) record.riseAt = record.highW.map(watts => watts > 0
        ? Math.max(0, record.commandAt) || Date.now() : 0);
    // A partially persisted newer highwater cannot be discarded by an older
    // JSON proof record after an interrupted multi-state database write.
    for (const p of [0, 1, 2]) {
        const high = Math.min(stageW, Math.max(0, record.highW[p], persistedPhases[p], currentW[p]));
        if (high > record.highW[p]) { record.seenAt[p] = 0; record.riseAt[p] = Date.now(); }
        record.highW[p] = high;
    }
    // An interrupted session cannot attest completion of this startup's stop.
    // Keep its physical highwater/witness, but require a new zero completion.
    record.zeroWriteAt = 0;
    heaterReservationRecords.set(name, record);
    return record;
}

function publishHeaterReservation(name, record, status = '') {
    const base = `${CFG.root}.Devices.${name}`;
    const totalW = record.highW.reduce((sum, value) => sum + value, 0);
    for (const p of [0, 1, 2]) write(`${base}.OutputReservedPhase${p + 1}_W`, record.highW[p]);
    write(`${base}.OutputReservedPower_W`, totalW);
    write(`${base}.OutputReservationPending`, totalW > 0);
    write(`${base}.OutputReservationState_JSON`, JSON.stringify(record));
    let pendingStatus = 'Leistung bleibt reserviert bis volle Stellwirkung je Phase und spaetere Reduktion belegt sind; Messabweichungen erfordern ggf. bestaetigten physischen Stopp';
    if (totalW > 0 && record.commandW.every(watts => watts === 0)) {
        const unseen = [0, 1, 2].filter(p => record.highW[p] > 0 && !(record.seenAt[p] > 0));
        const completed = Number(record.zeroWriteAt) > 0 && Number(record.zeroWriteAt) >= record.commandAt;
        pendingStatus = `${completed ? 'Nullauftrag transportseitig abgeschlossen' : 'Nulltransportabschluss dieser Befehlsfolge fehlt'}; `
            + (unseen.length ? `volle fruehere Stellwirkung auf Phase ${unseen.map(p => p + 1).join('/')} fehlt; frische Nullmessung allein bestaetigt keine Ruecknahme; Messabweichungen erfordern ggf. bestaetigten physischen Stopp`
                : 'fruehere Stellwirkung belegt; warten auf spaetere frische physische Reduktion');
        const setpoint = getState(record.sinkId);
        if (!setpoint || setpoint.val === null || setpoint.val === undefined)
            pendingStatus += '; Sollwert NULL ist kein numerischer Istwert; bei Write-only-Modbus wird der zugeordnete Befehlsreset separat geprueft';
        pendingStatus += '; alternative Freigabe nur mit zugeordnetem Null-Befehlsnachweis und wiederholtem Stillstand aller Phasen';
        if (record.zeroProofStatus) pendingStatus += `; Nullnachweis ${record.zeroProofStatus.state}: ${record.zeroProofStatus.reason} (${record.zeroProofStatus.count} Proben, ${record.zeroProofStatus.durationMs} ms)`;
    }
    write(`${base}.OutputReservationStatus`, status || (totalW > 0
        ? pendingStatus
        : 'Kein unbestaetigter positiver Leistungsauftrag'));
}

// Electrical witnesses may tolerate a bounded resistive-load deviation, but
// never turn elapsed time, NULL, a transport callback or a single zero into proof.
function heaterReservationProofSettings(name) {
    const heating = name === 'MyPV_Heating';
    const rawTolerance = readNumber(`${CFG.root}.Config.${heating ? 'Heating' : 'DHW'}SettleTolerance_W`,
        heating ? Number(nativeConfig.heatingSettleToleranceW ?? 300) : Number(nativeConfig.dhwSettleToleranceW ?? 300));
    const rawTimeout = readNumber(`${CFG.root}.Config.${heating ? 'Heating' : 'DHW'}SettleTimeout_s`,
        heating ? Number(nativeConfig.heatingSettleTimeoutS ?? 15) : Number(nativeConfig.dhwSettleTimeoutS ?? 15));
    return {toleranceW: Number.isFinite(rawTolerance) ? Math.max(0, Math.min(300, rawTolerance)) : 0,
        holdMs: Number.isFinite(rawTimeout) && rawTimeout > 0 ? Math.max(15000, rawTimeout * 1000) : Infinity};
}

function heaterPositivePlateau(name, record, p, sample) {
    let evidence = heaterReservationEvidence.get(name);
    if (!evidence) {evidence = {positive: [null, null, null], zero: null}; heaterReservationEvidence.set(name, evidence);}
    const settings = heaterReservationProofSettings(name);
    const value = sample.value, ts = Number(sample.state?.ts), high = record.highW[p];
    const tolerance = Math.min(settings.toleranceW, high * 0.15);
    if (!(high > 0) || record.commandW[p] !== high || tolerance <= 0 || value === null
        || value <= 0 || value < high - tolerance || value >= high || sample.state?.ack !== true
        || (sample.state.q !== undefined && sample.state.q !== 0)
        || !Number.isFinite(ts) || ts <= record.riseAt[p] || ts > Date.now() || Date.now() - ts > 30000) {
        evidence.positive[p] = null; return false;
    }
    let plateau = evidence.positive[p];
    if (!plateau || plateau.riseAt !== record.riseAt[p] || plateau.high !== high || ts < plateau.lastAt
        || ts - plateau.lastAt > 30000 || Math.abs(value - plateau.referenceW) > Math.min(100, tolerance / 2)) {
        plateau = {riseAt: record.riseAt[p], high, referenceW: value, firstAt: ts, lastAt: ts, count: 1};
        evidence.positive[p] = plateau;
    } else if (ts > plateau.lastAt) {plateau.lastAt = ts; plateau.count++;}
    return plateau.count >= 3 && plateau.lastAt - plateau.firstAt >= settings.holdMs;
}

function heaterConfirmedZeroPlateau(name, record, samples, sameMapping) {
    let evidence = heaterReservationEvidence.get(name);
    if (!evidence) {evidence = {positive: [null, null, null], zero: null}; heaterReservationEvidence.set(name, evidence);}
    const holdMs = heaterReservationProofSettings(name).holdMs;
    const diagnostic = (state, reason) => {
        const plateau = evidence.zero;
        record.zeroProofStatus = {state, reason, count: plateau?.count || 0,
            durationMs: plateau ? plateau.lastAt - plateau.firstAt : 0,
            requiredMs: Number.isFinite(holdMs) ? holdMs : null,
            restartReason: plateau?.restartReason || ''};
        return false;
    };
    const resetPlateau = reason => {evidence.zero = null; return diagnostic('blocked', reason);};
    const setpoint = getState(record.sinkId), value = validDhwOutputNumber(record.sinkId, 30000);
    const resetStatus = typeof getHeaterWriteOnlyZeroStatus === 'function'
        ? getHeaterWriteOnlyZeroStatus(record.sinkId) : {status: 'unavailable'};
    const completedAt = Number(record.zeroWriteAt);
    const connectionId = name === 'MyPV_DHW' ? CFG.dp.myPvDhwConnection : nativeConfig.heatingConnectionId;
    const connection = getState(connectionId);
    if (!sameMapping) return resetPlateau('mapping-changed');
    if (record.commandW.some(watts => watts !== 0)) return resetPlateau('positive-command');
    if (!(completedAt > 0 && completedAt >= record.commandAt && completedAt <= Date.now()))
        return resetPlateau('zero-transport-completion-missing');
    if (connection?.val !== true || connection.ack !== true
        || (connection.q !== undefined && connection.q !== 0)) return resetPlateau('connection-invalid');
    // Even during a pending repeat, a positive/invalid electrical observation
    // interrupts the plateau. A pending command never authorizes a release.
    if (samples.length !== 3 || samples.some(sample => sample.value !== 0 || sample.state?.ack !== true
        || (sample.state.q !== undefined && sample.state.q !== 0)
        || !Number.isFinite(Number(sample.state.ts)) || Number(sample.state.ts) > Date.now()
        || Date.now() - Number(sample.state.ts) > 30000)) return resetPlateau('electrical-zero-invalid');
    // A rejected write-only receipt cannot be rehabilitated by interpreting
    // an unexpected numeric ACK as the generic readback proof.
    if (resetStatus.status === 'blocked') return resetPlateau(resetStatus.reason || 'ambiguous-write');
    const numericAck = value === 0 && setpoint?.ack === true
        && (setpoint.q === undefined || setpoint.q === 0) && Number(setpoint.ts) > completedAt;
    const validReceipt = receipt => receipt?.kind === 'write-only-modbus-reset'
        && Number.isFinite(receipt.sequence) && receipt.startedAt >= record.commandAt
        && receipt.commandTs >= receipt.startedAt && receipt.ackTs > receipt.commandTs
        && receipt.ackTs <= Date.now() && Number.isFinite(receipt.transportCompletedAt)
        && receipt.transportCompletedAt >= receipt.startedAt && receipt.transportCompletedAt <= Date.now();
    const episode = resetStatus.episode, receipt = resetStatus.receipt;
    const resetAck = ['ready', 'pending'].includes(resetStatus.status)
        && validReceipt(episode) && validReceipt(receipt);
    if (resetStatus.status === 'pending' && !resetAck) {
        const old = evidence.zero;
        const times = samples.map(sample => Number(sample.state.ts));
        const observed = old?.observedTimes || old?.times;
        if (old && (old.proofKey !== 'numeric-zero' || old.commandAt !== record.commandAt
            || old.completedAt !== completedAt || old.sinkId !== record.sinkId
            || times.some((ts, p) => ts < observed[p] || ts - observed[p] > 30000))) evidence.zero = null;
        else if (old) old.observedTimes = times;
        return diagnostic('waiting', resetStatus.reason || 'zero-write-pending');
    }
    if (!numericAck && !resetAck) return resetPlateau(resetStatus.reason || 'zero-command-receipt-missing');
    const proofKey = resetAck ? `reset-episode:${episode.sequence}:${episode.ackTs}` : 'numeric-zero';
    const initialBoundary = Math.max(completedAt, resetAck ? Math.max(episode.ackTs, episode.transportCompletedAt) : completedAt);
    const latestBoundary = resetAck ? Math.max(initialBoundary, receipt.ackTs, receipt.transportCompletedAt) : initialBoundary;
    const times = samples.map(sample => Number(sample.state.ts)), at = Math.min(...times);
    let plateau = evidence.zero;
    let restartReason = '';
    const observedTimes = plateau?.observedTimes || plateau?.times;
    if (plateau && (plateau.commandAt !== record.commandAt || plateau.completedAt !== completedAt
        || plateau.sinkId !== record.sinkId || plateau.proofKey !== proofKey
        || times.some((ts, p) => ts < observedTimes[p])
        || times.some((ts, p) => ts - observedTimes[p] > 30000))) {
        restartReason = times.some((ts, p) => ts < observedTimes[p]) ? 'phase-time-regressed'
            : times.some((ts, p) => ts - observedTimes[p] > 30000) ? 'phase-sample-gap' : 'zero-episode-changed';
        evidence.zero = null;
        plateau = null;
    }
    // Observe every phase advance, including partial triplets and suspended
    // refreshes. Count only complete independently advanced triplets below.
    if (plateau) plateau.observedTimes = times;
    // A repeat can temporarily hide the latest reset or precede the next
    // independent power samples. Suspend proof, retaining only this same
    // episode's previous plateau. Neither condition is an electrical failure.
    if (resetAck && resetStatus.status !== 'ready') return diagnostic('waiting', resetStatus.reason || 'zero-repeat-pending');
    if (times.some(ts => ts <= latestBoundary)) return diagnostic('waiting', 'post-receipt-samples-missing');
    if (!plateau) {
        plateau = {commandAt: record.commandAt, completedAt, sinkId: record.sinkId, proofKey,
            episode: resetAck ? {...episode} : null, receipt: resetAck ? {...receipt} : null,
            firstAt: at, lastAt: at, times, observedTimes: times, count: 1, restartReason};
        evidence.zero = plateau;
    } else if (times.every((ts, p) => ts > plateau.times[p])) {
        plateau.lastAt = at; plateau.times = times; plateau.count++;
    }
    plateau.receipt = resetAck ? {...receipt} : null;
    if (plateau.count < 3 || plateau.lastAt - plateau.firstAt < holdMs
        || Date.now() - initialBoundary < holdMs) return diagnostic('collecting', 'electrical-plateau-in-progress');
    diagnostic('ready', 'electrical-plateau-complete');
    return true;
}

function refreshHeaterReservation(name, ids, stageW) {
    const record = heaterReservationRecord(name, ids, stageW);
    const base = `${CFG.root}.Devices.${name}`;
    const sameMapping = record.ids.every((id, p) => id === ids[p]) && record.sinkId === heaterConfiguredSink(name);
    const samples = record.ids.map(id => ({state: getState(id), value: validDhwOutputNumber(id, 120000)}));
    const confirm = getState(`${base}.ConfirmPhysicalStop`);
    if (confirm?.val === true && confirm.ack === false) {
        const accepted = nativeConfig.globalWriteEnabled === false
            && getState(`${CFG.root}.System.RealOutputsEnabled`)?.val === false && sameMapping
            && Number(confirm.ts) > Number(record.zeroWriteAt) && Number(confirm.ts) <= Date.now() + 1000
            && (confirm.q === undefined || Number(confirm.q) === 0)
            && samples.every(sample => sample.value === 0 && sample.state?.ack === true
                && Number(sample.state?.ts) > Number(record.zeroWriteAt))
            && record.commandW.every(watts => watts === 0) && Number(record.zeroWriteAt) > 0
            && Number(record.zeroWriteAt) >= record.commandAt;
        if (accepted) { record.highW = [0, 0, 0]; record.seenAt = [0, 0, 0]; }
        write(`${base}.ConfirmPhysicalStop`, false);
        publishHeaterReservation(name, record, accepted
            ? 'Physischer Stillstand durch Benutzer bestaetigt; frische Nullmessung geprueft'
            : 'Bestaetigung abgelehnt: Hauptfreigabe AUS, unveraenderte Zuordnung und frische echte Nullmessung erforderlich');
        return record;
    }
    if (!sameMapping && record.highW.some(watts => watts > 0)) {
        heaterReservationEvidence.delete(name);
        record.zeroProofStatus = {state: 'blocked', reason: 'mapping-changed', count: 0, durationMs: 0};
        publishHeaterReservation(name, record, 'Alte Messwertzuordnung noch nicht physisch freigegeben');
        return record;
    }
    if (record.highW.some(watts => watts > 0)
        && heaterConfirmedZeroPlateau(name, record, samples, sameMapping)) {
        const proof = heaterReservationEvidence.get(name).zero;
        record.lastReleaseProof = {kind: proof.receipt
            ? 'write-only-zero-receipt-and-electrical-plateau' : 'fresh-zero-setpoint-ack-and-electrical-plateau', at: Date.now(),
            commandReceipt: proof.receipt, zeroEpisode: proof.episode,
            zeroWriteAt: record.zeroWriteAt, setpointTs: getState(record.sinkId).ts,
            firstSampleAt: proof.firstAt, lastSampleAt: proof.lastAt, count: proof.count, phaseTimes: proof.times};
        record.highW = [0, 0, 0]; record.seenAt = [0, 0, 0];
        heaterReservationEvidence.delete(name);
        publishHeaterReservation(name, record,
            proof.receipt ? 'Reserve freigegeben: zugeordneter Write-only-Nullbefehlsreset und wiederholter elektrischer Stillstand aller Phasen'
                : 'Reserve freigegeben: frische bestaetigte Null-Sollrueckmeldung und wiederholter elektrischer Stillstand aller Phasen');
        return record;
    }
    for (const p of [0, 1, 2]) {
        const boundedPlateau = heaterPositivePlateau(name, record, p, samples[p]);
        const value = samples[p].value, ts = Number(samples[p].state?.ts);
        if (value === null || value < 0 || !Number.isFinite(ts) || samples[p].state?.ack !== true
            || (samples[p].state.q !== undefined && samples[p].state.q !== 0)) continue;
        const previouslySeenAt = record.seenAt[p];
        // Use the phase's rise, not a later stop: a delayed sample can prove
        // full effect between the positive command and its subsequent zero.
        if (record.highW[p] > 0 && ts > record.riseAt[p] && (value >= record.highW[p] || boundedPlateau)) {
            record.seenAt[p] = Math.max(previouslySeenAt, ts);
            record.effectEvidence[p] = {kind: boundedPlateau ? 'stable-bounded-underresponse' : 'full-measured-effect',
                at: ts, measuredW: value, reservedW: record.highW[p], riseAt: record.riseAt[p]};
        }
        // A pre-effect zero is never proof that a previously queued rise was
        // cancelled. First witness that rise, then a later physical reduction.
        if (record.commandW[p] < record.highW[p] && previouslySeenAt > 0
            && ts > previouslySeenAt && ts >= record.commandAt && value <= record.commandW[p]
            && (record.commandW.some(watts => watts > 0)
                || (Number(record.zeroWriteAt) > 0 && Number(record.zeroWriteAt) >= record.commandAt
                    && ts > Number(record.zeroWriteAt)))) {
            record.highW[p] = record.commandW[p];
            record.seenAt[p] = record.highW[p] > 0 ? ts : 0;
        }
    }
    publishHeaterReservation(name, record);
    return record;
}

function reserveHeaterCommand(name, commandW, ids, stageW) {
    const record = refreshHeaterReservation(name, ids, stageW);
    const mappingChanged = !record.ids.every((id, p) => id === ids[p])
        || record.sinkId !== heaterConfiguredSink(name);
    if (commandW > 0 && record.highW.some(watts => watts > 0)
        && mappingChanged) return false;
    const phases = heaterCommandPhases(commandW, stageW);
    if (record.highW.every(watts => watts === 0)) {
        record.ids = [...ids]; record.sinkId = heaterConfiguredSink(name);
    }
    for (const p of [0, 1, 2]) {
        // A new rise after an intervening reduction needs its own physical
        // proof, even when it does not exceed the older phase highwater.
        if (phases[p] > record.commandW[p]) {
            record.seenAt[p] = 0; record.effectEvidence[p] = null; record.riseAt[p] = Date.now();
        }
        record.highW[p] = Math.max(record.highW[p], phases[p]);
    }
    const changed = phases.some((watts, p) => watts !== record.commandW[p]);
    if (changed || mappingChanged) heaterReservationEvidence.delete(name);
    // Invalidate explicitly: two different commands can share a millisecond.
    if (changed || phases.some(watts => watts > 0) || mappingChanged)
        record.zeroWriteAt = 0;
    if (changed) record.commandAt = Date.now();
    record.commandW = phases;
    publishHeaterReservation(name, record);
    return true;
}

function restoreHeaterReservation(name, previous) {
    const record = JSON.parse(previous);
    heaterReservationRecords.set(name, record);
    publishHeaterReservation(name, record);
}

function heaterZeroWriteCompleted(name, ids, stageW, writtenSinkId = heaterConfiguredSink(name)) {
    const record = heaterReservationRecord(name, ids, stageW);
    if (record.commandW.some(watts => watts > 0)
        || !record.ids.every((id, p) => id === ids[p]) || record.sinkId !== heaterConfiguredSink(name)
        || record.sinkId !== writtenSinkId) return;
    // Repeating the same completed zero must not keep moving the boundary
    // ahead of physical samples. This is transport proof, never a device ACK.
    if (!(Number(record.zeroWriteAt) > 0 && Number(record.zeroWriteAt) >= record.commandAt
        && Number(record.zeroWriteAt) <= Date.now())) record.zeroWriteAt = Date.now();
    publishHeaterReservation(name, record);
}

function heaterReservationPending(name, ids, stageW) {
    return heaterReservationRecord(name, ids, stageW).highW.some(watts => watts > 0);
}

function initializeDhwOutputOwnership() {
    if (dhwOwnershipInitialized) return;
    dhwOwnershipInitialized = true;
    const base = `${CFG.root}.Devices.MyPV_DHW`;
    const previousCommandW = Number(getState(`${base}.OutputCommand_W`)?.val);
    const previousWriteAt = Number(getState(`${base}.OutputLastWrite`)?.val);
    const persistedOwnership = getState(`${base}.OutputOwned`)?.val === true;
    // Upgrade fallback for versions without OutputOwned. Actual heater power
    // alone is never proof of EMS ownership; it can belong to the old script.
    const legacyOwnership = getState(`${base}.OutputActive`)?.val === true
        && Number.isFinite(previousCommandW) && previousCommandW > 0 && previousWriteAt > 0;
    const reservation = heaterReservationRecord('MyPV_DHW', CFG.dp.myPvDhwOutputW || [], 3000);
    if (persistedOwnership || legacyOwnership || reservation.highW.some(watts => watts > 0)) {
        dhwOutputWasActive = true;
        dhwLastCommandW = Number.isFinite(previousCommandW)
            ? Math.max(0, Math.min(9000, previousCommandW)) : 0;
        dhwLastCommandAt = Number.isFinite(previousWriteAt) ? Math.max(0, previousWriteAt) : 0;
        dhwOwnedSetpointId = String(getState(`${base}.OutputSetpointId`)?.val || reservation.sinkId || CFG.dp.myPvDhwSetpoint || '');
    }
}

function writeDhwSetpoint(commandW) {
    if (commandW > 0 && nativeConfig.par14aAccountingMode !== undefined
        && nativeConfig.par14aAccountingMode !== 'legacyGross') {
        const group = typeof gridGroupCommandCheck === 'function'
            ? gridGroupCommandCheck('MyPV_DHW', commandW) : {allowed: false, reason: 'Gruppenbilanzpruefung fehlt'};
        if (!group.allowed) return false;
    }
    const outputIds = [...(CFG.dp.myPvDhwOutputW || [])];
    const previous = JSON.stringify(heaterReservationRecord('MyPV_DHW', CFG.dp.myPvDhwOutputW || [], 3000));
    const wasActive = dhwOutputWasActive;
    const priorSink = dhwOwnedSetpointId;
    if (commandW > 0 && priorSink && priorSink !== CFG.dp.myPvDhwSetpoint && hasOwnedDhwOutput()) return false;
    if (!reserveHeaterCommand('MyPV_DHW', commandW, CFG.dp.myPvDhwOutputW || [], 3000)) return false;
    if (commandW > 0) {
        dhwOwnedSetpointId = CFG.dp.myPvDhwSetpoint;
        dhwOutputWasActive = true;
        write(`${CFG.root}.Devices.MyPV_DHW.OutputOwned`, true);
        write(`${CFG.root}.Devices.MyPV_DHW.OutputSetpointId`, dhwOwnedSetpointId);
    }
    const generation = ++dhwWriteGeneration;
    const writtenSinkId = commandW === 0 ? dhwOwnedSetpointId || CFG.dp.myPvDhwSetpoint : CFG.dp.myPvDhwSetpoint;
    const accepted = writeForeignState(writtenSinkId, commandW, (error, completion) => {
        if (generation !== dhwWriteGeneration) return;
        if (error) {
            // A failed transport does not prove that the actuator received
            // nothing. Retain ownership until a subsequent zero is confirmed.
            dhwLastWriteFailure = String(error.message || error);
            dhwOutputWasActive = true;
            dhwStopPending = false;
            dhwOutputStatus(false, dhwLastCommandW,
                `Ausgangsschreibfehler: ${dhwLastWriteFailure}; sicherer Stopp erforderlich`);
        } else {
            dhwLastWriteFailure = '';
            // The adapter may replace an obsolete queued increase with a
            // smaller command that passed every current guard. Reflect the
            // actual transport, never the rejected larger request. Keep the
            // existing high-water reservation until independent phase proof.
            if (Number.isFinite(completion?.value) && completion.value > 0
                && completion.value < commandW) {
                dhwLastCommandW = completion.value;
                dhwLastCommandAt = Date.now();
                dhwOutputStatus(true, completion.value,
                    `Budget waehrend Schreibwartezeit reduziert: ${commandW} -> ${completion.value} W; neu geprueft`, true);
            }
            if (commandW === 0) {
                heaterZeroWriteCompleted('MyPV_DHW', outputIds, 3000, writtenSinkId);
                dhwOutputWasActive = false;
                dhwStopPending = false;
                dhwOutputStatus(false, 0,
                    getState(`${CFG.root}.Devices.MyPV_DHW.OutputStatus`)?.val || 'Abschaltbefehl ausgefuehrt');
            }
        }
    });
    if (!accepted) {
        restoreHeaterReservation('MyPV_DHW', previous);
        dhwOutputWasActive = wasActive;
        dhwOwnedSetpointId = priorSink;
        write(`${CFG.root}.Devices.MyPV_DHW.OutputOwned`, hasOwnedDhwOutput());
    }
    return accepted;
}

function dhwCombinedProductionState() {
    const selected = [0, 1, 2].filter(wb =>
        Boolean(getState(`${CFG.root}.Devices.Wallbox${wb}.Present`)?.val)
        && Boolean(getState(`${CFG.root}.Devices.Wallbox${wb}.ControlEnabled`)?.val));
    if (!selected.length) return {requested: false, allowed: false, reason: ''};
    const alphaScope = nativeConfig.multiWallboxAlphaArmed === true && selected.length > 1;
    const scopeConfirmed = selected.length === 1 || alphaScope;
    const allWallboxesArmed = selected.every(wb => nativeConfig[`wb${wb}ProductionArmed`] === true);
    const allowed = scopeConfirmed && allWallboxesArmed
        && Boolean(getState(`${CFG.root}.Config.DHWParallelDistributionEnabled`)?.val)
        && nativeConfig.combinedProductionArmed === true;
    let reason = '';
    if (!scopeConfirmed) reason = 'mehrere Wallboxen erfordern die ALPHA-Mehrgeraetefreigabe';
    else if (!allWallboxesArmed) reason = 'nicht alle freigegebenen Wallboxen sind einzeln bestaetigt';
    else if (nativeConfig.combinedProductionArmed !== true) reason = 'Kombinationstest nicht bestaetigt';
    else if (!Boolean(getState(`${CFG.root}.Config.DHWParallelDistributionEnabled`)?.val))
        reason = 'gemeinsame Verteilung in Konfiguration deaktiviert';
    return {requested: true, allowed, reason};
}

function dhwOutputStatus(active, commandW, status, wrote = false) {
    const base = `${CFG.root}.Devices.MyPV_DHW`;
    // Match the wallbox driver's ownership contract. A zero command or idle
    // electrical output does not release a pending stop/reservation. Using
    // activity here but ownership there manufactured a mode edge each tick.
    const dhwOwned = active || hasOwnedDhwOutput();
    write(`${base}.OutputActive`, active);
    write(`${base}.OutputOwned`, hasOwnedDhwOutput());
    write(`${base}.OutputCommand_W`, Math.round(commandW));
    write(`${base}.OutputStatus`, status);
    if (wrote) write(`${base}.OutputLastWrite`, Date.now());
    const wallboxOwned = [0, 1, 2].some(wb =>
        getState(`${CFG.root}.Devices.Wallbox${wb}.OutputOwned`)?.val === true);
    const extensions = ['Battery', 'MyPV_Heating', 'HeatPump'].some(name =>
        getState(`${CFG.root}.Devices.${name}.OutputOwned`)?.val === true
        || getState(`${CFG.root}.Devices.${name}.OutputActive`)?.val === true);
    write(`${CFG.root}.System.NoActuation`, !hasOwnedDhwOutput() && !wallboxOwned && !extensions);
    const alpha = nativeConfig.multiWallboxAlphaArmed === true;
    write(`${CFG.root}.Control.Mode`, extensions ? 'ALPHA_ENERGY_COORDINATED' : alpha
        ? dhwOwned && wallboxOwned ? 'ALPHA_WALLBOX_DHW'
            : dhwOwned ? 'ALPHA_DHW' : wallboxOwned ? 'ALPHA_WALLBOX' : 'ALPHA_READY'
        : dhwOwned && wallboxOwned ? 'WALLBOX_DHW_COMBINED'
            : dhwOwned ? 'DHW_PRODUCTION' : wallboxOwned ? 'WALLBOX_SINGLE_TEST' : 'SIMULATION');
}

function dhwSafeStop(reason) {
    initializeDhwOutputOwnership();
    if (dhwStopPending) {
        dhwOutputStatus(false, 0, `Abschaltung laeuft: ${reason}`);
        return;
    }
    if (dhwOutputWasActive && (dhwOwnedSetpointId || CFG.dp.myPvDhwSetpoint)) {
        const previousCommandW = dhwLastCommandW;
        dhwLastCommandW = 0;
        dhwOutputWasActive = false;
        dhwStopPending = true;
        const accepted = writeDhwSetpoint(0);
        if (!accepted) {
            dhwLastCommandW = previousCommandW;
            dhwOutputWasActive = true;
            dhwStopPending = false;
            dhwOutputStatus(false, dhwLastCommandW, `Abschaltbefehl blockiert: ${reason}`);
            return;
        }
        // Never invent a zero measured power: the heater can still be ramping
        // down, and a wallbox must wait for that real load to disappear.
        dhwLastCommandW = 0;
        dhwLastCommandAt = 0;
        dhwOutputWasActive = false;
        dhwOutputStatus(false, 0, `${accepted.coalesced ? 'Vorheriger Nulltransport abgeschlossen; Befehlsreset noch offen' : 'Abschaltbefehl gesendet'}: ${reason}`,
            accepted.coalesced !== true);
    } else dhwOutputStatus(false, 0, `Gesperrt: ${reason}`);
}

function hasOwnedDhwOutput() {
    initializeDhwOutputOwnership();
    return dhwOutputWasActive || dhwStopPending
        || heaterReservationPending('MyPV_DHW', CFG.dp.myPvDhwOutputW || [], 3000);
}

function stopDhwOutput(reason = 'Adapter wird beendet') {
    dhwSafeStop(reason);
}

function validDhwOutputNumber(id, maximumAgeMs = CFG.dataMaxAgeMs) {
    if (!id || !existsState(id)) return null;
    const state = getState(id);
    if (!state || state.val === null || state.val === undefined
        || !['number', 'string'].includes(typeof state.val)
        || (typeof state.val === 'string' && !state.val.trim())
        || state.ack === false || (state.q !== undefined && Number(state.q) !== 0)) return null;
    const value = Number(state?.val);
    const ageMs = Date.now() - Number(state.ts || 0);
    if (!Number.isFinite(value) || !(Number(state.ts) > 0) || ageMs < 0 || ageMs > maximumAgeMs) return null;
    return value;
}

function dhwHouseConnectionProtectionReason() {
    if (!CFG.dp.haCritical) return '';
    const state = getState(CFG.dp.haCritical);
    // This is a retained protection status, not periodic telemetry: an old
    // acknowledged inactive value remains usable, but unknown never grants heat.
    if (!state || state.ack !== true || (state.q !== undefined && Number(state.q) !== 0)
        || ![false, 0, '0'].includes(state.val))
        return 'Hausanschlussschutz aktiv oder Quelle fehlt/ungueltig';
    return '';
}

function phaseLimitedDhwPower(requestedW) {
    let otherPendingW = [0, 0, 0];
    if (typeof coordinatedEnergyEnabled === 'function' && coordinatedEnergyEnabled()) {
        if (typeof coordinatedPhaseReservations !== 'function') return 0;
        const reservation = coordinatedPhaseReservations('MyPV_DHW');
        if (!reservation.valid || !Array.isArray(reservation.otherW) || reservation.otherW.length !== 3
            || reservation.otherW.some(value => !Number.isFinite(value) || value < 0)) return 0;
        otherPendingW = reservation.otherW;
    }
    const currentIds = CFG.dp.myPvDhwHaCurrentA || [];
    const outputIds = CFG.dp.myPvDhwOutputW || [];
    const importIds = CFG.dp.haPhaseImportW || [];
    const exportIds = CFG.dp.haPhaseExportW || [];
    const directionalIds = [...importIds, ...exportIds];
    const directionalConfigured = directionalIds.some(Boolean);
    const directionalComplete = importIds.length === 3 && exportIds.length === 3
        && directionalIds.every(Boolean);
    if (outputIds.length !== 3 || (directionalConfigured && !directionalComplete)
        || (!directionalConfigured && currentIds.length !== 3)) return 0;
    const legacyConnectionLimitA = readNumber(
        `${CFG.root}.Config.DHWHouseConnectionLimit_A`, 50);
    const connectionLimitA = Math.max(1, readNumber(
        `${CFG.root}.Config.HouseConnectionWorkingLimit_A`, legacyConnectionLimitA));
    const allowed = [0, 1, 2].map(index => {
        let measuredA;
        if (directionalConfigured) {
            const importW = validDhwOutputNumber(importIds[index], SMA_GRID_MAX_AGE_MS);
            const exportW = validDhwOutputNumber(exportIds[index], SMA_GRID_MAX_AGE_MS);
            measuredA = gridConstraints.netImportCurrentA(importW, exportW);
        } else measuredA = validDhwOutputNumber(currentIds[index], SMA_GRID_MAX_AGE_MS);
        const actualW = validDhwOutputNumber(outputIds[index]);
        if (measuredA === null || actualW === null) return null;
        // Negative headroom must reduce a running element, not merely inhibit
        // another increase while it continues contributing to the overload.
        const freeA = connectionLimitA - measuredA - otherPendingW[index] / 230;
        return Math.max(0, Math.min(3000, actualW + freeA * 230));
    });
    if (allowed.some(value => value === null)) return 0;

    const now = Date.now();
    if (requestedW > 3000 && allowed[1] < 3000) dhwStage2LockUntil = now + 30000;
    if (requestedW > 6000 && allowed[2] < 3000) dhwStage3LockUntil = now + 30000;
    let resultW = Math.min(requestedW, allowed[0]);
    if (requestedW > 3000 && allowed[1] >= 3000 && now >= dhwStage2LockUntil) {
        resultW = Math.max(resultW, Math.min(requestedW, 3000 + allowed[0]));
    }
    if (requestedW > 6000 && allowed[1] >= 3000 && allowed[2] >= 3000
        && now >= dhwStage2LockUntil && now >= dhwStage3LockUntil) {
        resultW = Math.max(resultW, Math.min(requestedW, 6000 + allowed[0]));
    }
    return Math.max(0, Math.floor(resultW));
}

function mirrorDhwActualPower() {
    const values = (CFG.dp.myPvDhwOutputW || []).map(id => validDhwOutputNumber(id));
    if (values.length !== 3 || values.some(value => value === null)) return null;
    const totalW = Math.max(0, values.reduce((sumW, valueW) => sumW + valueW, 0));
    write(`${CFG.root}.Actual.MyPV_DHW_W`, Math.round(totalW));
    if (CFG.dp.myPvDhwActualMirror) writeForeignState(CFG.dp.myPvDhwActualMirror, Math.round(totalW));
    return totalW;
}

function directGridPowerW() {
    const pair = gridMeasurement.read(getState, CFG.dp.gridImport, CFG.dp.gridExport, Date.now(),
        nativeConfig.gridPairTimestampMode || 'publication');
    return pair.valid ? Math.round(pair.gridW) : null;
}

function adaptiveDhwStepW(errorW, maximumStepW, deadbandW,
    fastIncreaseMaximumW = maximumStepW) {
    const deviationW = Math.abs(errorW);
    if (deviationW <= deadbandW) return 0;
    if (errorW < -deadbandW && fastIncreaseMaximumW > maximumStepW)
        return Math.min(fastIncreaseMaximumW, deviationW);
    if (deviationW <= 500) return Math.min(maximumStepW, 200);
    if (deviationW <= 1500) return Math.min(maximumStepW, 500);
    return maximumStepW;
}

function limitedDhwCommand(simulatedW, lastCommandW, allocationCapW, stepW, desiredW) {
    if (simulatedW <= 0) return 0;
    if (lastCommandW > allocationCapW) return Math.round(allocationCapW);
    // Import and reduced budgets must be relieved immediately. Only increases
    // are ramped; ramping a reduction lets the EHZ compete with the wallbox.
    if (desiredW < lastCommandW) return Math.max(0, Math.round(Math.min(allocationCapW, desiredW)));
    if (stepW === 0) return Math.round(lastCommandW);
    const upperW = Math.min(allocationCapW, lastCommandW + stepW);
    return Math.round(Math.max(0, Math.min(upperW, desiredW)));
}

function updateDhwProductionOutput() {
    initializeDhwOutputOwnership();
    refreshHeaterReservation('MyPV_DHW', CFG.dp.myPvDhwOutputW || [], 3000);
    const r = CFG.root;
    const globalEnabled = Boolean(getState(`${r}.System.RealOutputsEnabled`)?.val);
    const present = Boolean(getState(`${r}.Devices.MyPV_DHW.Present`)?.val);
    const controlEnabled = Boolean(getState(`${r}.Devices.MyPV_DHW.ControlEnabled`)?.val);
    if (!globalEnabled) return dhwSafeStop('globale Schreibfreigabe aus');
    if (!present) return dhwSafeStop('Trinkwasser-EHZ nicht vorhanden');
    if (!controlEnabled) return dhwSafeStop('EHZ-Steuerfreigabe aus');
    if (dhwLastWriteFailure) return dhwSafeStop(`Ausgangsschreibfehler: ${dhwLastWriteFailure}`);
    if (dhwStopPending) return dhwSafeStop('vorheriger Abschaltbefehl noch offen');
    const combined = dhwCombinedProductionState();
    if (combined.requested && !combined.allowed)
        return dhwSafeStop(`gemeinsame Produktion gesperrt: ${combined.reason}`);
    if (!CFG.dp.myPvDhwSetpoint) return dhwSafeStop('kein Sollwert-Datenpunkt konfiguriert');
    const emergencyMode = typeof heaterEmergencyOutputMode === 'function'
        ? heaterEmergencyOutputMode('MyPV_DHW') : 'normal';
    if (emergencyMode === 'blocked') return dhwSafeStop('Keine aktuelle Notbetriebsfreigabe');
    if (emergencyMode !== 'emergency' && !Boolean(getState(`${r}.System.DataValid`)?.val))
        return dhwSafeStop('EMS-Eingangsdaten ungueltig');
    if (!Boolean(getState(`${r}.Control.Valid`)?.val)) return dhwSafeStop('Echtzeitregler ungueltig');
    // Grid-operator limits can change between allocator runs. Recheck them at
    // the physical output, including a wallbox physically held at minimum
    // current even when its allocator target is temporarily zero.
    const consumptionLimit = currentConsumptionLimit();
    if (!consumptionLimit.valid) return dhwSafeStop(consumptionLimit.reason);
    let consumptionCapW = consumptionLimit.budgetW === null ? Infinity
        : Math.max(0, Number(consumptionLimit.budgetW));
    if (consumptionLimit.groupNet) {
        const group = typeof gridGroupDeviceLimit === 'function'
            ? gridGroupDeviceLimit('MyPV_DHW', consumptionLimit) : {valid: false, reason: 'Gruppenbilanzpruefung fehlt'};
        if (!group.valid) return dhwSafeStop(group.reason);
        consumptionCapW = group.maximumW === null ? Infinity : Math.max(0, group.maximumW);
    }
    if (!Number.isFinite(consumptionCapW) && consumptionCapW !== Infinity)
        return dhwSafeStop('gemeinsames Netzbetreiberbudget ungueltig');
    if (consumptionCapW !== Infinity && !consumptionLimit.groupNet) {
        const coordinated = typeof coordinatedEnergyEnabled === 'function' && coordinatedEnergyEnabled();
        if (coordinated && typeof coordinatedConsumptionLoads === 'function') {
            const loads = coordinatedConsumptionLoads();
            if (!loads.valid) return dhwSafeStop('Gemeinsame Verbrauchermessung fuer Netzbetreiberbudget fehlt');
            consumptionCapW = Math.max(0, consumptionCapW - Math.max(0, loads.totalW - loads.dhwW));
        } else {
        const measurementAgeS = Number(nativeConfig.wallboxMeasurementMaxAgeS ?? 30);
        const wallboxMaxAgeMs = (Number.isFinite(measurementAgeS)
            ? Math.max(5, measurementAgeS) : 30) * 1000;
        for (const wb of [0, 1, 2]) {
            const prefix = `${r}.Devices.Wallbox${wb}`;
            if (![`${prefix}.Present`, `${prefix}.OutputOwned`, `${prefix}.OutputActive`]
                .some(id => getState(id)?.val === true)) continue;
            const wallboxKW = validDhwOutputNumber(CFG.dp.wallboxesKW?.[wb], wallboxMaxAgeMs);
            if (wallboxKW === null || wallboxKW < 0)
                return dhwSafeStop(`Wallbox ${wb}: Leistung fuer gemeinsames Netzbetreiberbudget fehlt/veraltet`);
            consumptionCapW = Math.max(0, consumptionCapW - wallboxKW * 1000);
        }
        }
    }
    const systemLastUpdate = Number(getState(`${r}.System.LastUpdate`)?.val) || 0;
    const controlLastUpdate = Number(getState(`${r}.Control.LastUpdate`)?.val) || 0;
    if (Date.now() - systemLastUpdate > 30000) return dhwSafeStop('EMS-Aktualisierung veraltet');
    if (Date.now() - controlLastUpdate > 10000) return dhwSafeStop('Regler-Aktualisierung veraltet');
    const protectionReason = dhwHouseConnectionProtectionReason();
    if (protectionReason) return dhwSafeStop(protectionReason);
    const connection = getState(CFG.dp.myPvDhwConnection);
    if (![true, 1, '1'].includes(connection?.val) || connection.ack === false
        || (connection.q !== undefined && Number(connection.q) !== 0)) return dhwSafeStop('AC THOR offline/Verbindungsstatus ungueltig');
    // Reevaluate the measured temperature protection on every productive tick,
    // not only when the slower simulation happens to refresh its derived cap.
    if (typeof evaluateDhwSimulation === 'function') evaluateDhwSimulation();
    if (!Boolean(getState(`${r}.Devices.MyPV_DHW.Release`)?.val)) return dhwSafeStop('Temperaturfreigabe aus');

    const actualW = mirrorDhwActualPower();
    if (actualW === null) return dhwSafeStop('Ausgangsleistung fehlt oder ist veraltet');
    const gridW = directGridPowerW();
    if (gridW === null) return dhwSafeStop('direkte NVP-Leistung fehlt oder ist veraltet');

    const tankMaxAgeMs = Math.max(5, readNumber(
        `${r}.Config.DHWTemperatureMaxAge_min`, 60)) * 60 * 1000;
    const temperatures = CFG.dp.dhwTemps.map(id => validDhwOutputNumber(id, tankMaxAgeMs));
    const outletC = validDhwOutputNumber(CFG.dp.myPvDhwOutletTemp);
    if (temperatures.length !== 4 || [...temperatures, outletC]
        .some(value => !Number.isFinite(value) || value < 0 || value > 100)) {
        return dhwSafeStop('Temperaturwert fehlt, ist veraltet oder unplausibel (0–100 °C)');
    }
    const topLimitC = readNumber(`${r}.Config.DHWControllerTopEmergencyStop_C`, 82);
    if (Math.max(...temperatures) >= topLimitC) return dhwSafeStop('obere Temperaturgrenze erreicht');

    const simulatedW = Math.max(0, readNumber(`${r}.Control.Targets.MyPV_DHW_W`, 0));
    const temperatureLimitW = Math.max(0,
        readNumber(`${r}.Devices.MyPV_DHW.TemperaturePowerLimit_W`, 0));
    const commissioningMaxW = Math.max(0, Math.min(9000,
        readNumber(`${r}.Config.DHWCommissioningMaxPower_W`, 1000)));
    const releaseCapW = phaseLimitedDhwPower(Math.min(temperatureLimitW, commissioningMaxW));
    const allocationCapW = Math.min(releaseCapW, simulatedW, consumptionCapW);
    const maxStepW = Math.max(100, readNumber(`${r}.Config.DHWMaxStep_W`, 1000));
    const fastIncreaseMaxStepW = Math.max(maxStepW,
        readNumber(`${r}.Config.DHWFastIncreaseMaxStep_W`, 3000));
    const targetGridW = readNumber(`${r}.Control.TargetGridPower_W`, -100);
    const deadbandW = Math.max(0, readNumber(`${r}.Control.Deadband_W`, 100));
    const gridErrorW = gridW - targetGridW;
    const fineRegulation = emergencyMode !== 'emergency' && (typeof heaterUsesGridFeedback !== 'function'
        || heaterUsesGridFeedback('MyPV_DHW'));
    const actuatorDifferenceW = actualW - dhwLastCommandW;
    const settleToleranceW = Math.max(50,
        readNumber(`${r}.Config.DHWSettleTolerance_W`, 300));
    const settleTimeoutMs = Math.max(5,
        readNumber(`${r}.Config.DHWSettleTimeout_s`, 15)) * 1000;
    const commandAgeMs = dhwLastCommandAt > 0 ? Date.now() - dhwLastCommandAt : settleTimeoutMs;
    const actuatorSettled = Math.abs(actuatorDifferenceW) <= settleToleranceW;
    const timedOut = commandAgeMs >= settleTimeoutMs;
    const stablePositiveDeviation = stableDhwPositiveDeviation(actualW, dhwLastCommandW,
        dhwLastCommandAt, allocationCapW, settleToleranceW, settleTimeoutMs);
    // Once the AC THOR has reached its previous command, residual export can be
    // absorbed in one larger feedback-based step. An unsettled actuator keeps
    // the conservative normal ramp so commands cannot wind up.
    const stepW = adaptiveDhwStepW(gridErrorW, maxStepW, deadbandW,
        actuatorSettled ? fastIncreaseMaxStepW : maxStepW);
    let desiredW = dhwLastCommandW;
    let reason = `Totband: NVP ${gridW} W`;

    if (simulatedW <= 0) {
        desiredW = 0;
        reason = 'Fahrplan-/EMS-Freigabe ohne Leistungsbudget';
        const minimumW = getState(`${r}.Devices.MyPV_DHW.MinimumAdmissionPower_W`)?.val;
        const availableW = Math.max(0, actualW - gridErrorW);
        if (fineRegulation && getState(`${r}.Devices.MyPV_DHW.TemperatureValid`)?.val === true
            && typeof minimumW === 'number' && Number.isFinite(minimumW) && minimumW > 0
            && gridErrorW < -deadbandW && availableW < minimumW) {
            reason = `Ueberschuss ${Math.round(availableW)} W unter Schichtungsminimum ${minimumW} W; kein Heizstart`;
        }
    } else if (!fineRegulation) {
        // With battery fine regulation, another EHZ fine leader or deliberate
        // cheap-energy import, this actuator follows only the central budget.
        // A second NVP loop would otherwise cancel the intentional allocation.
        desiredW = actuatorSettled || allocationCapW < dhwLastCommandW
            ? allocationCapW : dhwLastCommandW;
        reason = emergencyMode === 'emergency' ? `Notbetrieb: Leistungsbudget ${Math.round(allocationCapW)} W`
            : `Zentrales Leistungsbudget ${Math.round(allocationCapW)} W; kein eigener NVP-Regler`;
    } else if (gridErrorW > deadbandW) {
        // If a previous reduction is still pending, actual power can exceed
        // the last command. A positive grid error must never raise that command.
        desiredW = Math.min(dhwLastCommandW, Math.max(0, actualW - gridErrorW));
        reason = `Netzbezug: sofort reduzieren (${gridW} W am NVP)`;
    } else if (gridErrorW < -deadbandW) {
        if (actuatorSettled || stablePositiveDeviation) {
            desiredW = Math.min(allocationCapW, actualW - gridErrorW);
            reason = stablePositiveDeviation
                ? `Ueberschuss: stabile positive Leistungsabweichung ${Math.round(actuatorDifferenceW)} W; begrenzter Regelschritt, keine Stellbestaetigung`
                : `Ueberschuss: Aktor eingeregelt, erhoehen (${gridW} W am NVP)`;
        } else reason = `${timedOut ? 'AC THOR folgt Befehl nicht; keine weitere Erhoehung' : 'Warten auf AC THOR'}: Ist ${Math.round(actualW)} W / Befehl ${dhwLastCommandW} W`;
    }

    desiredW = Math.max(0, Math.min(allocationCapW, desiredW));
    // A reduced allocator/temperature/safety cap must win immediately. In
    // particular, the EHZ has to relinquish power before a wallbox step starts.
    const effectiveStepW = fineRegulation ? stepW : maxStepW;
    const rampedCommandW = limitedDhwCommand(
        simulatedW, dhwLastCommandW, allocationCapW, effectiveStepW, desiredW);
    // AC THOR staging is not monotonic per phase: e.g. a safe 6,030-W
    // endpoint does not make an intermediate 3,000-W L1-only step safe.
    // Check the actual ramp command's stage topology, not only its upper cap.
    const commandW = phaseLimitedDhwPower(rampedCommandW);
    if (commandW < rampedCommandW || releaseCapW < Math.min(temperatureLimitW, commissioningMaxW))
        reason += '; Hausanschluss-Phasengrenze begrenzt aktuelle Rampenstufe';
    const accepted = writeDhwSetpoint(commandW);
    if (!accepted) {
        return dhwSafeStop('Schreibzugriff vom Adapter blockiert');
    }
    if (commandW === 0 && dhwOutputWasActive) dhwStopPending = true;
    const commandChanged = commandW !== dhwLastCommandW;
    if (commandChanged || dhwLastCommandAt === 0) dhwLastCommandAt = Date.now();
    dhwLastCommandW = commandW;
    dhwOutputWasActive = commandW > 0;
    const predictedGridW = Math.round(gridW + commandW - actualW);
    write(`${r}.Devices.MyPV_DHW.DirectGridPower_W`, gridW);
    write(`${r}.Devices.MyPV_DHW.ActuatorSettled`, !commandChanged
        && Math.abs(actualW - commandW) <= settleToleranceW);
    write(`${r}.Devices.MyPV_DHW.ActuatorDifference_W`, Math.round(actualW - commandW));
    write(`${r}.Devices.MyPV_DHW.CommandAge_s`, commandChanged ? 0 : Math.round(commandAgeMs / 100) / 10);
    write(`${r}.Devices.MyPV_DHW.EffectiveStep_W`, effectiveStepW);
    write(`${r}.Devices.MyPV_DHW.ProductionRemainingError_W`, predictedGridW - targetGridW);
    write(`${r}.Devices.MyPV_DHW.ControlReason`, reason);
    dhwOutputStatus(commandW > 0, commandW,
        `PRODUKTIV${combined.allowed ? ' KOMBI/FEINREGLER' : ''}: ${commandW} W; ${reason}; Grenze ${commissioningMaxW} W`
            + (accepted.coalesced ? '; Befehlsreset noch offen; identischen Stellwert nicht erneut gesendet' : ''),
        accepted.coalesced !== true);
}



