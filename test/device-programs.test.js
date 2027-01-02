'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {learnProfile, planProgram, programAnnouncement, startDevicePrograms} = require('../lib/device-programs');

test('disabled rows clear the appliance forecast without reading or controlling devices', async () => {
    const writes = [];
    startDevicePrograms({config: {devicePrograms: [{mode: 'off'}]},
        async getObjectViewAsync() { return {rows: []}; },
        async setObjectNotExistsAsync() {},
        async setStateAsync(id, val) { writes.push([id, JSON.parse(val)]); },
        log: {warn: message => assert.fail(message)}});
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(writes[0][0], 'Plan.Appliances_48h_JSON');
    assert.deepEqual(writes[0][1].devices, []);
    assert.ok(writes[0][1].series.every(slot => slot.valueW === 0));
});

test('selects the cheapest covered slot and reports the marginal grid cost', () => {
    const grid = [{timestamp: 0, valueW: 0}, {timestamp: 900000, valueW: -500}];
    const prices = grid.map(({timestamp}) => ({timestamp, valid: true, value_ct_kWh: 40}));
    const result = planProgram([1000], grid, prices, 0, 1800000);
    assert.equal(result.plannedStartAt, 900000);
    assert.equal(result.estimatedGridCost_EUR, 0.05);
    assert.equal(result.estimatedSavings_EUR, 0.05);
    assert.equal(planProgram([], grid, prices, 0, 1800000), null);
    assert.equal(planProgram([1000], grid, prices, 0, 899999), null);
});

test('learns quarter-hour loads from a run starting off the grid and rejects gaps', () => {
    const start = 12345;
    const samples = Array.from({length: 20}, (_, i) => ({ts: start + i * 60000, val: 600}));
    const learned = learnProfile(samples, start, start + 1200000);
    assert.equal(learned.energyKWh, 0.2);
    assert.deepEqual(learned.watts, [600, 200]);
    assert.equal(learnProfile(samples.filter((_, i) => i !== 6), start, start + 1200000), null);
});

test('announcement is stable per release and describes estimated savings', () => {
    const now = Date.parse('2026-11-16T19:00:00Z');
    const plan = {plannedStartAt: now + 3600000, estimatedSavings_EUR: 0.18};
    const first = programAnnouncement('Geschirrspüler', plan, 'release-1', 'eco', now);
    assert.match(first.text, /21:00 Uhr.*18 Cent/);
    assert.equal(first.id, programAnnouncement('Geschirrspüler', {...plan, plannedStartAt: now},
        'release-1', 'eco', now).id);
    assert.notEqual(first.id, programAnnouncement('Geschirrspüler', plan, 'release-2', 'eco', now).id);
    assert.doesNotMatch(programAnnouncement('Geschirrspüler', {...plan, estimatedSavings_EUR: null},
        'release-1', 'eco', now).text, /Cent/);
});

test('normalizes milliwatts and kilowatts before learning', () => {
    const start = 12345;
    const series = val => Array.from({length: 15}, (_, i) => ({ts: start + i * 60000, val}));
    const expected = learnProfile(series(600), start, start + 900000);
    assert.deepEqual(learnProfile(series(600000), start, start + 900000, 'mW'), expected);
    assert.deepEqual(learnProfile(series(0.6), start, start + 900000, 'kW'), expected);
});

test('disabled configuration clears per-row and removed-row ECharts JSON on restart', async () => {
    const writes = new Map();
    startDevicePrograms({namespace: 'ems-optimizer.0', config: {devicePrograms: [{mode: 'off'}]},
        async getObjectViewAsync() { return {rows: []}; },
        async getStatesAsync() { return {'ems-optimizer.0.Chart.DeviceProgram2_48h_json_chart': {val: '[{"ts":1,"val":100}]'}}; },
        async setObjectNotExistsAsync() {},
        async setStateAsync(id, val) { writes.set(id, JSON.parse(val)); },
        log: {warn: message => assert.fail(message)}});
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(writes.get('Chart.DeviceProgram1_48h_json_chart'), []);
    assert.deepEqual(writes.get('Chart.DeviceProgram2_48h_json_chart'), []);
});

