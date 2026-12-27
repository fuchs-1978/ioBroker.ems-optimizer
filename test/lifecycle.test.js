'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function adapter(adapterCore = {}) {
    const adapterModule = {exports: {}};
    class Adapter {
        constructor() {
            this.namespace = 'ems.0';
            this.config = {globalWriteEnabled: true};
            this.log = Object.fromEntries(['warn', 'error', 'info', 'debug'].map(k => [k, () => {}]));
        }
        on() {}
    }
    const source = fs.readFileSync(path.join(__dirname, '../main.js'), 'utf8');
    const customRequire = name => name === '@iobroker/adapter-core' ? {Adapter, ...adapterCore}
        : name === 'node-schedule' ? {scheduleJob: () => ({cancel() {}})}
        : name.startsWith('./') ? require(path.join(__dirname, '..', name)) : require(name);
    vm.runInNewContext(source, {require: customRequire, module: adapterModule,
        __dirname: path.join(__dirname, '..'), console, setTimeout, clearTimeout});
    const instance = adapterModule.exports();
    instance.setStateAsync = async () => {};
    instance.setObjectNotExistsAsync = async () => {};
    instance.getObjectListAsync = async () => ({rows: []});
    instance.getStateAsync = async () => null;
    return instance;
}

test('daily diagnostics do not initialize displays after an interrupted startup', async () => {
    const a = adapter();
    a.dailySummary = {initialize: async () => {a.unloading = true;}};
    let displays = 0;
    a.operatorDiagnostics.initialize = async () => {displays++;};
    await a.startDailySummary();
    assert.equal(displays, 0);
});

test('engine timeouts release their handles and suppress callbacks once unloading starts', () => {
    const a = adapter();
    let fire;
    a.runtimeTimers = {setTimeout(callback) { fire = callback; return 17; }};
    const calls = [];
    assert.equal(a.scheduleEngineTimeout((...args) => calls.push(args), 500, 'first', 2), 17);
    assert.ok(a.timers.has(17));
    fire();
    assert.deepEqual(calls, [['first', 2]]);
    assert.equal(a.timers.size, 0);
    a.scheduleEngineTimeout(() => calls.push('late'), 500);
    a.unloading = true;
    fire();
    assert.deepEqual(calls, [['first', 2]]);
    assert.equal(a.timers.size, 0);
});

test('recorder reuses its mapping and observes the first notification after in-place configuration changes', t => {
    const a = adapter();
    const config = a.config;
    config.dataPointMapJson = '{"DP_PV_POWER":"pv.legacy","DP_ENERGY_PRICE_SERIES":"tariff.external"}';
    config.wb2PowerId = 'wallbox.old';
    const first = a.readMapping({forRecorder: true});
    assert.equal(a.readMapping({forRecorder: true}), first);
    assert.notEqual(a.readMapping(), first);
    assert.equal(first.DP_PV_POWER, 'pv.legacy');

    const shadow = a.shadowController;
    shadow.initialized = true;
    const mappingReads = t.mock.method(a, 'readMapping');
    t.mock.method(shadow, 'productionRecord', () => {});
    const received = [];
    const observe = shadow.diagnosticSampler.observe.bind(shadow.diagnosticSampler);
    t.mock.method(shadow.diagnosticSampler, 'observe', (id, ...args) => {
        received.push(id);
        return observe(id, ...args);
    });
    const receive = id => shadow.captureProduction(id, {val: 1, ack: true, q: 0, ts: Date.now()}, null);
    receive('pv.legacy');
    config.pvPowerId = 'pv.new';
    receive('pv.new');
    receive('pv.legacy');
    config.dataPointMapJson = '{"DP_PV_POWER":"pv.legacy-new","DP_ENERGY_PRICE_SERIES":"tariff.external"}';
    delete config.pvPowerId;
    receive('pv.legacy-new');
    config.wb2PowerId = 'wallbox.new';
    receive('wallbox.new');
    assert.deepEqual(received, ['pv.legacy', 'pv.new', 'pv.legacy-new', 'wallbox.new']);
    assert.equal(mappingReads.mock.callCount(), 5);
    assert.ok(mappingReads.mock.calls.every(call => call.arguments[0]?.forRecorder === true));

    config.energyPriceSource = 'energy-charts';
    assert.equal(a.readMapping({forRecorder: true}).DP_ENERGY_PRICE_SERIES, 'ems.0.Market.EnergyPrice_JSON');
    config.batteryDispatchMode = 'sunenergy-heads';
    config.batterySunEnergyInstance = 'sunenergyxt500.2';
    assert.equal(a.readMapping({forRecorder: true}).DP_BATTERY_SOC, 'sunenergyxt500.2.total.soc');
    assert.equal(first.DP_WB2_POWER, 'wallbox.old');
});

test('operator display initialization failure cannot disable existing daily sampling or create SQL requests', async () => {
    const a = adapter(), calls = [];
    a.operatorDiagnostics.initialize = async () => {throw new Error('display unavailable');};
    a.dailySummary = {initialize: async () => {}, sample: () => calls.push('sample'), report: () => ({})};
    a.debugRecorder.snapshot = () => ({control: {}});
    a.debugRecorder.own = () => null;
    a.registerSchedule = (expression, callback) => calls.push({expression, callback});
    a.sendTo = () => assert.fail('presentation initiated a SQL/backend request');
    await a.startDailySummary();
    assert.equal(calls[0], 'sample');
    assert.equal(calls[1].expression, '*/5 * * * * *');
    calls[1].callback(); assert.equal(calls[2], 'sample');
});

test('operator display writes stop with unload before further scheduled observations', async () => {
    const a = adapter(), writes = [];
    a.setStateAsync = async (id, state) => writes.push({id, state});
    await a.operatorDiagnostics.initialize();
    writes.length = 0;
    a.operatorDiagnostics.stop();
    a.operatorDiagnostics.publish({ts: Date.now()}, {});
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(writes, []);
});

test('stalled operator object setup does not hold up the existing sampler', async () => {
    const a = adapter(); let complete, samples = 0;
    a.operatorDiagnostics.initialize = () => new Promise(resolve => {complete = resolve;});
    a.dailySummary = {initialize: async () => {}, sample: () => samples++, report: () => ({})};
    a.debugRecorder.snapshot = () => ({control: {}}); a.debugRecorder.own = () => null;
    a.registerSchedule = () => {};
    await a.startDailySummary();
    assert.equal(samples, 1);
    complete();
});

test('source power history setup starts after output initialization and cannot hold up productive startup', async () => {
    const a = adapter(), order = [];
    for (const method of ['preloadStates', 'migrateBatteryCadence', 'startEngine', 'applyNativeVehicleSettings',
        'applyNativeEmsSettings', 'flushOwnWrites', 'persistBatteryCadenceMigration']) a[method] = async () => {};
    a.runEngine = () => {};
    a.publishMappingStatus = () => {};
    a.outputMetadata.refresh = async () => {};
    a.wallboxOutput.initialize = async () => {order.push('outputs-ready');};
    a.startDebug = a.startShadow = a.startMarketPrices = async () => {};
    let finish;
    a.sourcePowerHistory.initialize = () => {order.push('history-start'); return new Promise(resolve => {finish = resolve;});};
    await a.initializeAdapter();
    assert.deepEqual(order, ['outputs-ready', 'history-start']);
    assert.ok(a.sourcePowerHistoryInitialization);
    finish();
    await a.sourcePowerHistoryInitialization;
});

test('appliance phase metadata cannot delay productive startup and exact appliance power sources are preloaded', async () => {
    const a = adapter(), sources = [];
    a.config.devicePrograms = [{powerObject: 'tapo.dryer'}, {powerObject: 'tapo.dryer'}];
    a.config.deviceSetpoints = [{powerObject: 'tapo.fridge'}];
    a.subscribeForeignStatesAsync = async id => sources.push(id);
    a.getForeignStatesAsync = async () => ({});
    await a.preloadStates();
    assert.equal(sources.filter(id => id === 'tapo.dryer').length, 1);
    assert.ok(sources.includes('tapo.fridge'));
    a.config.devicePrograms = [];
    a.config.deviceSetpoints = [];
    const order = [];
    for (const method of ['preloadStates', 'migrateBatteryCadence', 'startEngine', 'applyNativeVehicleSettings',
        'applyNativeEmsSettings', 'flushOwnWrites', 'persistBatteryCadenceMigration', 'startDailySummary']) a[method] = async () => {};
    a.runEngine = () => {};
    a.publishMappingStatus = () => {};
    a.outputMetadata.refresh = async () => {};
    a.wallboxOutput.initialize = async () => {order.push('outputs-ready');};
    a.startDebug = a.startShadow = a.startMarketPrices = async () => {};
    a.sourcePowerHistory.initialize = async () => {};
    let finish;
    a.appliancePhases.initialize = () => {order.push('phase-learning'); return new Promise(resolve => {finish = resolve;});};
    await a.initializeAdapter();
    assert.deepEqual(order, ['outputs-ready', 'phase-learning']);
    finish();
    await a.appliancePhasesInitialization;
});

