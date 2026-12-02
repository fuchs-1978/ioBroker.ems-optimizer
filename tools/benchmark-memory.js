'use strict';

// Run each checkout in its own Node process. Examples:
// node --expose-gc tools/benchmark-memory.js ../baseline history 84 median
// node --expose-gc tools/benchmark-memory.js . journal 2048
// node --expose-gc tools/benchmark-memory.js . shadow
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const {createHash} = require('node:crypto');
const {spawnSync} = require('node:child_process');

const mib = 1024 ** 2;
const peakRss = () => process.resourceUsage().maxRSS / 1024;
const elapsed = start => Math.round(performance.now() - start);

function history(root, days, method) {
    const now = Date.UTC(2026, 11, 1, 23), step = 900000;
    const capacities = [13000, 1700, 2300, 1900, 1700, 0.9, 0.7, 0.8, 850, 1100];
    const values = capacities.map((capacity, source) => Array.from({length: days * 96}, (_, i) => ({
        ts: now - days * 86400000 + i * step, val: capacity * ((i * 197 + source * 239) % 5003) / 5003
    })));
    class Clock extends Date {static now() {return now;}}
    const context = vm.createContext({values, Date: Clock, getState: () => ({val: true}),
        nativeConfig: {historyDays: days, historyProfileMethod: method}});
    for (const file of ['core.js', 'history.js'])
        vm.runInContext(fs.readFileSync(path.join(root, 'lib/engine', file), 'utf8'), context);
    vm.runInContext("CFG.dp.houseMetersW=['a','b','c','d']; CFG.dp.wallboxesKW=['x','y','z']; "
        + "CFG.dp.myPvDhwHistoryW='dhw'; CFG.dp.myPvHeatingHistoryW='heat';", context);
    global.gc();
    const started = performance.now();
    const result = vm.runInContext('historyProfileCandidate(values)', context);
    const measured = {elapsedMs: elapsed(started), peakRssMiB: peakRss()};
    const output = [result.house, result.profiles, result.ready, result.profileCounts];
    return {days, method, ...measured, sha256: createHash('sha256').update(JSON.stringify(output)).digest('hex')};
}

function shadow(root) {
    const ShadowController = require(path.join(root, 'lib/shadow-controller'));
    const states = new Map(), now = 1700000000000;
    for (let i = 0; i < 2000; i++) {
        const forecast = i < 64;
        // Materialize each string independently before measuring snapshots.
        const val = forecast ? Buffer.from('x'.repeat(65520) + i).toString() : i;
        states.set('ems.0.' + (forecast ? 'Plan.' : 'Other.') + i,
            {val, ack: true, q: 0, ts: now, lc: now, from: 'system.adapter.source.0'});
    }
    const adapter = {namespace: 'ems.0', config: {}, stateCache: states, readMapping: () => ({})};
    const controller = new ShadowController(adapter, {now: () => now});
    controller.context = {};
    controller.contextKey = JSON.stringify([{}, {}]);
    controller.prepareContext();
    global.gc();
    const started = performance.now();
    for (let i = 0; i < 30; i++) controller.prepareContext();
    const measured = {elapsedMs: elapsed(started), peakRssMiB: peakRss()};
    global.gc();
    const held = process.memoryUsage().heapUsed;
    controller.states.clear();
    global.gc();
    const releasedHeapMiB = (held - process.memoryUsage().heapUsed) / mib;
    assert.equal(states.size, 2000);
    return {states: states.size, stringStates: 64, cycles: 30, ...measured, releasedHeapMiB};
}

// Replay the committed transport-test projection with distinct sequence/time ranges per group.
function journalBatch(templates, group) {
    const shift = group * templates.length;
    return templates.map(record => JSON.stringify({...record, timestamp: record.timestamp + group * 30000,
        recordSequence: record.recordSequence + shift, checkpointSequence: record.checkpointSequence + shift,
        ...(record.frameType === 'delta' ? {baseSequence: record.baseSequence + shift} : {})}));
}

