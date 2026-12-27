'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {simpleEntry, simpleMigration} = require('../lib/heatpump-room-entry');
const {centralTopology} = require('../lib/heatpump-room-topology');
const {ExistingHeatingLearning, ExistingRoomModel, existingSettings} = require('../lib/heatpump-existing-learning');
const defaults = require('../io-package.json').native;
const start = 1800000000000;
const config = () => ({...defaults, heatPumpCentralRoomsEnabled: true, heatPumpRoomEntryMode: 'simple',
    heatPumpRoomLearningEnabled: true, heatPumpHk1Type: 'radiator', heatPumpHk2Type: 'floor',
    outsideTemperatureId: 'knx.0.outside', heatPumpSimpleRooms: [
        {name: 'Bad', temperatureId: 'knx.0.bad', humidityId: 'knx.0.rh', setpointId: 'knx.0.target',
            heatC: 21, ceilingC: 23, coolC: 24, circuitA: 'HK1', shareA: 40, demandAId: 'knx.0.request1',
            circuitB: 'HK2', shareB: 70, demandBId: 'knx.0.request2'},
        {name: 'Wohnen', temperatureId: 'knx.0.wohnen', heatC: 21, ceilingC: 23, coolC: 24,
            circuitA: 'HK1', shareA: 60, demandAId: 'knx.0.request3', circuitB: 'off', shareB: 0}]});
const read = (now, values) => id => Object.hasOwn(values, id) ? {val: values[id], ts: now, ack: true, q: 0} : null;
test('one row expands to two relationships (separate circuit shares), no control feedback inferred', () => {
    const native = config(), t = centralTopology(native);
    assert.ok(t.valid, t.reason);
    assert.equal(t.rooms.length, 2);
    assert.equal(t.links.length, 3);
    assert.equal(t.links[0].valveId, '');
    assert.equal(t.links[0].sharePct, 40);
    assert.equal(t.links[1].sharePct, 70);
    const settings = existingSettings(native, 'ems-optimizer.0');
    assert.equal(settings.ids.length, 7);
    assert.equal(settings.rooms[0].links[1].demandId, 'knx.0.request2');
    assert.equal(settings.rooms[0].links[1].type, 'floor');
    for (const patch of [{circuitB: 'HK1'}, {shareA: 41}, {demandBId: 'knx.0.request1'}, {setpointId: 'knx.0.bad'}]) {
        const c = config(); Object.assign(c.heatPumpSimpleRooms[0], patch);
        assert.equal(centralTopology(c).valid, false);
    }
});
test('migration preserves advanced setups and converts only simple heating-only legacy links', () => {
    const c = config(), t = centralTopology(c);
    const old = {...c, heatPumpRoomEntryMode: 'auto', heatPumpSimpleRooms: [],
        heatPumpCentralRooms: t.rooms.map(({key, label, ...r}) => r),
        heatPumpRoomAssignments: t.links.map(l => ({room: l.name, circuit: l.circuit, sharePct: l.sharePct, role: l.role}))};
    assert.equal(simpleEntry(old), false);
    const patch = simpleMigration(old);
    assert.ok(patch);
    assert.deepEqual(centralTopology({...old, ...patch}), t);
    old.heatPumpRoomAssignments[0].valveId = 'knx.0.realValve';
    assert.equal(simpleMigration(old), null);
    assert.equal(centralTopology(old).links[0].valveId, 'knx.0.realValve');
});
test('passive observation tracks room slopes separately by request mode, rejects gaps and stale data', () => {
    const settings = existingSettings(config()), model = new ExistingRoomModel(settings);
    const series = (offset, a, b, count) => {
        for (let i = 0; i <= count; i++) {
            const now = start + (offset + i) * 60000;
            model.observe(read(now, {'knx.0.outside': 5, 'knx.0.bad': 20 + i * 0.01,
                'knx.0.target': 21, 'knx.0.request1': a, 'knx.0.request2': b,
                'knx.0.wohnen': 20, 'knx.0.request3': 0}), now);
        }
    };
    series(0, 50, 0, 30);
    const key = settings.rooms[0].key;
    assert.equal(model.stats[key]['HK1:5'].temperatureChangeKPerHour.count, 1);
    assert.ok(Math.abs(model.stats[key]['HK1:5'].temperatureChangeKPerHour.value - 0.6) < 1e-8);
    assert.equal(model.stats[key]['HK1:5'].requestPct.HK1.value, 50);
    series(100, 50, 50, 60);
    assert.equal(model.stats[key]['mixed:5'].temperatureChangeKPerHour.count, 1);
    series(200, 0, 50, 60);
    assert.equal(model.stats[key]['HK2:5'].temperatureChangeKPerHour.count, 1);
    series(300, 120, 0, 60);
    assert.ok(model.stats[key]['unknown:5']);
    assert.equal(model.stats[key]['unknown:5'].requestPct, undefined);
    const old = model.stats[key]['HK1:5'].temperatureChangeKPerHour.count;
    model.observe(read(start, {'knx.0.bad': 21, 'knx.0.outside': 5}), start + 3600000);
    assert.equal(model.stats[key]['HK1:5'].temperatureChangeKPerHour.count, old);
    const restored = new ExistingRoomModel(settings);
    restored.restore({signature: settings.signature, savedAt: start, stats: model.stats}, start);
    assert.deepEqual(restored.stats, model.stats);
    assert.equal(restored.windows.size, 0);
});
test('runtime runs without a connected WP, reads each source once, writes only own diagnostics and stops', async () => {
    const ns = 'ems-optimizer.0', native = config(), states = new Map(), reads = [], writes = [];
    let timers = 0;
    const get = read(start, {'knx.0.outside': 5, 'knx.0.bad': 21, 'knx.0.wohnen': 20, 'knx.0.target': 21,
        'knx.0.request1': 40, 'knx.0.request2': 0, 'knx.0.request3': 20});
    const adapter = {namespace: ns, config: native, getCachedState: id => states.get(id),
        queueCompatState: async (id, value) => states.set(id, {val: value}),
        getForeignStateAsync: async id => {reads.push(id); return get(id);},
        setCompatState: async (id, value) => {writes.push(id); states.set(id, {val: value});},
        setTimeout: () => ++timers, clearTimeout() {}};
    const learner = new ExistingHeatingLearning(adapter, {now: () => start});
    await learner.initialize();
    learner.stop();
    assert.equal(reads.length, 7);
    assert.equal(new Set(reads).size, reads.length);
    assert.ok(writes.every(id => id.startsWith(ns + '.Debug.ExistingHeating.')));
    const output = JSON.parse(states.get(learner.id('Learning_JSON')).val);
    assert.equal(output.rooms[0].mode, 'HK1');
    assert.equal(output.rooms[0].links[0].demandPct, 40);
    assert.match(states.get(learner.id('Status')).val, /2\/2 Raumwerte/);
    await learner.tick();
    assert.equal(reads.length, 7);
});

