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
    const forecast = JSON.parse(states.get(learner.id('Forecast_JSON')).val);
    assert.equal(forecast.report.rooms.length, 2);
    assert.equal(forecast.report.validation.length, 4);
    assert.ok(states.get(learner.id('ForecastSummary')).val.length > 0);
    assert.match(states.get(learner.id('ForecastQuality')).val, /0 geprüft/);
    const params = JSON.parse(states.get(learner.id('ParameterSettings_JSON')).val);
    assert.deepEqual(params.current.snapshot.rooms, {});
    assert.deepEqual(params.current.snapshot.circuits, {});
    assert.ok(states.get(learner.id('ParameterSettingsSummary')).val.includes('0 Reglerzuordnungen'));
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
    now += 60000;
    live = model.observe(read(now, {...values, 'knx.0.outside': 5, 'knx.0.target': 22}), now);
    const transitioning = model.advice.report(live, live.context, now).circuits[0];
    assert.equal(transitioning.transitioningRooms, 1);
    assert.doesNotMatch(transitioning.action, /Versorgung\/Niveau prüfen/);
    assert.equal(transitioning.confidence, 'keine');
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

test('Beta 24 room assignments use stable temperature IDs and the existing power units', () => {
    const {roomOptions} = require('../lib/heatpump-room-influences');
    const native = config();
    native.devicePrograms = [{name: 'Dryer', thermalRoomId: 'knx.0.bad', powerObject: 'plug.0.dryer', powerUnit: 'mW'},
        {name: 'Dishwasher', thermalRoomId: 'knx.0.wohnen', powerObject: 'plug.0.dishwasher', powerUnit: 'kW'}];
    assert.deepEqual(roomOptions(native).map(x => x.value), ['', 'knx.0.bad', 'knx.0.wohnen']);
    const settings = existingSettings(native);
    assert.equal(settings.signature, existingSettings(config()).signature, 'base learning remains compatible');
    assert.equal(new Set(settings.ids).size, settings.ids.length);
    assert.ok(settings.ids.includes('plug.0.dryer'));
    native.heatPumpSimpleRooms[0].name = 'Renamed';
    assert.equal(roomOptions(native)[1].label, 'Renamed');
    assert.equal(roomOptions(native)[1].value, 'knx.0.bad');
    const model = new ExistingRoomModel(settings);
    const live = model.observe(read(start, {'knx.0.outside': 5, 'knx.0.bad': 22, 'knx.0.target': 21, 'knx.0.request1': 0,
        'knx.0.request2': 0, 'knx.0.wohnen': 20, 'knx.0.request3': 0, 'plug.0.dryer': 420000, 'plug.0.dishwasher': 1.2}), start);
    assert.equal(live.rooms[0].influence.devices[0].powerW, 420);
    assert.equal(live.rooms[1].influence.devices[0].powerW, 1200);
    assert.equal(live.rooms[0].influence.category, 'appliance');
    assert.equal(live.rooms[1].influence.category, 'appliance');
});

