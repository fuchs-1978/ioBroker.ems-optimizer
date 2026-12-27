'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const {ThermalShadow, ThermalLearning, settings, selectedSettings, forecast, optimize, configDefault, roomList} = require('../lib/thermal-shadow');

const now = 1800000000000;
const config = {...configDefault, enabled: true, thermalPowerId: 'meter.0.thermal', compressorId: 'meter.0.compressor',
    spaceHeatingId: 'meter.0.heating', outsideId: 'meter.0.outside', flowId: 'meter.0.flow', planningElectricW: 2000,
    feedInCt: 8, maxSiteImportW: 6000, minRunMinutes: 30, minPauseMinutes: 30};
const rooms = [{key: 'HK1.0', temp: 21, floor: 20, goal: 21, ceiling: 22.5}];
const initial = {now, compressor: false, electricW: 0, thermalW: 0, outside: 0, flow: 35, rooms};
function model() {
    const m = new ThermalLearning();
    m.rooms['HK1.0'] = {loss: {count: 8, value: 0.006}, gain: {count: 8, value: 0.08}};
    m.cop['0:35'] = {count: 10, value: 3};
    m.currentMinutes = 180;
    return m;
}
function slots(count = 16) {
    return Array.from({length: count}, (_, i) => ({ts: now + i * 900000, gridW: i < 8 ? 1000 : 0,
        outside: 0, flow: 35, cop: 3, priceCt: i < 8 ? 10 : 30, tariff: i < 8 ? 'low' : 'high',
        existingBatteryDischargeW: i < 8 ? 0 : 1000, existingBatterySocPct: 60 - i}));
}
test('configuration is opt-in and rejects duplicate/own/unbounded sources', () => {
    assert.deepEqual(settings(JSON.stringify(configDefault), 'ems-optimizer.0'), {enabled: false});
    assert.ok(settings(JSON.stringify(config), 'ems-optimizer.0').enabled);
    for (const patch of [{feedInCt: null}, {planningElectricW: 0}, {compressorId: config.thermalPowerId},
        {outsideId: 'ems-optimizer.0.fake'}, {minimumModulation: 0}, {minRunMinutes: 17}, {maxSiteImportW: 0}])
        assert.equal(settings(JSON.stringify({...config, ...patch}), 'ems-optimizer.0'), null);
});
test('room snapshot is all-or-nothing for participating heating circuits', () => {
    assert.equal(roomList({HK1: {valid: false}, HK2: {valid: true, values: rooms}}), null);
    assert.equal(roomList({KK1: {valid: true, values: rooms}}), null);
    assert.equal(roomList({HK1: {valid: true, values: rooms}})[0].circuit, 'HK1');
});
test('forecast matches timestamp, requires verified price/COP and uses existing battery plan only once', () => {
    const ss = slots();
    const values = {'Plan.Valid': true, 'Plan.LastUpdate': now, 'Forecast.LastUpdate': now, 'Plan.BatteryForecastValid': true,
        'Plan.GridPower_48h_JSON': JSON.stringify(ss.map(s => ({timestamp: s.ts, valueW: s.gridW}))),
        'Plan.BatteryPower_48h_JSON': JSON.stringify(ss.map(s => ({timestamp: s.ts, valueW: -s.existingBatteryDischargeW}))),
        'Plan.BatterySoC_48h_JSON': JSON.stringify(ss.map(s => ({timestamp: s.ts, value_pct: s.existingBatterySocPct}))),
        'Forecast.GridFee_48h_JSON': JSON.stringify(ss.map(s => ({timestamp: s.ts, level: s.tariff}))),
        'Forecast.Weather_48h_JSON': JSON.stringify(ss.map(s => ({timestamp: s.ts, temperatureC: s.outside}))),
        'Forecast.TotalPrice_48h_JSON': JSON.stringify(ss.map(s => ({timestamp: s.ts, valid: true, value_ct_kWh: s.priceCt})))};
    const read = key => values[key];
    const fc = forecast(read, now, config, initial, model());
    assert.equal(fc.valid, true);
    assert.equal(fc.slots.length, 16);
    assert.equal(fc.slots[8].gridW, 0);
    assert.equal(fc.slots[8].existingBatteryDischargeW, 1000);
    const plan = optimize(fc.slots, rooms, config, model(), initial);
    assert.equal(plan.valid, true);
    assert.equal(plan.highTariff.existingBatteryDischarge_kWh, 2);
    for (const s of plan.slots) assert.equal(s.site_W, s.originalSite_W + s.additionalWp_W);
    values['Forecast.TotalPrice_48h_JSON'] = JSON.stringify([{timestamp: now, valid: false, value_ct_kWh: null}]);
    assert.equal(forecast(read, now, config, initial, model()).valid, false);
    values['Plan.LastUpdate'] = now - 21 * 60000;
    assert.equal(forecast(read, now, config, initial, model()).valid, false);
});
test('model uncalibrated or insufficient headroom never publishes feasible trajectory', () => {
    assert.equal(optimize(slots(), rooms, config, new ThermalLearning(), initial).valid, false);
    const need = [{...rooms[0], temp: 20.01}];
    assert.equal(optimize(slots().map(s => ({...s, gridW: 7000})), need, config, model(), initial).valid, false);
});
test('modulation trajectory is bounded, respects comfort and full minimum runs', () => {
    const m = model(), result = optimize(slots(48), rooms, config, m, initial);
    assert.equal(result.valid, true);
    assert.equal(result.slots.length, 48);
    let running = false, duration = 100;
    for (const s of result.slots) {
        const on = s.additionalWp_W > 0;
        if (on !== running) { assert.ok(duration >= 2); duration = 0; running = on; }
        duration++;
        assert.ok(s.additionalWp_W === 0 || s.additionalWp_W >= config.planningElectricW * config.minimumModulation);
        assert.ok(s.room_C[0] >= 20 && s.room_C[0] <= 22.5);
        assert.ok(s.site_W <= config.maxSiteImportW);
    }
    assert.ok(!running || duration >= 2);
});
test('learning uses consecutive observations, does not bridge outages or restore session starts', () => {
    const m = new ThermalLearning();
    const s = {...initial, compressor: true, spaceHeating: true, electricW: 1000, thermalW: 3000};
    m.observe(s);
    m.observe({...s, now: now + 60000});
    assert.equal(m.summary().measuredIntervalCOP, 3);
    const energy = m.electricKWh;
    m.observe({...s, now: now + 10 * 60000});
    assert.equal(m.electricKWh, energy);
    m.observe({...s, now: now + 11 * 60000, compressor: false, spaceHeating: false});
    m.observe({...s, now: now + 12 * 60000});
    assert.equal(m.starts, 1);
    const saved = {...model().summary(), configurationKey: 'key', calibrationAt: now};
    const restored = new ThermalLearning();
    assert.equal(restored.restore(saved, 'key', now), true);
    assert.equal(restored.starts, 0);
    assert.equal(restored.estimateCop(0, 35), 3);
    assert.equal(restored.restore(saved, 'wrong', now), false);
    assert.equal(restored.restore({...saved, copBins: {'0:35': {count: 10, value: 100}}}, 'key', now), false);
});
test('default runtime creates only own diagnostic states and does not read or write foreign devices', async () => {
    const states = new Map(), writes = [];
    let timers = 0;
    const a = {namespace: 'ems-optimizer.0', config: {},
        getCachedState: id => states.get(id),
        queueCompatState: async (id, value) => { states.set(id, {val: value}); },
        setCompatState: async (id, value) => { writes.push(id); states.set(id, {val: value}); },
        getForeignStateAsync: async () => { throw Error('disabled shadow should not read'); },
        setTimeout: () => ++timers, clearTimeout: () => {}};
    const shadow = new ThermalShadow(a, {now: () => now});
    await shadow.initialize();
    shadow.stop();
    assert.equal(timers, 0);
    assert.ok(writes.every(id => id.startsWith('ems-optimizer.0.Debug.ThermalShadow.')));
    assert.equal(JSON.parse(states.get(shadow.id('Plan_48h_JSON')).val).valid, false);
    assert.match(states.get(shadow.id('Status')).val, /Aus/);
});

