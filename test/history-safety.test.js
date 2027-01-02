'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

function engine(extra = {}) {
    const context = vm.createContext({nativeConfig: {}, Date, historySourceEnabled: async () => true, ...extra});
    for (const file of ['core', 'history']) {
        vm.runInContext(fs.readFileSync(path.join(__dirname, '../lib/engine', `${file}.js`), 'utf8'), context);
    }
    return source => vm.runInContext(source, context);
}

test('SQL history log translation preserves original technical errors and unknown backend details', () => {
    const run = engine();
    const pairs = [
        ['SQL-Adapter noch nicht verbunden', 'SQL adapter not yet connected'],
        ['SQL-Historie: keine Antwort innerhalb 30 s (meter)', 'SQL history: no response within 30 s (meter)'],
        ['SQL-Aufzeichnung nicht aktiviert (meter, sql.0)', 'SQL recording not enabled (meter, sql.0)'],
        ['SQL-Historie meter: ungueltige Antwort', 'SQL history meter: invalid response'],
        ['SQL-Historie meter: database connection lost', 'SQL history meter: database connection lost'],
        ['SQL-Rohhistorie zu dicht (meter); keine unvollstaendige Mittelung', 'SQL raw history too dense (meter); no incomplete averaging'],
        ['SQL-Rohhistorie: Abfragelimit innerhalb einer Viertelstunde (meter)', 'SQL raw history: query limit within a quarter-hour (meter)'],
        ['unknown external error', 'unknown external error']
    ];
    for (const [original, english] of pairs) {
        const message = JSON.stringify(original);
        assert.equal(run(`historyLogError(new Error(${message}))`), english);
        assert.equal(run(`(() => {const e = new Error(${message}); e.backendCompletionObserved = true;
            historyLogError(e); return e.message + ':' + e.backendCompletionObserved;})()`), original + ':true');
    }
});

test('history only accepts quarter-hours with every configured submeter present', () => {
    const run = engine();
    for (let missing = 0; missing < 4; missing++) {
        const result = run(`mergeSubmeterProfile(Array.from({length:4}, (_, i) =>
            i === ${missing} ? [] : [{ts:900000, val:1000}]), [])`);
        assert.equal(result.totalValues.length, 0, `accepted missing meter ${missing}`);
        assert.equal(result.baseloadValues.length, 0);
    }
    const result = run('mergeSubmeterProfile(Array.from({length:4}, () => [{ts:900000, val:1000}]), [])');
    assert.equal(result.totalValues[0].val, 4000);
    assert.equal(result.baseloadValues[0].val, 4000);
});

test('unresponsive SQL history query has a bounded timeout and ignores a late response', async () => {
    let timeout, response;
    const run = engine({setTimeout: callback => { timeout = callback; return 1; },
        clearTimeout: () => {}, sendTo: (instance, command, options, callback) => { response = callback; }});
    const query = run("getHistory('meter', 0, 1000)");
    for (let i = 0; i < 5; i++) await Promise.resolve();
    timeout();
    await assert.rejects(query, /keine Antwort innerhalb 30 s/);
    assert.doesNotThrow(() => response({result: [{val: 10, ts: 100}]}));
});

test('confirmed startup SQL error permits only three paced history retries and never fabricates readiness', async () => {
    let now = 1000;
    class Clock extends Date {static now() {return now;}}
    const run = engine({Date: Clock, setState() {}, log() {}, historyRetryAllowed: () => true});
    run("CFG.dp.pvPower='pv'; CFG.dp.houseMetersW=[]; CFG.dp.wallboxesKW=[]; CFG.dp.myPvDhwHistoryW=''; CFG.dp.myPvHeatingHistoryW=''; pause=async()=>{};");
    run("getHistoryChunked=async()=>{const e=new Error('No database connection'); e.backendCompletionObserved=true; throw e;}");
    await run('buildHistory()');
    assert.equal(run('historyReady'), false);
    run('retryStartupHistory()'); assert.equal(run('historyRetryAttempts'), 0);
    for (let n = 0; n < 5; n++) {now += 60000; run('retryStartupHistory()'); for (let j = 0; j < 10; j++) await Promise.resolve();}
    assert.equal(run('historyRetryAttempts'), 3); assert.equal(run('historyReady'), false);
});