test('room influences separate appliance, after-run, unknown and clean windows from recommendations', () => {
    const native = config();
    native.heatPumpLearningAdviceEnabled = true;
    native.devicePrograms = [{name: 'Dryer', thermalRoomId: 'knx.0.bad', powerObject: 'plug.0.dryer', powerUnit: 'mW'}];
    const model = new ExistingRoomModel(existingSettings(native));
    const key = model.settings.rooms[0].key;
    let now = start, live;
    const feed = (power, n) => {
        for (let i = 0; i < n; i++) {
            now += 60000;
            const values = {'knx.0.outside': 5, 'knx.0.bad': 22, 'knx.0.target': 21, 'knx.0.request1': 40,
                'knx.0.request2': 0, 'knx.0.wohnen': 20, 'knx.0.request3': 0};
            if (power !== undefined) values['plug.0.dryer'] = power;
            live = model.observe(read(now, values), now);
        }
    };
    feed(400000, 62);
    assert.equal(live.rooms[0].influence.category, 'appliance');
    assert.equal(model.stats[key]['HK1:5'].temperatureChangeKPerHour.count, 2);
    assert.equal(model.influences.stats[key]['appliance:HK1:5'].count, 2);
    assert.equal(model.advice.stats[key], undefined);
    feed(0, 31);
    assert.equal(live.rooms[0].influence.category, 'after-run');
    assert.equal(model.influences.stats[key]['after-run:HK1:5'].count, 1);
    feed(0, 61);
    assert.equal(live.rooms[0].influence.category, 'clear');
    assert.equal(model.advice.stats[key], undefined, 'transition window cannot be treated as clean');
    feed(0, 31);
    assert.equal(model.advice.stats[key]['["HK1",5,21]'].count, 1);
    feed(undefined, 31);
    assert.equal(live.rooms[0].influence.category, 'unknown');
    assert.equal(model.advice.stats[key]['["HK1",5,21]'].count, 1);
    assert.equal(model.influences.stats[key]['unknown:HK1:5'].count, 1);
    feed(0, 1);
    assert.equal(live.rooms[0].influence.category, 'unknown');
    const saved = model.influences.report(live, now);
    const next = new ExistingRoomModel(existingSettings(native));
    next.influences.restore(saved, now);
    assert.deepEqual(next.influences.stats, model.influences.stats);
});

test('room window and indirect pump context are read-only and fail closed for recommendations', () => {
    const native = config();
    native.heatPumpLearningAdviceEnabled = true;
    native.heatPumpLearningCircuitSources = [{circuit: 'HK1', pumpRequestId: 'knx.0.pump'}];
    Object.assign(native.heatPumpSimpleRooms[0], {thermalWindowId: 'knx.0.window', thermalWindowOpenWhenFalse: true, thermalIndirectCircuit: 'HK1'});
    const model = new ExistingRoomModel(existingSettings(native));
    const values = {'knx.0.outside': 5, 'knx.0.bad': 22, 'knx.0.target': 21, 'knx.0.request1': 40,
        'knx.0.request2': 0, 'knx.0.wohnen': 20, 'knx.0.request3': 0, 'knx.0.pump': true, 'knx.0.window': true};
    let live = model.observe(read(start, values), start);
    assert.equal(live.rooms[0].influence.category, 'indirect');
    assert.equal(live.rooms[0].influence.indirect[0].source, 'request');
    live = model.observe(read(start + 60000, {...values, 'knx.0.window': false}), start + 60000);
    assert.equal(live.rooms[0].influence.window.open, true);
    assert.equal(live.rooms[0].influence.category, 'mixed');
    delete values['knx.0.pump'];
    live = model.observe(read(start + 120000, values), start + 120000);
    assert.equal(live.rooms[0].influence.category, 'unknown');
    assert.equal(live.rooms[1].influence, undefined);
});

test('influence configuration does not silently count invalid or duplicate power readings as quiet', () => {
    const native = config();
    native.devicePrograms = [{name: 'Dryer', thermalRoomId: 'knx.0.bad', powerObject: 'plug.0.shared', powerUnit: 'W'},
        {name: 'Dishwasher', thermalRoomId: 'knx.0.wohnen', powerObject: 'plug.0.shared', powerUnit: 'W'}];
    const settings = existingSettings(native), model = new ExistingRoomModel(settings);
    assert.equal(settings.ids.includes('plug.0.shared'), false);
    assert.equal(settings.influences.issues.length, 2);
    const live = model.observe(read(start, {'knx.0.outside': 5, 'knx.0.bad': 20, 'knx.0.wohnen': 20, 'plug.0.shared': 0}), start);
    assert.equal(live.rooms[0].influence.category, 'unknown');
    assert.equal(live.rooms[1].influence.category, 'unknown');
});

