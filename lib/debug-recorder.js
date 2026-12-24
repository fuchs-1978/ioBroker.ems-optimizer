'use strict';

const {CHANNELS: heatPumpChannels} = require('./heatpump-setpoints');
const {randomUUID} = require('node:crypto');
const {serialize, deserialize} = require('node:v8');
const {houseConnectionSettings} = require('./native-mapping');
const {SMA_GRID_MAX_AGE_MS} = require('./source-diagnostics');
const sunEnergyHeads = require('./sunenergy-heads');

const MAX_EVENTS = 100;
const MAX_TRACE = 120;
const TRACE_INTERVAL_MS = 10000;
// Identical byte budget for generated history exports and restored history.
const MAX_RESTORE_BYTES = 2 * 1024 * 1024;
const TEXT_LIMIT = 600;
const COORDINATION_FIELDS = ['FineRegulator', 'HeaterBudgetMode', 'AllowHeaterGridImport',
    'CoordinationActive', 'CoordinationStatus', 'UncontrolledGridPower_W', 'AvailablePVPower_W',
    'BatteryPVReserve_W', 'HeaterPVAllocation_W', 'HeaterCheapGridAllocation_W',
    'ProtectedGridImport_W', 'GrossConsumptionTarget_W', 'CheapEnergyAllowed',
    'ThermalPriceValid', 'CurrentTotalPrice_ct_kWh', 'ThermalPriceSource', 'ThermalPricePolicyStatus'];
const BATTERY_CONTEXT_FIELDS = ['actual_W', 'target_W', 'commandInternal_W', 'commandGS_W',
    'soc_pct', 'active', 'owned', 'status', 'fault', 'reservedCharge_W', 'unobservedCommand_W'];
const HEATER_RESERVATION_FIELDS = ['reservedPower_W', 'reservedPhase1_W', 'reservedPhase2_W',
    'reservedPhase3_W', 'reservationPending', 'reservationStatus'];
const HEATING_CONTEXT_FIELDS = ['actual_W', 'target_W', 'command_W', 'active', 'owned',
    'status', 'fault', 'coolingBlocked', 'inhibited', ...HEATER_RESERVATION_FIELDS];
const HEAT_PUMP_CONTEXT_FIELDS = ['mode', 'valid', 'reason', 'holdRemaining_s', 'coolingActive'];
const WALLBOX_VEHICLE_FIELDS = ['Connected', 'SoC_pct', 'SoCValid', 'ReportedSoC_pct', 'EstimatedSoC_pct',
    'SocEstimateStatus', 'MinimumSoC_pct', 'TargetSoC_pct', 'BelowMinimum', 'TaperCurrentLimit_A',
    'MaximumPower_W', 'MinimumPower_W', 'Priority', 'EffectivePriorityScore', 'UserRelease', 'Release',
    'MustCharge', 'StartDelayActive', 'StartDelayRemaining_s', 'MinimumRunTimeActive', 'MinimumRunTimeRemaining_s',
    'DetectedPhases', 'RequestedMinimumCurrent_A', 'CurrentConstraintStatus', 'Status'];
const WALLBOX_DEVICE_FIELDS = ['Present', 'ControlEnabled', 'OutputActive', 'OutputOwned', 'OutputStatus',
    'OutputFault', 'LastStopSourceDiagnostics_JSON', 'OutputCommand_A', 'OutputPhases', 'ConfirmedPhases',
    'PhaseTransitionActive', 'PhaseControlMode', 'PhaseSwitchPending', 'PhaseSwitchTimedOut',
    'PhaseSwitchRemaining_s', 'PhaseSwitchStatus', 'StopDelayActive', 'StopDelayRemaining_s',
    'LastStopReason', 'LastStopAt', 'StopConfirmedAt', 'StopPowerPending', 'ResponseState', 'ResponsePending',
    'ResponseRemaining_s', 'ResponseStatus', 'ResponseSentAt', 'ResponseAcknowledgedAt', 'ResponseConfirmedAt'];
const WALLBOX_STATE_EDGE = /Reason|State|Fault|Pending|Owned|Active|Valid|ConfirmedAt|AcknowledgedAt/;
const WALLBOX_TIMER_EDGE = /Remaining_s$/;
const WALLBOX_EDGE_FIELDS = [
    ...WALLBOX_VEHICLE_FIELDS.map(key => ['Vehicles', key]),
    ...WALLBOX_DEVICE_FIELDS.map(key => ['Devices', key])
].filter(([, key]) => WALLBOX_STATE_EDGE.test(key) || WALLBOX_TIMER_EDGE.test(key));
const DISCRETE = [
    'System.Mode', 'System.RealOutputsEnabled', 'System.DataValid', 'Control.Enabled',
    'Control.Mode', 'Control.RegulatorMode', 'Control.Valid', 'Control.SelectedWallbox', 'Control.ActiveWallboxes_JSON',
    'Config.WallboxParallelChargingEnabled', 'Control.RestartHandoffActive',
    'Control.ParallelDistributionActive', 'Control.ParallelDistributionReleased',
    'Control.GridOperatorLimitActive', 'Plan.Valid', 'History.Ready', 'History.Building',
    ...[0, 1, 2].flatMap(wb => [
        ...['Present', 'ControlEnabled', 'OutputActive', 'OutputOwned', 'OutputFault',
            'StopDelayActive', 'ConfirmedPhases', 'PhaseTransitionActive', 'LastStopAt']
            .map(key => `Devices.Wallbox${wb}.${key}`),
        ...['Connected', 'SoCValid', 'UserRelease', 'Release', 'MustCharge',
            'StartDelayActive', 'MinimumRunTimeActive', 'DetectedPhases']
            .map(key => `Vehicles.Wallbox${wb}.${key}`)
    ]),
    ...['Present', 'ControlEnabled', 'Release', 'OutputActive', 'OutputOwned', 'TemperatureLock', 'TemperatureValid', 'OutputReservationPending']
        .map(key => `Devices.MyPV_DHW.${key}`),
    ...['Present', 'ControlEnabled', 'DriverReady', 'RegulationAvailable', 'CanCharge',
        'CanDischarge', 'OutputOwned', 'OutputActive', 'Fault', 'EffectiveMinimumSoC_pct',
        'TemperatureReserveValid', 'TemperatureReserveHeld'].map(key => `Devices.Battery.${key}`),
    ...[1, 2, 3].flatMap(head => ['Valid', 'OutputOwned', 'ActuatorSettled']
        .map(key => `Devices.Battery.Heads.${head}.${key}`)),
    ...['Valid', 'CapacityValid'].map(key => `Devices.Battery.Profile.${key}`),
    ...['Present', 'ControlEnabled', 'DriverReady', 'Release', 'OutputActive', 'OutputOwned',
        'OutputFault', 'LastStopAt', 'CoolingBlocked', 'Inhibited', 'TemperatureValid', 'OutputReservationPending']
        .map(key => `Devices.MyPV_Heating.${key}`),
    ...['Present', 'ControlEnabled', 'RequestedMode', 'AdviceEnabled', 'AdviceValid',
        'CoolingActive', 'CoolingDataValid'].map(key => `Devices.HeatPump.${key}`),
    ...['FineRegulator', 'HeaterBudgetMode', 'AllowHeaterGridImport', 'CoordinationActive',
        'CheapEnergyAllowed', 'ThermalPriceValid'].map(key => `Control.${key}`)
];
const DISCRETE_SET = new Set(DISCRETE);
const REASONS = ['Control.Status', 'Control.ParallelWallboxStatus', 'Control.GridOperatorStatus', 'History.Status',
    ...[0, 1, 2].map(wb => `Devices.Wallbox${wb}.OutputStatus`),
    'Devices.MyPV_DHW.OutputStatus', 'Devices.MyPV_DHW.ControlReason', 'Devices.MyPV_DHW.Status',
    'Devices.Battery.OutputStatus', 'Devices.Battery.DriverStatus', 'Devices.Battery.TemperatureReserveStatus',
    'Devices.Battery.Profile.Status',
    'Devices.MyPV_Heating.OutputStatus', 'Devices.MyPV_Heating.Status',
    'Devices.MyPV_Heating.DriverStatus', 'Devices.HeatPump.AdviceReason',
    'Control.CoordinationStatus', 'Control.ThermalPricePolicyStatus',
    'Devices.MyPV_DHW.OutputReservationStatus', 'Devices.MyPV_Heating.OutputReservationStatus'];

