'use strict';

// A physical room has one sensor pair and one comfort target. A relationship
// links that room to one hydraulic circuit; shares refer to the CIRCUIT, not
// to the sum of heat entering the room. No actuator IDs are configured here.
const {createHash} = require('node:crypto');
const {expandSimple} = require('./heatpump-room-entry');
const CIRCUITS = Object.freeze(['HK1', 'HK2', 'HK3', 'HK4', 'HK5']);
const HEATING = new Set(['heat', 'both', 'heatDew']);
const COOLING = new Set(['cool', 'both', 'dew', 'heatDew']);
const MAX_ROOMS = 20, MAX_LINKS = MAX_ROOMS * CIRCUITS.length;
const inRange = (v, min, max) => Number.isFinite(v) && v >= min && v <= max;
const validId = id => typeof id === 'string' && id.length <= 512 && !/^ems-optimizer\.\d+\./.test(id) && /^[\w-]+\.\d+\.[^*?\s]+$/.test(id);
const cleanName = name => typeof name === 'string' && name.trim().length <= 40 && !/[<>\r\n]/.test(name) ? name.trim() : '';
const roomKey = id => 'room-' + createHash('sha256').update(id).digest('hex').slice(0, 24);
const bad = reason => ({valid: false, reason, rooms: [], links: []});
const record = value => value && typeof value === 'object' && !Array.isArray(value);
const target = (value, min, max) => inRange(value, min, max) && Math.round(value * 10) / 10 === value;

function centralTopology(config, namespace = '') {
    config = expandSimple(config);
    const rooms = config.heatPumpCentralRooms, links = config.heatPumpRoomAssignments;
    if (!Array.isArray(rooms) || !rooms.length || rooms.length > MAX_ROOMS
        || !Array.isArray(links) || !links.length || links.length > MAX_LINKS) return bad('Zentrale Raumtabelle/Zuweisung fehlt oder ist zu groß');
    const allowed = id => validId(id) && (!namespace || !id.startsWith(namespace + '.'));
    const byName = new Map(), sensorIds = new Set(), physical = [];
    for (const row of rooms) {
        if (!record(row)) return bad('Raumzeile ungültig');
        const name = cleanName(row.name), temperatureId = row.temperatureId, humidityId = row.humidityId || '';
        if (!name || byName.has(name.toLocaleLowerCase('de-DE')) || !allowed(temperatureId)
            || sensorIds.has(temperatureId) || (humidityId && (!allowed(humidityId) || humidityId === temperatureId || sensorIds.has(humidityId)))
            || !target(row.heatC, 16, 26) || !target(row.ceilingC, row.heatC, 26) || !target(row.coolC, 20, 30))
            return bad('Raumname, eindeutige Sensoren und Komfortwerte prüfen');
        sensorIds.add(temperatureId); if (humidityId) sensorIds.add(humidityId);
        const item = {key: roomKey(temperatureId), name, label: name, temperatureId, humidityId,
            heatC: row.heatC, ceilingC: row.ceilingC, coolC: row.coolC};
        byName.set(name.toLocaleLowerCase('de-DE'), item); physical.push(item);
    }
    const assigned = new Set(), usedRooms = new Set(), shares = new Map(), heatMeterIds = new Set(), valveIds = new Set(), assignments = [];
    for (const row of links) {
        if (!record(row)) return bad('Heizkreiszuordnung ungültig');
        const room = byName.get(cleanName(row.room).toLocaleLowerCase('de-DE')), circuit = row.circuit;
        const type = CIRCUITS.includes(circuit) ? config['heatPumpHk' + circuit.slice(2) + 'Type'] : null;
        const role = row.role, share = row.sharePct ?? 0, valveId = row.valveId || '', heatId = row.roomHeatId || '', heatUnit = row.roomHeatUnit || 'W';
        if (!room || !['floor', 'radiator'].includes(type) || !HEATING.has(role) && !COOLING.has(role)
            || type === 'radiator' && COOLING.has(role) || COOLING.has(role) && !room.humidityId
            || assigned.has(room.key + '/' + circuit) || !inRange(share, 0, 100)
            || !HEATING.has(role) && (share !== 0 || valveId || heatId)
            || valveId && (!allowed(valveId) || sensorIds.has(valveId) || heatMeterIds.has(valveId))
            || heatId && (!allowed(heatId) || sensorIds.has(heatId) || heatMeterIds.has(heatId) || valveIds.has(heatId) || heatId === valveId)
            || !['W', 'kW'].includes(heatUnit)) return bad('Raum-/Kreiszuordnung, Rolle, Messquelle oder Anteil prüfen');
        if (valveId) valveIds.add(valveId);
        if (heatId) heatMeterIds.add(heatId);
        assigned.add(room.key + '/' + circuit); usedRooms.add(room.key);
        const sum = (shares.get(circuit) || 0) + share;
        if (sum > 100 + 1e-8) return bad('Wärmeanteile je Heizkreis überschreiten 100 %');
        shares.set(circuit, sum);
        const {key, ...fields} = room;
        assignments.push({...fields, physicalRoomKey: key, circuit, type, role, sharePct: share, valveId, roomHeatId: heatId, roomHeatUnit: heatUnit});
    }
    if (usedRooms.size !== physical.length) return bad('Jeder zentrale Raum braucht eine Heizkreiszuordnung');
    return {valid: true, reason: 'Zentrale Raumzuordnung gültig', rooms: physical, links: assignments};
}

