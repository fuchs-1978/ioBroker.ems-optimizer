'use strict';
const {GridMeasurement} = require('./grid-measurement');
const {telemetryBridge} = require('./wallbox-telemetry-bridge');
const {estimateSoc} = require('./vehicle-soc-estimator');
const {updateNoDraw, resetNoDrawObservation} = require('./wallbox-no-draw');

const gridConstraints = require('./grid-constraints');
const {bookedTariffStartA, isolatedIdleTelemetry, restartHandoffTimeoutMs, RUNNING_CURRENT_ACK_TIMEOUT_STOP} = require('./wallbox-allocation');
const {SMA_GRID_MAX_AGE_MS} = require('./source-diagnostics');
const sourceDiagnostics = require('./wallbox-source-diagnostics');
const {houseConnectionSettings} = require('./native-mapping');
const {normalizeWallboxPowerKW, WALLBOX_POWER_NOISE_TOLERANCE_W,
    WALLBOX_POWER_NEGATIVE_TOLERANCE_W} = require('./wallbox-measurement');
const {evaluateHeatPumpPower} = require('./heatpump-telemetry');
const {groupAccountingEnabled, evaluateRuntimeGroup, deviceGroupLimit,
    checkGroupCommand} = require('./grid-operator-runtime');

function measuredCurrentIncrease(admitted, amps, current, powerW, voltage) {
    const stepW = admitted.phases * voltage;
    const phases = admitted.phases === 3 ? [0, 1, 2] : [0];
    return Number.isFinite(admitted.powerW) && admitted.powerW > 0
        && powerW >= Math.min(admitted.powerW + stepW / 2, (amps - 0.5) * stepW)
        && phases.every(p => Number.isFinite(admitted.currentsA[p])
            && current[p] >= Math.min(admitted.currentsA[p] + 0.5, amps - 0.5));
}

function reservationsWithinAdmission(loads, admitted) {
    return loads?.peerW <= admitted.peerW + 0.5 && loads.otherW <= admitted.otherW + 0.5
        && loads.pendingPhasesW.every((watts, index) => watts <= admitted.pendingPhasesW[index] + 0.5);
}

const PV_REBOUND_SAMPLES = 3;
const PV_REBOUND_SPAN_MS = 10000;

// A timer tick or a publication of only one direction is not a new grid reading.
function qualifyPvRebound(rebound, observation, pair) {
    if (!pair.valid || pair.held || pair.sourceTs.some(ts => ts <= rebound.at)) return false;
    const times = pair.sourceTs;
    if (!observation || times.some((ts, i) => ts < observation.times[i]
        || ts - observation.times[i] > SMA_GRID_MAX_AGE_MS)) {
        observation = {firstAt: Math.max(...times), times, samples: 1};
    } else if (times.every((ts, i) => ts > observation.times[i])) {
        observation.times = times;
        observation.samples++;
    }
    rebound.observation = observation;
    return observation.samples >= PV_REBOUND_SAMPLES
        && Math.min(...observation.times) - observation.firstAt >= PV_REBOUND_SPAN_MS;
}

// Productive wallbox control with a fixed or externally confirmed phase topology.
// Legacy alpha operation keeps a hard single-wallbox interlock. Parallel
// operation requires a fresh centralized allocation and reserves pending power.
// No external phase contactor or automatic
// error reset is operated here.
class WallboxOutput {
    constructor(adapter, {now = () => Date.now(), responseCurrentA = null,
        responseEvidence = null, measurementSource = null} = {}) {
        this.adapter = adapter;
        this.now = now;
        this.responseCurrentA = responseCurrentA;
        this.responseEvidence = responseEvidence;
        this.measurementSource = measurementSource;
        this.ready = false;
        this.busy = false;
        this.stopping = false;
        this.devices = [];
        this.meterReservations = new WeakMap();
        this.confirmedCurrentSteps = new WeakMap();
        this.pvRebounds = new WeakMap();
        this.phaseAllowPauses = new WeakMap();
        this.telemetryBridgeProofs = new WeakMap();
        this.gridMeasurement = adapter.gridMeasurement || new GridMeasurement();
        this.unacknowledgedCurrentProofs = new WeakMap();
        this.idleWaiters = [];
        this.diagnosticSequence = 0;
    }

    measurementFaultDiagnostic(d, sources, reason) {
        return sourceDiagnostics.measurementFaultDiagnostic(this, d, sources, reason);
    }

    recordSourceDiagnostic(stage, d, episode) {
        return sourceDiagnostics.recordSourceDiagnostic(this, stage, d, episode);
    }

    deviceFaultDiagnostic(d, sources, reason) {
        return sourceDiagnostics.deviceFaultDiagnostic(this, d, sources, reason);
    }

    stopTimeoutDiagnostic(d) {
        return sourceDiagnostics.stopTimeoutDiagnostic(this, d);
    }

    own(id) { return this.adapter.getCachedState(`${this.adapter.namespace}.${id}`)?.val; }
    state(id) { return id ? this.adapter.getCachedState(id) : null; }
    measurementState(id) {
        const source = this.measurementSource?.(id);
        return source === undefined ? this.state(id) : source;
    }
    number(id, maxAge = 15000) {
        // An isolated response can supply a modeled value while validating
        // protection against the current real source. Production has no hook.
        const source = this.measurementSource?.(id);
        const s = source === undefined ? this.state(id) : source;
        if (!s || !['number', 'string'].includes(typeof s.val)
            || (typeof s.val === 'string' && s.val.trim() === '')
            || !Number.isFinite(Number(s.val))
            || !Number.isFinite(s.ts) || s.ack !== true || (s.q && s.q !== 0)
            || this.now() - s.ts > maxAge || s.ts > this.now() + 1000) return null;
        const modeled = this.state(id);
        if (source !== undefined && Number(s.val) < 0) return null;
        if (!modeled || !['number', 'string'].includes(typeof modeled.val)
            || String(modeled.val).trim() === '') return null;
        const value = Number(modeled.val);
        return Number.isFinite(value) ? value : null;
    }
    // Explain the exact rejected input without changing any safety gate.
    // Static connection switches intentionally have no age limit: adapters
    // may publish them only when their value changes.
    measurementProblem(id, maxAge = 15000, numeric = true) {
        if (!id) return 'Datenpunkt nicht konfiguriert';
        const state = this.measurementState(id);
        if (!state) return 'Datenpunkt fehlt';
        if (state.val === null || state.val === undefined
            || (typeof state.val === 'string' && state.val.trim() === '')) return 'Messwert fehlt';
        if (state.ack !== true) return `unbestaetigt (ack=${String(state.ack)})`;
        if (state.q && state.q !== 0) return `ungueltige Datenqualitaet (q=${String(state.q)})`;
        if (!Number.isFinite(state.ts)) return 'Zeitstempel fehlt oder ist ungueltig';
        const ageMs = this.now() - state.ts;
        if (ageMs < -1000) return `Zeitstempel in der Zukunft (${Math.ceil(-ageMs / 1000)} s)`;
        if (Number.isFinite(maxAge) && ageMs > maxAge)
            return `veraltet (Alter ${Math.ceil(ageMs / 1000)} s; maximal ${maxAge / 1000} s)`;
        if (numeric && (!['number', 'string'].includes(typeof state.val)
            || !Number.isFinite(Number(state.val)))) return 'Messwert nicht numerisch oder nicht endlich';
        if (numeric && this.measurementSource?.(id) !== undefined && Number(state.val) < 0)
            return `negativer Schutzmesswert ${state.val}`;
        return '';
    }
    value(wb, key, fallback) { return this.adapter.config[`wb${wb}${key}`] ?? fallback; }
    publish(wb, key, value) {
        return this.adapter.setCompatState(`${this.adapter.namespace}.Devices.Wallbox${wb}.${key}`, value, true);
    }

    alphaEnabled() { return this.adapter.config.multiWallboxAlphaArmed === true; }

    parallelEnabled() {
        const configured = this.own('Config.WallboxParallelChargingEnabled');
        return typeof configured === 'boolean' ? configured : this.adapter.config.wallboxParallelChargingEnabled === true;
    }

    parallelNominalVoltage() {
        const raw = this.own('Config.WallboxNominalVoltage_V')
            ?? this.adapter.config.wallboxNominalVoltageV ?? 230;
        if (!['number', 'string'].includes(typeof raw) || String(raw).trim() === ''
            || !Number.isFinite(Number(raw))) return NaN;
        return Math.max(200, Number(raw));
    }

    nominalVoltage() { return this.parallelEnabled() ? this.parallelNominalVoltage() : 230; }

    parallelAllocation(wb) {
        const fail = reason => ({valid: false, reason: `Parallelbetrieb: ${reason}`});
        const voltage = this.parallelNominalVoltage();
        if (!Number.isFinite(voltage)) return fail('Nennspannung ungueltig');
        const ttl = Math.max(10000, Number(this.adapter.config.slowCycleS || 5) * 2000);
        const state = this.state(`${this.adapter.namespace}.Control.ParallelWallboxAllocation_JSON`);
        if (!state || state.ack !== true || state.q || !Number.isFinite(state.ts)
            || state.ts > this.now() + 1000 || this.now() - state.ts > ttl)
            return fail('frische bestaetigte gemeinsame Zuteilung fehlt');
        let allocation;
        try { allocation = JSON.parse(state.val); } catch (_) { return fail('gemeinsame Zuteilung ungueltig'); }
        if (allocation.schema !== 1 || allocation.valid !== true
            || (allocation.voltage !== undefined && allocation.voltage !== voltage)
            || !Number.isFinite(allocation.timestamp) || allocation.timestamp > this.now() + 1000
            || this.now() - allocation.timestamp > ttl || !Number.isFinite(allocation.budgetW)
            || allocation.budgetW < 0 || !Array.isArray(allocation.allocations)
            || !Array.isArray(allocation.order)
            || (allocation.hardBudgetW !== null && (!Number.isFinite(allocation.hardBudgetW)
                || allocation.hardBudgetW < 0))) return fail('gemeinsame Zuteilung ungueltig oder abgelaufen');
        const seen = new Set();
        let totalW = 0;
        let batteryStepOwner = false;
        let storageCycleOwner = false;
        for (const entry of allocation.allocations) {
            if (![0, 1, 2].includes(entry.wb) || seen.has(entry.wb)
                || typeof entry.authorized !== 'boolean' || !Number.isFinite(entry.targetA)
                || ![1, 3].includes(entry.phases) || !Number.isFinite(entry.reservedW) || entry.reservedW < 0
                || !Number.isFinite(entry.minimumW) || entry.minimumW < 0)
                return fail('unvollstaendige oder doppelte Fahrzeugzuteilung');
            if (entry.phasePreparationA !== undefined
                && (!Number.isInteger(entry.phasePreparationA) || entry.phasePreparationA < 6
                    || entry.phasePreparationA > 32 || entry.phases !== 1
                    || entry.targetA > entry.phasePreparationA))
                return fail('ungueltige Stromvorbereitung fuer Phasenwechsel');
            if (entry.uptakeLimitA !== undefined && (!Number.isInteger(entry.uptakeLimitA)
                || entry.uptakeLimitA < 6 || entry.uptakeLimitA > 32 || entry.targetA > entry.uptakeLimitA))
                return fail('ungueltige Stromgrenze fuer begrenzte Fahrzeugaufnahme');
            if (entry.thermalCurrentCapA !== undefined && (!Number.isInteger(entry.thermalCurrentCapA)
                || entry.thermalCurrentCapA < 6 || entry.thermalCurrentCapA > 32 || entry.phases !== 1
                || entry.targetA > entry.thermalCurrentCapA)) return fail('ungueltige thermische Stromabsenkung');
            if (entry.departureMinimumW !== undefined && (!Number.isFinite(entry.departureMinimumW)
                || entry.departureMinimumW <= 0 || entry.departureMinimumW > entry.targetA * entry.phases * voltage + 0.001))
                return fail('ungueltige Leistungsreservierung zur Abfahrt');
            if (entry.completedMorningSocPct !== undefined && (!Number.isFinite(entry.completedMorningSocPct)
                || entry.completedMorningSocPct < 0 || entry.completedMorningSocPct > 100))
                return fail('ungueltiger bestaetigter Morgen-Mindest-SoC');
            if (entry.lowSocGridTargetA !== undefined && (entry.wb !== 0 || entry.phases !== 1
                || !Number.isInteger(entry.lowSocGridTargetA)
                || entry.lowSocGridTargetA < 0 || entry.lowSocGridTargetA > entry.targetA))
                return fail('ungueltige Netzfreigabe fuer SoC-Stufe');
            if (entry.batteryStepSupportW !== undefined) {
                if (batteryStepOwner || !entry.authorized || entry.targetA <= 0
                    || !Number.isFinite(entry.batteryStepSupportW) || entry.batteryStepSupportW <= 0
                    || entry.batteryStepSupportW > entry.phases * voltage / 2)
                    return fail('ungueltiger Speicherpuffer fuer Wallbox-Schritt');
                batteryStepOwner = true;
            }
            if (entry.storageCycle !== undefined) {
                if (storageCycleOwner || entry.storageCycle !== true || ![0, 1].includes(entry.wb)
                    || !entry.authorized || entry.targetA !== 6 || entry.phases !== 1 || entry.minimumW !== 0)
                    return fail('ungueltige Ladefreigabe mit Speicherhilfe');
                storageCycleOwner = true;
            }
            seen.add(entry.wb);
            if (entry.authorized) {
                if (!Number.isInteger(entry.targetA) || (entry.targetA !== 0 && entry.targetA < 6) || entry.targetA > 32
                    || entry.reservedW + 0.001 < Math.round(entry.targetA * entry.phases * voltage)
                    || (entry.targetA > 0 && entry.minimumW > entry.reservedW + 0.001)
                    || (entry.pvBudgetW !== undefined && (!Number.isFinite(entry.pvBudgetW)
                        || entry.pvBudgetW < 0
                        || entry.pvBudgetW > Math.round(entry.targetA * entry.phases * voltage) + 0.001)))
                    return fail('Fahrzeugzuteilung ausserhalb des reservierten Budgets');
                totalW += Math.round(entry.targetA * entry.phases * voltage);
            } else if (entry.targetA !== 0) return fail('gesperrte Fahrzeugzuteilung ist nicht null');
        }
        if (totalW > allocation.budgetW + 0.001 || allocation.order.some(id => ![0, 1, 2].includes(id))
            || new Set(allocation.order).size !== allocation.order.length)
            return fail('Zuteilung ueberschreitet gemeinsames Budget');
        const entry = allocation.allocations.find(item => item.wb === wb);
        if (!entry?.authorized) {
            const handoff = allocation.priorityHandoff;
            const minimumTo = entry?.minimumSocHandoffTo;
            return {...fail([0, 1, 2].includes(minimumTo) && minimumTo !== wb
                ? `Uebergabe von Wallbox ${wb} zur Mindestladung an Wallbox ${minimumTo}`
                : handoff?.from === wb && [0, 1, 2].includes(handoff.to) && handoff.to !== wb
                ? `kontrollierte Prioritaetsuebergabe von Wallbox ${wb} zu Wallbox ${handoff.to}`
                : `Wallbox ${wb} ohne gemeinsame Ladezuteilung`),
                withdrawn: entry?.authorized === false, telemetryHold: entry?.telemetryHold === true && handoff?.from !== wb,
                hardBudgetW: allocation.hardBudgetW};
        }
        const targetW = this.state(`${this.adapter.namespace}.Control.Targets.Wallbox${wb}_W`);
        const targetPhases = this.state(`${this.adapter.namespace}.Control.Targets.Wallbox${wb}_Phases`);
        const targetA = this.state(`${this.adapter.namespace}.Control.Targets.Wallbox${wb}_A`);
        const targetValid = target => target?.ack === true && !target.q && Number.isFinite(target.ts)
            && target.ts > 0 && target.ts <= this.now() + 1000;
        if (!targetValid(targetW) || !targetValid(targetPhases)
            || Number(targetW.val) !== Math.round(entry.targetA * entry.phases * voltage)
            || Number(targetPhases.val) !== entry.phases
            || (targetA && (!targetValid(targetA) || Number(targetA.val) !== entry.targetA)))
            return fail('gemeinsame Zuteilung und aktuelle Stellziele widersprechen sich');
        for (const peer of allocation.allocations.filter(item => item.authorized)) {
            const watts = this.state(`${this.adapter.namespace}.Control.Targets.Wallbox${peer.wb}_W`);
            const topology = this.state(`${this.adapter.namespace}.Control.Targets.Wallbox${peer.wb}_Phases`);
            const amperes = this.state(`${this.adapter.namespace}.Control.Targets.Wallbox${peer.wb}_A`);
            if (!targetValid(watts) || !targetValid(topology)
                || Number(watts.val) !== Math.round(peer.targetA * peer.phases * voltage)
                || Number(topology.val) !== peer.phases
                || (amperes && (!targetValid(amperes) || Number(amperes.val) !== peer.targetA)))
                return fail('gemeinsame Fahrzeugziele widersprechen sich');
        }
        return {valid: true, ...allocation, entry, voltage,
            roundingToleranceW: allocation.allocations.filter(item => item.authorized).length * 0.5};
    }

    pvStepTolerance(allocation, wb) {
        const configured = Number(this.adapter.config.wallboxPVImportToleranceW ?? 50);
        const granted = allocation?.pvStepToleranceW;
        return allocation?.pvStepOwner === wb && Number.isFinite(configured)
            && configured >= 0 && configured <= 200 && Number.isFinite(granted)
            && granted >= 0 && granted <= configured ? granted : 0;
    }

    batteryStepBacking(allocation, wb, phases) {
        const granted = allocation?.entry?.batteryStepSupportW;
        const voltage = allocation?.voltage;
        const context = this.adapter.engineContext;
        if (!(granted > 0 && granted <= phases * voltage / 2)
            || allocation.entry.phases !== phases || this.now() - allocation.timestamp > 4000
            || typeof context?.wallboxBatteryStepBacking !== 'function') return null;
        const backing = context.wallboxBatteryStepBacking(wb, phases, voltage);
        return backing?.supportW >= granted && Number.isFinite(backing.actualW)
            ? {supportW: granted, actualW: backing.actualW, reversing: backing.reversing} : null;
    }

    // Command reductions and mode changes free capacity only after physical
    // post-ACK current/power samples. ACK alone cannot spend the old power twice.
    parallelLoadReservations(mapping, excludeWb) {
        const voltage = this.parallelNominalVoltage();
        let valid = Number.isFinite(voltage);
        const wallboxesW = [0, 0, 0], pendingPhasesW = [0, 0, 0];
        for (const d of this.devices) {
            const saved = Math.max(0, Number(this.own(`Devices.Wallbox${d.wb}.OutputReservedPower_W`)) || 0);
            if (!this.productionEnabled(d) && !d.owned && saved === 0) continue;
            const currentIds = [1, 2, 3].map(p => mapping[`DP_WB${d.wb}_L${p}_A`]);
            const current = currentIds.map(id => this.number(id, this.measurementMaxAgeMs()));
            if (d.wb !== excludeWb && isolatedIdleTelemetry({now: this.now(),
                maximumAgeMs: this.measurementMaxAgeMs(), allow: this.state(d.ids.allow),
                power: this.measurementState(mapping[`DP_WB${d.wb}_POWER`]),
                currents: currentIds.map(id => this.measurementState(id)),
                busy: d.owned || d.recovering || d.pending || d.stopRequest || d.response || d.phaseRequest
                    || saved > 0 || d.parallelReservationW > 0
                    || ['OutputOwned', 'OutputActive', 'StopPowerPending', 'ResponsePending',
                        'PhaseSwitchPending', 'PhaseTransitionActive'].some(key => this.own(`Devices.Wallbox${d.wb}.${key}`) === true)
                    || Number(this.own(`Devices.Wallbox${d.wb}.OutputCommand_A`)) > 0})) continue;

            const powerId = mapping[`DP_WB${d.wb}_POWER`];
            const powerKW = normalizeWallboxPowerKW(this.number(powerId, this.measurementMaxAgeMs()));
            // An explicitly empty, unowned charger with fresh OFF/car/power
            // evidence has no future command reserve. Old unused current polls
            // must not interrupt another established charging session. This
            // narrow exception never repairs unknown power/allow or hides a
            // fresh positive current contradicting the idle evidence.
            const confirmedIdle = powerKW !== null && powerKW * 1000 <= WALLBOX_POWER_NOISE_TOLERANCE_W
                && !d.owned && !d.recovering && !d.pending && !d.stopRequest && !d.response
                && !d.phaseRequest && saved === 0 && !(d.parallelReservationW > 0)
                && this.own(`Devices.Wallbox${d.wb}.OutputOwned`) !== true
                && this.own(`Devices.Wallbox${d.wb}.OutputActive`) !== true
                && this.number(d.ids.allow, this.measurementMaxAgeMs()) === 0
                && this.number(mapping[`DP_WB${d.wb}_CAR`], this.measurementMaxAgeMs()) === 1
                && current.every(amps => amps === null || (amps >= 0 && amps <= 0.5));
            if (confirmedIdle) {
                wallboxesW[d.wb] = Math.max(0, powerKW * 1000);
                continue;
            }
            if (powerKW === null || current.some(amps => amps === null || amps < 0)) { valid = false; continue; }
            const confirmed = d.confirmedPhases || Number(this.own(`Devices.Wallbox${d.wb}.ConfirmedPhases`)) || 1;
            const target = Number(this.own(`Control.Targets.Wallbox${d.wb}_Phases`));
            const transition = Boolean(d.phaseRequest || d.response?.phaseChange
                || this.own(`Devices.Wallbox${d.wb}.PhaseSwitchPending`) === true);
            const phases = Math.max(confirmed, transition && [1, 3].includes(target) ? target : 1,
                transition ? d.phasePreviousPhases || 1 : 1, current[1] > 1 || current[2] > 1 ? 3 : 1);
            const singlePhase = Number(this.value(d.wb, 'SinglePhaseGridPhase', 1)) - 1;
            if (![1, 3].includes(phases) || ![0, 1, 2].includes(singlePhase)) { valid = false; continue; }
            const commandA = Math.max(d.pending?.amps || 0, d.lastA || 0,
                d.owned ? Number(this.own(`Devices.Wallbox${d.wb}.OutputCommand_A`)) || 0 : 0);
            const measuredCurrentW = (phases === 3 ? current.reduce((sum, amps) => sum + amps, 0)
                : Math.max(...current)) * voltage;
            let reservationW = Math.max(saved, d.parallelReservationW || 0, Math.round(commandA * phases * voltage),
                powerKW * 1000, measuredCurrentW);
            const ackA = this.number(d.ids.feedback, this.measurementMaxAgeMs());
            const ackState = this.state(d.ids.feedback);
            const since = d.parallelCommandAt || Number(this.own(`Devices.Wallbox${d.wb}.OutputLastWrite`)) || 0;
            const expectedA = d.pending?.amps || d.lastA;
            const freshReduction = !d.stopRequest && d.owned && expectedA >= 6 && ackA === expectedA
                && ackState?.ts > since && !transition
                && [powerId, ...currentIds].every(id => this.measurementState(id)?.ts >= ackState.ts
                    && this.measurementState(id)?.ts > since)
                && Math.max(...current) <= expectedA + this.responseCurrentToleranceA()
                && powerKW * 1000 <= Math.round(expectedA * phases * voltage) + WALLBOX_POWER_NOISE_TOLERANCE_W;
            if (freshReduction) reservationW = Math.max(Math.round(expectedA * phases * voltage), powerKW * 1000, measuredCurrentW);
            d.parallelReservationW = reservationW;
            wallboxesW[d.wb] = reservationW;
            if (d.wb !== excludeWb) {
                const reservedPhaseW = [0, 1, 2].map(p => phases === 3 ? reservationW / 3
                    : p === singlePhase ? reservationW : 0);
                const actualPhaseW = phases === 3 ? current.map(amps => amps * voltage)
                    : [0, 1, 2].map(p => p === singlePhase ? Math.max(...current) * voltage : 0);
                reservedPhaseW.forEach((watts, p) => { pendingPhasesW[p] += Math.max(0, watts - actualPhaseW[p]); });
            }
        }
        let otherW = 0;
        const heaterPhaseReserveW = [1, 2, 3].reduce((sum, p) => sum
            + Math.max(0, Number(this.own(`Devices.MyPV_DHW.OutputReservedPhase${p}_W`)) || 0), 0);
        const heaterRelevant = Number(this.own('Devices.MyPV_DHW.OutputReservedPower_W')) > 0
            || heaterPhaseReserveW > 0 || this.own('Devices.MyPV_DHW.Present') === true
            || this.own('Devices.MyPV_DHW.ControlEnabled') === true
            || this.own('Devices.MyPV_DHW.OutputOwned') === true;
        if (heaterRelevant) {
            const actualW = this.dhwActualPower(mapping);
            if (!Number.isFinite(actualW) || actualW < 0) valid = false;
            otherW += Math.max(Number.isFinite(actualW) ? actualW : 0, heaterPhaseReserveW,
                Number(this.own('Devices.MyPV_DHW.OutputReservedPower_W')) || 0,
                this.own('Devices.MyPV_DHW.OutputOwned') === true
                    ? Number(this.own('Devices.MyPV_DHW.OutputCommand_W')) || 0 : 0);
            const ids = [1, 2, 3].map(p => this.adapter.config[`dhwOutput${p}Id`] || mapping[`DP_DHW_OUTPUT${p}`]);
            if (ids.every(Boolean)) {
                const actualPhases = ids.map(id => this.number(id, 120000));
                const heaterCommandW = Math.max(0, Number(this.own('Devices.MyPV_DHW.OutputReservedPower_W')) || 0,
                    this.own('Devices.MyPV_DHW.OutputOwned') === true
                        ? Number(this.own('Devices.MyPV_DHW.OutputCommand_W')) || 0 : 0);
                const staged = heaterCommandW <= 3000 ? [heaterCommandW, 0, 0]
                    : heaterCommandW <= 6000 ? [heaterCommandW - 3000, 3000, 0]
                        : [heaterCommandW - 6000, 3000, 3000];
                actualPhases.forEach((actual, p) => {
                    if (actual === null || actual < 0) valid = false;
                    pendingPhasesW[p] += Math.max(0, staged[p],
                        Number(this.own(`Devices.MyPV_DHW.OutputReservedPhase${p + 1}_W`)) || 0) - Math.min(
                        Math.max(0, actual || 0), Math.max(0, staged[p],
                            Number(this.own(`Devices.MyPV_DHW.OutputReservedPhase${p + 1}_W`)) || 0));
                });
            } else if (otherW > 0) {
                // Unknown heater topology: reserve any unobserved increment on
                // each house phase; never invent a balanced 3P response.
                pendingPhasesW.forEach((_, p) => { pendingPhasesW[p] += Math.max(0, otherW - (actualW || 0)); });
            }
        }
        const context = this.adapter.engineContext;
        if (typeof context?.coordinatedEnergyEnabled === 'function' && context.coordinatedEnergyEnabled()) {
            const gross = typeof context.coordinatedConsumptionLoads === 'function' ? context.coordinatedConsumptionLoads() : null;
            const phase = typeof context.coordinatedPhaseReservations === 'function'
                ? context.coordinatedPhaseReservations(`Wallbox${excludeWb}`) : null;
            if (!gross?.valid || !Number.isFinite(gross.totalW) || !Number.isFinite(gross.wallboxW)
                || !phase?.valid || !Array.isArray(phase.otherW) || phase.otherW.length !== 3
                || phase.otherW.some(watts => !Number.isFinite(watts) || watts < 0)) valid = false;
            else {
                otherW = Math.max(otherW, gross.totalW - gross.wallboxW);
                pendingPhasesW.forEach((watts, p) => { pendingPhasesW[p] = Math.max(watts, phase.otherW[p]); });
            }
        }
        return {valid, wallboxesW, otherW, pendingPhasesW,
            peerW: wallboxesW.reduce((sum, watts, wb) => sum + (wb === excludeWb ? 0 : watts), 0)};
    }