function scalar(value) {
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    if (typeof value === 'boolean') return value;
    return typeof value === 'string' ? value.slice(0, TEXT_LIMIT) : null;
}
function number(value) {
    if (!['number', 'string'].includes(typeof value) || String(value).trim() === '') return null;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
}
function stamp(ts) { return {ts, timestamp: new Date(ts).toISOString()}; }
function stableReason(value) {
    // Preserve identities such as WB2, Wallbox1 and phase1, while ignoring
    // continuously changing watts, amps and countdowns in the same reason.
    return typeof value === 'string' ? value.replace(/(?<![\p{L}\d_])[+-]?\d+(?:[.,]\d+)?/gu, '#') : value;
}
function selected(value) { return [-1, 0, 1, 2].includes(value) ? value : null; }
function copyFields(source, keys) {
    return Object.fromEntries(keys.map(key => [key, scalar(source?.[key])]));
}
function allocationDetails(value) {
    try {
        if (typeof value !== 'string' || value.length > 20000) return null;
        const parsed = JSON.parse(value);
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
    } catch { return null; }
}
// Central planned participants do not replace per-device ACK and electric response.
function participantIndices(value) {
    try {
        const parsed = typeof value === 'string' && value.length <= 1000 ? JSON.parse(value) : value;
        return Array.isArray(parsed) ? [...new Set(parsed.filter(wb => [0, 1, 2].includes(wb)))].slice(0, 3) : null;
    } catch { return null; }
}
function parallelAllocation(value) {
    const parsed = typeof value === 'string' ? allocationDetails(value) : value;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || parsed.schema !== 1) return null;
    return {schema: 1, timestamp: number(parsed.timestamp), valid: typeof parsed.valid === 'boolean' ? parsed.valid : null,
        order: participantIndices(parsed.order), budgetW: number(parsed.budgetW), hardBudgetW: number(parsed.hardBudgetW),
        slowBudgetW: number(parsed.slowBudgetW), voltage: number(parsed.voltage),
        minimumTotalW: number(parsed.minimumTotalW), mandatoryGridW: number(parsed.mandatoryGridW),
        sourceDiagnostics: Array.isArray(parsed.sourceDiagnostics) ? parsed.sourceDiagnostics.slice(0, 12)
            .map(d => ({id: scalar(d?.id), reason: scalar(d?.reason), rawValue: scalar(d?.rawValue),
                ack: typeof d?.ack === 'boolean' ? d.ack : null, q: number(d?.q), ts: number(d?.ts),
                ageMs: number(d?.ageMs), maximumAgeMs: number(d?.maximumAgeMs)})) : null,
        allocations: Array.isArray(parsed.allocations) ? parsed.allocations.filter(a => [0, 1, 2].includes(a?.wb)).slice(0, 3)
            .map(a => ({wb: a.wb, authorized: typeof a.authorized === 'boolean' ? a.authorized : null,
                targetA: number(a.targetA), phases: [1, 3].includes(a.phases) ? a.phases : null,
                reservedW: number(a.reservedW), minimumW: number(a.minimumW)})) : null,
        waiting: Array.isArray(parsed.waiting) ? parsed.waiting.filter(w => [0, 1, 2].includes(w?.wb)).slice(0, 3)
            .map(w => ({wb: w.wb, reason: scalar(w.reason)})) : null};
}
function parallelContext(value) {
    return {enabled: typeof value?.enabled === 'boolean' ? value.enabled : null,
        status: scalar(value?.status), active: participantIndices(value?.active), allocation: parallelAllocation(value?.allocation)};
}
function heaterReservationContext(source) {
    return {reservedPower_W: source.OutputReservedPower_W,
        reservedPhase1_W: source.OutputReservedPhase1_W, reservedPhase2_W: source.OutputReservedPhase2_W,
        reservedPhase3_W: source.OutputReservedPhase3_W, reservationPending: source.OutputReservationPending,
        reservationStatus: source.OutputReservationStatus};
}

// Complete per-head proof stays bounded. Never publish the driver's private
// rawResponse (which can contain addresses and unrelated device configuration).
function batteryHeadFeedback(adapter, now, maxAgeMs) {
    if (adapter.config.batteryDispatchMode !== 'sunenergy-heads') return null;
    const topology = sunEnergyHeads.readTopology(adapter.config);
    return {valid: topology.valid, reason: topology.reason, count: topology.count,
        heads: topology.heads.map(head => {
            const raw = adapter.getCachedState(head.rawResponseId);
            const result = sunEnergyHeads.parseHeadSnapshot(raw, {now, maxAgeMs,
                index: head.index, onlineState: adapter.getCachedState(head.onlineId) ?? null, includeDiagnostics: true});
            const own = key => scalar(adapter.getCachedState(
                `${adapter.namespace}.Devices.Battery.Heads.${head.index}.${key}`)?.val);
            return {index: head.index, sourceId: head.rawResponseId, setpointId: head.setpointId,
                sourceTs: result.sourceTs, deviceTs: result.deviceTs ?? null, sourceAck: raw?.ack ?? null, sourceQ: raw?.q ?? null,
                sourceAgeMs: result.sourceAgeMs, valid: result.valid, reason: result.reason,
                actual_W: result.valid ? result.acPowerW : null,
                reportedGS_W: result.valid ? result.gsW : null,
                soc_pct: result.valid ? result.soc : null, packs: result.valid ? result.packs : null,
                manualMode: result.valid ? result.mm : null, localMode: result.valid ? result.lm : null,
                deviceDiagnostics: result.deviceDiagnostics ?? null,
                feedbackTiming: adapter.shadowController?.batteryFeedbackTiming?.latest(head.setpointId, now) ?? null,
                owned: own('OutputOwned'), commandInternal_W: own('OutputCommandInternal_W'),
                reservedCharge_W: own('OutputReservedCharge_W'),
                unobservedCommand_W: own('OutputUnobservedCommand_W'),
                status: own('Status'), fault: scalar(adapter.getCachedState(
                    `${adapter.namespace}.Devices.Battery.Fault`)?.val), settled: own('ActuatorSettled')};
        })};
}

/** A read-only flight recorder. Scheduling and actuator ownership stay outside. */
class DebugRecorder {
    constructor(adapter) {
        this.adapter = adapter;
        this.session = randomUUID();
        this.initialized = false;
        this.enabled = true;
        this.stopped = false;
        this.events = [];
        this.trace = [];
        this.eventCount = 0;
        this.lastTraceAt = null;
        this.observed = new Map();
        this.writing = new Map();
        this.latest = new Map();
        this.lastPublished = new Map();
        this.warningAt = null;
        this.pendingStops = new Map();
        this.eventsRevision = 0;
        this.historyExport = null;
        this.serializedRows = new WeakMap();
    }

    warn() {
        const now = Date.now();
        if (this.warningAt !== null && now - this.warningAt < 60000) return;
        this.warningAt = now;
        try { this.adapter.log?.warn('EMS-Debug: Diagnose konnte nicht vollstaendig aktualisiert werden; Regelung bleibt unabhaengig.'); }
        catch { /* Diagnostics must not affect control, including a failing logger. */ }
    }

    guard(callback, fallback = undefined) {
        try { return callback(); } catch { this.warn(); return fallback; }
    }

    state(id) { return this.adapter.getCachedState(id) || null; }
    own(id) { return scalar(this.state(`${this.adapter.namespace}.${id}`)?.val); }

    // A source witness keeps the original metadata and NULL. It describes one
    // cached observation, never simultaneous history for the entire frame.
    sourceState(id) {
        const state = typeof id === 'string' && id ? this.state(id) : null;
        return {id: typeof id === 'string' && id ? id : null,
            state: state == null ? null : deserialize(serialize(state))};
    }