test('alpha84 connects actual command events, Modbus resets and the VM receipt without confusing database completion',async()=>{
    const a=adapter();let now=1000;
    const id='modbus.4.holdingRegisters.1000_Power';
    a.heaterWriteProof=new (require('../lib/heater-write-proof').HeaterWriteProof)(a.namespace,()=>now);
    a.heaterWriteProof.configure(id,{type:'state',common:{type:'number',read:false,write:true},
        native:{poll:false,regType:'holdingRegs'}});
    a.setForeignStateAsync=async()=>{
        a.onStateChange(id,{val:0,ack:false,ts:now,from:'system.adapter.ems.0'});
    };
    await a.writeRecordedForeignState(id,0);
    assert.equal(a.heaterWriteProof.zeroProof(id,a.getCachedState(id)),null,'database completion is insufficient');
    now++;
    a.onStateChange(id,{val:null,ack:true,ts:now,from:'system.adapter.modbus.4',q:0});
    assert.equal(a.heaterWriteProof.zeroProof(id,a.getCachedState(id)).kind,'write-only-modbus-reset');
    a.onStateChange(id,{val:3000,ack:false,ts:now,from:'system.adapter.javascript.0'});
    assert.equal(a.heaterWriteProof.zeroProof(id,a.getCachedState(id)),null,'external writer invalidates receipt');
});

test('recording integration uses private instance data and a matching published state timestamp only', async () => {
    const directory = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'ems-recording-integration-'));
    const a = adapter({getAbsoluteInstanceDataDir: instance => {
        assert.equal(instance.namespace, 'ems.0'); return directory;
    }});
    try {
        await a.startDecisionRecording();
        assert.ok(a.decisionRecordJournal);
        assert.equal(a.decisionRecordDelivery.publishIntervalMs, 5000);
        assert.equal(a.decisionRecordDelivery.maxPublishPerTick, 16);
        assert.equal(a.decisionRecordDelivery.maxWritesPerTick, 4);
        assert.equal(a.decisionRecordDelivery.maxOriginalsPerTick, 64);
        assert.equal(a.decisionRecordDelivery.maxVerificationSpanMs, 10000);
        assert.equal(a.decisionRecordDelivery.maxReadOriginalBytes, 2 * 1024 * 1024);
        assert.equal(a.decisionRecordDelivery.maxBatchBytes, 512 * 1024);
        assert.equal(a.decisionRecordDelivery.bundleOriginals, true);
        assert.equal(a.decisionRecordDelivery.maxQueriesPerTick, 1);
        assert.equal(a.decisionRecordDelivery.backoff, a.sqlDiagnosticBackoff);
        assert.equal(a.decisionRecordDelivery.writeBackoff, a.sqlWriteBackoff);
        a.sqlDiagnosticBackoff.fail('sql-query-error');
        assert.equal(a.sqlWriteBackoff.paused(), false, 'a reader failure cannot stop the production publisher');
        a.sqlWriteBackoff.observeLog({from: 'sql.0', severity: 'error', ts: Date.now(),
            message: 'Cannot insert (Errcode: 24)'}, 'sql.0');
        assert.equal(a.sqlWriteBackoff.paused(), true, 'real SQL resource failures still slow publication');
        const payload = '{"recordSession":"integration","recordSequence":1}';
        const receipt = await a.decisionRecordDelivery.publish(payload);
        assert.equal(receipt.publishedAt, a.getCachedState('ems.0.Debug.Shadow.DecisionRecord').ts);
        a.setCompatState = async () => {};
        const unknown = await a.decisionRecordDelivery.publish('different payload');
        assert.equal(unknown.publishedAt, undefined, 'an older cached publication cannot timestamp a new record');
        assert.ok(fs.existsSync(path.join(directory, 'decision-record-journal')));
    } finally {
        a.decisionRecordDelivery?.stop();
        await a.decisionRecordJournal?.close();
        fs.rmSync(directory, {recursive: true, force: true});
    }
});

test('recording restores the failure checkpoint independently of SQL and cannot use it to clear a fence', async () => {
    const Failures = require('../lib/sql-query-failures');
    const history = new Failures();
    history.capture({verificationId: 'decision-record:42', start: 1, end: 2, limit: 32,
        beganAt: 1, issued: true}, 'deadline', 'transport', 3);
    const directory = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'ems-failure-restore-'));
    const a = adapter({getAbsoluteInstanceDataDir: () => directory});
    a.getStateAsync = async id => {
        assert.equal(id, 'Debug.Shadow.RecordSQLFailures_JSON');
        return {val: JSON.stringify(history.report())};
    };
    a.sendTo = () => assert.fail('restoring diagnostics must not query SQL');
    try {
        await a.startDecisionRecording();
        assert.deepEqual(a.decisionRecordDelivery.queryFailures.report().failures, history.report().failures);
        assert.equal(a.decisionRecordDelivery.queryFailures.report().checkpointStatus, 'restored');
        assert.equal(a.decisionRecordDelivery.sqlConfirmed, 0);
        assert.equal(a.decisionRecordDelivery.queryCount, 0);
    } finally {
        a.decisionRecordDelivery?.stop(); await a.decisionRecordJournal?.close();
        fs.rmSync(directory, {recursive: true, force: true});
    }
});

test('independent SQL verification uses bounded database-only reads and observes completion only in callback', async () => {
    const a = adapter(); a.config.historyInstance = 'sql.0';
    a.getForeignObjectAsync = async id => id.startsWith('system.adapter.')
        ? {native: {dbtype: 'mysql', dbname: 'iobroker'}} : {common: {}};
    let complete; const calls = [];
    a.sendTo = (instance, command, message, callback) => {calls.push({instance, command, message}); complete = callback;};
    let done = false;
    const reading = a.readDecisionRecordHistory({start: 1000, end: 3000, limit: 32}).then(value => {
        done = true; return value;
    });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(done, false, 'issuing a query cannot prove backend completion');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].command, 'query');
    assert.match(calls[0].message, /name = 'ems\.0\.Debug\.Shadow\.DecisionRecord' AND type = 1/);
    assert.match(calls[0].message, /^SELECT id, type, VERSION\(\) AS ems_server_version FROM .*LIMIT 2;/);
    complete({result: [{id: 73, type: 1, ems_server_version: '10.11.14-MariaDB'}]});
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(done, false, 'metadata completion alone cannot prove original storage');
    assert.equal(calls.length, 2);
    assert.match(calls[1].message, /^SET STATEMENT max_statement_time=2, lock_wait_timeout=2 FOR SELECT/);
    assert.match(calls[1].message, /WHERE id = 73 AND ts >= 1000 AND ts <= 3000 AND EXISTS/);
    assert.match(calls[1].message, /ORDER BY ts ASC LIMIT 32;/);
    assert.doesNotMatch(calls[1].message, /UNION|COUNT|JOIN|id = \(SELECT/);
    complete({result: [{ts: 2000, val: null, ack: false, q: 64}]});
    const response = await reading;
    assert.equal(response.backendCompletionObserved, true);
    assert.equal(response.result[0].val, null);
    assert.equal(response.result[0].q, 64);
});

test('missing SQL configuration proves only a local non-invocation, never backend completion', async () => {
    const a = adapter(); let calls = 0; a.sendTo = () => {calls++;};
    const response = await a.readDecisionRecordHistory({start: 1000, end: 3000, limit: 32});
    assert.equal(calls, 0);
    assert.equal(response.backendCompletionObserved, false);
    assert.equal(response.backendRequestIssued, false);
    assert.match(response.localNotIssuedEvidence, /configuration/i);
});

test('SQL cache-only originals cannot retire the real journal; later database originals can', async () => {
    const Journal = require('../lib/decision-record-journal');
    const Delivery = require('../lib/decision-record-delivery');
    const directory = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'ems-db-only-'));
    let clock = 100000;
    const journal = new Journal({directory, now: () => clock});
    const a = adapter(); a.config.historyInstance = 'sql.0';
    a.getForeignObjectAsync = async key => key.startsWith('system.adapter.')
        ? {native: {dbtype: 'mysql', dbname: 'iobroker'}} : {common: {}};
    const cache = [], database = [], commands = [];
    a.sendTo = (instance, command, sql, callback) => {
        commands.push(command);
        // Faithful getHistory distinction: it can answer from unsaved cache.
        callback({result: command === 'getHistory' ? cache
            : /^SELECT id, type/.test(sql) ? [{id: 73, type: 1}] : database});
    };
    const delivery = new Delivery({journal, now: () => clock,
        publish: async val => {cache.push({ts: clock, val}); return {publishedAt: clock};},
        readHistory: options => a.readDecisionRecordHistory(options), minQueryGapMs: 1,
        checkIntervalMs: 10, queryTimeoutMs: 1000});
    try {
        await journal.initialize();
        await journal.append(JSON.stringify({schema: 2, recordSession: 'db-only', recordSequence: 1,
            timestamp: 1, event: {type: 'source.update', sampleSequence: 1,
                state: {val: null, ts: 1, lc: 1, ack: false, q: 64}}}));
        await delivery.tick();
        assert.equal(cache.length, 1);
        assert.equal(delivery.sqlConfirmed, 0, 'a cached original is not a persisted SQL proof');
        assert.equal((await journal.readBatch({limit: 4})).length, 1);
        assert.deepEqual(commands, ['query', 'query'], 'cold lookup then database-only history');
        database.push(...cache); clock += 5000;
        await delivery.tick();
        assert.equal(delivery.sqlConfirmed, 1);
        assert.equal((await journal.readBatch({limit: 4})).length, 0);
        assert.deepEqual(commands, ['query', 'query', 'query', 'query'], 'empty result invalidated ID; later lookup still cannot prove storage');
    } finally {delivery.stop(); await journal.close(); fs.rmSync(directory, {recursive:true,force:true});}
});