test('byte encoding normalizes 0–255 before selecting modes and integrating request statistics', () => {
    const native = {...config(), heatPumpRoomLearningDemandScale: 'byte'};
    const settings = existingSettings(native), model = new ExistingRoomModel(settings);
    assert.equal(settings.demandMax, 255);
    const values = {'knx.0.outside': 5, 'knx.0.bad': 20, 'knx.0.target': 21, 'knx.0.request1': 12, 'knx.0.request2': 138,
        'knx.0.wohnen': 20, 'knx.0.request3': 255};
    let live;
    for (let i = 0; i <= 60; i++) {
        const now = start + i * 60000;
        live = model.observe(read(now, {...values, 'knx.0.bad': 20 + i * 0.01}), now);
    }
    const room = live.rooms[0], key = room.key;
    assert.equal(room.mode, 'HK2', '12 raw is below the 5 % threshold');
    assert.equal(room.links[1].demandRaw, 138);
    assert.ok(Math.abs(room.links[1].demandPct - 138 / 255 * 100) < 1e-10);
    assert.equal(live.rooms[1].links[0].demandPct, 100);
    assert.equal(model.stats[key]['HK2:5'].temperatureChangeKPerHour.count, 1);
    assert.ok(Math.abs(model.stats[key]['HK2:5'].requestPct.HK2.value - 138 / 255 * 100) < 1e-10);
    const now = start + 61 * 60000;
    for (const invalid of [-1, 256, '138', null]) {
        const sample = model.observe(read(now, {...values, 'knx.0.request2': invalid}), now);
        assert.equal(sample.rooms[0].links[1].demandPct, null);
        assert.equal(sample.rooms[0].mode, 'unknown');
    }
    const stale = model.observe(id => id === 'knx.0.request2' ? {val: 138, ts: now - 901000, ack: true, q: 0} : read(now, values)(id), now);
    assert.equal(stale.rooms[0].links[1].demandPct, null);
});