    publish(key, value) {
        // At most one running write plus one replacement per state. A slow DB
        // cannot create an unbounded chain of snapshots in the control process.
        if (this.writing.has(key)) { this.latest.set(key, value); return; }
        // The user may have issued another ack=false command while a previous
        // equal-valued acknowledgement was still in flight. Compare the live
        // cache as well, including ACK, before discarding that queued reply.
        if (this.lastPublished.get(key) === value && this.guard(() => {
            const current = this.state(`${this.adapter.namespace}.Debug.${key}`);
            return current?.val === value && current.ack === true;
        }, false)) return;
        this.guard(() => {
            const pending = Promise.resolve(this.adapter.setCompatState(
                `${this.adapter.namespace}.Debug.${key}`, value, true));
            this.writing.set(key, pending);
            void pending.then(() => this.lastPublished.set(key, value), () => this.warn())
                .then(() => {
                    this.writing.delete(key);
                    if (this.latest.has(key)) {
                        const latest = this.latest.get(key);
                        this.latest.delete(key);
                        this.publish(key, latest);
                    }
                }).catch(() => this.warn());
        });
    }

    async initialize() {
        try {
            const definitions = {
                Enabled: [true, 'switch.enable', 'Debug-Aufzeichnung aktivieren', true],
                Clear: [false, 'button', 'Nur Debug-Ereignisse und Leistungsverlauf loeschen', true],
                Summary: ['', 'text', 'Aktuelle EMS-Kurzdiagnose'],
                Snapshot_JSON: ['{}', 'json', 'Aktueller Diagnosezustand mit Messwertqualitaet'],
                Events_JSON: ['[]', 'json', 'Letzte 100 Zustandswechsel, aelteste zuerst'],
                PowerTrace_JSON: ['[]', 'json', 'Bis zu 20 Minuten Leistungsverlauf im 10-s-Raster'],
                LastEvent: ['', 'text', 'Letzter aufgezeichneter Zustandswechsel'],
                LastUpdate: [0, 'value.time', 'Zeitpunkt des letzten Diagnose-Snapshots'],
                EventCount: [0, 'value', 'Ereignisse seit letztem Loeschen, inklusive Ringueberlauf'],
                ...Object.fromEntries([0, 1, 2].map(wb => [`Wallbox${wb}.Summary`, ['', 'text', `Kurzdiagnose WB${wb}`]])),
                'EHZ.Summary': ['', 'text', 'Kurzdiagnose Trinkwasser-EHZ'],
                'Battery.Summary': ['', 'text', 'Kurzdiagnose Speicher mit eindeutigen Leistungsvorzeichen'],
                'Heating.Summary': ['', 'text', 'Kurzdiagnose Heizpuffer-EHZ'],
                'HeatPump.Summary': ['', 'text', 'WP-Betriebsartempfehlung ohne externe Schaltung'],
                'Coordination.Summary': ['', 'text', 'Aktiver Feinregler und gemeinsame Leistungsbudgets']
            };
            await Promise.all(Object.entries(definitions).map(([id, [initial, role, name, write]]) =>
                this.adapter.queueCompatState(`${this.adapter.namespace}.Debug.${id}`, initial,
                    {type: typeof initial, role, name, write: write === true})));
            if (this.adapter.unloading || this.stopped) return;
            this.events = this.restore('Events_JSON', MAX_EVENTS, event => {
                if (!event || !Number.isFinite(event.ts) || event.ts <= 0
                    || typeof event.session !== 'string' || typeof event.type !== 'string') return null;
                return {...stamp(event.ts), session: event.session.slice(0, 80),
                    type: event.type.slice(0, 80), source: scalar(event.source),
                    from: scalar(event.from), to: scalar(event.to),
                    context: this.copyContext(event.context)};
            });
            this.trace = this.restore('PowerTrace_JSON', MAX_TRACE, item => {
                if (!item || !Number.isFinite(item.ts) || item.ts <= 0 || typeof item.session !== 'string') return null;
                return {...stamp(item.ts), session: item.session.slice(0, 80), ...this.copyContext(item)};
            });
            const count = number(this.own('Debug.EventCount'));
            this.eventCount = Math.max(this.events.length, Number.isSafeInteger(count) && count >= 0 ? count : 0);
            this.enabled = this.own('Debug.Enabled') !== false;
            this.initialized = true;
            this.publish('Clear', false);
            if (this.enabled) {
                const snapshot = this.snapshot();
                this.seedObserved();
                this.record('session.start', 'Debug', null, 'Aufzeichnung gestartet', snapshot);
                this.sample();
            } else this.publish('Summary', 'Debug-Aufzeichnung deaktiviert; vorhandene Daten bleiben erhalten.');
        } catch { this.warn(); }
    }

    restore(key, limit, transform) {
        // own() intentionally truncates diagnostic text, so read only these two
        // explicit persisted JSON states without that ordinary text limit.
        const text = this.state(`${this.adapter.namespace}.Debug.${key}`)?.val;
        if (typeof text !== 'string' || Buffer.byteLength(text) > MAX_RESTORE_BYTES) return [];
        return this.guard(() => {
            const parsed = JSON.parse(text);
            if (!Array.isArray(parsed) || parsed.length > 10000) return [];
            // The complete payload is already byte-bounded. The transform
            // copies only fixed keys and bounded strings, including legacy
            // entries; avoid rejecting valid multibyte/escaped own messages.
            return parsed.slice(-limit).map(transform).filter(Boolean)
                .sort((a, b) => a.ts - b.ts).slice(-limit);
        }, []);
    }

    measurement(id, now, maxAgeMs = 120000, command = false, allowBoolean = false, requireAck = true) {
        if (typeof id !== 'string' || !id.trim()) return {id: null, val: null, valid: false, reason: 'nicht konfiguriert', ack: null, q: null, ts: null, lc: null, ageMs: null};
        const state = this.state(id);
        const ts = Number.isFinite(state?.ts) ? state.ts : null;
        const ageMs = ts === null ? null : now - ts;
        const val = scalar(state?.val);
        const validValue = command ? [true, false, 0, 1, '0', '1'].includes(val)
            : number(val) !== null || (allowBoolean && typeof val === 'boolean');
        const valid = Boolean(state && validValue && !state.q && ts !== null && ts > 0 && ageMs >= 0
            && (command || ((!requireAck || state.ack === true) && ageMs <= maxAgeMs)));
        return {id: id.slice(0, 512), val, valid,
            reason: !state ? 'fehlt' : !validValue ? 'Wert ungueltig' : state.q ? 'Qualitaet ungueltig'
                : ts === null || ts <= 0 || ageMs < 0 ? 'Zeitstempel ungueltig'
                    : !command && requireAck && state.ack !== true ? 'nicht bestaetigt'
                        : !command && ageMs > maxAgeMs ? 'veraltet' : 'OK',
            ack: typeof state?.ack === 'boolean' ? state.ack : null, q: scalar(state?.q), ts, lc: state?.lc ?? null, ageMs,
            maxAgeMs: Number.isFinite(maxAgeMs) ? maxAgeMs : null, ackRequired: !command && requireAck};
    }

    heartbeat(id, now, maxAgeMs, allowISO = false, requireFreshState = true) {
        const result = this.measurement(id, now, requireFreshState ? maxAgeMs : Infinity);
        const numeric = number(result.val);
        const valueTs = numeric === null && allowISO && typeof result.val === 'string'
            ? Date.parse(result.val) : numeric;
        const stateValid = result.ts > 0 && result.ageMs >= 0 && result.ack === true && !result.q
            && (!requireFreshState || result.ageMs <= maxAgeMs);
        const valueValid = Number.isFinite(valueTs) && valueTs > 0 && valueTs <= now
            && now - valueTs <= maxAgeMs;
        return {...result, valueTimestamp: Number.isFinite(valueTs) ? valueTs : null,
            valueAgeMs: Number.isFinite(valueTs) ? now - valueTs : null,
            valid: stateValid && valueValid,
            reason: stateValid && valueValid ? 'OK' : 'Heartbeat fehlt/ungueltig/veraltet'};
    }

    wallboxRecordEdgeStates() {
        return [0, 1, 2].map(wb => {
            const device = this.adapter.wallboxOutput?.devices?.find(item => item.wb === wb);
            return {
                ...Object.fromEntries(WALLBOX_EDGE_FIELDS.map(([prefix, key]) =>
                    [key, this.own(`${prefix}.Wallbox${wb}.${key}`)])),
                stopPending: Boolean(device?.stopRequest)
            };
        });
    }

