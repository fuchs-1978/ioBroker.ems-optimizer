'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {quality, cachedJSON, liveExplanation, dailyPeriod, dailyText, buildReport, oldestUnconfirmed,
    OperatorDiagnostics, MAX_BYTES} = require('../lib/operator-diagnostics');
const {DailySummary, period} = require('../lib/daily-summary');
const now = Date.parse('2026-10-28T16:22:16Z');
function healthy(extra = {}) {
    return {now, session: 2, dropped: 0, writeErrors: 0, queue: 1, backpressure: false,
        journal: {initialized: true, closed: false, integrityValid: true, capacityVerified: true,
            bytes: 349367, maxBytes: 134217728, unconfirmedRecords: 0, expiredUnconfirmedRecords: 8537},
        delivery: {queryCount: 2516, queryErrors: 1, sqlConfirmed: 43774, activeSqlRequests: 0,
            lastFreshSQLProof: {observedAt: now - 1000}, lastQuery: {transportWaitMs: 89.557, outcome: 'complete'},
            sqlBackoff: {paused: false, degraded: false}}, ...extra};
}
function snapshot(at = now) {
    return {ts: at, system: {RealOutputsEnabled: true}, control: {Enabled: true, Valid: true},
        freshness: {control: {ageMs: 1000}}, power: {grid_W: 0, pv_W: 1000},
        measurements: {gridImport: {valid: true, ts: at}, gridExport: {valid: true, ts: at}},
        ehz: {actual_W: 0}, wallboxes: [0, 1, 2].map(wb => ({wb, Present: true, ControlEnabled: true,
            actual_W: 0, SoCValid: true, SoC_pct: 75, TargetSoC_pct: 90,
            OutputStatus: 'Wartet auf nutzbares Budget', LastStopReason: 'alter Fehler', LastStopAt: at - 100000}))};
}
function daily() {
    const d = new DailySummary({setStateAsync: async () => {}, log: {warn() {}}});
    d.sample(snapshot(now - 5000)); d.sample(snapshot()); return d.report();
}
test('operator transitions read the sent current independently of the old consumed output ACK', async () => {
    const cache = new Map(), writes = new Map();
    const p = new OperatorDiagnostics({namespace: 'ems.0', config: {}, getCachedState: id => cache.get(id),
        queueCompatState: async () => {}, setStateAsync: async (id, s) => writes.set(id, s.val), warnDebug(e) {throw e;}});
    await p.initialize();
    const put = (key, val) => cache.set('ems.0.Devices.Wallbox0.' + key, {val, ts: now + 1000, ack: true});
    const s = snapshot(); Object.assign(s.wallboxes[0], {OutputActive: true, OutputCommand_A: 7, ResponseSentAt: 0});
    p.publish(s, daily()); put('ResponseCommand_A', 8); put('ResponsePreviousCommand_A', 7);
    const pending = snapshot(now + 5000); Object.assign(pending.wallboxes[0], {OutputActive: true,
        OutputCommand_A: 7, ResponseSentAt: now + 1000, ResponsePending: true, ResponseState: 'command_ack'});
    p.publish(pending, daily());
    assert.equal(p.transitions.report().pendingCurrents[0].commandA, 8);
    const done = snapshot(now + 10000); Object.assign(done.wallboxes[0], {OutputActive: true, OutputCommand_A: 8,
        ResponseSentAt: now + 1000, ResponsePending: false, ResponseState: 'confirmed', ResponseAcknowledgedAt: now + 2000,
        ResponseConfirmedAt: now + 7000, actual_W: 1670, measurements: {
            feedback: {val: 8, valid: true, ack: true, ts: now + 2000},
            power: {val: 1.67, valid: true, ack: true, ts: now + 8000}}});
    p.publish(done, daily()); await Promise.all([...p.writer.entries.values()].map(e => e.promise));
    assert.equal(p.transitions.report().events[0].status, 'observed-success');
    assert.ok([...writes.keys()].every(id => id.startsWith('Diagnostics.'))); p.stop();
});
test('actual recovered SQL case: historical deadline and expired originals never become a current outage', () => {
    const q = quality(healthy());
    assert.equal(q.sql.status, 'frisch bestätigt');
    assert.equal(q.sql.historicalErrorsSinceStart, 1);
    assert.equal(q.recorder.status, 'arbeitsfähig');
    assert.equal(q.recorder.historicalExpiredUnconfirmed, 8537);
    assert.equal(q.externalHistory.status, 'nicht geprüft');
    assert.equal(q.externalHistory.coveredMs, null);
});

