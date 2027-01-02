'use strict';
const {SMA_GRID_MAX_AGE_MS} = require('./source-diagnostics');
const {houseConnectionSettings} = require('./native-mapping');
const grid = require('./grid-constraints');

// A device poll and the next allocation can arrive in either order. Keep
// the age evidence from the rejected allocation until both have recovered.
function wallboxPowerGapAllocation(o, d, mapping, now) {
    const state = o.state(`${o.adapter.namespace}.Control.ParallelWallboxAllocation_JSON`);
    const ttl = Math.max(10000, Number(o.adapter.config.slowCycleS || 5) * 2000);
    if (!state || state.ack !== true || state.q || !(state.ts > 0)
        || state.ts > now || now - state.ts > ttl || typeof state.val !== 'string'
        || state.val.length > 50000) return null;
    try {
        const a = JSON.parse(state.val);
        if (a.schema !== 1 || a.valid !== false || !Number.isFinite(a.timestamp)
            || a.timestamp <= 0 || a.timestamp > now || now - a.timestamp > ttl) return null;
        if (a.coordinatedBatteryTelemetryGap === true && a.coordinatedWallboxPowerGap !== true
            && a.budgetW === 0 && a.hardBudgetW === 0 && Array.isArray(a.allocations) && !a.allocations.length
            && Array.isArray(a.heldWallboxes) && a.heldWallboxes.includes(d.wb))
            return a;
        if (!o.parallelEnabled()) return null;
        const powerIds = a.coordinatedWallboxPowerGap === true
            ? [0, 1, 2].map(wb => mapping[`DP_WB${wb}_POWER`]).filter(Boolean)
            : [mapping[`DP_WB${d.wb}_POWER`]];
        const ageOnly = Array.isArray(a.sourceDiagnostics) && a.sourceDiagnostics.length > 0
            && a.sourceDiagnostics.every(s => typeof s.id === 'string' && powerIds.includes(s.id)
                && s.reason === 'source-stale' && s.ack === true && !s.q
                && Number.isFinite(s.ts) && s.ts > 0 && s.ts <= a.timestamp
                && Number.isFinite(s.maximumAgeMs) && s.maximumAgeMs > 0
                && a.timestamp - s.ts > s.maximumAgeMs);
        return ageOnly ? a : null;
    } catch { return null; }
}