test('Beta 23 learning survives upgrade; only affected recommendation history is invalidated', () => {
    const native = config();
    native.heatPumpLearningAdviceEnabled = true;
    native.heatPumpSimpleRooms[1].setpointId = 'knx.0.target2';
    const before = new ExistingRoomModel(existingSettings(native));
    const values = {'knx.0.outside': 5, 'knx.0.bad': 22, 'knx.0.target': 21, 'knx.0.request1': 40,
        'knx.0.request2': 0, 'knx.0.wohnen': 20, 'knx.0.target2': 21, 'knx.0.request3': 40};
    let now = start;
    for (let i = 0; i < 62; i++) {now += 60000; before.observe(read(now, values), now);}
    const [a, b] = before.settings.rooms.map(r => r.key);
    const savedAdvice = before.advice.save(now); delete savedAdvice.influenceKeys;
    assert.ok(savedAdvice.stats[a]); assert.ok(savedAdvice.stats[b]);
    const savedBase = {signature: before.settings.signature, savedAt: now, stats: before.stats};
    native.devicePrograms = [{name: 'Dryer', thermalRoomId: 'knx.0.bad', powerObject: 'plug.0.dryer', powerUnit: 'W'}];
    const next = new ExistingRoomModel(existingSettings(native));
    next.restore(savedBase, now); next.advice.restore(savedAdvice, now);
    assert.deepEqual(next.stats, before.stats);
    assert.equal(next.advice.stats[a], undefined);
    assert.deepEqual(next.advice.stats[b], savedAdvice.stats[b]);
});

test('Beta 27 separates a lowered setpoint from excess heat, even with earlier same-target evidence', () => {
    const native = config();
    native.heatPumpLearningAdviceEnabled = true;
    native.heatPumpSimpleRooms[1].setpointId = 'knx.0.target2';
    const model = new ExistingRoomModel(existingSettings(native));
    const key = model.settings.rooms[0].key;
    let now = start, live;
    const feed = (target, temp, count, request = 0) => {
        for (let i = 0; i < count; i++) {
            now += 60000; live = model.observe(read(now, {'knx.0.outside': 5, 'knx.0.bad': temp - i * 0.002,
                'knx.0.target': target, 'knx.0.request1': request, 'knx.0.request2': 0,
                'knx.0.wohnen': 21, 'knx.0.target2': 21, 'knx.0.request3': 0}), now);
        }
    };
    feed(18, 20, 6 * 61);
    const cell = '["no-request",5,18]';
    assert.equal(model.advice.stats[key][cell].count, 6);
    assert.match(model.advice.report(live, live.context, now).rooms[0].action, /Fremdwärme/);
    const before = model.stats[key]['no-request:5'].temperatureChangeKPerHour.count;
    feed(21, 21, 1, 80);
    feed(18, 21, 122);
    assert.equal(live.rooms[0].setpointTransition.direction, 'lowering');
    assert.equal(live.rooms[0].setpointTransition.minimumMinutes, 240);
    const report = model.advice.report(live, live.context, now).rooms[0];
    assert.match(report.action, /Sollwertabsenkung: Abkühlung beobachten/);
    assert.equal(report.confidence, 'keine');
    assert.equal(report.comparison, null);
    assert.equal(model.advice.stats[key][cell].count, 6, 'existing evidence is not polluted by cooldown');
    assert.equal(model.stats[key]['no-request:5'].temperatureChangeKPerHour.count, before + 2);
    assert.equal(model.setpoints.stats[key]['lowering:no-request:5'].count, 2);
    assert.ok(model.setpoints.stats[key]['lowering:no-request:5'].value < 0);
    feed(18, 18.2, 119); // 240 minutes after the lower setpoint
    assert.equal(live.rooms[0].setpointTransition, undefined);
    assert.equal(model.advice.stats[key][cell].count, 6, 'window crossing the guard boundary is discarded');
    assert.equal(model.advice.report(live, live.context, now).rooms[0].windows, 0, 'old evidence alone cannot trigger an immediate recommendation');
    assert.equal(live.rooms[1].setpointTransition, undefined);
    feed(18, 18.2, 61);
    assert.equal(model.advice.stats[key][cell].count, 7);
});