test('unknown startup SQL completion forbids automatic retry even when connection returns', async () => {
    const run = engine({setState() {}, log() {}, historyRetryAllowed: () => true});
    run("CFG.dp.pvPower='pv'; getHistoryChunked=async()=>{const e=new Error('deadline');e.backendCompletionObserved=false;throw e;};");
    await run('buildHistory()');
    assert.equal(run('historyRetryAt'), null); assert.equal(run('historyReady'), false);
});

test('SQL query failure is reported, not silently treated as empty history', async () => {
    const run = engine({setTimeout: () => 1, clearTimeout: () => {},
        sendTo: (instance, command, options, callback) => callback({error: 'connection lost'})});
    await assert.rejects(run("getHistory('meter', 0, 1000)"), /connection lost/);
});

test('duplicate SQL boundary readings subtract a flexible load only once per slot', () => {
    const run = engine();
    const result = run(`mergeSubmeterProfile([[{ts:900000,val:5000}]], [
        {series:[{ts:900000,val:2},{ts:900000,val:2}],multiplier:1000},
        {series:[{ts:900000,val:1000}],multiplier:1}])`);
    assert.equal(result.totalValues[0].val, 5000);
    assert.equal(result.baseloadValues[0].val, 2000);
});

test('unordered duplicate quarters replace only their own meter and flexible contributions', () => {
    const run = engine();
    const result = run(`mergeSubmeterProfile([
        [{ts:900000,val:300}, {ts:1800000,val:1000}, {ts:930000,val:800}],
        [{ts:900000,val:600}, {ts:2700000,val:1600}, {ts:940000,val:700}]
    ], [{series:[
        {ts:900000,val:500,estimatedGaps:[[900000,950000]]}, {ts:1800000,val:800},
        {ts:920000,val:200}, {ts:930000,val:null}
    ],multiplier:1}])`);
    assert.deepEqual(JSON.parse(JSON.stringify(result)), {
        totalValues: [{ts:900000,val:1500}], baseloadValues: [{ts:900000,val:1300}], estimatedBaseloadValues: []
    });
});

test('grouped profiles match per-day selection through holidays, gaps and the DST transition', () => {
    const start = new Date(2026, 8, 24).getTime(), now = new Date(2026, 10, 4).getTime();
    class Clock extends Date {static now() {return now;}}
    const rows = Array.from({length: Math.floor((now - start) / 900000)}, (_, i) =>
        ({ts: start + i * 900000, val: (i * 197) % 5003})).filter((_, i) => i % 703 !== 0);
    rows.push({ts: -1e19, val: 10}, {ts: 1e19, val: 20});
    for (const historyProfileMethod of ['median', 'recent-weighted']) {
        const run = engine({nativeConfig: {historyProfileMethod}, rows, Date: Clock});
        const grouped = run('dayTypeProfiles(rows)');
        const separate = run('Object.fromEntries(DAY_TYPES.map(type => [type, profile(rows, d => historicDayType(d) === type)]))');
        assert.equal(JSON.stringify(grouped), JSON.stringify(separate));
    }
});

test('missing flexible histories preserve total load but never fabricate a cleaned baseload', () => {
    const run = engine();
    for (const missing of ['[]', '[{ts:900000,val:null}]', '[{ts:1800000,val:0}]']) {
        for (const index of [0, 1]) {
            const flexible = [
                '{series:[{ts:900000,val:0}],multiplier:1000}',
                '{series:[{ts:900000,val:1000}],multiplier:1}'
            ];
            flexible[index] = `{series:${missing},multiplier:1}`;
            const result = run(`mergeSubmeterProfile([[{ts:900000,val:5000}]], [${flexible}])`);
            assert.equal(result.totalValues[0].val, 5000);
            assert.equal(result.baseloadValues.length, 0);
        }
    }
});

test('only matching complete flexible slots enter the baseload profile; confirmed zero remains usable', () => {
    const run = engine();
    const result = run(`mergeSubmeterProfile([[{ts:900000,val:5000},{ts:1800000,val:4000}]], [
        {series:[{ts:900000,val:0},{ts:1800000,val:1}],multiplier:1000},
        {series:[{ts:900000,val:1000}],multiplier:1}])`);
    assert.equal(result.totalValues.length, 2);
    assert.equal(result.baseloadValues.length, 1);
    assert.equal(result.baseloadValues[0].val, 4000);
    assert.equal(run(`profile(${JSON.stringify(result.baseloadValues)}).filter(Number.isFinite).length`), 1);
});