test('diagnostic pump sources are read and subscribed by exact ID without namespace expansion', async () => {
    const a = adapter(); a.config.diagnosticPumpSourcesJson = '["pump.namespace"]';
    a.readMapping = () => ({}); a.batteryHeadSourceIds = () => [];
    const reads = [], subscriptions = [];
    a.getForeignStatesAsync = async pattern => {reads.push(pattern); return {};};
    a.subscribeForeignStatesAsync = async pattern => {subscriptions.push(pattern);};
    await a.preloadStates();
    assert.ok(reads.includes('pump.namespace'));
    assert.ok(subscriptions.includes('pump.namespace'));
    assert.equal(reads.includes('pump.namespace.*'), false);
    assert.equal(subscriptions.includes('pump.namespace.*'), false);
});

test('unload requests every independent actuator stop before waiting for journal completion', async () => {
    const a = adapter(); const steps = [];
    a.engineContext = {};
    a.runEngine = source => steps.push(source.match(/stop\w+Output/)[0]);
    a.wallboxOutput.waitForIdle = async () => {};
    a.wallboxOutput.stopAll = async () => steps.push('wallbox');
    a.getForeignObjectAsync = async () => null;
    a.runShadow = method => {steps.push(method);};
    a.decisionRecordDelivery = {stop: () => steps.push('delivery-stop')};
    a.decisionRecordJournal = {close: async () => steps.push('journal-close')};
    await a.prepareUnload({allowHandoff: false});
    for (const stop of ['stopDhwOutput', 'stopBatteryOutput', 'stopHeatingOutput', 'stopHeatPumpOutput', 'wallbox'])
        assert.ok(steps.indexOf(stop) < steps.indexOf('finishRecording'), stop);
    assert.ok(steps.indexOf('delivery-stop') < steps.indexOf('stopDhwOutput'), 'quiesce diagnostic transport without awaiting it');
    assert.ok(steps.indexOf('beginShutdown') < steps.indexOf('stopDhwOutput'));
    assert.ok(steps.indexOf('finishRecording') < steps.indexOf('journal-close'));
});

test('normal SunEnergy restart waits for pending feedback while independent stops run', async () => {
    for (const allowHandoff of [true, false]) {
        const a = adapter();
        Object.assign(a.config, {batteryDispatchMode: 'sunenergy-heads', batteryPresent: true,
            batteryControlEnabled: true, batteryProductionArmed: true, globalWriteEnabled: true});
        a.engineContext = {};
        const steps = [];
        let checks = 0;
        a.runEngine = source => {
            if (source.includes('batteryHasUnconfirmedWriteOnRestart')) return ++checks < 3;
            steps.push(source.match(/stop\w+Output/)[0]);
        };
        a.getForeignObjectAsync = async () => ({common: {enabled: true}, native: {...a.config}});
        a.wallboxOutput.waitForIdle = async () => {};
        a.wallboxOutput.stopAll = async () => {};
        await a.prepareUnload({allowHandoff});
        assert.equal(checks, allowHandoff ? 3 : 0);
        assert.equal(steps.indexOf('stopBatteryOutput'), allowHandoff ? 3 : 1);
    }
});

test('SunEnergy unload persists a confirmed handoff only when the output stays armed', async () => {
    for (const released of [true, false]) {
        const a = adapter();
        Object.assign(a.config, {batteryDispatchMode: 'sunenergy-heads', batteryPresent: true,
            batteryControlEnabled: true, batteryProductionArmed: true, globalWriteEnabled: true});
        a.engineContext = {};
        const calls = [];
        a.runEngine = source => {
            calls.push(source);
            return source.includes('prepareBatteryHeadsRestartHandoff');
        };
        a.getForeignObjectAsync = async () => ({common: {enabled: true},
            native: {...a.config, batteryControlEnabled: released}});
        a.wallboxOutput.waitForIdle = async () => {};
        a.wallboxOutput.stopAll = async () => {};
        await a.prepareUnload();
        assert.equal(calls.some(s => s.includes('prepareBatteryHeadsRestartHandoff')), released);
        assert.equal(calls.some(s => s.includes('stopBatteryOutput')), !released);
    }
});

test('recorded foreign write distinguishes attempt/transport from raw actuator ACK and keeps safety errors', async () => {
    const a = adapter(); const events = [];
    a.shadowController.commandEvent = (stage, id, value, token, error) => {
        events.push({stage, id, value, token, error}); return token || 'session:command:1';
    };
    a.setForeignStateAsync = async () => {};
    await a.writeRecordedForeignState('charger', 6);
    assert.deepEqual(events.map(e => e.stage), ['attempt', 'transport_complete']);
    assert.equal(events[1].token, 'session:command:1');
    events.length = 0; a.setForeignStateAsync = async () => {throw Error('transport failed');};
    await assert.rejects(a.writeRecordedForeignState('charger', 6), /transport failed/);
    assert.deepEqual(events.map(e => e.stage), ['attempt', 'transport_error']);
    // Optional recording failure cannot reject the actual output operation.
    a.shadowController.commandEvent = () => {throw Error('diagnostics unavailable');};
    let writes = 0; a.setForeignStateAsync = async () => {writes++;};
    await a.writeRecordedForeignState('charger', 0); assert.equal(writes, 1);
});

test('SunEnergy timing starts at the guarded transport and a foreign GS write interrupts it before cache rejection', async () => {
    const a = adapter(), stages = [];
    a.config.batteryDispatchMode = 'sunenergy-heads';
    const id = 'sunenergyxt500.0.heads.1.control.GS';
    a.shadowController.commandEvent = (stage, _id, _value, token) => {stages.push(stage); return token || 'cmd:1';};
    a.shadowController.beginBatteryFeedbackTiming = (target, value, token) => {
        stages.push('timing');
        assert.deepEqual([target, value, token], [id, -99, 'cmd:1']);
    };
    a.setForeignStateAsync = async () => { stages.push('write'); };
    await a.writeRecordedForeignState(id, -99);
    assert.deepEqual(stages, ['attempt', 'timing', 'write', 'transport_complete']);
    const interrupt = [];
    a.shadowController.captureForeignBatteryHeadGsWrite = target => interrupt.push(target);
    const now = Date.now();
    a.stateCache.set(id, {val: 0, ack: true, ts: now, from: 'system.adapter.sunenergyxt500.0'});
    a.onStateChange(id, {val: -99, ack: false, ts: now - 1000, from: 'system.adapter.javascript.0'});
    a.onStateChange(id, {val: -99, ack: false, ts: now - 1000, from: `system.adapter.${a.namespace}`});
    assert.deepEqual(interrupt, [id]);
    assert.equal(a.getCachedState(id).val, 0);
});

test('native settings and startup invalidation finish before outputs and schedules start', async () => {
    const a = adapter();
    const steps = [];
    a.preloadStates = async () => {
        for (const id of ['Plan.Valid', 'Control.Valid', 'System.DataValid'])
            a.stateCache.set(`ems.0.${id}`, {val: true, ts: 1, ack: true});
    };
    a.startEngine = async () => steps.push('load');
    a.applyNativeVehicleSettings = async () => steps.push('vehicles');
    a.applyNativeEmsSettings = async () => steps.push('native');
    a.publishMappingStatus = () => {};
    a.runEngine = source => steps.push(source.startsWith('// Objects') ? 'bootstrap' : source);
    a.wallboxOutput.initialize = async () => {
        assert.ok(steps.includes('native'));
        assert.equal(a.getCachedState('ems.0.Plan.Valid').val, false);
        assert.equal(a.getCachedState('ems.0.Plan.LastUpdate').val, 0);
        assert.ok(!steps.includes('bootstrap'));
        steps.push('outputs');
    };
    await a.onReady();
    assert.ok(steps.indexOf('outputs') < steps.indexOf('bootstrap'));
    assert.ok(steps.indexOf('native') < steps.indexOf('updateVehicles(); updateDhwSimulation(); updateHeatingSimulation(); observe();'));
});

test('alpha20 cadence migration persists only the old default and leaves permissions and custom cycles intact', async () => {
    for (const [version, cycle, expected] of [['0.17.0-alpha.19', 2, 1],
        ['0.17.0-alpha.17', 2, 1], ['0.17.0-alpha.20', 2, 2],
        ['0.17.0-alpha.19', 5, 5], ['', 2, 2]]) {
        const a = adapter();
        a.stateCache.set('ems.0.System.Version', {val: version, ack: true});
        a.config.batteryCycleS = cycle;
        a.config.batteryProductionArmed = false;
        const patches = [];
        a.extendForeignObjectAsync = async (id, patch) => patches.push({id, patch: JSON.parse(JSON.stringify(patch))});
        await a.migrateBatteryCadence();
        assert.deepEqual(patches, [], 'native persistence must wait for output ownership initialization');
        await a.persistBatteryCadenceMigration();
        assert.equal(a.config.batteryCycleS, expected);
        assert.equal(a.config.batteryProductionArmed, false);
        assert.deepEqual(patches, cycle !== expected
            ? [{id: 'system.adapter.ems.0', patch: {native: {batteryCycleS: 1}}}] : []);
    }
});

test('failed cadence persistence cannot abort initialized control or alter other native settings', async () => {
    const a = adapter();
    a.stateCache.set('ems.0.System.Version', {val: '0.17.0-alpha.19', ack: true});
    a.config.batteryCycleS = 2;
    a.extendForeignObjectAsync = async () => { throw new Error('DB unavailable'); };
    const warnings = [];
    a.log.warn = message => warnings.push(message);
    await a.migrateBatteryCadence();
    await a.persistBatteryCadenceMigration();
    assert.equal(a.config.batteryCycleS, 1);
    assert.equal(a.config.globalWriteEnabled, true);
    assert.equal(a.batteryCadenceMigrationPending, true);
    assert.match(warnings[0], /saving the Admin cycle failed/);
});