// Optional measurements are separate from WPM control. A source may not stand
// in for several independent physical measurements. A shared zone valve is
// allowed, but is read only once and never interpreted as thermal power.
function circuitMeterConfig(config, topology, reserved = [], namespace = '') {
    const rows = config.thermalShadowCircuitMeters ?? [];
    const invalid = reason => ({valid: false, reason, meters: [], ids: []});
    if (!topology?.valid || !Array.isArray(rows) || rows.length > CIRCUITS.length) return invalid('Heizkreismessungen ungültig');
    const used = new Set([...reserved, ...topology.rooms.flatMap(r => [r.temperatureId, r.humidityId]).filter(Boolean)]);
    const linked = new Set(topology.links.filter(r => HEATING.has(r.role)).map(r => r.circuit));
    const meterIds = new Set(), valveIds = new Set(), meters = new Map();
    const allowed = id => validId(id) && (!namespace || !id.startsWith(namespace + '.')) && !used.has(id);
    for (const link of topology.links) {
        if (link.valveId && (!allowed(link.valveId) || meterIds.has(link.valveId))) return invalid('Ventilquelle mehrfach belegt');
        if (link.valveId) valveIds.add(link.valveId);
        if (link.roomHeatId && (!allowed(link.roomHeatId) || valveIds.has(link.roomHeatId) || meterIds.has(link.roomHeatId))) return invalid('Raumwärmequelle mehrfach belegt');
        if (link.roomHeatId) meterIds.add(link.roomHeatId);
    }
    for (const row of rows) {
        if (!record(row) || !linked.has(row.circuit) || meters.has(row.circuit)) return invalid('Heizkreis-Messzeile ungültig');
        const id = row.thermalPowerId || '', unit = row.thermalPowerUnit || 'W', lag = row.responseMinutes ?? 0;
        if (!['W', 'kW'].includes(unit) || !Number.isInteger(lag) || !inRange(lag, 0, 240) || id && (!allowed(id) || meterIds.has(id) || valveIds.has(id)))
            return invalid('Heizkreismessquelle, Einheit oder Zeitkonstante prüfen');
        if (id) meterIds.add(id);
        meters.set(row.circuit, {circuit: row.circuit, id, unit, responseMinutes: lag});
    }
    for (const circuit of linked) {
        const row = meters.get(circuit) || {circuit, id: '', unit: 'W', responseMinutes: 0};
        if (row.responseMinutes === 0) row.responseMinutes = config['heatPumpHk' + circuit.slice(2) + 'Type'] === 'floor' ? 60 : 15;
        meters.set(circuit, row);
    }
    return {valid: true, reason: 'Lesende Modellmessungen', meters: [...meters.values()], ids: [...meterIds, ...valveIds]};
}

module.exports = {CIRCUITS, HEATING, COOLING, centralTopology, circuitMeterConfig, roomKey};