test('known appliance quarters clean the training rows for both models, preserving raw total and meter evidence', () => {
    const start = Date.parse('2026-11-22T12:00:00Z'), slot = 900000;
    const corrections = new Map([[start, 1800], [start + slot, null], [start + 2 * slot, 3500]]);
    const meters = [{ts: start, val: 2400}, {ts: start + slot, val: 1300}, {ts: start + 2 * slot, val: 3000},
        {ts: start + 3 * slot, val: 610}];
    const run = engine({nativeConfig: {devicePrograms: [{mode: 'observe'}]}, getState: () => null,
        meters, readApplianceHistory: () => corrections});
    run("CFG.dp.houseMetersW=['house2']; CFG.dp.wallboxesKW=[]; CFG.dp.myPvDhwHistoryW=''; CFG.dp.myPvHeatingHistoryW='';");
    const result = run('historyProfileCandidate([[], meters])');
    assert.deepEqual(Array.from(result.house.totalValues, row => row.val), [2400, 1300, 3000, 610]);
    assert.deepEqual(Array.from(result.house.baseloadValues, row => row.val), [600, 610]);
    const index = run(`slotOf(${start})`);
    assert.deepEqual(Array.from(result.profiles.houseTotal.SUNDAY.slice(index, index + 4)), [600, null, null, 610]);
    assert.deepEqual(Array.from(result.profiles.baseload.SUNDAY.slice(index, index + 4)), [600, null, null, 610]);
});

test('history readiness requires enough cleaned samples and never skips an empty included heating source', async () => {
    const meterRows = Array.from({length: 21 * 96}, (_, i) => ({
        ts: Date.UTC(2026, 8, 21) + i * 900000, val: 5000
    }));
    for (const flexibleRows of [[], meterRows.slice(0, 7 * 96), meterRows]) {
        const states = new Map(), logs = [];
        const run = engine({meterRows, flexibleRows,
            setState: (id, val) => states.set(id, {val}),
            getState: id => ({val: id.endsWith('MyPV_Heating_IncludedInSubmeters')}),
            buildForecast() {}, log: (message, level) => logs.push({message, level}), setTimeout, clearTimeout});
        run("CFG.dp.pvPower='pv'; CFG.dp.houseMetersW=['meter']; CFG.dp.wallboxesKW=[]; "
            + "CFG.dp.myPvDhwHistoryW=''; CFG.dp.myPvHeatingHistoryW='heating'; "
            + "getHistoryChunked=async id => id==='meter' ? meterRows : id==='heating' ? flexibleRows : []; pause=async () => {}; ");
        await run('buildHistory()');
        assert.equal(run('historyReady'), flexibleRows.length >= 1344);
        assert.equal(logs.filter(entry => entry.message.includes('SQL history: reading source')).length, 3);
        const completed = logs.filter(entry => entry.message.includes('SQL history: completed'));
        assert.equal(completed.length, 1);
        assert.equal(completed[0].level, run('historyReady') ? 'info' : 'warn');
        assert.equal(completed[0].message.includes('incomplete'), !run('historyReady'));
        assert.match([...states.values()].find(state => typeof state.val === 'string'
            && state.val.includes('Grundlastwerte')).val, /Grundlastwerte/);
    }
});

test('invalid history values cannot silently supply a zero submeter reading', () => {
    const run = engine();
    const result = run(`mergeSubmeterProfile([[{ts:900000,val:null}], [{ts:900000,val:1000}]], [])`);
    assert.equal(result.totalValues.length, 0);
    assert.equal(run('profile([{ts:900000,val:null}]).filter(Number.isFinite).length'), 0);
    assert.equal(run('profile([{ts:"invalid",val:1000}]).filter(Number.isFinite).length'), 0);
});

test('unrecorded SQL sources are rejected before sending any getHistory request', async () => {
    const run = engine({setTimeout: () => 1, clearTimeout: () => {},
        historySourceEnabled: async () => false,
        sendTo: () => assert.fail('unrecorded source reached SQL')});
    await assert.rejects(run("getHistory('unrecorded', 0, 1000)"), /Aufzeichnung nicht aktiviert/);
});

