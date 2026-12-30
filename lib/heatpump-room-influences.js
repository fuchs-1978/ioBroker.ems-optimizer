'use strict';

const {createHash} = require('node:crypto');
const {validId, simpleEntry} = require('./heatpump-room-entry');
const {fresh} = require('./heatpump-setpoints');
const {powerInWatts} = require('./device-programs');
const MINUTE = 60000;
const AFTER_RUN = 60 * MINUTE;
const MAX_CELLS = 64;
const range = (n, low, high) => Number.isFinite(n) && n >= low && n <= high;
const round = value => Math.round(value * 1000) / 1000;
const categories = ['clear', 'appliance', 'after-run', 'window-open', 'indirect', 'mixed', 'unknown'];
const labels = {clear: 'Keine konfigurierte Einflussquelle aktiv', appliance: 'Gerätebetrieb', 'after-run': 'Mögliche Nachwärme',
    'window-open': 'Fenster offen', indirect: 'Mögliche indirekte Wärmezufuhr', mixed: 'Mehrere/wechselnde Einflüsse', unknown: 'Einflussdaten fehlen/Anlauf'};

// The saved sensor ID is the stable room selection, not the table row number
// or its editable display name. The dropdown is read-only and contains no IDs
// other than configured room temperature sensors.
function roomOptions(config = {}) {
    const hydraulic = simpleEntry(config) ? config.heatPumpSimpleRooms : config.heatPumpCentralRooms;
    const rows = [...(Array.isArray(hydraulic) ? hydraulic.slice(0, 20) : []),
        ...(config.electricHeatingLearningEnabled && Array.isArray(config.electricHeatingRooms) ? config.electricHeatingRooms.slice(0, 20) : [])];
    const result = [{value: '', label: '—'}], seen = new Set();
    for (const row of rows.slice(0, 40)) {
        if (!row || !validId(row.temperatureId) || typeof row.name !== 'string' || !row.name.trim()
            || row.name.length > 40 || /[<>\r\n]/.test(row.name) || seen.has(row.temperatureId)) continue;
        seen.add(row.temperatureId);
        result.push({value: row.temperatureId, label: row.name.trim()});
    }
    return result;
}

function influenceSettings(config, settings, forbiddenIds = []) {
    const sources = new Set(), reserved = new Set([...settings.ids, ...forbiddenIds]);
    const byId = new Map(settings.rooms.map(room => [room.temperatureId, room]));
    const byRoom = new Map();
    const issues = [];
    const get = room => {
        if (!byRoom.has(room.key)) byRoom.set(room.key, {key: room.key, name: room.name, devices: [], window: null, indirect: []});
        return byRoom.get(room.key);
    };
    const devices = [...(Array.isArray(config.devicePrograms) ? config.devicePrograms : []),
        ...(Array.isArray(config.deviceSetpoints) ? config.deviceSetpoints : [])].filter(row => row?.thermalRoomId).slice(0, 60);
    const electricIds = new Set(config.electricHeatingLearningEnabled && Array.isArray(config.electricHeatingRooms)
        ? config.electricHeatingRooms.map(row => row?.temperatureId) : []);
    const powerCounts = new Map();
    for (const device of devices) powerCounts.set(device.powerObject, (powerCounts.get(device.powerObject) || 0) + 1);
    for (const device of devices) {
        const name = String(device.name || 'Gerät').slice(0, 60), room = byId.get(device.thermalRoomId);
        if (!room) {
            if (!settings.electric && electricIds.has(device.thermalRoomId)) continue;
            issues.push(name + ': Raumzuordnung fehlt/ungültig'); continue;
        }
        const powerId = device.powerObject, unit = device.powerUnit || 'W';
        const valid = validId(powerId) && !reserved.has(powerId) && powerCounts.get(powerId) === 1 && ['W', 'mW', 'kW'].includes(unit);
        if (valid) sources.add(powerId);
        else issues.push(name + ': eindeutige Leistungs-ID und Einheit prüfen');
        get(room).devices.push({name, powerId: valid ? powerId : '', unit});
    }
    const circuits = [...new Set(settings.rooms.flatMap(room => room.links.map(link => link.circuit)))];
    for (const room of settings.rooms) {
        const input = config.heatPumpSimpleRooms.find(row => row.temperatureId === room.temperatureId);
        if (input?.thermalWindowId) {
            const id = input.thermalWindowId;
            const valid = validId(id) && !reserved.has(id) && !sources.has(id);
            if (valid) sources.add(id);
            else issues.push(room.name + ': Kontakt-ID prüfen');
            get(room).window = {id: valid ? id : '', openWhenFalse: input.thermalWindowOpenWhenFalse === true};
        }
        if (input?.thermalIndirectCircuit && input.thermalIndirectCircuit !== 'off') {
            const selection = input.thermalIndirectCircuit;
            get(room).indirect = selection === 'any' ? circuits : [selection];
            if (get(room).indirect.some(hk => !/^HK[1-5]$/.test(hk))) issues.push(room.name + ': indirekten Heizkreis prüfen');
        }
    }
    const rooms = [...byRoom.values()].map(row => ({...row, signature: createHash('sha256')
        .update(JSON.stringify({devices: row.devices.map(({powerId, unit}) => [powerId, unit]).sort(), window: row.window,
            indirect: row.indirect.map(hk => [hk, settings.advice?.circuits?.[hk] || null])})).digest('hex')}));
    return {rooms, sources: [...sources], issues, ...(settings.electric ? {electric: true} : {})};
}