test('asynchronous object reads cannot restore an old control value over new native settings', async () => {
    const a = adapter();
    const id = 'ems.0.Control.Valid';
    const old = {val: true, ts: 1, ack: true};
    a.stateCache.set(id, old);
    let finishRead;
    let readStarted;
    const reading = new Promise(resolve => { readStarted = resolve; });
    a.getStateAsync = () => new Promise(resolve => { finishRead = resolve; readStarted(); });
    const creating = a.queueCompatState(id, false);
    await reading;
    const writing = a.setCompatState(id, false);
    finishRead(old);
    await creating;
    await writing;
    assert.equal(a.getCachedState(id).val, false);
});

test('own-state database echoes cannot roll back newer pending decisions', async () => {
    const a = adapter();
    const id = 'ems.0.Control.Valid';
    let finish;
    let writeStarted;
    const started = new Promise(resolve => { writeStarted = resolve; });
    a.setStateAsync = () => new Promise(resolve => { finish = resolve; writeStarted(); });
    const writing = a.setCompatState(id, false);
    await started;
    a.onStateChange(id, {val: true, ts: Date.now(), ack: true});
    assert.equal(a.getCachedState(id).val, false);
    finish();
    await writing;
});

test('unchanged own-state values preserve lc while publishing a fresh ts', async () => {
    const a = adapter();
    a.stateCache.set('ems.0.x', {val: 6, ts: 100, lc: 50});
    await a.setCompatState('ems.0.x', 6);
    assert.equal(a.getCachedState('ems.0.x').lc, 50);
    assert.ok(a.getCachedState('ems.0.x').ts > 100);
});

test('late echoes stay ordered even after all write promises have completed', async () => {
    const a = adapter();
    const echoes = [];
    a.setStateAsync = async (id, state) => echoes.push({...state});
    await a.setCompatState('ems.0.Control.Valid', true);
    await a.setCompatState('ems.0.Control.Valid', false);
    a.onStateChange('ems.0.Control.Valid', echoes[0]);
    assert.equal(a.getCachedState('ems.0.Control.Valid').val, false);
    a.onStateChange('ems.0.Control.Valid', echoes[1]);
    assert.equal(a.getCachedState('ems.0.Control.Valid').val, false);
    assert.ok(echoes[1].ts > echoes[0].ts);
});

test('unload waits for initializing output ownership before deciding what to stop', async () => {
    const a = adapter();
    let finishInitialization;
    let initialized = false;
    let stopChecked = false;
    a.outputInitialization = new Promise(resolve => { finishInitialization = () => {
        initialized = true; resolve();
    }; });
    a.wallboxOutput.waitForIdle = async () => {};
    a.getForeignObjectAsync = async () => ({common: {enabled: false}});
    a.wallboxOutput.hasActiveOwnedOutput = () => initialized;
    a.wallboxOutput.stopAll = async () => {
        assert.equal(initialized, true);
        stopChecked = true;
    };
    const stopping = a.prepareUnload();
    assert.equal(stopChecked, false);
    finishInitialization();
    await stopping;
    assert.equal(stopChecked, true);
});

test('queued nonzero EHZ write rechecks master release before reaching actuator', async () => {
    const a = adapter();
    const writes = [];
    a.allowedForeignWriteIds.add('heater');
    a.stateCache.set('ems.0.System.RealOutputsEnabled', {val: true});
    a.setForeignStateAsync = async (id, val) => writes.push({id, val});
    let failure;
    assert.equal(a.writeForeignStateGuarded('heater', 3000, error => { failure = error; }), true);
    a.stateCache.set('ems.0.System.RealOutputsEnabled', {val: false});
    await Promise.allSettled([...a.pendingForeignWrites]);
    await Promise.resolve();
    assert.equal(writes.length, 0);
    assert.ok(failure);
});

test('foreign write failure is reported to output controller', async () => {
    const a = adapter();
    a.allowedForeignWriteIds.add('heater');
    a.stateCache.set('ems.0.System.RealOutputsEnabled', {val: true});
    a.setForeignStateAsync = async () => { throw new Error('link down'); };
    let failure;
    a.writeForeignStateGuarded('heater', 1000, error => { failure = error; });
    await Promise.allSettled([...a.pendingForeignWrites]);
    await Promise.resolve();
    assert.match(failure.message, /link down/);
});

test('unload drains pending actuator write before final zero and suppresses future callbacks', async () => {
    const a = adapter();
    const writes = [];
    a.allowedForeignWriteIds.add('heater');
    a.stateCache.set('ems.0.System.RealOutputsEnabled', {val: true});
    let completePositive;
    let positiveStarted;
    const started = new Promise(resolve => { positiveStarted = resolve; });
    a.setForeignStateAsync = (id, val) => val > 0 ? new Promise(resolve => {
        completePositive = () => { writes.push(val); resolve(); };
        positiveStarted();
    }) : Promise.resolve(writes.push(val));
    a.getForeignObjectAsync = async () => ({common: {enabled: false}});
    a.wallboxOutput.waitForIdle = async () => {};
    a.wallboxOutput.stopAll = async () => {};
    a.wallboxOutput.hasActiveOwnedOutput = () => false;
    a.engineContext = {};
    a.runEngine = source => source.includes('stopDhwOutput') && a.writeForeignStateGuarded('heater', 0);
    a.writeForeignStateGuarded('heater', 2000);
    await started;
    const unloading = a.prepareUnload();
    assert.equal(a.writeForeignStateGuarded('heater', 5000), false);
    completePositive();
    await unloading;
    assert.deepEqual(writes, [2000, 0]);
});

test('normal safe zero is serialized behind earlier in-flight EHZ command', async () => {
    const a = adapter();
    const completed = [];
    let finishPositive;
    let positiveStarted;
    const started = new Promise(resolve => { positiveStarted = resolve; });
    a.allowedForeignWriteIds.add('heater');
    a.stateCache.set('ems.0.System.RealOutputsEnabled', {val: true});
    a.setForeignStateAsync = async (id, val) => {
        if (val > 0) await new Promise(resolve => { finishPositive = resolve; positiveStarted(); });
        completed.push(val);
    };
    a.writeForeignStateGuarded('heater', 3000);
    await started;
    a.writeForeignStateGuarded('heater', 0);
    assert.equal(completed.length, 0);
    finishPositive();
    await Promise.allSettled([...a.pendingForeignWrites]);
    assert.deepEqual(completed, [3000, 0]);
});

test('early startup failure attempts cleanup and warns about unvalidated inherited outputs', async () => {
    const a = adapter();
    let stopped = false;
    const errors = [];
    a.log.error = message => errors.push(message);
    a.initializeAdapter = async () => { throw new Error('state connection failed'); };
    a.prepareUnload = async options => { assert.equal(options.allowHandoff, false); stopped = true; };
    await a.onReady();
    assert.equal(stopped, true);
    assert.ok(errors.some(message => message.includes('ownership could not yet be validated')));
});

test('startup database and cleanup failure still logs the manual intervention requirement', async () => {
    const a = adapter();
    const errors = [];
    a.log.error = message => errors.push(message);
    a.initializeAdapter = async () => { throw new Error('database unavailable'); };
    a.prepareUnload = async () => { throw new Error('cleanup database unavailable'); };
    a.setStateAsync = async () => { throw new Error('connection database unavailable'); };
    await a.onReady();
    assert.ok(errors.some(message => message.includes('check physical outputs manually')));
    assert.ok(errors.some(message => message.includes('Cannot publish failed connection')));
});

for (const withStop of [false, true]) test(
    `new lower EHZ budget supersedes queued increase and preserves stop=${withStop}`, async () => {
        const a = adapter();
        const completed = [];
        let finishPositive;
        let positiveStarted;
        const started = new Promise(resolve => { positiveStarted = resolve; });
        a.allowedForeignWriteIds.add('heater');
        a.stateCache.set('ems.0.System.RealOutputsEnabled', {val: true});
        a.setForeignStateAsync = async (id, val) => {
            if (val === 1000) await new Promise(resolve => { finishPositive = resolve; positiveStarted(); });
            completed.push(val);
        };
        a.writeForeignStateGuarded('heater', 1000);
        await started;
        a.writeForeignStateGuarded('heater', 6000);
        if (withStop) a.writeForeignStateGuarded('heater', 0);
        a.writeForeignStateGuarded('heater', 3000);
        finishPositive();
        await Promise.allSettled([...a.pendingForeignWrites]);
        assert.deepEqual(completed, withStop ? [1000, 0, 3000] : [1000, 3000]);
    });

test('a later safe stop cancels older queued increases before they reach the heater', async () => {
    const a = adapter();
    const completed = [];
    let finishPositive;
    let positiveStarted;
    const started = new Promise(resolve => { positiveStarted = resolve; });
    a.allowedForeignWriteIds.add('heater');
    a.stateCache.set('ems.0.System.RealOutputsEnabled', {val: true});
    a.setForeignStateAsync = async (id, val) => {
        if (val === 3000) await new Promise(resolve => { finishPositive = resolve; positiveStarted(); });
        completed.push(val);
    };
    a.writeForeignStateGuarded('heater', 3000);
    await started;
    a.writeForeignStateGuarded('heater', 6000);
    a.writeForeignStateGuarded('heater', 0);
    finishPositive();
    await Promise.allSettled([...a.pendingForeignWrites]);
    assert.deepEqual(completed, [3000, 0]);
});