test('metadata failure or unavailable verification cannot masquerade as empty history', async () => {
    for (const verify of [undefined, async () => { throw new Error('metadata unavailable'); }]) {
        const run = engine({setTimeout: () => 1, clearTimeout: () => {}, historySourceEnabled: verify,
            sendTo: () => assert.fail('SQL queried without verified logging')});
        await assert.rejects(run("getHistory('meter', 0, 1000)"), /geprueft|metadata unavailable/);
    }
});

test('late metadata approval after the timeout cannot start a SQL request', async () => {
    let timeout, approve;
    const run = engine({setTimeout: fn => { timeout = fn; return 1; }, clearTimeout: () => {},
        historySourceEnabled: () => new Promise(resolve => { approve = resolve; }),
        sendTo: () => assert.fail('SQL queried after timeout')});
    const query = run("getHistory('meter', 0, 1000)");
    await Promise.resolve();
    timeout();
    await assert.rejects(query, /keine Antwort/);
    approve(true);
    for (let i = 0; i < 5; i++) await Promise.resolve();
});

test('history refresh only reads the new tail and replaces overlap without duplicates', async () => {
    const calls = [];
    const run = engine({calls});
    run(`pause=async()=>{}; getTimeWeightedHistory=async(id,start,end)=>{
        calls.push({start,end}); return [{ts:start,val:calls.length},{ts:end,val:999}];
    };`);
    await run("getHistoryChunked('pv', 0, 3*86400000)");
    assert.equal(calls.length, 3);
    assert.ok(calls.every(c => c.end - c.start <= 86400000));
    const rows = await run("getHistoryChunked('pv', 86400000, 4*86400000)");
    assert.equal(calls[3].start, 3*86400000 - 1800000);
    assert.ok(rows.every(row => row.ts >= 86400000 && row.ts < 4*86400000));
    assert.equal(new Set(rows.map(row => row.ts)).size, rows.length);
});

test('failed chunk resumes from completed work and unresolved SQL blocks a new build', async () => {
    const calls = [];
    const run = engine({calls, setState() {}, log() {}});
    run(`pause=async()=>{}; getTimeWeightedHistory=async(id,start,end)=>{
        calls.push(start); if(calls.length===2) throw new Error('failed chunk');
        return [{ts:start,val:10}];
    };`);
    await assert.rejects(run("getHistoryChunked('pv',0,3*86400000)"), /failed chunk/);
    await run("getHistoryChunked('pv',0,3*86400000)");
    assert.equal(calls[2], 86400000 - 1800000);
    run('historyUnresolvedQueries=1');
    await run('buildHistory()');
    assert.equal(run('historyBuilding'), false);
});

test('background refresh failure preserves completed profiles and schedules paced recovery', async () => {
    const run = engine({setState() {}, log() {}});
    run(`historyReady=true; historyProfiles.pv[0]=123;
        getHistoryChunked=async()=>{const e=new Error('SQL busy');e.backendCompletionObserved=true;throw e;};`);
    await run('buildHistory()');
    assert.equal(run('historyReady'), true);
    assert.equal(run('historyProfiles.pv[0]'), 123);
    assert.ok(run('historyRetryAt') > Date.now());
});

test('empty historic days are re-read after SQL recovers, populated days stay cached', async () => {
    const calls = [];
    const run = engine({calls});
    run(`pause=async()=>{}; let recovered=false; getTimeWeightedHistory=async(id,start,end)=>{
        calls.push({start,end}); return !recovered && start===0 ? [] : [{ts:start,val:42}];
    };`);
    await run("getHistoryChunked('meter',0,3*86400000)");
    assert.equal(calls.length, 3);
    run('recovered=true');
    const rows = await run("getHistoryChunked('meter',0,3*86400000)");
    assert.equal(calls[3].start, 0, 'old empty day must be queried again');
    assert.equal(calls[3].end, 86400000);
    assert.equal(calls.length, 5, 'only empty day and provisional tail are re-read');
    assert.equal(rows.find(row => row.ts === 0).val, 42);
    await run("getHistoryChunked('meter',0,3*86400000)");
    assert.equal(calls.length, 6, 'recovered day is no longer provisional');
});

