'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const {centralTopology, circuitMeterConfig} = require('../lib/heatpump-room-topology');
const {roomSnapshot, sources} = require('../lib/heatpump-setpoints');
const {roomList, ThermalLearning, ThermalShadow, configDefault} = require('../lib/thermal-shadow');
const {CircuitRoomLearning, roomSignals} = require('../lib/heatpump-room-learning');
const defaults = require('../io-package.json').native;
const now = 1800000000000;
const room = (name, id) => ({name, temperatureId: 'knx.0.' + id, humidityId: 'knx.0.' + id + 'rh', heatC: 21, ceilingC: 23, coolC: 24});
const link = (room, circuit, sharePct, extra = {}) => ({room, circuit, role: 'heat', sharePct, ...extra});
const config = () => ({...defaults, heatPumpCentralRoomsEnabled: true, heatPumpHk1Type: 'radiator', heatPumpHk2Type: 'floor',
    heatPumpHk1BaseC: 21, heatPumpHk1FloorC: 19, heatPumpHk2BaseC: 21, heatPumpHk2FloorC: 20,
    heatPumpCentralRooms: [room('Bad', 'bad'), room('Wohnen', 'wohnen')],
    heatPumpRoomAssignments: [link('Bad', 'HK1', 30, {valveId: 'knx.0.valve', roomHeatId: 'meter.0.bad'}),
        link('Bad', 'HK2', 70, {roomHeatId: 'meter.0.badFloor'}), link('Wohnen', 'HK1', 70)],
    thermalShadowCircuitMeters: [{circuit: 'HK1', thermalPowerId: 'meter.0.hk1'}, {circuit: 'HK2', thermalPowerId: 'meter.0.hk2'}]});
