'use strict';

const {HEATING} = require('./heatpump-room-topology');
const {fresh} = require('./heatpump-setpoints');
const range = (n, lo, hi) => Number.isFinite(n) && n >= lo && n <= hi;
const rounded = n => Number.isFinite(n) ? Math.round(n * 1000) / 1000 : null;
const add = (previous, value) => {
    const count = Math.min(120, (previous?.count || 0) + 1);
    return {count, value: (previous?.value || 0) + (value - (previous?.value || 0)) / count};
};
function watts(read, id, unit, now) {
    if (!id) return null;
    const value = fresh(read(id), now, 120), scale = unit === 'kW' ? 1000 : 1;
    return range(value, 0, 100000 / scale) && !(scale === 1000 && value === 32768) ? value * scale : null;
}

// No inferred allocation from a partially open valve. The configured share
// is a nominal design share, not an observed fraction of instantaneous flow.
function roomSignals(topology, config, read, now) {
    if (!config.valid) return [];
    const meters = new Map(config.meters.map(m => [m.circuit, {...m, watts: watts(read, m.id, m.unit, now)}]));
    const signals = topology.links.filter(l => HEATING.has(l.role)).map(link => {
        const meter = meters.get(link.circuit);
        const valve = link.valveId ? fresh(read(link.valveId), now, 120) : null;
        const valvePct = range(valve, 0, 100) ? valve : null;
        const actual = watts(read, link.roomHeatId, link.roomHeatUnit, now);
        let heatW = actual, source = actual !== null ? 'measured' : 'unknown';
        if (!link.roomHeatId && meter.watts !== null && link.sharePct > 0) {
            if (link.valveId && valvePct !== null && valvePct <= 5) {heatW = 0; source = 'nominal';}
            else if (!link.valveId || valvePct !== null && valvePct >= 95) {
                heatW = meter.watts * link.sharePct / 100; source = 'nominal';
            }
        }
        return {key: link.physicalRoomKey + '/' + link.circuit, roomKey: link.physicalRoomKey,
            name: link.name, circuit: link.circuit, type: link.type, nominalSharePct: link.sharePct || null,
            valvePct, circuitW: meter.watts, heatW, source, responseMinutes: meter.responseMinutes};
    });
    for (const meter of meters.values()) {
        const rows = signals.filter(s => s.circuit === meter.circuit);
        const total = rows.reduce((sum, s) => sum + (s.heatW ?? 0), 0);
        const measured = rows.reduce((sum, s) => sum + (s.source === 'measured' ? s.heatW : 0), 0);
        if (meter.watts !== null && total > meter.watts + Math.max(10, meter.watts * 0.02)) {
            for (const row of rows) if (row.source === 'nominal' || measured > meter.watts + Math.max(10, meter.watts * 0.02)) {
                row.heatW = null; row.source = 'inconsistent';
            }
        }
    }
    return signals;
}