test('changing demand scale rejects prior aggregates, default percent is backward compatible', () => {
    const old = config(); delete old.heatPumpRoomLearningDemandScale;
    const percent = existingSettings(old);
    assert.equal(percent.signature, existingSettings(config()).signature);
    const bytes = existingSettings({...config(), heatPumpRoomLearningDemandScale: 'byte'});
    assert.notEqual(percent.signature, bytes.signature);
    const key = percent.rooms[0].key;
    const saved = {signature: percent.signature, savedAt: start, stats: {
        [key]: {'HK1:5': {temperatureChangeKPerHour: {count: 1, value: 0.2}, outsideC: {count: 1, value: 5}}}
    }};
    const current = new ExistingRoomModel(percent), changed = new ExistingRoomModel(bytes);
    current.restore(saved, start); changed.restore(saved, start);
    assert.deepEqual(current.stats, saved.stats);
    assert.deepEqual(changed.stats, {});
    assert.equal(existingSettings({...config(), heatPumpRoomLearningDemandScale: 'invalid'}), null);
});

test('advice learns repeated comparable room deviations, excludes special operation and never treats commands as measured flow', () => {
    const native = config();
    native.heatPumpLearningAdviceEnabled = true;
    native.heatPumpLearningSummerId = 'knx.0.summer';
    native.heatPumpLearningCircuitSources = [{circuit: 'HK1', pumpRequestId: 'knx.0.pump', boostId: 'knx.0.boost'}];
    native.heatPumpSimpleRooms[1].adviceExclude = true;
    const settings = existingSettings(native), model = new ExistingRoomModel(settings);
    assert.equal(settings.ids.length, 10);
    const values = {'knx.0.outside': 5, 'knx.0.bad': 22, 'knx.0.target': 21, 'knx.0.request1': 40,
        'knx.0.request2': 0, 'knx.0.wohnen': 20, 'knx.0.request3': 20,
        'knx.0.summer': false, 'knx.0.boost': false, 'knx.0.pump': true};
    let now = start, live;
    for (let i = 0; i < 6; i++) {
        for (let minute = 0; minute <= 30; minute++) {
            now += 60000; live = model.observe(read(now, values), now);
        }
    }
    const report = model.advice.report(live, live.context, now);
    assert.equal(report.rooms[0].windows, 6);
    assert.match(report.rooms[0].action, /Regler prüfen/);
    assert.equal(report.rooms[1].action, 'Nur beobachten');
    assert.match(report.circuits[0].action, /Keine Kurvenänderung/);
    assert.equal(report.circuits[0].pumpRequest.value, true);
    assert.equal(report.circuits[0].pumpFeedback, null);
    for (let minute = 0; minute <= 31; minute++) {
        now += 60000; live = model.observe(read(now, {...values, 'knx.0.boost': true}), now);
    }
    assert.equal(model.advice.report(live, live.context, now).rooms[0].windows, 6);
    assert.match(model.advice.report(live, live.context, now).rooms[0].action, /Sonderbetrieb/);
    now += 60000;
    const unknownValues = {...values}; delete unknownValues['knx.0.boost'];
    live = model.observe(read(now, unknownValues), now);
    const unknown = model.advice.report(live, live.context, now);
    assert.match(unknown.rooms[0].action, /Sonderbetriebszustand fehlt/);
    assert.equal(unknown.rooms[0].confidence, 'keine');
    assert.match(unknown.circuits[0].action, /Sonderbetriebszustand fehlt/);
    assert.equal(unknown.circuits[0].confidence, 'keine');
    const saved = model.advice.save(now);
    const next = new ExistingRoomModel(existingSettings({...native, heatPumpLearningAdvicePeriod: 'Geändert'}));
    next.advice.restore(saved, now);
    assert.equal(next.advice.baseline.period, 'Basis');
    assert.deepEqual(next.advice.stats, {});
    for (let i = 0; i < 3; i++) {
        for (let minute = 0; minute <= 30; minute++) {
            now += 60000; live = next.observe(read(now, {...values, 'knx.0.bad': 21.3}), now);
        }
    }
    const comparison = next.advice.report(live, live.context, now).rooms[0].comparison;
    assert.equal(comparison.beforeAbsoluteErrorK, 1);
    assert.equal(comparison.afterAbsoluteErrorK, 0.3);
    const invalid = existingSettings({...native, heatPumpLearningSummerId: 'knx.0.bad'});
    assert.ok(invalid.advice.error);
    assert.equal(invalid.ids.length, 7);
});