test('boundary-only replies stay provisional and empty refreshes preserve recorded samples', async () => {
    const run = engine();
    run(`pause=async()=>{}; getTimeWeightedHistory=async(id,start,end)=>[{ts:end,val:42}];`);
    assert.equal((await run("getHistoryChunked('meter',0,86400000)")).length, 0);
    assert.equal(run("historySourceCache.get(CFG.sqlInstance+':meter:power').empty.length"), 1);
    run('getTimeWeightedHistory=async(id,start)=>[{ts:start,val:42}]');
    await run("getHistoryChunked('meter',0,86400000)");
    run('getTimeWeightedHistory=async()=>[]');
    assert.equal((await run("getHistoryChunked('meter',0,86400000)"))[0].val, 42);
});

test('unready SQL is checked before loading; incomplete profiles retry after a bounded cooldown', async () => {
    let now = 1000, ready = false, queries = 0;
    class Clock extends Date {static now() {return now;}}
    const run = engine({Date: Clock, historyBackendReady: async () => ready, count: () => queries++,
        setState() {}, log() {}, getState: () => ({val: false}), buildForecast() {}});
    run("CFG.dp.pvPower='pv'; CFG.dp.houseMetersW=['meter']; CFG.dp.wallboxesKW=[]; CFG.dp.myPvDhwHistoryW=''; CFG.dp.myPvHeatingHistoryW=''; pause=async()=>{}; getHistoryChunked=async()=>{count();return [];};");
    await run('buildHistory()'); assert.equal(queries, 0);
    ready = true;
    for (let n = 0; n < 3; n++) {
        now += 60000; run('retryStartupHistory()');
        for (let j = 0; j < 30; j++) await Promise.resolve();
    }
    assert.equal(queries, 6); assert.equal(run('historyRetryAttempts'), 3);
    now += 60000; run('retryStartupHistory()'); assert.equal(queries, 6);
    now += 14 * 60000; run('retryStartupHistory()');
    for (let j = 0; j < 30; j++) await Promise.resolve();
    assert.equal(queries, 8); assert.equal(run('historyReady'), false);
});

test('incomplete refresh preserves a previously complete profile and schedules recovery', async () => {
    const run = engine({setState() {}, log() {}, getState: () => ({val: false}), buildForecast() {}});
    run("historyReady=true; historyProfiles.pv[0]=123; CFG.dp.houseMetersW=['meter']; pause=async()=>{}; getHistoryChunked=async()=>[];");
    await run('buildHistory()');
    assert.equal(run('historyReady'), true); assert.equal(run('historyProfiles.pv[0]'), 123);
    assert.ok(run('historyRetryAt') > Date.now());
});

test('a validated history snapshot builds a fresh plan before SQL and only refreshes the recent tail', async () => {
    const step = 900000, day = 96 * step, builtAt = Date.UTC(2026, 8, 21), now = builtAt + step;
    const start = builtAt - 21 * day;
    const rows = Array.from({length: 21 * 96}, (_, i) => ({ts: start + i * step, val: 1000}));
    class Clock extends Date { static now() {return now;} }
    let saved, snapshot, run, mode = 'warm';
    const forecasts = [], windows = [];
    run = engine({
        Date: Clock, nativeConfig: {historyDays: 21, loadComparisonEnabled: true, outsideTemperatureId: 'outside'},
        getState: () => null, setState() {}, log() {},
        historySourceSettings: async () => ({enabled: true, changesRelogInterval: 60}),
        readHistoryCache: async () => snapshot, writeHistoryCache: async value => {saved = value;},
        historyBackendReady: async () => {
            assert.equal(run('historyReady'), mode === 'warm');
            return true;
        },
        fetchRows: async (id, from, to) => {
            windows.push([id, from, to]);
            return [{ts: builtAt, val: 1200}].filter(row => row.ts >= from && row.ts < to);
        },
        forecastReady: () => forecasts.push(run('historyReady'))
    });
    run(`CFG.dp.pvPower='pv'; CFG.dp.houseMetersW=['house']; CFG.dp.wallboxesKW=[];
        CFG.dp.myPvDhwHistoryW=''; CFG.dp.myPvHeatingHistoryW=''; pause=async()=>{};
        buildForecast=forecastReady; getTimeWeightedHistory=fetchRows;`);
    const contract = await run('historyCacheContract(historyQueries())');
    snapshot = {signature: contract.signature, builtAt, fullAt: builtAt,
        entries: contract.sources.map(({key, aggregation}) => [key, {start, end: builtAt,
            values: aggregation === 'average' ? [{ts: builtAt - step / 2, val: 10}] : rows, empty: []}])};
    const stale = {...snapshot, builtAt: builtAt - 48 * 3600000, fullAt: builtAt - 48 * 3600000};
    assert.equal(run(`restoreHistoryCache(${JSON.stringify(stale)}, ${JSON.stringify(contract)}, ${start}, ${now}, 2)`), false);
    assert.equal(run(`restoreHistoryCache(${JSON.stringify({...snapshot, signature: 'other'})},
        ${JSON.stringify(contract)}, ${start}, ${now}, 2)`), false);
    assert.equal(run('historyReady'), false);
    await run('buildHistory()');
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(forecasts, [true, true]);
    assert.deepEqual(windows, [['pv', builtAt - 2 * step, now], ['house', builtAt - 2 * step, now]]);
    assert.equal(saved.builtAt, now);
    assert.equal(saved.fullAt, builtAt);
    assert.equal(saved.entries.find(([key]) => key.includes(':outside:average'))[1].values[0].ts, builtAt - step / 2);

    mode = 'cold';
    windows.length = 0;
    run('historyReady=false; historySourceCache.clear(); historyCacheStartup=true; historyCacheFullAt=0;');
    snapshot.signature = 'changed source contract';
    await run('buildHistory()');
    assert.equal(windows.length, 42);
    assert.equal(run('historyReady'), false);
});