    storageCycleStopReason(wb, chpReason) {
        if (wb === 1) return 'EQV-Speicherhilfe beendet';
        return this.adapter.engineContext?.daytimeMiiStorageCycleActive?.()
            ? 'Mii-Speicherhilfe tagsueber beendet' : chpReason;
    }

    parallelWriteProblem(d, key, value, mapping) {
        if (!this.parallelEnabled() || (key === 'allow' && value === 0)) return '';
        const allocation = this.parallelAllocation(d.wb);
        if (!allocation.valid) return allocation.reason;
        const requestedA = key === 'command' ? value : d.pending?.amps || d.lastA;
        const holdingSoftMinimum = allocation.entry.targetA === 0 && d.owned && d.activeSince > 0
            && key === 'command' && value <= Math.max(6, Number(this.value(d.wb, 'MinCurrent1pA', 6)))
            && (this.own(`Devices.Wallbox${d.wb}.StopDelayActive`) === true
                || this.now() - d.activeSince < Math.max(0, Number(this.adapter.config.wallboxMinimumRunTimeS ?? 120)) * 1000);
        if (requestedA > allocation.entry.targetA && !holdingSoftMinimum)
            return 'Parallelbetrieb: Stellwert ueberschreitet aktuelle Fahrzeugzuteilung';
        const increasing = key === 'allow' || value > (d.lastA || 0);
        if (this.adapter.engineContext?.storageWallboxCycleStopping?.(d.wb)
            || allocation.entry.storageCycle && (requestedA !== 6
                || !this.adapter.engineContext?.storageWallboxCycleBacking?.(d.wb, allocation.timestamp)))
            return this.storageCycleStopReason(d.wb, 'BHKW-Ladeabschnitt nicht mehr freigegeben');
        const loads = this.parallelLoadReservations(mapping, d.wb);
        if (!loads.valid) return 'Parallelbetrieb: aktuelle gemeinsame Last-/Phasenreserve fehlt';
        const confirmed = d.confirmedPhases || allocation.entry.phases;
        const phases = Math.max(confirmed, allocation.entry.phases,
            d.phaseRequest?.phases || 1, d.response?.phaseChange ? d.phasePreviousPhases || 1 : 1);
        const requiredW = Math.round(requestedA * phases * allocation.voltage);
        if (increasing && loads.peerW + requiredW > allocation.budgetW + allocation.roundingToleranceW + 0.001)
            return 'Parallelbetrieb: andere Fahrzeugantwort/Leistungsreduktion noch ausstehend';
        const batteryStep = increasing ? this.batteryStepBacking(allocation, d.wb, phases) : null;
        if (increasing && allocation.entry.batteryStepSupportW > 0 && (!batteryStep || batteryStep.reversing))
            return 'Parallelbetrieb: Speicherfreigabe fuer Wallbox-Schritt fehlt';
        if (increasing && d.measuredBudgetStep?.amps === requestedA) {
            const tolerance = batteryStep?.supportW ?? this.pvStepTolerance(allocation, d.wb);
            const admission = batteryStep ? Math.max(0, tolerance - 20) : gridConstraints.pvImportAdmissionW(tolerance);
            const imported = this.number(mapping.DP_GRID_IMPORT, SMA_GRID_MAX_AGE_MS);
            const exported = this.number(mapping.DP_GRID_EXPORT, SMA_GRID_MAX_AGE_MS);
            const target = Number(this.own('Control.TargetGridPower_W'));
            const incrementW = (requestedA - d.lastA) * phases * allocation.voltage;
            if (!(tolerance > 0) || imported === null || exported === null || !Number.isFinite(target)
                || incrementW > target - imported + exported + (batteryStep?.actualW ?? 0) + admission + 0.001)
                return 'Parallelbetrieb: frisches PV-Schrittbudget reicht nicht';
        }
        const consumptionLimit = this.gridOperatorLimit(mapping);
        if (!consumptionLimit.valid) return consumptionLimit.reason;
        if (consumptionLimit.groupNet) {
            const group = checkGroupCommand(consumptionLimit, `Wallbox${d.wb}`,
                requestedA * phases * allocation.voltage);
            if (!group.allowed) return group.reason;
        }
        const hardBudgetW = consumptionLimit.active && !consumptionLimit.groupNet ? Math.min(consumptionLimit.budgetW,
            allocation.hardBudgetW ?? Infinity) : allocation.hardBudgetW;
        if (hardBudgetW !== null && loads.peerW + loads.otherW + requiredW > hardBudgetW + 0.001)
            return 'Parallelbetrieb: aktuelles gemeinsames Schutzbudget reicht nicht';
        const maxAge = SMA_GRID_MAX_AGE_MS;
        const connection = houseConnectionSettings(this.adapter.config);
        const phaseIndex = Number(this.value(d.wb, 'SinglePhaseGridPhase', 1)) - 1;
        const currents = [1, 2, 3].map(p => this.number(mapping[`DP_WB${d.wb}_L${p}_A`], this.measurementMaxAgeMs()));
        if (currents.some(current => current === null || current < 0)) return 'Parallelbetrieb: aktuelle Fahrzeugstrommessung fehlt';
        const directional = [1, 2, 3].some(p => mapping[`DP_HA_L${p}_IMPORT_W`] || mapping[`DP_HA_L${p}_EXPORT_W`]);
        const house = [1, 2, 3].map(p => directional
            ? gridConstraints.netImportCurrentA(this.number(mapping[`DP_HA_L${p}_IMPORT_W`], maxAge),
                this.number(mapping[`DP_HA_L${p}_EXPORT_W`], maxAge))
            : this.number(this.adapter.config[`dhwHaL${p}CurrentId`] || mapping[`DP_DHW_HA_L${p}_CURRENT_A`], maxAge));
        if (house.some(current => current === null) || ![0, 1, 2].includes(phaseIndex))
            return 'Parallelbetrieb: aktuelle Hausanschlussmessung fehlt';
        const used = phases === 3 ? [0, 1, 2] : [phaseIndex];
        for (const p of used) {
            const ownA = phases === 3 ? currents[p] : Math.max(...currents);
            const grossA = house[p] + loads.pendingPhasesW[p] / Math.min(230, allocation.voltage);
            if (grossA - ownA + requestedA > connection.fuseA + 0.001
                || (grossA > connection.increaseLimitA && requestedA > ownA))
                return `Parallelbetrieb: aktuelle Hausanschlussreserve L${p + 1} reicht nicht`;
        }
        return '';
    }

    publishReservedPower(d, watts) {
        if (groupAccountingEnabled(this.adapter.config)) {
            this.publish(d.wb, 'OutputReservedPower_W', Math.ceil(Math.max(watts, d.parallelReservationW || 0)));
            return;
        }
        this.publish(d.wb, 'OutputReservedPower_W', this.parallelEnabled()
            ? Math.max(Math.round(watts), d.parallelReservationW || 0) : watts);
    }

    invalidateAdoptionProof(d) {
        d.adoptionProof = null;
        d.adoptionGeneration = 0;
        const invalid = '{"schema":1,"valid":false}';
        if (this.own(`Devices.Wallbox${d.wb}.OutputAdoptionProof_JSON`) !== invalid)
            this.publish(d.wb, 'OutputAdoptionProof_JSON', invalid);
    }

    async publishCurrentCorrection(d, result) {
        Object.assign(d.currentCorrection, {result});
        const id = `${this.adapter.namespace}.Devices.Wallbox${d.wb}.CurrentCorrection_JSON`;
        if (!this.state(id)) await this.adapter.queueCompatState(id, '{}', {type: 'string', role: 'json'});
        await this.adapter.setCompatState(id, JSON.stringify(d.currentCorrection), true);
    }

    captureCurrentConflict(d, gate, input, command, feedback, writeAt) {
        const scalar = value => typeof value === 'number' ? (Number.isFinite(value) ? value : null)
            : typeof value === 'boolean' ? value : typeof value === 'string' ? value.slice(0, 80) : null;
        const source = state => Object.fromEntries(['val', 'ts', 'lc', 'ack', 'q']
            .map(key => [key, scalar(state?.[key])]));
        const diagnostic = {schema: 1, diagnosticOnly: true, at: this.now(), wb: d.wb, gate,
            expectedA: scalar(d.lastA), observedA: scalar(input.feedbackA),
            requestedA: scalar(input.amps), maximumA: scalar(input.maxA), minimumA: scalar(input.minimumA),
            phases: scalar(input.phases), confirmedPhases: scalar(d.confirmedPhases),
            actualKW: scalar(input.actualKW), measuredA: scalar(input.measuredA),
            command: source(command), feedback: source(feedback), lastWriteAt: scalar(writeAt),
            correctionResult: scalar(d.currentCorrection?.result),
            settleUntil: scalar(d.feedbackSettle?.until),
            allow: scalar(input.allow), owned: Boolean(d.owned), recovering: Boolean(d.recovering),
            activeSince: scalar(d.activeSince),
            outputActive: scalar(this.own(`Devices.Wallbox${d.wb}.OutputActive`)),
            lastAcknowledgedAt: scalar(this.own(`Devices.Wallbox${d.wb}.ResponseAcknowledgedAt`)),
            phaseSwitchPending: scalar(input.phaseSwitchPending),
            conservativePhaseTransition: scalar(input.conservativePhaseTransition),
            measuredBudgetStepPending: Boolean(d.measuredBudgetStep)};
        d.lastCurrentConflict = diagnostic;
        const id = `${this.adapter.namespace}.Devices.Wallbox${d.wb}.CurrentConflict_JSON`;
        // Diagnostic persistence is optional and must never delay/prevent OFF.
        const failed = () => this.adapter.log.warn?.(`Wallbox ${d.wb}: Current setpoint diagnostics not saved`);
        try {
            if (!this.state(id)) void Promise.resolve(this.adapter.queueCompatState(id, '{}',
                {type: 'string', role: 'json', read: true, write: false})).catch(failed);
            void Promise.resolve(this.adapter.setCompatState(id, JSON.stringify(diagnostic), true)).catch(failed);
        } catch {failed();}
        return diagnostic;
    }

    // An acknowledged one-amp increase may roll back to the previous command
    // on both go-e channels. A newer physical 1P measurement must agree
    // with the lower poll and the hard caps must still fit.
    lowerCurrentRollback(d, {feedbackA, allow, amps, maxA, minimumA, phases,
        phaseSwitchPending, conservativePhaseTransition}) {
        if (phases !== 1 || !d.owned || d.recovering || !(d.activeSince > 0)
            || this.own(`Devices.Wallbox${d.wb}.OutputActive`) !== true
            || allow !== 1 || phaseSwitchPending || conservativePhaseTransition || d.confirmedPhases !== phases
            || d.ids.command === d.ids.feedback
            || !Number.isInteger(feedbackA) || feedbackA !== d.lastA - 1
            || feedbackA < minimumA || feedbackA > maxA || amps < minimumA
            || this.measurementSource || this.responseEvidence?.(d.wb)?.assumed) return false;
        const prefix = `Devices.Wallbox${d.wb}.`;
        const sentAt = this.own(prefix + 'ResponseSentAt');
        const ackAt = this.own(prefix + 'ResponseAcknowledgedAt');
        if (sentAt !== d.electricalCommandAt || !(sentAt > 0) || !(ackAt > sentAt)
            || ackAt > sentAt + this.feedbackTimeoutMs(d)
            || this.own(prefix + 'ResponseCommand_A') !== d.lastA
            || this.own(prefix + 'ResponsePreviousCommand_A') !== feedbackA) return false;
        // An outstanding measured PV step may be replaced by a reduction to
        // at most feedbackA, but only by rolling back that same acknowledged step.
        const step = d.measuredBudgetStep;
        const response = d.response;
        if (step && (step.amps !== d.lastA || step.phases !== phases || !(step.at > 0 && step.at <= sentAt)
            || response?.at !== sentAt || response.ackAt !== ackAt || response.amps !== step.amps
            || response.previousAmps !== feedbackA || response.start || response.phaseChange)) return false;
        const maxAge = this.measurementMaxAgeMs();
        if ([d.ids.command, d.ids.feedback].some(id => this.number(id, maxAge) !== feedbackA
            || !(this.state(id)?.ts > ackAt))) return false;
        const pollAt = Math.max(this.state(d.ids.command).ts, this.state(d.ids.feedback).ts);
        if (pollAt > ackAt + this.feedbackTimeoutMs(d)) return false;
        const mapping = this.adapter.readMapping();
        const ids = [`DP_WB${d.wb}_POWER`, ...[1, 2, 3].map(p => `DP_WB${d.wb}_L${p}_A`)]
            .map(key => mapping[key]);
        const [power, l1, l2, l3] = ids.map(id => this.number(id, maxAge));
        return ids.every(id => this.measurementState(id)?.ts >= pollAt)
            && power > 0.02 && l1 !== null && l2 !== null && l3 !== null
            && Math.abs(l1 - feedbackA) <= Math.min(0.75, this.responseCurrentToleranceA())
            && l1 <= maxA && l2 >= 0 && l2 <= 1 && l3 >= 0 && l3 <= 1;
    }

    // One correction per owned charging run. This never sends ON and cannot
    // restore an old higher target. ACK polls do not replenish the allowance;
    // reductions retain the original correction deadline.
    async handleCurrentCorrection(d, input) {
        const {feedbackA, allow, amps, maxA, minimumA, phases, phaseSwitchPending,
            conservativePhaseTransition, actualKW, measuredA} = input;
        const correction = d.currentCorrection;
        if (correction?.result === 'pending') {
            const pending = d.pending;
            if (!pending || pending.stage !== 'current' || allow !== 1
                || phaseSwitchPending || conservativePhaseTransition)
                return this.stop(d, 'Sollstrom-Korrektur: Auftrag/Freigabe verloren').then(() => true);
            if (pending.correctionPrepared) {
                // Saving the restart fence is asynchronous. Re-enter all live
                // gates/budgets before dispatch, rather than spending the
                // decision made before that storage wait.
                const dispatchProven = correction.lowerRollback
                    ? feedbackA === correction.observedA && this.lowerCurrentRollback(d, input)
                    : this.number(d.ids.command, this.measurementMaxAgeMs()) === d.lastA;
                if (this.now() >= correction.deadline || !dispatchProven) {
                    await this.stop(d, 'Sollstrom-Korrektur: Freigabe vor Dispatch nicht mehr nachgewiesen');
                    return true;
                }
                const targetA = Math.min(pending.amps, amps, maxA);
                d.measuredBudgetStep = null;
                d.pending = {stage: 'current', amps: targetA, at: this.now(), start: false};
                correction.targetA = targetA;
                correction.dispatchAt = this.now();
                await this.send(d, 'command', targetA);
                await this.publishCurrentCorrection(d, 'pending');
                this.adapter.log.warn?.(`Wallbox ${d.wb}: Current setpoint expected ${correction.expectedA} A, read ${correction.observedA} A (source ${correction.sourceAt}); one bounded correction to ${targetA} A`);
                return true;
            }
            const ack = this.state(d.ids.feedback);
            const commandAck = this.state(d.ids.command);
            const acknowledged = feedbackA === pending.amps && ack?.ts > pending.at
                && ack.ts <= correction.deadline
                && (!correction.lowerRollback || this.number(d.ids.command, this.measurementMaxAgeMs()) === pending.amps
                    && commandAck?.ts > pending.at && commandAck.ts <= correction.deadline);
            if (this.now() > correction.deadline && !acknowledged) {
                await this.publishCurrentCorrection(d, 'timeout');
                await this.stop(d, 'Sollstrom-Korrektur ohne rechtzeitige Bestaetigung');
                return true;
            }
            if (amps < pending.amps) {
                if (this.now() >= correction.deadline) {
                    await this.stop(d, 'Sollstrom-Korrektur: Reduktion nach Ablauf der ACK-Frist');
                    return true;
                }
                d.measuredBudgetStep = null;
                d.pending = {stage: 'current', amps, at: this.now(), start: false};
                correction.targetA = amps;
                await this.send(d, 'command', amps);
                await this.publishCurrentCorrection(d, 'pending');
                return true;
            }
            if (!acknowledged) {
                this.publish(d.wb, 'OutputStatus', `Einmalige Sollstrom-Korrektur auf ${pending.amps} A; feste ACK-Frist abwarten`);
                return true;
            }
            d.lastA = pending.amps;
            d.lastAt = this.now();
            d.pending = null;
            this.publishReservedPower(d, d.lastA * phases * this.nominalVoltage());
            this.publish(d.wb, 'OutputCommand_A', d.lastA);
            correction.ackAt = ack.ts;
            await this.publishCurrentCorrection(d, 'confirmed');
            this.adapter.log.info?.(`Wallbox ${d.wb}: One-time current setpoint correction to ${d.lastA} A confirmed; correction budget remains exhausted`);
            return true;
        }
        if (d.pending || feedbackA === d.lastA) return false;
        const command = this.state(d.ids.command), feedback = this.state(d.ids.feedback);
        const lowerRollback = !correction && this.lowerCurrentRollback(d, input);
        // go-e can publish an older command and its feedback after already
        // acknowledging a newer reduction. Observe this coherent poll rollback
        // briefly without writes; every tick has passed the live source, house,
        // operator, release and phase gates above. Never renew on repeated polls.
        const writeAt = Number(this.own(`Devices.Wallbox${d.wb}.OutputLastWrite`));
        const rollback = d.owned && !d.recovering && d.activeSince > 0
            && this.own(`Devices.Wallbox${d.wb}.OutputActive`) === true
            && allow === 1 && !phaseSwitchPending && !conservativePhaseTransition
            && d.confirmedPhases === phases && !d.measuredBudgetStep
            && d.ids.command !== d.ids.feedback
            && this.number(d.ids.command, this.measurementMaxAgeMs()) === feedbackA
            && command?.ts >= writeAt && feedback?.ts >= writeAt
            && Number.isInteger(feedbackA) && Math.abs(feedbackA - d.lastA) === 1
            && feedbackA >= minimumA && Math.max(feedbackA, d.lastA, measuredA) <= maxA
            && amps >= d.lastA && actualKW * 1000 > 20
            && measuredA >= Math.max(1, minimumA - 3)
            && measuredA <= d.lastA + this.responseCurrentToleranceA()
            && !this.responseEvidence?.(d.wb)?.assumed;
        if (rollback && !lowerRollback) {
            if (!d.feedbackSettle || d.feedbackSettle.writeAt !== writeAt)
                d.feedbackSettle = {writeAt, until: this.now() + 10000};
            if (this.now() < d.feedbackSettle.until) {
                this.invalidateAdoptionProof(d);
                this.publishReservedPower(d, Math.max(feedbackA, d.lastA) * phases * this.nominalVoltage());
                this.publish(d.wb, 'OutputStatus',
                    `Sollstrom-Rueckmeldung ${feedbackA} statt ${d.lastA} A: ${Math.ceil((d.feedbackSettle.until - this.now()) / 1000)} s beruhigen und erneut pruefen; keine Erhoehung`);
                return true;
            }
        }
        // Same gate order and short-circuit evaluation as the eligibility
        // conjunction. Record only the first failure; later gates are unknown.
        const gates = [
            ['correction-used', () => !correction], ['not-owned', () => d.owned],
            ['recovering', () => !d.recovering], ['no-active-run', () => d.activeSince > 0],
            ['output-inactive', () => this.own(`Devices.Wallbox${d.wb}.OutputActive`) === true],
            ['allow-not-on', () => allow === 1], ['phase-switch', () => !phaseSwitchPending],
            ['phase-transition', () => !conservativePhaseTransition],
            ['phase-unconfirmed', () => d.confirmedPhases === phases],
            ['budget-step-pending', () => lowerRollback || !d.measuredBudgetStep],
            ['shared-feedback-id', () => d.ids.command !== d.ids.feedback],
            ['command-not-own-current', () => lowerRollback
                || this.number(d.ids.command, this.measurementMaxAgeMs()) === d.lastA],
            ['command-before-write', () => command?.ts >= Number(this.own(`Devices.Wallbox${d.wb}.OutputLastWrite`))],
            ['feedback-before-write', () => feedback?.ts >= Number(this.own(`Devices.Wallbox${d.wb}.OutputLastWrite`))],
            ['not-one-amp-difference', () => Math.abs(feedbackA - d.lastA) === 1],
            ['feedback-not-integer', () => Number.isInteger(feedbackA)],
            ['feedback-below-minimum', () => feedbackA >= minimumA],
            ['feedback-above-maximum', () => feedbackA <= maxA],
            ['no-electrical-load', () => actualKW * 1000 > 20],
            ['measured-below-minimum', () => measuredA >= Math.max(1, minimumA - 3)],
            ['response-assumed', () => !this.responseEvidence?.(d.wb)?.assumed]
        ];
        const failed = gates.find(([, check]) => !check());
        if (failed) {
            const diagnostic = this.captureCurrentConflict(d, failed[0], {feedbackA, allow, amps, maxA, minimumA,
                phases, phaseSwitchPending, conservativePhaseTransition, actualKW, measuredA}, command, feedback, writeAt);
            await this.stop(d, 'Sollstrom-Rueckmeldung widerspruechlich; Korrektur nicht sicher freigegeben oder bereits verbraucht'
                + ` [current:${diagnostic.at}:${diagnostic.gate}]`);
            return true;
        }
        const targetA = Math.min(lowerRollback ? feedbackA : d.lastA, amps, maxA);
        d.currentCorrection = {schema: 1, result: 'pending', attempt: 1, expectedA: d.lastA,
            observedA: feedbackA, sourceAt: feedback.ts, commandAt: command.ts,
            targetA, at: this.now(), deadline: this.now() + this.feedbackTimeoutMs(d),
            ...(lowerRollback ? {lowerRollback: true} : {})};
        this.invalidateAdoptionProof(d);
        await this.publishCurrentCorrection(d, 'pending');
        if (this.now() >= d.currentCorrection.deadline) {
            await this.stop(d, 'Sollstrom-Korrektur: Freigabefrist vor Dispatch abgelaufen');
            return true;
        }
        d.pending = {stage: 'current', amps: targetA, at: this.now(), start: false,
            correctionPrepared: true};
        await this.update(d, this.adapter.readMapping());
        return true;
    }

    // One bounded current-process observation, never a persisted permission.
    // Realtime independently rechecks actual ACK/electrical/phase evidence
    // before using it to qualify an automatic vehicle handoff. Ordinary polls
    // do not renew this marker or manufacture a new adoption generation.
    publishAdoptionProof(d, mapping, current, actualKW, phases, phasePending) {
        const generation = d.adoptionGeneration;
        if (d.adoptionProof || this.measurementSource || this.responseEvidence || this.responseCurrentA
            || !d.owned || d.recovering || d.pending || d.response || d.stopRequest || d.fault
            || d.recoveredAt <= 0 || !Number.isFinite(generation) || generation <= 0
            || generation !== Number(this.own('Control.RestartHandoffSince'))
            || generation > d.recoveredAt || d.recoveredAt > this.now() + 1000
            || this.own('Control.RestartHandoffActive') !== false || phasePending
            || ![1, 3].includes(phases) || d.confirmedPhases !== phases
            || !Number.isInteger(d.lastA) || d.lastA < 6 || d.lastA > 32
            || this.own(`Devices.Wallbox${d.wb}.OutputActive`) !== true
            || this.own(`Devices.Wallbox${d.wb}.OutputOwned`) !== true
            || this.number(d.ids.allow, this.measurementMaxAgeMs()) !== 1
            || this.number(d.ids.feedback, this.measurementMaxAgeMs()) !== d.lastA
            || !Number.isFinite(actualKW) || actualKW * 1000 <= WALLBOX_POWER_NOISE_TOLERANCE_W
            || current.some(value => !Number.isFinite(value))
            || (phases === 3 ? current.some(value => value <= 0.5)
                : current[0] <= 0.5 || current[1] > 1 || current[2] > 1)) return;
        const evidenceIds = [d.ids.allow, d.ids.feedback, mapping[`DP_WB${d.wb}_POWER`],
            ...[1, 2, 3].map(p => mapping[`DP_WB${d.wb}_L${p}_A`])];
        if (evidenceIds.some(id => {
            const state = this.state(id);
            return this.number(id, this.measurementMaxAgeMs()) === null
                || !Number.isFinite(state?.ts) || state.ts < generation;
        })) return;
        d.adoptionProof = {schema: 1, valid: true, generation, adoptedAt: d.recoveredAt,
            wb: d.wb, amps: d.lastA, phases};
        this.publish(d.wb, 'OutputAdoptionProof_JSON', JSON.stringify(d.adoptionProof));
    }

    // This is evidence of a real, already authorized startup write, not a
    // cached allocation or permission to initiate an unowned charger. Each
    // stage has one fixed communication/vehicle deadline; ordinary ticks must
    // neither refresh that deadline nor generate a new SQL snapshot.
    publishStartReservation(d, stage = null, stageAt = 0) {
        const pending = d.pending;
        const response = d.response;
        const amps = stage === 'vehicle_response' ? response?.amps : pending?.amps;
        const phases = Math.max(d.confirmedPhases || 1, d.phaseRequest?.phases || 1,
            response?.phaseChange ? d.phasePreviousPhases || 1 : 1);
        const valid = d.owned && !d.recovering && !d.stopRequest && !d.fault
            && ['current', 'allow', 'vehicle_response'].includes(stage)
            && Number.isInteger(amps) && amps >= 6 && amps <= 32
            && [1, 3].includes(phases) && Number.isFinite(stageAt) && stageAt > 0;
        const proof = valid ? {schema: 1, pending: true, stage, amps, phases, stageAt,
            validUntil: stageAt + (stage === 'vehicle_response'
                ? this.responseSettleTimeoutMs() : this.feedbackTimeoutMs(d))} : {schema: 1, pending: false};
        d.startReservation = valid ? proof : null;
        const json = JSON.stringify(proof);
        if (this.own(`Devices.Wallbox${d.wb}.OutputStartReservation_JSON`) !== json)
            this.publish(d.wb, 'OutputStartReservation_JSON', json);
    }

    hasStartReservation(d) {
        const proof = d.startReservation;
        if (!proof || !d.owned || d.recovering || d.stopRequest || d.fault
            || proof.stageAt > this.now() + 1000 || proof.validUntil < this.now()) return false;
        if (proof.stage === 'vehicle_response') return d.response?.start === true
            && d.response.ackId === d.ids.allow && d.response.ackValue === 1
            && d.response.ackAt === proof.stageAt;
        return d.pending?.start === true && d.pending.stage === proof.stage
            && d.pending.at === proof.stageAt && d.pending.amps === proof.amps;
    }

    measurementMaxAgeMs() {
        const seconds = Number(this.adapter.config.wallboxMeasurementMaxAgeS ?? 30);
        return (Number.isFinite(seconds) ? Math.max(5, seconds) : 30) * 1000;
    }

    feedbackTimeoutMs(d) {
        const seconds = Number(this.value(d.wb, 'FeedbackTimeoutS', 20));
        return (Number.isFinite(seconds) ? Math.max(1, seconds) : 20) * 1000;
    }

    responseSettleTimeoutMs() {
        const seconds = Number(this.adapter.config.wallboxResponseSettleTimeoutS ?? 45);
        return (Number.isFinite(seconds) ? Math.max(5, Math.min(120, seconds)) : 45) * 1000;
    }

    responseCurrentToleranceA() {
        const value = Number(this.adapter.config.wallboxResponseCurrentToleranceA ?? 1.5);
        return Number.isFinite(value) ? Math.max(0.5, Math.min(3, value)) : 1.5;
    }

    publishResponse(d, state, remainingS, status) {
        if (state !== 'vehicle_response') this.publishResponseProbe(d);
        this.publish(d.wb, 'ResponseState', state);
        this.publish(d.wb, 'ResponsePending', ['command_ack', 'vehicle_response', 'phase_transition', 'unavailable'].includes(state));
        this.publish(d.wb, 'ResponseRemaining_s', remainingS);
        this.publish(d.wb, 'ResponseStatus', status);
    }

