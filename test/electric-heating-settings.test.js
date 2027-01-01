'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {electricSettings} = require('../lib/electric-heating-settings');
const {ExistingHeatingLearning, ExistingRoomModel, existingSettings} = require('../lib/heatpump-existing-learning');
const {centralTopology} = require('../lib/heatpump-room-topology');
const {roomOptions} = require('../lib/heatpump-room-influences');
const defaults = require('../io-package.json').native;
const start = 1800000000000;
const config = () => ({...defaults, heatPumpCentralRoomsEnabled: true, heatPumpRoomEntryMode: 'simple',
    heatPumpRoomLearningEnabled: true, heatPumpHk1Type: 'radiator', outsideTemperatureId: 'knx.0.outside',
    heatPumpSimpleRooms: [{name: 'Hydraulic', temperatureId: 'knx.0.hydTemp', setpointId: 'knx.0.hydTarget',
        heatC: 21, ceilingC: 23, coolC: 24, circuitA: 'HK1', shareA: 100, demandAId: 'knx.0.hydRequest'}],
    electricHeatingLearningEnabled: true, electricHeatingDemandScale: 'byte',
    electricHeatingRooms: [{name: 'Electric', temperatureId: 'knx.0.eTemp', setpointId: 'knx.0.eTarget',
        radiatorDemandId: 'knx.0.eRadiator', floorDemandId: 'knx.0.eFloor', radiatorPwmMin: '15', floorPwmMin: '15',
        thermalWindowId: 'knx.0.window'}]});
const states = {'knx.0.outside': 5, 'knx.0.eTemp': 20, 'knx.0.eTarget': 21, 'knx.0.eRadiator': 102, 'knx.0.eFloor': 0, 'knx.0.window': false};
const read = (now, values) => id => Object.hasOwn(values, id) ? {val: values[id], ts: now, ack: true, q: 0} : null;

