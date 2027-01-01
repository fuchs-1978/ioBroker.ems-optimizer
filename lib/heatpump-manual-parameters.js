'use strict';

const {createHash} = require('node:crypto');
const modes = ['unknown', 'piContinuous', 'piPwm', 'twoPoint', 'other'];
const roomFields = ['regulatorMode', 'regulatorPbK', 'regulatorTiMin', 'regulatorPwmMin'];
const range = (n, lo, hi) => Number.isFinite(n) && n >= lo && n <= hi;
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const MAX_HISTORY = 3;
const MAX_CELLS = 24;
const blank = v => v == null || typeof v === 'string' && !v.trim();

function number(raw, lo, hi, decimals, label, issues) {
    if (blank(raw)) return null;
    const value = typeof raw === 'number' ? raw : typeof raw === 'string' && /^[+-]?\d+(?:[.,]\d+)?$/.test(raw.trim())
        ? Number(raw.trim().replace(',', '.')) : NaN;
    if (!range(value, lo, hi) || Math.abs(value * 10 ** decimals - Math.round(value * 10 ** decimals)) > 1e-8) {
        issues.push(label + ': ungültiger Wert (' + lo + ' bis ' + hi + ')');
        return null;
    }
    return value;
}

function readRoomParameters(row, suffix, label, issues) {
    const rawMode = row['regulatorMode' + suffix];
    const mode = blank(rawMode) ? 'unknown' : modes.includes(rawMode) ? rawMode : 'unknown';
    const before = issues.length;
    if (!blank(rawMode) && !modes.includes(rawMode)) issues.push(label + ': unbekannte Regelungsart');
    const pbK = number(row['regulatorPbK' + suffix], 1, 12.7, 1, label + ' P (K)', issues);
    const tiMin = number(row['regulatorTiMin' + suffix], 0, 255, 0, label + ' I (min)', issues);
    const pwmMin = number(row['regulatorPwmMin' + suffix], 1, 255, 0, label + ' PWM (min)', issues);
    if (mode === 'twoPoint' && (pbK !== null || tiMin !== null || pwmMin !== null)
        || mode === 'piContinuous' && pwmMin !== null)
        issues.push(label + ': Regelungsart und PI/PWM-Angaben passen nicht zusammen');
    return {mode, pbK, tiMin, pwmMin, valid: before === issues.length};
}

function hasRegulator(p) {
    return p.mode !== 'unknown' || p.pbK !== null || p.tiMin !== null || p.pwmMin !== null;
}

function manualSettings(config, settings) {
    const issues = [], rooms = {}, circuits = {}, actuators = {};
    for (const room of settings.rooms) {
        const input = config.heatPumpSimpleRooms.find(r => r.temperatureId === room.temperatureId);
        const links = {};
        for (const link of room.links) {
            const suffix = input.circuitA === link.circuit ? 'A' : 'B';
            const p = readRoomParameters(input, suffix, room.name + ' ' + suffix, issues);
            if (hasRegulator(p) || !p.valid) links[link.circuit] = {...p, slot: suffix};
        }
        if (Object.keys(links).length) rooms[room.key] = {name: room.name, links};
    }
    const rows = config.heatPumpLearningCurveSettings ?? [];
    const linked = new Set(settings.rooms.flatMap(r => r.links.map(l => l.circuit)));
    if (!Array.isArray(rows) || rows.length > 5) issues.push('Heizkurven: maximal fünf Einträge');
    else for (const row of rows) {
        if (!row || !/^HK[1-5]$/.test(row.circuit) || !linked.has(row.circuit)) {
            issues.push('Heizkurve: kein verwendeter Heizkreis ausgewählt'); continue;
        }
        const hk = row.circuit;
        if (Object.hasOwn(circuits, hk)) {
            circuits[hk].valid = false; issues.push(hk + ': doppelte Heizkurve'); continue;
        }
        const before = issues.length;
        const slope = number(row.slope, 0, 5, 2, hk + ' Steigung', issues);
        const levelK = number(row.levelK, -40, 50, 1, hk + ' Niveau (K)', issues);
        const minFlowC = number(row.minFlowC, 5, 85, 1, hk + ' Mindestvorlauf', issues);
        const maxFlowC = number(row.maxFlowC, 5, 85, 1, hk + ' Maximalvorlauf', issues);
        const heatingLimitC = number(row.heatingLimitC, -10, 35, 1, hk + ' Heizgrenze', issues);
        if (minFlowC !== null && maxFlowC !== null && minFlowC > maxFlowC) issues.push(hk + ': Mindestvorlauf größer als Maximalvorlauf');
        circuits[hk] = {slope, levelK, minFlowC, maxFlowC, heatingLimitC, valid: before === issues.length};
    }
    for (const [hk, c] of Object.entries(circuits)) {
        if (c.valid && [c.slope, c.levelK, c.minFlowC, c.maxFlowC, c.heatingLimitC].every(v => v === null)) delete circuits[hk];
    }
    // The actuator output cycle is independent of the thermostat's regulator mode.
    // Unknown or unused circuits do not change the existing comparison signature.
    for (const hk of [...linked].sort()) {
        const raw = config['heatPumpHk' + hk.slice(2) + 'ActuatorPwmMin'];
        if (blank(raw)) continue;
        const before = issues.length;
        const pwmMin = number(raw, 0.01, 255, 2, hk + ' Heizungsaktor-PWM (min)', issues);
        actuators[hk] = {pwmMin, valid: before === issues.length};
    }
    const snapshot = {rooms, circuits: Object.fromEntries(Object.entries(circuits).sort()),
        ...(Object.keys(actuators).length ? {actuators} : {}), issues};
    return {snapshot, signature: hash({base: settings.signature, advice: settings.advice?.signature, period: settings.advice?.period,
        influences: settings.influences?.rooms.map(r => [r.key, r.signature]), snapshot}),
        linkedRooms: settings.rooms.filter(r => r.links.some(l => circuits[l.circuit] || actuators[l.circuit])).map(r => r.key)};
}