    publishResponseProbe(d, proof = null) {
        const value = JSON.stringify(proof || {});
        if (this.own(`Devices.Wallbox${d.wb}.ResponseProbe_JSON`) !== value)
            this.publish(d.wb, 'ResponseProbe_JSON', value);
    }

    electricalResponse(d, mapping, current, actualKW, phasePending = false) {
        const response = d.response;
        const evidence = this.responseEvidence?.(d.wb);
        const modeledA = evidence?.currentA;
        const modeled = evidence?.valid === true && evidence?.assumed === true
            && Number.isFinite(modeledA) && modeledA >= 0;
        const unavailableModelResponse = () => {
            const status = 'Elektrische Schattenantwort nicht bewertbar; keine virtuelle Fahrzeugbestaetigung';
            this.publishResponse(d, 'unavailable', 0, status);
            return {waiting: true, status};
        };
        if (!response) {
            this.publishResponseProbe(d);
            return evidence?.assumed === true && !modeled ? unavailableModelResponse() : {waiting: false};
        }
        // In shadow, power is privately substituted while physical current
        // remains real. They are not a measured pair for our virtual command.
        this.publish(d.wb, 'ResponseMeasuredCurrent_A', evidence?.assumed === true ? null : Math.max(...current));
        this.publish(d.wb, 'ResponseMeasuredPower_W', evidence?.assumed === true ? null : actualKW * 1000);
        const feedbackId = response.ackId || d.ids.feedback;
        const expected = response.ackValue ?? response.amps;
        if (!response.ackAt && this.number(feedbackId, this.measurementMaxAgeMs()) === expected
            && this.state(feedbackId)?.ts > response.at) {
            response.ackAt = this.state(feedbackId).ts;
            this.publish(d.wb, 'ResponseAcknowledgedAt', response.ackAt);
            if (response.start === true && feedbackId === d.ids.allow && expected === 1)
                this.publishStartReservation(d, 'vehicle_response', response.ackAt);
        }
        if (!response.ackAt) {
            const remainingS = Math.max(0, Math.ceil((this.feedbackTimeoutMs(d)
                - (this.now() - response.at)) / 1000));
            if (remainingS <= 0) {
                const fault = `Befehlsbestaetigung fuer ${response.amps} A fehlt; Antwortzeit abgelaufen`;
                this.publishResponse(d, 'timeout', 0, fault);
                return {waiting: false, fault};
            }
            const status = `Stromvorgabe ${response.amps} A gesendet; Befehlsbestaetigung ausstehend (${remainingS} s)`;
            this.publishResponse(d, 'command_ack', remainingS, status);
            return {waiting: true, status};
        }
        // A device ACK confirms the configured current, not its electrical
        // uptake. For production require a new power/current poll after the
        // write. The isolated shadow hook is an explicitly ideal response;
        // all real measurement/error/phase/house gates run before this method.
        // A missing/invalid assumed response cannot fall back to another
        // controller's real load. Its draw is not our virtual vehicle uptake
        // and must not become a simulated over-current fault after the timer.
        if (evidence?.assumed === true && !modeled) return unavailableModelResponse();
        const usedCurrentIds = (phasePending || response.phaseChange || d.confirmedPhases === 3 ? [1, 2, 3] : [1])
            .map(phase => mapping[`DP_WB${d.wb}_L${phase}_A`]);
        const sourceIds = [mapping[`DP_WB${d.wb}_POWER`], ...usedCurrentIds];
        const postCommandMeasurement = modeled || sourceIds.every(id => {
            const state = this.measurementState(id);
            return state?.ack === true && !state.q && Number.isFinite(state.ts)
                && state.ts > response.at && state.ts >= response.ackAt
                && state.ts <= this.now() + 1000;
        });
        const measuredA = modeled ? modeledA : Math.max(...current);
        const tooHigh = measuredA > response.amps + this.responseCurrentToleranceA();
        if (phasePending && !tooHigh) {
            // The current-command ACK deadline above remains independent. An
            // expected native go-e phase pause is not a failed vehicle response.
            const remainingS = Math.max(0, Math.ceil((this.phaseSwitchTimeoutMs()
                - (this.now() - d.phaseRequest.since)) / 1000));
            const status = `EMS-Phasenwechsel laeuft; elektrische Pause/Wiederanlauf erwartet (${remainingS} s)`;
            this.publishResponse(d, 'phase_transition', remainingS, status);
            return {waiting: true, status};
        }
        // Existing anti-windup permits limited vehicle tapering, but a charger
        // drawing substantially less must not earn another current increase.
        const phaseTopologyMatches = !response.phaseChange || (actualKW > 0
            && (response.phases === 3
                ? current.every(value => value >= Math.max(0, response.amps - 3))
                : current[1] <= 1 && current[2] <= 1));
        // A new poll near the OLD setpoint is not uptake of an admitted
        // increase. The 3-A taper tolerance alone can otherwise certify
        // 11.6 A as the response to 12 -> 13 A and erase the bounded wait.
        const admitted = this.meterReservations.get(response);
        const increaseProgressRequired = !modeled && admitted && response.start !== true
            && !response.phaseChange && response.amps > response.previousAmps;
        const increaseProgress = !increaseProgressRequired
            || measuredCurrentIncrease(admitted, response.amps, current, actualKW * 1000, this.nominalVoltage());
        const takingCommand = measuredA >= Math.max(0, response.amps - 3)
            && phaseTopologyMatches && increaseProgress;
        if (postCommandMeasurement && !tooHigh && takingCommand) {
            if (increaseProgressRequired && increaseProgress && d.limitedProbeAttempts) d.limitedProbeAttempts = 0;
            d.response = null;
            if (response.start === true) this.publishStartReservation(d);
            this.publish(d.wb, 'ResponseConfirmedAt', this.now());
            this.publishResponse(d, modeled ? 'modeled' : 'confirmed', 0, modeled
                ? `Ideale elektrische Modellantwort ${measuredA} A angenommen; keine reale Fahrzeugbestaetigung`
                : `Neue elektrische Messung bestaetigt ${measuredA} A bei Vorgabe ${response.amps} A`);
            if (increaseProgressRequired && response.amps === response.previousAmps + 1)
                this.confirmedCurrentSteps.set(d, response);
            else this.confirmedCurrentSteps.delete(d);
            return {waiting: false};
        }
        const elapsed = Math.max(0, this.now() - response.ackAt);
        // Some cars retain a small current offset until the next command.
        // Sustained measured export can fund one bounded retry without
        // pretending that the preceding electrical response was confirmed.
        const gridIds = [mapping.DP_GRID_IMPORT, mapping.DP_GRID_EXPORT];
        const gridValues = gridIds.map(id => this.number(id, this.measurementMaxAgeMs()));
        const surplus = gridValues.every(Number.isFinite)
            && Math.abs(this.measurementState(gridIds[0])?.ts - this.measurementState(gridIds[1])?.ts) <= 5000
            && gridValues[1] - gridValues[0] >= admitted?.phases * this.nominalVoltage() + 50;
        const earlyCandidate = increaseProgressRequired && !phasePending && !response.phaseChange
            && postCommandMeasurement && !tooHigh && surplus
            && measuredA >= Math.max(6, response.amps - 3) && !increaseProgress;
        if (!earlyCandidate) response.surplusProbeSince = null;
        else if (!Number.isFinite(response.surplusProbeSince)) response.surplusProbeSince = Math.max(this.now(), response.ackAt);
        const earlyProbeAt = earlyCandidate ? response.surplusProbeSince + 10000 : null;
        const earlyProbeReady = earlyCandidate && this.now() >= earlyProbeAt
            && [...gridIds, ...sourceIds].every(id => this.measurementState(id)?.ts >= earlyProbeAt);
        const remainingS = Math.max(0, Math.ceil((this.responseSettleTimeoutMs() - elapsed) / 1000));
        const remainingAttempts = Math.max(0, 2 - (d.limitedProbeAttempts || 0));
        this.publishResponseProbe(d, earlyProbeReady && remainingS > 0 && remainingAttempts > 0
            ? {schema: 1, valid: true, commandAt: response.at, ackAt: response.ackAt,
                amps: response.amps, nextA: response.amps + 1, phases: admitted.phases,
                qualifiedAt: earlyProbeAt, observedAt: this.now(), remainingAttempts,
                validUntil: Math.min(this.now() + 10000, response.ackAt + this.responseSettleTimeoutMs())} : null);
        if (remainingS > 0) {
            const detail = postCommandMeasurement ? `Ist ${measuredA} A / Soll ${response.amps} A${increaseProgressRequired && !increaseProgress ? '; messbarer Strom-/Leistungsanstieg noch nicht belegt' : ''}`
                : 'noch keine neue Leistung-/Strommessung nach dem Befehl';
            const status = `Befehl bestaetigt; Fahrzeugantwort abwarten: ${detail}; noch ${remainingS} s`;
            this.publishResponse(d, 'vehicle_response', remainingS, status);
            return {waiting: true, status, increaseBlocked: earlyProbeReady, earlyProbeAt: earlyProbeReady ? earlyProbeAt : null};
        }
        if (!postCommandMeasurement || tooHigh) {
            const fault = !postCommandMeasurement
                ? 'Neue elektrische Fahrzeugmessung nach bestaetigtem Befehl fehlt; Antwortzeit abgelaufen'
                : `Fahrzeugstrom ${measuredA} A bleibt ueber bestaetigter Vorgabe ${response.amps} A; Antwortzeit abgelaufen`;
            this.publishResponse(d, 'timeout', 0, fault);
            return {waiting: false, fault};
        }
        const status = response.phaseChange && !phaseTopologyMatches
            ? `Elektrische Phasenantwort fuer ${response.phases}P noch nicht belegt; Antwortzeit abgelaufen, keine weitere Erhoehung`
            : `Fahrzeug nimmt nur ${measuredA} A bei Vorgabe ${response.amps} A ab; Antwortzeit abgelaufen, keine weitere Erhoehung`;
        this.publishResponse(d, 'limited', 0, status);
        if (response.start === true) this.publishStartReservation(d);
        return {waiting: response.phaseChange === true,
            increaseBlocked: Boolean(increaseProgressRequired && !increaseProgress), status};
    }

    phaseControlMode(d) {
        if (this.value(d.wb, 'PhaseSwitchEnabled', false) !== true) return 'fixed';
        // Existing independent scripts remain the phase authority after an
        // upgrade. Following an EMS request requires an explicit contract.
        return this.value(d.wb, 'PhaseControlMode', 'script');
    }

    phaseSwitchTimeoutMs() {
        const seconds = Number(this.adapter.config.wallboxPhaseSwitchTimeoutS ?? 180);
        return (Number.isFinite(seconds) ? Math.max(30, Math.min(900, seconds)) : 180) * 1000;
    }

    phaseRequestState(d, mode, desiredPhases, confirmedPhases) {
        const pending = mode === 'ems' && desiredPhases !== confirmedPhases;
        if (!pending) d.phaseRequest = null;
        else if (!d.phaseRequest || d.phaseRequest.phases !== desiredPhases)
            d.phaseRequest = {phases: desiredPhases, since: this.now(), timedOut: false,
                targetAt: this.state(`${this.adapter.namespace}.Control.Targets.Wallbox${d.wb}_Phases`)?.lc
                    ?? this.state(`${this.adapter.namespace}.Control.Targets.Wallbox${d.wb}_Phases`)?.ts};
        // Retain only a transition observed while this session owned a live
        // charger. An OFF during its bounded native phase pause is not a
        // fresh authorization to turn it back ON.
        if (pending && !this.phaseAllowPauses.get(d) && d.owned && !d.recovering
            && !d.stopRequest && !d.fault
            && this.own(`Devices.Wallbox${d.wb}.OutputActive`) === true
            && this.number(d.ids.allow, this.measurementMaxAgeMs()) === 1) {
            this.phaseAllowPauses.set(d, {phases: desiredPhases, targetAt: d.phaseRequest.targetAt,
                until: d.phaseRequest.since + this.phaseSwitchTimeoutMs(), observedOff: false});
        }
        if (this.phaseAllowPauses.get(d) && (mode !== 'ems' || desiredPhases !== this.phaseAllowPauses.get(d).phases
            || this.now() >= this.phaseAllowPauses.get(d).until)) this.phaseAllowPauses.delete(d);
        const elapsedMs = pending ? Math.max(0, this.now() - d.phaseRequest.since) : 0;
        const timeoutMs = this.phaseSwitchTimeoutMs();
        if (pending && elapsedMs >= timeoutMs) d.phaseRequest.timedOut = true;
        const timedOut = pending && d.phaseRequest.timedOut;
        const remainingS = pending && !timedOut ? Math.ceil((timeoutMs - elapsedMs) / 1000) : 0;
        const status = timedOut
            ? `Phasenumschaltung nicht bestaetigt: Soll ${desiredPhases}P / bestaetigt ${confirmedPhases}P; Zeitlimit erreicht, Ausgang gesperrt bis Bestaetigung oder Ruecknahme der Phasenvorgabe`
            : pending
                ? `Warten auf go-e-Phasenumschaltung: Soll ${desiredPhases}P / bestaetigt ${confirmedPhases}P; noch ${remainingS} s`
                : mode === 'script' ? `Skript-Phasenfuehrung: bestaetigt ${confirmedPhases}P`
                    : mode === 'ems' ? `EMS-Phasenvorgabe bestaetigt: ${confirmedPhases}P`
                        : `Feste Phasenkonfiguration: ${confirmedPhases}P`;
        this.publish(d.wb, 'PhaseControlMode', mode);
        this.publish(d.wb, 'PhaseSwitchPending', pending);
        this.publish(d.wb, 'PhaseSwitchElapsed_s', Math.floor(elapsedMs / 1000));
        this.publish(d.wb, 'PhaseSwitchRemaining_s', remainingS);
        this.publish(d.wb, 'PhaseSwitchTimedOut', timedOut);
        this.publish(d.wb, 'PhaseSwitchStatus', status);
        return {pending, timedOut, status};
    }

    // ioBroker puts ack=false on a writable state while the device responds.
    // Only our exact, bounded in-flight write may use the last confirmed value
    // for safety calculations. It is never accepted as a device acknowledgement.
    feedbackValue(d, key, maxAge) {
        const id = key === 'allow' ? d.ids.allow : d.ids.feedback;
        const value = this.number(id, maxAge);
        if (value !== null) {
            d.confirmedFeedback[key] = {value, ts: this.state(id).ts};
            return value;
        }
        const state = this.state(id);
        const expected = d.expectedFeedback[key];
        if (d.owned && expected && state?.ack === false && !state.q
            && Number.isFinite(state.ts) && state.ts >= expected.at
            && state.ts <= this.now() + 1000 && Number(state.val) === expected.value
            && this.now() - expected.at <= this.feedbackTimeoutMs(d)) {
            const confirmed = d.confirmedFeedback[key];
            return confirmed && this.now() - confirmed.ts <= maxAge
                && confirmed.ts <= this.now() + 1000 ? confirmed.value : null;
        }
        return null;
    }

    waitForIdle() {
        if (!this.busy) return Promise.resolve();
        return new Promise(resolve => this.idleWaiters.push(resolve));
    }

    hasActiveOwnedOutput() {
        return this.devices.some(d => d.owned
            && this.own(`Devices.Wallbox${d.wb}.OutputActive`) === true);
    }

    finishRestartHandoff() {
        // The global fence covers every retained output. A completed or
        // rejected adoption must not terminate the protection of another car.
        // During initialize() not all retained devices have been classified.
        if (!this.ready || this.devices.some(d => d.recovering)) return;
        this.adapter.setCompatState(`${this.adapter.namespace}.Control.RestartHandoffActive`, false, true);
    }

    restartHandoffWaiting(d) {
        const handoffSince = Number(this.own('Control.RestartHandoffSince') || 0);
        const now = this.now();
        if (!d.recovering || this.own('Control.RestartHandoffActive') !== true
            || !(handoffSince > 0 && handoffSince <= now + 1000)) return false;
        const deadline = handoffSince + restartHandoffTimeoutMs(this.adapter.config.wallboxRestartHandoffTimeoutS);
        if (now <= deadline) return true;
        // A qualification started within the startup budget gets its full
        // settle interval plus controller scheduling margin. This is anchored
        // to that original deadline; invalid data cannot renew it indefinitely.
        const configuredSettle = Number(this.adapter.config.wallboxRestartHandoffSettleS ?? 10);
        const settleMs = (Number.isFinite(configuredSettle) ? Math.max(0, Math.min(120, configuredSettle)) : 10) * 1000;
        const configuredCycle = Number(this.adapter.config.slowCycleS ?? 5);
        const marginMs = Math.max(30000, (Number.isFinite(configuredCycle) ? Math.max(2, Math.min(60, configuredCycle)) : 5) * 2000);
        return d.handoffReadySince > 0 && d.handoffReadySince <= deadline
            && d.handoffReadySince >= handoffSince && this.restartDataFresh()
            && now <= deadline + settleMs + marginMs;
    }

    restartDataFresh() {
        const handoffSince = Number(this.own('Control.RestartHandoffSince') || 0);
        if (handoffSince <= 0) return false;
        const plan = this.state(`${this.adapter.namespace}.Plan.Valid`);
        const planLastUpdate = Number(this.own('Plan.LastUpdate') || 0);
        const systemLastUpdate = Number(this.own('System.LastUpdate') || 0);
        const controlLastUpdate = Number(this.own('Control.LastUpdate') || 0);
        const fresh = state => state?.ack === true && !state.q
            && Number(state.ts) >= handoffSince && Number(state.ts) <= this.now() + 1000;
        const fallback = this.state(`${this.adapter.namespace}.Control.PlanFallbackActive`);
        const control = this.state(`${this.adapter.namespace}.Control.Valid`);
        const live = fallback?.val === true && control?.val === true && fresh(fallback) && fresh(control);
        const planned = plan?.val === true && plan.ack === true && !plan.q
            && Number.isFinite(planLastUpdate) && planLastUpdate >= handoffSince
            && planLastUpdate <= this.now() + 1000;
        return (planned || live) && [systemLastUpdate, controlLastUpdate]
            .every(timestamp => Number.isFinite(timestamp) && timestamp >= handoffSince
                && timestamp <= this.now() + 1000);
    }

    productionEnabled(d) {
        return this.value(d.wb, 'Present', true)
            && this.own(`Devices.Wallbox${d.wb}.Present`) === true
            && this.value(d.wb, 'ControlEnabled', false)
            && this.own(`Devices.Wallbox${d.wb}.ControlEnabled`) === true;
    }

    enabledDevices() { return this.devices.filter(d => this.productionEnabled(d)); }

    mode(active, dhw) {
        if (this.alphaEnabled()) return active && dhw ? 'ALPHA_WALLBOX_DHW'
            : active ? 'ALPHA_WALLBOX' : dhw ? 'ALPHA_DHW' : 'ALPHA_READY';
        return active && dhw ? 'WALLBOX_DHW_COMBINED'
            : active ? 'WALLBOX_SINGLE_TEST' : dhw ? 'DHW_PRODUCTION' : 'SIMULATION';
    }

    booleanInput(id) {
        const state = this.state(id);
        if (!state || state.q) return null;
        const value = state.val;
        if (value === true || value === 1 || value === '1') return true;
        if (value === false || value === 0 || value === '0') return false;
        return null;
    }

    freshValue(id, maxAge = 15000) {
        if (!id) return null;
        const state = this.state(id);
        if (!state || state.val === null || state.val === '' || state.ack !== true
            || !Number.isFinite(state.ts) || (state.q && state.q !== 0) || this.now() - state.ts > maxAge
            || state.ts > this.now() + 1000) return null;
        return state.val;
    }

    staticValue(id) {
        if (!id) return null;
        const state = this.state(id);
        if (!state || state.val === null || state.val === '' || state.ack !== true
            || !Number.isFinite(state.ts) || state.ts <= 0 || (state.q && state.q !== 0)
            || state.ts > this.now() + 1000) return null;
        return state.val;
    }

    gridOperatorLimit(mapping) {
        if (groupAccountingEnabled(this.adapter.config)) {
            return evaluateRuntimeGroup({config: this.adapter.config, mapping,
                namespace: this.adapter.namespace, getState: id => this.measurementState(id),
                now: this.now()});
        }
        const legacyConfigured = Boolean(mapping.DP_PAR14A);
        const lpcConfigured = Boolean(mapping.DP_LPC_STATE || mapping.DP_LPC_LIMIT);
        const legacyValue = this.staticValue(mapping.DP_PAR14A);
        const legacyBoolean = [true, 1, '1'].includes(legacyValue) ? true
            : [false, 0, '0'].includes(legacyValue) ? false : null;
        const legacyActive = !legacyConfigured || legacyBoolean === null ? legacyBoolean
            : this.adapter.config.par14aActiveHigh === false ? !legacyBoolean : legacyBoolean;
        const rawLimit = this.freshValue(mapping.DP_LPC_LIMIT);
        const legacyBudget = gridConstraints.binaryContactBudget(this.adapter.config,
            this.freshValue(mapping.DP_PAR14A_LIMIT));
        const result = gridConstraints.evaluateConsumptionLimit({
            legacyConfigured,
            legacyActive,
            legacyLimitW: Number(this.adapter.config.par14aLimitW ?? 4200), legacyBudget,
            lpcConfigured,
            lpcState: this.freshValue(mapping.DP_LPC_STATE),
            lpcLimitW: rawLimit === null ? null : Number(rawLimit)
        });
        if (!result.valid || !result.active
            || this.own('Devices.HeatPump.Present') !== true) return result;
        const id = this.adapter.config.heatPumpPowerId || mapping.DP_HEAT_PUMP_POWER;
        const ageState = this.state(`${this.adapter.namespace}.Config.HeatPumpPowerMaxAge_s`);
        const ageS = ageState ? ageState.val : this.adapter.config.heatPumpPowerMaxAgeS ?? 30;
        const power = evaluateHeatPumpPower({id, state: this.measurementState(id), now: this.now(),
            unit: this.adapter.config.heatPumpPowerUnit ?? 'W',
            scope: this.adapter.config.heatPumpPowerScope ?? 'total',
            maxAgeMs: typeof ageS === 'boolean' || ageS === null || ageS === '' ? NaN : Number(ageS) * 1000});
        if (!power.valid || power.scope !== 'total') {
            return {valid: false, active: true, budgetW: 0,
                reason: 'Wärmepumpenleistung für gemeinsames LPC-Budget fehlt/ungueltig: '
                    + (power.scope === 'inverter' ? 'Inverter-Teilleistung ist keine Gesamtleistung' : power.reason)};
        }
        const heatPumpW = power.watts;
        const remainingW = Math.max(0, result.budgetW - heatPumpW);
        return {...result, budgetW: Math.floor(remainingW),
            reason: `${result.reason}; Wärmepumpe ${Math.round(heatPumpW)} W; Wallbox-Rest ${Math.floor(remainingW)} W`};
    }

    groupWriteProblem(d, key, value) {
        if (!groupAccountingEnabled(this.adapter.config) || key === 'allow' && value === 0) return '';
        const limit = this.gridOperatorLimit(this.adapter.readMapping());
        if (!limit.valid) return limit.reason;
        const amps = key === 'command' ? value : d.pending?.amps || d.lastA;
        const voltage = this.nominalVoltage();
        const phases = Math.max(d.confirmedPhases || 1, d.phaseRequest?.phases || 1,
            d.response?.phaseChange ? d.phasePreviousPhases || 1 : 1);
        if (!Number.isFinite(voltage) || !Number.isFinite(amps) || amps <= 0
            || ![1, 3].includes(phases)) return 'Gruppenbudget: elektrische Stellwirkung ungueltig';
        // Diagnostic/target rounding may not authorize a fractional watt above
        // a newly binding hard group ceiling immediately before dispatch.
        const check = checkGroupCommand(limit, `Wallbox${d.wb}`, amps * phases * voltage);
        if (!check.allowed) return check.reason;
        if (phases === 3 && !(d.activeSince > 0)) {
            const group = deviceGroupLimit(limit, `Wallbox${d.wb}`);
            if (!group.valid) return group.reason;
            const minimumA = Math.max(6, Number(this.value(d.wb, 'MinCurrent3pA', 6)));
            const marginW = Math.max(0, Number(this.own('Config.WallboxStartReserve_W') ?? 300));
            if (!Number.isFinite(minimumA) || !Number.isFinite(marginW))
                return 'Gruppenbudget: 3P-Startreserve ungueltig';
            if (group.maximumW !== null && group.maximumW < minimumA * phases * voltage + marginW)
                return 'Gruppenbudget: freie 3P-Startreserve fehlt';
        }
        return '';
    }

    combinedMode(_mapping) {
        const enabled = this.enabledDevices();
        const scopeConfirmed = enabled.length === 1
            || (this.alphaEnabled() && enabled.length > 1);
        const allArmed = enabled.length > 0
            && enabled.every(d => this.value(d.wb, 'ProductionArmed', false));
        return scopeConfirmed && allArmed
            && this.own('Devices.MyPV_DHW.ControlEnabled') === true
            && this.own('Config.DHWParallelDistributionEnabled') === true
            && this.adapter.config.combinedProductionArmed === true;
    }

    dhwActualPower(mapping) {
        // Match the EHZ output controller's CFG.dataMaxAgeMs. Its Modbus
        // measurements are not subject to the go-e or 10-s grid-meter timeout.
        const maxAgeMs = 120000;
        const ids = [1, 2, 3].map(phase =>
            this.adapter.config[`dhwOutput${phase}Id`] || mapping[`DP_DHW_OUTPUT${phase}`]);
        if (ids.some(Boolean)) {
            const values = ids.map(id => this.number(id, maxAgeMs));
            return ids.every(Boolean) && values.every(value => value !== null && value >= 0)
                ? values.reduce((total, value) => total + value, 0) : NaN;
        }
        return this.number(`${this.adapter.namespace}.Actual.MyPV_DHW_W`, maxAgeMs) ?? NaN;
    }

    coordinatedLoadReservation(wb) {
        const context = this.adapter.engineContext;
        if (typeof context?.coordinatedEnergyEnabled !== 'function' || !context.coordinatedEnergyEnabled()) return null;
        if (typeof context.coordinatedConsumptionLoads !== 'function') return {valid: false, otherW: 0};
        try {
            const loads = context.coordinatedConsumptionLoads();
            const ownW = loads.wallboxesW?.[wb];
            return loads.valid && Number.isFinite(ownW) && Number.isFinite(loads.totalW)
                ? {valid: true, otherW: Math.max(0, loads.totalW - ownW)} : {valid: false, otherW: 0};
        } catch (_) { return {valid: false, otherW: 0}; }
    }

    currentPriceAuthorization(wb) {
        const context = this.adapter.engineContext;
        const enabled = this.own(`Config.Wallbox${wb}PriceChargingEnabled`) === true;
        const revoked = {enabled, allowed: false, gridW: 0};
        if (typeof context?.priceChargingAuthorization !== 'function') return revoked;
        try { return context.priceChargingAuthorization(`Wallbox${wb}`, null, this.now()); }
        catch (_) { return revoked; }
    }

    manualEnergyAuthorization(wb) {
        const context = this.adapter.engineContext;
        if (typeof context?.wallboxManualEnergyAuthorization !== 'function') return false;
        try { return context.wallboxManualEnergyAuthorization(wb) === true; }
        catch (_) { return false; }
    }

    establishedSelectedOwner(d) {
        return d.owned && d.valid && !d.recovering && !d.stopRequest && !d.fault
            && !d.pending?.start && d.activeSince > 0
            && this.own(`Devices.Wallbox${d.wb}.OutputActive`) === true
            && Number(this.own('Control.SelectedWallbox')) === d.wb
            && this.responseEvidence?.(d.wb)?.assumed !== true;
    }

