'use strict';

const CIRCUITS = ['HK1', 'HK2', 'HK3', 'HK4', 'HK5'];
const ROLES = ['heat', 'both', 'heatDew', 'cool', 'dew'];
const HEATING = ['heat', 'both', 'heatDew'];
const validId = id => typeof id === 'string' && id.length <= 512 && !/^ems-optimizer\.\d+\./.test(id) && /^[\w-]+\.\d+\.[^*?\s]+$/.test(id);

// Existing advanced configurations remain untouched. Auto is a compatibility
// mode; new installations enter a room and up to two circuits in one row.
function simpleEntry(config) {
    return config.heatPumpRoomEntryMode === 'simple'
        || config.heatPumpRoomEntryMode !== 'advanced' && !(config.heatPumpRoomAssignments?.length);
}
function expandSimple(config) {
    if (!simpleEntry(config)) return config;
    const rows = config.heatPumpSimpleRooms;
    // Keep explicit invalid input invalid; never fall back to old WPM data.
    if (!Array.isArray(rows) || rows.length > 20) return {...config, heatPumpCentralRooms: null};
    const rooms = [], links = [], used = new Set();
    for (const row of rows) {
        if (!row || typeof row !== 'object' || Array.isArray(row)) return {...config, heatPumpCentralRooms: null};
        const {name, temperatureId, humidityId, heatC, ceilingC, coolC} = row;
        rooms.push({name, temperatureId, humidityId, heatC, ceilingC, coolC});
        for (const suffix of ['A', 'B']) {
            const circuit = row['circuit' + suffix] || 'off', sharePct = row['share' + suffix] ?? 0;
            const demandId = row['demand' + suffix + 'Id'] || '', role = row['role' + suffix] || 'heat';
            if (circuit === 'off') {
                if (sharePct !== 0 || demandId) return {...config, heatPumpCentralRooms: null};
                continue;
            }
            if (!CIRCUITS.includes(circuit) || !ROLES.includes(role) || demandId && (!HEATING.includes(role) || !validId(demandId) || used.has(demandId)))
                return {...config, heatPumpCentralRooms: null};
            if (demandId) used.add(demandId);
            links.push({room: name, circuit, sharePct, role});
        }
    }
    const sensors = new Set(rooms.flatMap(row => [row.temperatureId, row.humidityId]).filter(Boolean));
    for (const row of rows) {
        if (row.setpointId && (!validId(row.setpointId) || sensors.has(row.setpointId) || used.has(row.setpointId)))
            return {...config, heatPumpCentralRooms: null};
        if (row.setpointId) used.add(row.setpointId);
    }
    if ([...used].some(id => sensors.has(id))) return {...config, heatPumpCentralRooms: null};
    return {...config, heatPumpCentralRooms: rooms, heatPumpRoomAssignments: links};
}

// Migrate only the losslessly representable subset. Complex cooling/measurement
// setups continue to use advanced entry, including every existing role/ID.
function simpleMigration(config) {
    if (config.heatPumpRoomEntryMode && config.heatPumpRoomEntryMode !== 'auto'
        || config.heatPumpSimpleRooms?.length || !config.heatPumpRoomAssignments?.length
        || !Array.isArray(config.heatPumpCentralRooms) || !Array.isArray(config.heatPumpRoomAssignments)) return null;
    const rows = [];
    let assigned = 0;
    for (const room of config.heatPumpCentralRooms) {
        if (!room || typeof room.name !== 'string') return null;
        const links = config.heatPumpRoomAssignments.filter(link => typeof link?.room === 'string' && link.room.trim().toLowerCase() === room.name.trim().toLowerCase());
        if (!links.length || links.length > 2 || links.some(link => !ROLES.includes(link.role) || link.valveId || link.roomHeatId
            || !CIRCUITS.includes(link.circuit))) return null;
        const row = {...room};
        for (const [i, suffix] of ['A', 'B'].entries()) {
            row['circuit' + suffix] = links[i]?.circuit || 'off';
            row['share' + suffix] = links[i]?.sharePct ?? 0;
            row['role' + suffix] = links[i]?.role || 'heat';
            row['demand' + suffix + 'Id'] = '';
        }
        row.setpointId = '';
        rows.push(row);
        assigned += links.length;
    }
    if (assigned !== config.heatPumpRoomAssignments.length) return null;
    return {heatPumpRoomEntryMode: 'simple', heatPumpSimpleRooms: rows};
}

module.exports = {simpleEntry, expandSimple, simpleMigration, validId};
