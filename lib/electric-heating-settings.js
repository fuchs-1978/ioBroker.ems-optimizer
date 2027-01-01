'use strict';

const {createHash} = require('node:crypto');
const {roomKey} = require('./heatpump-room-topology');
const {validId} = require('./heatpump-room-entry');
const {influenceSettings} = require('./heatpump-room-influences');
const {electricManualSettings} = require('./heatpump-manual-parameters');

// Independent observation scope: EL1/EL2 are room-local electric emitters,
// never hydraulic HKs, WPM zones, circuit shares or heat-meter assignments.
function electricSettings(config, namespace = '') {
    if (config.electricHeatingLearningEnabled !== true) return null;
    const rows = config.electricHeatingRooms, demandScale = config.electricHeatingDemandScale ?? 'percent';
    const outsideId = config.electricHeatingOutsideId || config.heatPumpRoomLearningOutsideId || config.outsideTemperatureId;
    if (!Array.isArray(rows) || !rows.length || rows.length > 20 || !['percent', 'byte'].includes(demandScale)
        || !validId(outsideId)) return null;
    const hydraulic = [...(Array.isArray(config.heatPumpSimpleRooms) ? config.heatPumpSimpleRooms : []),
        ...(Array.isArray(config.heatPumpCentralRooms) ? config.heatPumpCentralRooms : [])];
    const fields = ['temperatureId', 'humidityId', 'setpointId', 'demandAId', 'demandBId', 'thermalWindowId'];
    const reserved = new Set(hydraulic.flatMap(row => fields.map(field => row?.[field])).filter(Boolean));
    if (reserved.has(outsideId)) return null;
    const ids = new Set([outsideId]), names = new Set(), rooms = [];
    const add = id => {
        if (!validId(id) || reserved.has(id) || ids.has(id) || namespace && id.startsWith(namespace + '.')) return false;
        ids.add(id); return true;
    };
    for (const row of rows) {
        if (!row || typeof row.name !== 'string' || !row.name.trim() || row.name.trim().length > 40
            || /[<>\r\n]/.test(row.name) || names.has(row.name.trim().toLowerCase())
            || !add(row.temperatureId) || row.setpointId && !add(row.setpointId)) return null;
        const links = [];
        for (const [field, circuit, type, name] of [
            ['radiatorDemandId', 'EL1', 'radiator', 'Elektro-Heizkörper'],
            ['floorDemandId', 'EL2', 'floor', 'Elektro-Fußbodenheizung']
        ]) {
            if (!row[field]) continue;
            if (!add(row[field])) return null;
            links.push({circuit, type, name, energySource: 'electric', demandId: row[field]});
        }
        if (!links.length) return null;
        if (row.thermalWindowId && (ids.has(row.thermalWindowId) || reserved.has(row.thermalWindowId))) return null;
        names.add(row.name.trim().toLowerCase());
        rooms.push({key: roomKey(row.temperatureId), name: row.name.trim(), temperatureId: row.temperatureId,
            setpointId: row.setpointId || '', links});
    }
    const settings = {electric: true, outsideId, rooms, ids: [...ids], demandScale,
        demandMax: demandScale === 'byte' ? 255 : 100,
        signature: createHash('sha256').update(JSON.stringify({scope: 'electric', outsideId, demandScale, rooms})).digest('hex'),
        advice: null};
    const roomIds = new Set(rooms.map(room => room.temperatureId));
    const filter = devices => Array.isArray(devices) ? devices.filter(device => roomIds.has(device?.thermalRoomId)) : [];
    const otherPowerIds = [...(Array.isArray(config.devicePrograms) ? config.devicePrograms : []),
        ...(Array.isArray(config.deviceSetpoints) ? config.deviceSetpoints : [])]
        .filter(device => device?.thermalRoomId && !roomIds.has(device.thermalRoomId)).map(device => device.powerObject).filter(Boolean);
    settings.influences = influenceSettings({...config, heatPumpSimpleRooms: rows,
        devicePrograms: filter(config.devicePrograms), deviceSetpoints: filter(config.deviceSetpoints)}, settings, [...reserved, ...otherPowerIds]);
    settings.ids.push(...settings.influences.sources);
    settings.manualParameters = electricManualSettings(rows, settings);
    return settings;
}

module.exports = {electricSettings};
