'use strict';

const {createHash} = require('node:crypto');

const range = (n, lo, hi) => Number.isFinite(n) && n >= lo && n <= hi;
const round = n => Number.isFinite(n) ? Math.round(n * 1000) / 1000 : null;
const blank = v => v == null || typeof v === 'string' && !v.trim();
const kinds = ['wall', 'window', 'door', 'roof', 'floor', 'other'];
const directions = ['unknown', 'N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW', 'horizontal'];
const record = v => v && typeof v === 'object' && !Array.isArray(v);

// Optional geometry is evidence, not a control input. Empty fields stay
// unknown. In particular a partial sum of U*A is never a full heat-loss rate.
function buildingSettings(config, settings) {
    if (config.heatPumpBuildingPhysicsEnabled !== true || settings.electric) return null;
    const issues = [], rooms = new Map(), byId = new Map(settings.rooms.map(r => [r.temperatureId, r]));
    function number(raw, lo, hi, label) {
        if (blank(raw)) return null;
        const n = typeof raw === 'number' ? raw : typeof raw === 'string' && /^\d+(?:[.,]\d+)?$/.test(raw.trim())
            ? Number(raw.trim().replace(',', '.')) : NaN;
        if (!range(n, lo, hi)) {issues.push(label + ': Wert prüfen'); return null;}
        return n;
    }
    function rows(key, max) {
        const value = config[key] ?? [];
        if (!Array.isArray(value) || value.length > max) {issues.push(key + ': Tabelle ungültig oder zu groß'); return [];}
        return value;
    }
    const note = value => typeof value === 'string' ? value.trim().slice(0, 200) : '';
    const get = room => {
        if (!rooms.has(room.key)) rooms.set(room.key, {key: room.key, name: room.name, areaM2: null, capacityKWhK: null,
            complete: false, note: '', surfaces: [], neighbors: []});
        return rooms.get(room.key);
    };
    const seenRooms = new Set();
    for (const row of rows('heatPumpBuildingPhysicsRooms', 20)) {
        const room = record(row) && byId.get(row.roomId);
        if (!room || seenRooms.has(room.key)) {issues.push('Gebäude: eindeutigen Raum auswählen'); continue;}
        seenRooms.add(room.key);
        const entry = get(room);
        entry.areaM2 = number(row.areaM2, 0.1, 2000, room.name + ' Fläche');
        entry.capacityKWhK = number(row.capacityKWhK, 0.01, 1000, room.name + ' Wärmekapazität');
        entry.complete = row.complete === true;
        entry.note = note(row.note);
    }
    for (const row of rows('heatPumpBuildingPhysicsSurfaces', 200)) {
        const room = record(row) && byId.get(row.roomId);
        const rawDirection = blank(row?.direction) ? 'unknown' : typeof row.direction === 'string' ? row.direction.trim() : '';
        const direction = ['unknown', 'horizontal'].includes(rawDirection.toLowerCase()) ? rawDirection.toLowerCase() : rawDirection.toUpperCase();
        if (!room || !kinds.includes(row.kind) || !directions.includes(direction)) {
            issues.push('Bauteil: Raum, Typ und Ausrichtung prüfen'); continue;
        }
        const label = room.name + ' Bauteil';
        const areaM2 = number(row.areaM2, 0.01, 2000, label + ' Fläche');
        const uValue = number(row.uValue, 0.01, 15, label + ' U-Wert');
        get(room).surfaces.push({kind: row.kind, direction, areaM2, uValue,
            hWPerK: areaM2 !== null && uValue !== null ? areaM2 * uValue : null, note: note(row.note)});
    }
    const pairs = new Set();
    for (const row of rows('heatPumpBuildingPhysicsCouplings', 100)) {
        const a = record(row) && byId.get(row.roomId), b = record(row) && byId.get(row.neighborId);
        const pair = a && b && [a.key, b.key].sort().join('/');
        if (!pair || a.key === b.key || pairs.has(pair)) {issues.push('Raumkopplung: eindeutiges Raumpaar prüfen'); continue;}
        pairs.add(pair);
        const hWPerK = number(row.hWPerK, 0, 2000, a.name + ' / ' + b.name + ' Kopplung');
        get(a).neighbors.push({key: b.key, name: b.name, hWPerK, note: note(row.note)});
        get(b).neighbors.push({key: a.key, name: a.name, hWPerK, note: note(row.note)});
    }
    const result = [...rooms.values()];
    return {rooms: result, issues, signature: createHash('sha256').update(JSON.stringify({rooms: result, issues})).digest('hex')};
}

