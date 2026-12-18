'use strict';

// Run in a fresh process for each checkout. No network, database or live device.
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const vm = require('node:vm');
const {createHash} = require('node:crypto');

const now = 1800000000000;
const digest = value => createHash('sha256').update(value).digest('hex');
const peakRssMiB = () => process.resourceUsage().maxRSS / 1024;
const memory = () => {
    global.gc();
    const {heapUsed, arrayBuffers} = process.memoryUsage();
    return {heapUsed, arrayBuffers};
};

function samples(count) {
    return Array.from({length: count}, (_, i) => ({id: 'meter.0.power.' + i, receivedAt: now + i,
        sampleSequence: i + 1, state: {val: 100 + i, ack: true, q: 0, ts: now + i, lc: now, from: 'system.adapter.meter.0'}}));
}

async function queue(root) {
    const ShadowController = require(path.join(root, 'lib/shadow-controller'));
    const record = {schema: 2, timestamp: now, mode: 'PRODUCTION', masterEnabled: true,
        production: {sources: samples(510)}, event: {type: 'recording.sources', samples: samples(25)}};
    const hash = createHash('sha256');
    let appended = 0;
    const append = value => {hash.update(value); appended++;};
    const journal = {health: () => ({}), append, appendBatch: async values => values.forEach(append)};
    const recorder = new ShadowController({namespace: 'ems.0', config: {}, decisionRecordJournal: journal},
        {now: () => now});
    recorder.recordSession = 'benchmark';
    recorder.publish = () => {};
    const before = memory(), start = performance.now();
    // Synchronous burst: measure before the first append microtask can run.
    for (let i = 0; i < 86; i++) {
        record.timestamp = now + i;
        record.production.sources[i].state.val = -i;
        recorder.enqueueRecord(record);
    }
    const captureMs = performance.now() - start;
    const bytes = recorder.durablePendingBytes;
    const held = memory(), drain = performance.now();
    await recorder.recordAppendTail;
    const drainMs = performance.now() - drain;
    assert.equal(recorder.recordDropped, 0);
    assert.equal(appended, 86);
    const heapMiB = (held.heapUsed - before.heapUsed) / 1024 ** 2;
    const buffersMiB = (held.arrayBuffers - before.arrayBuffers) / 1024 ** 2;
    return {appended, bytes, captureMs, drainMs, heapMiB, buffersMiB, totalMiB: heapMiB + buffersMiB,
        sha256: hash.digest('hex')};
}

async function transport(root) {
    const Delivery = require(path.join(root, 'lib/decision-record-delivery'));
    const source = samples(40), rounds = 40;
    const entries = Array.from({length: 64}, (_, i) => {
        const payload = JSON.stringify({schema: 2, recordSequence: i + 1, recordSession: 'benchmark',
            timestamp: now + i, event: {type: 'recording.sources', samples: source}});
        return {id: String(i + 1).padStart(16, '0'), recordSequence: i + 1, recordSession: 'benchmark',
            payload, sha256: digest(payload)};
    });
    let writes = 0, matches = 0;
    const hash = createHash('sha256'), ids = new Set(entries.map(entry => entry.id));
    const journal = {readBatch: async () => entries.slice(), markPublished() {}, confirmStored() {}};
    const start = performance.now();
    for (let i = 0; i < rounds; i++) {
        const rows = [];
        const delivery = new Delivery({journal, now: () => now, maxOriginalsPerTick: 64,
            maxReadOriginalBytes: 2 * 1024 * 1024, maxWritesPerTick: 4, maxPublishPerTick: 16,
            bundleOriginals: true, readHistory: async () => ({result: []}),
            publish: async val => {rows.push({val, ts: now}); hash.update(val); writes++; return {publishedAt: now};}});
        await delivery.publishBatch(true);
        matches += delivery.matchHistoryRows(rows, ids, {}).size;
        delivery.stop();
    }
    const elapsedMs = performance.now() - start;
    assert.equal(matches, rounds * entries.length);
    assert.equal(writes, rounds * 4);
    return {rounds, writes, matches, elapsedMs, sha256: hash.digest('hex')};
}

function history(root) {
    const DebugRecorder = require(path.join(root, 'lib/debug-recorder'));
    const recorder = new DebugRecorder({config: {}});
    const context = samples(25), hash = createHash('sha256');
    const start = performance.now();
    for (let i = 0; i < 1000; i++) {
        recorder.events.push({ts: now + i, reason: 'Wärme und Überschuss', context});
        if (recorder.events.length > 100) recorder.events.shift();
        const json = recorder.serializeRing(recorder.events);
        if (i % 50 === 49) {
            assert.equal(json, JSON.stringify(recorder.events));
            hash.update(json);
        }
    }
    return {exports: 1000, elapsedMs: performance.now() - start, sha256: hash.digest('hex')};
}