test('current SQL connection cause is canonical and disappears after exact-proof recovery', () => {
    const h = healthy();
    h.delivery.sqlBackoff = {degraded: true, paused: true, errorCode: 'ER_HOST_IS_BLOCKED',
        message: 'private arbitrary text', retryAt: now + 60000};
    const q = quality(h);
    assert.equal(q.sql.status, 'blockiert');
    assert.equal(q.sql.errorCode, 'ER_HOST_IS_BLOCKED');
    assert.match(q.sql.reason, /Host gesperrt/);
    assert.doesNotMatch(JSON.stringify(q), /private arbitrary/);
    const report = buildReport(snapshot(), q, daily(), now);
    assert.match(report.display.SQL, /Host gesperrt/);
    h.delivery.sqlBackoff.degraded = false; h.delivery.sqlBackoff.paused = false;
    assert.equal(quality(h).sql.reason, undefined, 'an old error code alone is no current incident');
});
test('a normal live request with its durable fence is not falsely classified as blocked', () => {
    const h = healthy(); h.delivery.persistentVerificationFence = true; h.delivery.activeSqlRequests = 1;
    assert.equal(quality(h).sql.status, 'frisch bestätigt');
    h.delivery.backendBlocked = true;
    assert.equal(quality(h).sql.status, 'blockiert');
    h.delivery.backendBlocked = false; h.delivery.activeSqlRequests = 0;
    assert.equal(quality(h).sql.status, 'blockiert');
});
test('old/future/missing proofs, backoff and missing status stay distinct from success', () => {
    for (const stamp of [null, now + 1, now - 60001]) {
        const h = healthy(); h.delivery.lastFreshSQLProof.observedAt = stamp;
        assert.equal(quality(h).sql.status, 'verzögert / Nachweis fehlt');
    }
    const h = healthy(); h.delivery.sqlBackoff.paused = true;
    assert.equal(quality(h).sql.status, 'blockiert');
    assert.equal(quality(healthy({delivery: null, journal: null})).sql.status, 'ungeprüft');
    assert.equal(quality(healthy({delivery: null, journal: null})).recorder.status, 'ungeprüft');
});
test('loss deltas are session-scoped; resets and historical counters are not new losses', () => {
    const h = healthy({dropped: 3, writeErrors: 3, previous: {session: 2, dropped: 0, writeErrors: 0}});
    assert.equal(quality(h).recorder.status, 'neuer Verlust/Schreibfehler');
    h.previous = {session: 1, dropped: 0, writeErrors: 0};
    assert.equal(quality(h).recorder.newLoss, false);
    h.previous = {session: 2, dropped: 5, writeErrors: 5};
    assert.equal(quality(h).recorder.newLoss, false);
});
test('storage integrity, pressure and small fresh queues are evaluated independently', () => {
    const h = healthy(); assert.equal(quality(h).recorder.status, 'arbeitsfähig');
    h.journal.bytes = h.journal.maxBytes * 0.9; assert.equal(quality(h).recorder.status, 'Rückstau');
    h.journal.integrityValid = false; assert.equal(quality(h).recorder.status, 'gestört');
});
test('cached status has a byte/age/ACK/quality boundary and never accepts null or arrays', () => {
    const s = {val: '{}', ts: now, ack: true, q: 0}; assert.deepEqual(cachedJSON(s, now), {});
    for (const bad of [{...s, ts: now + 1}, {...s, ts: now - 120001}, {...s, ack: false},
        {...s, q: 64}, {...s, val: 'null'}, {...s, val: '[]'}, {...s, val: 'x'.repeat(262145)}, {...s, val: '{'}])
        assert.equal(cachedJSON(bad, now), null);
});
test('oldest unconfirmed is the original event time, never the oldest confirmed dependency', () => {
    const entries = new Map([[1, {confirmedStored: true, eventTimestamp: 100}],
        [2, {confirmedStored: false, eventTimestamp: 300}], [3, {confirmedStored: false, eventTimestamp: 200}]]);
    assert.equal(oldestUnconfirmed(entries, 2), 200);
    assert.equal(oldestUnconfirmed(entries, 1), null, 'straddling cached count is unknown');
    entries.get(3).eventTimestamp = null; assert.equal(oldestUnconfirmed(entries, 2), null);
    assert.equal(oldestUnconfirmed(entries, 0), null);
});
test('handover explanation does not equate AUS ACK with electrical stop or invent a new start reason', () => {
    const s = snapshot(); s.wallboxes[1].StopPowerPending = true; s.wallboxes[1].actual_W = 2270;
    s.wallboxes[2].ResponsePending = true; s.wallboxes[2].actual_W = 0;
    const r = liveExplanation(s);
    assert.match(r.vehicles[1].reason, /elektrische Ruhe noch nicht/);
    assert.match(r.vehicles[2].reason, /elektrische Antwort abwarten/);
    assert.equal(r.vehicles[2].actualW, 0);
    assert.equal(r.vehicles[2].historicalStop.reason, 'alter Fehler');
    assert.doesNotMatch(r.vehicles[2].reason, /alter Fehler/);
});
test('freshness/master/invalid gates override retained reasons for every actuator', () => {
    const s = snapshot(); s.ehz.OutputStatus = 'Heizen'; s.freshness.control.ageMs = 31000;
    assert.match(liveExplanation(s).vehicles[0].reason, /nicht bewertbar/);
    s.freshness.control.ageMs = 0; s.system.RealOutputsEnabled = false;
    assert.equal(liveExplanation(s).ehz.reason, 'Produktive Freigabe AUS');
    s.system.RealOutputsEnabled = true; s.control.Valid = false;
    assert.equal(liveExplanation(s).valid, false);
});
test('unknown SoC, power and budget remain null; current output faults remain explicit', () => {
    const s = snapshot(), w = s.wallboxes[0];
    w.SoCValid = false; w.actual_W = null; w.OutputFault = 'echter Fehler';
    const r = liveExplanation(s).vehicles[0];
    assert.equal(r.soc, null); assert.equal(r.actualW, null); assert.equal(r.budget.availableW, null);
    assert.match(r.reason, /echter Fehler/);
});
test('daily report uses the existing 20h period and preserves unknown sources and future separately', () => {
    const d = daily(), r = dailyPeriod(d.current, now, true);
    assert.equal(r.from, period(now).from); assert.equal(r.sources.grid.coveredMs, 5000);
    assert.ok(r.sources.grid.pastUnknownMs > 0); assert.ok(r.sources.grid.futureMs > 0);
    assert.equal(r.sources.ehz.importKWh, 0); assert.equal(r.sources.bhkw.importKWh, null);
    assert.equal(r.costs, null); assert.equal(r.savings, null); assert.match(r.goals, /nicht.*bewertet/);
    assert.match(dailyText(r), /EHZ elektrisch/); assert.match(dailyText(r), /unbekannt/);
});