    peerIdleReleaseConfirmed(d, mapping) {
        // Only physical post-release evidence can distinguish an empty
        // charger's allow=1 from a second car enabled to draw. Never infer
        // absence from NULL, a shadow response or an unfinished operation.
        if (!d.valid || d.owned || d.recovering || d.pending || d.stopRequest
            || d.response || d.phaseRequest || d.phaseTransitionUntil > this.now()
            || d.activeSince > 0 || d.fault
            || this.own(`Devices.Wallbox${d.wb}.OutputActive`) === true
            || this.own(`Devices.Wallbox${d.wb}.OutputOwned`) === true
            || this.own(`Devices.Wallbox${d.wb}.StopPowerPending`) === true
            || this.own(`Devices.Wallbox${d.wb}.ResponsePending`) === true
            || this.own(`Devices.Wallbox${d.wb}.PhaseSwitchPending`) === true
            || this.responseEvidence?.(d.wb)?.assumed === true) return false;
        const maxAgeMs = this.measurementMaxAgeMs();
        const physicalNumber = id => this.measurementProblem(id, maxAgeMs) ? null
            : Number(this.measurementState(id).val);
        if (physicalNumber(d.ids.allow) !== 1 || physicalNumber(d.ids.error) !== 0
            || this.measurementProblem(d.ids.connection, maxAgeMs, false)
            || this.measurementState(d.ids.connection)?.val !== true) return false;
        const allow = this.measurementState(d.ids.allow);
        // Repeated allow polls advance ts but not the actual ON edge. A
        // malformed explicit lc is not permission to use an older sample.
        const edge = allow.lc === undefined ? allow.ts : allow.lc;
        if (!Number.isFinite(edge) || edge <= 0 || edge > allow.ts) return false;
        const carId = mapping[`DP_WB${d.wb}_CAR`];
        if (physicalNumber(carId) !== 1 || this.measurementState(carId).ts < edge) return false;
        const ids = [mapping[`DP_WB${d.wb}_POWER`],
            ...[1, 2, 3].map(p => mapping[`DP_WB${d.wb}_L${p}_A`])];
        const values = ids.map(physicalNumber);
        const powerKW = normalizeWallboxPowerKW(values[0]);
        return powerKW !== null && powerKW * 1000 <= WALLBOX_POWER_NOISE_TOLERANCE_W
            && values.slice(1).every(value => value !== null && value >= 0 && value <= 0.5)
            && ids.every(id => this.measurementState(id)?.ts >= edge);
    }

    idlePeerCanRemainReleased(owner, peer, mapping) {
        return this.establishedSelectedOwner(owner) && this.peerIdleReleaseConfirmed(peer, mapping);
    }

    async enforceAlphaAuthority(d, mapping) {
        if (!this.alphaEnabled() || d.recovering || d.owned || !d.valid
            || !this.productionEnabled(d) || !this.value(d.wb, 'ProductionArmed', false)
            || !this.adapter.config.globalWriteEnabled
            || this.own('System.RealOutputsEnabled') !== true) return false;
        const allow = this.number(d.ids.allow, this.measurementMaxAgeMs());
        if (allow !== 1) return false;
        // Only sequential operation needs the legacy idle-peer exception:
        // claiming its OFF creates an owned-peer interlock for the running car.
        // Parallel operation can safely stop the idle peer without interrupting
        // an established owner. Leaving allow=1 there would permit autonomous
        // charging on replug, before the next poll and without an EMS budget.
        if (!this.parallelEnabled() && this.devices.some(owner => owner.wb !== d.wb
            && this.idlePeerCanRemainReleased(owner, d, mapping))) return false;
        // Alpha takeover never adopts an unknown running command. It first
        // claims only the stop operation, obtains a confirmed OFF state and
        // then lets the normal EMS start sequence create a new owned command.
        d.owned = true;
        await this.adapter.setCompatState(`${this.adapter.namespace}.Devices.Wallbox${d.wb}.OutputOwned`, true, true);
        this.publish(d.wb, 'OutputActive', false);
        this.publish(d.wb, 'OutputCommand_A', 0);
        await this.stop(d, 'ALPHA-Uebernahme: fremde Ladefreigabe sicher ausschalten');
        return true;
    }

    async initialize() {
        this.busy = true;
        try { await this.initializeDevices(); }
        finally {
            this.busy = false;
            for (const resolve of this.idleWaiters.splice(0)) resolve();
        }
    }

    async initializeDevices() {
        const mapping = this.adapter.readMapping();
        for (let wb = 0; wb < 3; wb++) {
            const ids = {};
            for (const [key, suffix] of Object.entries({command: 'AmpereOutputId', allow: 'AllowOutputId',
                feedback: 'AmpereFeedbackId', connection: 'ConnectionId', error: 'ErrorId',
                available: 'AvailableCurrentId', phaseMode: 'PhaseModeId'})) {
                ids[key] = String(this.value(wb, suffix, '')).trim();
            }
            if (!ids.phaseMode) ids.phaseMode = String(mapping[`DP_WB${wb}_PHASE_MODE`] || '').trim();
            const d = {wb, ids, owned: false, recovering: false, wasOwned: false, wasActive: false,
                recoveredAt: 0, handoffReadySince: 0, activeSince: 0, pending: null, lastA: 0, lastAt: 0,
                startReservation: null,
                shortfallSince: 0, minimumChargeFloor: null, minimumChargeBelowAt: 0, minimumChargeCompletedAt: 0, stopRequest: null,
                confirmedFeedback: {}, expectedFeedback: {},
                confirmedPhases: 0, phaseTransitionUntil: 0, phaseRequest: null, response: null,
                fault: '', valid: false};
            this.devices.push(d);
            this.setSequenceResume(d, false);
            d.error5Resume = null;
            d.wasOwned = this.own(`Devices.Wallbox${wb}.OutputOwned`) === true;
            d.wasActive = this.own(`Devices.Wallbox${wb}.OutputActive`) === true;
            try {
                const saved = JSON.parse(this.own(`Devices.Wallbox${wb}.CurrentCorrection_JSON`) || '{}');
                if (saved.at > 0) d.currentCorrection = saved;
            } catch { d.currentCorrection = {result: 'pending', at: this.now()}; }
            // Invalidate before object/foreign-state reads, even if startup
            // later fails. Retained output flags alone never renew this proof.
            this.invalidateAdoptionProof(d);
            d.adoptionGeneration = this.own('Control.RestartHandoffActive') === true
                ? Number(this.own('Control.RestartHandoffSince')) : 0;
        }
        const outputIds = this.devices.flatMap(d => [d.ids.command, d.ids.allow]).filter(Boolean);
        // Validate every target before reading live feedback. If a foreign read
        // fails during startup, shutdown still knows every validated old owner.
        const validations = await Promise.allSettled(this.devices.map(async d => {
            const {wb, ids} = d;
            if (ids.command && ids.allow && ids.command !== ids.allow && ids.feedback
                && ids.connection && ids.error && mapping[`DP_WB${wb}_CAR`] && mapping[`DP_WB${wb}_SOC`]
                && ![ids.command, ids.allow].some(id => outputIds.filter(other => other === id).length > 1
                    || id === this.adapter.config.dhwSetpointId)) {
                const objects = await Promise.all([ids.command, ids.allow]
                    .map(id => this.adapter.getForeignObjectAsync(id)));
                d.valid = objects.every(o => o?.type === 'state'
                    && o.common?.write === true && o.common?.type === 'number');
            }
            d.owned = d.valid && d.wasOwned;
        }));
        const validationErrors = validations.filter(result => result.status === 'rejected');
        if (validationErrors.length) throw new AggregateError(validationErrors.map(result => result.reason),
            'Wallbox-Ausgangsmetadaten konnten nicht sicher geprueft werden');
        for (const d of this.devices) {
            const {wb, ids} = d;
            const definitions = {OutputActive: false, OutputOwned: false, OutputCommand_A: 0, OutputReservedPower_W: 0,
                OutputAdoptionProof_JSON: '{"schema":1,"valid":false}',
                OutputStartReservation_JSON: '{"schema":1,"pending":false}',
                Error5Resume_JSON: '{"schema":1,"valid":false}',
                OutputPhases: 1, OutputStatus: 'Simulation; Ausgang gesperrt', OutputLastWrite: 0,
                OutputFault: '', IncreaseBudget_JSON: '{}', LastStopSourceDiagnostics_JSON: '{}', LastStopReason: '', LastStopAt: 0,
                StopDelayActive: false, StopDelayRemaining_s: 0,
                FeedbackCurrent_A: 0, AvailableCurrent_A: 0,
                ConfirmedPhases: 1, PhaseTransitionActive: false, PhaseControlMode: 'fixed',
                PhaseSwitchPending: false, PhaseSwitchElapsed_s: 0, PhaseSwitchRemaining_s: 0,
                PhaseSwitchTimedOut: false, PhaseSwitchStatus: ''};
            Object.assign(definitions, {ResponseState: 'idle', ResponsePending: false,
                ResponseRemaining_s: 0, ResponseStatus: '', ResponseConfirmedAt: 0,
                ResponseCommand_A: 0, ResponsePreviousCommand_A: 0, ResponseSentAt: 0,
                ResponseAcknowledgedAt: 0, ResponseMeasuredCurrent_A: null, ResponseMeasuredPower_W: null,
                ResponseProbe_JSON: '{}'});
            Object.assign(definitions, {NoDrawPause_JSON: '', NoDrawPaused: false,
                NoDrawElapsed_s: 0, NoDrawRemaining_s: 0, NoDrawRetryAfter: 0});
            for (const [key, initial] of Object.entries(definitions)) {
                await this.adapter.queueCompatState(`${this.adapter.namespace}.Devices.Wallbox${wb}.${key}`,
                    initial, {type: initial === null ? 'number' : typeof initial,
                        role: key.endsWith('_JSON') ? 'json' : typeof initial === 'boolean' ? 'indicator' : 'value'});
            }
            // Create the diagnostic object before invalidating a retained proof.
            this.clearError5Resume(d);
            this.publishResponseProbe(d);
            const subscribe = [...Object.values(ids), ...['CAR', 'SOC', 'ALLOW', 'POWER', 'L1_A', 'L2_A', 'L3_A']
                .map(key => mapping[`DP_WB${wb}_${key}`])].filter(Boolean);
            for (const id of new Set(subscribe)) {
                await this.adapter.subscribeForeignStatesAsync(id);
                const readRevision = this.adapter.inputStates?.beginRead();
                const before = this.adapter.stateCache.get(id);
                const s = await this.adapter.getForeignStateAsync(id);
                if (typeof this.adapter.acceptInputState === 'function')
                    this.adapter.acceptInputState(id, s, 'output-initial-read', readRevision);
                else if (s && this.adapter.stateCache.get(id) === before) this.adapter.stateCache.set(id, s);
            }
        }
        for (const d of this.devices) {
            this.publishStartReservation(d);
            this.publish(d.wb, 'OutputFault', '');
            this.publish(d.wb, 'StopDelayActive', false);
            this.publish(d.wb, 'StopDelayRemaining_s', 0);
            d.owned = d.valid && d.wasOwned;
            d.recovering = d.owned && d.wasActive;
            if (d.owned && d.currentCorrection?.result === 'pending') {
                await this.stop(d, 'Neustart: ungeklärte Sollstrom-Korrektur nicht uebernehmen');
                continue;
            }
            if (d.recovering) {
                this.publish(d.wb, 'OutputStatus', 'Neustart: sichere Wiederuebernahme wird geprueft');
                this.adapter.log.info?.(`Wallbox ${d.wb}: Restart handoff with ${restartHandoffTimeoutMs(this.adapter.config.wallboxRestartHandoffTimeoutS) / 1000} s startup budget; final stabilization has its own time reserve`);
            } else if (d.owned) await this.stop(d, 'Neustart: unvollstaendigen Auftrag stoppen');
            else {
                this.publish(d.wb, 'OutputActive', false);
                this.publish(d.wb, 'OutputOwned', false);
                this.publish(d.wb, 'OutputCommand_A', 0);
                this.publish(d.wb, 'OutputReservedPower_W', 0);
                if (d.wasOwned && !d.valid) {
                    d.fault = 'Neustart: vorheriger Auftrag wegen ungueltiger Ausgangskonfiguration nicht uebernehmbar';
                    this.publish(d.wb, 'OutputFault', d.fault);
                    this.publish(d.wb, 'OutputStatus', d.fault);
                }
            }
        }
        this.ready = true;
        if (this.own('Control.RestartHandoffActive') === true) this.finishRestartHandoff();
    }

    gridPair(mapping) {
        return this.gridMeasurement.read(id => {
            const source = this.measurementState(id);
            return source ? {...source, val: this.number(id, SMA_GRID_MAX_AGE_MS)} : null;
        }, mapping.DP_GRID_IMPORT, mapping.DP_GRID_EXPORT,
            this.now(), this.adapter.config.gridPairTimestampMode || 'publication');
    }

    async send(d, key, value, replacedCurrent = null) {
        if (!d.valid || !['command', 'allow'].includes(key)) throw new Error('Ausgang nicht freigegeben/konfiguriert');
        if (key === 'command' && (!Number.isInteger(value) || value < 6 || value > 32))
            throw new Error('Ungueltiger Ladestrom');
        if (key === 'allow' && ![0, 1].includes(value)) throw new Error('Ungueltige Ladefreigabe');
        if (this.stopping && (key !== 'allow' || value !== 0)) throw new Error('Adapter wird beendet');
        if ((key === 'command' || value === 1) && (!this.adapter.config.globalWriteEnabled
            || this.own('System.RealOutputsEnabled') !== true || !this.productionEnabled(d)
            || !this.value(d.wb, 'ProductionArmed', false))) {
            throw new Error('Schreibfreigabe waehrend der Ausgangssequenz entzogen');
        }
        if ((key === 'command' || value === 1)) {
            const pair = this.gridPair(this.adapter.readMapping());
            if (!pair.valid || pair.held) throw new Error('Netzbezug/Einspeisung ohne frischen gemeinsamen Zeitbezug');
        }
        const mapping = this.adapter.readMapping();
        const groupAdmissionProblem = this.groupWriteProblem(d, key, value);
        if (groupAdmissionProblem) throw new Error(groupAdmissionProblem);
        if (key === 'command' && value > d.lastA && d.owned && d.activeSince > 0 && d.pending?.start === false
            && this.number(d.ids.allow, this.measurementMaxAgeMs()) === 1) {
            const problem = this.parallelWriteProblem(d, key, value, mapping);
            // Reject the proposed increase without generating a fictitious ACK.
            // Even the existing current must still fit all of its live limits.
            if (problem === 'Parallelbetrieb: Speicherfreigabe fuer Wallbox-Schritt fehlt'
                && !this.parallelWriteProblem(d, 'command', d.lastA, mapping)) {
                const error = new Error(problem);
                error.code = 'WALLBOX_STEP_BACKING_UNAVAILABLE';
                throw error;
            }
        }
        let currentWitness = null;
        if (key === 'command' && d.pending?.stage === 'current' && d.pending.start === false) {
            const captureAt = this.now();
            telemetryBridge(this, d, this.adapter.readMapping(), this.telemetryBridgeProofs,
                {captureOnly: true, capturePending: true});
            const witness = this.telemetryBridgeProofs.get(d);
            if (witness?.at >= captureAt && this.now() - witness.at <= 1000) currentWitness = witness;
            // A lower replacement does not erase an already-sent setpoint.
            // Carry only the exact previous command's private witness.
            const previous = this.unacknowledgedCurrentProofs.get(replacedCurrent);
            if (!currentWitness && previous?.pending === replacedCurrent
                && d.response?.at === previous.commandAt && d.response.amps === previous.commandA
                && !d.response.phaseChange && value <= previous.commandA) {
                currentWitness = previous;
            }
            if (currentWitness && value < d.lastA && d.response?.amps === d.lastA
                && d.response.start === false && !d.response.phaseChange && d.response.ackAt > d.response.at
                && Number.isInteger(d.response.previousAmps) && d.response.previousAmps <= 32
                && d.response.previousAmps > d.lastA) {
                // A delayed poll may still echo the preceding higher command.
                // It is a reservation, never an ACK of the new reduction.
                currentWitness = {...currentWitness, possibleAmps: [...new Set([
                    ...(currentWitness.possibleAmps || []), d.response.previousAmps])]};
            }
        }
        const writeAt = this.now();
        if (currentWitness) this.unacknowledgedCurrentProofs.set(d.pending,
            {...currentWitness, pending: d.pending, commandAt: writeAt, commandA: value,
                possibleAmps: [...new Set([...(currentWitness.possibleAmps || []), d.lastA, value])]});
        const phaseObservation = d.response?.phaseChange
            ? {phaseChange: true, phases: d.response.phases} : {};
        const feedbackKey = key === 'allow' ? 'allow' : d.ids.command === d.ids.feedback ? 'current' : null;
        if (key === 'command') {
            if (this.parallelEnabled()) d.parallelCommandAt = writeAt;
            const phases = Math.max(d.confirmedPhases || 1,
                d.phaseRequest?.phases || 1, phaseObservation.phases || 1,
                phaseObservation.phaseChange ? d.phasePreviousPhases || 1 : 1);
            const nominalW = Math.max(value, d.lastA || 0, ...(currentWitness?.possibleAmps || []))
                * phases * (this.nominalVoltage() || 230);
            this.publish(d.wb, 'OutputReservedPower_W', Math.max(
                Number(this.own(`Devices.Wallbox${d.wb}.OutputReservedPower_W`)) || 0,
                groupAccountingEnabled(this.adapter.config) ? Math.ceil(nominalW) : Math.round(nominalW)));
        }
        if (feedbackKey) {
            const previous = this.number(d.ids[key], this.measurementMaxAgeMs());
            if (previous !== null)
                d.confirmedFeedback[feedbackKey] = {value: previous, ts: this.state(d.ids[key]).ts};
            d.expectedFeedback[feedbackKey] = {value, at: writeAt};
        }
        if (key === 'allow' && value === 1 && this.parallelEnabled()
            && this.parallelAllocation(d.wb).entry?.storageCycle) {
            const id = this.adapter.engineContext.storageWallboxCycleOwnerId(d.wb);
            await this.adapter.setCompatState(id, true, true);
        }
        const dispatchProblem = this.parallelWriteProblem(d, key, value, mapping);
        if (dispatchProblem) {
            const error = new Error(dispatchProblem);
            error.code = 'WALLBOX_PARALLEL_GRANT_CHANGED';
            throw error;
        }
        // Capture reservations at admission, never from a later smaller soft
        // allocation. This is private evidence for an already sent increase,
        // not permission to start/increase another consumer.
        const admittedLoads = key === 'command' && value > d.lastA && d.owned
            && d.activeSince > 0 && d.pending?.start !== true && this.parallelEnabled()
            ? this.parallelLoadReservations(this.adapter.readMapping(), d.wb) : null;
        const meterReservation = admittedLoads?.valid ? {phases: d.confirmedPhases || 1,
            peerW: admittedLoads.peerW, otherW: admittedLoads.otherW,
            pendingPhasesW: [...admittedLoads.pendingPhasesW],
            powerW: this.number(this.adapter.readMapping()[`DP_WB${d.wb}_POWER`], this.measurementMaxAgeMs()) * 1000,
            currentsA: [1, 2, 3].map(phase => this.number(
                this.adapter.readMapping()[`DP_WB${d.wb}_L${phase}_A`], this.measurementMaxAgeMs()))} : null;
        // A source or peer reservation may change during the synchronous
        // publications above. The final group check is independent of the
        // allocator and includes the high-water reservation before any await.
        const groupDispatchProblem = this.groupWriteProblem(d, key, value);
        if (groupDispatchProblem) throw new Error(groupDispatchProblem);
        if (typeof this.adapter.writeRecordedForeignState === 'function')
            await this.adapter.writeRecordedForeignState(d.ids[key], value);
        else await this.adapter.setForeignStateAsync(d.ids[key], value, false);
        this.confirmedCurrentSteps.delete(d);
        if (key === 'command') d.response = {...phaseObservation, amps: value, at: writeAt, ackAt: 0,
            start: d.pending?.start === true,
            ackId: d.ids.feedback, ackValue: value,
            previousAmps: d.response?.amps ?? d.lastA};
        else if (value === 1) {
            // Electrical start is possible only after allow=1, so the previous
            // current ACK must not begin/finish the vehicle response timer.
            d.response = {...phaseObservation, amps: d.pending?.amps || d.lastA, at: writeAt, ackAt: 0,
                start: d.pending?.start === true,
                ackId: d.ids.allow, ackValue: 1,
                previousAmps: d.response?.previousAmps ?? d.lastA};
        }
        this.pvRebounds.delete(d);
        if (key === 'command' && meterReservation) this.meterReservations.set(d.response, meterReservation);
        if (key === 'command' || value === 1) d.electricalCommandAt = writeAt;
        if (d.pending?.start === true && (key === 'command' || (key === 'allow' && value === 1))) {
            d.pending.at = writeAt;
            this.publishStartReservation(d, d.pending.stage, writeAt);
        } else if (key === 'command' || (key === 'allow' && value === 0)) this.publishStartReservation(d);
        if (key === 'command' || value === 1) {
            this.publish(d.wb, 'ResponseCommand_A', d.response.amps);
            this.publish(d.wb, 'ResponsePreviousCommand_A', d.response.previousAmps);
            this.publish(d.wb, 'ResponseSentAt', writeAt);
            this.publish(d.wb, 'ResponseAcknowledgedAt', 0);
            this.publish(d.wb, 'ResponseMeasuredCurrent_A', null);
            this.publish(d.wb, 'ResponseMeasuredPower_W', null);
            this.publishResponse(d, 'command_ack', Math.ceil(this.feedbackTimeoutMs(d) / 1000),
                `Vorgabe ${d.response.previousAmps} -> ${d.response.amps} A gesendet; Befehlsbestaetigung ausstehend`);
        }
        this.publish(d.wb, 'OutputLastWrite', this.now());
    }

    clearError5Resume(d) {
        d.error5Resume = null;
        this.publish(d.wb, 'Error5Resume_JSON', JSON.stringify({schema: 1, valid: false}));
    }

    observeError5Resume(d, mapping) {
        const error = this.number(d.ids.error, this.measurementMaxAgeMs());
        const car = this.number(mapping[`DP_WB${d.wb}_CAR`], this.measurementMaxAgeMs());
        const sessionId = String(this.own(`Vehicles.Wallbox${d.wb}.PriceSessionId`) || '');
        const eligible = !d.fault && [0, 5].includes(error) && [2, 3, 4].includes(car)
            && this.staticValue(d.ids.connection) === true && this.adapter.config.globalWriteEnabled
            && this.own('System.RealOutputsEnabled') === true && this.own('System.DataValid') === true
            && this.own('Control.Enabled') === true && this.own(`Vehicles.Wallbox${d.wb}.Release`) === true;
        d.error5ResumeSourceValid = eligible;
        if (d.error5Resume && (!eligible || this.now() >= d.error5Resume.until
            || sessionId !== d.error5Resume.sessionId
            || (this.own(`Config.Wallbox${d.wb}PriceChargingEnabled`) === true) !== d.error5Resume.priceEnabled))
            this.clearError5Resume(d);
        const watts = normalizeWallboxPowerKW(this.number(mapping[`DP_WB${d.wb}_POWER`], this.measurementMaxAgeMs()));
        if (eligible && error === 0 && d.owned && d.activeSince > 0
            && this.own(`Devices.Wallbox${d.wb}.OutputActive`) === true && watts !== null && watts > 0.5) {
            d.error5LastDrawAt = this.now();
            d.error5LastDrawPhases = this.own(`Devices.Wallbox${d.wb}.OutputPhases`) >= 3 ? 3 : 1;
        }
    }

    setSequenceResume(d, pending) {
        d.sequenceResumePending = pending;
        if (!pending) d.sequenceResumeUntil = 0;
        this.publish(d.wb, 'SequenceResumePending', pending);
        this.publish(d.wb, 'SequenceResumeUntil', d.sequenceResumeUntil || 0);
    }

    vehicleSocSample(wb, mapping) {
        const capacityKWh = Number(this.value(wb, 'CapacityKWh', 0));
        const efficiencyPct = Number(this.value(wb, 'SocEfficiencyPct', 90));
        const signature = JSON.stringify([mapping[`DP_WB${wb}_SOC`], mapping[`DP_WB${wb}_SOC_ENERGY`],
            mapping[`DP_WB${wb}_SOC_MEASURED_AT`] || '', capacityKWh, efficiencyPct]);
        return estimateSoc({now: this.now(), capacityKWh, efficiencyPct, signature,
            morningPacing: this.value(wb, 'MinimumSocByDepartureEnabled', false) === true,
            useStateTimestamp: true, estimationEnabled: this.value(wb, 'SocEstimationEnabled', false) === true,
            reported: this.state(mapping[`DP_WB${wb}_SOC`]),
            counter: this.state(mapping[`DP_WB${wb}_SOC_ENERGY`]),
            car: this.state(mapping[`DP_WB${wb}_CAR`]),
            measurementTime: this.state(mapping[`DP_WB${wb}_SOC_MEASURED_AT`]),
            measurementTimeConfigured: Boolean(mapping[`DP_WB${wb}_SOC_MEASURED_AT`]),
            ledgerText: this.own(`Vehicles.Wallbox${wb}.SocEstimateLedger_JSON`) || ''});
    }

    vehicleSoc(wb, mapping) {
        const result = this.vehicleSocSample(wb, mapping);
        return result.valid ? result.value : null;
    }

    chargeTargetSoc(wb) {
        return Number(this.adapter.engineContext?.wallboxChargeTarget?.(wb, this.now())
            ?? this.own(`Vehicles.Wallbox${wb}.TargetSoC_pct`));
    }

    sequenceResumeEligible(d, mapping) {
        const car = this.number(mapping[`DP_WB${d.wb}_CAR`], this.measurementMaxAgeMs());
        const soc = this.vehicleSoc(d.wb, mapping);
        const target = this.chargeTargetSoc(d.wb);
        return !d.fault && d.sequenceResumeUntil > this.now()
            && this.adapter.config.globalWriteEnabled && this.own('System.RealOutputsEnabled') === true
            && this.own('System.DataValid') === true && this.own('Control.Valid') === true
            && Number(this.own('Control.SelectedWallbox')) === d.wb
            && this.own(`Vehicles.Wallbox${d.wb}.Release`) === true
            && [2, 3, 4].includes(car) && soc !== null && Number.isFinite(target) && soc < target;
    }

    electricalStopConfirmed(d, mapping, after = 0) {
        const evidence = this.responseEvidence?.(d.wb);
        // Private model feedback is explicitly assumed, never a physical
        // confirmation of the legacy controller's car or a missing model.
        if (evidence?.assumed === true)
            return evidence.valid === true && evidence.currentA === 0;
        const ids = [mapping[`DP_WB${d.wb}_POWER`],
            ...[1, 2, 3].map(p => mapping[`DP_WB${d.wb}_L${p}_A`])];
        const values = ids.map(id => this.number(id, this.measurementMaxAgeMs()));
        const powerKW = normalizeWallboxPowerKW(values[0]);
        return powerKW !== null && powerKW * 1000 <= WALLBOX_POWER_NOISE_TOLERANCE_W
            && values.slice(1).every(value => value !== null && value >= 0 && value <= 0.5)
            && ids.every(id => this.measurementState(id)?.ts >= after);
    }

    recoverStopFault(d, mapping, confirmedAt) {
        if (!d.fault || d.fault !== d.recoverableStopFault || !(confirmedAt > 0)
            || this.responseEvidence?.(d.wb)?.assumed === true
            || this.number(d.ids.allow, this.measurementMaxAgeMs()) !== 0
            || this.state(d.ids.allow)?.ts < confirmedAt
            || !this.electricalStopConfirmed(d, mapping, confirmedAt)
            || this.staticValue(d.ids.connection) !== true
            || this.number(d.ids.error, this.measurementMaxAgeMs()) !== 0
            || (d.ids.phaseMode && ![1, 2].includes(this.number(d.ids.phaseMode, this.measurementMaxAgeMs())))) return false;
        // Stop timeouts alone may heal. Command/write/electrical faults remain
        // latched; the ordinary start gates run again on a later tick.
        d.fault = '';
        d.recoverableStopFault = null;
        this.publish(d.wb, 'OutputFault', '');
        this.publish(d.wb, 'OutputStatus', 'Abschaltung bestaetigt; Fehlersperre automatisch aufgehoben; neue Freigabe wird regulaer geprueft');
        return true;
    }

