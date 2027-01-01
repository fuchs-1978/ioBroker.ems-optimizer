'use strict';

const {adapterTimers} = require('./adapter-timers');
const {createHash} = require('node:crypto');
const {sources, roomSnapshot, fresh, isgProfile} = require('./heatpump-setpoints');
const {centralTopology, circuitMeterConfig} = require('./heatpump-room-topology');
const {CircuitRoomLearning, roomSignals} = require('./heatpump-room-learning');
const {evaluateHeatPumpPower} = require('./heatpump-telemetry');
const {withoutRegulatorParameters} = require('./heatpump-manual-parameters');

const QUARTER = 900000, MINUTE = 60000, MAX_SLOTS = 192;
const finite = (n, lo, hi) => Number.isFinite(n) && n >= lo && n <= hi;
const rounded = (n, digits = 3) => Number.isFinite(n) ? Number(n.toFixed(digits)) : null;
const validId = id => typeof id === 'string' && /^[\w-]+\.\d+\.[^*?\s]+$/.test(id) && id.length <= 512;
const fail = reason => ({valid: false, reason, slots: []});
const configDefault = {enabled: false, thermalPowerId: '', thermalPowerUnit: 'W', compressorId: '',
    spaceHeatingId: '', outsideId: '', flowId: '', planningElectricW: 0, flowSlope: 0.5,
    feedInCt: null, maxSiteImportW: 0, minRunMinutes: 45, minPauseMinutes: 30, peakPenaltyCtPerKW: 1,
    minimumModulation: 0.3, modulationPenaltyCt: 0.5, bufferVolumeL: 0, bufferUsableDeltaK: 0};

function settings(raw, namespace) {
    if (typeof raw !== 'string' || raw.length > 10000) return null;
    let input;
    try { input = JSON.parse(raw); } catch { return null; }
    if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
    const c = {...configDefault, ...input};
    if (c.enabled === false) return {enabled: false};
    if (c.enabled !== true) return null;
    const ids = ['thermalPowerId', 'compressorId', 'spaceHeatingId', 'outsideId', 'flowId'].map(key => c[key]);
    if (ids.some(id => !validId(id) || id.startsWith(namespace + '.')) || new Set(ids).size !== ids.length
        || !['W', 'kW'].includes(c.thermalPowerUnit) || !finite(c.planningElectricW, 200, 30000)
        || !finite(c.flowSlope, 0, 2) || !finite(c.feedInCt, 0, 100)
        || !finite(c.maxSiteImportW, 500, 100000) || !finite(c.peakPenaltyCtPerKW, 0, 100)
        || !finite(c.minimumModulation, 0.1, 1) || !finite(c.modulationPenaltyCt, 0, 100)
        || !finite(c.bufferVolumeL, 0, 10000) || !finite(c.bufferUsableDeltaK, 0, 20)
        || ![c.minRunMinutes, c.minPauseMinutes].every(n => Number.isInteger(n) && finite(n, 15, 180) && n % 15 === 0)) return null;
    return Object.fromEntries(Object.keys(configDefault).map(key => [key, c[key]]));
}

// Legacy installations keep their exact JSON configuration unless Admin is
// explicitly selected. A broken Admin configuration must not fall back to a
// previously enabled legacy configuration. Save/restart applies the choice.
function selectedSettings(native, legacy, namespace) {
    if (native.thermalShadowUseAdmin !== true) return settings(legacy, namespace);
    const values = Object.fromEntries(Object.keys(configDefault).map(key => {
        const field = 'thermalShadow' + key[0].toUpperCase() + key.slice(1);
        return [key, Object.hasOwn(native, field) ? native[field] : configDefault[key]];
    }));
    return settings(JSON.stringify(values), namespace);
}

