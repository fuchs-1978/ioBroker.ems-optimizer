'use strict';
const {normalizeWallboxPowerKW} = require('./wallbox-measurement');
const {finishedPause} = require('./wallbox-no-draw');
const RUNNING_CURRENT_ACK_TIMEOUT_STOP = 'Keine passende go-e-Rueckmeldung waehrend Ladung; Ausgang gesperrt bis Adapter-Neustart';

// Stateless allocation arithmetic. Callers supply settings lazily so branch-specific
// reads, rounding and diagnostic construction remain in their original order.
const clamp = (value, minimum, maximum) => Math.max(minimum, Math.min(maximum, value));

function splitRealtimePair(availableW, dhwCapW, wallboxCapW, sharePct) {
    const share = clamp(sharePct / 100, 0, 1);
    let dhwW = Math.min(dhwCapW, availableW * share);
    let wallboxW = Math.min(wallboxCapW, availableW - dhwW);
    let remainderW = Math.max(0, availableW - dhwW - wallboxW);
    const extraDhwW = Math.min(remainderW, Math.max(0, dhwCapW - dhwW));
    dhwW += extraDhwW;
    remainderW -= extraDhwW;
    wallboxW += Math.min(remainderW, Math.max(0, wallboxCapW - wallboxW));
    return {dhwW, wallboxW};
}

function splitBatteryWallboxStart(pvW, batteryCeilingW, wallboxMinimumW, reserveW, requiredPvChargeW = 0, measuredPv = false) {
    if (![pvW, batteryCeilingW, wallboxMinimumW, reserveW, requiredPvChargeW].every(Number.isFinite)
        || batteryCeilingW <= 0 || wallboxMinimumW <= 0 || reserveW < 0) return null;
    const runningBatteryW = pvW - wallboxMinimumW;
    if (runningBatteryW < reserveW || !measuredPv && (pvW <= batteryCeilingW
        || runningBatteryW < Math.max(batteryCeilingW / 2, requiredPvChargeW))) return null;
    const batteryStartCapW = Math.floor(Math.min(batteryCeilingW, runningBatteryW - reserveW));
    return {batteryStartCapW, yieldW: batteryCeilingW - batteryStartCapW};
}

function bookedTariffStartA(grant, phases) {
    const plan = grant?.plan;
    return grant?.allowed === true && grant.gridW > 0 && plan?.bookedPurchase === true
        && plan.phases === phases && Number.isInteger(plan.currentA) && plan.currentA >= 6 && plan.currentA <= 32
        ? plan.currentA : 0;
}