test('startup-failure cleanup never prepares restart handoff for an active owned charger', async () => {
    const a = adapter();
    a.config = {globalWriteEnabled: true, controlEnabled: true, wb2Present: true,
        wb2ControlEnabled: true, wb2ProductionArmed: true};
    a.getForeignObjectAsync = async () => ({common: {enabled: true}, native: {...a.config}});
    a.wallboxOutput.devices = [{wb: 2, owned: true}];
    a.wallboxOutput.waitForIdle = async () => {};
    a.wallboxOutput.hasActiveOwnedOutput = () => true;
    let stopped = false;
    a.wallboxOutput.stopAll = async () => { stopped = true; };
    await a.prepareUnload({allowHandoff: false});
    assert.equal(stopped, true);
    assert.equal(a.getCachedState('ems.0.Control.RestartHandoffActive').val, false);
});

test('late history response after unload cannot restart planner or outputs', async () => {
    const a = adapter();
    let response;
    let calls = 0;
    a.sendTo = (instance, command, message, callback) => { response = callback; };
    a.compatSendTo('sql.0', 'getHistory', {}, () => calls++);
    a.unloading = true;
    response({result: []});
    assert.equal(calls, 0);
});

test('shadow initialization schedules only diagnostics and passes its own series to SQL', async () => {
    const a = adapter();
    a.startDecisionRecording = async () => {};
    const order = [];
    const ids = ['ems.0.Debug.Shadow.Targets.Wallbox0_W', 'ems.0.Debug.Shadow.Valid'];
    a.shadowController = {
        historyIds: ids,
        initialize: async () => { order.push('objects'); },
        tick: () => { order.push('preview'); }
    };
    a.shadowHistory = {initialize: async actual => {
        assert.deepEqual(actual, ids);
        order.push('sql');
    }};
    const scheduled = [];
    a.registerSchedule = (expression, callback) => {
        assert.ok(['* * * * * *', '*/1 * * * *'].includes(expression));
        scheduled.push(callback);
        order.push('schedule');
    };
    a.setForeignStateAsync = () => assert.fail('shadow setup wrote an actuator');
    a.runEngine = () => assert.fail('shadow setup ran production code in live context');
    await a.startShadow();
    assert.deepEqual(order, ['objects', 'preview', 'schedule', 'schedule', 'schedule', 'sql']);
    scheduled[0]();
    assert.equal(order.at(-1), 'preview');
});

test('unload during shadow initialization prevents later preview, schedules and SQL setup', async () => {
    const a = adapter();
    a.startDecisionRecording = async () => {};
    let ready;
    let announce;
    const initialized = new Promise(resolve => { announce = resolve; });
    a.shadowController = {
        initialize: () => new Promise(resolve => { ready = resolve; announce(); }),
        tick: () => assert.fail('late preview')
    };
    a.shadowHistory = {initialize: () => assert.fail('late SQL setup')};
    a.registerSchedule = () => assert.fail('late diagnostic schedule');
    const pending = a.startShadow();
    await initialized;
    a.unloading = true;
    ready();
    await pending;
});

test('shadow errors are contained and never enter productive write handling', () => {
    const a = adapter();
    let warned = false;
    a.warnDebug = () => { warned = true; };
    a.shadowController = {tick: () => { throw new Error('preview failure'); }};
    a.writeForeignStateGuarded = () => assert.fail('diagnostic error caused a foreign write');
    assert.equal(a.runShadow('tick'), false);
    assert.equal(warned, true);
});

test('asynchronous shadow errors cannot escape the diagnostic scheduler', async () => {
    const a = adapter();
    let warned = false;
    a.warnDebug = () => { warned = true; };
    a.shadowController = {tick: async () => { throw new Error('async preview failure'); }};
    assert.equal(await a.runShadow('tick'), false);
    assert.equal(warned, true);
});

test('a diagnostic SQL stop error cannot skip actuator shutdown', async () => {
    const a = adapter();
    let stopped = false;
    a.shadowHistory = {stop: () => { throw new Error('diagnostic stop failure'); }};
    a.getForeignObjectAsync = async () => ({common: {enabled: false}});
    a.wallboxOutput.stopAll = async () => { stopped = true; };
    await a.prepareUnload({allowHandoff: false});
    assert.equal(stopped, true);
});

test('real engine startup and shutdown with default configuration never writes an actuator', async () => {
    const a = adapter();
    a.config = JSON.parse(fs.readFileSync(path.join(__dirname, '../io-package.json'))).native;
    const stored = new Map();
    const foreignWrites = [];
    const errors = [];
    a.log.error = message => errors.push(message);
    a.preloadStates = async () => {};
    a.setStateAsync = async (id, value, ack) => stored.set(id,
        typeof value === 'object' && value !== null ? {...value}
            : {val: value, ack: Boolean(ack), ts: Date.now()});
    a.getStateAsync = async id => stored.get(id) || null;
    a.getForeignStateAsync = async () => null;
    a.getForeignObjectAsync = async () => null;
    a.subscribeForeignStatesAsync = async () => {};
    a.setForeignStateAsync = async (id, value) => foreignWrites.push({id, value});
    await a.onReady();
    await a.debugInitialization;
    assert.equal(stored.get('info.connection').val, true, errors.join('\n'));
    assert.equal(a.getCachedState('ems.0.System.RealOutputsEnabled').val, false);
    assert.equal(a.getCachedState('ems.0.Plan.Valid').val, false);
    assert.equal(a.wallboxOutput.ready, true);
    for (const suffix of ['Control.FineRegulator', 'Devices.Battery.OutputSetpointId',
        'Devices.MyPV_Heating.OutputSetpointId', 'Devices.HeatPump.RequestedMode'])
        assert.ok(a.knownObjects.has(`ems.0.${suffix}`), `Missing engine object ${suffix}`);
    await a.prepareUnload({allowHandoff: false});
    assert.equal(foreignWrites.length, 0);
    assert.equal(errors.length, 0, errors.join('\n'));
});

function extensionOutput(device = 'Battery') {
    const a = adapter();
    const prefix = device === 'Battery' ? 'battery' : device === 'MyPV_DHW' ? 'dhw' : 'heating';
    const id = device === 'Battery' ? 'sunenergyxt500.0.heads.1.control.GS'
        : device === 'MyPV_DHW' ? 'modbus.4.power' : 'modbus.5.power';
    Object.assign(a.config, {[`${prefix}SetpointId`]: id, [`${prefix}Present`]: true,
        [`${prefix}ControlEnabled`]: true, [`${prefix}ProductionArmed`]: true});
    a.allowedForeignWriteIds.add(id);
    a.stateCache.set('ems.0.System.RealOutputsEnabled', {val: true});
    for (const name of ['Present', 'ControlEnabled', 'DriverReady', 'OutputOwned', 'Release'])
        a.stateCache.set(`ems.0.Devices.${device}.${name}`, {val: true});
    a.stateCache.set(`ems.0.Devices.${device}.OutputSetpointId`, {val: id});
    a.engineContext = {};
    const physical = device === 'Battery' ? {eligible: true, canCharge: true, canDischarge: true,
        maxChargeW: 2400, maxDischargeW: 2400, reason: 'ready'} : {release: true, thermalCapW: 6000};
    const electrical = {allowed: true, reason: 'ready'};
    a.runEngine = source => source.includes('checkQueuedElectricalOutput') ? electrical : physical;
    const writes = [];
    a.setForeignStateAsync = async (target, value) => writes.push({target, value});
    return {a, id, physical, electrical, writes};
}

for (const value of [-100, 100]) {
    test(`signed GS ${value} respects durable ownership and global output gates`, async () => {
        const {a, id, writes} = extensionOutput();
        let persist;
        const pending = new Promise(resolve => { persist = resolve; });
        a.pendingOwnWrites.set('ems.0.Devices.Battery.OutputOwned', pending);
        assert.equal(a.writeForeignStateGuarded(id, value), true);
        await Promise.resolve();
        assert.equal(writes.length, 0);
        persist();
        await Promise.allSettled([...a.pendingForeignWrites]);
        assert.deepEqual(writes.map(write => write.value), [value]);
        a.config.globalWriteEnabled = false;
        assert.equal(a.writeForeignStateGuarded(id, value), false);
        assert.equal(a.writeForeignStateGuarded(id, 0), true);
        await Promise.allSettled([...a.pendingForeignWrites]);
        assert.deepEqual(writes.map(write => write.value), [value, 0]);
    });
    test(`queued GS ${value} rechecks SoC direction and magnitude`, async () => {
        for (const change of ['direction', 'cap', 'driver']) {
            const {a, id, physical, writes} = extensionOutput();
            a.writeForeignStateGuarded(id, value);
            if (change === 'direction') physical[value < 0 ? 'canCharge' : 'canDischarge'] = false;
            if (change === 'cap') physical[value < 0 ? 'maxChargeW' : 'maxDischargeW'] = 50;
            if (change === 'driver') a.stateCache.set('ems.0.Devices.Battery.DriverReady', {val: false});
            await Promise.allSettled([...a.pendingForeignWrites]);
            assert.equal(writes.length, 0, change);
        }
    });
}

test('failed ownership persistence blocks an actuator even if cache already reports ownership', async () => {
    const {a, id, writes} = extensionOutput();
    let fail;
    const pending = new Promise((resolve, reject) => { fail = reject; });
    a.pendingOwnWrites.set('ems.0.Devices.Battery.OutputOwned', pending);
    a.writeForeignStateGuarded(id, -100);
    fail(new Error('database failure'));
    a.pendingOwnWrites.delete('ems.0.Devices.Battery.OutputOwned');
    await Promise.allSettled([...a.pendingForeignWrites]);
    assert.equal(writes.length, 0);
});

