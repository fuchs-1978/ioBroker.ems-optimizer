'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {buildingSettings, buildingReport} = require('../lib/heatpump-building-physics');
const {existingSettings, ExistingRoomModel} = require('../lib/heatpump-existing-learning');
const defaults = require('../io-package.json').native;
const roomA = 'knx.0.room_a', roomB = 'knx.0.room_b';
const start = 1800000000000;
const settings = {rooms: [{key: 'a', name: 'Room A', temperatureId: roomA}, {key: 'b', name: 'Room B', temperatureId: roomB}]};
const cfg = () => ({...defaults, heatPumpBuildingPhysicsEnabled: true,
    heatPumpBuildingPhysicsRooms: [{roomId: roomA, areaM2: '20,5', capacityKWhK: '1', complete: true}],
    heatPumpBuildingPhysicsSurfaces: [{roomId: roomA, kind: 'floor', areaM2: '10', uValue: '0,2'},
        {roomId: roomA, kind: 'window', direction: 's', areaM2: '2', uValue: '1'}],
    heatPumpBuildingPhysicsCouplings: [{roomId: roomA, neighborId: roomB, hWPerK: '15'}]});
const live = () => ({outsideC: 0, rooms: [{key: 'a', valid: true, temperatureC: 20, mode: 'no-request'},
    {key: 'b', valid: true, temperatureC: 22, mode: 'no-request'}]});

test('default is off, and enabling only adds a read-only diagnostic', () => {
    assert.equal(buildingSettings(defaults, settings), null);
    assert.equal(buildingSettings(cfg(), {...settings, electric: true}), null);
    const parsed = buildingSettings(cfg(), settings);
    const report = buildingReport(parsed, live(), {}, start), a = report.rooms[0], b = report.rooms[1];
    assert.equal(a.areaM2, 20.5);
    assert.equal(a.knownTransmissionWPerK, 4);
    assert.equal(a.knownTransmissionW, 80);
    assert.equal(a.knownNeighborExchangeW, 30);
    assert.equal(b.knownNeighborExchangeW, -30);
    assert.deepEqual(a.solarDirections, ['S']);
    assert.equal(a.scenarioKPerHour, -0.05);
    assert.equal(b.scenarioKPerHour, null);
});

test('partial surfaces and unknown coupling never imply a zero loss or complete balance', () => {
    const native = cfg();
    native.heatPumpBuildingPhysicsSurfaces[1].uValue = '';
    native.heatPumpBuildingPhysicsCouplings[0].hWPerK = '';
    const report = buildingReport(buildingSettings(native, settings), live(), {}, start);
    const room = report.rooms[0];
    assert.equal(room.knownTransmissionWPerK, 2);
    assert.equal(room.knownNeighborExchangeW, null);
    assert.equal(room.complete, false);
    assert.equal(room.scenarioKPerHour, null);
    assert.match(report.summary, /Teilwert/);
});
test('invalid input, duplicate connections, and unknown rooms are isolated from the primary model', () => {
    const native = cfg();
    native.heatPumpBuildingPhysicsSurfaces.push({roomId: 'other.0.room', kind: 'wall'});
    native.heatPumpBuildingPhysicsCouplings.push({roomId: roomB, neighborId: roomA, hWPerK: 100});
    native.heatPumpBuildingPhysicsRooms.push({roomId: roomA, areaM2: 300});
    const parsed = buildingSettings(native, settings);
    assert.equal(parsed.issues.length, 3);
    const room = buildingReport(parsed, live(), {}, start).rooms[0];
    assert.equal(room.knownNeighborExchangeW, 30);
    assert.equal(room.scenarioKPerHour, null);
});

test('fresh neighboring temperatures and qualified no-demand windows; no scenario during demand', () => {
    const parsed = buildingSettings(cfg(), settings);
    const current = live();
    const sample = {at: start, phase: 'steady', mode: 'no-request', temp: 20, outside: 0, slope: -0.1};
    const samples = {a: [sample, {...sample, at: start - 3600000}, {...sample, at: start - 7200000},
        {...sample, slope: 3, mode: 'HK1'}, {...sample, slope: 3, outside: 10}, {...sample, slope: 3, phase: 'raising'}]};
    const room = buildingReport(parsed, current, samples, start).rooms[0];
    assert.equal(room.observedWindows, 3);
    assert.equal(room.observedNoRequestKPerHour, -0.1);
    assert.equal(room.differenceKPerHour, -0.05);
    current.rooms[0].mode = 'HK1';
    assert.equal(buildingReport(parsed, current, samples, start).rooms[0].scenarioKPerHour, null);
    current.rooms[0].mode = 'no-request';
    current.rooms[1].valid = false;
    assert.equal(buildingReport(parsed, current, samples, start).rooms[0].scenarioKPerHour, null);
});

test('geometry toggles do not invalidate existing learned signatures or introduce sensor reads', () => {
    const native = {...cfg(), heatPumpCentralRoomsEnabled: true, heatPumpRoomEntryMode: 'simple',
        heatPumpRoomLearningEnabled: true, heatPumpHk1Type: 'radiator', outsideTemperatureId: 'knx.0.outside',
        heatPumpSimpleRooms: [{name: 'Room A', temperatureId: roomA, heatC: 21, ceilingC: 23, coolC: 24,
            circuitA: 'HK1', shareA: 50, demandAId: 'knx.0.req_a'}, {name: 'Room B', temperatureId: roomB,
            heatC: 21, ceilingC: 23, coolC: 24, circuitA: 'HK1', shareA: 50, demandAId: 'knx.0.req_b'}]};
    const off = existingSettings({...native, heatPumpBuildingPhysicsEnabled: false});
    const on = existingSettings(native);
    assert.ok(off && on);
    assert.deepEqual(off.ids, on.ids);
    assert.equal(off.signature, on.signature);
    assert.equal(new ExistingRoomModel(off).forecast.signature, new ExistingRoomModel(on).forecast.signature);
});