function migrationFixture({newer = false, writeFailure = false, typeFailure = false} = {}) {
    const prefix = 'Devices.Programs.9', target = prefix + '.Status_JSON';
    const announcement = prefix + '.Announcement', namespace = 'ems-optimizer.0';
    const old = {val: JSON.stringify({identity: 'old', startAttempt: {attempts: 2}, run: {start: 10}}),
        ts: 42, lc: 41, ack: true, q: 0};
    const announcementValue = {val: '{"id":"existing","text":"Bitte warten"}', ack: true, ts: 43};
    const newerValue = {val: '{"identity":"old","startAttempt":{"attempts":3}}', ack: true, ts: 44};
    const legacyObject = {type: 'state', common: {name: 'Appliance program status', type: 'string',
        role: 'json', read: true, write: false}, native: {}};
    const states = new Map([[prefix, old], [announcement, announcementValue]]);
    const objects = new Map([[prefix, legacyObject], [announcement, legacyObject]]);
    if (newer) {states.set(target, newerValue); objects.set(target, legacyObject);}
    const warnings = [], operations = [];
    const adapter = {namespace, config: {devicePrograms: []}, log: {warn: value => warnings.push(value)},
        async getObjectViewAsync() {return {rows: [...objects].filter(([, object]) => object.type === 'state')
            .map(([id, value]) => ({id: namespace + '.' + id, value}))};},
        async getStateAsync(id) {return states.get(id) ?? null;},
        async setObjectNotExistsAsync(id, object) {if (!objects.has(id)) objects.set(id, object);},
        async setObjectAsync(id, object) {
            if (typeFailure) throw new Error('channel write failed');
            operations.push(['object', id]); objects.set(id, object);
        },
        async delStateAsync(id) {operations.push(['delete', id]); states.delete(id);},
        async setStateAsync(id, value, ack) {
            if (id === target && writeFailure) throw new Error('migration copy failed');
            operations.push(['write', id]);
            states.set(id, typeof value === 'string' ? {val: value, ack} : value);
        },
        async getStatesAsync() {return {};}
    };
    return {adapter, prefix, target, announcement, old, newerValue, announcementValue, states, objects,
        warnings, operations, async start() {startDevicePrograms(adapter); await new Promise(resolve => setImmediate(resolve));}};
}

test('disabled and removed appliance rows migrate only the obsolete leaf and retain the announcement and timestamps', async () => {
    const h = migrationFixture();
    await h.start();
    assert.deepEqual(h.warnings, []);
    assert.deepEqual(h.states.get(h.target), h.old);
    assert.equal(h.objects.get(h.prefix).type, 'channel');
    assert.equal(h.objects.get(h.target).type, 'state');
    assert.equal(h.states.has(h.prefix), false);
    assert.equal(h.states.get(h.announcement), h.announcementValue);
    assert.deepEqual(h.operations.slice(0, 3), [['write', h.target], ['delete', h.prefix], ['object', h.prefix]]);
    h.operations.length = 0;
    await h.start();
    assert.ok(!h.operations.some(([, id]) => id === h.prefix || id === h.target || id === h.announcement));
});

test('migration respects newer canonical status from an interrupted migration or rollback', async () => {
    const h = migrationFixture({newer: true});
    await h.start();
    assert.deepEqual(h.warnings, []);
    assert.equal(h.states.get(h.target), h.newerValue);
    assert.equal(h.states.get(h.announcement), h.announcementValue);
    assert.equal(h.objects.get(h.prefix).type, 'channel');
    assert.ok(!h.operations.some(([action, id]) => action === 'write' && id === h.target));
});

test('migration never removes the obsolete status when copying fails', async () => {
    const h = migrationFixture({writeFailure: true});
    await h.start();
    assert.match(h.warnings[0], /migration copy failed/);
    assert.equal(h.states.get(h.prefix), h.old);
    assert.equal(h.states.get(h.announcement), h.announcementValue);
    assert.equal(h.objects.get(h.prefix).type, 'state');
    assert.ok(!h.operations.some(([, id]) => id === h.prefix || id === h.target || id === h.announcement));
});

test('failed channel conversion leaves the saved status and can be retried without an old state value', async () => {
    const h = migrationFixture({typeFailure: true});
    await h.start();
    assert.match(h.warnings[0], /channel write failed/);
    assert.deepEqual(h.states.get(h.target), h.old);
    assert.equal(h.states.get(h.announcement), h.announcementValue);
    assert.equal(h.objects.get(h.prefix).type, 'state');
    h.adapter.setObjectAsync = async (id, object) => h.objects.set(id, object);
    await h.start();
    assert.equal(h.objects.get(h.prefix).type, 'channel');
    assert.deepEqual(h.states.get(h.target), h.old);
});

test('legacy status with user custom settings is never removed or replaced automatically', async () => {
    const h = migrationFixture();
    const settings = {'sql.0': {enabled: true}};
    h.objects.get(h.prefix).common.custom = settings;
    await h.start();
    assert.match(h.warnings[0], /existing user custom settings are preserved/);
    assert.deepEqual(h.states.get(h.prefix), h.old);
    assert.equal(h.objects.get(h.prefix).type, 'state');
    assert.deepEqual(h.objects.get(h.prefix).common.custom, settings);
    assert.equal(h.states.get(h.announcement), h.announcementValue);
    assert.ok(!h.operations.some(([, id]) => id === h.prefix || id === h.target || id === h.announcement));
});