for (const device of ['Battery', 'MyPV_DHW', 'MyPV_Heating']) {
    test(`${device} cannot forget failed durable reservation on a later retry`, async () => {
        const {a, id, writes} = extensionOutput(device);
        const key = `ems.0.Devices.${device}.${device === 'Battery'
            ? 'OutputReservedCharge_W' : 'OutputReservedPhase1_W'}`;
        a.setStateAsync = async () => { throw new Error('reservation database unavailable'); };
        await assert.rejects(a.setCompatState(key, 100));
        await Promise.resolve();
        assert.equal(a.pendingOwnWrites.has(key), false);
        assert.equal(a.getCachedState(key).val, 100);
        a.writeForeignStateGuarded(id, device === 'Battery' ? -100 : 100);
        await Promise.allSettled([...a.pendingForeignWrites]);
        assert.equal(writes.length, 0);
        a.setStateAsync = async () => {};
        await a.setCompatState(key, 100);
        a.writeForeignStateGuarded(id, device === 'Battery' ? -100 : 100);
        await Promise.allSettled([...a.pendingForeignWrites]);
        assert.equal(writes.length, 1);
    });
    test(`${device} waits for persisted high-water reserve before sending any nonzero`, async () => {
        const {a, id, writes} = extensionOutput(device);
        const key = `ems.0.Devices.${device}.${device === 'Battery'
            ? 'OutputUnobservedCommand_W' : 'OutputReservationState_JSON'}`;
        let persist;
        a.pendingOwnWrites.set(key, new Promise(resolve => { persist = resolve; }));
        a.writeForeignStateGuarded(id, 100);
        await Promise.resolve();
        assert.equal(writes.length, 0);
        persist();
        await Promise.allSettled([...a.pendingForeignWrites]);
        assert.equal(writes.length, 1);
    });
    test(`${device} rechecks electrical limits after waiting for durable output state`, async () => {
        const {a, id, writes, electrical} = extensionOutput(device);
        let persist;
        a.pendingOwnWrites.set(`ems.0.Devices.${device}.OutputOwned`,
            new Promise(resolve => { persist = resolve; }));
        a.writeForeignStateGuarded(id, 100);
        await Promise.resolve();
        electrical.allowed = false;
        electrical.reason = 'Netzbetreiberlimit oder Hausanschluss hat sich geaendert';
        persist();
        await Promise.allSettled([...a.pendingForeignWrites]);
        assert.equal(writes.length, 0);
    });
}

test('surrounding Admin whitespace cannot bypass device-specific queued output guards', async () => {
    for (const device of ['Battery', 'MyPV_Heating']) {
        const {a, id, writes} = extensionOutput(device);
        a.config[device === 'Battery' ? 'batterySetpointId' : 'heatingSetpointId'] = ` ${id} `;
        a.writeForeignStateGuarded(id, 100);
        a.stateCache.set(`ems.0.Devices.${device}.DriverReady`, {val: false});
        await Promise.allSettled([...a.pendingForeignWrites]);
        assert.equal(writes.length, 0);
    }
});

test('queued heating write rechecks actual cooling permission and reduced thermal cap', async () => {
    for (const change of ['cooling', 'cap', 'inhibit']) {
        const {a, id, physical, writes} = extensionOutput('MyPV_Heating');
        a.writeForeignStateGuarded(id, 3000);
        if (change === 'cooling') physical.release = false;
        if (change === 'cap') physical.thermalCapW = 1000;
        if (change === 'inhibit') a.stateCache.set('ems.0.Config.HeatingInhibit', {val: true});
        await Promise.allSettled([...a.pendingForeignWrites]);
        assert.equal(writes.length, 0, change);
    }
});

test('former actuator target only accepts zero and other outputs reject negative watts', async () => {
    const {a, id, writes} = extensionOutput();
    a.zeroOnlyForeignWriteIds.add(id);
    assert.equal(a.writeForeignStateGuarded(id, -100), false);
    assert.equal(a.writeForeignStateGuarded(id, 100), false);
    a.unloading = true;
    assert.equal(a.writeForeignStateGuarded(id, 0), true);
    await Promise.allSettled([...a.pendingForeignWrites]);
    assert.equal(writes.length, 1);
    const heater = extensionOutput('MyPV_Heating');
    assert.equal(heater.a.writeForeignStateGuarded(heater.id, -100), false);
});

test('a broken stop callback cannot skip other owned outputs during unload', async () => {
    const a = adapter();
    a.engineContext = {};
    const calls = [];
    a.runEngine = source => {
        calls.push(source);
        if (source.includes('stopDhwOutput')) throw new Error('broken heater cleanup');
    };
    a.wallboxOutput.waitForIdle = async () => {};
    a.wallboxOutput.stopAll = async () => {};
    a.getForeignObjectAsync = async () => null;
    await a.prepareUnload({allowHandoff: false});
    for (const name of ['stopDhwOutput', 'stopBatteryOutput', 'stopHeatingOutput', 'stopHeatPumpOutput'])
        assert.ok(calls.some(source => source.includes(name)), name);
});

test('a stalled battery write cannot defer independent heater and wallbox stop requests', async () => {
    const a = adapter();
    let finishBattery;
    a.pendingForeignWrites.add(new Promise(resolve => { finishBattery = resolve; }));
    a.engineContext = {};
    const stopped = [];
    a.runEngine = source => stopped.push(source);
    a.wallboxOutput.waitForIdle = async () => {};
    a.wallboxOutput.stopAll = async () => stopped.push('wallboxes');
    a.getForeignObjectAsync = async () => null;
    const unloading = a.prepareUnload({allowHandoff: false});
    for (let tick = 0; tick < 8; tick++) await Promise.resolve();
    assert.ok(stopped.some(source => source.includes('stopDhwOutput')));
    assert.ok(stopped.some(source => source.includes('stopHeatingOutput')));
    assert.ok(stopped.includes('wallboxes'));
    finishBattery();
    await unloading;
});

test('debug capture failures never reject control writes and warnings are rate limited', async () => {
    const a = adapter();
    const warnings = [];
    a.log.warn = message => warnings.push(message);
    a.debugRecorder.capture = () => { throw new Error('diagnostic snapshot failed'); };
    await a.setCompatState('ems.0.Control.Valid', true);
    await a.setCompatState('ems.0.Control.Valid', false);
    assert.equal(a.getCachedState('ems.0.Control.Valid').val, false);
    assert.equal(warnings.length, 1);
});

test('debug persistence failure is excluded from critical own-state flush', async () => {
    const a = adapter();
    a.setStateAsync = async id => {
        if (id.startsWith('Debug.')) throw new Error('diagnostic storage unavailable');
    };
    const debug = a.setCompatState('ems.0.Debug.Snapshot_JSON', '{}').catch(() => {});
    a.setCompatState('ems.0.Control.Valid', true);
    await a.flushOwnWrites();
    await debug;
    assert.equal(a.getCachedState('ems.0.Control.Valid').val, true);
});

test('a failing diagnostic logger cannot propagate into a control write', async () => {
    const a = adapter();
    a.debugRecorder.capture = () => { throw new Error('snapshot failed'); };
    a.log.warn = () => { throw new Error('logger unavailable'); };
    await a.setCompatState('ems.0.Control.Valid', true);
    assert.equal(a.getCachedState('ems.0.Control.Valid').val, true);
});

test('debug publication does not recursively capture its own data', async () => {
    const a = adapter();
    let captures = 0;
    a.debugRecorder.capture = () => captures++;
    await a.setCompatState('ems.0.Debug.Summary', 'Bereit');
    assert.equal(captures, 0);
    await a.setCompatState('ems.0.Control.SelectedWallbox', 2);
    assert.equal(captures, 1);
});

test('debug commands are handled without running control listeners', () => {
    const a = adapter();
    const id = 'ems.0.Debug.Clear';
    let captures = 0;
    let listeners = 0;
    a.debugRecorder.handleCommand = (changedId, state) => changedId === id && state.ack === false;
    a.debugRecorder.capture = () => captures++;
    a.listeners.push({ids: new Set([id]), change: 'any', callback: () => listeners++});
    a.onStateChange(id, {val: true, ack: false, ts: Date.now()});
    assert.equal(captures, 0);
    assert.equal(listeners, 0);
});

test('debug initialization completing after unload cannot restart sampling', async () => {
    const a = adapter();
    let finish;
    let sampled = 0;
    let scheduled = 0;
    a.debugRecorder.initialize = () => new Promise(resolve => { finish = resolve; });
    a.debugRecorder.sample = () => sampled++;
    a.registerSchedule = () => scheduled++;
    const starting = a.startDebug();
    a.unloading = true;
    finish();
    await starting;
    assert.equal(sampled, 0);
    assert.equal(scheduled, 0);
});

test('debug initialization failure is optional and never installs a sampling job', async () => {
    const a = adapter();
    let scheduled = 0;
    const warnings = [];
    a.log.warn = message => warnings.push(message);
    a.debugRecorder.initialize = async () => { throw new Error('debug objects unavailable'); };
    a.registerSchedule = () => scheduled++;
    await a.startDebug();
    assert.equal(scheduled, 0);
    assert.equal(warnings.length, 1);
});

test('shutdown never waits indefinitely for optional debug persistence', async () => {
    const a = adapter();
    a.pendingOwnWrites.set('ems.0.Debug.Events_JSON', new Promise(() => {}));
    const started = Date.now();
    await a.flushDebugWrites();
    assert.ok(Date.now() - started < 1500);
});

