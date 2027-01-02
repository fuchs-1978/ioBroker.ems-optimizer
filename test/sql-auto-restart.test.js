'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const Journal = require('../lib/decision-record-journal');
const {SqlVerificationRecovery, requestAutomaticSqlRestart, GRANTS, QUIET} = require('../lib/sql-verification-recovery');
const {WARN_AFTER_MS, RESTART_AFTER_MS, RESTART_COOLDOWN_MS} = require('../lib/sql-restart-policy');

const instance = 'sql.0', beganAt = 120000, generation = 1000;
const original = {verificationId: 'original-fence', instance, start: 10000, end: 10001, limit: 32, beganAt};
function stable(at, lc = generation) {
    return {alive: {val: true, ack: true, ts: at, lc},
        connection: {val: true, ack: true, ts: lc + 1},
        uptime: {val: (at - lc) / 1000, ack: true, ts: at},
        kill: null, restartEligible: true};
}
async function fixture(t, options = {}) {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'ems-auto-sql-'));
    let now = beganAt + RESTART_AFTER_MS, generationAt = generation, enabled = options.enabled ?? true;
    let journal = new Journal({directory, now: () => now}); await journal.initialize();
    t.after(async () => {await journal.close(); await fs.rm(directory, {recursive: true, force: true});});
    await journal.beginVerification(options.original ?? original);
    const restarts = [], warnings = [], probes = [], proofs = [];
    let modify = value => value;
    const delivery = {backendBlocked: true, stopped: false, async recoverBackend(proof) {
        proofs.push(proof); await journal.completeVerification(proof); this.backendBlocked = false;
    }};
    const build = () => new SqlVerificationRecovery({journal, delivery, instance, now: () => now, timeoutMs: options.timeoutMs ?? 3000,
        states: async () => modify(stable(now, generationAt)), warn: message => warnings.push(message),
        autoRestartEnabled: () => enabled, restart: async reservation => {restarts.push(reservation); return options.restart?.();},
        query: async sql => {probes.push(sql); return {backendCompletionObserved: true,
            result: sql === GRANTS ? [{grants: 'GRANT PROCESS ON *.* TO x'}] : []};}});
    let watchdog = build();
    return {restarts, warnings, probes, proofs, delivery,
        get journal() {return journal;}, get watchdog() {return watchdog;},
        time: at => {now = at;}, generation: lc => {generationAt = lc;},
        enable: value => {enabled = value;}, change: fn => {modify = fn;},
        async reopen() {await journal.close(); journal = new Journal({directory, now: () => now});
            await journal.initialize(); watchdog = build();}};
}

test('warning at 15 min, single opt-in restart at 30 min, no early query or fence clear', async t => {
    const h = await fixture(t);
    h.time(beganAt + WARN_AFTER_MS - 1); await h.watchdog.tick();
    assert.equal(h.warnings.length, 0);
    h.time(beganAt + WARN_AFTER_MS); await h.watchdog.tick(); await h.watchdog.tick();
    assert.equal(h.warnings.length, 1);
    h.time(beganAt + RESTART_AFTER_MS - 1); await h.watchdog.tick(); assert.equal(h.restarts.length, 0);
    h.time(beganAt + RESTART_AFTER_MS);
    await Promise.all([h.watchdog.tick(), h.watchdog.tick()]);
    assert.equal(h.restarts.length, 1); assert.equal(h.watchdog.status.state, 'restart-requested');
    assert.equal(h.journal.health().lastSqlAutoRestart.verificationId, original.verificationId);
    assert.ok(h.journal.health().sqlVerificationPending); assert.deepEqual(h.probes, []);
    // Simulate process restart without a new SQL generation. No second request.
    await h.reopen(); h.time(beganAt + RESTART_AFTER_MS + 180000); await h.watchdog.tick();
    assert.equal(h.restarts.length, 1); assert.equal(h.watchdog.status.state, 'blocked');
    assert.equal(h.proofs.length, 0);
});

test('restart request is not proof; a later generation plus existing independent DB checks must close the original fence', async t => {
    const h = await fixture(t); await h.watchdog.tick();
    assert.equal(h.restarts.length, 1); assert.equal(h.proofs.length, 0);
    const lc = beganAt + RESTART_AFTER_MS + 1000;
    h.generation(lc);
    h.change(s => ({...s, kill: {val: 42, ack: true, ts: lc - 1}}));
    h.time(lc + 59000); await h.watchdog.tick();
    assert.equal(h.proofs.length, 0);
    h.time(lc + 61000); await h.watchdog.tick();
    assert.deepEqual(h.probes, [GRANTS, QUIET]); assert.equal(h.proofs.length, 1);
    assert.equal(h.journal.health().sqlVerificationPending, false);
    assert.equal(h.journal.health().lastSqlAutoRestart.verificationId, original.verificationId);
    // New unresolved fence, same adapter but within global restart cooldown.
    const next = {...original, verificationId: 'new-fence', beganAt: lc + 62000};
    await h.journal.beginVerification(next); h.delivery.backendBlocked = true;
    await h.reopen(); h.time(next.beganAt + RESTART_AFTER_MS); await h.watchdog.tick();
    assert.equal(h.restarts.length, 1);
    assert.match(h.watchdog.status.reason, /cooling down/);
    h.time(beganAt + RESTART_AFTER_MS + RESTART_COOLDOWN_MS + 1); await h.watchdog.tick();
    assert.equal(h.restarts.length, 2);
});