    snapshot(now = Date.now()) {
        const mapping = this.adapter.readMapping?.() || {};
        const config = this.adapter.config || {};
        const tankMaxAgeMs = Math.max(5, number(this.own('Config.DHWTemperatureMaxAge_min')) ?? 60) * 60000;
        const measurements = {
            gridImport: this.measurement(mapping.DP_GRID_IMPORT, now, SMA_GRID_MAX_AGE_MS),
            gridExport: this.measurement(mapping.DP_GRID_EXPORT, now, SMA_GRID_MAX_AGE_MS),
            // Same measurement-only PV contract as observe/readFreshNumber.
            // Script-generated sums may use ack=false; never apply this to
            // device feedback, grid, protection or weather/forecast sources.
            pv: {...this.measurement(mapping.DP_PV_POWER, now, 120000, false, false, false),
                sourceContract: 'derived-pv-measurement: numeric, quality=0, fresh; ack retained, not required'},
            bhkw: config.bhkwPresent === true ? {
                power: this.measurement(mapping.DP_BHKW_POWER, now,
                    Math.max(1, Number(config.bhkwPowerMaxAgeS) || 120) * 1000),
                energy: this.measurement(mapping.DP_BHKW_ENERGY, now,
                    Math.max(1, Number(config.bhkwEnergyMaxAgeS) || 86400) * 1000),
                energyUnit: scalar(config.bhkwEnergyUnit || 'kWh')
            } : {present: false},
            ehzOutputs: [1, 2, 3].map(i => this.measurement(config[`dhwOutput${i}Id`] || mapping[`DP_DHW_OUTPUT${i}`], now)),
            ehzTemperatures: [1, 2, 3, 4].map(i => this.measurement(mapping[`DP_DHW_TEMP${i}`], now, tankMaxAgeMs)),
            haCritical: this.measurement(mapping.DP_HA_CRITICAL, now, Infinity, false, true),
            haPhases: [1, 2, 3].map(i => ({
                import: this.measurement(mapping[`DP_HA_L${i}_IMPORT_W`], now, SMA_GRID_MAX_AGE_MS),
                export: this.measurement(mapping[`DP_HA_L${i}_EXPORT_W`], now, SMA_GRID_MAX_AGE_MS),
                current: this.measurement(config[`dhwHaL${i}CurrentId`]
                    || mapping[`DP_DHW_HA_L${i}_CURRENT_A`], now, SMA_GRID_MAX_AGE_MS)
            }))
        };
        const invalidRaw = this.state(`${this.adapter.namespace}.System.InvalidInputs_JSON`)?.val;
        const invalidInputs = typeof invalidRaw === 'string' && invalidRaw.length <= 16000
            ? this.guard(() => { const parsed = JSON.parse(invalidRaw);
                return Array.isArray(parsed) ? parsed.slice(0, 50).map(scalar) : []; }, []) : [];
        const fields = (prefix, keys) => Object.fromEntries(keys.map(key => [key, this.own(`${prefix}.${key}`)]));
        const age = id => { const ts = number(this.own(id)); return {ts, ageMs: ts !== null && ts > 0 ? now - ts : null}; };
        const wallboxes = [0, 1, 2].map(wb => {
            const d = this.adapter.wallboxOutput?.devices?.find(device => device.wb === wb);
            const deviceMaxAge = Math.max(5, number(config.wallboxMeasurementMaxAgeS) ?? 30) * 1000;
            const feedback = Object.fromEntries(['allow', 'feedback', 'connection', 'error', 'available', 'phaseMode']
                .map(key => [key, this.measurement(d?.ids?.[key] || config[`wb${wb}${{
                    allow: 'AllowOutputId', feedback: 'AmpereFeedbackId', connection: 'ConnectionId',
                    error: 'ErrorId', available: 'AvailableCurrentId', phaseMode: 'PhaseModeId'}[key]}`], now,
                ['phaseMode', 'connection'].includes(key) ? Infinity : deviceMaxAge, false, key === 'connection')]));
            const raw = {
                car: this.measurement(mapping[`DP_WB${wb}_CAR`], now, deviceMaxAge),
                power: this.measurement(mapping[`DP_WB${wb}_POWER`], now, deviceMaxAge),
                soc: this.measurement(mapping[`DP_WB${wb}_SOC`], now, 7200000),
                userRelease: this.measurement(mapping[`DP_WB${wb}_ALLOW`], now, Infinity, true),
                phaseCurrents: [1, 2, 3].map(i => this.measurement(mapping[`DP_WB${wb}_L${i}_A`], now, deviceMaxAge)),
                ...feedback
            };
            raw.power.unit = 'kW';
            const inputSources = Object.fromEntries(Object.entries({userRelease: 'ALLOW', soc: 'SOC',
                minimumSoc: 'MIN_SOC', targetSoc: 'TARGET', release: 'RELEASE',
                configuredPhases: 'PHASES', manualMinimumCurrent: 'AMIN',
                socEnergy: 'SOC_ENERGY', socMeasuredAt: 'SOC_MEASURED_AT'})
                .map(([key, suffix]) => [key, this.sourceState(mapping[`DP_WB${wb}_${suffix}`])]));
            return {wb, selected: this.own('Control.SelectedWallbox') === wb,
                productionArmed: config[`wb${wb}ProductionArmed`] === true,
                ...fields(`Vehicles.Wallbox${wb}`, WALLBOX_VEHICLE_FIELDS),
                ...fields(`Devices.Wallbox${wb}`, WALLBOX_DEVICE_FIELDS),
                target_W: this.own(`Control.Targets.Wallbox${wb}_W`),
                target_A: this.own(`Control.Targets.Wallbox${wb}_A`),
                allocation: allocationDetails(this.state(`${this.adapter.namespace}.Control.Wallbox${wb}.AllocationDiagnostics_JSON`)?.val),
                increaseBudget: allocationDetails(this.state(`${this.adapter.namespace}.Devices.Wallbox${wb}.IncreaseBudget_JSON`)?.val),
                responseProbe: allocationDetails(this.state(`${this.adapter.namespace}.Devices.Wallbox${wb}.ResponseProbe_JSON`)?.val),
                startReservation: allocationDetails(this.state(`${this.adapter.namespace}.Devices.Wallbox${wb}.OutputStartReservation_JSON`)?.val),
                adoptionProof: allocationDetails(this.state(`${this.adapter.namespace}.Devices.Wallbox${wb}.OutputAdoptionProof_JSON`)?.val),
                ...(d?.lastCurrentConflict && String(this.own(`Devices.Wallbox${wb}.LastStopReason`)).endsWith(
                    `[current:${d.lastCurrentConflict.at}:${d.lastCurrentConflict.gate}]`)
                    ? {currentConflict: d.lastCurrentConflict} : {}),
                actual_W: raw.power.valid ? number(raw.power.val) * 1000 : null,
                pending: d?.pending ? {...copyFields(d.pending, ['stage', 'amps', 'start', 'at']),
                    ageMs: Number.isFinite(d.pending.at) ? now - d.pending.at : null} : null,
                stopPending: Boolean(d?.stopRequest), recovering: d?.recovering === true, measurements: raw, inputSources};
        });
        const reservationSource = this.sourceState(`${this.adapter.namespace}.Devices.MyPV_DHW.OutputReservationState_JSON`);
        const ehz = {...fields('Devices.MyPV_DHW', ['Present', 'ControlEnabled', 'Release', 'OutputActive',
            'OutputOwned', 'OutputCommand_W', 'OutputStatus', 'ControlReason', 'ActuatorSettled',
            'ActuatorDifference_W', 'CommandAge_s', 'EffectiveStep_W', 'TemperatureLock', 'TemperatureValid', 'Status',
            'TemperaturePowerLimit_W', 'MinimumAdmissionPower_W', 'BottomTemperature_C', 'MiddleLowerTemperature_C', 'MiddleUpperTemperature_C',
            'TopTemperature_C', 'AverageTemperature_C', 'OutletTemperature_C', 'RemainingCapacity_kWh', 'ActualPower_W',
            'OutputReservedPower_W', 'OutputReservedPhase1_W', 'OutputReservedPhase2_W',
            'OutputReservedPhase3_W', 'OutputReservationPending', 'OutputReservationStatus']),
        temperatureSources: allocationDetails(this.state(`${this.adapter.namespace}.Devices.MyPV_DHW.TemperatureSources_JSON`)?.val),
        reservationState: allocationDetails(reservationSource.state?.val), reservationSource,
        target_W: this.own('Control.Targets.MyPV_DHW_W'),
        actual_W: measurements.ehzOutputs.every(m => m.valid)
            ? measurements.ehzOutputs.reduce((sum, m) => sum + number(m.val), 0) : null};
        const setting = (key, native, fallback) => number(this.own(`Config.${key}`))
            ?? number(config[native]) ?? fallback;
        const batteryAgeMs = setting('BatteryMeasurementMaxAge_s', 'batteryMeasurementMaxAgeS', 30) * 1000;
        const batterySocAgeMs = setting('BatterySoCMaxAge_s', 'batterySoCMaxAgeS', 300) * 1000;
        const batteryHeadMode = config.batteryDispatchMode === 'sunenergy-heads';
        const batteryHeartbeat = this.heartbeat(batteryHeadMode ? '' : config.batteryHeartbeatId || mapping.DP_BATTERY_HEARTBEAT,
            now, batteryAgeMs, true, false);
        const batteryHead = String(batteryHeadMode ? '' : config.batterySetpointId || '')
            .match(/^(sunenergyxt500\.\d+)\.(heads\.\d+)\.control\.GS$/);
        const batterySource = (id, maximumAgeMs) => {
            const ownHead = source => batteryHead && typeof source === 'string'
                && source.startsWith(`${batteryHead[1]}.${batteryHead[2]}.`);
            const coherent = Boolean(batteryHead && (ownHead(id)
                || typeof id === 'string' && id.startsWith(`${batteryHead[1]}.total.`)
                    && this.own('Devices.Battery.SingleHeadVerified') === true)
                && config.batteryHeartbeatId === `${batteryHead[1]}.info.lastUpdate`
                && [config.batteryOnlineId, config.batteryManualModeId, config.batteryLocalModeId].every(ownHead));
            const result = this.measurement(id, now,
                coherent && batteryHeartbeat.valid ? Infinity : maximumAgeMs);
            return {...result, driverBound: coherent, rawAgeLimitMs: maximumAgeMs,
                validatedByHeartbeat: coherent && batteryHeartbeat.valid && result.valid,
                freshnessSource: coherent && batteryHeartbeat.valid ? 'same-driver heartbeat' : 'state timestamp'};
        };
        const batteryMeasurements = {
            power: batterySource(batteryHeadMode ? '' : config.batteryAcPowerId || mapping.DP_BATTERY_AC_POWER, batteryAgeMs),
            dcPower: batterySource(batteryHeadMode ? mapping.DP_BATTERY_POWER : config.batteryPowerId || mapping.DP_BATTERY_POWER, batteryAgeMs),
            soc: batterySource(batteryHeadMode ? mapping.DP_BATTERY_SOC : config.batterySocId || mapping.DP_BATTERY_SOC, batterySocAgeMs),
            heartbeat: batteryHeartbeat,
            online: this.measurement(batteryHeadMode ? '' : config.batteryOnlineId || mapping.DP_BATTERY_ONLINE, now, Infinity, false, true),
            manualMode: this.measurement(batteryHeadMode ? '' : config.batteryManualModeId || mapping.DP_BATTERY_MANUAL_MODE, now, Infinity, false, true),
            localMode: this.measurement(batteryHeadMode ? '' : config.batteryLocalModeId || mapping.DP_BATTERY_LOCAL_MODE, now, Infinity, false, true),
            fault: this.measurement(config.batteryFaultId || mapping.DP_BATTERY_FAULT, now, Infinity, false, true),
            temperature: this.measurement(config.batteryTemperatureId || mapping.DP_BATTERY_TEMPERATURE, now, batteryAgeMs),
            forecastTemperature: this.measurement(this.own('Config.BatteryTemperatureForecastId')
                || config.batteryTemperatureForecastId, now,
                setting('BatteryTemperatureForecastMaxAge_h', 'batteryTemperatureForecastMaxAgeH', 24) * 3600000)
        };
        const effectiveMinimumState = this.state(`${this.adapter.namespace}.Devices.Battery.EffectiveMinimumSoC_pct`);
        const selection = allocationDetails(this.own('Devices.Battery.TemperatureReserveSelection_JSON'));
        const temperatureReserve = {
            enabled: (this.own('Config.BatteryTemperatureMinSoCEnabled')
                ?? config.batteryTemperatureMinSocEnabled) === true,
            valid: this.own('Devices.Battery.TemperatureReserveValid'),
            held: this.own('Devices.Battery.TemperatureReserveHeld'),
            status: scalar(this.own('Devices.Battery.TemperatureReserveStatus')),
            selectedAt: number(this.own('Devices.Battery.TemperatureReserveLastSelectionAt')),
            periodKey: scalar(this.own('Devices.Battery.TemperatureReservePeriod')),
            selection: selection?.schema === 1 ? copyFields(selection, ['schema', 'sourceId', 'minSoc',
                'temperatureC', 'sourceTs', 'sourceAck', 'sourceQ', 'selectedAt', 'periodKey']) : null
        };
        const acPowerId = config.batteryAcPowerId || mapping.DP_BATTERY_AC_POWER;
        const acSourceMatches = Boolean(batteryHead && batteryMeasurements.power.driverBound
            && [ `${batteryHead[1]}.${batteryHead[2]}.grid.GP`, `${batteryHead[1]}.total.gridPower` ].includes(acPowerId));
        batteryMeasurements.power.unit = 'W';
        batteryMeasurements.power.kind = 'AC GP: positive discharge';
        batteryMeasurements.power.acceptedAsGSFeedback = acSourceMatches;
        batteryMeasurements.dcPower.unit = 'W';
        batteryMeasurements.dcPower.kind = 'DC BP: history/planning only';
        const battery = {...fields('Devices.Battery', ['Present', 'ControlEnabled', 'DriverReady', 'DriverStatus',
            'SingleHeadVerified', 'RegulationAvailable', 'CanCharge', 'CanDischarge', 'RequestedPower_W',
            'OutputCommand_W', 'OutputCommandInternal_W', 'ActualPower_W', 'OutputOwned', 'OutputActive',
            'OutputStatus', 'Fault', 'ActuatorSettled', 'ActuatorDifference_W', 'CommandAge_s', 'EffectiveStep_W',
            'OutputReservedCharge_W', 'OutputUnobservedCommand_W', 'OutputUnobservedCommandSince']),
        productionArmed: config.batteryProductionArmed === true,
        signConvention: {actualAndInternal: 'positive = charge; negative = discharge',
            requestedAndGS: 'positive = discharge; negative = charge',
            measuredACPowerMultiplier: -1, dcPower: 'separate BP telemetry; not GS feedback'},
        target_W: this.own('Control.Targets.Battery_W'),
        actual_W: batteryMeasurements.power.valid && acSourceMatches
            ? -number(batteryMeasurements.power.val) : null,
        soc_pct: batteryMeasurements.soc.valid ? number(batteryMeasurements.soc.val) : null,
        minimumSoC_pct: effectiveMinimumState ? number(effectiveMinimumState.val) : this.own('Config.BatteryMinSoC_pct'),
        fixedMinimumSoC_pct: this.own('Config.BatteryMinSoC_pct'), maximumSoC_pct: this.own('Config.BatteryMaxSoC_pct'),
        temperatureReserve,
        fineReserve_W: this.own('Config.BatteryFineReserve_W'), measurements: batteryMeasurements};
        battery.dispatchMode = config.batteryDispatchMode || 'single-head';
        battery.headFeedback = batteryHeadFeedback(this.adapter, now, batteryAgeMs);
        if (battery.headFeedback) {
            battery.deviceProfile = fields('Devices.Battery.Profile', ['Valid', 'Status', 'SoC_pct',
                'ActualPower_W', 'OnlinePacks', 'Capacity_kWh', 'CapacityValid', 'MaxCharge_W',
                'MaxDischarge_W', 'DeviceMinSoC_pct', 'DeviceMaxSoC_pct', 'SourceAt', 'OldestSourceAt']);
            const heads = battery.headFeedback.heads;
            const complete = battery.headFeedback.valid && heads.length > 0 && heads.every(h => h.valid);
            battery.actual_W = complete ? heads.reduce((sum, head) => sum + head.actual_W, 0) : null;
            battery.soc_pct = complete ? heads.reduce((sum, head) => sum + head.soc_pct * head.packs, 0)
                / heads.reduce((sum, head) => sum + head.packs, 0) : null;
        }
        const heatingAgeMs = setting('HeatingTemperatureMaxAge_s', 'heatingTemperatureMaxAgeS', 3600) * 1000;
        const heatingOutputAgeMs = setting('HeatingOutputMaxAge_s', 'heatingOutputMaxAgeS', 120) * 1000;
        const coolingAgeMs = setting('HeatingCoolingMaxAge_s', 'heatingCoolingMaxAgeS', 120) * 1000;
        const coolingHeartbeatId = config.heatingCoolingHeartbeatId || mapping.DP_HEAT_COOLING_HEARTBEAT;
        const coolingHeartbeat = this.heartbeat(coolingHeartbeatId, now, coolingAgeMs);
        const cooling = this.measurement(config.heatingCoolingActiveId || mapping.DP_HEAT_COOLING_ACTIVE,
            now, coolingHeartbeatId && coolingHeartbeat.valid ? Infinity : coolingAgeMs, false, true);
        if (coolingHeartbeatId && !coolingHeartbeat.valid) {
            cooling.valid = false;
            cooling.reason = 'Konfigurierter Kuehlstatus-Heartbeat fehlt/ungueltig/veraltet';
        }
        cooling.validatedByHeartbeat = Boolean(coolingHeartbeatId && coolingHeartbeat.valid && cooling.valid);
        const heatingMeasurements = {
            outputs: [1, 2, 3].map(i => this.measurement(config[`heatingOutput${i}Id`]
                || mapping[`DP_HEAT_OUTPUT${i}`], now, heatingOutputAgeMs)),
            temperature: this.measurement(config.heatingTempId || mapping.DP_HEAT_TEMP, now, heatingAgeMs),
            outletTemperature: this.measurement(config.heatingOutletTempId || mapping.DP_HEAT_OUTLET_TEMP, now, heatingAgeMs),
            connection: this.measurement(config.heatingConnectionId || mapping.DP_HEAT_CONNECTION, now, Infinity, false, true),
            cooling, coolingHeartbeat
        };
        const heating = {...fields('Devices.MyPV_Heating', ['Present', 'ControlEnabled', 'Available', 'Release',
            'DriverReady', 'DriverStatus', 'TemperaturePowerLimit_W', 'Temperature_C', 'TemperatureValid',
            'CoolingDataValid', 'CoolingActive', 'CoolingBlocked', 'Inhibited', 'RemainingCapacity_kWh',
            'ActualPower_W', 'Status', 'OutputOwned', 'OutputActive', 'OutputCommand_W', 'OutputLastWrite',
            'OutputStatus', 'OutputFault', 'LastStopReason', 'LastStopAt', 'ActuatorSettled',
            'OutputReservedPower_W', 'OutputReservedPhase1_W', 'OutputReservedPhase2_W',
            'OutputReservedPhase3_W', 'OutputReservationPending', 'OutputReservationStatus']),
        productionArmed: config.heatingProductionArmed === true,
        target_W: this.own('Control.Targets.MyPV_Heating_W'),
        actual_W: heatingMeasurements.outputs.every(m => m.valid && number(m.val) >= 0)
            ? heatingMeasurements.outputs.reduce((sum, m) => sum + number(m.val), 0) : null,
        measurements: heatingMeasurements};
        const heatPumpAgeMs = setting('HeatPumpTemperatureMaxAge_s', 'heatPumpTemperatureMaxAgeS', 3600) * 1000;
        const heatPump = {...fields('Devices.HeatPump', ['Present', 'ControlEnabled', 'RequestedMode',
            'RequestedModeValue', 'AdviceValid', 'AdviceEnabled', 'HeatRoomAvailable', 'HeatingRoomAvailable',
            'DHWRoomAvailable', 'CoolingActive', 'CoolingDataValid', 'PVSurplus_W', 'HoldRemaining_s',
            'LastModeChange', 'AdviceLastUpdate', 'AdviceReason', 'OutputOwned', 'OutputActive']),
        adviceOnly: config.heatPumpSetpointMode !== 'active' && !this.own('Devices.HeatPump.OutputOwned'),
        ...(['active', 'preview'].includes(config.heatPumpSetpointMode) || this.own('Devices.HeatPump.OutputOwned')
            ? {setpoints: fields('Devices.HeatPump.Setpoints', ['Status', 'ForecastSurplus_kWh', 'GridReserve_W',
                            ...heatPumpChannels.flatMap(key => ['Target_C', 'Readback_C', 'Status'].map(suffix => `${key}.${suffix}`))])} : {}),
        measurements: {
            bufferTemperature: this.measurement(config.heatPumpBufferTemperatureId || mapping.DP_HEAT_PUMP_BUFFER_TEMP
                || config.heatingTempId || mapping.DP_HEAT_TEMP, now, heatPumpAgeMs),
            dhwTemperature: this.measurement(config.heatPumpDhwTemperatureId || mapping.DP_HEAT_PUMP_DHW_TEMP, now, heatPumpAgeMs),
            power: this.measurement(config.heatPumpPowerId || mapping.DP_HEAT_PUMP_POWER, now),
            cooling, coolingHeartbeat
        }};
        const coordination = fields('Control', COORDINATION_FIELDS);
        if (coordination.ThermalPriceValid !== true) coordination.CurrentTotalPrice_ct_kWh = null;
        const grid_W = measurements.gridImport.valid && measurements.gridExport.valid
            ? number(measurements.gridImport.val) - number(measurements.gridExport.val) : null;
        return {schemaVersion: 2, ...stamp(now), session: this.session,
            note: 'Cache-Snapshot zum Aufnahmezeitpunkt; asynchrone Quellen koennen unterschiedliche Zeitstempel haben.',
            system: {...fields('System', ['Version', 'Mode', 'Status', 'NoActuation', 'RealOutputsEnabled', 'DataValid']), invalidInputs,
                versionSource: this.sourceState(`${this.adapter.namespace}.System.Version`),
                nativeGlobalWriteEnabled: config.globalWriteEnabled === true},
            control: {...fields('Control', ['Enabled', 'Mode', 'Valid', 'Status', 'SelectedWallbox',
                'ActualGridPower_W', 'PredictedGridPower_W', 'Error_W', 'RemainingError_W', 'PlanSlotTimestamp',
                'RestartHandoffActive', 'ParallelDistributionActive', 'ParallelDistributionReleased',
                'GridOperatorLimitActive', 'GridOperatorBudget_W', 'GridOperatorStatus', 'TargetGridPower_W']),
                gridOperatorCalculation: allocationDetails(this.state(
                    `${this.adapter.namespace}.Control.GridOperatorCalculation_JSON`)?.val),
                parallelWallboxes: parallelContext({enabled: this.own('Config.WallboxParallelChargingEnabled'),
                    status: this.own('Control.ParallelWallboxStatus'),
                    active: this.own('Control.ActiveWallboxes_JSON'),
                    allocation: this.state(`${this.adapter.namespace}.Control.ParallelWallboxAllocation_JSON`)?.val}),
                priorityRequest: {configuredValue: scalar(config.wallboxPriority ?? -2),
                    configuredSource: scalar(config.wallboxPrioritySource || 'auto'),
                    effectiveSource: this.own('Control.WallboxPrioritySource'),
                    external: this.sourceState(mapping.DP_WB_PRIORITY)}},
            plan: {...fields('Plan', ['Valid']), ...age('Plan.LastUpdate')},
            history: {...fields('History', ['Ready', 'Building', 'Status']), ...age('History.LastBuild')},
            freshness: {system: age('System.LastUpdate'), control: age('Control.LastUpdate')},
            power: {grid_W, pv_W: measurements.pv.valid ? number(measurements.pv.val) : null,
                observerGrid_W: this.own('Actual.GridPower_W'), observerEHZ_W: this.own('Actual.MyPV_DHW_W')},
            wallboxes, ehz, battery, heating, heatPump, coordination,
            measurements, houseConnection: houseConnectionSettings(config),
            safetyConfig: {...houseConnectionSettings(config),
                par14aLimitW: number(config.par14aLimitW ?? 4200),
                par14aActiveHigh: config.par14aActiveHigh !== false}};
    }