test('rolling startup history stays usable across restarts with an empty oldest day', async () => {
    const step = 900000, day = 96 * step, builtAt = Date.UTC(2026, 8, 21);
    const start = builtAt - 21 * day;
    const rows = Array.from({length: 20 * 96 + 3}, (_, i) => ({ts: start + day + i * step, val: 1000}));
    const windows = [], readyBeforeSql = [];
    let now = builtAt + step, snapshot, saved, run;
    class Clock extends Date {static now() {return now;}}
    run = engine({Date: Clock, nativeConfig: {historyDays: 21}, getState: () => null, setState() {}, log() {},
        historySourceSettings: async () => ({enabled: true, changesRelogInterval: 60}),
        readHistoryCache: async () => snapshot, writeHistoryCache: async value => {saved = value;},
        historyBackendReady: async () => {readyBeforeSql.push(run('historyReady')); return true;},
        fetchRows: async (id, from, to) => {
            windows.push([id, from, to]);
            return rows.filter(row => row.ts >= from && row.ts < to);
        }
    });
    run(`CFG.dp.pvPower='pv'; CFG.dp.houseMetersW=['house']; CFG.dp.wallboxesKW=[];
        CFG.dp.myPvDhwHistoryW=''; CFG.dp.myPvHeatingHistoryW=''; pause=async()=>{};
        buildForecast=()=>{}; getTimeWeightedHistory=fetchRows;`);
    const contract = await run('historyCacheContract(historyQueries())');
    snapshot = {signature: contract.signature, builtAt, fullAt: builtAt,
        entries: contract.sources.map(({key}) =>
            [key, {start, end: builtAt, values: rows.filter(row => row.ts < builtAt), empty: [[start, start + day]]}])};

    for (let restart = 1; restart <= 3; restart++) {
        if (restart === 3) {
            // Reproduce the expired prefix written by versions before the fix.
            snapshot = {...snapshot, entries: snapshot.entries.map(([key, item]) =>
                [key, {...item, empty: [[start, item.start], ...item.empty]}])};
        }
        run('historyReady=false; historySourceCache.clear(); historyCacheStartup=true; historyCacheFullAt=0; historyCacheSignature=null;');
        windows.length = 0;
        await run('buildHistory()');
        await new Promise(resolve => setImmediate(resolve));

        const currentStart = start + restart * step;
        assert.equal(readyBeforeSql.at(-1), true, `restart ${restart} must use the validated snapshot`);
        assert.deepEqual(windows, [
            ['pv', currentStart, start + day], ['pv', now - 3 * step, now],
            ['house', currentStart, start + day], ['house', now - 3 * step, now]
        ]);
        for (const [, item] of saved.entries) {
            assert.equal(item.start, currentStart);
            assert.deepEqual(JSON.parse(JSON.stringify(item.empty)), [[currentStart, start + day]]);
        }
        snapshot = saved;
        now += step;
    }
});