test('default/off, unbound legacy fence, other SQL instance and ineligible generation never restart', async t => {
    for (const options of [{enabled: false}, {original: {...original, instance: undefined}},
        {original: {...original, instance: 'sql.1'}}]) {
        const h = await fixture(t, options); await h.watchdog.tick();
        assert.equal(h.restarts.length, 0); assert.ok(h.journal.health().sqlVerificationPending);
    }
    const h = await fixture(t);
    for (const change of [s => ({...s, restartEligible: false}), s => ({...s, connection: {val: false, ack: true}}),
        s => ({...s, alive: {...s.alive, ack: false}}),
        s => ({...s, alive: {...s.alive, ts: beganAt}})]) {
        h.change(change); await h.watchdog.tick(); assert.equal(h.restarts.length, 0);
    }
    h.change(s => s); h.generation(beganAt + 1); await h.watchdog.tick(); assert.equal(h.restarts.length, 0);
});

test('restart rejection and timeout are bounded, reserved once, never clear fence or issue a second restart', async t => {
    for (const restart of [() => {throw new Error('denied');}, () => new Promise(() => {})]) {
        const h = await fixture(t, {restart, timeoutMs: 20}); await h.watchdog.tick();
        assert.equal(h.restarts.length, 1); assert.ok(h.journal.health().sqlVerificationPending);
        await h.reopen(); h.time(beganAt + RESTART_AFTER_MS + RESTART_COOLDOWN_MS + 1000);
        await h.watchdog.tick();
        assert.equal(h.restarts.length, 1); assert.deepEqual(h.probes, []);
    }
});

test('unknown recovery inspection prevents automatic restart and cannot be bypassed', async t => {
    const h = await fixture(t);
    await h.journal.beginRecoveryInspection(original.verificationId, {...original, verificationId: 'inspection'});
    await h.watchdog.tick(); assert.equal(h.restarts.length, 0);
    assert.equal(h.journal.health().sqlRecoveryInspection.verificationId, 'inspection');
});

test('restart recommendation publishes only own read-only states; never changes a foreign instance', async t => {
    const h = await fixture(t); const at = beganAt + RESTART_AFTER_MS;
    const reservation = {instance, verificationId: original.verificationId, generation, at};
    await h.journal.reserveSqlAutoRestart(reservation);
    const obj = {type: 'instance', common: {enabled: true, mode: 'daemon', runAsCompactMode: false}, native: {dbtype: 'mysql'}};
    const states = stable(at), writes = [];
    const adapter = {namespace: 'ems-optimizer.0', config: {historyInstance: instance, recorderSqlAutoRestartEnabled: true},
        getCachedState: () => ({val: false}), getForeignObjectAsync: async () => obj,
        getForeignStateAsync: async id => id.endsWith('.alive') ? states.alive : id.endsWith('.uptime') ? states.uptime : states.connection,
        setCompatState: async (...args) => {writes.push(args);},
        extendForeignObjectAsync: async () => {assert.fail('foreign object write');}};
    await requestAutomaticSqlRestart(adapter, h.journal, h.delivery, reservation, () => at);
    assert.deepEqual(writes, [['ems-optimizer.0.Diagnostics.SQLRestartRecommended', true, true],
        ['ems-optimizer.0.Diagnostics.SQLRestartRequest_JSON', JSON.stringify({schema: 1, instance,
            verificationId: original.verificationId, generation, at, beganAt}), true]]);
    const reject = () => assert.rejects(requestAutomaticSqlRestart(adapter, h.journal, h.delivery, reservation, () => at));
    obj.common.enabled = false; await reject(); obj.common.enabled = true;
    obj.common.runAsCompactMode = true; await reject(); obj.common.runAsCompactMode = false;
    obj.native.dbtype = 'sqlite'; await reject(); obj.native.dbtype = 'mysql';
    adapter.config.historyInstance = 'sql.1'; await reject(); adapter.config.historyInstance = instance;
    adapter.config.recorderSqlAutoRestartEnabled = false; await reject(); adapter.config.recorderSqlAutoRestartEnabled = true;
    adapter.getCachedState = () => ({val: true}); await reject(); adapter.getCachedState = () => ({val: false});
    adapter.unloading = true; await reject(); adapter.unloading = false;
    states.alive.lc = generation + 10; await reject(); states.alive.lc = generation;
    h.delivery.backendBlocked = false; await reject();
    assert.equal(writes.length, 2);
});