    context(snapshot) {
        return {selectedWallbox: selected(snapshot.control.SelectedWallbox),
            parallelWallboxes: parallelContext(snapshot.control.parallelWallboxes),
            realOutputsEnabled: snapshot.system.RealOutputsEnabled, dataValid: snapshot.system.DataValid,
            planValid: snapshot.plan.Valid, grid_W: snapshot.power.grid_W, pv_W: snapshot.power.pv_W,
            wallboxes: snapshot.wallboxes.map(w => ({wb: w.wb, actual_W: w.actual_W, target_W: w.target_W,
                command_A: w.OutputCommand_A, active: w.OutputActive, owned: w.OutputOwned,
                status: w.OutputStatus, fault: w.OutputFault, startDelay_s: w.StartDelayRemaining_s,
                minimumRun_s: w.MinimumRunTimeRemaining_s, stopDelay_s: w.StopDelayRemaining_s,
                soc_pct: w.SoCValid === true ? w.SoC_pct : null, minimumSoC_pct: w.MinimumSoC_pct,
                targetSoC_pct: w.TargetSoC_pct, belowMinimum: w.BelowMinimum,
                currentLimit_A: w.TaperCurrentLimit_A, maximumPower_W: w.MaximumPower_W,
                constraintStatus: w.CurrentConstraintStatus,
                ...(w.currentConflict ? {currentConflict: w.currentConflict} : {})})),
            ehz: {actual_W: snapshot.ehz.actual_W, target_W: snapshot.ehz.target_W,
                command_W: snapshot.ehz.OutputCommand_W, active: snapshot.ehz.OutputActive,
                owned: snapshot.ehz.OutputOwned, status: snapshot.ehz.OutputStatus,
                ...heaterReservationContext(snapshot.ehz)},
            battery: {actual_W: snapshot.battery.actual_W, target_W: snapshot.battery.target_W,
                commandInternal_W: snapshot.battery.OutputCommandInternal_W,
                commandGS_W: snapshot.battery.OutputCommand_W, soc_pct: snapshot.battery.soc_pct,
                active: snapshot.battery.OutputActive, owned: snapshot.battery.OutputOwned,
                status: snapshot.battery.OutputStatus, fault: snapshot.battery.Fault,
                reservedCharge_W: snapshot.battery.OutputReservedCharge_W,
                unobservedCommand_W: snapshot.battery.OutputUnobservedCommand_W},
            heating: {actual_W: snapshot.heating.actual_W, target_W: snapshot.heating.target_W,
                command_W: snapshot.heating.OutputCommand_W, active: snapshot.heating.OutputActive,
                owned: snapshot.heating.OutputOwned, status: snapshot.heating.OutputStatus,
                fault: snapshot.heating.OutputFault, coolingBlocked: snapshot.heating.CoolingBlocked,
                inhibited: snapshot.heating.Inhibited, ...heaterReservationContext(snapshot.heating)},
            heatPump: {mode: snapshot.heatPump.RequestedMode, valid: snapshot.heatPump.AdviceValid,
                reason: snapshot.heatPump.AdviceReason, holdRemaining_s: snapshot.heatPump.HoldRemaining_s,
                coolingActive: snapshot.heatPump.CoolingActive},
            coordination: copyFields(snapshot.coordination, COORDINATION_FIELDS)};
    }