    completeStopIfConfirmed(d, mapping) {
        const request = d.stopRequest;
        const off = this.state(d.ids.allow);
        if (!request || this.number(d.ids.allow, this.measurementMaxAgeMs()) !== 0
            || off?.ts < request.lastAttempt) return false;
        if (!request.confirmedAt) request.confirmedAt = off.ts;
        this.publish(d.wb, 'StopConfirmedAt', request.confirmedAt);
        if (!this.electricalStopConfirmed(d, mapping,
            request.wasControlled || request.lastAttempt > 0 ? request.confirmedAt : 0)) {
            this.publish(d.wb, 'StopPowerPending', true);
            const evidence = this.responseEvidence?.(d.wb);
            const unavailableModel = evidence?.assumed === true && evidence.valid !== true;
            this.publish(d.wb, 'OutputStatus', `${request.reason}; AUS bestaetigt, ${unavailableModel
                ? 'elektrische Schattenantwort unbekannt' : 'elektrische Abschaltung abwarten'}`);
            if (unavailableModel) return false;
            if (this.now() - request.confirmedAt > this.responseSettleTimeoutMs()) {
                if (!request.electricalTimeoutWarned) {
                    request.electricalTimeoutWarned = true;
                    this.adapter.log.warn?.(`Wallbox ${d.wb}: OFF feedback received, electrical shutdown remains unconfirmed`);
                }
                if (!d.fault || d.fault === d.recoverableStopFault) {
                    d.fault = 'AUS bestaetigt, aber frische elektrische Abschaltung fehlt; Wiederfreigabe nach bestaetigter Abschaltung';
                    d.recoverableStopFault = d.fault;
                }
                this.publish(d.wb, 'OutputFault', d.fault);
                this.setSequenceResume(d, false);
            }
            return false;
        }
        this.recoverStopFault(d, mapping, request.confirmedAt);
        // A completed electrical stop ends the loaded phase-settling grace.
        // Do not clear an outstanding mode request or fabricate a phase ACK.
        if (!d.phaseRequest && this.own(`Devices.Wallbox${d.wb}.PhaseTransitionActive`) === true) {
            d.phaseTransitionUntil = 0;
            this.publish(d.wb, 'PhaseTransitionActive', false);
        }
        d.lastStopConfirmedAt = request.confirmedAt;
        d.owned = false;
        d.stopRequest = null;
        d.expectedFeedback = {};
        this.publish(d.wb, 'StopPowerPending', false);
        this.publish(d.wb, 'OutputOwned', false);
        d.parallelReservationW = 0;
        d.parallelCommandAt = 0;
        this.publish(d.wb, 'OutputReservedPower_W', 0);
        d.sourceFaultEpisode = null;
        if (d.fault) this.publish(d.wb, 'OutputStatus',
            'AUS inzwischen bestaetigt, elektrisch ruhig, Wiederfreigabe gesperrt; ' + d.fault);
        if (request.wasControlled)
            this.adapter.log.info?.(`Wallbox ${d.wb}: Shutdown confirmed; reason recorded in Devices.Wallbox${d.wb}.LastStopReason`);
        return true;
    }

    async stop(d, reason, logLevel = 'warn') {
        resetNoDrawObservation(this, d);
        delete d.feedbackSettle;
        this.phaseAllowPauses.delete(d);
        this.telemetryBridgeProofs.delete(d);
        const wasRecovering = d.recovering;
        this.invalidateAdoptionProof(d);
        this.publishStartReservation(d);
        // OutputOwned remains true until allow=0 is acknowledged. Recording it
        // here would therefore emit the same stop once per 2-s tick. The
        // productive transition itself is represented by OutputActive or the
        // recovering flag and is recorded exactly once.
        const wasControlled = !d.stopRequest && (d.recovering
            || this.own(`Devices.Wallbox${d.wb}.OutputActive`) === true
            || (d.owned && d.pending?.start === true && d.pending.stage === 'allow'));
        const error5Stop = reason === 'Wallbox meldet Geraetefehler (Code 5)';
        if (error5Stop && d.error5ResumeSourceValid && !d.error5Resume && !d.stopRequest && d.owned && !d.recovering
            && this.own(`Devices.Wallbox${d.wb}.OutputActive`) === true && d.activeSince > 0
            && d.error5LastDrawAt > 0 && this.now() - d.error5LastDrawAt <= this.measurementMaxAgeMs()) {
            d.error5Resume = {schema: 1, valid: true, at: this.now(), until: this.now() + 15 * 60000,
                phases: d.error5LastDrawPhases,
                sessionId: String(this.own(`Vehicles.Wallbox${d.wb}.PriceSessionId`) || ''),
                priceEnabled: this.own(`Config.Wallbox${d.wb}PriceChargingEnabled`) === true};
            this.publish(d.wb, 'Error5Resume_JSON', JSON.stringify(d.error5Resume));
        } else if (!error5Stop && d.error5Resume) this.clearError5Resume(d);
        const peerInterlock = /^Sequenzbetrieb: (Wallbox \d wird zuerst beendet|Ladefreigabe Wallbox \d noch aktiv)$/.test(reason);
        if (peerInterlock && !d.stopRequest && d.owned
            && this.own(`Devices.Wallbox${d.wb}.OutputActive`) === true
            && Number(this.own('Control.SelectedWallbox')) === d.wb && !d.fault) {
            d.sequenceResumeUntil = this.now() + this.feedbackTimeoutMs(d) + this.responseSettleTimeoutMs();
            this.setSequenceResume(d, true);
        } else if (!peerInterlock) this.setSequenceResume(d, false);
        if (wasControlled) {
            d.stopGeneration = (d.stopGeneration || 0) + 1;
            if (d.sourceFaultEpisode && reason.includes(`[diag ${d.sourceFaultEpisode.key}]`))
                d.sourceFaultEpisode.stopGeneration = d.stopGeneration;
            else d.sourceFaultEpisode = null;
            this.publish(d.wb, 'LastStopReason', reason);
            this.publish(d.wb, 'LastStopAt', this.now());
            if (d.sourceFaultEpisode) {
                d.sourceFaultEpisode.stopAt = this.now();
                this.publish(d.wb, 'LastStopSourceDiagnostics_JSON', JSON.stringify(d.sourceFaultEpisode));
            }
            this.adapter.log[logLevel]?.(`Wallbox ${d.wb}: Shutdown requested; reason recorded in Devices.Wallbox${d.wb}.LastStopReason`);
        }
        this.publish(d.wb, 'OutputActive', false);
        this.publish(d.wb, 'OutputCommand_A', 0);
        this.publish(d.wb, 'StopDelayActive', false);
        this.publish(d.wb, 'StopDelayRemaining_s', 0);
        if (d.owned && !d.stopRequest) {
            const powerKW = normalizeWallboxPowerKW(this.number(
                this.adapter.readMapping()[`DP_WB${d.wb}_POWER`], this.measurementMaxAgeMs()));
            d.stopRequest = {reason, lastAttempt: 0, confirmedAt: 0, wasControlled};
            this.publish(d.wb, 'StopConfirmedAt', 0);
            this.publish(d.wb, 'OutputReservedPower_W', Math.max(
                Number(this.own(`Devices.Wallbox${d.wb}.OutputReservedPower_W`)) || 0,
                powerKW === null ? 0 : powerKW * 1000,
                Math.round((Number(d.lastA) || 0) * (this.nominalVoltage() || 230) * (d.confirmedPhases || 1))));
        }
        this.publish(d.wb, 'OutputStatus', d.stopRequest?.reason || reason);
        d.pending = null;
        d.response = null;
        this.confirmedCurrentSteps.delete(d);
        this.pvRebounds.delete(d);
        d.measuredBudgetStep = null;
        if (this.own(`Devices.Wallbox${d.wb}.ResponseState`) !== 'timeout')
            this.publishResponse(d, 'idle', 0, 'Ausgang gestoppt; keine Fahrzeugantwort ausstehend');
        d.recovering = false;
        d.activeSince = 0;
        if (d.limitedProbeAttempts) d.limitedProbeAttempts = 0;
        d.priceCharging = false;
        d.minimumChargeFloor = null;
        d.minimumChargeBelowAt = 0;
        d.minimumChargeCompletedAt = 0;
        d.shortfallSince = 0;
        d.lastA = 0;
        if (wasRecovering) this.finishRestartHandoff();
        if (!d.owned) {
            this.recoverStopFault(d, this.adapter.readMapping(), d.lastStopConfirmedAt);
            if (d.fault && d.lastStopConfirmedAt > 0) {
                const mapping = this.adapter.readMapping();
                const off = this.number(d.ids.allow, this.measurementMaxAgeMs()) === 0
                    && this.state(d.ids.allow)?.ts >= d.lastStopConfirmedAt;
                const quiet = off && this.electricalStopConfirmed(d, mapping, d.lastStopConfirmedAt);
                this.publish(d.wb, 'OutputStatus', quiet
                    ? `AUS inzwischen bestaetigt, elektrisch ruhig, Wiederfreigabe gesperrt; ${d.fault}`
                    : `Wiederfreigabe gesperrt; aktuelle AUS-/Ruhebestaetigung fehlt; ${d.fault}`);
            }
            return;
        }
        const mapping = this.adapter.readMapping();
        if (this.completeStopIfConfirmed(d, mapping)) return;
        const request = d.stopRequest;
        // Acknowledged OFF with residual/unknown draw is a vehicle-response
        // wait, not another command retry. Its reservation/interlock stays.
        if (this.number(d.ids.allow, this.measurementMaxAgeMs()) === 0
            && request.confirmedAt > 0) return;
        request.confirmedAt = 0;
        this.publish(d.wb, 'StopConfirmedAt', 0);
        this.publish(d.wb, 'StopPowerPending', false);
        if (request.lastAttempt <= 0
            || this.now() - request.lastAttempt >= this.feedbackTimeoutMs(d)) {
            // Keep ownership/interlock until OFF is really acknowledged. A
            // retry must not reset ack=false every two seconds while go-e polls.
            if (request.lastAttempt > 0) {
                if (!request.feedbackTimeoutWarned) {
                    request.feedbackTimeoutWarned = true;
                    this.adapter.log.warn?.(`Wallbox ${d.wb}: OFF feedback missing, requesting shutdown again`);
                }
                if (!d.fault || d.fault === d.recoverableStopFault) {
                    d.fault = 'AUS-Rueckmeldung fehlt; Wiederfreigabe nach bestaetigter Abschaltung';
                    d.recoverableStopFault = d.fault;
                }
                this.publish(d.wb, 'OutputFault', d.fault);
                this.stopTimeoutDiagnostic(d);
            }
            request.lastAttempt = this.now();
            await this.send(d, 'allow', 0);
            this.completeStopIfConfirmed(d, mapping);
        }
    }

    gate(d, mapping, consumptionLimit, bridge = null) {
        const wb = d.wb;
        let parallelHandoffWait = false;
        let parallelStartPeerWait = false;
        if (!this.own('System.RealOutputsEnabled') || !this.adapter.config.globalWriteEnabled)
            return 'Globale Schreibfreigabe aus';
        if (!this.value(wb, 'Present', true) || !this.own(`Devices.Wallbox${wb}.Present`)) return 'Wallbox nicht vorhanden';
        if (!this.value(wb, 'ControlEnabled', false) || !this.own(`Devices.Wallbox${wb}.ControlEnabled`)) return 'Wallbox-Steuerfreigabe aus';
        if (!this.value(wb, 'ProductionArmed', false)) return 'Einzeltest nicht bestaetigt';
        if (!d.valid) return 'Ausgangs-/Rueckmeldekonfiguration fehlt oder ungueltig';
        const enabled = this.enabledDevices();
        if (enabled.length > 1 && !this.alphaEnabled())
            return 'Mehrere Wallboxen erfordern die ALPHA-Mehrgeraetefreigabe';
        if (this.alphaEnabled() && enabled.some(x => !this.value(x.wb, 'ProductionArmed', false)))
            return 'ALPHA gesperrt: nicht alle freigegebenen Wallboxen sind bestaetigt';
        if (!this.parallelEnabled() && this.alphaEnabled() && enabled.length > 1
            && Number(this.own('Control.SelectedWallbox')) !== wb
            && !(d.owned && this.restartHandoffWaiting(d)))
            return `Sequenzbetrieb: Wallbox ${Number(this.own('Control.SelectedWallbox'))} ausgewaehlt`;
        if (this.parallelEnabled() && !bridge?.telemetryBridge) {
            const allocation = this.parallelAllocation(wb);
            if (!allocation.valid) {
                // A fresh post-restart controller may explicitly withdraw a
                // donor. Startup continuity protects absent/stale planning,
                // not an independently validated decision to stop this car.
                if (allocation.withdrawn && this.restartDataFresh()
                    || !d.recovering || !this.restartHandoffWaiting(d)) return allocation.reason;
                parallelHandoffWait = true;
            }
            const reservedStart = this.hasStartReservation(d);
            const starting = reservedStart || !d.owned || (d.activeSince <= 0 && !d.recovering);
            for (const peer of enabled.filter(x => x.wb !== wb)) {
                const admitted = allocation.allocations?.some(entry => entry.wb === peer.wb && entry.authorized);
                const released = this.number(peer.ids.allow, this.measurementMaxAgeMs());
                if (admitted && peer.owned && !peer.stopRequest && !peer.fault) continue;
                // A central grant does not adopt somebody else's live command.
                // Start/increase waits for takeover to obtain physical OFF.
                if (starting && (released !== 0 || !this.electricalStopConfirmed(peer, mapping,
                    peer.lastStopConfirmedAt || 0))) {
                    if (!reservedStart)
                        return `Parallelbetrieb: bestaetigte AUS-/elektrische Rueckmeldung Wallbox ${peer.wb} fehlt`;
                    parallelStartPeerWait = true;
                }
            }
        }
        const otherOwned = !this.parallelEnabled() && this.devices.find(x => x.wb !== wb && x.owned);
        if (otherOwned) return `Sequenzbetrieb: Wallbox ${otherOwned.wb} wird zuerst beendet`;
        if (!this.parallelEnabled() && this.alphaEnabled()) {
            const maxAgeMs = this.measurementMaxAgeMs();
            const otherReleased = this.devices.find(x => x.wb !== wb && x.valid
                && this.number(x.ids.allow, maxAgeMs) === 1
                && !this.idlePeerCanRemainReleased(d, x, mapping));
            if (otherReleased) return `Sequenzbetrieb: Ladefreigabe Wallbox ${otherReleased.wb} noch aktiv`;
            const starting = !d.recovering && (!d.owned
                || (d.activeSince <= 0 && this.own(`Devices.Wallbox${wb}.OutputActive`) !== true));
            if (starting) {
                // An unknown peer is not a confirmed OFF peer. Check this
                // through every startup step, including before allow=1, but
                // do not interrupt established charging for an idle peer's
                // transient telemetry gap. Unknown/unowned peers are not ours
                // to write to just to obtain a convenient OFF acknowledgement.
                const unknownPeer = this.devices.find(x => x.wb !== wb
                    && this.productionEnabled(x) && this.number(x.ids.allow, maxAgeMs) !== 0);
                if (unknownPeer) return `Sequenzbetrieb: bestaetigte AUS-Rueckmeldung Wallbox ${unknownPeer.wb} fehlt`;
                const drawingPeer = this.devices.find(x => x.wb !== wb && x.valid
                    && this.productionEnabled(x)
                    && !this.electricalStopConfirmed(x, mapping, x.lastStopConfirmedAt || 0));
                if (drawingPeer) {
                    const evidence = this.responseEvidence?.(drawingPeer.wb);
                    // A global invalid shadow response may also leave an idle
                    // peer unprovable. Describe the missing model evidence;
                    // never imply a missing physical OFF acknowledgement.
                    if (evidence?.assumed === true) {
                        if (evidence.valid !== true || !Number.isFinite(evidence.currentA) || evidence.currentA < 0)
                            return `Sequenzbetrieb: elektrische Schattenantwort Wallbox ${drawingPeer.wb} unbekannt; Modell-AUS-Bestaetigung fehlt`;
                        return `Sequenzbetrieb: elektrische Modell-AUS-Bestaetigung Wallbox ${drawingPeer.wb} fehlt`;
                    }
                    return `Sequenzbetrieb: elektrische AUS-Bestaetigung Wallbox ${drawingPeer.wb} fehlt`;
                }
            }
        }
        if (this.own('Devices.MyPV_DHW.ControlEnabled') && !this.combinedMode(mapping))
            return 'EHZ gleichzeitig freigegeben, gemeinsame Produktion aber nicht sicher bestaetigt';
        if (this.staticValue(d.ids.connection) !== true
            && !(bridge?.allowOffline && this.staticValue(d.ids.connection) === false)) {
            const problem = this.measurementProblem(d.ids.connection, Infinity, false);
            return problem ? this.deviceFaultDiagnostic(d, [{id: d.ids.connection, maxAgeMs: Infinity}],
                `Wallbox-Verbindungsstatus: ${problem}`)
                : this.state(d.ids.connection)?.val === false
                    ? 'Wallbox offline (Verbindungsstatus=false)'
                    : 'Wallbox-Verbindungsstatus ungueltig (Boolean erwartet)';
        }
        const deviceMaxAgeMs = bridge?.deviceMaxAgeMs ?? this.measurementMaxAgeMs();
        const errorCode = this.number(d.ids.error, deviceMaxAgeMs);
        if (errorCode === null)
            return this.deviceFaultDiagnostic(d, [{id: d.ids.error, maxAgeMs: deviceMaxAgeMs}],
                `Wallbox-Fehlerstatus: ${this.measurementProblem(d.ids.error, deviceMaxAgeMs)}`);
        if (errorCode !== 0) return Number.isInteger(errorCode) && errorCode > 0
            ? `Wallbox meldet Geraetefehler (Code ${errorCode})`
            : `Wallbox-Fehlerstatus ungueltig (Code ${errorCode})`;
        const carState = this.number(mapping[`DP_WB${wb}_CAR`], deviceMaxAgeMs);
        if (carState === null)
            return this.deviceFaultDiagnostic(d, [{id: mapping[`DP_WB${wb}_CAR`], maxAgeMs: deviceMaxAgeMs}],
                `Fahrzeugstatus: ${this.measurementProblem(mapping[`DP_WB${wb}_CAR`], deviceMaxAgeMs)}`);
        if (![2, 3, 4].includes(carState)) return 'Kein Fahrzeug angeschlossen';
        const noSocPrice = this.own(`Vehicles.Wallbox${wb}.SoCValid`) !== true
            && this.manualEnergyAuthorization(wb);
        if (!this.own(`Vehicles.Wallbox${wb}.SoCValid`) && !noSocPrice)
            return 'Fahrzeug-SoC fehlt; keine gueltige begrenzte Preisladung ohne SoC';
        // The estimator can qualify a retained SoC even while the cloud input
        // is missing or unacknowledged. Direct sources still require an ACK.
        if (!noSocPrice && this.value(wb, 'SocEstimationEnabled', false) !== true
            && this.state(mapping[`DP_WB${wb}_SOC`])?.ack !== true)
            return 'SoC-Datenpunkt unbestaetigt (ack=false)';
        const soc = this.vehicleSoc(wb, mapping);
        if (!noSocPrice && (soc === null || soc < 0 || soc > 100)) return 'SoC ungueltig oder veraltet';
        const targetSoc = this.chargeTargetSoc(wb);
        if (!noSocPrice && (!Number.isFinite(targetSoc) || targetSoc <= 0 || targetSoc > 100))
            return 'Ziel-SoC fehlt oder ist ungueltig';
        if (!noSocPrice && soc >= targetSoc) return `Ziel-SoC erreicht (${soc} >= ${targetSoc} %)`;
        if (!noSocPrice && this.own(`Config.Wallbox${wb}PriceChargingEnabled`) === true) {
            // The fast session ledger can already have delivered the energy
            // missing from an unchanged SoC report. Do not wait for the slow
            // Vehicles.Release mirror, or minimum runtime could continue PV
            // charging beyond that target with an old positive allocation.
            const context = this.adapter.engineContext;
            if (typeof context?.vehicleState !== 'function') return 'Aktuelle Fahrzeug-Preisfreigabe fehlt';
            try {
                if (context.vehicleState(wb).release !== true)
                    return 'Aktueller Fahrzeugbedarf beendet oder Fahrzeugfreigabe entzogen';
            } catch (_) { return 'Aktuelle Fahrzeug-Preisfreigabe ungueltig'; }
        }
        if (!this.own(`Vehicles.Wallbox${wb}.Release`)) return 'Keine Fahrzeugfreigabe';
        const userAllow = mapping[`DP_WB${wb}_ALLOW`];
        // User-owned switches are commands, not device acknowledgements. An
        // intentional ack=false switch value still grants/withdraws release.
        if (userAllow && this.booleanInput(userAllow) !== true) return 'Benutzerfreigabe fehlt';
        const critical = this.staticValue(mapping.DP_HA_CRITICAL);
        if (![false, 0].includes(critical)) return 'Hausanschlussschutz aktiv/fehlt';
        if (!consumptionLimit.valid) return consumptionLimit.reason;
        if (this.own('Control.Enabled') !== true) return 'EMS-Reglerfreigabe aus';
        const controlValid = this.own('Control.Valid');
        if (!this.own('System.DataValid') || (!controlValid && !(controlValid === false && bridge?.coordinatedGap))
            || this.now() - Number(this.own('System.LastUpdate') || 0) > 30000
            || this.now() - Number(this.own('Control.LastUpdate') || 0) > 10000
            || [this.own('System.LastUpdate'), this.own('Control.LastUpdate')]
                .some(value => !Number.isFinite(Number(value)) || Number(value) > this.now() + 1000)) {
            if (this.restartHandoffWaiting(d))
                return 'WAIT_RESTART_HANDOFF';
            return 'EMS-/Reglerdaten ungueltig oder veraltet';
        }
        return parallelHandoffWait ? 'WAIT_RESTART_HANDOFF'
            : parallelStartPeerWait ? 'WAIT_START_PEER' : '';
    }

