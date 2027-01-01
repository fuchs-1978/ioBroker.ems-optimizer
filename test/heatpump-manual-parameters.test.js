'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const {manualSettings, ManualHeatingParameters, withoutRegulatorParameters} = require('../lib/heatpump-manual-parameters');
const now = 1800000000000;
const settings = {signature: 'existing', rooms: [{key: 'room', name: 'Bad', temperatureId: 'knx.0.temp',
    links: [{circuit: 'HK1'}, {circuit: 'HK2'}]}]};
const native = () => ({heatPumpSimpleRooms: [{temperatureId: 'knx.0.temp', circuitA: 'HK1', circuitB: 'HK2'}]});
const evidence = {phase: 'steady', mode: 'HK1', goal: 21, band: 5, deviation: -0.5, slope: 0.2, request: 80};

test('no manual defaults; zero is distinct from missing, PI max ranges and decimal comma supported', () => {
    const c = native();
    assert.deepEqual(manualSettings(c, settings).snapshot, {rooms: {}, circuits: {}, issues: []});
    Object.assign(c.heatPumpSimpleRooms[0], {regulatorModeA: 'piContinuous', regulatorPbKA: '12,7', regulatorTiMinA: '0',
        regulatorModeB: 'piPwm', regulatorPbKB: '1', regulatorTiMinB: '255', regulatorPwmMinB: '255'});
    c.heatPumpLearningCurveSettings = [{circuit: 'HK1', slope: '0', levelK: '-1,5', minFlowC: '', maxFlowC: '60', heatingLimitC: '20'}];
    const result = manualSettings(c, settings).snapshot;
    assert.deepEqual(result.issues, []);
    assert.equal(result.rooms.room.links.HK1.tiMin, 0);
    assert.equal(result.rooms.room.links.HK1.pbK, 12.7);
    assert.equal(result.rooms.room.links.HK1.pwmMin, null);
    assert.equal(result.rooms.room.links.HK2.pwmMin, 255);
    assert.equal(result.circuits.HK1.slope, 0);
    assert.equal(result.circuits.HK1.levelK, -1.5);
    assert.equal(result.circuits.HK1.minFlowC, null);
});
test('invalid inputs never invent a value or alter topology, and duplicate curves cannot qualify evidence', () => {
    const c = native(), row = c.heatPumpSimpleRooms[0];
    Object.assign(row, {regulatorModeA: 'piContinuous', regulatorPbKA: '50', regulatorTiMinA: '-1', regulatorPwmMinA: '10'});
    c.heatPumpLearningCurveSettings = [{circuit: 'HK1', minFlowC: '60', maxFlowC: '40'}, {circuit: 'HK1', slope: '1.2'}, {circuit: 'HK5', slope: '1'}];
    const set = manualSettings(c, settings), snapshot = set.snapshot;
    assert.equal(snapshot.rooms.room.links.HK1.pbK, null);
    assert.equal(snapshot.rooms.room.links.HK1.tiMin, null);
    assert.equal(snapshot.rooms.room.links.HK1.valid, false);
    assert.equal(snapshot.circuits.HK1.valid, false);
    assert.ok(snapshot.issues.length >= 5);
    const learner = new ManualHeatingParameters(set);
    learner.initialize(now);
    assert.equal(learner.comparable(settings.rooms[0], null), false);
    learner.sample(settings.rooms[0], evidence, now);
    assert.deepEqual(learner.current.stats, {});
    assert.deepEqual(withoutRegulatorParameters(c.heatPumpSimpleRooms), native().heatPumpSimpleRooms);
});
test('manual curve is never substituted for live measurement; observed discrepancy suppresses parameter evidence', () => {
    const c = native();
    c.heatPumpLearningCurveSettings = [{circuit: 'HK1', slope: '1.2', levelK: '0'}];
    const learner = new ManualHeatingParameters(manualSettings(c, settings));
    learner.initialize(now);
    assert.equal(learner.comparable(settings.rooms[0], null), true);
    assert.equal(learner.comparable(settings.rooms[0], {circuits: {HK1: {slope: 1.2, level: 0}}}), true);
    const ctx = {circuits: {HK1: {slope: 1.4, level: 0}}};
    assert.equal(learner.comparable(settings.rooms[0], ctx), false);
    assert.equal(learner.report(ctx, now).mismatches.length, 1);
    learner.sample(settings.rooms[0], evidence, now);
    const saved = learner.report(null, now);
    const next = new ManualHeatingParameters(manualSettings(c, settings));
    next.initialize(now + 60000, saved);
    assert.deepEqual(next.current.stats, learner.current.stats, 'curve-only evidence survives a restart');
});
test('changing the recorded settings archives only three previous epochs and separates old windows', () => {
    const c = native();
    let prior;
    for (let i = 0; i < 6; i++) {
        c.heatPumpLearningCurveSettings = [{circuit: 'HK1', slope: String(1 + i / 10)}];
        const learner = new ManualHeatingParameters(manualSettings(c, settings));
        const start = now + i * 60000;
        learner.initialize(start, prior);
        assert.deepEqual(learner.current.stats, {});
        learner.sample(settings.rooms[0], evidence, start);
        prior = learner.report(null, start);
    }
    assert.equal(prior.history.length, 3);
    assert.equal(prior.history[2].snapshot.circuits.HK1.slope, 1.4);
    assert.equal(prior.current.snapshot.circuits.HK1.slope, 1.5);
    assert.equal(prior.history[2].endedAt, prior.current.since);
});