function switchValue(s, now) {
    if (!s || s.ack !== true || (s.q !== undefined && s.q !== 0) || !finite(s.ts, now - 120000, now + 1000)) return null;
    return s.val === true || s.val === 1 ? true : s.val === false || s.val === 0 ? false : null;
}
function powerValue(s, now, scale) {
    const n = fresh(s, now, 120);
    return finite(n, 0, 100000 / scale) && !(scale === 1000 && n === 32768) ? n * scale : null;
}
function roomList(snapshot) {
    const rooms = new Map();
    for (const [key, group] of Object.entries(snapshot)) {
        if (!/^HK[1-5]$/.test(key)) continue;
        if (!group.valid || !Array.isArray(group.values)) return null;
        for (const [i, value] of group.values.entries()) {
            const id = value.physicalRoomKey || key + '.' + i, existing = rooms.get(id);
            if (existing) {
                if (existing.temp !== value.temp || existing.goal !== value.goal) return null;
                existing.floor = Math.max(existing.floor, value.floor);
                existing.ceiling = Math.min(existing.ceiling, value.ceiling);
                if (existing.floor > existing.ceiling) return null;
                existing.circuits.push(key);
            } else {
                rooms.set(id, {key: id, circuit: key, ...value, ...(value.physicalRoomKey ? {circuits: [key]} : {})});
            }
        }
    }
    return rooms.size && rooms.size <= 20 ? [...rooms.values()] : null;
}
const bin = n => Math.floor(n / 5) * 5;
function addMean(previous, value) {
    const count = Math.min(120, (previous?.count || 0) + 1);
    return {count, value: (previous?.value || 0) + (value - (previous?.value || 0)) / count};
}

// Process-local observation; persist neither raw samples nor speculative plans
// as history. Only bounded aggregates are produced. No samples across gaps,
// restarts, invalid inputs or changed source assignments.
class ThermalLearning {
    constructor() {
        this.rooms = {};
        this.cop = {};
        this.previous = null;
        this.window = null;
        this.starts = 0;
        this.onMinutes = 0;
        this.offMinutes = 0;
        this.electricKWh = 0;
        this.thermalKWh = 0;
        this.currentMinutes = 0;
        this.rejectedPowerIntervals = 0;
    }
    gap() {
        this.previous = null;
        this.window = null;
        this.currentMinutes = 0;
    }
    observe(sample) {
        const p = this.previous;
        this.previous = sample;
        if (!p || sample.now - p.now < 30000 || sample.now - p.now > 120000) {
            this.window = null;
            this.currentMinutes = 0;
            return;
        }
        const minutes = (sample.now - p.now) / MINUTE;
        if (p.compressor !== sample.compressor) {
            if (sample.compressor) this.starts++;
            this.currentMinutes = 0;
        } else {
            this.currentMinutes += minutes;
            if (sample.compressor) this.onMinutes += minutes;
            else this.offMinutes += minutes;
        }
        const heating = sample.compressor && sample.spaceHeating && p.compressor && p.spaceHeating;
        const idle = !sample.compressor && !p.compressor && !sample.spaceHeating && !p.spaceHeating;
        // Count only consecutive heating samples with plausible paired power;
        // no energy is imputed to missing intervals or DHW.
        if (heating && sample.electricW >= 200 && p.electricW >= 200 && sample.thermalW >= 0 && p.thermalW >= 0) {
            const e = (sample.electricW + p.electricW) / 2 * minutes / 60000;
            const q = (sample.thermalW + p.thermalW) / 2 * minutes / 60000;
            const cop = q / e, key = bin(sample.outside) + ':' + bin(sample.flow);
            // Reject implausible mismatched meter readings even in the session
            // aggregate. A low COP can legitimately occur during transients;
            // it is measured but not used to fit a dispatch COP bin.
            if (finite(cop, 0, 8)) {
                this.electricKWh += e;
                this.thermalKWh += q;
                if (finite(cop, 1, 8) && Math.abs(sample.outside - p.outside) <= 2
                    && Math.abs(sample.flow - p.flow) <= 3 && (Object.keys(this.cop).length < 250 || this.cop[key]))
                    this.cop[key] = addMean(this.cop[key], cop);
            } else {
                this.rejectedPowerIntervals++;
                this.window = null;
                return;
            }
        }
        const kind = heating ? 'heat' : idle ? 'idle' : null;
        if (!kind || this.window?.kind !== kind || !this.window) {
            this.window = kind ? {kind, first: p, thermalWh: 0, hours: 0} : null;
        }
        if (!this.window) return;
        const w = this.window;
        w.thermalWh += (sample.thermalW + p.thermalW) / 2 * minutes / 60;
        w.hours += minutes / 60;
        if (w.hours < 0.25) return;
        if (w.hours <= 0.5) {
            const first = new Map(w.first.rooms.map(r => [r.key, r]));
            for (const r of sample.rooms) {
                const prior = first.get(r.key);
                if (!prior || Math.abs(sample.outside - w.first.outside) > 3) continue;
                const delta = (r.temp - prior.temp) / w.hours;
                const difference = (r.temp + prior.temp) / 2 - (sample.outside + w.first.outside) / 2;
                if (difference < 3) continue;
                const model = this.rooms[r.key] || (this.rooms[r.key] = {});
                if (kind === 'idle' && w.thermalWh / w.hours < 100 && finite(-delta / difference, 0, 0.2))
                    model.loss = addMean(model.loss, -delta / difference);
                if (kind === 'heat' && model.loss?.count >= 3 && w.thermalWh / w.hours >= 500) {
                    const gain = (delta + model.loss.value * difference) / (w.thermalWh / w.hours / 1000);
                    if (finite(gain, 0.001, 2)) model.gain = addMean(model.gain, gain);
                }
            }
        }
        this.window = null;
    }
    estimateCop(outside, flow) {
        const outsideBin = bin(outside), flowBin = bin(flow);
        let best = null, bestDistance = 6;
        // Preserve insertion-order ties without allocating/sorting candidates.
        for (const [key, stats] of Object.entries(this.cop)) {
            if (stats.count < 5) continue;
            const [a, b] = key.split(':').map(Number);
            const distance = Math.abs(a - outsideBin) + Math.abs(b - flowBin);
            if (distance < bestDistance) { best = stats.value; bestDistance = distance; }
        }
        return best;
    }
    restore(saved, key, now) {
        if (!saved || saved.configurationKey !== key || !finite(saved.calibrationAt, now - 30 * 86400000, now + 1000)) return false;
        const rooms = saved.rooms, cop = saved.copBins;
        if (!rooms || !cop || Object.keys(rooms).length > 20 || Object.keys(cop).length > 250) return false;
        const stat = (s, min, max) => s && Number.isInteger(s.count) && finite(s.count, 1, 120) && finite(s.value, min, max);
        const nextRooms = {}, nextCop = {};
        for (const [k, r] of Object.entries(rooms)) {
            if (!/^(?:HK[1-5]\.\d{1,2}|room-[a-f0-9]{24})$/.test(k) || !r || typeof r !== 'object' || (r.loss && !stat(r.loss, 0, 0.2))
                || (r.gain && !stat(r.gain, 0.001, 2))) return false;
            nextRooms[k] = {...(r.loss ? {loss: {count: r.loss.count, value: r.loss.value}} : {}),
                ...(r.gain ? {gain: {count: r.gain.count, value: r.gain.value}} : {})};
        }
        for (const [k, v] of Object.entries(cop)) {
            if (!/^-?\d{1,2}:\d{1,2}$/.test(k) || !stat(v, 1, 8)) return false;
            nextCop[k] = {count: v.count, value: v.value};
        }
        this.rooms = nextRooms; this.cop = nextCop;
        return true;
    }
    summary() {
        return {observedStarts: this.starts, observedOnMinutes: rounded(this.onMinutes, 1),
            observedOffMinutes: rounded(this.offMinutes, 1), rejectedPowerIntervals: this.rejectedPowerIntervals, pairedElectrical_kWh: rounded(this.electricKWh),
            pairedThermal_kWh: rounded(this.thermalKWh), measuredIntervalCOP: rounded(this.electricKWh > 0
                ? this.thermalKWh / this.electricKWh : null), rooms: this.rooms, copBins: this.cop};
    }
}