test('setpoint guards distinguish radiator and floor/mixed timing, survive gaps and restart, and have a bounded timeout', () => {
    const native = config(), settings = existingSettings({...native, heatPumpSimpleRooms: [
        native.heatPumpSimpleRooms[0], {...native.heatPumpSimpleRooms[1], setpointId: 'knx.0.target2'}]});
    let model = new ExistingRoomModel(settings), now = start;
    const feed = (elapsed, target, target2, t = 20) => {
        now += elapsed * 60000;
        return model.observe(read(now, {'knx.0.outside': 5, 'knx.0.bad': t, 'knx.0.target': target,
            'knx.0.request1': 40, 'knx.0.request2': 0, 'knx.0.wohnen': t, 'knx.0.target2': target2, 'knx.0.request3': 40}), now);
    };
    feed(0, 19, 19);
    let live = feed(1, 21, 21);
    assert.equal(live.rooms[0].setpointTransition.direction, 'raising');
    assert.equal(live.rooms[1].setpointTransition.emitter, 'radiator');
    assert.equal(live.rooms[1].setpointTransition.minimumMinutes, 90);
    const started = live.rooms[0].setpointTransition.startedAt;
    const saved = {signature: settings.signature, savedAt: now, stats: model.stats, setpointTransitions: model.setpoints.save()};
    model = new ExistingRoomModel(settings);
    model.restore(JSON.parse(JSON.stringify(saved)), now);
    model.gap();
    live = feed(90, 21, 21, 21);
    assert.equal(live.rooms[0].setpointTransition.startedAt, started);
    assert.equal(live.rooms[1].setpointTransition, undefined);
    live = feed(150, 21, 21, 20);
    assert.ok(live.rooms[0].setpointTransition, 'minimum elapsed but not near setpoint');
    live = feed(480, 21, 21, 20);
    assert.equal(live.rooms[0].setpointTransition, undefined, 'fixed upper bound prevents permanent suppression');
});

test('a recent KNX change at upgrade is guarded even when the previous target is unknown', () => {
    const settings = existingSettings(config()), model = new ExistingRoomModel(settings);
    const key = settings.rooms[0].key;
    model.restore({signature: settings.signature, savedAt: start, stats: {}, rooms: [{key, targetC: 18}]}, start);
    const now = start + 60000;
    const values = read(now, {'knx.0.outside': 5, 'knx.0.bad': 20, 'knx.0.target': 18,
        'knx.0.request1': 0, 'knx.0.request2': 0, 'knx.0.wohnen': 20, 'knx.0.request3': 0});
    const live = model.observe(id => id === 'knx.0.target' ? {...values(id), lc: now - 60 * 60000} : values(id), now);
    assert.equal(live.rooms[0].setpointTransition.direction, 'unknown');
    assert.equal(live.rooms[0].setpointTransition.ageMinutes, 60);
    assert.equal(live.rooms[0].setpointTransition.fromC, null);
});