// Actuator/scheduling cycles in electric rooms are per emitter, not per
// hydraulic circuit. These values are documentary only and start a new
// parameter comparison without changing the general room learning hash.
function electricManualSettings(rows, settings) {
    const issues = [], rooms = {};
    for (const room of settings.rooms) {
        const input = rows.find(row => row.temperatureId === room.temperatureId), links = {};
        for (const link of room.links) {
            const field = link.circuit === 'EL1' ? 'radiatorPwmMin' : 'floorPwmMin';
            const raw = input[field];
            if (blank(raw)) continue;
            const before = issues.length;
            const actuatorPwmMin = number(raw, 0.01, 255, 2, room.name + ' ' + link.name + ' PWM (min)', issues);
            links[link.circuit] = {mode: 'unknown', pbK: null, tiMin: null, pwmMin: null,
                actuatorPwmMin, valid: before === issues.length};
        }
        if (Object.keys(links).length) rooms[room.key] = {name: room.name, links};
    }
    const snapshot = {rooms, circuits: {}, issues};
    return {snapshot, linkedRooms: Object.keys(rooms), signature: hash({base: settings.signature,
        influences: settings.influences.rooms.map(r => [r.key, r.signature]), snapshot})};
}

// Exclude purely documentary input from the older thermal calibration hash.
// No existing topology, command or measurement changes through these fields.
function withoutRegulatorParameters(rows) {
    return Array.isArray(rows) ? rows.map(row => {
        if (!row || typeof row !== 'object' || Array.isArray(row)) return row;
        return Object.fromEntries(Object.entries(row).filter(([key]) => !roomFields.some(field => key === field + 'A' || key === field + 'B')));
    }) : rows;
}

function validCell(c, now) {
    return c && Number.isSafeInteger(c.count) && range(c.count, 1, 120)
        && range(c.last, 0, now + 1000) && range(c.meanDeviationK, -25, 25)
        && range(c.meanAbsoluteErrorK, 0, 25) && range(c.meanSlopeKPerHour, -4, 4) && range(c.meanRequestPct, 0, 100);
}