    copyContext(value) {
        return {...copyFields(value, ['selectedWallbox', 'realOutputsEnabled', 'dataValid', 'planValid', 'grid_W', 'pv_W']),
            parallelWallboxes: parallelContext(value?.parallelWallboxes),
            wallboxes: Array.isArray(value?.wallboxes) ? value.wallboxes.slice(0, 3).map(w => copyFields(w,
                ['wb', 'actual_W', 'target_W', 'command_A', 'active', 'owned', 'status', 'fault', 'startDelay_s', 'minimumRun_s', 'stopDelay_s',
                    'soc_pct', 'minimumSoC_pct', 'targetSoC_pct', 'belowMinimum', 'currentLimit_A', 'maximumPower_W', 'constraintStatus'])) : [],
            ehz: copyFields(value?.ehz, ['actual_W', 'target_W', 'command_W', 'active', 'owned', 'status', ...HEATER_RESERVATION_FIELDS]),
            battery: copyFields(value?.battery, BATTERY_CONTEXT_FIELDS),
            heating: copyFields(value?.heating, HEATING_CONTEXT_FIELDS),
            heatPump: copyFields(value?.heatPump, HEAT_PUMP_CONTEXT_FIELDS),
            coordination: copyFields(value?.coordination, COORDINATION_FIELDS)};
    }