test('Beta 26 evidence migrates to historical archive, not qualified recommendations; raw learning survives', () => {
    const native = config(); native.heatPumpLearningAdviceEnabled = true;
    const settings = existingSettings(native), old = new ExistingRoomModel(settings);
    const key = settings.rooms[0].key;
    let now = start, live;
    const values = {'knx.0.outside': 5, 'knx.0.bad': 22, 'knx.0.target': 21, 'knx.0.request1': 40,
        'knx.0.request2': 0, 'knx.0.wohnen': 20, 'knx.0.request3': 0};
    for (let i = 0; i < 6 * 31; i++) {now += 60000; live = old.observe(read(now, values), now);}
    assert.match(old.advice.report(live, live.context, now).rooms[0].action, /Regler prüfen/);
    const legacy = old.advice.save(now);
    delete legacy.transitionPolicy; delete legacy.legacy;
    const next = new ExistingRoomModel(settings);
    next.restore({signature: settings.signature, savedAt: now, stats: old.stats}, now);
    next.advice.restore(legacy, now);
    assert.deepEqual(next.stats, old.stats);
    assert.deepEqual(next.advice.stats, {});
    assert.deepEqual(next.advice.legacy.stats, old.advice.stats);
    assert.equal(next.advice.report(live, live.context, now).rooms[0].legacyWindows, 6);
    assert.equal(next.advice.report(live, live.context, now).rooms[0].confidence, 'keine');
    const again = new ExistingRoomModel(settings);
    again.advice.restore(next.advice.save(now), now);
    assert.deepEqual(again.advice.legacy.stats, old.advice.stats);
    assert.equal(again.advice.stats[key], undefined);
});

test('Beta 28 records clean stable-request forecast samples without modifying existing learning', () => {
    const settings = existingSettings(config()), model = new ExistingRoomModel(settings);
    const key = settings.rooms[0].key;
    const run = (offset, goal, demand) => {
        for (let i = 0; i <= 30; i++) {
            const now = start + (offset + i) * 60000;
            model.observe(read(now, {'knx.0.outside': 5, 'knx.0.bad': 20 + i * 0.01,
                'knx.0.target': goal, 'knx.0.request1': demand(i), 'knx.0.request2': 0,
                'knx.0.wohnen': 20, 'knx.0.request3': 0}), now);
        }
    };
    run(0, 21, () => 40);
    assert.equal(model.forecast.samples[key].length, 1);
    assert.equal(model.forecast.samples[key][0].phase, 'steady');
    run(31, 21, i => i < 15 ? 40 : 80);
    assert.equal(model.forecast.samples[key].length, 1);
    assert.equal(model.stats[key]['HK1:5'].temperatureChangeKPerHour.count, 2);
    run(62, 22, () => 80);
    assert.equal(model.forecast.samples[key].length, 2);
    assert.equal(model.forecast.samples[key][1].phase, 'raising');
    assert.equal(model.forecast.samples[key][1].from, 21);
});


test('Beta 29 keeps prior models compatible, records newly measured windows only with documented settings', () => {
    const native = config(), base = existingSettings(native);
    Object.assign(native.heatPumpSimpleRooms[0], {regulatorModeA: 'piContinuous', regulatorPbKA: '5,0', regulatorTiMinA: '150',
        regulatorModeB: 'piPwm', regulatorPbKB: '5', regulatorTiMinB: '240', regulatorPwmMinB: '15'});
    native.heatPumpLearningCurveSettings = [{circuit: 'HK1', slope: '1,2', levelK: '0', minFlowC: '40', maxFlowC: '60', heatingLimitC: '20'}];
    const settings = existingSettings(native);
    assert.equal(settings.signature, base.signature);
    assert.equal(settings.advice?.signature, base.advice?.signature);
    const model = new ExistingRoomModel(settings), old = new ExistingRoomModel(base);
    assert.equal(model.forecast.signature, old.forecast.signature);
    model.parameters.initialize(start);
    const key = settings.rooms[0].key;
    assert.equal(model.parameters.current.snapshot.rooms[key].links.HK1.pbK, 5);
    assert.equal(model.parameters.current.snapshot.rooms[key].links.HK2.tiMin, 240);
    assert.equal(model.parameters.current.snapshot.circuits.HK1.levelK, 0);
    for (let i = 0; i <= 30; i++) {
        const now = start + i * 60000;
        model.observe(read(now, {'knx.0.outside': 5, 'knx.0.bad': 20 + i * 0.01,
            'knx.0.target': 21, 'knx.0.request1': 40, 'knx.0.request2': 0, 'knx.0.wohnen': 20, 'knx.0.request3': 0}), now);
    }
    const saved = model.parameters.report(null, start + 30 * 60000);
    assert.equal(Object.values(saved.current.stats[key])[0].count, 1);
    assert.equal(model.stats[key]['HK1:5'].temperatureChangeKPerHour.count, 1);
    // Re-entering the same value using a decimal point is not a new experiment.
    native.heatPumpSimpleRooms[0].regulatorPbKA = '5.0';
    const restarted = new ExistingRoomModel(existingSettings(native));
    restarted.parameters.initialize(start + 31 * 60000, saved);
    assert.equal(restarted.parameters.current.since, start);
    assert.deepEqual(restarted.parameters.current.stats, saved.current.stats);
    // A changed PI parameter creates a new dated epoch without altering the raw learner.
    native.heatPumpSimpleRooms[0].regulatorTiMinA = '160';
    const changed = new ExistingRoomModel(existingSettings(native));
    const at = start + 32 * 60000;
    changed.parameters.initialize(at, saved);
    assert.equal(changed.parameters.current.since, at);
    assert.deepEqual(changed.parameters.current.stats, {});
    assert.equal(changed.parameters.history.length, 1);
    assert.equal(changed.parameters.history[0].snapshot.rooms[key].links.HK1.tiMin, 150);
    assert.equal(changed.parameters.current.snapshot.rooms[key].links.HK1.tiMin, 160);
    assert.equal(changed.settings.signature, base.signature);
});