function series(raw, now) {
    if (typeof raw !== 'string' || raw.length > 500000) return null;
    try {
        const rows = JSON.parse(raw);
        if (!Array.isArray(rows) || rows.length > MAX_SLOTS + 4) return null;
        const map = new Map();
        for (const row of rows) {
            if (!Number.isSafeInteger(row?.timestamp) || row.timestamp % QUARTER !== 0 || map.has(row.timestamp)) return null;
            if (row.timestamp >= Math.ceil(now / QUARTER) * QUARTER) map.set(row.timestamp, row);
        }
        return map;
    } catch { return null; }
}

function forecast(read, now, c, sample, model) {
    const stamp = read('Plan.LastUpdate'), weatherStamp = read('Forecast.LastUpdate');
    if (read('Plan.Valid') !== true || !finite(stamp, now - 20 * MINUTE, now + 1000)
        || !finite(weatherStamp, now - 20 * MINUTE, stamp + 1000)) return fail('Produktiver Plan/Prognose fehlt oder ist veraltet');
    const grid = series(read('Plan.GridPower_48h_JSON'), now), weather = series(read('Forecast.Weather_48h_JSON'), now);
    const price = series(read('Forecast.TotalPrice_48h_JSON'), now);
    const tariff = series(read('Forecast.GridFee_48h_JSON'), now);
    const battery = read('Plan.BatteryForecastValid') === true ? series(read('Plan.BatteryPower_48h_JSON'), now) : null;
    const batterySoc = battery ? series(read('Plan.BatterySoC_48h_JSON'), now) : null;
    if (!grid || !weather || !price) return fail('Prognosereihen ungültig');
    const slots = [];
    const first = Math.ceil(now / QUARTER) * QUARTER;
    for (let ts = first; ts < first + MAX_SLOTS * QUARTER; ts += QUARTER) {
        const g = grid.get(ts), w = weather.get(ts), p = price.get(ts);
        // Missing final intervals reduce the horizon, never fill with fake prices.
        if (!g || !w || !p || p.valid !== true || !finite(g.valueW, -100000, 100000)
            || !finite(w.temperatureC, -35, 40) || !finite(p.value_ct_kWh, -100, 300)) break;
        const flow = Math.max(20, Math.min(55, sample.flow + (sample.outside - w.temperatureC) * c.flowSlope));
        const cop = model.estimateCop(w.temperatureC, flow);
        if (!finite(cop, 1, 8)) break;
        const b = battery?.get(ts), soc = batterySoc?.get(ts), level = tariff?.get(ts)?.level;
        slots.push({ts, gridW: g.valueW, outside: w.temperatureC, flow, cop, priceCt: p.value_ct_kWh,
            tariff: ['low', 'standard', 'high'].includes(level) ? level : null,
            existingBatteryDischargeW: finite(b?.valueW, -100000, 100000) ? Math.max(0, -b.valueW) : null,
            existingBatterySocPct: finite(soc?.value_pct, 0, 100) ? soc.value_pct : null});
    }
    return slots.length >= 4 ? {valid: true, slots} : fail('Keine ausreichend lange Preis-/Wetter-/COP-Prognose');
}