// Read-only comparison: positive transmission denotes loss to outside;
// positive neighbor exchange denotes heat entering the room. A theoretical
// rate is allowed only with an explicitly complete envelope and capacity.
// Unknown air exchange, solar gains, stored heat and actual delivered heat
// are NOT inferred from commands. This is separate from the learned forecast.
function buildingReport(settings, live, samples, now) {
    if (!settings) return null;
    const byKey = new Map(live.rooms.map(r => [r.key, r]));
    const rooms = settings.rooms.map(room => {
        const actual = byKey.get(room.key), temperatureC = actual?.valid ? actual.temperatureC : null;
        const outsideC = live.outsideC, known = room.surfaces.filter(s => s.hWPerK !== null);
        const knownH = known.length ? known.reduce((n, s) => n + s.hWPerK, 0) : null;
        const transmissionW = knownH !== null && range(temperatureC, 5, 40) && range(outsideC, -35, 40)
            ? knownH * (temperatureC - outsideC) : null;
        const neighbors = room.neighbors.map(n => {
            const other = byKey.get(n.key);
            const deltaK = range(temperatureC, 5, 40) && other?.valid && range(other.temperatureC, 5, 40)
                ? other.temperatureC - temperatureC : null;
            return {...n, deltaK: round(deltaK), exchangeW: deltaK !== null && n.hWPerK !== null ? round(deltaK * n.hWPerK) : null};
        });
        const complete = room.complete && room.surfaces.length > 0 && known.length === room.surfaces.length
            && neighbors.every(n => n.exchangeW !== null) && !settings.issues.length;
        const capacity = room.capacityKWhK;
        const netNeighborW = neighbors.length && neighbors.some(n => n.exchangeW !== null)
            ? neighbors.reduce((sum, n) => sum + (n.exchangeW ?? 0), 0) : null;
        const solarWindows = room.surfaces.filter(s => s.kind === 'window' && !['unknown', 'horizontal'].includes(s.direction));
        const solarDirections = [...new Set(solarWindows.map(s => s.direction))];
        const windowAreaByDirectionM2 = Object.fromEntries(solarDirections.map(direction => {
            const windows = solarWindows.filter(s => s.direction === direction);
            return [direction, windows.every(s => s.areaM2 !== null) ? round(windows.reduce((sum, s) => sum + s.areaM2, 0)) : null];
        }));
        const exposedFloors = room.surfaces.filter(s => s.kind === 'floor');
        const exposedFloorAreaM2 = exposedFloors.length && exposedFloors.every(s => s.areaM2 !== null)
            ? exposedFloors.reduce((sum, s) => sum + s.areaM2, 0) : null;
        const noRequest = actual?.mode === 'no-request' && (!actual.influence || actual.influence.category === 'clear')
            && (!actual.setpointTransition || actual.setpointTransition.direction === 'steady');
        const rate = complete && capacity !== null && transmissionW !== null && noRequest
            ? ((netNeighborW ?? 0) - transmissionW) / (1000 * capacity) : null;
        const matched = (samples?.[room.key] || []).filter(s => s.phase === 'steady' && s.mode === 'no-request'
            && s.at >= now - 14 * 86400000 && s.at <= now && range(s.slope, -4, 4)
            && range(s.temp, 5, 40) && range(s.outside, -35, 40) && range(temperatureC, 5, 40) && range(outsideC, -35, 40)
            && Math.abs(s.temp - temperatureC) <= 1.5 && Math.abs(s.outside - outsideC) <= 2.5);
        const observedKPerHour = matched.length >= 3 ? round(matched.reduce((n, s) => n + s.slope, 0) / matched.length) : null;
        const scenarioKPerHour = range(rate, -4, 4) ? round(rate) : null;
        return {key: room.key, name: room.name, areaM2: room.areaM2, capacityKWhK: capacity, note: room.note,
            surfaces: room.surfaces, complete, knownTransmissionWPerK: round(knownH), knownTransmissionW: round(transmissionW),
            solarDirections, windowAreaByDirectionM2, exposedFloorAreaM2: round(exposedFloorAreaM2),
            knownTransmissionWPerM2K: knownH !== null && room.areaM2 !== null ? round(knownH / room.areaM2) : null,
            neighbors, knownNeighborExchangeW: round(netNeighborW), scenarioKPerHour,
            observedNoRequestKPerHour: observedKPerHour, observedWindows: matched.length,
            differenceKPerHour: scenarioKPerHour !== null && observedKPerHour !== null ? round(observedKPerHour - scenarioKPerHour) : null};
    });
    const summary = [...rooms.map(r => r.name + ': ' + (r.areaM2 === null ? 'Fläche offen' : r.areaM2 + ' m²')
        + (r.knownTransmissionWPerK === null ? ' · U×A offen' : ' · U×A ' + r.knownTransmissionWPerK + ' W/K' + (r.complete ? '' : ' (Teilwert)'))
        + (r.knownTransmissionW === null ? '' : ' · ' + r.knownTransmissionW + ' W Transmission')
        + (r.exposedFloorAreaM2 === null ? '' : ' · Boden gegen Außenluft ' + r.exposedFloorAreaM2 + ' m²')
        + (r.solarDirections.length ? ' · Fenster ' + r.solarDirections.map(d => d + (r.windowAreaByDirectionM2[d] === null ? '' : ' ' + r.windowAreaByDirectionM2[d] + ' m²')).join('/') : '')
        + (r.neighbors.length ? ' · Nachbarn ' + r.neighbors.map(n => n.name + (n.deltaK === null ? '' : ' Δ' + n.deltaK + ' K')).join(', ') : '')
        + (r.scenarioKPerHour === null ? '' : ' · Modell ' + r.scenarioKPerHour + ' K/h')
        + (r.observedNoRequestKPerHour === null ? '' : ' · beobachtet ohne Anforderung ' + r.observedNoRequestKPerHour + ' K/h (' + r.observedWindows + ')')),
    ...settings.issues].join(' | ') || 'Keine Bauphysikdaten hinterlegt';
    return {schema: 1, signature: settings.signature, at: now, rooms, issues: settings.issues, summary,
        scope: 'Nur Diagnose: bekannte Außenbauteile gegen Außenluft (U×A), unbekannte Bauteile nicht als null ansetzen. Modellrate ohne Lüftung, Sonne, Geräte- oder Restwärme; Anforderung ist keine Wärmemessung. Keine Stellbefehle und keine Änderung der bisherigen Prognose.'};
}

module.exports = {buildingSettings, buildingReport};