test('battery preview stops at Berlin midnight and rereads both forecast curves on the next sample', async () => {
    const quarter = 900000;
    for (const start of [Date.parse('2026-03-28T22:00Z'), Date.parse('2026-10-24T21:00Z')]) {
        // Both instants are 23:00 in Berlin on the eve of a clock change.
        const cache = new Map(), writes = new Map();
        const put = (id, val) => cache.set('ems.0.' + id, {val, ts: start, ack: true});
        const diagnostics = new OperatorDiagnostics({namespace: 'ems.0', config: {batteryPresent: true},
            getCachedState: id => cache.get(id), queueCompatState: async () => {},
            setStateAsync: async (id, state) => writes.set(id, state.val), warnDebug(e) {throw e;}});
        await diagnostics.initialize();
        const s = snapshot(start);
        s.wallboxes = [];
        s.battery = {Present: true, minimumSoC_pct: 10, maximumSoC_pct: 100, deviceProfile: {
            Valid: true, CapacityValid: true, DeviceMinSoC_pct: 10, DeviceMaxSoC_pct: 100, SoC_pct: 50,
            Capacity_kWh: 15, MaxCharge_W: 2400, MaxDischarge_W: 2400}};
        put('Plan.Valid', true); put('Plan.LastUpdate', start); put('Forecast.LastUpdate', start);
        put('Devices.Battery.Profile.OldestSourceAt', start); put('Config.BatteryRoundTripEfficiency_pct', 100);
        put('Config.BatteryFinalChargeReserve_min', 0);
        put('Plan.BatteryTargetSoC_48h_JSON', JSON.stringify([{timestamp: start, value_pct: 80}]));
        const curve = power => JSON.stringify(Array.from({length: 8}, (_, i) => ({
            timestamp: start + i * quarter, valueW: power(i)})));
        const report = async () => {
            diagnostics.publish(s, {});
            await Promise.all([...diagnostics.writer.entries.values()].map(e => e.promise));
            return JSON.parse(writes.get('Diagnostics.Snapshot_JSON'));
        };
        put('Forecast.PV_48h_JSON', curve(() => 400));
        put('Forecast.Baseload_48h_JSON', curve(() => 1000));
        const first = await report();
        assert.equal(first.batteryStrategy.nightBattery.houseKWh, 1);
        assert.equal(first.display.Overview.split('\n')[0], 'Stand ' + new Date(start).toLocaleString('de-DE', {timeZone: 'Europe/Berlin'}));
        put('Forecast.PV_48h_JSON', curve(i => i < 2 || i > 3 ? 400 : 0));
        put('Forecast.Baseload_48h_JSON', curve(() => 3000));
        assert.equal((await report()).batteryStrategy.nightBattery.houseKWh, 1.5);
        put('Forecast.PV_48h_JSON', '{bad');
        assert.equal((await report()).batteryStrategy.nightBattery.acKWh, null);
        diagnostics.stop();
    }
});
test('malformed/future/overcovered/negative daily data cannot produce a successful balance', () => {
    const d = daily().current;
    assert.equal(dailyPeriod(null, now, true), null);
    d.observedUntil = now + 1; assert.equal(dailyPeriod(d, now, true), null); d.observedUntil = now;
    d.sources.grid.coveredMs = d.to - d.from; assert.equal(dailyPeriod(d, now, true), null);
    d.sources.grid.coveredMs = 5000; d.sources.grid.importWh = -1; assert.equal(dailyPeriod(d, now, true), null);
});
test('read-only publisher bounds stalled writes and sends only its bounded read-only display states', async () => {
    const writes = [], objects = []; let unblock;
    const a = {namespace: 'ems.0', shadowController: {recordSession: 1, recordDropped: 0, recordWriteErrors: 0},
        queueCompatState: async (id, value, common) => objects.push({id, common}), getCachedState: () => null,
        setStateAsync: async (id, state) => {writes.push({id, state}); if (writes.length === 1) await new Promise(r => {unblock = r;});},
        warnDebug(e) {throw e;}};
    const p = new OperatorDiagnostics(a); await p.initialize();
    assert.ok(objects.every(o => o.common.write === false));
    p.publish(snapshot(), daily()); await new Promise(r => setImmediate(r));
    for (let i = 0; i < 100; i++) p.publish(snapshot(now + i), daily());
    assert.ok(p.writer.entries.size >= 16 && p.writer.entries.size <= objects.length);
    assert.equal(objects.length, 22);
    assert.ok(writes.every(w => /^Diagnostics\./.test(w.id)));
    unblock(); await Promise.all([...p.writer.entries.values()].map(e => e.promise));
    assert.ok(writes.length <= 44); assert.ok(writes.every(w => Buffer.byteLength(w.state.val) < MAX_BYTES));
    p.stop(); const count = writes.length; p.publish(snapshot(), daily()); assert.equal(writes.length, count);
});
test('full display stays bounded and cannot manufacture a day, cost saving or external audit', () => {
    const q = quality(healthy()), r = buildReport(snapshot(), q, daily(), now);
    assert.ok(Buffer.byteLength(JSON.stringify(r)) < MAX_BYTES);
    assert.match(r.display.SQL, /Fehler seit Start 1/); assert.match(r.display.History, /nicht geprüft/);
    assert.match(r.display.PreviousDay, /Keine gültige Tagesbilanz/);
    assert.match(r.display.CurrentDay, /Kosten\/Ersparnis: unbekannt/);
});