// Bounded beam search; preserve the complete existing EV/storage/household plan.
// The delta is ADDITIONAL power, not a subtraction of an assumed WP baseload.
// Only full slots and complete runs; no command or claim of feasibility on phases.
function optimize(slots, rooms, c, model, initial, mode = 'price') {
    if (rooms.some(r => !model.rooms[r.key]?.loss || model.rooms[r.key].loss.count < 3
        || !model.rooms[r.key]?.gain || model.rooms[r.key].gain.count < 3)) return fail('Raummodell noch nicht kalibriert');
    const run = c.minRunMinutes / 15, pause = c.minPauseMinutes / 15;
    const models = rooms.map(r => model.rooms[r.key]);
    // The first complete quarter may be in the future. Do not invent a
    // compressor transition or remaining lock: conservatively lock its state.
    const gapHours = Math.max(0, Math.min(0.25, (slots[0].ts - initial.now) / 3600000));
    const initialTemps = rooms.map(r => {
        const m = model.rooms[r.key];
        return r.temp + (m.gain.value * initial.thermalW / 1000 - m.loss.value * Math.max(0, r.temp - initial.outside)) * gapHours;
    });
    if (initialTemps.some((t, i) => t < rooms[i].floor || t > rooms[i].ceiling)) return fail('Komfortgrenze vor dem ersten vollen Intervall');
    let beam = [{temps: initialTemps, on: initial.compressor,
        duration: Math.min(initial.compressor ? run : pause, Math.floor(model.currentMinutes / 15)),
        score: 0, cost: 0, peak: 0, starts: 0, electric: 0, heat: 0,
        power: initial.compressor ? Math.max(c.planningElectricW * c.minimumModulation,
            Math.min(c.planningElectricW, initial.electricW)) : 0, prev: null, slot: null}];
    const levels = [...new Set([0, c.minimumModulation, 0.5, 0.75, 1].filter(n => n === 0 || n >= c.minimumModulation))];
    for (const [i, s] of slots.entries()) {
        const next = new Map();
        for (const previous of beam) for (const level of levels) {
            const on = level > 0;
            const change = on !== previous.on;
            const limit = previous.on ? run : pause;
            if (change && previous.duration < limit || on && change && slots.length - i < run) continue;
            const power = level * c.planningElectricW;
            if (power && s.gridW + power > c.maxSiteImportW) continue;
            const thermal = power / 1000 * s.cop;
            const temps = [];
            let comfort = 0;
            for (let j = 0; j < rooms.length; j++) {
                const m = models[j], r = rooms[j], t = previous.temps[j];
                const nextTemp = t + (m.gain.value * thermal - m.loss.value * Math.max(0, t - s.outside)) / 4;
                if (nextTemp < r.floor - 1e-8 || nextTemp > r.ceiling + 1e-8) break;
                temps.push(nextTemp);
                comfort += Math.abs(nextTemp - r.goal);
            }
            if (temps.length !== rooms.length) continue;
            const siteW = s.gridW + power;
            const cost = (Math.max(0, siteW) - Math.max(0, s.gridW)) / 4000 * s.priceCt
                + (Math.max(0, -s.gridW) - Math.max(0, -siteW)) / 4000 * c.feedInCt;
            const starts = previous.starts + Number(on && change);
            const peak = Math.max(previous.peak, siteW, 0);
            const score = previous.score + (mode === 'price' ? cost + (peak - previous.peak) / 1000 * c.peakPenaltyCtPerKW + 0.05 * comfort
                : comfort + power / 400000) + Number(on && change) * 0.25
                + Math.abs(power - previous.power) / c.planningElectricW * c.modulationPenaltyCt;
            const duration = Math.min(on ? run : pause, change ? 1 : previous.duration + 1);
            const key = [level, duration, ...temps.map(t => Math.round(t * 10))].join(':');
            if (!next.has(key) || next.get(key).score > score) next.set(key,
                {temps, on, duration, power, score, cost: previous.cost + cost, peak, starts,
                    electric: previous.electric + power / 4000, heat: previous.heat + thermal / 4,
                    prev: previous, slot: s, level});
        }
        beam = [...next.values()].sort((a, b) => a.score - b.score).slice(0, 48);
        if (!beam.length) return fail('Keine modellierte Komfort-/Lastlösung im Intervall ' + new Date(s.ts).toISOString());
    }
    const best = beam.find(s => !s.on || s.duration >= run);
    if (!best) return fail('Kein vollständiger Verdichterblock');
    const trajectory = [];
    // Format only the selected trajectory; discarded search candidates never
    // allocate a display row or perform decimal formatting.
    for (let point = best; point.slot; point = point.prev) {
        const s = point.slot;
        trajectory.push({timestamp: s.ts, additionalWp_W: rounded(point.power, 0),
            modeledModulation_pct: rounded(point.level * 100, 0), site_W: rounded(s.gridW + point.power, 0),
            outside_C: s.outside, estimatedFlow_C: rounded(s.flow, 1), estimatedCOP: rounded(s.cop, 2),
            gridPrice_ct_kWh: s.priceCt, gridHeatPrice_ct_kWh: rounded(s.priceCt / s.cop, 2),
            tariff: s.tariff ?? null, existingBatteryDischarge_W: s.existingBatteryDischargeW ?? null,
            existingBatterySoC_pct: s.existingBatterySocPct ?? null, originalSite_W: s.gridW,
            room_C: point.temps.map(t => rounded(t, 2))});
    }
    trajectory.reverse();
    const high = trajectory.filter(s => s.tariff === 'high');
    return {valid: true, slots: trajectory, highTariff: {
        scenarioWp_kWh: rounded(high.reduce((sum, s) => sum + s.additionalWp_W / 4000, 0)),
        existingBatteryDischarge_kWh: high.length && high.every(s => s.existingBatteryDischarge_W !== null)
            ? rounded(high.reduce((sum, s) => sum + s.existingBatteryDischarge_W / 4000, 0)) : null,
        addedGridImport_kWh: rounded(high.reduce((sum, s) => sum
            + (Math.max(0, s.site_W) - Math.max(0, s.originalSite_W)) / 4000, 0)),
        note: 'Batterieentladung ist bereits im Originalnetzplan und wird NICHT erneut als WP-Reserve gutgeschrieben'
    }, estimatedIncrementalCostCt: rounded(best.cost),
        estimatedElectrical_kWh: rounded(best.electric), estimatedHeat_kWh: rounded(best.heat),
        modeledSitePeak_W: rounded(best.peak, 0), modeledStarts: best.starts,
        terminalRoom_C: best.temps.map(t => rounded(t, 2))};
}