function quantizeWallbox(requestedW, vehicle, previousA, requestedPhases = 1, actualPowerW = null,
    options = {}, {readSetting, pvImportAdmissionW}) {
    const phases = requestedPhases >= 3 && vehicle.phaseSwitchEnabled
        && vehicle.maximumPhases >= 3 ? 3 : 1;
    const voltage = Math.max(200, readSetting('Config.WallboxNominalVoltage_V', 230));
    const vehicleMaximumA = phases === 3 ? vehicle.maxCurrent3pA : vehicle.maxCurrent1pA;
    const minimumA = phases === 3 ? vehicle.minCurrent3pA : vehicle.minCurrent1pA;
    const maximumPowerW = Math.min(vehicle.maximumPowerW, options.maximumPowerW ?? Infinity);
    let maximumA = Math.min(vehicleMaximumA,
        Math.floor(maximumPowerW / (voltage * phases)));
    const nominalMaximumA = maximumA;
    const diagnostics = {requestedW, previousA, actualPowerW, phases, voltage,
        minimumA, maximumA, responseBasis: 'nominal', deltaW: null, deltaA: null,
        requestedA: 0, targetA: 0, reason: ''};
    if (maximumA < minimumA || requestedW <= 0)
        return {amps: 0, powerW: 0, expectedPowerW: 0, phases,
            diagnostics: {...diagnostics, reason: maximumA < minimumA
                ? 'limit-below-minimum' : 'no-budget'}};
    const rampA = Math.max(1, Math.round(Number(options.rampA)
        || readSetting('Config.WallboxMaxStep_A', 6)));
    diagnostics.rampA = rampA;
    const unitPowerW = voltage * phases;
    const measuredPowerW = Number(actualPowerW);
    const useActualResponse = previousA > 0 && Number.isFinite(measuredPowerW)
        && measuredPowerW >= minimumA * unitPowerW * 0.5;
    // Holding an already electrically confirmed current is not a new
    // admission. Only the soft PV ceiling may use the measured response;
    // physical/operator/peer ceilings still reserve full nominal watts.
    const batteryStepSupportW = Math.max(0, Math.min(unitPowerW / 2, Number(options.batteryStepSupportW) || 0));
    const pvStepToleranceW = batteryStepSupportW
        || Math.max(0, Math.min(200, Number(options.pvStepToleranceW) || 0));
    const measuredHold = options.holdMeasuredCurrent === true && useActualResponse
        && previousA >= minimumA && previousA <= vehicleMaximumA
        && previousA * unitPowerW <= options.holdMaximumPowerW
        && measuredPowerW <= requestedW + pvStepToleranceW;
    const pvStepAdmissionW = batteryStepSupportW
        ? Math.max(0, batteryStepSupportW - 20) : pvImportAdmissionW(pvStepToleranceW);
    const measuredNextA = previousA + 1;
    const measuredStep = measuredHold && pvStepToleranceW > 0 && options.batteryStepReversing !== true
        && measuredNextA <= vehicleMaximumA
        && measuredNextA * unitPowerW <= options.holdMaximumPowerW
        && measuredPowerW + unitPowerW <= requestedW + pvStepAdmissionW
        && measuredPowerW + unitPowerW <= (options.pvStepMaximumPowerW ?? requestedW) + pvStepAdmissionW;
    if (measuredHold) maximumA = Math.max(maximumA, measuredStep ? measuredNextA : previousA);
    Object.assign(diagnostics, {maximumA, nominalMaximumA, measuredCurrentHeld: false});
    let requestedA;
    if (useActualResponse) {
        const deltaW = requestedW - measuredPowerW;
        const deadbandW = Math.max(0, readSetting('Control.Deadband_W', 100));
        // A sub-amp deficit must still reduce current once it exceeds the
        // permitted noise band. Choose the smallest whole-amp reduction that
        // returns the expected response inside that band; rounding toward zero
        // would leave a persistent import below one ampere's power unchanged.
        const deltaA = deltaW >= 0 ? Math.floor((deltaW + (measuredStep ? pvStepAdmissionW : 0)) / unitPowerW)
            : deltaW < -deadbandW ? Math.floor((deltaW + deadbandW) / unitPowerW) : 0;
        requestedA = previousA + deltaA;
        Object.assign(diagnostics, {responseBasis: 'power-response', deltaW, deltaA, deadbandW});
    } else requestedA = options.nearestAmp === true
        ? Math.round(Math.max(0, requestedW) / unitPowerW)
        : Math.floor(Math.max(0, requestedW) / unitPowerW);
    diagnostics.requestedA = requestedA;
    if (requestedA < minimumA) requestedA = options.preserveMinimum === true ? minimumA : 0;
    // A proven running response may need a small reduction even when its
    // command is several amps above the nominal PV ceiling. Cap that
    // reduction by hard nominal reservations, not by the unrelated soft
    // watts/230 V conversion. This never admits a new ampere.
    const reductionCommandA = options.reductionCommandA ?? previousA;
    const reductionA = reductionCommandA + diagnostics.deltaA;
    if (options.reduceMeasuredCurrent === true && useActualResponse && diagnostics.deltaA < 0
        && Number.isInteger(reductionCommandA) && reductionCommandA >= previousA
        && reductionCommandA <= previousA + 1 && reductionA >= minimumA
        && reductionCommandA <= vehicleMaximumA
        && reductionCommandA * unitPowerW <= options.holdMaximumPowerW) {
        const reductionMaximumA = Math.min(reductionCommandA - 1, reductionA);
        if (reductionMaximumA > maximumA) {
            maximumA = reductionMaximumA;
            requestedA = reductionMaximumA;
            diagnostics.maximumA = maximumA;
            diagnostics.measuredReduction = true;
        }
    }
    requestedA = Math.min(maximumA, requestedA);
    if (options.lowSocTargetA > 0)
        requestedA = Math.max(requestedA, Math.min(options.lowSocTargetA, maximumA, Math.floor(requestedW / unitPowerW)));
    const bookedStartA = previousA === 0 ? bookedTariffStartA(options.priceGrant, phases) : 0;
    let targetA = Math.min(requestedA, Math.max(bookedStartA, previousA + rampA));
    if (targetA > 0 && targetA < minimumA) targetA = requestedA >= minimumA ? minimumA : 0;
    if (measuredHold && measuredPowerW <= requestedW + pvStepToleranceW && targetA < previousA)
        targetA = Math.min(previousA, maximumA);
    const rawTargetA = targetA;
    if (targetA > 0 && options.qualifyPvRise) targetA = Math.min(targetA, options.qualifyPvRise(targetA, requestedA));
    if (targetA < rawTargetA) diagnostics.unqualifiedTargetA = rawTargetA;
    const powerW = Math.round(targetA * unitPowerW);
    const expectedPowerW = useActualResponse
        ? Math.max(0, Math.round(measuredPowerW + (targetA - previousA) * unitPowerW)) : powerW;
    diagnostics.targetA = targetA;
    diagnostics.pvStepToleranceW = pvStepToleranceW;
    diagnostics.pvStepAdmissionW = pvStepAdmissionW;
    diagnostics.measuredPVStep = measuredStep && targetA === measuredNextA;
    diagnostics.measuredCurrentHeld = measuredHold && targetA === previousA && targetA > nominalMaximumA;
    diagnostics.reason = targetA === 0 ? 'quantized-below-minimum'
        : targetA < rawTargetA ? 'minimum-pv-rise-delay'
        : diagnostics.measuredPVStep ? 'measured-pv-step'
            : diagnostics.measuredCurrentHeld ? 'measured-current-held'
            : diagnostics.requestedA > maximumA ? 'current-limit'
                : targetA < requestedA ? 'ramp-limit' : 'budget';
    return {amps: targetA, powerW, expectedPowerW, phases, diagnostics};
}