test('actuator PWM is per circuit and independent of continuous room PI settings', () => {
    const c = native();
    Object.assign(c.heatPumpSimpleRooms[0], {regulatorModeA: 'piContinuous', regulatorPbKA: '5', regulatorTiMinA: '150'});
    const before = manualSettings(c, settings);
    c.heatPumpHk1ActuatorPwmMin = '';
    c.heatPumpHk2ActuatorPwmMin = '';
    c.heatPumpHk3ActuatorPwmMin = '30'; // unused, not inferred
    assert.deepEqual(manualSettings(c, settings), before);
    c.heatPumpHk1ActuatorPwmMin = '10';
    c.heatPumpHk2ActuatorPwmMin = '30';
    const after = manualSettings(c, settings);
    assert.deepEqual(after.snapshot.actuators, {HK1: {pwmMin: 10, valid: true}, HK2: {pwmMin: 30, valid: true}});
    assert.deepEqual(after.snapshot.issues, []);
    assert.equal(after.snapshot.rooms.room.links.HK1.pwmMin, null);
    assert.notEqual(after.signature, before.signature);
    const old = new ManualHeatingParameters(before);
    old.initialize(now);
    old.sample(settings.rooms[0], evidence, now);
    const next = new ManualHeatingParameters(after);
    next.initialize(now + 60000, old.report(null, now));
    assert.deepEqual(next.current.stats, {});
    assert.equal(next.history.length, 1);
    next.sample(settings.rooms[0], evidence, now + 60000);
    assert.match(next.report(null, now + 60000).summary, /2 Aktor-PWM-Zyklen/);
    const restarted = new ManualHeatingParameters(after);
    restarted.initialize(now + 120000, next.report(null, now + 60000));
    assert.deepEqual(restarted.current.stats, next.current.stats);
});

test('actuator-only evidence uses linked rooms and rejects invalid cycle values', () => {
    const c = native();
    c.heatPumpHk1ActuatorPwmMin = '0,17';
    const set = manualSettings(c, settings);
    assert.deepEqual(set.linkedRooms, ['room']);
    assert.equal(set.snapshot.actuators.HK1.pwmMin, 0.17);
    const learner = new ManualHeatingParameters(set);
    learner.initialize(now);
    learner.sample(settings.rooms[0], evidence, now);
    assert.ok(Object.keys(learner.current.stats.room).length);
    for (const value of ['0', '-1', '999', 'bad', '0.001']) {
        c.heatPumpHk1ActuatorPwmMin = value;
        const invalid = new ManualHeatingParameters(manualSettings(c, settings));
        invalid.initialize(now);
        assert.equal(invalid.current.snapshot.actuators.HK1.valid, false);
        assert.equal(invalid.current.snapshot.actuators.HK1.pwmMin, null);
        invalid.sample(settings.rooms[0], evidence, now);
        assert.deepEqual(invalid.current.stats, {});
    }
});
