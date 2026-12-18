'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const ShadowController = require('../lib/shadow-controller');
const Journal = require('../lib/decision-record-journal');

test('recorder source inventory invalidates on topology edits, invalid limits and mode changes', () => {
    const config = {batteryDispatchMode: 'sunenergy-heads', batteryHeadCount: 1};
    const recorder = new ShadowController({namespace: 'ems.0', config});
    const first = recorder.sunEnergyHeadSources();
    assert.equal(recorder.sunEnergyHeadSources(), first);
    config.batteryHeadCount = 2;
    assert.equal(recorder.sunEnergyHeadSources().length, 2);
    config.batterySunEnergyInstance = 'sunenergyxt500.7';
    assert.equal(recorder.sunEnergyHeadSources()[0].setpointId, 'sunenergyxt500.7.heads.1.control.GS');
    config.batteryHead2MaxChargeW = 2500;
    assert.deepEqual(recorder.sunEnergyHeadSources(), []);
    config.batteryHead2MaxChargeW = 1200;
    assert.equal(recorder.sunEnergyHeadSources()[1].maxChargeW, 1200);
    config.batteryDispatchMode = 'single-head';
    assert.deepEqual(recorder.sunEnergyHeadSources(), []);
    config.batteryDispatchMode = 'sunenergy-heads';
    assert.equal(recorder.sunEnergyHeadSources().length, 2);
});

test('lightweight health keeps fresh counters without copying detailed loss episodes', () => {
    const journal = new Journal({directory: '/unused', now: () => 1000});
    let copies = 0;
    journal.lossDiagnostics.snapshot = () => {copies++; return {episodes: []};};
    const full = journal.health();
    assert.equal(copies, 1);
    const light = journal.health({details: false});
    assert.equal(copies, 1);
    for (const [key, value] of Object.entries(light)) assert.deepEqual(value, full[key], key);
    journal.bytes = 123; journal.entries.set('record', {});
    const updated = journal.health({details: false});
    assert.equal(updated.bytes, 123); assert.equal(updated.unconfirmedRecords, 1);
    assert.equal('lossEpisodes' in updated, false);
    assert.deepEqual(journal.health().lossEpisodes, {episodes: []});
    assert.equal(copies, 2);
});

test('recorder still publishes full health each second and scalar counters between exports', () => {
    let now = 1000;
    const calls = [], writes = new Map();
    const journal = new Journal({directory: '/unused', now: () => now});
    const health = journal.health.bind(journal);
    journal.health = options => {calls.push(options.details); return health(options);};
    const recorder = new ShadowController({namespace: 'ems.0', config: {}, decisionRecordJournal: journal}, {now: () => now});
    recorder.publish = (key, value) => writes.set(key, value);
    recorder.publishRecordHealth();
    assert.ok(JSON.parse(writes.get('RecordJournalStatus')).lossEpisodes);
    journal.bytes = 55; now += 1; recorder.publishRecordHealth();
    assert.equal(writes.get('RecordJournalBytes'), 55);
    assert.equal(JSON.parse(writes.get('RecordJournalStatus')).bytes, 0);
    now = 2000; recorder.publishRecordHealth();
    assert.equal(JSON.parse(writes.get('RecordJournalStatus')).bytes, 55);
    assert.deepEqual(calls, [true, false, true]);
});

test('debug echoes bypass production inventory while a real source is still captured', () => {
    let mappingReads = 0;
    const recorder = new ShadowController({namespace: 'ems.0', config: {globalWriteEnabled: true},
        readMapping: () => {mappingReads++; return Object.freeze({DP_PV_POWER: 'meter.power'});},
        getCachedState: () => null});
    recorder.initialized = true;
    recorder.productionRecord = () => {};
    const observed = [];
    recorder.diagnosticSampler.observe = (id) => {
        observed.push(id); return {important: true, sample: {sampleSequence: 1, receivedAt: 1000}};
    };
    recorder.recordEventWindow = () => {};
    for (const id of ['ems.0.Debug.Shadow.RecordSequence', 'ems.0.Debug.Snapshot_JSON', 'ems.0.Debug.Enabled'])
        recorder.captureProduction(id, {val: 1, ack: true, ts: 1000}, null);
    assert.equal(mappingReads, 0);
    recorder.captureProduction('meter.power', {val: 100, ack: true, ts: 1000}, null);
    assert.deepEqual(observed, ['meter.power']);
    assert.equal(mappingReads, 1);
});