// An idle peer's delayed polling is not reclaimable load. Its last genuine
// OFF/zero samples may isolate it while fresh NVP/phase guards protect peers.
// Never manufacture zero from missing/bad evidence or release a pending load.
function isolatedIdleTelemetry({now, maximumAgeMs, allow, power, currents, busy}) {
    const valid = state => state?.ack === true && !state.q
        && Number.isFinite(state.val) && Number.isFinite(state.ts)
        && state.ts > 0 && state.ts <= now + 1000;
    if (busy || !valid(allow) || allow.val !== 0 || !valid(power)
        || normalizeWallboxPowerKW(power.val) === null || power.val > 0.02
        || currents.length !== 3 || currents.some(s => !valid(s) || s.val < 0 || s.val > 0.5)) return false;
    const offAt = Number.isFinite(allow.lc) ? allow.lc : allow.ts;
    if ([power, ...currents].some(s => s.ts < offAt)) return false;
    return [allow, power, ...currents].some(s => now - s.ts > maximumAgeMs);
}

// Runtime migration also covers installed configurations retaining 180 s.
function restartHandoffTimeoutMs(seconds) {
    const value = Number(seconds ?? 900);
    return Math.max(900, Math.min(3600, Number.isFinite(value) ? value : 900)) * 1000;
}

// A nomination is not an actuator permission. Only the output's private,
// sustained-export observation can create this short-lived command-bound proof.
function readEarlyResponseProbe(state, {now, sessionStartedAt, commandAt, ackAt, amps, phases, settleMs}) {
    if (state?.ack !== true || state.q || !Number.isFinite(state.ts) || state.ts > now
        || now - state.ts > 10000 || typeof state.val !== 'string' || state.val.length > 2048) return null;
    try {
        const p = JSON.parse(state.val);
        if (p?.schema !== 1 || p.valid !== true || p.commandAt !== commandAt || p.ackAt !== ackAt
            || p.amps !== amps || p.nextA !== amps + 1 || p.phases !== phases || ![1, 3].includes(phases)
            || !Number.isInteger(p.remainingAttempts) || p.remainingAttempts < 1 || p.remainingAttempts > 2
            || ![p.commandAt, p.ackAt, p.qualifiedAt, p.observedAt, p.validUntil].every(Number.isFinite)
            || p.commandAt < sessionStartedAt || p.ackAt <= p.commandAt
            || p.qualifiedAt < p.ackAt + 10000 || p.qualifiedAt > p.observedAt
            || p.observedAt > state.ts || p.observedAt > now || now - p.observedAt > 10000
            || p.validUntil <= now || p.validUntil > p.observedAt + 10000
            || p.validUntil > p.ackAt + settleMs) return null;
        return p;
    } catch {return null;}
}

module.exports = {splitRealtimePair, splitBatteryWallboxStart, bookedTariffStartA, quantizeWallbox, isolatedIdleTelemetry, restartHandoffTimeoutMs,
    readEarlyResponseProbe, finishedPause, RUNNING_CURRENT_ACK_TIMEOUT_STOP};