    async update(d, mapping) {
        // Only consecutive passes that reach an admissible increase may contribute.
        // Any intervening stop, wait or withdrawn budget breaks the observation.
        const rebound = this.pvRebounds.get(d);
        const previousPvObservation = rebound?.observation;
        if (previousPvObservation) rebound.observation = null;
        this.observeError5Resume(d, mapping);
        // Consume the correlated OFF ACK before waiting for start budget.
        // Budget waiting is not an outstanding device command and must not
        // be diagnosed as a missing current/ON acknowledgement.
        if (d.pending?.stage === 'stop') {
            const off = this.state(d.ids.allow);
            if (this.number(d.ids.allow, this.measurementMaxAgeMs()) === 0
                && off.ts >= d.pending.at && off.ts <= d.pending.at + this.feedbackTimeoutMs(d))
                d.pending = {...d.pending, stage: 'budget', offAckAt: off.ts};
        }
        if (d.pending?.stage === 'budget' && this.now() - d.pending.at > 5 * 60000)
            return this.stop(d, 'Startbudget nach bestaetigtem AUS nicht rechtzeitig verfuegbar');
        const noDrawReason = updateNoDraw(this, d, mapping);
        if (d.sequenceResumePending && !this.sequenceResumeEligible(d, mapping))
            this.setSequenceResume(d, false);
        if (d.stopRequest) return this.stop(d, d.stopRequest.reason);
        if (this.adapter.engineContext?.storageWallboxCycleStopping?.(d.wb))
            return this.stop(d, this.storageCycleStopReason(d.wb, 'BHKW-Ladeabschnitt beendet'), 'info');
        if (noDrawReason) return this.stop(d, noDrawReason);
        if (await this.enforceAlphaAuthority(d, mapping)) return;
        if (d.pending && d.pending.stage !== 'budget' && this.now() - d.pending.at > this.feedbackTimeoutMs(d)) {
            const pending = d.pending;
            const ackId = pending.stage === 'allow' ? d.ids.allow : d.ids.feedback;
            const ackValue = pending.stage === 'allow' ? 1 : pending.amps;
            const ack = this.state(ackId);
            const observedAckAt = d.response?.ackId === ackId && d.response.ackAt > pending.at
                ? d.response.ackAt : ack?.ts;
            const timelyAck = (pending.stage === 'current'
                || (pending.start === true && pending.stage === 'allow'))
                && this.number(ackId, this.measurementMaxAgeMs()) === ackValue
                && observedAckAt > pending.at && observedAckAt <= pending.at + this.feedbackTimeoutMs(d);
            if (timelyAck && pending.stage === 'allow' && d.response?.start === true) {
                // A delayed controller tick does not invalidate an ON ACK
                // whose source timestamp met the original command deadline.
                // Vehicle time begins at that actual ACK, never at this tick.
                d.response.ackAt = observedAckAt;
                this.publish(d.wb, 'ResponseAcknowledgedAt', observedAckAt);
                this.publishStartReservation(d, 'vehicle_response', observedAckAt);
            } else if (timelyAck && pending.start === true) {
                const reason = 'Start-Uebergabe-Frist abgelaufen trotz bestaetigtem Strombefehl; keine neue Ladefreigabe';
                this.publishResponse(d, 'timeout', 0, reason);
                return this.stop(d, reason);
            } else if (!timelyAck) {
                const witness = this.unacknowledgedCurrentProofs.get(pending);
                if (witness && telemetryBridge(this, d, mapping, this.telemetryBridgeProofs, {pendingWitness: witness})) {
                    if (witness.recoveryAckAt > 0) {
                        d.response.ackAt = witness.recoveryAckAt;
                        d.response.lateAckContinuation = true;
                        d.lastA = pending.amps;
                        d.lastAt = this.now();
                        d.pending = null;
                        this.publish(d.wb, 'ResponseAcknowledgedAt', d.response.ackAt);
                        this.publish(d.wb, 'OutputCommand_A', d.lastA);
                        this.publishResponse(d, 'vehicle_response', Math.ceil(this.responseSettleTimeoutMs() / 1000),
                            'Verspaeteter Strom-ACK eingetroffen; elektrische Antwort bleibt gesondert zu pruefen');
                    } else if (witness.retryReduction
                        && !this.parallelWriteProblem(d, 'command', pending.amps, mapping)) {
                        // Fresh feedback shows the earlier setting still in effect.
                        // Retry the reduction once without changing allow or phases.
                        d.pending = {...pending, at: this.now(), retried: true};
                        await this.send(d, 'command', pending.amps, pending);
                    }
                    return;
                }
                d.fault = d.owned && d.activeSince > 0 && pending.stage === 'current' && pending.start === false
                    && pending.amps < d.lastA
                    ? RUNNING_CURRENT_ACK_TIMEOUT_STOP
                    : 'Keine passende go-e-Rueckmeldung; Ausgang gesperrt bis Adapter-Neustart';
                this.publishResponse(d, 'timeout', 0, d.fault);
                this.publish(d.wb, 'OutputFault', d.fault);
                return this.stop(d, d.fault);
            }
            // An established charging current can consume its timely ACK in
            // the normal handling below. Electrical response still uses the
            // original source timestamp and every live safety gate remains.
        }
        if (d.startReservation && (!d.owned || d.recovering
            || d.startReservation.validUntil < this.now())) this.publishStartReservation(d);
        const consumptionLimit = this.gridOperatorLimit(mapping);
        // A link can fail while a follow-up current ACK is still within its
        // deadline. Use the already captured command witness now, rather than
        // issuing OFF before the timeout path gets a chance to hold it.
        const pendingWitness = d.pending?.stage === 'current' && d.pending.start === false
            && this.staticValue(d.ids.connection) === false
            ? this.unacknowledgedCurrentProofs.get(d.pending) : null;
        if (pendingWitness && telemetryBridge(this, d, mapping, this.telemetryBridgeProofs,
            {pendingWitness})) return;
        if (telemetryBridge(this, d, mapping, this.telemetryBridgeProofs)) return;
        const reason = this.gate(d, mapping, consumptionLimit);
        if ((reason && !['WAIT_RESTART_HANDOFF', 'WAIT_START_PEER'].includes(reason)) || d.fault)
            return this.stop(d, d.fault || reason);
        const pairAtAdmission = this.gridPair(mapping);
        if (pairAtAdmission.held) {
            if (d.owned) return this.stop(d, 'Zeitversetzte Netzquellen; sichere Fortsetzung nicht nachgewiesen');
            this.publish(d.wb, 'OutputStatus', 'Warte auf zeitlich passende Netzquellen; keine neue Ladefreigabe');
            return;
        }
        const wb = d.wb;
        const voltage = this.nominalVoltage();
        if (!Number.isFinite(voltage)) return this.stop(d, 'Parallelbetrieb: Nennspannung ungueltig');
        const combined = this.combinedMode(mapping);
        const dhwActualW = combined ? this.dhwActualPower(mapping) : 0;
        const phaseControlMode = this.phaseControlMode(d);
        if (!['fixed', 'ems', 'script'].includes(phaseControlMode))
            return this.stop(d, 'Phasenfuehrung ungueltig: fixed, ems oder script erwartet');
        const phaseSwitchEnabled = phaseControlMode !== 'fixed';
        const desiredPhases = Number(this.own(`Control.Targets.Wallbox${wb}_Phases`));
        const rawPhaseMode = phaseSwitchEnabled ? this.staticValue(d.ids.phaseMode) : null;
        const phaseMode = !['number', 'string'].includes(typeof rawPhaseMode)
            || !(this.state(d.ids.phaseMode)?.ts > 0)
            ? null : Number(rawPhaseMode);
        let confirmedPhases = phaseSwitchEnabled
            ? phaseMode === 1 ? 1 : phaseMode === 2 ? 3 : 0
            : Number(this.value(wb, 'ProductionPhases', 1));
        if (phaseSwitchEnabled && !d.ids.phaseMode)
            return this.stop(d, 'Phasenumschaltung aktiv, aber go-e-Phasenmodus-Rueckmeldung fehlt');
        if (phaseControlMode === 'ems' && ![1, 3].includes(desiredPhases))
            return this.stop(d, 'EMS-Phasenvorgabe fehlt oder ist ungueltig');
        const phaseState = this.state(d.ids.phaseMode);
        const phaseTargetState = this.state(`${this.adapter.namespace}.Control.Targets.Wallbox${wb}_Phases`);
        const phaseTargetAt = phaseTargetState?.lc ?? phaseTargetState?.ts;
        if (d.phaseRequest?.phases === confirmedPhases && confirmedPhases === desiredPhases
            && phaseState?.ts < d.phaseRequest.targetAt) confirmedPhases = d.confirmedPhases;
        // The external EMS follower writes ack=false into the same mode state.
        // Retain only a genuinely confirmed prior topology for this exact
        // requested transition. Never promote the command to a mode ACK.
        const expectedUnacknowledgedMode = phaseControlMode === 'ems'
            && [1, 3].includes(d.confirmedPhases) && desiredPhases !== d.confirmedPhases
            && phaseState?.ack === false && !phaseState.q
            && ['number', 'string'].includes(typeof phaseState.val)
            && Number(phaseState.val) === (desiredPhases === 3 ? 2 : 1)
            && Number.isFinite(phaseState.ts) && phaseState.ts > 0
            && phaseState.ts >= Number(d.phaseRequest?.phases === desiredPhases ? d.phaseRequest.targetAt
                : this.state(`${this.adapter.namespace}.Control.Targets.Wallbox${wb}_Phases`)?.lc
                    ?? this.state(`${this.adapter.namespace}.Control.Targets.Wallbox${wb}_Phases`)?.ts)
            && phaseState.ts <= this.now() + 1000;
        if (confirmedPhases === 0 && expectedUnacknowledgedMode) confirmedPhases = d.confirmedPhases;
        if (phaseSwitchEnabled && confirmedPhases === 0)
            return this.stop(d, 'go-e-Phasenmodus fehlt oder ist unbestaetigt/ungueltig');
        const previousPhases = d.confirmedPhases;
        const changedPhases = previousPhases > 0 && confirmedPhases !== previousPhases;
        if (changedPhases) {
            d.phaseTransitionUntil = this.now() + Math.max(30,
                Number(this.adapter.config.phaseSwitchTransitionS ?? 90)) * 1000;
            if (!d.owned && !d.recovering && !d.pending && !d.stopRequest
                && phaseControlMode === 'ems' && previousPhases === 3
                && confirmedPhases === 1 && desiredPhases === 1 && phaseState?.ack === true
                && phaseState.ts >= phaseTargetAt) d.idlePhaseAckAt = phaseState.ts;
            if (d.owned && (phaseControlMode === 'script'
                || (phaseControlMode === 'ems' && confirmedPhases === desiredPhases
                    && phaseState.ts >= phaseTargetAt
                    && (d.phaseRequest?.phases === confirmedPhases || phaseTargetAt >= (d.confirmedPhaseAt || 0))))) {
                // Both phase authorities need fresh current ACK and electrical
                // response after the real mode ACK. Script authority remains
                // independent of EMS proposals. This observation fabricates
                // neither a successful response nor a new charging session.
                const amps = d.pending?.amps || d.lastA;
                if (amps > 0) {
                    d.phasePreviousPhases = previousPhases;
                    d.response = {amps, at: phaseState.ts, ackAt: 0, phaseChange: true, phases: confirmedPhases};
                }
            }
        }
        d.confirmedPhases = confirmedPhases;
        if (phaseState?.ack === true && phaseMode !== null
            && confirmedPhases === (phaseMode === 1 ? 1 : phaseMode === 2 ? 3 : 0))
            d.confirmedPhaseAt = phaseState.ts;
        const phaseRequest = this.phaseRequestState(d, phaseControlMode, desiredPhases, confirmedPhases);
        const phaseSwitchPending = phaseRequest.pending;
        let phaseTransitionActive = phaseSwitchPending || this.now() < d.phaseTransitionUntil;
        this.publish(wb, 'ConfirmedPhases', confirmedPhases);
        this.publish(wb, 'PhaseTransitionActive', phaseTransitionActive);
        if (phaseRequest.timedOut) return this.stop(d, phaseRequest.status);
        // Until electrical confirmation, the device may use either topology.
        // Reserve and cap the old/new union, including the stricter amp limit;
        // an independent script's transition does not follow EMS proposals.
        const conservativePhaseTransition = phaseSwitchPending || d.response?.phaseChange === true;
        const phases = conservativePhaseTransition
            ? Math.max(confirmedPhases, phaseSwitchPending ? desiredPhases : confirmedPhases,
                d.phasePreviousPhases || confirmedPhases) : confirmedPhases;
        if (d.startReservation && d.startReservation.phases !== phases) this.publishStartReservation(d);
        const phaseIndex = Number(this.value(wb, 'SinglePhaseGridPhase', 1)) - 1;
        if (![1, 3].includes(phases) || ![0, 1, 2].includes(phaseIndex)
            || (phases === 3 && !this.value(wb, 'PhaseSwitchEnabled', false)))
            return this.stop(d, 'Feste Phasenkonfiguration ungueltig');
        const baseMinimumA = Math.ceil(Math.max(6,
            Number(this.value(wb, phases === 3 ? 'MinCurrent3pA' : 'MinCurrent1pA', 6))));
        let maxA = Math.min(32, Number(this.value(wb, phases === 3 ? 'MaxCurrent3pA' : 'MaxCurrent1pA', 16)),
            Number(this.value(wb, 'CommissioningMaxA', 6)),
            Number(this.value(wb, 'MaxPowerW', 11000)) / (voltage * phases));
        if (conservativePhaseTransition) maxA = Math.min(maxA,
            Number(this.value(wb, 'MaxCurrent1pA', 16)), Number(this.value(wb, 'MaxCurrent3pA', 16)));
        const socSample = this.vehicleSocSample(wb, mapping);
        const soc = socSample.valid ? socSample.value : null;
        const targetSoc = this.chargeTargetSoc(wb);
        if (soc !== null && this.value(wb, 'TaperEnabled', false)) for (const stage of [1, 2]) {
            if (soc >= targetSoc - Number(this.value(wb, `Taper${stage}DeltaPct`, stage === 1 ? 5 : 2)))
                maxA = Math.min(maxA, Number(this.value(wb, `Taper${stage}MaxA`, stage === 1 ? 13 : 8)));
        }
        const deviceMaxAgeMs = this.measurementMaxAgeMs();
        const current = [1, 2, 3].map(p =>
            this.number(mapping[`DP_WB${wb}_L${p}_A`], deviceMaxAgeMs));
        const importIds = [1, 2, 3].map(p => mapping[`DP_HA_L${p}_IMPORT_W`]);
        const exportIds = [1, 2, 3].map(p => mapping[`DP_HA_L${p}_EXPORT_W`]);
        const directionalIds = [...importIds, ...exportIds];
        const directionalConfigured = directionalIds.some(Boolean);
        if (directionalConfigured && !directionalIds.every(Boolean))
            return this.stop(d, 'Phasenrichtungs-Messung nur teilweise konfiguriert');
        const houseCurrentIds = [1, 2, 3].map(p => this.adapter.config[`dhwHaL${p}CurrentId`]
            || mapping[`DP_DHW_HA_L${p}_CURRENT_A`]);
        const house = directionalConfigured ? [0, 1, 2].map(p =>
            gridConstraints.netImportCurrentA(this.number(importIds[p], SMA_GRID_MAX_AGE_MS),
                this.number(exportIds[p], SMA_GRID_MAX_AGE_MS)))
            : houseCurrentIds.map(id => this.number(id, SMA_GRID_MAX_AGE_MS));
        const powerId = mapping[`DP_WB${wb}_POWER`];
        const actualRawKW = this.number(powerId, deviceMaxAgeMs);
        const actualKW = normalizeWallboxPowerKW(actualRawKW);
        if (actualRawKW < 0 && actualKW === 0
            && (!d.negativePowerWarningAt || this.now() - d.negativePowerWarningAt >= 60000)) {
            d.negativePowerWarningAt = this.now();
            this.adapter.log.warn?.(`Wallbox ${wb}: Implausible negative active power ${Math.round(actualRawKW * 1000)} W; treated as 0 W for control, raw value retained`);
        }
        const pair = this.gridPair(mapping);
        const importW = pair.valid ? pair.importW : this.number(mapping.DP_GRID_IMPORT, SMA_GRID_MAX_AGE_MS);
        const exportW = pair.valid ? pair.exportW : this.number(mapping.DP_GRID_EXPORT, SMA_GRID_MAX_AGE_MS);
        if (!pair.valid && importW !== null && exportW !== null)
            return this.stop(d, 'Netzbezug/Einspeisung zeitlich unpassend');
        const feedbackA = this.feedbackValue(d, 'current', deviceMaxAgeMs);
        const allow = this.feedbackValue(d, 'allow', deviceMaxAgeMs);
        const measurementNames = ['L1-Strom', 'L2-Strom', 'L3-Strom', 'Wallbox-Leistung',
            'Netzbezug', 'Netzeinspeisung', 'Ampere-Rueckmeldung', 'Ladefreigabe-Rueckmeldung'];
        const measurementIds = [1, 2, 3].map(p => mapping[`DP_WB${wb}_L${p}_A`])
            .concat([powerId, mapping.DP_GRID_IMPORT, mapping.DP_GRID_EXPORT, d.ids.feedback, d.ids.allow]);
        const invalidMeasurements = [...current, actualKW, importW, exportW, feedbackA, allow]
            .map((value, index) => {
                if (value !== null && value >= 0) return null;
                const problem = this.measurementProblem(measurementIds[index],
                    index === 4 || index === 5 ? SMA_GRID_MAX_AGE_MS : deviceMaxAgeMs);
                const detail = problem || (index === 3
                    ? `negativer Messwert ${actualRawKW * 1000} W ausserhalb der Nulltoleranz (-${WALLBOX_POWER_NEGATIVE_TOLERANCE_W} bis 0 W)`
                    : `negativer Messwert ${value}`);
                return `${measurementNames[index]}: ${detail}`;
            })
            .filter(Boolean);
        house.forEach((value, index) => {
            if (value === null || (!directionalConfigured && value < 0)) {
                const ids = directionalConfigured ? [importIds[index], exportIds[index]]
                    : [houseCurrentIds[index]];
                const details = ids.map((id, direction) => {
                    const issue = this.measurementProblem(id, SMA_GRID_MAX_AGE_MS);
                    const label = directionalConfigured ? (direction === 0 ? 'Bezug' : 'Einspeisung') : 'Strom';
                    return issue ? `${label}: ${issue}` : '';
                }).filter(Boolean);
                invalidMeasurements.push(`Hausanschluss L${index + 1}: ${details.join(', ') || 'Messwertbereich ungueltig'}`);
            }
        });
        if (invalidMeasurements.length) {
            const houseSources = directionalConfigured ? [...importIds, ...exportIds] : houseCurrentIds;
            const smaSources = [...new Set([mapping.DP_GRID_IMPORT, mapping.DP_GRID_EXPORT, ...houseSources])]
                .filter(Boolean)
                .filter(id => this.measurementProblem(id, SMA_GRID_MAX_AGE_MS)
                    || this.number(id, SMA_GRID_MAX_AGE_MS) < 0)
                .map(id => ({id, maxAgeMs: SMA_GRID_MAX_AGE_MS}));
            const reason = `Messwert/Rueckmeldung ungueltig: ${invalidMeasurements.join('; ')}`;
            const deviceSources = measurementIds.filter((id, i) => i !== 4 && i !== 5 && id
                && this.measurementProblem(id, deviceMaxAgeMs))
                .map(id => ({id, maxAgeMs: deviceMaxAgeMs}));
            return this.stop(d, smaSources.length && !this.measurementSource
                ? this.measurementFaultDiagnostic(d, smaSources, reason)
                : deviceSources.length ? this.deviceFaultDiagnostic(d, deviceSources, reason) : reason);
        }
        d.sourceFaultEpisode = null;
        // A stopped charger has no loaded topology response to wait 90 s for.
        // Require independent post-mode-ACK OFF/zero samples before completing
        // its cold preparation. Loaded changes retain their existing grace.
        if (d.idlePhaseAckAt) {
            if (d.owned || d.recovering || d.pending || d.stopRequest || desiredPhases !== 1)
                delete d.idlePhaseAckAt;
            else if (phaseControlMode === 'ems' && confirmedPhases === 1 && !phaseSwitchPending
                && allow === 0 && actualKW * 1000 <= WALLBOX_POWER_NOISE_TOLERANCE_W
                && current.every(amps => amps <= 0.5)
                && [d.ids.allow, powerId, ...[1, 2, 3].map(p => mapping[`DP_WB${wb}_L${p}_A`])]
                    .every(id => this.measurementState(id)?.ts >= d.idlePhaseAckAt)) {
                d.phaseTransitionUntil = 0;
                phaseTransitionActive = false;
                delete d.idlePhaseAckAt;
                this.publish(wb, 'PhaseTransitionActive', false);
            }
        }
        if (phases === 1 && !phaseTransitionActive && (current[1] > 1 || current[2] > 1))
            return this.stop(d, 'Gemessene Phasen passen nicht zur festen Einphasen-Konfiguration');
        if (![0, 1].includes(allow)) return this.stop(d, 'Ungueltige Ladefreigabe-Rueckmeldung');
        const available = d.ids.available ? this.number(d.ids.available, deviceMaxAgeMs) : 32;
        if (available === null || available < 0) return this.stop(d, 'Verfuegbarer go-e-Ladestrom fehlt');
        maxA = Math.min(maxA, available);
        const parallel = this.parallelEnabled() ? this.parallelAllocation(wb) : null;
        const parallelHandoffWait = parallel && !parallel.valid && reason === 'WAIT_RESTART_HANDOFF'
            && d.recovering && this.restartHandoffWaiting(d);
        if (parallel && !parallel.valid && !parallelHandoffWait) return this.stop(d, parallel.reason);
        const parallelLoads = parallel ? this.parallelLoadReservations(mapping, wb) : null;
        if (parallelLoads && !parallelLoads.valid)
            return this.stop(d, 'Parallelbetrieb: gemeinsame reale Last-/Phasenreserve ungueltig');
        if (parallel) {
            if (parallel.valid && parallel.entry.targetA <= 0
                && (!d.owned || (d.activeSince <= 0 && !d.recovering)))
                return this.stop(d, 'Parallelbetrieb: kein Startbudget zugeteilt');
            const hardBudgetW = consumptionLimit.active && !consumptionLimit.groupNet ? Math.min(consumptionLimit.budgetW,
                parallel.valid ? parallel.hardBudgetW ?? Infinity : Infinity)
                : parallel.valid ? parallel.hardBudgetW : null;
            if (hardBudgetW !== null) maxA = Math.min(maxA,
                Math.max(0, hardBudgetW - parallelLoads.peerW - parallelLoads.otherW) / (voltage * phases));
        }
        // A qualified upshift may first require reducing the 1P command.
        // The allocator's explicit cap must also constrain response/offset
        // holds below, or they can retain the old high current indefinitely.
        if (parallel?.valid && parallel.entry.phasePreparationA !== undefined)
            maxA = Math.min(maxA, parallel.entry.phasePreparationA);
        // A fresh allocator demand ceiling requests an ordinary reduction.
        // Response holds cannot keep the higher old command alive; the old
        // nominal reservation remains until its independent ACK is consumed.
        if (parallel?.valid && parallel.entry.uptakeLimitA !== undefined)
            maxA = Math.min(maxA, parallel.entry.uptakeLimitA);
        // Explicit current reduction releases PV for mandatory hot water;
        // a fresh measured-response hold must not undo this allocation.
        if (parallel?.valid && parallel.entry.thermalCurrentCapA !== undefined)
            maxA = Math.min(maxA, parallel.entry.thermalCurrentCapA);
        if (consumptionLimit.groupNet) {
            const group = deviceGroupLimit(consumptionLimit, `Wallbox${wb}`);
            if (!group.valid) return this.stop(d, group.reason);
            if (group.maximumW !== null) maxA = Math.min(maxA, group.maximumW / (voltage * phases));
        } else if (consumptionLimit.active) {
            const coordinated = this.coordinatedLoadReservation(wb);
            if (coordinated && !coordinated.valid)
                return this.stop(d, 'Gemeinsame Verbrauchermessung fuer LPC-Budget fehlt/ungueltig');
            if (!coordinated && (!Number.isFinite(dhwActualW) || dhwActualW < 0))
                return this.stop(d, 'EHZ-Leistung fuer gemeinsames LPC-Budget fehlt/ungueltig');
            maxA = Math.min(maxA,
                Math.max(0, Number(consumptionLimit.budgetW) - (coordinated ? coordinated.otherW : dhwActualW)) / (voltage * phases));
        }
        const houseConnection = houseConnectionSettings(this.adapter.config);
        const haLimit = houseConnection.fuseA;
        const increaseLimit = houseConnection.increaseLimitA;
        let otherPendingW = [0, 0, 0];
        const coordination = this.adapter.engineContext;
        if (typeof coordination?.coordinatedEnergyEnabled === 'function' && coordination.coordinatedEnergyEnabled()) {
            if (typeof coordination.coordinatedPhaseReservations !== 'function')
                return this.stop(d, 'Gemeinsame Phasenreserve fehlt');
            const reservation = coordination.coordinatedPhaseReservations(`Wallbox${wb}`);
            if (!reservation.valid) return this.stop(d, 'Gemeinsame Phasenreserve ungueltig');
            otherPendingW = reservation.otherW;
        }
        if (parallelLoads) otherPendingW = otherPendingW.map((watts, p) =>
            Math.max(watts, parallelLoads.pendingPhasesW[p]));
        const used = phases === 3 ? [0, 1, 2] : [phaseIndex];
        // The house phase locates the load at the connection. Charger current
        // channels remain local L1 in 1P mode, even on house phase L2 or L3.
        const electricalPhases = phases === 3 ? [0, 1, 2] : [0];
        const measuredA = Math.max(...current);
        for (const p of used) {
            // Three-phase currents need not be balanced. Each phase can only
            // reclaim its own measured load, never the largest other phase.
            const ownPhaseA = phases === 3 ? current[p] : measuredA;
            const reservedHouseA = house[p] + otherPendingW[p] / (parallel ? Math.min(230, voltage) : 230);
            maxA = Math.min(maxA, ownPhaseA + haLimit - reservedHouseA);
            if (reservedHouseA > increaseLimit) maxA = Math.min(maxA, ownPhaseA);
        }
        maxA = Math.floor(maxA);
        if (!Number.isFinite(maxA) || !Number.isFinite(baseMinimumA)
            || baseMinimumA > 32 || !Number.isFinite(haLimit) || !Number.isFinite(increaseLimit))
            return this.stop(d, 'Ladestrom-/Hausanschlusskonfiguration ungueltig');
        if (maxA < baseMinimumA) return this.stop(d, 'Sicherheitsgrenze liegt unter Hardware-Mindeststrom');
        // No initialization wait may bypass physical protection or expiry.
        if (d.recovering) {
            if (this.own('Control.RestartHandoffActive') === true && !this.restartHandoffWaiting(d))
                return this.stop(d, 'Neustart-Uebergabe abgelaufen oder Zeitstempel ungueltig');
            if (allow !== 1) return this.stop(d, 'Neustart: vorherige Ladefreigabe nicht mehr aktiv');
            if (!Number.isInteger(feedbackA) || feedbackA < baseMinimumA || feedbackA > maxA)
                return this.stop(d, 'Neustart: bestaetigter Ladestrom ausserhalb der sicheren Grenzen');
            if (reason === 'WAIT_RESTART_HANDOFF'
                || (this.restartHandoffWaiting(d) && !this.restartDataFresh())) {
                d.handoffReadySince = 0;
                this.publish(wb, 'OutputStatus',
                    'Neustart-Uebergabe: Wallbox laeuft weiter; warte auf frisch berechneten Fahrplan/Regler');
                return;
            }
            const settleSeconds = Number(this.adapter.config.wallboxRestartHandoffSettleS ?? 10);
            const settleMs = (Number.isFinite(settleSeconds) ? Math.max(0, settleSeconds) : 10) * 1000;
            if (d.handoffReadySince <= 0) d.handoffReadySince = this.now();
            if (this.now() - d.handoffReadySince < settleMs) {
                const remainingS = Math.max(1,
                    Math.ceil((settleMs - (this.now() - d.handoffReadySince)) / 1000));
                this.publish(wb, 'OutputStatus',
                    `Neustart-Uebergabe: EMS-Daten noch ${remainingS} s stabilisieren`);
                return;
            }
            d.recovering = false;
            d.lastA = feedbackA;
            d.lastAt = this.now();
            d.activeSince = this.now();
            d.recoveredAt = this.now();
            d.pending = null;
            this.publish(wb, 'OutputActive', true);
            this.publish(wb, 'OutputOwned', true);
            this.publish(wb, 'OutputCommand_A', feedbackA);
            this.publishReservedPower(d, feedbackA * phases * voltage);
            this.finishRestartHandoff();
            this.adapter.log.info?.(`Wallbox ${wb}: Adopted active command at ${feedbackA} A after restart`);
        }
        // maxA contains physical/device/operator limits only. The fresh soft
        // allocation below chooses the target; it must not masquerade as a
        // hard cap and reverse a still-unanswered command on every PV poll.
        const electricalResponse = this.electricalResponse(d, mapping, current, actualKW, phaseSwitchPending);
        if (electricalResponse.fault) {
            d.fault = electricalResponse.fault;
            this.publish(wb, 'OutputFault', d.fault);
            return this.stop(d, d.fault);
        }
        if (!electricalResponse.waiting)
            this.publishAdoptionProof(d, mapping, current, actualKW, phases, phaseSwitchPending);
        const targetGridW = Number(this.own('Control.TargetGridPower_W') ?? -100);
        const minimumSocId = `${this.adapter.namespace}.Vehicles.Wallbox${wb}.MinimumSoC_pct`;
        const configuredMinimumSoc = this.number(minimumSocId, Infinity);
        const measuredSoc = soc === null ? null : coordination?.wallboxMeasuredReadinessSoc?.(wb, socSample) ?? null;
        const chargeSoc = measuredSoc ?? soc;
        const readiness = coordination?.wallboxReadinessPolicy?.(wb, configuredMinimumSoc, this.now(), null, null, chargeSoc);
        const booking = coordination?.datedWallboxTrip?.(wb);
        const datedTrip = coordination?.datedWallboxChargePlan?.(wb, this.now(), chargeSoc, booking, true, socSample);
        const minimumSoc = datedTrip?.floor ?? readiness?.reservePct ?? configuredMinimumSoc;
        const belowMin = chargeSoc !== null && chargeSoc < (minimumSoc ?? Number(this.own(`Vehicles.Wallbox${wb}.MinimumSoC_pct`)));
        const targetDeadlineDue = !booking && !datedTrip?.morning && this.value(wb, 'DeadlineTargetSocEnabled', false) === true
            && this.value(wb, 'DeadlineEnabled', false) && !readiness && chargeSoc !== null
            && !(measuredSoc !== null && configuredMinimumSoc !== null && measuredSoc >= configuredMinimumSoc)
            && this.own(`Vehicles.Wallbox${wb}.MustCharge`);
        const mandatory = belowMin || targetDeadlineDue || Number(this.own(`Vehicles.Wallbox${wb}.ManualMinimumCurrent_A`) || 0) > 0;
        const requestedMinimumA = Number(this.own(`Vehicles.Wallbox${wb}.RequestedMinimumCurrent_A`) || 0);
        if (!Number.isFinite(requestedMinimumA)) return this.stop(d, 'Mindestladestrom ungueltig');
        const planW = Number(this.own(`Control.Targets.Wallbox${wb}_W`));
        if (!Number.isFinite(planW) || planW < 0 || !Number.isFinite(targetGridW))
            return this.stop(d, 'EMS-Leistungs-/Netzvorgabe fehlt oder ungueltig');
        const grantedDepartureW = parallel ? parallel.entry.departureMinimumW || 0 : planW;
        const liveDepartureW = belowMin && !readiness && Number.isFinite(configuredMinimumSoc)
            ? coordination?.liveDepartureMinimumW?.(wb, chargeSoc, minimumSoc, phases, voltage, this.now(), grantedDepartureW, socSample) || 0 : 0;
        const departureW = Math.min(maxA * phases * voltage, liveDepartureW, grantedDepartureW);
        const minimumA = parallel
            ? Math.min(maxA, Math.max(baseMinimumA, Math.ceil(parallel.entry.minimumW / (voltage * phases))))
            : mandatory ? Math.min(maxA, Math.max(baseMinimumA, Math.ceil(requestedMinimumA))) : baseMinimumA;
        const peerImportW = typeof this.adapter.engineContext?.priceProtectedPeerImportW === 'function'
            ? this.adapter.engineContext.priceProtectedPeerImportW() : 0;
        const price = this.currentPriceAuthorization(wb);
        const previousPriceW = Math.max(0, Number(this.own(`Control.Wallbox${wb}PriceGridCharge_W`)) || 0);
        // A tariff revision can occur after allocation and before this output
        // tick. Strip the old permission immediately, including during a
        // minimum-runtime, restart-grace or asynchronous start sequence.
        // Enabling the price option is not a grid-charge session. A PV-only
        // charger must retain ordinary minimum-runtime/stop-delay protection.
        const priceSession = price.gridW > 0 || previousPriceW > 0 || d.priceCharging === true;
        const batteryStep = !mandatory && !priceSession ? this.batteryStepBacking(parallel, wb, phases) : null;
        const storageCycle = parallel?.entry?.storageCycle
            ? coordination?.storageWallboxCycleBacking?.(wb, parallel.timestamp) : null;
        if (parallel?.entry?.storageCycle && (!storageCycle || mandatory || priceSession || phases !== 1))
            return this.stop(d, this.storageCycleStopReason(wb, 'BHKW-Ladefreigabe entfallen'), 'info');
        const pvCharging = !mandatory && !priceSession && !storageCycle && !batteryStep
            && !conservativePhaseTransition && !phaseSwitchPending;
        if (rebound && (!pvCharging || rebound.phases !== phases)) this.pvRebounds.delete(d);
        const nvpW = Math.max(0, actualKW * 1000 + targetGridW - (importW - exportW)
            + peerImportW + (batteryStep?.actualW ?? 0));
        const allocatedPvW = Math.max(0, planW - previousPriceW);
        const priceSafeW = priceSession ? Math.min(planW,
            allocatedPvW + price.gridW, parallel ? Infinity : nvpW + price.gridW) : planW;
        // Recheck grid permissions against the live SoC and budget before
        // treating watts from the joint grant as available.
        const authorizedMinimumW = mandatory ? Math.max(minimumA * phases * voltage, departureW) : 0;
        const lowSocStageA = belowMin && parallel?.entry?.lowSocGridTargetA > 0 && phases === 1
            ? coordination?.lowSocMinimumCurrent?.(wb, chargeSoc, 2) : 0;
        const lowSocGridW = lowSocStageA > 0 ? Math.min(maxA, lowSocStageA, parallel.entry.lowSocGridTargetA) * voltage : 0;
        const liveBudgetW = Math.max(nvpW + price.gridW, authorizedMinimumW, lowSocGridW, storageCycle?.minimumW ?? 0);
        const requestedW = parallel ? Math.min(Math.max(priceSafeW, departureW), parallel.entry.targetA * phases * voltage)
            : mandatory ? Math.max(this.value(wb, 'DeadlineEnabled', false) ? Math.min(planW, liveBudgetW) : planW,
                minimumA * phases * voltage)
                : combined ? priceSafeW : Math.min(priceSafeW, nvpW + price.gridW);
        // Completing an observed minimum-SoC charge ends that grid obligation;
        // it is not a passing PV dip. Never reconstruct this edge after a
        // restart already above minimum, or from missing/unqualified SoC.
        // The retained threshold does not expire; the original SoC still has
        // its own freshness gate.
        const minimumKnown = chargeSoc !== null && chargeSoc >= 0 && chargeSoc <= 100
            && minimumSoc !== null && minimumSoc >= 0 && minimumSoc <= 100
            && this.state(minimumSocId)?.ts > 0;
        if (minimumKnown && d.owned && allow === 1 && d.lastA >= baseMinimumA) {
            if (chargeSoc < minimumSoc) {
                d.minimumChargeFloor = minimumSoc;
                d.minimumChargeBelowAt = this.now();
                d.minimumChargeCompletedAt = 0;
            } else if (d.minimumChargeFloor !== null) {
                // The allocator may have processed this same completion just
                // before the output tick. Its own goal evidence distinguishes
                // that budget from an old grant predating a late SoC report.
                const grantSawGoal = parallel?.entry.completedMorningSocPct === d.minimumChargeFloor
                    && datedTrip?.morning?.target === d.minimumChargeFloor && chargeSoc >= d.minimumChargeFloor
                    && parallel.timestamp > d.minimumChargeBelowAt;
                d.minimumChargeCompletedAt = grantSawGoal ? parallel.timestamp : this.now();
                d.minimumChargeFloor = null;
            }
        }
        if (minimumKnown && d.minimumChargeCompletedAt > 0 && !mandatory) {
            const minimumW = baseMinimumA * phases * voltage;
            // A parallel allocation can include a peer's forced grid floor.
            // Use its explicit PV share, not positive targets or own NVP alone.
            // Older allocations without that share can prove a zero target
            // plus physical shortfall, or sufficient physical PV; otherwise
            // keep the edge pending rather than inventing a zero PV share.
            // A still-fresh allocation from before the observed SoC edge may
            // precede a real PV change. Await the next ordinary budget cycle,
            // not the configured 600-s stop delay, before classifying it.
            const pvW = !parallel ? nvpW : parallel.timestamp < d.minimumChargeCompletedAt ? null
                : parallel.entry.pvBudgetW !== undefined ? parallel.entry.pvBudgetW
                    : parallel.entry.targetA === 0 || nvpW >= minimumW ? nvpW : null;
            const budgetW = pvW === null ? null : Math.max(pvW + price.gridW, storageCycle?.minimumW ?? 0);
            if (budgetW !== null && budgetW < minimumW)
                return this.stop(d, 'Mindest-SoC erreicht; kein weiteres PV-/Preisbudget oder Pflichtladebedarf', 'info');
            // Once ordinary charging can continue, a later PV dip receives
            // the normal minimum-runtime and stop-delay policy again.
            if (budgetW !== null && budgetW >= minimumW && requestedW >= minimumW)
                d.minimumChargeCompletedAt = 0;
        }
        let amps = Math.floor(Math.min(maxA, (requestedW + (parallel ? 0.5 : 0)) / (voltage * phases)));
        // Reconcile the latest physical budget after the independently proven
        // minimum-SoC completion/PV provenance edge above. Unknown peer grid
        // attribution cannot manufacture more current; existing soft minimum
        // runtime/stop-delay policy below still preserves an admitted floor.
        const pvStepToleranceW = !priceSession
            ? batteryStep?.supportW ?? this.pvStepTolerance(parallel, wb) : 0;
        const pvStepAdmissionW = batteryStep ? Math.max(0, pvStepToleranceW - 20)
            : gridConstraints.pvImportAdmissionW(pvStepToleranceW);
        const holdCommandAt = d.electricalCommandAt || d.recoveredAt || 0;
        const confirmedAllocationA = d.pending?.stage === 'current' && d.pending.start !== true
            && d.pending.amps === d.lastA + 1 && feedbackA === d.pending.amps
            && !d.response && this.own(`Devices.Wallbox${wb}.ResponseState`) === 'confirmed'
            && Number(this.own(`Devices.Wallbox${wb}.ResponseConfirmedAt`)) >= d.pending.at
            ? d.pending.amps : d.lastA;
        const feedbackState = this.state(d.ids.feedback);
        const responseSentAt = Number(this.own(`Devices.Wallbox${wb}.ResponseSentAt`));
        const responseAckAt = Number(this.own(`Devices.Wallbox${wb}.ResponseAcknowledgedAt`));
        // Hold a confirmed pair against its original timely ACK, including
        // the tick before ordinary pending-current consumption. A restart or
        // another command cannot inherit this command's private write time.
        const confirmedOriginalAck = parallel && !priceSession && !conservativePhaseTransition && !phaseSwitchPending
            && d.owned && !d.recovering && d.activeSince > 0 && !d.response
            && this.own(`Devices.Wallbox${wb}.OutputActive`) === true
            && this.own(`Devices.Wallbox${wb}.ResponsePending`) === false
            && this.own(`Devices.Wallbox${wb}.ResponseState`) === 'confirmed'
            && Number(this.own(`Devices.Wallbox${wb}.ResponseCommand_A`)) === confirmedAllocationA
            && d.electricalCommandAt > 0 && responseSentAt === d.electricalCommandAt
            && responseSentAt === holdCommandAt && responseAckAt > responseSentAt
            && responseAckAt <= responseSentAt + this.feedbackTimeoutMs(d) && responseAckAt <= this.now()
            && Number(this.own(`Devices.Wallbox${wb}.ResponseConfirmedAt`)) >= responseAckAt
            && Number(this.own(`Devices.Wallbox${wb}.ResponseConfirmedAt`)) <= this.now()
            && feedbackState?.ack === true && !feedbackState.q
            && this.number(d.ids.feedback, deviceMaxAgeMs) === confirmedAllocationA
            && feedbackState.ts >= responseAckAt;
        const holdAckAt = confirmedOriginalAck ? responseAckAt : feedbackState?.ts;
        const retainedConfirmedSample = confirmedOriginalAck && [powerId,
            ...electricalPhases.map(p => mapping[`DP_WB${wb}_L${p + 1}_A`])]
            .some(id => this.measurementState(id)?.ts < feedbackState.ts);
        const measuredHoldA = batteryStep ? confirmedAllocationA : d.lastA;
        const measuredCurrentHeld = parallel && amps >= measuredHoldA && measuredHoldA > minimumA
            && d.owned && allow === 1 && feedbackA === measuredHoldA && !d.response
            && (!d.pending || batteryStep && measuredHoldA > d.lastA)
            && !conservativePhaseTransition && !priceSession
            && !this.responseEvidence?.(wb)?.assumed && holdCommandAt > 0
            && actualKW * 1000 > 20 && actualKW * 1000 <= liveBudgetW + pvStepToleranceW
            && measuredA >= measuredHoldA - 3
            && [powerId, ...(phases === 3 ? [0, 1, 2] : [0]).map(p => mapping[`DP_WB${wb}_L${p + 1}_A`])]
                .every(id => this.measurementState(id)?.ts > holdCommandAt
                    && this.measurementState(id)?.ts >= holdAckAt);
        // The allocator can run before a delayed go-e sample is consumed.
        // Hold only a physically confirmed existing command whose nominal
        // watts remain reserved; a newer sample never grants extra current.
        let allocationObservation = null;
        try {
            if (parallel && amps < confirmedAllocationA)
                allocationObservation = JSON.parse(this.own(`Control.Wallbox${wb}.AllocationDiagnostics_JSON`) || 'null');
        }
        catch (_) { /* Missing provenance keeps the ordinary soft target. */ }
        const confirmedStep = this.confirmedCurrentSteps.get(d);
        const admittedStep = this.meterReservations.get(confirmedStep);
        // The allocator saw the same go-e sample just before this output confirmed
        // its current and power increase. Budget for the whole admitted ampere,
        // including the portion the car has yet to take up.
        const fundedStep = allocationObservation?.responseState === 'vehicle_response' && confirmedOriginalAck
            && admittedStep?.phases === phases && confirmedStep.at === holdCommandAt
            && confirmedStep.amps === confirmedAllocationA && confirmedStep.ackAt === responseAckAt
            && this.now() < responseAckAt + this.responseSettleTimeoutMs()
            && measuredCurrentIncrease(admittedStep, confirmedAllocationA, current, actualKW * 1000, voltage)
            && [mapping.DP_GRID_IMPORT, mapping.DP_GRID_EXPORT]
                .every(id => this.measurementState(id)?.ts > responseAckAt)
            && admittedStep.powerW + phases * voltage <= actualKW * 1000 + targetGridW - importW + exportW + pvStepToleranceW
            && reservationsWithinAdmission(parallelLoads, admittedStep);
        const responseHoldMinimumA = fundedStep || this.measurementState(powerId)?.ts > allocationObservation?.measuredPowerAt
            ? Math.max(minimumA, confirmedAllocationA - 3) : confirmedAllocationA - 0.5;
        const freshAllocationResponseHeld = parallel && amps < confirmedAllocationA && parallel.entry.targetA >= minimumA
            && d.owned && allow === 1 && feedbackA === confirmedAllocationA
            && (!d.pending || confirmedAllocationA === d.pending.amps && confirmedAllocationA > d.lastA) && !d.response
            && !conservativePhaseTransition && !priceSession && !this.responseEvidence?.(wb)?.assumed
            && this.own(`Devices.Wallbox${wb}.ResponseState`) === 'confirmed'
            && Number(this.own(`Devices.Wallbox${wb}.ResponseCommand_A`)) === confirmedAllocationA
            && holdCommandAt > 0 && maxA >= confirmedAllocationA
            && allocationObservation?.valid === true && allocationObservation.timestamp === parallel.timestamp
            && Number.isFinite(allocationObservation.measuredPowerAt) && allocationObservation.measuredPowerAt > 0
            // The allocator may already have this exact sample while the
            // output has not yet published its electrical confirmation.
            // Accept equality only with explicit proof of that state edge.
            // Pending then confirmed also proves order within one clock millisecond.
            && (this.measurementState(powerId)?.ts > allocationObservation.measuredPowerAt
                || this.measurementState(powerId)?.ts === allocationObservation.measuredPowerAt
                    && allocationObservation.responseState === 'vehicle_response'
                    && Number(this.own(`Devices.Wallbox${wb}.ResponseConfirmedAt`)) >= allocationObservation.timestamp)
            && confirmedAllocationA * phases * voltage <= parallel.entry.reservedW + 0.5
            && actualKW * 1000 <= liveBudgetW + pvStepToleranceW
            // The electrical response contract already accepts a proved
            // increase within a 3-A vehicle offset. A stale allocation must
            // not apply a stricter 0.5-A test and immediately undo that same
            // confirmation when power is newer than the allocator's input.
            // The same poll can also prove the relative response to a funded step.
            // This only holds the fully reserved old command; a fresh
            // allocation, deficit or hard limit still wins.
            && electricalPhases.every(p => current[p] >= responseHoldMinimumA)
            && actualKW * 1000 > 20
            && [powerId, ...electricalPhases.map(p => mapping[`DP_WB${wb}_L${p + 1}_A`])]
                .every(id => this.measurementState(id)?.ts > holdCommandAt
                    && this.measurementState(id)?.ts >= holdAckAt)
            && [mapping.DP_GRID_IMPORT, mapping.DP_GRID_EXPORT]
                .every(id => this.measurementState(id)?.ts > holdCommandAt)
            && parallel.allocations.every(entry => entry.wb === wb || !entry.authorized
                || entry.targetA * entry.phases * voltage <= parallelLoads.wallboxesW[entry.wb] + 0.5)
            && Number.isFinite(parallel.heaterTargetW) && parallel.heaterTargetW >= 0
            && parallel.heaterTargetW <= parallelLoads.otherW;
        if (freshAllocationResponseHeld) amps = confirmedAllocationA;
        if (parallel && amps > minimumA) amps = Math.min(amps,
            Math.max(freshAllocationResponseHeld ? Math.min(confirmedAllocationA, maxA)
                : measuredCurrentHeld ? Math.min(measuredHoldA, maxA) : minimumA,
                Math.floor((liveBudgetW + 0.5) / (voltage * phases))));
        // Match a genuine small net deficit with the smallest relative
        // reduction. A delayed power sample must not turn 139 W into a
        // five-amp cut merely because nominal watts imply a lower ceiling.
        const deficitW = actualKW * 1000 - liveBudgetW;
        const reductionAdmission = d.response && this.meterReservations.get(d.response);
        const acknowledgedReduction = reductionAdmission && d.response.start !== true && !d.response.phaseChange
            && d.response.ackAt > d.response.at
            && d.response.ackAt <= d.response.at + this.feedbackTimeoutMs(d)
            && this.now() < d.response.ackAt + this.responseSettleTimeoutMs()
            && feedbackA === d.response.amps && reductionAdmission.phases === phases
            && reservationsWithinAdmission(parallelLoads, reductionAdmission)
            && (d.response.amps === d.lastA || d.response.amps === d.lastA + 1);
        const reductionCommandA = acknowledgedReduction ? d.response.amps : d.lastA;
        const relativeReductionA = reductionCommandA - Math.ceil((deficitW - pvStepToleranceW) / (phases * voltage));
        const measuredReduction = parallel && amps < relativeReductionA && relativeReductionA < reductionCommandA
            && relativeReductionA >= minimumA && deficitW > pvStepToleranceW
            && parallel.entry.targetA >= relativeReductionA && maxA >= reductionCommandA
            && d.owned && allow === 1 && feedbackA === reductionCommandA
            && (!d.pending || acknowledgedReduction && d.pending.stage === 'current'
                && d.pending.start !== true && d.pending.amps === reductionCommandA)
            && !conservativePhaseTransition && !priceSession && !phaseSwitchPending
            && !d.response?.start && !d.response?.phaseChange
            && !this.responseEvidence?.(wb)?.assumed && holdCommandAt > 0
            && actualKW * 1000 > 20
            && reductionCommandA * phases * voltage <= parallel.entry.reservedW + 0.5
            && [powerId, ...electricalPhases.map(p => mapping[`DP_WB${wb}_L${p + 1}_A`])]
                .every(id => this.measurementState(id)?.ts > holdCommandAt
                    && (this.measurementState(id)?.ts >= this.state(d.ids.feedback)?.ts || acknowledgedReduction))
            && (d.response?.ackAt > 0 || this.own(`Devices.Wallbox${wb}.ResponseState`) === 'confirmed');
        if (measuredReduction) amps = relativeReductionA;
        // Reclaim the observed running load once, then reserve only one new
        // ampere step. Cold starts, tariffs, phase transitions and hard caps
        // retain their nominal-power contracts. A transport ACK alone cannot
        // replenish this measured-step permission.
        const stepProof = d.measuredBudgetStep;
        if (stepProof && (conservativePhaseTransition || allow !== 1 || phases !== stepProof.phases))
            d.measuredBudgetStep = null;
        else if (stepProof) {
            const sampleIds = [powerId, ...electricalPhases.map(p => mapping[`DP_WB${wb}_L${p + 1}_A`])];
            const postStep = feedbackA === stepProof.amps
                && this.state(d.ids.feedback)?.ts > stepProof.at
                && sampleIds.every(id => this.measurementState(id)?.ts > stepProof.at
                    && this.measurementState(id)?.ts >= (stepProof.amps === confirmedAllocationA
                        ? holdAckAt : feedbackState?.ts));
            if (postStep && actualKW * 1000 >= stepProof.powerW + 0.5 * phases * voltage
                && electricalPhases.every((p, index) => current[p] >= stepProof.currents[index] + 0.5))
                d.measuredBudgetStep = null;
        }
        const nominalTargetA = Math.floor((planW + (parallel ? 0.5 : 0)) / (voltage * phases));
        // The same sustained-export deadline must govern measured funding and
        // the eventual bounded probe. Otherwise a valid early probe still
        // waits for the full settle timeout merely because nominal watts are
        // higher than the car's real uptake (persistent current offset).
        const limitedProbeDeadline = electricalResponse.earlyProbeAt
            ?? (d.response?.ackAt + this.responseSettleTimeoutMs());
        const limitedMeasuredResponse = parallel && (parallel.heaterTargetW ?? 0) <= parallelLoads.otherW
            && parallel.allocations.every(entry => entry.wb === wb || !entry.authorized
                || entry.targetA * entry.phases * voltage <= parallelLoads.wallboxesW[entry.wb] + 0.5)
            && d.response?.amps === d.lastA
            && d.response.start !== true && !d.response.phaseChange
            && d.response.ackAt > d.response.at
            && d.response.ackAt <= d.response.at + this.feedbackTimeoutMs(d)
            && this.now() >= limitedProbeDeadline
            && (d.limitedProbeAttempts || 0) < 2
            && [powerId, ...electricalPhases.map(p => mapping[`DP_WB${wb}_L${p + 1}_A`])]
                .every(id => this.measurementState(id)?.ts >= limitedProbeDeadline);
        const measuredStepEligible = (!parallel || pvStepToleranceW > 0) && d.owned && allow === 1 && d.lastA >= minimumA
            && feedbackA === d.lastA && !d.pending && (!d.response || limitedMeasuredResponse)
            && !conservativePhaseTransition && !priceSession
            && !this.responseEvidence?.(wb)?.assumed
            && actualKW * 1000 > 20 && measuredA >= d.lastA - 3;
        const measuredStepA = Math.min(maxA, nominalTargetA, d.lastA + 1);
        const measuredStepRequiredW = actualKW * 1000 + (measuredStepA - d.lastA) * phases * voltage;
        const measuredStepAllowed = measuredStepEligible && !batteryStep?.reversing && measuredStepA * phases * voltage > nvpW
            && (!d.measuredBudgetStep || limitedMeasuredResponse
                && d.measuredBudgetStep.amps === d.lastA && d.measuredBudgetStep.phases === phases)
            && measuredStepA > d.lastA && nvpW + pvStepAdmissionW >= measuredStepRequiredW;
        if (measuredStepAllowed) amps = measuredStepA;
        const measuredBudgetIncrease = measuredStepAllowed && amps > d.lastA;
        const budgetSources = [mapping.DP_GRID_IMPORT, mapping.DP_GRID_EXPORT].map(id => ({id,
            valueW: this.number(id, SMA_GRID_MAX_AGE_MS), ts: this.measurementState(id)?.ts ?? null}));
        const electricalSources = [powerId, ...(phases === 3 ? [0, 1, 2] : [0])
            .map(p => mapping[`DP_WB${wb}_L${p + 1}_A`])]
            .map(id => ({id, value: this.measurementState(id)?.val ?? null,
                unit: id === powerId ? 'kW' : 'A', ts: this.measurementState(id)?.ts ?? null}));
        const electricalCommandAt = d.response?.at || d.electricalCommandAt || d.recoveredAt || 0;
        const freshIncreaseBudget = !parallel || (budgetSources.every(source => source.ts > electricalCommandAt)
            && parallel.timestamp > electricalCommandAt);
        const freshIncreaseResponse = this.responseEvidence?.(wb)?.assumed === true
            || !retainedConfirmedSample && electricalSources.every(source => source.ts > electricalCommandAt);
        const responseDeadlineAt = d.response ? (d.response.ackAt
            ? d.response.ackAt + this.responseSettleTimeoutMs()
            : d.response.at + this.feedbackTimeoutMs(d)) : null;
        const measuredHoldActive = measuredCurrentHeld && amps === d.lastA
            && amps * phases * voltage > liveBudgetW + 0.5;
        const budgetDiagnostic = {timestamp: this.now(),
            basis: measuredReduction ? 'measured-relative-reduction'
                : freshAllocationResponseHeld ? 'fresh-response-allocation-hold'
                : measuredBudgetIncrease ? 'measured-one-amp-step'
                : measuredHoldActive ? 'measured-current-hold' : 'nominal',
            pvStepToleranceW, pvStepAdmissionW,
            availableW: nvpW + price.gridW,
            authorizedMinimumW, liveBudgetW, ...(departureW > 0 ? {departureMinimumW: departureW} : {}), ...(lowSocGridW > 0 ? {lowSocGridW} : {}),
            requiredW: measuredReduction ? actualKW * 1000 + (amps - d.lastA) * phases * voltage
                : measuredBudgetIncrease ? measuredStepRequiredW
                : measuredHoldActive ? actualKW * 1000 : amps * phases * voltage,
            nominalRequiredW: amps * phases * voltage,
            previousA: d.lastA, nextA: measuredBudgetIncrease ? measuredStepA : amps,
            pendingCommandA: d.pending?.amps ?? null,
            awaitingElectricalStep: Boolean(d.measuredBudgetStep) || electricalResponse.waiting === true,
            allocationAt: parallel?.timestamp ?? null, budgetSources, electricalSources,
            electricalCommandAt: electricalCommandAt || null,
            responseAcknowledgedAt: d.response?.ackAt || null, responseDeadlineAt,
            responseState: this.own(`Devices.Wallbox${wb}.ResponseState`) ?? null,
            freshIncreaseBudget, freshIncreaseResponse, hardMaximumA: maxA,
            liveMaximumA: Math.floor((liveBudgetW + 0.5) / (voltage * phases)),
            softTargetA: parallel?.entry.targetA ?? null, decision: 'target'};
        this.publish(wb, 'IncreaseBudget_JSON', JSON.stringify(budgetDiagnostic));
        const minimumRunSeconds = Number(this.adapter.config.wallboxMinimumRunTimeS ?? 120);
        const minimumRunMs = (Number.isFinite(minimumRunSeconds) ? Math.max(0, minimumRunSeconds) : 120) * 1000;
        const minimumRunActive = d.owned && allow === 1 && d.activeSince > 0
            && this.now() - d.activeSince < minimumRunMs;
        const startSequenceActive = d.owned && d.pending?.start === true
            && ['current', 'allow'].includes(d.pending.stage);
        const restartGraceSeconds = Number(this.adapter.config.wallboxRestartHandoffGraceS ?? 30);
        const restartGraceMs = (Number.isFinite(restartGraceSeconds) ? Math.max(10, restartGraceSeconds) : 30) * 1000;
        const restartGraceActive = d.owned && allow === 1 && d.recoveredAt > 0
            && this.now() - d.recoveredAt < restartGraceMs;
        const minimumRunRemainingS = minimumRunActive
            ? Math.max(0, Math.ceil((minimumRunMs - (this.now() - d.activeSince)) / 1000)) : 0;
        // Once the PV stop delay has started, subtract measured battery
        // support before deciding whether PV can sustain the minimum again.
        const stopDelayBatteryW = d.shortfallSince > 0 && !mandatory && !priceSession && !storageCycle?.pvGap
            && typeof coordination?.wallboxStopDelayBatteryPowerW === 'function'
            ? coordination.wallboxStopDelayBatteryPowerW() : 0;
        const pvBelowMinimum = stopDelayBatteryW > 0
            && actualKW * 1000 + targetGridW - (importW - exportW) - stopDelayBatteryW + 0.5
                < minimumA * phases * voltage;
        const softShortfall = !Number.isFinite(amps) || amps < minimumA || pvBelowMinimum;
        const stopDelaySeconds = Number(this.adapter.config.wallboxStopDelayS ?? 120);
        const stopDelayMs = (Number.isFinite(stopDelaySeconds) ? Math.max(0, stopDelaySeconds) : 120) * 1000;
        if (softShortfall && d.owned && allow === 1 && d.shortfallSince <= 0)
            d.shortfallSince = this.now();
        if (!softShortfall) d.shortfallSince = 0;
        const stopDelayActive = softShortfall && d.shortfallSince > 0
            && this.now() - d.shortfallSince < stopDelayMs;
        const stopDelayRemainingS = stopDelayActive
            ? Math.max(0, Math.ceil((stopDelayMs - (this.now() - d.shortfallSince)) / 1000)) : 0;
        this.publish(wb, 'StopDelayActive', stopDelayActive);
        this.publish(wb, 'StopDelayRemaining_s', stopDelayRemainingS);
        // A qualified 3P -> 1P change may fall one allocator cycle after
        // the ordinary soft stop timer. Let that imminent request finish,
        // rather than stopping just before it and arming a new cold start.
        // This is a short, absolute deadline; hard/house/source gates above
        // still win and a long hold/unknown budget never earns grace.
        let phaseDownGrace = false;
        if (parallel?.valid && phases === 3 && softShortfall) {
            let decision;
            try {decision = JSON.parse(this.own(`Control.Wallbox${wb}.PhaseDecision_JSON`) || 'null');}
            catch (_) { /* no provenance, ordinary stop timer */ }
            const marginMs = Math.min(30000, Math.max(10000,
                Number(this.adapter.config.slowCycleS || 5) * 2000 + 5000));
            phaseDownGrace = decision?.valid === true && decision.timestamp === parallel.timestamp
                && decision.phase === 3 && decision.desiredPhase === 1
                && ['real-budget-qualification', 'phase-minimum-hold'].includes(decision.reason)
                && Number.isFinite(decision.remainingS) && decision.remainingS >= 0
                && decision.remainingS * 1000 <= marginMs
                && Number.isFinite(decision.budgetW) && decision.budgetW >= decision.downMinimumW
                && Number.isFinite(decision.candidateSince) && decision.candidateSince > 0
                && Number.isFinite(decision.delayS) && decision.delayS >= 15 && decision.delayS <= 900
                && this.now() >= decision.candidateSince
                && this.now() <= decision.candidateSince + decision.delayS * 1000 + marginMs;
        }
        const confirmedDownshiftInFlight = parallel?.valid && d.owned && d.activeSince > 0
            && phaseControlMode === 'ems' && desiredPhases === 1 && parallel.entry.phases === 1
            && parallel.entry.targetA >= 6 && nvpW + price.gridW >= 6 * voltage
            && (phaseSwitchPending && confirmedPhases === 3
                || conservativePhaseTransition && confirmedPhases === 1
                    && d.phasePreviousPhases === 3 && phaseState?.ack === true
                    && this.now() >= phaseState.ts
                    && this.now() - phaseState.ts <= this.responseSettleTimeoutMs());
        phaseDownGrace ||= confirmedDownshiftInFlight;
        if (softShortfall) {
            if (!mandatory && priceSession && nvpW + price.gridW < minimumA * phases * voltage)
                return this.stop(d, 'Preisfenster beendet/ungueltig; keine Freigabe fuer Mindestlaufzeit-Netzbezug');
            if (d.owned && allow === 1 && !mandatory && !priceSession && !consumptionLimit.active
                && !startSequenceActive && !conservativePhaseTransition && !phaseDownGrace
                && parallel?.entry.targetA === 0
                && coordination?.wallboxYieldsToLateBatteryCharge?.(wb, phases, minimumA * phases * voltage,
                    parallel.timestamp, this.now()))
                return this.stop(d, 'Geplante PV-Schlussladung des Speichers hat Vorrang', 'info');
            if (!minimumRunActive && !restartGraceActive && !startSequenceActive && !stopDelayActive && !phaseDownGrace) {
                const startDelayActive = this.own(`Vehicles.Wallbox${wb}.StartDelayActive`) === true;
                const remainingS = Number(this.own(`Vehicles.Wallbox${wb}.StartDelayRemaining_s`) || 0);
                return this.stop(d, startDelayActive
                    ? `Einschaltverzoegerung: noch ${Math.max(0, Math.ceil(remainingS))} s`
                    : 'Budget/Begrenzung unter Mindeststrom');
            }
            // All hard gates and current/§14a/house-connection caps have already
            // passed. Only a soft surplus shortfall is overridden here.
            amps = Math.ceil(minimumA);
        }
        const heldCommandA = d.pending?.amps || d.lastA;
        const pendingPVStep = parallel && pvStepToleranceW > 0 && d.pending?.stage === 'current'
            && d.pending.start !== true && d.measuredBudgetStep?.amps === heldCommandA;
        // Electrical confirmation is evaluated before the transport ACK is
        // consumed below. For that one tick, retain the now measured pending
        // current just as an already consumed ACK would retain it. Do not
        // mistake the old d.lastA for permission to reverse the admitted step.
        const confirmedPendingCurrent = parallel && !priceSession && !conservativePhaseTransition
            && !phaseSwitchPending && amps < heldCommandA
            && d.pending?.stage === 'current' && d.pending.start !== true
            && !d.response && !electricalResponse.waiting && feedbackA === heldCommandA
            && this.own(`Devices.Wallbox${wb}.ResponseState`) === 'confirmed'
            && this.own(`Devices.Wallbox${wb}.ResponseConfirmedAt`) >= d.pending.at
            && parallel.entry.targetA >= heldCommandA
            && actualKW * 1000 <= liveBudgetW + pvStepToleranceW
            && parallelLoads.peerW + actualKW * 1000 <= parallel.budgetW + parallel.roundingToleranceW;
        if ((electricalResponse.waiting || pendingPVStep || confirmedPendingCurrent)
            && d.owned && allow === 1 && heldCommandA >= minimumA) {
            // Keep ordinary regulation from reversing/winding up a command
            // while its observed electrical effect is still unknown. A new
            // hard capacity limit, withdrawn tariff permission and every
            // stop gate remain effective; this is not permission to borrow
            // additional grid power or extend the existing stop timer.
            // A falling nominal surplus is not a measured shortfall while the
            // vehicle still responds to the previous command. Preserve only
            // that bounded command (never write above a new grant). A real
            // net deficit, hard cap or tariff withdrawal reduces immediately.
            const physicalBudgetW = nvpW + pvStepToleranceW;
            const responseRequiredW = parallel && pvStepToleranceW > 0 && d.measuredBudgetStep
                ? Math.max(actualKW * 1000, d.measuredBudgetStep.powerW + phases * voltage) : actualKW * 1000;
            // The NVP can already contain the admitted uptake while go-e still
            // reports the preceding current. Do not interpret this bounded
            // timestamp skew as lost PV. Only retain the admitted command:
            // no tariff borrowing, topology change, growing peer/heater
            // reservation, fresh net deficit or renewed response deadline.
            const response = d.response, admitted = response && this.meterReservations.get(response);
            const gridAt = Math.min(...budgetSources.map(source => source.ts));
            const admittedMeasuredStep = d.measuredBudgetStep && admitted && response
                && d.measuredBudgetStep.amps === heldCommandA
                && d.measuredBudgetStep.phases === phases
                && d.measuredBudgetStep.at <= response.at
                && d.measuredBudgetStep.powerW === admitted.powerW
                && response.amps === response.previousAmps + 1;
            const asynchronousMeterHold = parallel && admitted && !priceSession
                && !conservativePhaseTransition && !phaseSwitchPending
                // The same admitted one-amp PV step also owns a nominal
                // reservation. SMA may already contain its partial uptake
                // while go-e still reports the old load. Retain that proof
                // and deadline, including a fresh poll at the old level;
                // this exception cannot fund another step.
                && (!d.measuredBudgetStep || admittedMeasuredStep)
                && this.responseEvidence?.(wb)?.assumed !== true
                && response.start !== true && !response.phaseChange
                && response.amps === heldCommandA && response.previousAmps < heldCommandA
                && response.ackAt > response.at
                && response.ackAt <= response.at + this.feedbackTimeoutMs(d)
                && this.now() < response.ackAt + this.responseSettleTimeoutMs()
                && feedbackA === heldCommandA && phases === admitted.phases
                && gridAt > response.at
                && (admittedMeasuredStep ? gridAt > response.ackAt
                    : this.measurementState(powerId)?.ts < gridAt
                        && electricalSources.some(source => source.ts < gridAt))
                && importW - exportW - targetGridW - (batteryStep?.actualW ?? 0) <= pvStepToleranceW
                && reservationsWithinAdmission(parallelLoads, admitted);
            const softResponseHold = confirmedPendingCurrent || !priceSession && (!parallel || (physicalBudgetW >= responseRequiredW
                && parallelLoads.peerW + actualKW * 1000 <= parallel.budgetW + parallel.roundingToleranceW));
            if ((amps > heldCommandA && !electricalResponse.earlyProbeAt)
                || (amps < heldCommandA && (softResponseHold || asynchronousMeterHold))) {
                amps = Math.min(maxA, heldCommandA);
                if (amps < heldCommandA && parallel)
                    amps = Math.min(amps, Math.max(minimumA, parallel.entry.targetA));
                budgetDiagnostic.decision = amps < heldCommandA ? 'hard-reduction'
                    : confirmedPendingCurrent ? 'acknowledged-measured-current-hold'
                        : asynchronousMeterHold ? admittedMeasuredStep ? 'await-measured-step-response'
                            : 'await-asynchronous-meter-response' : 'await-electrical-response';
                budgetDiagnostic.nextA = amps;
                this.publish(wb, 'IncreaseBudget_JSON', JSON.stringify(budgetDiagnostic));
            }
        }
        // Remember actual price authorization for this run. Expiry followed
        // by a brief PV recovery must not renew permission for grid-backed
        // minimum runtime on the next dip. Clear only when the run stops.
        d.priceCharging = d.priceCharging === true || (!mandatory && price.gridW > 0);
        // Phase waiting must never manufacture a positive budget: first apply
        // the real minimum-runtime/stop-delay logic above, then suppress only
        // increases until the external controller confirms the new topology.
        // Reductions and all hard stops remain effective throughout the wait.
        if (phaseSwitchPending) {
            if (!d.owned) {
                this.publish(wb, 'OutputStatus', phaseRequest.status);
                return;
            }
            amps = Math.min(amps, Math.max(baseMinimumA, d.lastA || feedbackA));
        }
        this.publish(wb, 'FeedbackCurrent_A', feedbackA);
        this.publish(wb, 'AvailableCurrent_A', available);
        this.publish(wb, 'OutputPhases', phases);
        if (reason === 'WAIT_START_PEER') {
            // A peer can lose its minimum-SoC demand between our real startup
            // write and its ACK. Keep that bounded existing command, but do
            // not send a new ON/current increase until donor OFF and physical
            // quiet are both proved. Source, device, house and shared operator
            // caps above remain immediate stop gates. Consuming an ACK for an
            // ON already sent does not create a second start or a new timer.
            const pending = d.pending;
            if (pending?.stage === 'allow'
                && this.number(d.ids.allow, deviceMaxAgeMs) === 1
                && this.state(d.ids.allow).ts >= pending.at) {
                d.lastA = pending.amps;
                d.lastAt = this.now();
                if (d.activeSince <= 0) d.activeSince = this.now();
                d.pending = null;
                this.publishReservedPower(d, d.lastA * phases * voltage);
                this.publish(wb, 'OutputActive', true);
                this.publish(wb, 'OutputCommand_A', d.lastA);
            }
            this.publish(wb, 'OutputStatus',
                'Startauftrag erhalten; auf bestaetigtes AUS und elektrische Ruhe der abgebenden Wallbox warten');
            return;
        }
        // The net meter already includes actual heater consumption. A nominal
        // heater command mismatch alone must not block a charger. Start and
        // increase only with valid heater feedback and measured residual power
        // (or explicitly authorized mandatory/price charging). Physical phase
        // reservations and shared operator caps were checked above.
        const dhwReadyForWallboxIncrease = requiredA => (!parallel || (parallelLoads.peerW
            + Math.round(requiredA * phases * voltage) <= parallel.budgetW + parallel.roundingToleranceW + 0.001
            && (requiredA <= d.lastA || requiredA * phases * voltage <= liveBudgetW + 0.5
                || (measuredBudgetIncrease && requiredA <= measuredStepA
                    && measuredStepRequiredW <= liveBudgetW + pvStepAdmissionW))))
            && (!combined
            || (Number.isFinite(dhwActualW) && dhwActualW >= 0
                && (mandatory
                    // A coordinated fine regulator may already absorb all
                    // surplus and yields it to the allocated charger. Its
                    // validated reservations/caps above remain authoritative.
                    || (typeof coordination?.coordinatedEnergyEnabled === 'function'
                        && coordination.coordinatedEnergyEnabled())
                    || parallel
                    || (measuredBudgetIncrease && requiredA <= measuredStepA
                        && nvpW >= actualKW * 1000 + (requiredA - d.lastA) * phases * voltage)
                    || nvpW + price.gridW >= requiredA * phases * voltage)));
        const dhwWaitStatus = Number.isFinite(dhwActualW) && dhwActualW >= 0
            ? `Warten auf gemessenes Netzbudget: verfuegbar ${Math.round(nvpW + price.gridW)} W`
            : 'Warten auf gueltige EHZ-Leistungsmessung';
        // Admission margin is checked again at every stage, including before
        // ON. Waiting does not erase the heater's real/pending reservation.
        const startingThreePhase = phases === 3 && d.activeSince <= 0;
        const startMarginW = Math.max(0, Number(this.own('Config.WallboxStartReserve_W') ?? 300));
        if (startingThreePhase && !Number.isFinite(startMarginW))
            return this.stop(d, '3P-Startreserve ungueltig');
        const startRoomW = startingThreePhase && Number.isFinite(parallel?.hardBudgetW)
            ? parallel.hardBudgetW - parallelLoads.peerW - parallelLoads.otherW - startMarginW : Infinity;
        if (startRoomW < minimumA * phases * voltage) {
            this.publish(wb, 'OutputStatus', '3P-Start wartet auf freie EHZ-/Peer-Reserve und Startabstand');
            return;
        }
        let startA = minimumA;
        const bookedA = bookedTariffStartA(price, phases);
        if (d.activeSince <= 0 && bookedA > minimumA && !phaseSwitchPending
            && (!phaseSwitchEnabled || confirmedPhases === phases)) {
            const phaseRoomA = used.map(p => increaseLimit - house[p] + (phases === 3 ? current[p] : measuredA)
                - otherPendingW[p] / Math.min(230, voltage));
            startA = Math.max(minimumA, Math.floor(Math.min(bookedA, amps,
                startRoomW / (phases * voltage), ...phaseRoomA)));
        }
        // Revalidate the booked current up to ON. A reduced grant or a new
        // peer reservation can replace the pending current before its ACK.
        if (d.pending?.start && d.activeSince <= 0) amps = Math.min(amps, startA);
        // A native phase pause may briefly report allow=0. Wait for the
        // device to restore allow itself; never send ON on this evidence.
        // All source, eligibility and shared/physical budget gates above
        // still run on every tick. Any hard stop revokes this private token.
        const phasePause = this.phaseAllowPauses.get(d);
        if (phasePause && d.owned && !d.stopRequest && allow === 0
            && this.state(d.ids.allow)?.ts >= phasePause.targetAt
            && this.now() < phasePause.until) {
            phasePause.observedOff = true;
            this.publish(wb, 'OutputStatus', 'EMS-Phasenpause: automatische Ladefreigabe der Wallbox abwarten');
            return;
        }
        if (phasePause?.observedOff && allow === 1) this.phaseAllowPauses.delete(d);
        // Start from a confirmed stopped charger. Persist ownership before first write.
        if (!d.owned) {
            if (!dhwReadyForWallboxIncrease(startA)) {
                this.publish(wb, 'OutputStatus',
                    dhwWaitStatus);
                return;
            }
            this.invalidateAdoptionProof(d);
            if (d.currentCorrection) {
                delete d.currentCorrection;
                await this.adapter.setCompatState(`${this.adapter.namespace}.Devices.Wallbox${wb}.CurrentCorrection_JSON`, '{}', true);
            }
            d.owned = true;
            await this.adapter.setCompatState(`${this.adapter.namespace}.Devices.Wallbox${wb}.OutputOwned`, true, true);
            d.pending = {stage: 'stop', at: this.now()};
            await this.send(d, 'allow', 0);
            this.publish(wb, 'OutputStatus', 'Start: Ladefreigabe aus, Rueckmeldung abwarten');
            return;
        }
        if (allow === 1 && await this.handleCurrentCorrection(d, {feedbackA, allow, amps,
            maxA, minimumA, phases, phaseSwitchPending, conservativePhaseTransition, actualKW, measuredA})) return;
        if (d.pending) {
            const pending = d.pending;
            if (pending.start === true || ['stop', 'budget'].includes(pending.stage)) {
                if (!dhwReadyForWallboxIncrease(Math.min(amps, pending.amps || startA))) {
                    this.publish(wb, 'OutputStatus', dhwWaitStatus);
                    return;
                }
            }
            if (pending.stage === 'stop' || pending.stage === 'budget') {
                if (this.number(d.ids.allow, deviceMaxAgeMs) !== 0
                    || this.state(d.ids.allow).ts < pending.at) return;
                d.pending = {stage: 'current', amps: startA, at: this.now(), start: true};
                await this.send(d, 'command', startA);
                return;
            }
            // A lower still-valid current target supersedes an outstanding
            // increase. Stopping the charger here used to turn an ordinary
            // WB/EHZ reallocation into allow=0 and a new start delay. Hard
            // gates and caps have already returned above; therefore replace
            // the command and wait for its acknowledgement instead.
            // A replaced command no longer owns an electrical step proof.
            // Clear it here as well as in the ordinary reduction path: lastA
            // may still equal the replacement while the higher ACK is pending.
            if (amps < pending.amps) {
                d.measuredBudgetStep = null;
                const resumeStart = pending.start === true || pending.stage === 'allow';
                d.pending = {stage: 'current', amps, at: this.now(), start: resumeStart,
                    ...(pending.retried ? {retried: true} : {})};
                await this.send(d, 'command', amps, pending);
                this.publish(wb, 'OutputStatus',
                    `Sinkendes Soll: offenen Befehl durch ${amps} A ersetzt; Rueckmeldung abwarten`);
                return;
            }
            if (pending.stage === 'current') {
                if (this.number(d.ids.feedback, deviceMaxAgeMs) !== pending.amps
                    || this.state(d.ids.feedback).ts < pending.at) return;
                if (pending.start) {
                    // Output ownership includes a zero command whose electrical
                    // response is still outstanding. Wait before enabling the car.
                    if (coordination?.wallboxWaitsForBatteryPause?.(wb)) {
                        this.publish(wb, 'OutputStatus', 'Pflichtladung wartet auf bestaetigten Speicherstillstand');
                        return;
                    }
                    d.pending = {stage: 'allow', amps: pending.amps, at: this.now(), start: true};
                    await this.send(d, 'allow', 1);
                    return;
                }
            } else if (this.number(d.ids.allow, deviceMaxAgeMs) !== 1
                || this.state(d.ids.allow).ts < pending.at) return;
            d.lastA = pending.amps;
            this.publishReservedPower(d, d.lastA * phases * voltage);
            d.lastAt = this.now();
            if (pending.stage === 'allow' && d.activeSince <= 0) d.activeSince = this.now();
            d.pending = null;
        }
        if (allow !== 1) return this.stop(d, 'Ladefreigabe extern entzogen');
        if (feedbackA !== d.lastA) return this.stop(d, 'Sollstrom-Rueckmeldung widerspruechlich; keine sichere Korrektur');
        // A confirmed phase change may keep the same ampere command. Its
        // reservation must then follow the new topology even without a write.
        this.publishReservedPower(d, d.lastA * phases * voltage);
        this.publish(wb, 'OutputActive', true);
        if (d.error5Resume) this.clearError5Resume(d);
        this.setSequenceResume(d, false);
        this.publish(wb, 'OutputCommand_A', d.lastA);
        if (d.activeSince <= 0) d.activeSince = this.now();
        const recoveryStatus = this.now() - d.recoveredAt < 60000 ? '; nach Neustart uebernommen' : '';
        const runStatus = minimumRunActive
            ? `; Mindestlaufzeit noch ${minimumRunRemainingS} s` : '';
        const stopDelayStatus = stopDelayActive
            ? `; Leistungsdelle: ${minimumA} A, Abschaltung fruehestens in ${stopDelayRemainingS} s` : '';
        const graceStatus = restartGraceActive ? '; Neustart-Sollwertschutz aktiv' : '';
        const phaseStatus = phaseSwitchPending
            ? `; Phasenreserve ${phases}P; warte auf ${desiredPhases}P (Modus bestaetigt ${confirmedPhases}P)`
            : phaseControlMode === 'script' ? '; bestaetigte Skript-Phasen'
                : phaseSwitchEnabled ? '; EMS-Phasen bestaetigt' : '; feste Topologie';
        this.publish(wb, 'OutputStatus', `PRODUKTIV: ${d.lastA} A / ${phases} Phase(n)${phaseStatus}${combined ? '; EHZ-Feinregelung' : ''}${runStatus}${stopDelayStatus}${graceStatus}${recoveryStatus}`);
        // Only a return to the adjacent step we just relinquished needs persistence.
        // Check before the ramp clips a genuinely larger request to a single amp.
        const retryingStep = rebound && this.pvRebounds.has(d) && d.lastA === rebound.amps && amps === d.lastA + 1;
        if (electricalResponse.waiting && amps === d.lastA) {
            this.publish(wb, 'OutputStatus',
                `PRODUKTIV: ${d.lastA} A / ${phases} Phase(n)${phaseStatus}; ${electricalResponse.status}${runStatus}${stopDelayStatus}${graceStatus}`);
            return;
        }
        const cycleMs = Math.max(2, Number(this.adapter.config.slowCycleS ?? 5)) * 1000;
        const ramp = Math.max(1, Number(combined
            ? this.adapter.config.wallboxCombinedMaxStepA ?? 1
            : this.adapter.config.wallboxMaxStepA ?? 6));
        amps = Math.min(amps, d.lastA + ramp);
        if (amps > d.lastA && this.now() - d.lastAt < cycleMs) return;
        if (amps > d.lastA && (!freshIncreaseBudget || !freshIncreaseResponse)) {
            budgetDiagnostic.decision = !freshIncreaseBudget ? 'await-new-budget' : 'await-new-electrical-sample';
            budgetDiagnostic.nextA = d.lastA;
            this.publish(wb, 'IncreaseBudget_JSON', JSON.stringify(budgetDiagnostic));
            this.publish(wb, 'OutputStatus', !freshIncreaseBudget
                ? 'Warten auf neues Netzbudget nach dem letzten Befehl; keine Erhoehung'
                : 'Warten auf neue elektrische Messung nach dem letzten Befehl; keine Erhoehung');
            return;
        }
        let limitedResponseProbe = false;
        if (amps > d.lastA && electricalResponse.increaseBlocked) {
            const response = d.response;
            const probeA = Math.min(amps, d.lastA + 1);
            const deadline = electricalResponse.earlyProbeAt ?? response?.ackAt + this.responseSettleTimeoutMs();
            limitedResponseProbe = parallel && !priceSession && !conservativePhaseTransition
                && !this.responseEvidence?.(wb)?.assumed && !d.pending
                && (!d.measuredBudgetStep || d.measuredBudgetStep.amps === d.lastA && d.measuredBudgetStep.phases === phases)
                && response?.start !== true && !response?.phaseChange
                && response?.amps === d.lastA && feedbackA === d.lastA && response?.ackAt > 0
                && this.now() >= deadline && (d.limitedProbeAttempts || 0) < 2
                && actualKW * 1000 > 20 && electricalPhases.every(p => current[p] >= Math.max(1, baseMinimumA - 3))
                && [powerId, ...electricalPhases.map(p => mapping[`DP_WB${wb}_L${p + 1}_A`])]
                    .every(id => this.measurementState(id)?.ts >= deadline)
                && probeA <= maxA && probeA <= parallel.entry.targetA
                && (probeA * phases * voltage <= liveBudgetW
                    || measuredBudgetIncrease && probeA === measuredStepA
                        && measuredStepRequiredW <= liveBudgetW + pvStepAdmissionW);
            if (!limitedResponseProbe) {
                budgetDiagnostic.decision = 'await-measured-current-progress';
                budgetDiagnostic.nextA = d.lastA;
                if (d.limitedProbeAttempts) budgetDiagnostic.limitedProbeAttempts = d.limitedProbeAttempts;
                this.publish(wb, 'IncreaseBudget_JSON', JSON.stringify(budgetDiagnostic));
                this.publish(wb, 'OutputStatus', electricalResponse.status);
                return;
            }
            amps = probeA;
            budgetDiagnostic.limitedProbeAttempt = (d.limitedProbeAttempts || 0) + 1;
            budgetDiagnostic.limitedProbeMaximum = 2;
        }
        if (amps > d.lastA && d.measuredBudgetStep && !limitedResponseProbe) {
            this.publish(wb, 'OutputStatus', 'Warten auf neue elektrische Antwort des letzten 1-A-Budgetschritts; keine weitere Erhoehung');
            return;
        }
        if (amps > d.lastA && !dhwReadyForWallboxIncrease(amps)) {
            this.publish(wb, 'OutputStatus',
                dhwWaitStatus);
            return;
        }
        // Never wind up commands when the car/device is not taking the requested current.
        // The shadow controller may supply its simulated response to its own
        // previous command. Physical phase/house protection above always uses
        // the real measured currents, including in shadow operation.
        const simulatedResponseA = this.responseCurrentA?.(wb);
        const responseA = Number.isFinite(simulatedResponseA) && simulatedResponseA >= 0
            ? simulatedResponseA : measuredA;
        if (amps > d.lastA && responseA < d.lastA - 3 && !limitedResponseProbe) {
            this.publish(wb, 'OutputStatus', 'Warten: Fahrzeug/go-e nimmt vorgegebenen Ladestrom noch nicht ab');
            return;
        }
        if (retryingStep && !qualifyPvRebound(rebound, previousPvObservation, pair)) {
            budgetDiagnostic.decision = 'await-stable-pv-step';
            budgetDiagnostic.nextA = d.lastA;
            budgetDiagnostic.pvReboundSamples = rebound.observation?.samples ?? 0;
            this.publish(wb, 'IncreaseBudget_JSON', JSON.stringify(budgetDiagnostic));
            this.publish(wb, 'OutputStatus', `PV-Ladung bei ${d.lastA} A; warte auf stabilen Ueberschuss fuer ${amps} A`);
            return;
        }
        if (amps !== d.lastA) {
            if (amps < d.lastA) d.measuredBudgetStep = null;
            else if (measuredBudgetIncrease) d.measuredBudgetStep = {at: this.now(),
                amps, phases, powerW: actualKW * 1000, currents: electricalPhases.map(p => current[p])};
            budgetDiagnostic.nextA = amps;
            budgetDiagnostic.requiredW = measuredReduction || measuredBudgetIncrease
                ? actualKW * 1000 + (amps - d.lastA) * phases * voltage : amps * phases * voltage;
            budgetDiagnostic.decision = amps < d.lastA ? 'reduce-current'
                : limitedResponseProbe ? 'limited-response-probe' : 'increase-current';
            this.publish(wb, 'IncreaseBudget_JSON', JSON.stringify(budgetDiagnostic));
            d.pending = {stage: 'current', amps, at: this.now(), start: false};
            try {
                await this.send(d, 'command', amps);
            } catch (error) {
                // A lost optional buffer cancels this increase. The next
                // control tick still reevaluates the running current and all stops.
                if (error.code !== 'WALLBOX_STEP_BACKING_UNAVAILABLE' || amps <= d.lastA) throw error;
                d.pending = null;
                d.measuredBudgetStep = null;
                this.publish(wb, 'OutputStatus', 'Keine Stromerhoehung: Speicherpuffer gerade nicht verfuegbar');
                return;
            }
            // Superseding a pending write is a transport correction, not a
            // reduction from an established operating point.
            if (pvCharging && amps === d.lastA - 1)
                this.pvRebounds.set(d, {amps, phases, at: d.electricalCommandAt, observation: null});
            if (limitedResponseProbe) {
                d.limitedProbeAttempts = (d.limitedProbeAttempts || 0) + 1;
                if (!measuredBudgetIncrease) d.measuredBudgetStep = null;
                this.adapter.log.info?.(`Wallbox ${wb}: Bounded correction attempt ${d.limitedProbeAttempts}/2 at ${amps} A after confirmed command without sufficient current increase`);
            }
            this.publish(wb, 'OutputStatus', `Befehl ${amps} A gesendet; bestaetigte Rueckmeldung abwarten`);
        }
    }