test('curve advice requires independent feedback, fresh flow and active parameters in isolated windows across rooms and weather bands', () => {
    const native = config();
    native.heatPumpLearningAdviceEnabled = true;
    native.heatPumpSimpleRooms[1].setpointId = 'knx.0.target2';
    native.heatPumpLearningCircuitSources = [{circuit: 'HK1', pumpFeedbackId: 'knx.0.feedback', flowId: 'knx.0.flow',
        slopeId: 'knx.0.slope', levelId: 'knx.0.level'}];
    const model = new ExistingRoomModel(existingSettings(native));
    let now = start, live;
    const values = {'knx.0.bad': 20, 'knx.0.target': 21, 'knx.0.request1': 90, 'knx.0.request2': 0,
        'knx.0.wohnen': 20, 'knx.0.target2': 21, 'knx.0.request3': 90, 'knx.0.feedback': true,
        'knx.0.flow': 35, 'knx.0.slope': 0.5, 'knx.0.level': 2};
    for (const outside of [0, 5]) {
        for (let i = 0; i < 3; i++) {
            for (let minute = 0; minute <= 30; minute++) {
                now += 60000; live = model.observe(read(now, {...values, 'knx.0.outside': outside}), now);
            }
        }
    }
    const report = model.advice.report(live, live.context, now);
    assert.match(report.circuits[0].action, /Versorgung\/Niveau prüfen/);
    now += 60000;
    live = model.observe(read(now, {...values, 'knx.0.outside': 5, 'knx.0.slope': 0.7}), now);
    assert.doesNotMatch(model.advice.report(live, live.context, now).circuits[0].action, /Versorgung\/Niveau prüfen/);
    now += 60000;
    live = model.observe(id => id === 'knx.0.feedback' ? {val: true, ack: true, ts: now - 700000} : read(now, {...values, 'knx.0.outside': 5})(id), now);
    assert.match(model.advice.report(live, live.context, now).circuits[0].action, /Keine Kurvenänderung/);
});

test('without pump feedback, repeated isolated observations with a pump command yield only an indirect circuit hint', () => {
    const native = config();
    native.heatPumpLearningAdviceEnabled = true;
    native.heatPumpSimpleRooms[1].setpointId = 'knx.0.target2';
    native.heatPumpLearningCircuitSources = [{circuit: 'HK1', pumpRequestId: 'knx.0.pump'}];
    const model = new ExistingRoomModel(existingSettings(native));
    let now = start, live;
    for (const outside of [0, 5]) {
        for (let i = 0; i < 3; i++) {
            for (let minute = 0; minute <= 30; minute++) {
                now += 60000; live = model.observe(read(now, {'knx.0.outside': outside, 'knx.0.bad': 20, 'knx.0.target': 21,
                    'knx.0.request1': 90, 'knx.0.request2': 0, 'knx.0.wohnen': 20, 'knx.0.target2': 21,
                    'knx.0.request3': 90, 'knx.0.pump': true}), now);
            }
        }
    }
    const circuit = model.advice.report(live, live.context, now).circuits[0];
    assert.match(circuit.indirect, /Indiz: mehrere Räume zu kalt/);
    assert.match(circuit.action, /Keine Kurvenänderung/);
    assert.equal(circuit.windows, 0);
    assert.equal(circuit.indirectWindows, 12);
});