class ThermalShadow {
    constructor(adapter, {now = Date.now} = {}) {
        this.adapter = adapter;
        this.now = now;
        this.timers = adapterTimers(adapter);
        this.active = true;
        this.model = new ThermalLearning();
        this.roomModel = new CircuitRoomLearning();
        this.lastRoomPublish = null;
        this.signature = null;
        this.lastPlan = null;
        this.restored = false;
    }
    id(key) { return this.adapter.namespace + '.Debug.ThermalShadow.' + key; }
    async initialize() {
        for (const [key, value, writable] of [
            ['Config_JSON', JSON.stringify(configDefault, null, 2), true],
            ['Status', 'Noch nicht kalibriert', false], ['LearningProgress', '–', false], ['Learning_JSON', '{}', false], ['RoomCircuitStatus', 'Aus', false], ['RoomCircuitLearning_JSON', '{}', false], ['Plan_48h_JSON', '{}', false]
        ]) {
            if (!this.active) return;
            await this.adapter.queueCompatState(this.id(key), value, {type: 'string', role: key.endsWith('_JSON') ? 'json' : 'text',
                read: true, write: writable, name: 'Thermischer Shadow · ' + key});
        }
        // Never keep a prior session's forecast valid after restart.
        await this.publish('Plan_48h_JSON', JSON.stringify(fail('Neustart; neue Messung erforderlich')));
        await this.tick();
    }
    async publish(key, value) {
        if (this.active && this.adapter.getCachedState(this.id(key))?.val !== value)
            await this.adapter.setCompatState(this.id(key), value, true);
    }
    async sample(c, now, topology = null) {
        const config = this.adapter.config;
        if (!config.heatPumpPresent || config.heatPumpPowerScope !== 'total' || !validId(config.heatPumpPowerId)) return null;
        const profile = isgProfile(config.heatPumpIsgInstance);
        if (profile && Object.values(profile.locks).some(id => fresh(this.adapter.getCachedState(id), now, 120, profile.instance) !== 0)) return null;
        const ids = [c.thermalPowerId, c.compressorId, c.spaceHeatingId, c.outsideId, c.flowId, config.heatPumpPowerId];
        if (new Set(ids).size !== ids.length || ids.some(id => id.startsWith(this.adapter.namespace + '.'))) return null;
        // Existing room inputs are subscribed by the WPM driver. Explicit new
        // measuring sources are read, never subscribed/written/configured.
        if (this.reading) return null;
        let timeout;
        const reads = Promise.all(ids.map(id => Promise.resolve().then(() => this.adapter.getForeignStateAsync(id)).catch(() => null)));
        this.reading = reads;
        void reads.finally(() => { if (this.reading === reads) this.reading = null; });
        const responses = await Promise.race([reads, new Promise(resolve => {timeout = this.timers.setTimeout(() => resolve(null), 5000);})]);
        this.timers.clearTimeout(timeout);
        if (!responses) return null;
        if (!this.active) return null;
        now = this.now();
        if (profile && Object.values(profile.locks).some(id => fresh(this.adapter.getCachedState(id), now, 120, profile.instance) !== 0)) return null;
        const [thermal, compressor, heating, outside, flow, electric] = responses;
        const power = evaluateHeatPumpPower({state: electric, id: config.heatPumpPowerId,
            unit: config.heatPumpPowerUnit, scope: config.heatPumpPowerScope, now});
        const thermalW = powerValue(thermal, now, c.thermalPowerUnit === 'kW' ? 1000 : 1);
        const running = switchValue(compressor, now), spaceHeating = switchValue(heating, now);
        const outsideC = fresh(outside, now, 120), flowC = fresh(flow, now, 120);
        if (topology && (!topology.valid || topology.rooms.some(r => ids.includes(r.temperatureId) || ids.includes(r.humidityId)))) return null;
        const rooms = roomList(roomSnapshot(config, id => this.adapter.getCachedState(id), now,
            Math.min(120, config.heatPumpTemperatureMaxAgeS), topology));
        if (!power.valid || thermalW === null || running === null || spaceHeating === null || !finite(outsideC, -35, 40)
            || !finite(flowC, 10, 70) || !rooms || spaceHeating && !running) return null;
        return {now, rooms, electricW: power.watts, thermalW, compressor: running, spaceHeating, outside: outsideC, flow: flowC};
    }
    async roomObservation(c, topology, sample) {
        const config = this.adapter.config;
        if (!topology) return 'Aus · bisherige Raumtabellen';
        if (!topology.valid) return topology.reason;
        if (!sample) return 'Raum-/WP-Messwerte fehlen';
        const p = isgProfile(config.heatPumpIsgInstance);
        const reserved = [c.thermalPowerId, c.compressorId, c.spaceHeatingId, c.outsideId, c.flowId, config.heatPumpPowerId,
            ...(p ? [p.mode, ...Object.values(p.targets), ...Object.values(p.locks), p.outside, p.flow, p.buffer, p.water] : [])];
        const meter = circuitMeterConfig(config, topology, reserved, this.adapter.namespace);
        if (!meter.valid) return meter.reason;
        if (this.circuitReading) return 'Heizkreis-Messung wartet';
        let timeout, expired = false, index = 0;
        const responsesByIndex = new Array(meter.ids.length);
        const worker = async () => {
            while (this.active && !expired && index < meter.ids.length) {
                const i = index++;
                try { responsesByIndex[i] = await this.adapter.getForeignStateAsync(meter.ids[i]); }
                catch { responsesByIndex[i] = null; }
            }
        };
        const reads = Promise.all(Array.from({length: Math.min(8, meter.ids.length)}, worker)).then(() => responsesByIndex);
        this.circuitReading = reads;
        void reads.finally(() => { if (this.circuitReading === reads) this.circuitReading = null; });
        const responses = await Promise.race([reads, new Promise(resolve => {timeout = this.timers.setTimeout(() => {expired = true; resolve(null);}, 3000);})]);
        this.timers.clearTimeout(timeout);
        if (!this.active || !responses) return 'Heizkreis-Messung fehlt';
        const values = new Map(meter.ids.map((id, i) => [id, responses[i]]));
        const signals = roomSignals(topology, meter, id => values.get(id), this.now());
        this.roomModel.observe(sample, signals, this.model.rooms);
        const measured = signals.filter(row => row.source === 'measured').length;
        const nominal = signals.filter(row => row.source === 'nominal').length;
        return `Raumzuordnung: ${sample.rooms.length} · gemessen: ${measured}/${signals.length} · nominal: ${nominal}`;
    }
    async publishRooms(topology, status, now, observed) {
        if (!observed) this.roomModel.gap();
        const changed = this.lastRoomStatus !== status;
        this.lastRoomStatus = status;
        await this.publish('RoomCircuitStatus', status);
        if (!topology) {
            await this.publish('RoomCircuitLearning_JSON', '{}'); return;
        }
        if (!changed && this.lastRoomPublish !== null && now - this.lastRoomPublish < 5 * MINUTE) return;
        this.lastRoomPublish = now;
        await this.publish('RoomCircuitLearning_JSON', JSON.stringify({...this.roomModel.summary(),
            configurationKey: this.signature, calibrationAt: now, status, observed}));
    }
    async tick() {
        if (!this.active) return;
        let repeat = false;
        try {
            const c = selectedSettings(this.adapter.config, this.adapter.getCachedState(this.id('Config_JSON'))?.val, this.adapter.namespace);
            repeat = c?.enabled === true;
            const config = this.adapter.config;
            const topology = config.heatPumpCentralRoomsEnabled === true ? centralTopology(config, this.adapter.namespace) : null;
            const signature = createHash('sha256').update(JSON.stringify([c, this.adapter.config.heatPumpPowerId, this.adapter.config.heatPumpPowerUnit,
                ...sources(this.adapter.config), ...Object.entries(config).filter(([key]) => /^heatPumpHk[1-5]/.test(key)),
                ...(topology ? [config.heatPumpCentralRooms, config.heatPumpRoomAssignments, config.thermalShadowCircuitMeters,
                    config.heatPumpCentralRoomsUseForWpm, config.heatPumpRoomEntryMode, withoutRegulatorParameters(config.heatPumpSimpleRooms)] : [])])).digest('hex');
            if (signature !== this.signature) {
                this.signature = signature;
                this.model = new ThermalLearning();
                this.roomModel = new CircuitRoomLearning();
                this.lastRoomPublish = null;
                this.lastPlan = null;
                if (!this.restored && c?.enabled) {
                    this.restored = true;
                    try {
                        const raw = this.adapter.getCachedState(this.id('Learning_JSON'))?.val;
                        if (typeof raw === 'string' && raw.length < 50000) this.model.restore(JSON.parse(raw), signature, this.now());
                        const roomRaw = this.adapter.getCachedState(this.id('RoomCircuitLearning_JSON'))?.val;
                        if (topology?.valid && typeof roomRaw === 'string' && roomRaw.length < 150000)
                            this.roomModel.restore(JSON.parse(roomRaw), signature, this.now(), topology);
                    } catch { /* malformed or incompatible calibration: relearn */ }
                } else {
                    this.restored = true;
                    await this.publish('Learning_JSON', '{}');
                }
            }
            let now = this.now();
            const sample = c?.enabled ? await this.sample(c, now, topology) : null;
            if (!this.active) return;
            if (!sample) {
                this.model.gap();
                await this.publishRooms(topology, topology && c?.enabled ? (topology.valid ? 'Raum-/WP-Messwerte fehlen' : topology.reason) : 'Aus', now, false);
                const reason = !c ? 'Konfiguration ungültig' : !c.enabled ? 'Aus · rein passive Vorschau' : 'Messwerte fehlen oder sind ungültig';
                await this.publish('Plan_48h_JSON', JSON.stringify(fail(reason)));
                await this.publish('Status', reason);
                await this.publish('LearningProgress', '–');
                this.lastPlan = null;
                return;
            }
            now = sample.now;
            this.model.observe(sample);
            const roomStatus = await this.roomObservation(c, topology, sample);
            if (!this.active) return;
            await this.publishRooms(topology, roomStatus, now, roomStatus.startsWith('Raumzuordnung:'));
            const calibrated = sample.rooms.filter(r => this.model.rooms[r.key]?.loss?.count >= 3
                && this.model.rooms[r.key]?.gain?.count >= 3).length;
            const copBins = Object.values(this.model.cop).filter(stat => stat.count >= 5).length;
            await this.publish('LearningProgress', `HK rooms: ${calibrated}/${sample.rooms.length} · COP bins: ${copBins}`);
            const read = key => {
                const state = this.adapter.getCachedState(this.adapter.namespace + '.' + key);
                return state?.ack === true && !state.q ? state.val : null;
            };
            if (read('Plan.Valid') !== true || !finite(read('Plan.LastUpdate'), now - 20 * MINUTE, now + 1000)) {
                await this.publish('Plan_48h_JSON', JSON.stringify(fail('Produktiver Plan fehlt oder ist veraltet')));
                await this.publish('Status', 'Produktiver Plan fehlt oder ist veraltet');
                this.lastPlan = null;
                // Learning continues without an available forecast.
            }
            if (this.lastPlan !== null && now - this.lastPlan < 5 * MINUTE) return;
            this.lastPlan = now;
            const input = forecast(read, now, c, sample, this.model);
            let plan = input.valid ? optimize(input.slots, sample.rooms, c, this.model, sample) : input;
            if (plan.valid) {
                const reference = optimize(input.slots, sample.rooms, c, this.model, sample, 'comfort');
                plan = {...plan, modeledAt: now, horizonHours: input.slots.length / 4,
                    roomKeys: sample.rooms.map(r => r.key), reference: reference.valid ? {
                        estimatedIncrementalCostCt: reference.estimatedIncrementalCostCt,
                        modeledSitePeak_W: reference.modeledSitePeak_W, modeledStarts: reference.modeledStarts,
                        terminalRoom_C: reference.terminalRoom_C} : null,
                    // Comparison is not an achieved or causally proven saving.
                    scope: 'Zusatzlast-Szenario auf unverändertem EMS-Plan; WP-Anteil der Grundlast nicht abgezogen; keine Phasen-/Komfortgarantie, keine Steuerung'};
            }
            await this.publish('Learning_JSON', JSON.stringify({...this.model.summary(), configurationKey: signature, calibrationAt: now,
                bufferConfiguredCapacity_kWh: rounded(c.bufferVolumeL * c.bufferUsableDeltaK * 1.163 / 1000),
                scope: 'Nur zusammenhängende, beobachtete Raumheizintervalle; Puffervolumen nur rechnerisch, kein aktueller Ladezustand'}));
            await this.publish('Plan_48h_JSON', JSON.stringify(plan));
            await this.publish('Status', plan.valid ? 'Shadow · modellierte Zusatzlast, keine Schreibfreigabe' : plan.reason);
        } catch (error) {
            this.model.gap();
            this.roomModel.gap();
            await this.publish('RoomCircuitStatus', 'Diagnose fehlgeschlagen');
            await this.publish('RoomCircuitLearning_JSON', '{}');
            this.lastPlan = null;
            await this.publish('Plan_48h_JSON', JSON.stringify(fail('Shadow-Diagnose fehlgeschlagen')));
            await this.publish('Status', 'Shadow-Diagnose fehlgeschlagen');
            await this.publish('LearningProgress', '–');
            this.adapter.warnDebug?.(error);
        } finally {
            if (this.active && repeat) this.timer = this.timers.setTimeout(() => {
                void this.tick().catch(error => this.adapter.warnDebug?.(error));
            }, MINUTE);
        }
    }
    stop() {
        this.active = false;
        this.timers.clearTimeout(this.timer);
    }
}

module.exports = {ThermalShadow, ThermalLearning, settings, selectedSettings, forecast, optimize, configDefault, roomList};