    async tick() {
        if (!this.ready || this.busy || this.stopping) return;
        this.busy = true;
        try {
            const mapping = this.adapter.readMapping();
            for (const d of this.devices) {
                try {
                    await this.update(d, mapping);
                    // update can consume a current ACK or confirm uptake. Save
                    // that exact established state now; communication may fail
                    // before another output tick. This call only witnesses fresh
                    // evidence and never holds, writes or changes timestamps.
                    telemetryBridge(this, d, mapping, this.telemetryBridgeProofs, {captureOnly: true});
                }
                catch (error) {
                    if (error.code === 'WALLBOX_PARALLEL_GRANT_CHANGED') {
                        await this.stop(d, error.message);
                        continue;
                    }
                    d.fault = `Schreib-/Regelfehler: ${error.message}`;
                    this.publish(d.wb, 'OutputFault', d.fault);
                    this.adapter.log.error(`Wallbox ${d.wb}: write/control failed: ${error.message}`);
                    try { await this.stop(d, d.fault); } catch (stopError) { this.adapter.log.error(stopError.message); }
                }
            }
            const dhw = this.own('Devices.MyPV_DHW.OutputActive') === true
                || this.own('Devices.MyPV_DHW.OutputOwned') === true;
            const active = this.devices.some(d => d.owned);
            const extensions = ['Battery', 'MyPV_Heating', 'HeatPump'].some(name =>
                this.own(`Devices.${name}.OutputOwned`) === true || this.own(`Devices.${name}.OutputActive`) === true);
            this.adapter.setCompatState(`${this.adapter.namespace}.System.NoActuation`, !dhw && !active && !extensions, true);
            this.adapter.setCompatState(`${this.adapter.namespace}.Control.Mode`,
                extensions ? 'ALPHA_ENERGY_COORDINATED' : this.mode(active, dhw), true);
        } finally {
            this.busy = false;
            for (const resolve of this.idleWaiters.splice(0)) resolve();
        }
    }

    async stopAll() {
        // Calls already in progress see stopping before any subsequent enabling write.
        const results = await Promise.allSettled(this.devices.filter(d => d.owned)
            .map(d => this.stop(d, 'Adapter wird beendet')));
        const failures = results.filter(result => result.status === 'rejected');
        if (failures.length) throw new AggregateError(failures.map(result => result.reason),
            'Nicht alle Wallbox-Ausgaenge konnten gestoppt werden');
    }
}

module.exports = WallboxOutput;