test('electric emitters do not change central topology, hydraulic learning signatures, or WPM sources', () => {
    const c = config(), off = {...c, electricHeatingLearningEnabled: false, electricHeatingRooms: []};
    assert.deepEqual(centralTopology(c), centralTopology(off));
    assert.deepEqual(existingSettings(c), existingSettings(off));
    const {sources} = require('../lib/heatpump-setpoints');
    assert.deepEqual(sources(c), sources(off));
    const e = electricSettings(c);
    assert.equal(e.advice, null);
    assert.deepEqual(e.rooms[0].links.map(l => [l.circuit, l.type, l.energySource]), [['EL1', 'radiator', 'electric'], ['EL2', 'floor', 'electric']]);
    assert.deepEqual(e.rooms[0].links.map(l => l.sharePct), [undefined, undefined]);
    assert.deepEqual(e.manualParameters.snapshot.circuits, {});
    assert.equal(e.manualParameters.snapshot.rooms[e.rooms[0].key].links.EL1.actuatorPwmMin, 15);
    assert.ok(roomOptions(c).some(r => r.value === 'knx.0.eTemp'));
    assert.equal(electricSettings(off), null);
    assert.ok(electricSettings({...c, heatPumpCentralRoomsEnabled: false, heatPumpRoomLearningEnabled: false, heatPumpSimpleRooms: []}));
});
test('electric input validation rejects duplicate sensors, ambiguous demands, malformed configuration and impossible cycle', () => {
    for (const patch of [{temperatureId: 'knx.0.hydTemp'}, {radiatorDemandId: 'knx.0.eFloor'}, {radiatorDemandId: '', floorDemandId: ''},
        {temperatureId: 'ems-optimizer.0.fake'}, {setpointId: 'knx.0.outside'}]) {
        const c = config();
        Object.assign(c.electricHeatingRooms[0], patch);
        assert.equal(electricSettings(c), null);
        assert.ok(existingSettings(c));
    }
    const c = config();
    c.electricHeatingRooms[0].floorPwmMin = '-2';
    assert.ok(electricSettings(c).manualParameters.snapshot.issues.length);
});
test('independent model learns electric demand/temperature windows, retains state and never invents measured heat power', () => {
    const e = electricSettings(config()), model = new ExistingRoomModel(e), key = e.rooms[0].key;
    model.parameters.initialize(start);
    let live;
    for (let i = 0; i <= 30; i++) live = model.observe(read(start + i * 60000,
        {...states, 'knx.0.eTemp': 20 + i / 100}), start + i * 60000);
    assert.equal(live.rooms[0].mode, 'EL1');
    assert.equal(live.rooms[0].links[0].demandPct, 40);
    assert.equal(live.rooms[0].links[0].energySource, 'electric');
    assert.ok(!Object.hasOwn(live.rooms[0].links[0], 'powerW'));
    assert.equal(model.stats[key]['EL1:5'].temperatureChangeKPerHour.count, 1);
    assert.equal(model.stats[key]['EL1:5'].requestPct.EL1.value, 40);
    const saved = {signature: e.signature, savedAt: start + 30 * 60000, stats: model.stats, setpointTransitions: model.setpoints.save()};
    const restored = new ExistingRoomModel(e);
    restored.restore(saved, start + 31 * 60000);
    assert.deepEqual(restored.stats, model.stats);
    assert.match(model.parameters.report(null, start + 30 * 60000).summary, /2 Aktor-PWM-Zyklen/);
    const c = config();
    c.electricHeatingRooms[0].radiatorPwmMin = '10';
    const changed = electricSettings(c);
    assert.equal(changed.signature, e.signature);
    assert.notEqual(changed.manualParameters.signature, e.manualParameters.signature);
});
test('electric observer publishes only separate read-only states; no advice/curve output and no foreign writes', async () => {
    const c = config(); c.heatPumpLearningAdviceEnabled = true;
    const cache = new Map(), writes = [], reads = [], ns = 'ems-optimizer.0';
    const adapter = {namespace: ns, config: c, getCachedState: id => cache.get(id),
        queueCompatState: async (id, value, common) => {assert.equal(common.write, false); cache.set(id, {val: value});},
        getForeignStateAsync: async id => {reads.push(id); return read(start, states)(id);},
        setCompatState: async (id, value) => {writes.push(id); cache.set(id, {val: value});},
        setTimeout: () => 1, clearTimeout() {}};
    const learner = new ExistingHeatingLearning(adapter, {now: () => start, electric: true});
    await learner.initialize(); learner.stop();
    assert.ok(writes.length);
    assert.ok(writes.every(id => id.startsWith(ns + '.Debug.ElectricHeating.')));
    assert.ok(!writes.some(id => /Advice|CircuitSummary/.test(id)));
    assert.ok(!reads.some(id => id.includes('hyd')));
    const output = JSON.parse(cache.get(learner.id('Learning_JSON')).val);
    assert.equal(output.rooms[0].mode, 'EL1');
    assert.match(cache.get(learner.id('Status')).val, /1\/1 Raumwerte/);
    assert.equal(JSON.parse(cache.get(learner.id('Forecast_JSON')).val).report.rooms.length, 1);
});

test('electric room device assignment does not become an unknown hydraulic source and duplicate power is not attributed twice', () => {
    const c = config();
    c.devicePrograms = [{name: 'Dryer', thermalRoomId: 'knx.0.eTemp', powerObject: 'meter.0.power', powerUnit: 'W'}];
    assert.deepEqual(existingSettings(c).influences.issues, []);
    assert.ok(electricSettings(c).influences.sources.includes('meter.0.power'));
    c.devicePrograms.push({name: 'Other', thermalRoomId: 'knx.0.hydTemp', powerObject: 'meter.0.power', powerUnit: 'W'});
    assert.ok(existingSettings(c).influences.issues.length);
    assert.ok(electricSettings(c).influences.issues.length);
    assert.ok(!electricSettings(c).influences.sources.includes('meter.0.power'));
});