// No cached timestamps are changed. A witnessed, established session may be
// held through lost communication while independent live protection remains
// valid. Old device values are historical evidence, never fresh measurements.
function telemetryBridge(output, d, mapping, proofs, {captureOnly = false, capturePending = false, pendingWitness = null} = {}) {
    const o = output, wb = d.wb, now = o.now(), age = o.measurementMaxAgeMs();
    const base = `Devices.Wallbox${wb}`;
    const priority = JSON.stringify([o.state(mapping.DP_WB_PRIORITY)?.val,
        o.adapter.config.wallboxPriority]);
    const phase = d.confirmedPhases;
    const mode = o.phaseControlMode(d);
    const response = d.response;
    const pending = d.pending;
    const uncertain = pendingWitness !== null;
    const possibleAmps = pendingWitness?.possibleAmps || [];
    const reserveA = uncertain ? Math.max(d.lastA, pending?.amps || 0, ...possibleAmps) : d.lastA;
    const witnessedPending = uncertain && pendingWitness.pending === pending
        && pending?.stage === 'current' && pending.start === false
        && Number.isInteger(pending.amps) && pending.amps >= 6 && pending.amps <= 32
        && pending.amps === pendingWitness.commandA && response?.amps === pending.amps
        && response.start === false && !response.phaseChange && !response.ackAt
        && response.at === pendingWitness.commandAt && response.at >= pendingWitness.at
        && response.ackId === d.ids.feedback && response.ackValue === pending.amps;
    if (!d.owned || d.recovering || !(d.activeSince > 0)) { proofs.delete(d); return false; }
    const ageRejectedAllocation = wallboxPowerGapAllocation(o, d, mapping, now);
    let coordinatedGap = ageRejectedAllocation?.coordinatedWallboxPowerGap === true
        || ageRejectedAllocation?.coordinatedBatteryTelemetryGap === true;
    if (uncertain && coordinatedGap) return false;
    // An established charger can lose communication after the current ACK,
    // before the car has electrically followed that step. Keep the exact
    // acknowledged command reserved, without declaring uptake or resetting
    // its response clock. Starts and phase changes still need full evidence.
    const awaitingUptake = ['vehicle_response', 'limited'].includes(o.own(`${base}.ResponseState`))
        && response?.start === false && !response.phaseChange
        && response.amps === d.lastA && response.ackId === d.ids.feedback
        && response.ackValue === d.lastA && Number.isFinite(response.at) && response.at > 0
        && Number.isFinite(response.ackAt) && response.ackAt > response.at
        && (response.ackAt <= response.at + o.feedbackTimeoutMs(d) || response.lateAckContinuation === true)
        && response.ackAt <= now + 1000
        && o.state(d.ids.feedback)?.ts >= response.ackAt;
    const responseAt = awaitingUptake ? response.at : null;
    const stable = (!pending || capturePending && pending.stage === 'current' && pending.start === false || witnessedPending)
        && !d.stopRequest && !d.fault
        && o.own(`${base}.OutputActive`) === true
        && (o.own(`${base}.ResponseState`) === 'confirmed' || awaitingUptake || witnessedPending)
        && !d.phaseRequest && !d.response?.phaseChange
        && o.own(`${base}.PhaseTransitionActive`) !== true
        && [1, 3].includes(phase) && Number.isInteger(d.lastA) && d.lastA >= 6 && d.lastA <= 32
        // A telemetry-rejected allocator may publish an idle 1P fallback.
        // That is not a physical phase request; retain the witnessed topology
        // until device data and allocation recover. Real requests still stop.
        && (Number(o.own(`Control.Targets.Wallbox${wb}_Phases`)) === phase || ageRejectedAllocation && !coordinatedGap);
    if (!stable || o.measurementSource || o.responseEvidence) { proofs.delete(d); return false; }
    const ids = [d.ids.error, mapping[`DP_WB${wb}_CAR`], d.ids.allow, d.ids.feedback,
        mapping[`DP_WB${wb}_POWER`], ...[1, 2, 3].map(p => mapping[`DP_WB${wb}_L${p}_A`])];
    // Infinity relaxes only age. NULL, missing values, ACK=false, bad quality,
    // future timestamps, explicit OFF/fault and changed electrical state fail.
    const values = ids.map(id => o.number(id, Infinity));
    if (ids.some(id => !(o.state(id)?.ts > 0))
        || values.some(v => v === null || v < 0) || values[0] !== 0 || ![2, 3, 4].includes(values[1])
        || values[2] !== 1 || (uncertain ? !possibleAmps.includes(values[3]) : values[3] !== d.lastA)
        || values[4] <= 0.02
        || (phase === 1 ? values[5] <= 0.5 || values[6] > 1 || values[7] > 1
            : values.slice(5).some(v => v <= 0.5))
        || values.slice(5).some(v => v > reserveA + 1)) { proofs.delete(d); return false; }
    if (mode !== 'fixed' && o.staticValue(d.ids.phaseMode) !== (phase === 3 ? 2 : 1)) {
        proofs.delete(d); return false;
    }
    const limit = o.gridOperatorLimit(mapping);
    const connection = o.staticValue(d.ids.connection);
    if (connection !== true && connection !== false) { proofs.delete(d); return false; }
    const pair = o.gridPair(mapping);
    const fresh = ids.every(id => o.number(id, age) !== null);
    const context = o.adapter.engineContext;
    let allocation;
    let batteryGap = ageRejectedAllocation?.coordinatedBatteryTelemetryGap === true;
    // A failed storage poll may reach the output before the next allocator tick.
    // The preceding allocation must still grant this exact running session.
    if (!ageRejectedAllocation && !uncertain && fresh && connection === true && o.own('Control.Valid') === true
        && context?.coordinatedEnergyEnabled?.() && context.batteryHeadTelemetryGap?.()) {
        if (o.parallelEnabled()) {
            allocation = o.parallelAllocation(wb);
            batteryGap = allocation.valid && allocation.entry.phases === phase && allocation.entry.targetA >= d.lastA;
        } else {
            batteryGap = o.own('Control.SelectedWallbox') === wb
                && o.own(`Control.Targets.Wallbox${wb}_A`) >= d.lastA;
        }
        coordinatedGap = batteryGap;
    }
    if (batteryGap && (!context?.coordinatedEnergyEnabled?.() || uncertain || pending
        || o.own(`${base}.ResponseState`) !== 'confirmed' || !fresh || connection !== true
        || !pair.valid || pair.held)) return false;
    const allocatorRecovery = fresh && connection === true
        && (ageRejectedAllocation || batteryGap);
    if (!uncertain && fresh && connection === true && !allocatorRecovery && pair.valid && !pair.held) {
        const previous = proofs.get(d);
        if (!o.gate(d, mapping, limit)) {
            proofs.set(d, {amps: d.lastA, phase, priority, ids: ids.join('|'), responseAt, at: now});
            if (previous?.warningAt) o.adapter.log.info?.(`Wallbox ${wb}: Communication is current again; normal control resumed`);
        }
        else proofs.delete(d);
        return false;
    }
    if (captureOnly) return false;
    const proof = uncertain ? pendingWitness : proofs.get(d);
    if (!proof || proof.amps !== d.lastA || proof.phase !== phase || proof.priority !== priority
        || proof.ids !== ids.join('|') || !uncertain && proof.responseAt !== responseAt || now < proof.at) return false;
    // Recheck every normal release/SoC/control gate. Only the stale device
    // samples and the allocator's missing-telemetry exclusion are exceptional.
    // An explicitly inactive, valid group constraint needs no own-supply
    // credit. Active or unknown group caps still require fresh group/device
    // observations and are never bypassed by this no-write continuation.
    if (o.gate(d, mapping, limit, {telemetryBridge: true, coordinatedGap, allowOffline: true, deviceMaxAgeMs: Infinity})
        || !limit.valid || (limit.groupNet && limit.active !== false)) return false;
    allocation ??= o.parallelEnabled() ? o.parallelAllocation(wb) : null;
    if (allocation?.withdrawn && !allocation.telemetryHold) return false;
    const voltage = o.nominalVoltage(), phaseIndex = Number(o.value(wb, 'SinglePhaseGridPhase', 1)) - 1;
    const maximum = Math.min(32, Number(o.value(wb, phase === 3 ? 'MaxCurrent3pA' : 'MaxCurrent1pA', 16)),
        Number(o.value(wb, 'CommissioningMaxA', 6)), Number(o.value(wb, 'MaxPowerW', 11000)) / (voltage * phase));
    if (!Number.isFinite(voltage) || !Number.isFinite(maximum) || reserveA > maximum
        || ![0, 1, 2].includes(phaseIndex)) return false;
    const taper = o.own(`Vehicles.Wallbox${wb}.TaperCurrentLimit_A`);
    if (o.value(wb, 'TaperEnabled', false) && Number.isFinite(taper) && reserveA > taper) return false;
    if (d.ids.available && (o.number(d.ids.available, Infinity) === null
        || o.number(d.ids.available, Infinity) < reserveA)) return false;
    const imported = pair.valid ? pair.importW : null;
    const exported = pair.valid ? pair.exportW : null;
    if (imported === null || exported === null || imported < 0 || exported < 0) return false;
    // Household import is not a protection violation. During this no-write
    // hold, fresh SMA phase limits and active operator caps below decide
    // whether continued draw is safe. Normal budget control resumes on poll.
    const directional = [1, 2, 3].some(p => mapping[`DP_HA_L${p}_IMPORT_W`] || mapping[`DP_HA_L${p}_EXPORT_W`]);
    const house = [1, 2, 3].map(p => directional
        ? grid.netImportCurrentA(o.number(mapping[`DP_HA_L${p}_IMPORT_W`], SMA_GRID_MAX_AGE_MS),
            o.number(mapping[`DP_HA_L${p}_EXPORT_W`], SMA_GRID_MAX_AGE_MS))
        : o.number(o.adapter.config[`dhwHaL${p}CurrentId`] || mapping[`DP_DHW_HA_L${p}_CURRENT_A`], SMA_GRID_MAX_AGE_MS));
    const fuse = houseConnectionSettings(o.adapter.config).fuseA;
    if (!Number.isFinite(fuse) || house.some(a => a === null || !Number.isFinite(a))) return false;
    let reservedW = Math.max(reserveA * phase * voltage, values[4] * 1000,
        values.slice(5).reduce((sum, amps) => sum + amps, 0) * voltage,
        Number(o.own(`${base}.OutputReservedPower_W`)) || 0);
    // Historical charger readings cannot be subtracted from the SMA.
    let peerW = 0;
    const heldWallboxes = [wb];
    for (const peer of o.devices.filter(p => p.wb !== wb && (p.valid || p.owned))) {
        const powerId = mapping[`DP_WB${peer.wb}_POWER`];
        const freshKW = o.number(powerId, age);
        const kw = freshKW ?? o.number(powerId, Infinity);
        if (kw === null || kw < 0 || peer.pending || peer.stopRequest || peer.phaseRequest || peer.fault) return false;
        if (freshKW === null) {
            // A shared poll outage must not make established peers stop each
            // other. Retain the peer's witnessed command/reserve, not an
            // invented fresh zero. Unknown or changing sessions still block.
            const peerProof = proofs.get(peer);
            if (peer.owned) {
                if (!peerProof || peerProof.amps !== peer.lastA
                    || peerProof.phase !== peer.confirmedPhases
                    || o.number(peer.ids.allow, Infinity) !== 1
                    || o.number(peer.ids.feedback, Infinity) !== peer.lastA
                    || o.number(peer.ids.error, Infinity) !== 0) return false;
                heldWallboxes.push(peer.wb);
            } else if (kw > 0.02 || o.number(peer.ids.allow, Infinity) !== 0) return false;
        }
        peerW += Math.max(kw * 1000, Number(o.own(`Devices.Wallbox${peer.wb}.OutputReservedPower_W`)) || 0,
            peer.owned ? peer.lastA * Math.max(1, peer.confirmedPhases) * voltage : 0);
    }
    if (o.own('Devices.MyPV_DHW.Present') === true || o.own('Devices.MyPV_DHW.OutputOwned') === true) {
        const watts = o.dhwActualPower(mapping);
        if (!Number.isFinite(watts) || watts < 0) return false;
        peerW += Math.max(watts, Number(o.own('Devices.MyPV_DHW.OutputReservedPower_W')) || 0,
            Number(o.own('Devices.MyPV_DHW.OutputCommand_W')) || 0);
    }
    // Other coordinated actuators must expose a fresh independent reserve.
    let otherPhaseW = [peerW, peerW, peerW];
    let otherTotalW = peerW;
    if (context?.coordinatedEnergyEnabled?.()) {
        const stillAllocated = allocation?.valid && allocation.entry.targetA >= reserveA
            && allocation.entry.phases === phase;
        const qualified = !uncertain && (coordinatedGap || stillAllocated);
        const reservation = context.coordinatedPhaseReservations?.(`Wallbox${wb}`,
            qualified && !batteryGap ? heldWallboxes : [], batteryGap);
        if (!reservation?.valid || !Array.isArray(reservation.otherW) || reservation.otherW.length !== 3
            || reservation.otherW.some(w => !Number.isFinite(w) || w < 0)) return false;
        const coordinatedTotalW = reservation.otherW.reduce((sum, watts) => sum + watts, 0);
        otherTotalW += coordinatedTotalW;
        otherPhaseW = reservation.otherW.map(watts => Math.max(watts, peerW));
        if (qualified) {
            const separate = [reservation.batteryW, reservation.heatingW];
            if (!separate.every(row => Array.isArray(row) && row.length === 3
                && row.every(w => Number.isFinite(w) && w >= 0))) return false;
            // peerW covers wallboxes and DHW. Pending battery and space-heating
            // increases can occur in addition to that load on the same phase.
            const independentW = reservation.batteryW.map((watts, p) => watts + reservation.heatingW[p]);
            otherPhaseW = reservation.otherW.map((watts, p) => Math.max(watts, peerW + independentW[p]));
            otherTotalW = Math.max(coordinatedTotalW, peerW + independentW.reduce((sum, watts) => sum + watts, 0));
        }
        // With only storage blind, the other phase readings are fresh. The
        // grid meter already includes their actual draw. Reserve the pending
        // increments and the blind head's possible swing on its own phase.
        if (batteryGap) otherPhaseW = reservation.otherW;
    }
    if (limit.active && ['MyPV_Heating', 'Battery'].some(name =>
        o.own(`Devices.${name}.OutputActive`) === true || o.own(`Devices.${name}.OutputOwned`) === true)) return false;
    if (limit.active && (!Number.isFinite(limit.budgetW) || reservedW + otherTotalW > limit.budgetW)) return false;
    if ((allocation?.valid || allocation?.telemetryHold) && allocation.hardBudgetW !== null
        && reservedW + otherTotalW > allocation.hardBudgetW) return false;
    for (let p = 0; p < 3; p++) {
        const ownA = phase === 3 || p === phaseIndex ? Math.max(reserveA, reservedW / (phase * voltage)) : 0;
        const measuredA = batteryGap ? values[phase === 3 ? 5 + p : 5] : 0;
        if (house[p] + Math.max(0, ownA - measuredA) + otherPhaseW[p] / Math.min(230, voltage) > fuse) return false;
    }
    reservedW = Math.max(reservedW, Number(o.own(`${base}.OutputReservedPower_W`)) || 0);
    o.publish(wb, 'OutputReservedPower_W', Math.ceil(reservedW));
    if (uncertain) {
        // A real late ACK can reconcile this exact sent command, but is never
        // relabelled as timely or as proof of electrical uptake. Keep the
        // original send/timeout metadata and perform no actuator write here.
        proof.recoveryAckAt = fresh && connection === true && values[3] === pending.amps
            && o.state(d.ids.feedback).ts > response.at ? o.state(d.ids.feedback).ts : 0;
        proof.retryReduction = fresh && connection === true && !pair.held && !pending.retried
            && pending.amps < d.lastA && values[3] > pending.amps
            && ids.slice(3).every(id => o.state(id).ts > response.at + o.feedbackTimeoutMs(d));
        const status = `ACK-WARNUNG: ${pending.amps} A unbestaetigt; bisher ${d.lastA} A / ${phase}P; ${Math.ceil(reservedW)} W reserviert; SMA aktuell; keine weiteren Befehle/Phasenumschaltung`;
        o.publishResponse(d, 'command_ack', 0, status);
        o.publish(wb, 'OutputStatus', status);
        if (!proof.warningAt) {
            proof.warningAt = now;
            o.adapter.log.warn?.(`Wallbox ${wb}: ACK warning: ${pending.amps} A unconfirmed; previous ${d.lastA} A / ${phase}P; ${Math.ceil(reservedW)} W reserved; SMA current; no further commands or phase switching`);
        }
        return true;
    }
    if (batteryGap) {
        const status = `Bei fehlender Speicherrueckmeldung bleiben ${d.lastA} A / ${phase}P am ueberwachten Netzanschlusspunkt freigegeben`;
        o.publish(wb, 'OutputStatus', status);
        if (!proof.warningAt) {
            proof.warningAt = now;
            o.adapter.log.warn?.(`Wallbox ${wb}: Battery feedback missing; ${d.lastA} A / ${phase}P remain enabled at the monitored grid connection point`);
        }
        return true;
    }
    if (!proof.warningAt) {
        proof.warningAt = now;
        o.adapter.log.warn?.(`Wallbox ${wb}: Communication missing or stale; confirmed ${d.lastA} A / ${phase}P remain reserved; SMA monitored; no increase or phase switching`);
    }
    const sourceAgeS = Math.max(...ids.map(id => Math.ceil((now - o.state(id).ts) / 1000)));
    o.publish(wb, 'OutputStatus', `TELEMETRIE-WARNUNG${pair.held ? ' (Netzquellen zeitversetzt; konservativer Halt)' : ''}${allocatorRecovery ? ' (Quellen wieder aktuell; gemeinsame Zuteilung erneuern)' : ''}: ${d.lastA} A / ${phase}P gehalten; ${Math.ceil(reservedW)} W reserviert; SMA aktuell; keine Erhoehung/Phasenumschaltung; Quellenalter ${sourceAgeS} s; kein altersbedingter AUS-Auftrag`);
    return true;
}
module.exports = {telemetryBridge, wallboxPowerGapAllocation};