class ManualHeatingParameters {
    constructor(settings) {
        this.settings = settings;
        this.current = null;
        this.history = [];
    }
    initialize(now, saved) {
        if (saved?.schema === 1 && Array.isArray(saved.history)) this.history = saved.history
            .filter(p => p && typeof p.signature === 'string' && p.signature.length === 64 && range(p.since, 0, now)
                && range(p.endedAt, p.since, now) && p.snapshot && typeof p.snapshot === 'object').slice(-MAX_HISTORY);
        const old = saved?.schema === 1 ? saved.current : null;
        if (old && old.signature === this.settings.signature && range(old.since, 0, now)) {
            const stats = {};
            for (const [key, cells] of Object.entries(old.stats || {})) {
                if (!Object.hasOwn(this.settings.snapshot.rooms, key) && !this.settings.linkedRooms?.includes(key)) continue;
                if (!cells || typeof cells !== 'object' || Array.isArray(cells)) continue;
                stats[key] = Object.fromEntries(Object.entries(cells).slice(-MAX_CELLS)
                    .filter(([k, c]) => k.length <= 90 && validCell(c, now) && c.last >= old.since));
            }
            this.current = {signature: this.settings.signature, since: old.since, snapshot: this.settings.snapshot, stats};
            return;
        }
        if (old && typeof old.signature === 'string' && old.signature.length === 64 && range(old.since, 0, now)
            && old.snapshot && typeof old.snapshot === 'object') {
            this.history.push({...old, endedAt: now});
            this.history = this.history.slice(-MAX_HISTORY);
        }
        this.current = {signature: this.settings.signature, since: now, snapshot: this.settings.snapshot, stats: {}};
    }
    sample(room, data, now) {
        if (!this.current || this.current.snapshot.issues.length || !range(data.goal, 16, 26)
            || !range(data.deviation, -25, 25) || !range(data.slope, -4, 4) || !range(data.request, 0, 100)
            || !['steady', 'raising', 'lowering'].includes(data.phase)
            || !['no-request', 'mixed', ...room.links.map(l => l.circuit)].includes(data.mode) || !range(data.band, -35, 40)) return;
        const snapshot = this.current.snapshot;
        if (!snapshot.rooms[room.key] && !room.links.some(l => snapshot.circuits[l.circuit] || snapshot.actuators?.[l.circuit])) return;
        const key = JSON.stringify([data.phase, data.mode, data.band, data.goal]);
        const cells = this.current.stats[room.key] || (this.current.stats[room.key] = {});
        if (!cells[key] && Object.keys(cells).length >= MAX_CELLS) delete cells[Object.keys(cells).sort((a, b) => cells[a].last - cells[b].last)[0]];
        const previous = cells[key], count = Math.min(120, (previous?.count || 0) + 1);
        const mean = (field, value) => (previous?.[field] || 0) + (value - (previous?.[field] || 0)) / count;
        cells[key] = {count, last: now, meanDeviationK: mean('meanDeviationK', data.deviation),
            meanAbsoluteErrorK: mean('meanAbsoluteErrorK', Math.abs(data.deviation)), meanSlopeKPerHour: mean('meanSlopeKPerHour', data.slope),
            meanRequestPct: mean('meanRequestPct', data.request)};
    }
    mismatches(ctx, circuits = Object.keys(this.settings.snapshot.circuits)) {
        const {snapshot} = this.settings;
        const mismatches = [];
        for (const [hk, manual] of Object.entries(snapshot.circuits)) {
            if (!circuits.includes(hk)) continue;
            const live = ctx?.circuits[hk];
            for (const [field, observed] of [['slope', live?.slope], ['levelK', live?.level]]) if (manual[field] !== null && observed != null
                && Math.abs(manual[field] - observed) > 0.005) mismatches.push(hk + ' ' + field + ': manuelle Angabe weicht vom aktuellen Datenpunkt ab');
        }
        return mismatches;
    }
    comparable(room, ctx) {
        return !this.settings.snapshot.issues.length && !this.mismatches(ctx, room.links.map(l => l.circuit)).length;
    }
    report(ctx, now) {
        const {snapshot, stats} = this.current;
        const mismatches = this.mismatches(ctx);
        const windows = Object.values(stats).flatMap(Object.values).reduce((n, c) => n + c.count, 0);
        const count = Object.values(snapshot.rooms).reduce((sum, r) => sum + Object.values(r.links).filter(hasRegulator).length, 0);
        const actuatorCount = Object.values(snapshot.actuators || {}).filter(a => a.valid && a.pwmMin !== null).length
            + Object.values(snapshot.rooms).flatMap(room => Object.values(room.links))
                .filter(a => a.valid && Number.isFinite(a.actuatorPwmMin)).length;
        const summary = count + ' Reglerzuordnungen · ' + Object.keys(snapshot.circuits).length + ' Heizkurven'
            + (actuatorCount ? ' · ' + actuatorCount + ' Aktor-PWM-Zyklen' : '') + ' · ' + windows
            + ' qualifizierte Fenster seit Erfassung · ' + this.history.length + ' frühere Einstellstände'
            + (snapshot.issues.length || mismatches.length ? ' · ' + [...snapshot.issues, ...mismatches].join(' | ') : '');
        return {schema: 1, savedAt: now, current: this.current, history: this.history, mismatches, summary,
            scope: 'Manuell dokumentierte Angaben, nicht am Gerät bestätigt. Keine Rückwirkung auf ältere Lernfenster; keinerlei Stellbefehle.'};
    }
}

module.exports = {manualSettings, electricManualSettings, ManualHeatingParameters, withoutRegulatorParameters};