function journalTemplates() {
    return require('../test/fixtures/issue123-recorder-projection.json').records.map(row => JSON.parse(row.val));
}

async function prepareJournal(root, directory, groups) {
    const Journal = require(path.join(root, 'lib/decision-record-journal'));
    const journal = new Journal({directory, segmentBatches: true, maxRecordBytes: 512 * 1024});
    const templates = journalTemplates();
    await journal.initialize();
    try {
        assert.equal(journal.health().records, 0);
        journal.setRecorderBacklog(1);
        for (let group = 0; group < groups; group++) await journal.appendBatch(journalBatch(templates, group));
        journal.setRecorderBacklog(0);
    } finally {await journal.close();}
}

async function journal(root, groups) {
    const Journal = require(path.join(root, 'lib/decision-record-journal'));
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ems-memory-'));
    try {
        // Fixture creation runs separately so its heap and peak RSS are excluded from reopening.
        const worker = spawnSync(process.execPath, ['-e',
            'require(process.argv[1]).prepareJournal(process.argv[2], process.argv[3], Number(process.argv[4]))',
            __filename, root, directory, String(groups)], {stdio: 'inherit'});
        if (worker.error || worker.status !== 0) throw worker.error || new Error('Journal fixture generation failed');
        const instance = new Journal({directory, segmentBatches: true, maxRecordBytes: 512 * 1024});
        const templates = journalTemplates();
        await new Promise(resolve => setImmediate(resolve));
        global.gc();
        global.gc();
        const before = process.memoryUsage().heapUsed, started = performance.now();
        await instance.initialize();
        try {
            await new Promise(resolve => setImmediate(resolve));
            global.gc();
            global.gc();
            const {records, bytes, integrityValid, unconfirmedRecords} = instance.health();
            assert.equal(records, groups * templates.length);
            assert.equal(unconfirmedRecords, records);
            assert.equal(integrityValid, true);
            const measured = {groups, records, diskMiB: bytes / mib, elapsedMs: elapsed(started),
                heapGainMiB: (process.memoryUsage().heapUsed - before) / mib, peakRssMiB: peakRss()};
            // Verify original timestamps, sequence order, payload and hashes after measuring recovery.
            for (const group of new Set([0, groups - 1])) {
                const expected = journalBatch(templates, group);
                const afterId = String(group * templates.length).padStart(16, '0');
                const batch = await instance.readBatch({afterId, limit: templates.length});
                assert.deepEqual(batch.map(item => item.payload), expected);
                for (const item of batch) assert.equal(item.sha256, createHash('sha256').update(item.payload).digest('hex'));
            }
            return measured;
        } finally {await instance.close();}
    } finally {fs.rmSync(directory, {recursive: true, force: true});}
}

async function main() {
    const [checkout, mode, size, method = 'median'] = process.argv.slice(2);
    if (!global.gc || !checkout || !['history', 'journal', 'shadow'].includes(mode))
        throw new Error('Usage: node --expose-gc tools/benchmark-memory.js CHECKOUT history [DAYS] [median|recent-weighted] | journal [GROUPS] | shadow');
    const root = path.resolve(checkout);
    process.env.TZ = 'Europe/Berlin';
    const count = Number(size ?? (mode === 'journal' ? 2048 : 84));
    if (!Number.isInteger(count) || count < 1 || count > (mode === 'journal' ? 8192 : 365)
        || !['median', 'recent-weighted'].includes(method)) throw new Error('Invalid size or profile method');
    const result = mode === 'history' ? history(root, count, method)
        : mode === 'journal' ? await journal(root, count) : shadow(root);
    console.log(JSON.stringify({version: require(path.join(root, 'package.json')).version, node: process.version, mode, ...result}));
}

module.exports = {prepareJournal};
if (require.main === module) main().catch(error => {console.error(error.message); process.exitCode = 1;});