test('compact overview keeps current problems visible without promoting historical SQL errors', () => {
    const q = quality(healthy());
    let r = buildReport(snapshot(), q, daily(), now);
    assert.match(r.display.Attention, /Keine aktuellen Hinweise/);
    assert.doesNotMatch(r.display.Attention, /8537|Fehler seit Start|deadline/);
    assert.match(r.display.Devices, /Mii: 0 W/);
    assert.doesNotMatch(r.display.Devices, /PV-Budget|Mindestlauf|Leistungsquelle/);
    const s = snapshot(); s.wallboxes[0].OutputFault = 'ACK fehlt';
    r = buildReport(s, q, daily(), now);
    assert.match(r.display.Attention, /ACK fehlt/);
    assert.match(r.display.Configuration, /ACK fehlt/);
    q.sql.status = 'blockiert'; q.recorder.droppedSinceStart = 1;
    r = buildReport(snapshot(), q, daily(), now);
    assert.match(r.display.Attention, /SQL: blockiert/);
    assert.match(r.display.Attention, /1 Recorderverluste/);
});
test('stale operating summary never displays cached power or commands as current', () => {
    const s = snapshot(); s.freshness.control.ageMs = 31000;
    const r = buildReport(s, quality(healthy()), daily(), now);
    assert.match(r.display.Overview, /Netzleistung unbekannt/);
    assert.match(r.display.Attention, /nicht frisch belegt/);
    assert.match(r.display.Devices, /Mii: unbekannt/);
    assert.match(r.display.Devices, /Soll unbekannt/);
});