async function refresh(root) {
    const step = 900000, days = 84, slots = days * 96;
    const values = Array.from({length: slots}, (_, i) => ({ts: i * step, val: i % 17}));
    let queries = 0;
    const context = vm.createContext({values, nativeConfig: {}, query: (id, from, to) => {
        queries++;
        assert.equal(to - from, 3 * step);
        return [from, from + step, from + step * 2].map(ts => ({ts, val: ts % 91}));
    }});
    for (const file of ['core.js', 'history.js'])
        vm.runInContext(fs.readFileSync(path.join(root, 'lib/engine', file), 'utf8'), context);
    vm.runInContext(`getHistory = query; pause = async () => {};
        historySourceCache.set(historySourceKey('temperature', 'average', false),
            {start: 0, end: ${slots * step}, values, empty: []})`, context);
    const start = performance.now();
    const result = await vm.runInContext(`(async () => {
        let rows;
        for (let i = 1; i <= 96; i++) rows = await getHistoryChunked('temperature',
            i * ${step}, (i + ${slots}) * ${step}, 'average');
        return rows;
    })()`, context);
    const elapsedMs = performance.now() - start;
    assert.equal(result.length, slots);
    assert.equal(queries, 96);
    return {days, queries, slots, elapsedMs, sha256: digest(JSON.stringify(result))};
}

async function control(root) {
    const {plant} = require(path.join(root, 'test/control-plant'));
    const h = await plant({battery: true, heating: true, mii: true, diagnostics: true});
    const watts = [6000, 1000, 4500, 300, 7800, 3300, 0, 6100, 2300, 500];
    global.gc();
    const start = performance.now(), cpu = process.cpuUsage();
    let diagnostics = 0;
    for (const w of watts) {
        h.setSurplus(w);
        for (let second = 0; second < 90; second++) {
            await h.advance(1);
            diagnostics += h.diagnosticWrites.length;
            // The test harness otherwise archives every display export forever.
            h.diagnosticWrites.length = 0;
        }
    }
    const elapsedMs = performance.now() - start, used = process.cpuUsage(cpu);
    assert.equal(h.trace.length, 900);
    return {elapsedMs, cpuMs: (used.user + used.system) / 1000, diagnostics, ticks: h.trace.length,
        sha256: digest(JSON.stringify([h.trace, h.writes]))};
}

async function hotpath(root) {
    const ShadowController = require(path.join(root, 'lib/shadow-controller'));
    const Journal = require(path.join(root, 'lib/decision-record-journal'));
    let at = now;
    const journal = new Journal({directory: '/unused', now: () => at});
    const mapping = Object.freeze({DP_PV_POWER: 'meter.power'});
    const recorder = new ShadowController({namespace: 'ems.0',
        readMapping: () => mapping, getCachedState: () => null,
        config: {globalWriteEnabled: true, batteryDispatchMode: 'sunenergy-heads', batteryHeadCount: 3},
        decisionRecordJournal: journal}, {now: () => at});
    recorder.initialized = true;
    const scalars = new Map();
    let detailCopies = 0;
    const snapshot = journal.lossDiagnostics.snapshot.bind(journal.lossDiagnostics);
    journal.lossDiagnostics.snapshot = () => {detailCopies++; return snapshot();};
    recorder.publish = (key, value) => {
        if (typeof value !== 'string') scalars.set(key, value);
    };
    global.gc();
    const start = performance.now(), cpu = process.cpuUsage();
    for (let i = 0; i < 100000; i++) {
        at = now + Math.floor(i / 200) * 1000;
        journal.bytes = i;
        assert.equal(recorder.sunEnergyHeadSources().length, 3);
        recorder.publishRecordHealth();
        recorder.captureProduction('ems.0.Debug.Shadow.RecordSequence',
            {val: i, ack: true, ts: at}, null);
    }
    const used = process.cpuUsage(cpu);
    return {elapsedMs: performance.now() - start, cpuMs: (used.user + used.system) / 1000,
        calls: 100000, detailCopies, sha256: digest(JSON.stringify([...scalars]))};
}

async function main() {
    const [directory, scenario] = process.argv.slice(2);
    const scenarios = {queue, transport, history, refresh, control, hotpath};
    if (!directory || !Object.hasOwn(scenarios, scenario) || !global.gc)
        throw new Error('node --expose-gc tools/benchmark-recorder.js <checkout> queue|transport|history|refresh|control|hotpath');
    const root = path.resolve(directory);
    const result = await scenarios[scenario](root);
    console.log(JSON.stringify({version: require(path.join(root, 'package.json')).version,
        node: process.version, scenario, ...result, peakRssMiB: peakRssMiB()}));
}

main().catch(error => {console.error(error); process.exitCode = 1;});