class CircuitRoomLearning {
    constructor() {
        this.stats = {};
        this.gap();
    }
    gap() {
        this.previous = null;
        this.filters = new Map();
        this.windows = new Map();
        this.live = [];
    }
    observe(sample, signals, roomModels) {
        const minutes = this.previous ? (sample.now - this.previous) / 60000 : 0;
        if (!range(minutes, 0.5, 2)) this.gap();
        this.previous = sample.now;
        const groups = new Map(), rooms = new Map(sample.rooms.map(r => [r.key, r]));
        for (const signal of signals) {
            const room = rooms.get(signal.roomKey);
            const row = {...signal, roomTemperatureC: room?.temp ?? null, roomTargetC: room?.goal ?? null, filteredW: null};
            const prior = this.filters.get(row.key);
            if (row.heatW === null) this.filters.delete(row.key);
            else {
                // Initial values are not trusted as a known residual heat store.
                const value = prior && prior.source === row.source
                    ? prior.value + (row.heatW - prior.value) * (1 - Math.exp(-minutes / row.responseMinutes)) : row.heatW;
                const age = prior && prior.source === row.source ? Math.min(row.responseMinutes * 2, prior.age + minutes) : 0;
                this.filters.set(row.key, {value, age, source: row.source});
                if (age >= row.responseMinutes * 2) row.filteredW = value;
            }
            if (sample.compressor && sample.spaceHeating && row.source === 'measured' && row.circuitW >= 100
                && range(row.heatW, 0, row.circuitW)) {
                const stats = this.stats[row.key] || (this.stats[row.key] = {});
                stats.observedSharePct = add(stats.observedSharePct, row.heatW / row.circuitW * 100);
            }
            if (!groups.has(row.roomKey)) groups.set(row.roomKey, []);
            groups.get(row.roomKey).push(row);
        }
        this.live = [...groups.values()].flat();
        for (const room of sample.rooms) {
            const rows = groups.get(room.key) || [];
            // Only isolated heating windows with known modeled/measured
            // inputs. Never pool estimated and measured response statistics.
            const active = rows.filter(r => r.filteredW >= 100);
            const isolated = active.length === 1 && rows.every(r => ['measured', 'nominal'].includes(r.source)
                && r.filteredW !== null && (r === active[0] || r.filteredW <= 25));
            const loss = roomModels[room.key]?.loss;
            if (!isolated || !sample.compressor || !sample.spaceHeating || !(loss?.count >= 3)) {
                this.windows.delete(room.key); continue;
            }
            const link = active[0], previous = this.windows.get(room.key);
            const mode = rows.every(r => r.source === 'measured') ? 'isolatedGain' : 'nominalGain';
            if (!previous || previous.key !== link.key || previous.mode !== mode || Math.abs(sample.outside - previous.outside) > 3) {
                this.windows.set(room.key, {key: link.key, mode, start: sample.now, temp: room.temp, outside: sample.outside,
                    lastW: link.filteredW, energyWh: 0}); continue;
            }
            previous.energyWh += (previous.lastW + link.filteredW) * minutes / 120;
            previous.lastW = link.filteredW;
            const hours = (sample.now - previous.start) / 3600000;
            if (hours < 0.25) continue;
            const difference = (room.temp + previous.temp - sample.outside - previous.outside) / 2;
            const gain = ((room.temp - previous.temp) / hours + loss.value * difference) / (previous.energyWh / hours / 1000);
            if (hours <= 0.5 && difference >= 3 && range(gain, 0.001, 10)) {
                const stats = this.stats[link.key] || (this.stats[link.key] = {});
                stats[mode] = add(stats[mode], gain);
            }
            this.windows.delete(room.key);
        }
    }
    restore(saved, key, now, topology) {
        if (!saved || saved.configurationKey !== key || !range(saved.calibrationAt, now - 30 * 86400000, now + 1000)
            || !saved.stats || typeof saved.stats !== 'object' || Array.isArray(saved.stats)) return;
        const allowed = new Set(topology.links.filter(r => HEATING.has(r.role)).map(r => r.physicalRoomKey + '/' + r.circuit));
        const entries = Object.entries(saved.stats);
        if (entries.length > allowed.size) return;
        const next = {};
        for (const [k, stats] of entries) {
            if (!allowed.has(k) || !stats || typeof stats !== 'object') return;
            const valid = (s, min, max) => s && Number.isInteger(s.count) && range(s.count, 1, 120) && range(s.value, min, max);
            if (stats.observedSharePct && !valid(stats.observedSharePct, 0, 100) || stats.isolatedGain && !valid(stats.isolatedGain, 0.001, 10) || stats.nominalGain && !valid(stats.nominalGain, 0.001, 10)) return;
            next[k] = Object.fromEntries(['observedSharePct', 'isolatedGain', 'nominalGain'].filter(field => stats[field])
                .map(field => [field, {count: stats[field].count, value: stats[field].value}]));
        }
        this.stats = next;
    }
    summary() {
        return {stats: this.stats, links: this.live.map(row => ({...row, heatW: rounded(row.heatW), filteredW: rounded(row.filteredW)})),
            scope: 'Nur Diagnose; nominale Anteile sind keine Messung. Isolierte gemessene bzw. nominale Heizintervalle getrennt mit Zeitfilter; keine Steuerung'};
    }
}

module.exports = {CircuitRoomLearning, roomSignals};