test('bounded shutdown drain includes the final coalesced diagnostic replacement', async () => {
    const a = adapter();
    const stored = [];
    let finishOld;
    let started;
    const starting = new Promise(resolve => { started = resolve; });
    a.setStateAsync = async (id, state) => {
        if (state.val === 'old') await new Promise(resolve => { finishOld = resolve; started(); });
        else await new Promise(resolve => setTimeout(resolve, 10));
        stored.push(state.val);
    };
    a.debugRecorder.publish('Events_JSON', 'old');
    await starting;
    a.debugRecorder.publish('Events_JSON', 'final');
    const flushing = a.flushDebugWrites();
    finishOld();
    await flushing;
    assert.deepEqual(stored, ['old', 'final']);
});

test('real Debug.Clear is acknowledged again when pressed during an older reset write', async () => {
    const a = adapter();
    await a.debugRecorder.initialize();
    await a.flushDebugWrites();
    let finishOld;
    let started;
    let writes = 0;
    const starting = new Promise(resolve => { started = resolve; });
    a.setStateAsync = async id => {
        if (id === 'Debug.Clear' && ++writes === 1)
            await new Promise(resolve => { finishOld = resolve; started(); });
    };
    a.debugRecorder.lastPublished.delete('Clear');
    a.debugRecorder.publish('Clear', false);
    await starting;
    a.onStateChange('ems.0.Debug.Clear', {val: true, ack: false, ts: Date.now()});
    assert.equal(a.getCachedState('ems.0.Debug.Clear').ack, false);
    finishOld();
    await a.flushDebugWrites();
    assert.equal(a.getCachedState('ems.0.Debug.Clear').val, false);
    assert.equal(a.getCachedState('ems.0.Debug.Clear').ack, true);
    assert.equal(a.getCachedState('ems.0.System.RealOutputsEnabled'), null);
});

test('foreign source receipt tracks EMS arrival without renewing the original measurement timestamp', () => {
    const a = adapter();
    const id = 'sma-em.0.meter.psurplus';
    a.onStateChange(id, {val: 400, ts: 100, lc: 80, ack: true, q: 0});
    assert.equal(a.getCachedState(id).ts, 100);
    assert.equal(a.getCachedStateReceipt(id).via, 'stateChange');
    assert.ok(a.getCachedStateReceipt(id).receivedAt > 100);
    a.onStateChange(id, null);
    assert.equal(a.getCachedStateReceipt(id), null);
});


test('slow display persistence coalesces large series while safety edges and records retain FIFO', async () => {
    const a = adapter(); const writes = []; let release;
    a.setStateAsync = async (id, state) => {
        writes.push({id, state});
        if (id === 'Forecast.PV_48h_JSON' && writes.length === 1)
            await new Promise(resolve => {release = resolve;});
    };
    const drain = a.setCompatState('ems.0.Forecast.PV_48h_JSON', 'first');
    await new Promise(resolve => setImmediate(resolve));
    for (let i = 0; i < 2000; i++)
        assert.equal(a.setCompatState('ems.0.Forecast.PV_48h_JSON', String(i)), drain);
    const first = a.setCompatState('ems.0.System.RealOutputsEnabled', false);
    const second = a.setCompatState('ems.0.System.RealOutputsEnabled', true);
    const record1 = a.setCompatState('ems.0.Debug.Shadow.DecisionRecord', 'record1');
    const record2 = a.setCompatState('ems.0.Debug.Shadow.DecisionRecord', 'record2');
    await Promise.all([first, second, record1, record2]);
    assert.deepEqual(writes.filter(w => w.id === 'System.RealOutputsEnabled').map(w => w.state.val), [false, true]);
    assert.deepEqual(writes.filter(w => w.id === 'Debug.Shadow.DecisionRecord').map(w => w.state.val), ['record1', 'record2']);
    let flushed = false;
    const flush = a.flushOwnWrites().then(() => {flushed = true;});
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(flushed, false);
    release(); await flush;
    assert.deepEqual(writes.filter(w => w.id === 'Forecast.PV_48h_JSON').map(w => w.state.val), ['first', '1999']);
    assert.equal(a.getCachedState('ems.0.Forecast.PV_48h_JSON').val, '1999');
    assert.equal(a.displayWriter.entries.size, 0);
});


test('queued EHZ budget reduction revalidates and publishes only the smaller command', async () => {
    const {a, id, writes} = extensionOutput('MyPV_DHW');
    let persist, completion;
    a.pendingOwnWrites.set('ems.0.Devices.MyPV_DHW.OutputOwned',
        new Promise(resolve => { persist = resolve; }));
    const checks = [];
    a.runEngine = source => {
        checks.push(source);
        return source.endsWith(', 2200)')
            ? {allowed: false, code: 'DHW_BUDGET_SUPERSEDED', replacementW: 1800}
            : {allowed: true};
    };
    a.writeForeignStateGuarded(id, 2200, (error, result) => { completion = {error, result}; });
    await Promise.resolve();
    assert.equal(writes.length, 0);
    persist();
    await Promise.allSettled([...a.pendingForeignWrites]);
    assert.deepEqual(writes.map(write => write.value), [1800]);
    assert.equal(completion.error, null);
    assert.equal(completion.result.value, 1800);
    assert.equal(checks.length, 2, 'replacement must pass complete guard independently');
});

for (const reason of ['phase topology', 'LPC', 'temperature', 'invalid source']) {
    test(`smaller queued EHZ command is not dispatched when recheck rejects ${reason}`, async () => {
        const {a, id, writes} = extensionOutput('MyPV_DHW');
        let failure;
        a.runEngine = source => source.endsWith(', 2200)')
            ? {allowed:false,code:'DHW_BUDGET_SUPERSEDED',replacementW:1800}
            : {allowed:false,reason};
        a.writeForeignStateGuarded(id, 2200, error => { failure = error; });
        await Promise.allSettled([...a.pendingForeignWrites]);
        assert.equal(writes.length, 0);
        assert.match(failure.message, new RegExp(reason));
    });
}

test('untyped budget failures and invalid replacement values keep the failure path', async () => {
    for (const replacementW of [0, -1, NaN, 2200, 3000, null]) {
        const {a,id,writes,electrical}=extensionOutput('MyPV_DHW');
        Object.assign(electrical,{allowed:false,code:'DHW_BUDGET_SUPERSEDED',replacementW});
        let failure;
        a.writeForeignStateGuarded(id,2200,error=>{failure=error;});
        await Promise.allSettled([...a.pendingForeignWrites]);
        assert.equal(writes.length,0);assert.ok(failure);
    }
});

test('unload performs independent stops before draining SQL and closes the journal only afterwards',async()=>{
    const a=adapter(),order=[];let release;
    a.engineContext={};a.runEngine=source=>order.push(source);
    a.wallboxOutput.waitForIdle=async()=>{};a.wallboxOutput.stopAll=async()=>order.push('wallboxes');
    a.getForeignObjectAsync=async()=>null;
    a.decisionRecordDelivery={stop:()=>order.push('delivery-stop'),stopAndDrain:async ms=>{
        assert.equal(ms,2000);order.push('sql-drain');await new Promise(r=>{release=r;});
        order.push('sql-done');return{settled:true,fencePending:false};}};
    a.decisionRecordJournal={close:async()=>order.push('journal-close')};
    const unloading=a.prepareUnload({allowHandoff:false});
    await new Promise(r=>setImmediate(r));
    assert.ok(order.includes('sql-drain'));assert.ok(order.includes('wallboxes'));
    assert.ok(order.findIndex(s=>s.includes('stopDhwOutput'))<order.indexOf('sql-drain'));
    assert.equal(order.includes('journal-close'),false);
    release();await unloading;
    assert.ok(order.indexOf('sql-done')<order.indexOf('journal-close'));
});

for(const failed of [true,false])test('SQL shutdown drain failure or unknown completion cannot skip journal close: '+failed,async()=>{
    const a=adapter(),warnings=[];let closed=false;
    a.warnDebug=error=>warnings.push(error.message);
    a.wallboxOutput.waitForIdle=async()=>{};a.wallboxOutput.stopAll=async()=>{};a.getForeignObjectAsync=async()=>null;
    a.log.warn=message=>warnings.push(message);
    a.decisionRecordDelivery={stop(){},async stopAndDrain(){if(failed)throw new Error('drain failure');return{settled:false,fencePending:true};}};
    a.decisionRecordJournal={close:async()=>{closed=true;}};
    await a.prepareUnload({allowHandoff:false});assert.equal(closed,true);
    assert.ok(warnings.some(message=>/drain failure|verification fence retained/.test(message)));
});

for (const fail of [false, true]) test('early shutdown creates checkpoint metadata before writing SQL diagnostics: ' + fail, async () => {
    const a = adapter(), objects = new Map(), writes = [];
    const checkpoint = 'Debug.Shadow.RecordSQLFailures_JSON';
    a.wallboxOutput.waitForIdle = async () => {};
    a.wallboxOutput.stopAll = async () => {};
    a.getForeignObjectAsync = async () => null;
    a.setObjectNotExistsAsync = async (id, object) => {
        if (fail && id === checkpoint) throw new Error('object DB unavailable');
        objects.set(id, object);
    };
    a.setStateAsync = async (id, state) => {
        if (id === checkpoint) {
            assert.equal(objects.get(id)?.type, 'state');
            assert.equal(objects.get('Debug.Shadow')?.type, 'folder');
            writes.push(state.val);
        }
    };
    a.decisionRecordDelivery = {stop() {}, queryFailures: {report: () => ({failures: []})}};
    await a.prepareUnload({allowHandoff: false});
    assert.deepEqual(writes, fail ? [] : ['{"failures":[]}']);
});