test('active vehicle SoC warning is visible beside the estimate and in the compact overview', () => {
    const s = snapshot(), w = s.wallboxes[0];
    w.SoC_pct = 55.9; w.SoCWarning = true;
    w.SoCWarningText = 'Fahrzeug-SoC unplausibel niedrig gegenueber gemessener Ladeenergie.';
    const r = buildReport(s, quality(healthy()), daily(), now);
    assert.equal(r.live.vehicles[0].soc, 55.9);
    assert.equal(r.live.vehicles[0].socWarning, true);
    assert.equal(r.live.vehicles[0].socWarningText, w.SoCWarningText);
    assert.match(r.display.Attention, /Mii: SoC unsicher.*unplausibel/);
    assert.doesNotMatch(r.display.Attention, /Keine aktuellen Hinweise/);
    assert.match(r.display.Overview, /SoC unsicher: Mii/);
    assert.match(r.display.Devices, /SoC 55\.9 % \(unsicher\)/);
    assert.match(r.display.Live, /SoC 55\.9 % \(unsicher\)/);
    assert.equal(r.live.valid, true, 'a display warning does not change control validity');
    assert.equal(w.SoCValid, true, 'the input snapshot is not modified');
});

test('charger-finish warning names every vehicle but never changes its SoC or claims certainty', () => {
    const s = snapshot(); for (const w of s.wallboxes) w.ChargeFinished = true;
    const before = structuredClone(s), r = buildReport(s, quality(healthy()), daily(), now);
    for (const name of ['Mii', 'EQV', 'EQE']) assert.match(r.display.Attention, new RegExp(name + ': Ladeende gemeldet'));
    assert.match(r.display.Attention, /möglicherweise voll geladen.*SoC und Fahrzeug-Ladelimit prüfen/);
    assert.match(r.display.Overview, /Ladeende bitte prüfen: Mii, EQV, EQE/);
    assert.equal(r.live.vehicles[0].soc, 75); assert.deepEqual(s, before);
});
test('retained finished pause is displayed until reset or a known target-reaching SoC', async () => {
    const cache = new Map(), writes = new Map(), base = 'ems.0.Devices.Wallbox0.';
    const put = (key, val, extra = {}) => cache.set(base + key, {val, ts: now - 3600000, ack: true, q: 0, ...extra});
    put('NoDrawPaused', true);
    put('NoDrawPause_JSON', JSON.stringify({schema: 1, kind: 'charger-finished', signature: 'test',
        at: now - 3600000, retryAfter: now - 3600000 + 900000}));
    const p = new OperatorDiagnostics({namespace: 'ems.0', config: {}, getCachedState: id => cache.get(id),
        queueCompatState: async () => {}, setStateAsync: async (id, state) => writes.set(id, state.val),
        warnDebug(e) {throw e;}});
    await p.initialize();
    const publish = async s => {p.publish(s, daily()); await Promise.all([...p.writer.entries.values()].map(e => e.promise));
        return JSON.parse(writes.get('Diagnostics.Snapshot_JSON'));};
    assert.equal((await publish(snapshot())).live.vehicles[0].chargeFinished, true);
    const s = snapshot(); s.wallboxes[0].SoC_pct = 90;
    assert.equal((await publish(s)).live.vehicles[0].chargeFinished, false);
    for (const extra of [{ack: false}, {q: 64}, {ts: now + 1}]) {
        put('NoDrawPaused', true, extra);
        assert.equal((await publish(snapshot())).live.vehicles[0].chargeFinished, false);
    }
    put('NoDrawPaused', false);
    assert.equal((await publish(snapshot())).live.vehicles[0].chargeFinished, false);
    assert.ok([...writes.keys()].every(id => id.startsWith('Diagnostics.'))); p.stop();
});