test('empirical room responses are learned from separate heating and idle windows', () => {
    const m = new ThermalLearning();
    let t = 21, at = now;
    const observe = on => m.observe({now: at, rooms: [{...rooms[0], temp: t}], compressor: on, spaceHeating: on,
        outside: 0, flow: 35, electricW: on ? 1000 : 0, thermalW: on ? 3000 : 0});
    observe(false);
    for (let k = 0; k < 60; k++) { at += 60000; t -= 0.006 * t / 60; observe(false); }
    assert.ok(m.rooms['HK1.0'].loss.count >= 3);
    assert.ok(Math.abs(m.rooms['HK1.0'].loss.value - 0.006) < 0.0001);
    at += 60000; observe(true);
    for (let k = 0; k < 60; k++) { at += 60000; t += (0.08 * 3 - 0.006 * t) / 60; observe(true); }
    assert.ok(m.rooms['HK1.0'].gain.count >= 3);
    assert.ok(Math.abs(m.rooms['HK1.0'].gain.value - 0.08) < 0.001);
    assert.equal(m.estimateCop(0, 35), 3);
    const previous = m.thermalKWh;
    at += 60000;
    m.observe({now: at, rooms: [{...rooms[0], temp: t}], compressor: true, spaceHeating: true,
        outside: 0, flow: 35, electricW: 1000, thermalW: 50000});
    assert.equal(m.thermalKWh, previous);
    assert.equal(m.rejectedPowerIntervals, 1);
});


test('Admin opt-in preserves legacy settings unless explicitly selected and does not fall back on invalid values', () => {
    const namespace = 'ems-optimizer.0';
    const legacy = JSON.stringify(config);
    assert.deepEqual(selectedSettings({}, legacy, namespace), settings(legacy, namespace));
    const native = Object.fromEntries(Object.entries(config).map(([key, val]) =>
        ['thermalShadow' + key[0].toUpperCase() + key.slice(1), val]));
    native.thermalShadowUseAdmin = true;
    assert.deepEqual(selectedSettings(native, '{}', namespace), settings(legacy, namespace));
    assert.deepEqual(selectedSettings({...native, thermalShadowEnabled: false}, legacy, namespace), {enabled: false});
    assert.equal(selectedSettings({...native, thermalShadowFeedInCt: -1}, legacy, namespace), null);
    assert.equal(selectedSettings({...native, thermalShadowMinRunMinutes: 17}, legacy, namespace), null);
    assert.equal(selectedSettings({...native, thermalShadowThermalPowerId: 'ems-optimizer.0.fake'}, legacy, namespace), null);
});

test('COP chooses nearest qualified bin with stable insertion-order ties', () => {
    const m = new ThermalLearning();
    m.cop = {'-5:35': {count: 5, value: 2}, '5:35': {count: 10, value: 3}, '0:35': {count: 4, value: 4}};
    assert.equal(m.estimateCop(0, 35), 2);
    assert.equal(m.estimateCop(8, 35), 3);
    assert.equal(m.estimateCop(20, 50), null);
});