// A fresh electrical reading indicates activity, never the fraction of that
// electricity that reaches the room as heat. Require a continuous known quiet
// interval before admitting a clean sample, including after a restart/gap.
class RoomInfluences {
    constructor(settings) {
        this.settings = settings;
        this.sources = new Map();
        this.stats = {};
    }
    gap() {this.sources.clear();}
    activity(key, active, now) {
        const previous = this.sources.get(key);
        if (active == null) {this.sources.delete(key); return 'unknown';}
        if (active) {this.sources.set(key, {last: now, active: true, quietSince: null}); return 'active';}
        const contiguous = previous && range(now - previous.last, 0, 120000);
        const quietSince = contiguous && previous.quietSince != null ? previous.quietSince : now;
        const afterRun = contiguous && (previous.active || previous.afterRun) && now - quietSince < AFTER_RUN;
        this.sources.set(key, {last: now, active: false, quietSince, afterRun});
        return now - quietSince >= AFTER_RUN ? 'clear' : afterRun ? 'after-run' : 'unknown';
    }
    observe(read, ctx, now) {
        const result = new Map();
        for (const room of this.settings.rooms) {
            const devices = room.devices.map((device, index) => {
                const value = device.powerId ? fresh(read(device.powerId), now, 300) : null;
                const w = powerInWatts(value, device.unit), watts = range(w, 0, 20000) ? w : null;
                const state = this.activity(room.key + '/device/' + index, watts == null ? null : watts >= 20, now);
                return {name: device.name, powerW: watts == null ? null : round(watts), state};
            });
            const indirect = room.indirect.map(hk => {
                const circuit = ctx?.circuits?.[hk];
                // Prefer confirmed fresh feedback; a pump request is only a
                // possible influence, not an actual temperature/flow reading.
                const signal = circuit?.pumpFeedback || circuit?.pumpRequest;
                const active = signal?.acknowledged === true ? signal.value : null;
                return {circuit: hk, source: circuit?.pumpFeedback ? 'feedback' : signal ? 'request' : 'unknown',
                    state: this.activity(room.key + '/circuit/' + hk, active, now)};
            });
            let window = null;
            if (room.window) {
                const s = room.window.id ? read(room.window.id) : null;
                const boolean = s?.val === true || s?.val === 1 ? true : s?.val === false || s?.val === 0 ? false : null;
                const valid = s?.ack === true && !s.q && range(s.ts, 0, now + 1000) && boolean != null;
                window = {open: valid ? boolean !== room.window.openWhenFalse : null,
                    ageMinutes: valid ? Math.round((now - s.ts) / MINUTE) : null};
            }
            const states = [...devices, ...indirect].map(item => item.state);
            const tags = [devices.some(d => d.state === 'active') && 'appliance',
                states.includes('after-run') && 'after-run', window?.open === true && 'window-open',
                indirect.some(d => d.state === 'active') && 'indirect'].filter(Boolean);
            const unknown = states.includes('unknown') || !!(window && window.open == null);
            const category = unknown ? 'unknown' : tags.length > 1 ? 'mixed' : tags[0] || 'clear';
            result.set(room.key, {category, label: labels[category], devices, indirect, window,
                electricalW: devices.every(d => d.powerW != null) ? round(devices.reduce((sum, d) => sum + d.powerW, 0)) : null});
        }
        return result;
    }
    sample(key, category, mode, band, slope, now) {
        if (!categories.includes(category)) return;
        const cells = this.stats[key] || (this.stats[key] = {}), bucket = category + ':' + mode + ':' + band;
        if (!cells[bucket] && Object.keys(cells).length >= MAX_CELLS) {
            const oldest = Object.keys(cells).sort((a, b) => cells[a].last - cells[b].last)[0];
            delete cells[oldest];
        }
        const prior = cells[bucket], count = Math.min(120, (prior?.count || 0) + 1);
        const value = (prior?.temperatureChangeKPerHour || 0) + (slope - (prior?.temperatureChangeKPerHour || 0)) / count;
        cells[bucket] = {count, temperatureChangeKPerHour: value, last: now};
    }
    signatures() {return Object.fromEntries(this.settings.rooms.map(room => [room.key, room.signature]));}
    restore(saved, now) {
        if (!saved || !range(saved.savedAt, now - 30 * 86400000, now + 1000)) return;
        for (const room of this.settings.rooms) {
            if (saved.signatures?.[room.key] !== room.signature) continue;
            const cells = saved.stats?.[room.key];
            if (!cells || typeof cells !== 'object' || Array.isArray(cells) || Object.keys(cells).length > MAX_CELLS) continue;
            const checked = {};
            for (const [bucket, cell] of Object.entries(cells)) {
                const [category, mode, band, extra] = bucket.split(':');
                const validMode = this.settings.electric ? /^(?:no-request|unknown|mixed|EL[12])$/.test(mode)
                    : /^(?:no-request|unknown|mixed|HK[1-5])$/.test(mode);
                if (extra !== undefined || !categories.includes(category) || !validMode
                    || !/^-?\d+$/.test(band) || !range(Number(band), -35, 40) || Number(band) % 5 || !cell
                    || !Number.isInteger(cell.count) || !range(cell.count, 1, 120) || !range(cell.temperatureChangeKPerHour, -4, 4)
                    || !range(cell.last, now - 30 * 86400000, now + 1000)) continue;
                checked[bucket] = {count: cell.count, temperatureChangeKPerHour: cell.temperatureChangeKPerHour, last: cell.last};
            }
            this.stats[room.key] = checked;
        }
    }
    report(live, now) {
        return {schema: 1, savedAt: now, signatures: this.signatures(), stats: this.stats, issues: this.settings.issues,
            rooms: live.rooms.filter(room => room.influence).map(room => ({key: room.key, name: room.name, ...room.influence,
                windows: Object.values(this.stats[room.key] || {}).reduce((sum, cell) => sum + cell.count, 0)})),
            scope: 'Nur Beobachtung; elektrische Leistung, Pumpenanforderung und Kontaktstellung sind keine gemessene Raumwärme. Keine kausale Attribution, keine Steuerung.'};
    }
}
module.exports = {RoomInfluences, influenceSettings, roomOptions};