test('all vehicle warnings are bounded, have a fallback and clear without retaining old text', () => {
    const s = snapshot();
    for (const w of s.wallboxes) {w.SoCWarning = true; w.SoCWarningText = 'x'.repeat(10000);}
    s.wallboxes[1].SoCWarningText = '';
    let r = buildReport(s, quality(healthy()), daily(), now);
    assert.match(r.display.Overview, /SoC unsicher: Mii, EQV, EQE/);
    assert.match(r.display.Attention, /EQV: SoC unsicher.*Fahrzeug.*App/);
    assert.equal(r.live.vehicles[0].socWarningText.length, 350);
    assert.ok(Buffer.byteLength(JSON.stringify(r)) < MAX_BYTES);
    for (const w of s.wallboxes) w.SoCWarning = false;
    r = buildReport(s, quality(healthy()), daily(), now);
    assert.match(r.display.Attention, /Keine aktuellen Hinweise/);
    assert.doesNotMatch(r.display.Devices + r.display.Overview + r.display.Live, /unsicher/);
    assert.equal(r.live.vehicles[0].socWarningText, '');
});

test('publisher reads retained SoC warning states with ACK, quality and source-time checks', async () => {
    const cache = new Map(), writes = new Map();
    const id = 'ems.0.Vehicles.Wallbox0.SoCWarning';
    const warning = {val: true, ack: true, q: 0, ts: now - 86400000};
    cache.set(id, warning);
    cache.set(id + 'Text', {...warning, val: 'Alte Cloud-Meldung; SoC pruefen'});
    const a = {namespace: 'ems.0', config: {}, getCachedState: id => cache.get(id),
        queueCompatState: async () => {}, setStateAsync: async (id, state) => writes.set(id, state.val),
        warnDebug(e) {throw e;}};
    const p = new OperatorDiagnostics(a); await p.initialize();
    const publish = async () => {
        p.publish(snapshot(), daily());
        await Promise.all([...p.writer.entries.values()].map(e => e.promise));
        return JSON.parse(writes.get('Diagnostics.Snapshot_JSON'));
    };
    let r = await publish();
    assert.equal(r.live.vehicles[0].socWarning, true, 'latched warning remains meaningful without a recent value change');
    assert.match(writes.get('Diagnostics.Attention'), /Mii: SoC unsicher.*Alte Cloud/);
    for (const invalid of [{...warning, ack: false}, {...warning, q: 64}, {...warning, ts: now + 1},
        {...warning, ts: 0}, {...warning, val: 'true'}]) {
        cache.set(id, invalid); r = await publish();
        assert.notEqual(r.live.vehicles[0].socWarning, true);
        assert.doesNotMatch(writes.get('Diagnostics.Attention'), /SoC unsicher/);
    }
    cache.set(id, {...warning, val: false, ts: now}); r = await publish();
    assert.equal(r.live.vehicles[0].socWarning, false);
    assert.equal(r.live.vehicles[0].socWarningText, '');
    assert.ok([...writes.keys()].every(id => id.startsWith('Diagnostics.')));
    p.stop();
});
test('setup readings stay available with outputs off and distinguish real zero from an invalid source', () => {
    const s = snapshot();
    s.system.RealOutputsEnabled = false;
    s.control.Enabled = false;
    s.measurements = {gridImport: {valid: true, val: '630'}, gridExport: {valid: true, val: 0},
        pv: {valid: true, val: 3200, ack: false}};
    const overview = () => buildReport(s, quality(healthy()), daily(), now).display.Overview;
    assert.match(overview(), /Bezug 630 W · Einspeisung 0 W · PV-Erzeugung 3200 W/);
    s.measurements.gridImport.valid = false;
    s.measurements.gridExport.val = 450;
    delete s.measurements.pv;
    assert.match(overview(), /Bezug unbekannt · Einspeisung 450 W · PV-Erzeugung unbekannt/);
    delete s.measurements;
    assert.match(overview(), /Bezug unbekannt · Einspeisung unbekannt · PV-Erzeugung unbekannt/);
});