    seedObserved() {
        for (const id of DISCRETE) this.observed.set(id, this.own(id));
        for (const id of REASONS) this.observed.set(id, stableReason(this.own(id)));
    }

    record(type, source, from, to, snapshot) {
        this.eventsRevision++;
        this.events.push({...stamp(snapshot.ts), session: this.session, type,
            source: scalar(source), from: scalar(from), to: scalar(to), context: this.context(snapshot)});
        if (this.events.length > MAX_EVENTS) this.events.shift();
        this.eventCount = Math.min(Number.MAX_SAFE_INTEGER, this.eventCount + 1);
    }

    capture(id, state, previous) {
        if (!this.initialized || !this.enabled || this.stopped || typeof id !== 'string') return;
        const prefix = `${this.adapter.namespace}.`;
        if (!id.startsWith(prefix)) return;
        const relative = id.slice(prefix.length);
        // EHZ and battery publish Active before Status. Enrich that stop edge
        // from its following reason, even when a restart happens before sample.
        // Ordinary repeated output statuses still never create hook events.
        const statusDevice = relative === 'Devices.MyPV_DHW.OutputStatus' ? 'ehz'
            : relative === 'Devices.Battery.OutputStatus' ? 'battery' : null;
        if (statusDevice && this.pendingStops.has(statusDevice)) {
            this.guard(() => {
                const pending = this.pendingStops.get(statusDevice);
                this.pendingStops.delete(statusDevice);
                if (Date.now() - pending.at > 2000 || !this.events.includes(pending.event)) return;
                this.eventsRevision++;
                this.serializedRows.delete(pending.event);
                pending.event.type = 'output.stop';
                pending.event.to = scalar(state?.val);
                pending.event.context[statusDevice] = this.context(this.snapshot())[statusDevice];
            });
            return;
        }
        if (!DISCRETE_SET.has(relative)) return;
        this.guard(() => {
            const next = scalar(state?.val);
            const old = this.observed.has(relative) ? this.observed.get(relative) : scalar(previous?.val);
            if (old === next) return;
            this.observed.set(relative, next);
            const snapshot = this.snapshot();
            const stop = relative.endsWith('.LastStopAt') && number(next) > 0;
            const to = stop ? this.own(relative.replace(/LastStopAt$/, 'LastStopReason')) : next;
            this.record(stop ? 'output.stop' : 'state.change', relative, old, to, snapshot);
            const activeDevice = relative === 'Devices.MyPV_DHW.OutputActive' ? 'ehz'
                : relative === 'Devices.Battery.OutputActive' ? 'battery' : null;
            if (activeDevice && old === true && next === false)
                this.pendingStops.set(activeDevice, {event: this.events.at(-1), at: snapshot.ts});
            // Keep every short edge in memory; persist as a batch at sample().
        });
    }

    sample() {
        if (!this.initialized || !this.enabled || this.stopped || this.adapter.unloading) return;
        this.guard(() => this.takeSample());
    }