async function queuedGroupBattery() {
    const acId = 'sunenergyxt500.0.heads.1.grid.GP';
    const h = await require('./control-plant').plant({battery: true, sourceQuality: 0,
        initialSurplusW: 6000, nativeConfig: {
            dhwControlEnabled: false,
            par14aAccountingMode: 'groupNet', par14aGroupId: 'controlled-loads',
            par14aBoundaryId: 'whole-site', par14aSiteScope: 'whole-site-ac',
            par14aAccountingMaxAgeS: 30, par14aAccountingMaxSkewMs: 0,
            par14aStorageCoverage: 'complete-ac', par14aStorageMeters: [
                {powerId: acId, powerUnit: 'W', powerScope: 'total-ac', direction: 'discharge-positive'}],
            par14aBudgetMode: 'fixed', par14aLimitW: 4200,
            par14aParticipants: [
                {name: 'EV2', kind: 'wallbox', connectionPowerW: 22080, deviceId: 'Wallbox2',
                    powerId: 'DP_WB2_POWER', powerUnit: 'kW', powerScope: 'total-ac'},
                {name: 'StorageCharging', kind: 'storage', connectionPowerW: 5000, deviceId: 'Battery',
                    powerId: acId, powerUnit: 'W', powerScope: 'total-ac'}]
        }});
    h.mapping.DP_PAR14A = 'network.contact';
    h.mapping.DP_LPC_STATE = ''; h.mapping.DP_LPC_LIMIT = '';
    h.mapping.DP_BATTERY_AC_POWER = acId;
    h.run("CFG.dp.par14a='network.contact';CFG.dp.lpcState='';CFG.dp.lpcLimit=''");
    h.put('network.contact', true);
    h.setWallboxPhysical(2, {allow: 1, amps: 18});
    await h.replayAt(h.now() + 1, [], {allocate: false, output: false});
    // Observe the clean startup before the new current-process output claim.
    // Otherwise an intentionally inherited claim must first take the existing
    // safe-zero recovery path, which is a different lifecycle scenario.
    h.run('initializeBatteryOwnership()');
    h.own('Devices.MyPV_DHW.Present', false);
    h.own('Devices.MyPV_DHW.ControlEnabled', false);
    h.own('Devices.Wallbox2.OutputOwned', true);
    h.own('Devices.Wallbox2.OutputActive', true);
    h.own('Devices.Wallbox2.OutputCommand_A', 18);
    h.own('Devices.Wallbox2.OutputReservedPower_W', 4140);
    h.own('Control.Valid', true); h.own('Control.LastUpdate', h.now());
    h.own('Control.Targets.Battery_W', 1000);
    h.own('Devices.Battery.OutputOwned', true);
    h.own('Devices.Battery.OutputSetpointId', h.config.batterySetpointId);
    h.own('Devices.Battery.OutputCommandInternal_W', 0);
    // Use the actual main adapter queue and actual production VM against the
    // same source cache. No output rule or electrical check is stubbed here.
    const a = adapter(), writes = [];
    a.config = h.config; a.stateCache = h.states; a.engineContext = h.engineContext;
    a.allowedForeignWriteIds.add(h.config.batterySetpointId);
    a.setForeignStateAsync = async (id, value) => writes.push({id, value});
    return {a, h, writes, id: h.config.batterySetpointId};
}

for (const change of ['unchanged sources', 'bad original NVP quality', 'fresh generation loss']) {
    test(`group-net physical queue revalidates after durable reservation wait: ${change}`, async () => {
        const {a, h, id, writes} = await queuedGroupBattery();
        const key = 'ems.0.Devices.Battery.OutputReservedCharge_W';
        let finishPersistence, markPersistenceStarted;
        const persistenceStarted = new Promise(resolve => {markPersistenceStarted = resolve;});
        a.setStateAsync = async relative => {
            if (relative === 'Devices.Battery.OutputReservedCharge_W') {
                markPersistenceStarted();
                await new Promise(resolve => {finishPersistence = resolve;});
            }
        };
        const persistence = a.setCompatState(key, 1000);
        await persistenceStarted;
        const check = () => a.runEngine('checkQueuedElectricalOutput("Battery", -1000)');
        assert.equal(check().allowed, true, JSON.stringify(check()));
        let completion;
        assert.equal(a.writeForeignStateGuarded(id, -1000, (error, result) => {completion = {error, result};}), true);
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(writes.length, 0, 'positive command must await the actual durable reservation');
        if (change === 'bad original NVP quality') {
            a.onStateChange('DP_GRID_EXPORT', {...a.getCachedState('DP_GRID_EXPORT'), q: 64});
        } else if (change === 'fresh generation loss') {
            a.onStateChange('DP_GRID_IMPORT', {val: 4140, ack: true, q: 0, ts: h.now()});
            a.onStateChange('DP_GRID_EXPORT', {val: 0, ack: true, q: 0, ts: h.now()});
        }
        assert.equal(check().allowed, change === 'unchanged sources', JSON.stringify(check()));
        assert.equal(h.value('Control.Targets.Battery_W'), 1000,
            'the source change, rather than a new allocation, must revoke the old command');
        finishPersistence(); await persistence;
        await Promise.allSettled([...a.pendingForeignWrites]);
        await Promise.resolve();
        if (change === 'unchanged sources') {
            assert.deepEqual(writes, [{id, value: -1000}], 'qualified queued charging remains possible');
            assert.equal(completion.error, null);
        } else {
            assert.deepEqual(writes, [], 'revoked queued charging must never reach the physical writer');
            assert.ok(completion.error);
        }
        assert.equal(a.getCachedState(key).val, 1000, 'rejection cannot release an unproved high-water reservation');
        assert.equal(a.writeForeignStateGuarded(id, 0), true, 'safe zero remains possible after any source failure');
        await Promise.allSettled([...a.pendingForeignWrites]);
        assert.equal(writes.at(-1).value, 0);
    });
}

test('subscribed event wins against delayed preload response even with the same ts', async () => {
    const a = adapter(), id = 'meter.export', ts = Date.now();
    a.readMapping = () => ({DP_GRID_EXPORT: id});
    const subscribed = new Set();
    a.subscribeForeignStatesAsync = async pattern => subscribed.add(pattern);
    a.getForeignStatesAsync = async pattern => {
        assert.ok(subscribed.has(pattern), 'subscribe before reading');
        if (pattern !== id) return {};
        a.onStateChange(id, {val: 200, ts, ack: true, q: 0});
        return {[id]: {val: 100, ts, ack: true, q: 0}};
    };
    await a.preloadStates();
    assert.equal(a.getCachedState(id).val, 200);
    assert.equal(a.getCachedStateReceipt(id).via, 'stateChange');
});
test('rejected foreign event does not reach heater proof, listeners or recording', () => {
    const a = adapter(), id = 'meter.import', ts = Date.now(), calls = [];
    a.heaterWriteProof.observe = () => calls.push('proof');
    a.runShadow = () => {calls.push('shadow'); return false;};
    a.runDebug = () => {calls.push('debug'); return false;};
    a.listeners.push({ids: new Set([id]), change: 'any', callback: () => calls.push('listener')});
    a.onStateChange(id, {val: 100, ts, ack: true}); calls.length = 0;
    a.onStateChange(id, {val: 200, ts: ts - 1000, ack: true});
    assert.equal(a.getCachedState(id).val, 100); assert.deepEqual(calls, []);
    a.onStateChange(id, {val: 200, ts, ack: true}); assert.ok(calls.includes('listener'));
});

test('bad or missing source timestamps never produce a fresh grid pair after cache admission', () => {
    for (const ts of [undefined, null, 0, NaN, '123', Date.now() + 10000]) {
        const a = adapter(), now = Date.now();
        a.onStateChange('import', {val: 0, ack: true, ts});
        a.onStateChange('export', {val: 9000, ack: true, ts: now});
        const pair = a.gridMeasurement.read(id => a.getCachedState(id), 'import', 'export', now);
        assert.equal(pair.valid, false);
    }
});

test('wallbox display changes are persisted once while safety states keep their normal writes', async () => {
    const a = adapter(), writes = [];
    a.setStateAsync = async (id, state) => writes.push([id, state.val]);
    const display = 'ems.0.Devices.Wallbox0.OutputStatus';
    const phaseProof = 'ems.0.Devices.Wallbox0.PhaseSwitchRemaining_s';
    const output = 'ems.0.Devices.Wallbox0.OutputActive';
    const queued = a.setCompatState(display, 'idle');
    assert.equal(a.setCompatState(display, 'idle'), queued);
    await queued;
    const original = a.getCachedState(display);
    await a.setCompatState(display, 'idle');
    assert.equal(a.getCachedState(display), original);
    await a.setCompatState(display, 'charging');
    for (const [id, value] of [[phaseProof, 0], [output, false]]) {
        await a.setCompatState(id, value);
        await a.setCompatState(id, value);
    }
    assert.deepEqual(writes, [['Devices.Wallbox0.OutputStatus', 'idle'],
        ['Devices.Wallbox0.OutputStatus', 'charging'], ['Devices.Wallbox0.PhaseSwitchRemaining_s', 0],
        ['Devices.Wallbox0.PhaseSwitchRemaining_s', 0], ['Devices.Wallbox0.OutputActive', false],
        ['Devices.Wallbox0.OutputActive', false]]);
});

test('a failed wallbox display write can be retried with the same value', async () => {
    const a = adapter(), id = 'ems.0.Devices.Wallbox0.OutputStatus';
    a.setStateAsync = async () => {throw new Error('write failed');};
    await assert.rejects(a.setCompatState(id, 'idle'), /write failed/);
    let retried = false;
    a.setStateAsync = async () => {retried = true;};
    await a.setCompatState(id, 'idle');
    assert.equal(retried, true);
});