test('Admin overview preserves every original read-only detail under native collapsable panels', () => {
    const fs = require('node:fs'), path = require('node:path');
    const items = JSON.parse(fs.readFileSync(path.join(__dirname, '../admin/jsonConfig.json'))).items.diagnosticsTab.items;
    assert.deepEqual(Object.keys(items).slice(0, 4), ['_setupMeasurements', '_Overview', '_Attention', '_Devices']);
    const details = [];
    for (const key of ['_planning', '_balances', '_technical']) {
        assert.equal(items[key].type, 'panel'); assert.equal(items[key].collapsable, true);
        for (const field of Object.values(items[key].items)) {
            assert.equal(field.type, 'state'); assert.equal(field.controlled, false); assert.equal(field.doNotSave, true);
            details.push(field.oid);
        }
    }
    assert.deepEqual(details.sort(), ['Live', 'Planning', 'BatteryStrategy', 'CurrentDay', 'PreviousDay',
        'Configuration', 'Recorder', 'SQL', 'History', 'Transitions', 'RegulationQuality', 'ForecastInsights',
        'Optimization', 'BatteryLearning', 'DecisionHistory']
        .map(key => `Diagnostics.${key}`).sort());
});

test('persisted mobility setting accepts user commands but rejects invalid values and quality', () => {
    const {configuredPercent} = require('../lib/operator-diagnostics');
    const s = {val: 0, ack: false, q: 0, ts: now - 86400000};
    assert.equal(configuredPercent(s, now), 0);
    assert.equal(configuredPercent({...s, val: 15, ack: true}, now), 15);
    for (const bad of [null, {...s, val: -1}, {...s, val: 101}, {...s, val: '15'},
        {...s, val: null}, {...s, q: 64}, {...s, ts: now + 1}, {...s, ts: 0}])
        assert.equal(configuredPercent(bad, now), null);
});