    takeSample(finalReason) {
        const snapshot = this.snapshot();
        for (const id of DISCRETE) this.capture(`${this.adapter.namespace}.${id}`,
            {val: this.own(id)}, {val: this.observed.get(id)});
        for (const id of REASONS) {
            const next = stableReason(this.own(id));
            const old = this.observed.get(id);
            if (old !== next) this.record('reason.change', id, old, this.own(id), snapshot);
            this.observed.set(id, next);
        }
        if (finalReason) this.record('session.stop', 'Debug', null, finalReason, snapshot);
        if (this.lastTraceAt === null || snapshot.ts - this.lastTraceAt >= TRACE_INTERVAL_MS
            || snapshot.ts < this.lastTraceAt) {
            this.trace.push({...stamp(snapshot.ts), session: this.session, ...this.context(snapshot)});
            this.trace = this.trace.filter(item => item.ts >= snapshot.ts - MAX_TRACE * TRACE_INTERVAL_MS
                && item.ts <= snapshot.ts + 1000).slice(-MAX_TRACE);
            this.lastTraceAt = snapshot.ts;
        }
        const watts = value => value === null ? '?' : `${Math.round(value)} W`;
        const mode = snapshot.system.RealOutputsEnabled === true ? 'Produktivfreigabe AN' : 'Produktivfreigabe AUS';
        const status = snapshot.control.Status || snapshot.control.Mode || 'Status unbekannt';
        this.publish('Summary', `${mode}; Auswahl ${[0, 1, 2].includes(snapshot.control.SelectedWallbox) ? `WB${snapshot.control.SelectedWallbox}` : 'keine'}; Netz ${watts(snapshot.power.grid_W)}; PV ${watts(snapshot.power.pv_W)}; ${status}`);
        for (const w of snapshot.wallboxes) this.publish(`Wallbox${w.wb}.Summary`,
            `WB${w.wb}${w.selected ? ' ausgewaehlt' : ''}: ${w.OutputStatus || 'Status unbekannt'}; Soll ${watts(number(w.target_W))}, Ist ${watts(w.actual_W)}; Start ${w.StartDelayRemaining_s ?? '?'} s; Mindestlauf ${w.MinimumRunTimeRemaining_s ?? '?'} s; Stopp ${w.StopDelayRemaining_s ?? '?'} s${w.OutputFault ? `; FEHLER: ${w.OutputFault}` : ''}`);
        this.publish('EHZ.Summary', `${snapshot.ehz.OutputStatus || 'Status unbekannt'}; Soll ${watts(number(snapshot.ehz.target_W))}, Befehl ${watts(number(snapshot.ehz.OutputCommand_W))}, Ist ${watts(snapshot.ehz.actual_W)}; reserviert ${watts(number(snapshot.ehz.OutputReservedPower_W))}; ${snapshot.ehz.ControlReason || ''}`);
        this.publish('Battery.Summary', `${snapshot.battery.OutputStatus || 'Status unbekannt'}; Soll intern ${watts(number(snapshot.battery.target_W))}, AC-Ist intern ${watts(snapshot.battery.actual_W)} (+ Laden); GS-Befehl ${watts(number(snapshot.battery.OutputCommand_W))} (+ Entladen); reservierte Ladung ${watts(number(snapshot.battery.OutputReservedCharge_W))}; unbeobachteter Befehl ${watts(number(snapshot.battery.OutputUnobservedCommand_W))}; SoC ${snapshot.battery.soc_pct ?? '?'} %${snapshot.battery.Fault ? `; FEHLER: ${snapshot.battery.Fault}` : ''}`);
        this.publish('Heating.Summary', `${snapshot.heating.OutputStatus || snapshot.heating.Status || 'Status unbekannt'}; Soll ${watts(number(snapshot.heating.target_W))}, Ist ${watts(snapshot.heating.actual_W)}; reserviert ${watts(number(snapshot.heating.OutputReservedPower_W))}; Kuehlsperre ${snapshot.heating.CoolingBlocked ?? '?'}; manuelle Sperre ${snapshot.heating.Inhibited ?? '?'}`);
        this.publish('HeatPump.Summary', `Nur Empfehlung: ${snapshot.heatPump.RequestedMode || '?'}; gueltig ${snapshot.heatPump.AdviceValid ?? '?'}; Haltezeit ${snapshot.heatPump.HoldRemaining_s ?? '?'} s; ${snapshot.heatPump.AdviceReason || 'Noch keine Empfehlung'}`);
        this.publish('Coordination.Summary', `Feinregler ${snapshot.coordination.FineRegulator || 'unbekannt'}; ${snapshot.coordination.CoordinationStatus || 'Noch keine Koordination'}; Batterie-PV ${watts(number(snapshot.coordination.BatteryPVReserve_W))}; EHZ-PV ${watts(number(snapshot.coordination.HeaterPVAllocation_W))}; EHZ-Netzbudget ${watts(number(snapshot.coordination.HeaterCheapGridAllocation_W))}`);
        this.publish('Snapshot_JSON', JSON.stringify(snapshot));
        this.publish('LastUpdate', snapshot.ts);
        this.publishHistory();
    }

    publishHistory() {
        const old = this.historyExport;
        const eventsJson = old && old.events === this.events && old.revision === this.eventsRevision
            ? old.eventsJson : this.serializeRing(this.events);
        const traceJson = old && old.trace === this.trace
            ? old.traceJson : this.serializeRing(this.trace);
        this.historyExport = {events: this.events, revision: this.eventsRevision,
            eventsJson, trace: this.trace, traceJson};
        this.publish('Events_JSON', eventsJson);
        this.publish('PowerTrace_JSON', traceJson);
        this.publish('EventCount', this.eventCount);
        const event = this.events.at(-1);
        this.publish('LastEvent', event ? `${event.timestamp} | ${event.source} | ${String(event.to)}` : '');
    }

    serializeRing(ring) {
        // A row changes only when we enrich a pending stop above. Cache its
        // standalone JSON and UTF-8 size, never a slice retaining an old export.
        const rows = ring.map(item => {
            let row = this.serializedRows.get(item);
            if (!row) {
                const text = JSON.stringify(item);
                row = {text, bytes: Buffer.byteLength(text)};
                this.serializedRows.set(item, row);
            }
            return row;
        });
        let bytes = 2 + Math.max(0, rows.length - 1);
        for (const row of rows) bytes += row.bytes;
        // Keep exports within the same byte budget accepted during restart.
        // Exceptionally long UTF-8 reasons may retain fewer than 100/120 rows.
        while (bytes > MAX_RESTORE_BYTES && ring.length) {
            const count = Math.max(1, Math.ceil(ring.length * (1 - MAX_RESTORE_BYTES / bytes)));
            ring.splice(0, count);
            for (const row of rows.splice(0, count)) bytes -= row.bytes + 1;
            if (!ring.length) bytes = 2;
        }
        return '[' + rows.map(row => row.text).join(',') + ']';
    }

    handleCommand(id, state) {
        const prefix = `${this.adapter.namespace}.Debug.`;
        if (typeof id !== 'string' || !id.startsWith(prefix)
            || !['Enabled', 'Clear'].includes(id.slice(prefix.length))) return false;
        if (!state || state.ack !== false || !this.initialized || this.stopped) return true;
        return this.guard(() => {
            const key = id.slice(prefix.length);
            // A button/switch command must be acknowledged even when its value
            // equals our last publication (e.g. Clear=false a second time).
            this.lastPublished.delete(key);
            if (key === 'Enabled') {
                const valid = typeof state.val === 'boolean';
                const changed = valid && this.enabled !== state.val;
                if (valid) this.enabled = state.val;
                this.publish('Enabled', this.enabled);
                if (!this.enabled) {
                    this.pendingStops.clear();
                    for (const pendingKey of this.latest.keys()) if (pendingKey !== 'Enabled') this.latest.delete(pendingKey);
                    this.publish('Summary', 'Debug-Aufzeichnung deaktiviert; vorhandene Daten bleiben erhalten.');
                } else if (changed) {
                    this.seedObserved();
                    this.lastTraceAt = null;
                    this.record('recording.enabled', 'Debug.Enabled', false, true, this.snapshot());
                    this.sample();
                }
            } else {
                if (state.val === true) {
                    this.events = [];
                    this.trace = [];
                    this.eventCount = 0;
                    this.pendingStops.clear();
                    this.lastTraceAt = null;
                    this.seedObserved();
                    this.publishHistory();
                }
                this.publish('Clear', false);
            }
            return true;
        }, true);
    }

    stop(reason = 'Adapter beendet') {
        if (this.stopped) return;
        if (this.initialized && this.enabled) this.guard(() => this.takeSample(scalar(reason)));
        this.stopped = true;
    }
}

DebugRecorder.stableReason = stableReason;
DebugRecorder.WALLBOX_STATE_EDGE = WALLBOX_STATE_EDGE;
DebugRecorder.WALLBOX_TIMER_EDGE = WALLBOX_TIMER_EDGE;
module.exports = DebugRecorder;