test('building diagnosis publishes only own read-only states and is cleared when disabled', async () => {
    const native = config(), states = new Map(), writes = [];
    Object.assign(native, {heatPumpBuildingPhysicsEnabled: true,
        heatPumpBuildingPhysicsRooms: [{roomId: 'knx.0.bad', areaM2: '11'}],
        heatPumpBuildingPhysicsSurfaces: [{roomId: 'knx.0.bad', kind: 'floor', areaM2: '8', uValue: '0.2'}]});
    const get = read(start, {'knx.0.outside': 5, 'knx.0.bad': 21, 'knx.0.wohnen': 20, 'knx.0.target': 21,
        'knx.0.request1': 0, 'knx.0.request2': 0, 'knx.0.request3': 0});
    const adapter = {namespace: 'ems-optimizer.0', config: native, getCachedState: id => states.get(id),
        queueCompatState: async (id, value, common) => states.set(id, {val: value, common}),
        getForeignStateAsync: async id => get(id),
        setCompatState: async (id, value) => {writes.push(id); states.set(id, {...states.get(id), val: value});},
        setTimeout: () => 1, clearTimeout() {}};
    const learner = new ExistingHeatingLearning(adapter, {now: () => start});
    await learner.initialize();
    learner.stop();
    const id = learner.id('BuildingPhysics_JSON'), summary = learner.id('BuildingPhysicsSummary');
    const report = JSON.parse(states.get(id).val);
    assert.equal(report.rooms[0].knownTransmissionWPerK, 1.6);
    assert.equal(report.rooms[0].knownTransmissionW, 25.6);
    assert.equal(report.rooms[0].scenarioKPerHour, null);
    assert.equal(states.get(id).common.write, false);
    assert.equal(states.get(summary).common.write, false);
    assert.ok(writes.every(k => k.startsWith('ems-optimizer.0.Debug.ExistingHeating.')));
    const previous = {...native};
    adapter.config = {...native, heatPumpBuildingPhysicsEnabled: false};
    const off = new ExistingHeatingLearning(adapter, {now: () => start});
    await off.initialize();
    off.stop();
    assert.equal(states.get(id).val, '{}');
    assert.equal(states.get(summary).val, 'Aus');
    assert.deepEqual(adapter.config.heatPumpBuildingPhysicsRooms, previous.heatPumpBuildingPhysicsRooms);
});