const states = values => id => Object.hasOwn(values, id) ? {val: values[id], ack: true, q: 0, ts: now} : null;
test('central physical room occurs once in model; WPM requires separate opt-in; shares sum per circuit', () => {
    const c = config(), topology = centralTopology(c);
    assert.ok(topology.valid, topology.reason);
    const get = states({'knx.0.bad': 21, 'knx.0.wohnen': 20});
    assert.equal(roomList(roomSnapshot(c, get, now, 120)), null);
    const rooms = roomList(roomSnapshot(c, get, now, 120, topology));
    assert.equal(rooms.length, 2);
    assert.deepEqual(rooms[0].circuits, ['HK1', 'HK2']);
    assert.equal(rooms[0].floor, 20);
    assert.equal(roomList(roomSnapshot({...c, heatPumpCentralRoomsUseForWpm: true}, get, now, 120)).length, 2);
    assert.equal(sources(c).filter(id => id === 'knx.0.bad').length, 1);
    assert.equal(sources(c).includes('knx.0.valve'), false);
    assert.equal(roomList(roomSnapshot(c, states({'knx.0.bad': 21}), now, 120, topology)), null);
});
test('invalid central assignments never silently fall back in WPM mode', () => {
    const c = config();
    for (const patch of [
        {heatPumpRoomAssignments: [...c.heatPumpRoomAssignments, link('Wohnen', 'HK2', 31)]},
        {heatPumpRoomAssignments: [...c.heatPumpRoomAssignments, link('Bad', 'HK1', 0)]},
        {heatPumpRoomAssignments: [link('Bad', 'HK1', 20), link('Wohnen', 'HK1', 70, {role: 'both'})]},
        {heatPumpCentralRooms: [room('Bad', 'bad'), room('Wohnen', 'bad')]},
        {heatPumpCentralRooms: [{...room('Bad', 'bad'), temperatureId: 'ems-optimizer.0.foo'}, room('Wohnen', 'wohnen')]}
    ]) {
        const native = {...c, ...patch, heatPumpCentralRoomsUseForWpm: true, heatPumpHk1RoomId: 'knx.0.old'};
        assert.equal(centralTopology(native).valid, false);
        assert.equal(roomSnapshot(native, states({'knx.0.old': 21}), now, 120).HK1.valid, false);
    }
});
test('optional meter configuration rejects repeated power sources and defaults to separate thermal lags', () => {
    const c = config(), t = centralTopology(c);
    const m = circuitMeterConfig(c, t);
    assert.equal(m.valid, true);
    assert.deepEqual(m.meters.map(x => x.responseMinutes), [15, 60]);
    assert.equal(circuitMeterConfig(c, t, ['meter.0.hk1']).valid, false);
    assert.equal(circuitMeterConfig({...c, thermalShadowCircuitMeters: [{circuit: 'HK1', thermalPowerId: 'meter.0.bad'}]}, t).valid, false);
});
test('measured and nominal shares, stale data and partial valves remain distinct', () => {
    const c = config(), t = centralTopology(c), m = circuitMeterConfig(c, t);
    const values = {'meter.0.hk1': 1000, 'meter.0.hk2': 2000, 'meter.0.bad': 300, 'meter.0.badFloor': 500, 'knx.0.valve': 40};
    const signals = roomSignals(t, m, states(values), now);
    assert.equal(signals[0].source, 'measured');
    assert.equal(signals[0].valvePct, 40);
    assert.equal(signals[2].heatW, 700);
    assert.equal(signals[2].source, 'nominal');
    assert.equal(roomSignals(t, m, states({...values, 'meter.0.bad': 900}), now)[2].source, 'inconsistent');
    assert.equal(roomSignals(t, m, states(values), now + 121000)[0].source, 'unknown');
    c.heatPumpRoomAssignments[0].roomHeatId = '';
    const tt = centralTopology(c), mm = circuitMeterConfig(c, tt);
    assert.equal(roomSignals(tt, mm, states(values), now)[0].heatW, null);
    assert.equal(roomSignals(tt, mm, states({...values, 'knx.0.valve': 0}), now)[0].heatW, 0);
});
test('isolated measured and nominal gains are not pooled; simultaneous heating does not learn independent gain', () => {
    const c = config(), t = centralTopology(c), r = t.rooms[0], key = r.key;
    const m = new CircuitRoomLearning(), loss = {[key]: {loss: {count: 3, value: 0.005}}};
    const model = (source, mixed, start = 0) => {
        for (let i = 0; i < 80; i++) {
            const row = {roomKey: key, key: key + '/HK1', responseMinutes: 1, source, heatW: 1000, circuitW: 2000};
            const other = {...row, key: key + '/HK2', heatW: mixed ? 1000 : 0};
            m.observe({now: now + (start + i) * 60000, compressor: true, spaceHeating: true, outside: 0,
                rooms: [{key, temp: 21 + i * 0.005, goal: 21}]}, [row, other], loss);
        }
    };
    model('measured', true);
    assert.equal(m.stats[key + '/HK1'].isolatedGain, undefined);
    m.gap(); model('measured', false, 100);
    assert.ok(m.stats[key + '/HK1'].isolatedGain.count >= 3);
    assert.equal(m.stats[key + '/HK1'].observedSharePct.value, 50);
    m.gap(); model('nominal', false, 200);
    assert.ok(m.stats[key + '/HK1'].nominalGain.count >= 3);
    assert.equal(m.stats[key + '/HK1'].observedSharePct.value, 50);
    const saved = {...m.summary(), configurationKey: 'key', calibrationAt: now};
    const restored = new CircuitRoomLearning();
    restored.restore(saved, 'key', now, t);
    assert.deepEqual(restored.stats, m.stats);
    assert.deepEqual(restored.live, []);
    const aggregate = new ThermalLearning();
    assert.equal(aggregate.restore({configurationKey: 'key', calibrationAt: now, rooms: loss, copBins: {}}, 'key', now), true);
});
test('runtime reads only unique optional sources and publishes diagnostics without device writes', async () => {
    const native = {...config(), heatPumpPresent: true, heatPumpPowerScope: 'total', heatPumpPowerId: 'meter.0.electric',
        heatPumpPowerUnit: 'W', heatPumpTemperatureMaxAgeS: 120};
    const c = {...configDefault, enabled: true, thermalPowerId: 'meter.0.thermal', compressorId: 'meter.0.compressor',
        spaceHeatingId: 'meter.0.heating', outsideId: 'meter.0.outside', flowId: 'meter.0.flow', planningElectricW: 2000,
        feedInCt: 8, maxSiteImportW: 6000};
    const local = new Map(), reads = [], writes = [];
    const foreign = states({'meter.0.thermal': 3000, 'meter.0.compressor': true, 'meter.0.heating': true, 'meter.0.outside': 5,
        'meter.0.flow': 35, 'meter.0.electric': 1000, 'knx.0.bad': 21, 'knx.0.wohnen': 20,
        'meter.0.hk1': 1000, 'meter.0.hk2': 2000, 'meter.0.bad': 300, 'meter.0.badFloor': 500, 'knx.0.valve': 40});
    const ns = 'ems-optimizer.0';
    local.set(ns + '.Debug.ThermalShadow.Config_JSON', {val: JSON.stringify(c)});
    const adapter = {namespace: ns, config: native, getCachedState: id => local.get(id) || foreign(id),
        queueCompatState: async (id, value) => {if (!local.has(id)) local.set(id, {val: value});},
        setCompatState: async (id, value) => {writes.push(id); local.set(id, {val: value});},
        getForeignStateAsync: async id => {reads.push(id); return foreign(id);},
        setTimeout: () => 1, clearTimeout() {}};
    const shadow = new ThermalShadow(adapter, {now: () => now});
    await shadow.initialize();
    shadow.stop();
    assert.equal(reads.length, 11);
    assert.equal(new Set(reads).size, reads.length);
    assert.ok(writes.every(id => id.startsWith(ns + '.Debug.ThermalShadow.')));
    const snapshot = JSON.parse(local.get(shadow.id('RoomCircuitLearning_JSON')).val);
    assert.equal(snapshot.observed, true);
    assert.equal(snapshot.links.length, 3);
    assert.equal(snapshot.links[0].roomTemperatureC, 21);
    assert.match(local.get(shadow.id('RoomCircuitStatus')).val, /gemessen: 2\/3/);
});
