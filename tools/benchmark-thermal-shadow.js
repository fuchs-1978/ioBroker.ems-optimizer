'use strict';

// Compare two local checkout roots without touching live data or actuators.
const assert = require('node:assert/strict');
const {performance} = require('node:perf_hooks');
const path = require('node:path');
const [beforeRoot, afterRoot] = process.argv.slice(2);
if (!beforeRoot || !afterRoot) throw new Error('Usage: node tools/benchmark-thermal-shadow.js BEFORE_CHECKOUT AFTER_CHECKOUT');
const before = require(path.resolve(beforeRoot, 'lib/thermal-shadow.js'));
const after = require(path.resolve(afterRoot, 'lib/thermal-shadow.js'));
const now = 1800000000000;
const rooms = Array.from({length: 20}, (_, i) => ({key: `HK${Math.floor(i / 4) + 1}.${i % 4}`,
    temp: 21 + i / 100, floor: 19, goal: 21, ceiling: 23}));
const initial = {now, compressor: false, electricW: 0, thermalW: 0, outside: 0, flow: 35, rooms};
const config = {...after.configDefault, planningElectricW: 2000, feedInCt: 8, maxSiteImportW: 6000,
    minRunMinutes: 30, minPauseMinutes: 30};
const slots = Array.from({length: 192}, (_, i) => ({ts: now + i * 900000, gridW: i % 20 < 8 ? 1000 : 0,
    outside: 0, flow: 35, cop: 3, priceCt: i % 20 < 8 ? 10 : 30, tariff: i % 20 < 8 ? 'low' : 'high',
    existingBatteryDischargeW: 0, existingBatterySocPct: 60}));
function execute(mod, mode) {
    const model = new mod.ThermalLearning();
    for (const room of rooms) model.rooms[room.key] = {loss: {count: 8, value: 0.006}, gain: {count: 8, value: 0.08}};
    model.currentMinutes = 180;
    return mod.optimize(slots, rooms, config, model, initial, mode);
}
for (const mode of ['price', 'comfort']) {
    const first = execute(before, mode), second = execute(after, mode);
    assert.ok(first.valid, first.reason);
    assert.deepEqual(first, second);
}
for (let i = 0; i < 2; i++) { execute(before, 'price'); execute(after, 'price'); }
const times = {before: [], after: []};
for (let i = 0; i < 7; i++) {
    for (const [name, mod] of (i % 2 ? [['after', after], ['before', before]] : [['before', before], ['after', after]])) {
        const start = performance.now();
        execute(mod, 'price'); execute(mod, 'comfort');
        times[name].push(performance.now() - start);
    }
}
const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
console.log(JSON.stringify({roomCount: rooms.length, slots: slots.length, identical: true,
    medianMsBefore: median(times.before), medianMsAfter: median(times.after), times}, null, 2));
