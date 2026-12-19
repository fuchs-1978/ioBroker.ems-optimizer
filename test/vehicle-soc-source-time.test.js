'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {estimateSoc, correctSoc} = require('../lib/vehicle-soc-estimator');
const T = 1800000000000;
const state = (val, ts = T) => ({val, ts, ack: true, q: 0});
function harness(extra = {}) {
    let input = {now: T, reported: state(40), counter: state(10), car: state(2),
        capacityKWh: 50, efficiencyPct: 90, signature: 'vehicle-0', useStateTimestamp: true, ...extra};
    return {run(update = {}) {
        input = {...input, ...update};
        const result = estimateSoc(input);
        input.ledgerText = JSON.stringify(result.ledger);
        return result;
    }, correct(value) {
        const result = correctSoc({...input, value});
        assert.equal(result.ok, true);
        input.ledgerText = JSON.stringify(result.ledger);
        return result;
    }, input: () => input};
}

test('EQV morning current keeps metered tenths across whole reports and accepts genuine corrections immediately', () => {
    const h = harness({reported: state(46), capacityKWh: 90, morningPacing: true});
    h.run();
    let minute = 0, kWh = 10;
    function advance(gain, reported) {
        const now = T + ++minute * 60000;
        kWh += gain;
        return h.run({now, counter: state(kWh, now), ...(reported === undefined ? {} : {reported: state(reported, now)})});
    }
    // At 90% efficiency, 1 kWh AC advances this 90 kWh pack by one percent.
    for (let i = 0; i < 16; i++) advance(0.1);
    const lower = advance(0.1, 47);
    assert.equal(lower.value, 47);
    assert.equal(lower.observation.value, 47);
    assert.ok(Math.abs(lower.morningPacingSoc - 47.7) < 1e-8);
    assert.equal(estimateSoc(h.input()).morningPacingSoc, lower.morningPacingSoc, 'restart preserves energy exactly once');
    advance(0.1);
    advance(0.1);
    const higher = advance(0.1, 48);
    assert.equal(higher.value, 48);
    assert.ok(Math.abs((higher.morningPacingSoc ?? higher.value) - 48) < 1e-8);
    assert.equal(advance(0.1, 46).morningPacingSoc, undefined, 'a real downward correction applies immediately');
    assert.equal(advance(0.1, 49).morningPacingSoc, undefined, 'a real upward correction applies immediately');
    const precise = advance(0.1, 48.8);
    assert.equal(precise.morningPacingSoc, undefined);
    assert.equal(precise.value, 48.8);
});

test('morning rounding never survives missing counter evidence, a manual correction or a reconnect', () => {
    const h = harness({reported: state(46), capacityKWh: 90, morningPacing: true});
    h.run();
    for (let i = 1; i <= 16; i++) h.run({now: T + i * 60000, counter: state(10 + i / 10, T + i * 60000)});
    const at = T + 17 * 60000;
    const lower = h.run({now: at, counter: state(11.7, at), reported: state(47, at)});
    assert.ok(Math.abs(lower.morningPacingSoc - 47.7) < 1e-8);
    const live = h.input();
    for (const change of [{counter: {...state(11.7, at), q: 1}}, {car: state(1, at)}, {reported: state(null, at)},
        {now: at + 61000, counter: state(11.8, at + 61000)}, {now: at + 2000, counter: state(0, at + 2000)}])
        assert.equal(estimateSoc({...live, ...change}).morningPacingSoc, undefined);
    h.correct(44);
    assert.equal(h.run().morningPacingSoc, undefined);
    const fresh = h.run({now: at + 1000, reported: state(47, at + 1000), counter: state(11.701, at + 1000)});
    assert.equal(fresh.morningPacingSoc, undefined, 'superseding a manual reading starts a new pacing basis');
    assert.equal(fresh.observation.value, 47);
});

test('a rounded report just before the next AC poll holds only energy already delivered', () => {
    const h = harness({reported: state(46), capacityKWh: 90, morningPacing: true});
    h.run();
    for (let i = 1; i <= 17; i++) h.run({now: T + i * 60000, counter: state(10 + i / 10, T + i * 60000)});
    const lastPoll = T + 17 * 60000, published = lastPoll + 2000;
    const lower = h.run({now: published, reported: state(47, published)});
    assert.equal(lower.reason, 'waiting-for-aligned-report');
    assert.equal(lower.value, 47);
    assert.ok(Math.abs(lower.morningPacingSoc - 47.7) < 1e-8);
    const awaiting = h.input();
    assert.equal(estimateSoc({...awaiting, now: lastPoll + 60000}).morningPacingSoc, lower.morningPacingSoc);
    assert.equal(estimateSoc({...awaiting, now: lastPoll + 60001}).morningPacingSoc, undefined);
    assert.equal(estimateSoc({...awaiting, reported: state(45, published + 1)}).morningPacingSoc, undefined);
    const next = h.run({now: published + 1100, counter: state(11.702, published + 1100)});
    assert.ok(Math.abs(next.morningPacingSoc - 47.702) < 1e-8);
});

test('a reconnected vehicle uses only the newly synchronized session for morning pacing', () => {
    const h = harness({reported: state(55), capacityKWh: 90, morningPacing: true});
    h.run();
    h.run({now: T + 1000, car: state(1, T + 1000)});
    h.run({now: T + 2000, car: state(2, T + 2000), counter: state(20, T + 2000)});
    h.run({now: T + 3000, counter: state(20.001, T + 3000)});
    const start = T + 4000;
    const arrival = h.run({now: start, reported: state(46, start), counter: state(20.002, start)});
    assert.equal(arrival.value, 46);
    assert.equal(arrival.morningPacingSoc, undefined);
    for (let i = 1; i <= 17; i++) h.run({now: start + i * 60000, counter: state(20.002 + i / 10, start + i * 60000)});
    const lower = h.run({reported: state(47, start + 17 * 60000)});
    assert.ok(Math.abs(lower.morningPacingSoc - 47.7) < 1e-8);
});

test('a late Mii report cannot freeze a continuously metered charge out of reach of the counter history', () => {
    const minute = 60000, step = 5000;
    const h = harness({reported: state(55), capacityKWh: 32.3});
    const arrival = T + 85 * minute;
    const lateReport = state(60, arrival - 75 * minute);
    const firstGain = (60.5 - 55) * 32.3 / 90;
    let before = h.run();
    for (let at = T + step; at <= arrival; at += step) {
        before = h.run({now: at, counter: state(10 + firstGain * (at - T) / (arrival - T), at)});
    }
    assert.ok(Math.abs(before.value - 60.5) < 1e-9);
    assert.ok(before.ledger.samples[0][0] > lateReport.ts + minute);

    const saved = h.input();
    const deferred = h.run({reported: lateReport});
    assert.equal(deferred.value, before.value);
    assert.equal(deferred.reported, 60);
    assert.equal(deferred.reason, 'energy-estimate-pending-report');
    assert.deepEqual(deferred.observation, {value: 55, timestamp: T});
    assert.deepEqual(deferred.ledger.latestReport, {value: 60, ts: lateReport.ts});
    assert.equal(estimateSoc(h.input()).value, deferred.value, 'restart or replay adds no energy');

    // Alpha 354 could already have displayed the late report while retaining its continuous meter basis.
    const old = JSON.parse(saved.ledgerText);
    old.latestReport = {value: 60, ts: lateReport.ts};
    old.latestSoc = {source: 'reported', at: lateReport.ts, observedValue: 60,
        value: 60, valueAt: lateReport.ts, estimated: false};
    const upgraded = estimateSoc({...saved, reported: lateReport, ledgerText: JSON.stringify(old)});
    assert.equal(upgraded.value, before.value);
    assert.deepEqual(upgraded.observation, deferred.observation);

    let charged;
    for (let at = arrival + step; at <= arrival + 60 * minute; at += step) {
        charged = h.run({now: at, counter: state(10 + firstGain + 1.57 * (at - arrival) / (60 * minute), at)});
    }
    assert.ok(Math.abs(charged.value - (60.5 + 1.57 * 90 / 32.3)) < 1e-9);
    assert.equal(charged.ledger.basis.reportTs, T);
    assert.equal(charged.ledger.lastEstimate.reportTs, T);
    const corrected = h.run({reported: state(64, h.input().now)});
    assert.equal(corrected.value, 64, 'a newer aligned measurement can correct the estimate downwards');
    assert.equal(corrected.observation.timestamp, h.input().now);

    const afterGap = estimateSoc({...saved, now: arrival + 2 * minute, reported: lateReport,
        counter: state(10 + firstGain + 0.1, arrival + 2 * minute)});
    assert.equal(afterGap.estimated, false);
    assert.equal(afterGap.value, 60);
    assert.equal(afterGap.ledger.basis.continuous, false);
});

test('a late measurement that supersedes a manual correction cannot revive the older automatic anchor', () => {
    const h = harness();
    h.run();
    h.correct(75);
    for (let seconds = 1; seconds <= 400; seconds++) {
        const at = T + seconds * 1000;
        h.run({now: at, counter: state(10 + seconds / 3600, at)});
    }
    const measured = h.run({reported: state(60, T + 10000)});
    assert.equal(measured.manualCleared, true);
    assert.equal(measured.value, 60);
    assert.equal(measured.ledger.basis, null);
    assert.equal(estimateSoc(h.input()).value, 60);
});

test('native ts protects a manual observation and measured charge from a 40-hour-old import', () => {
    const old = T - 40 * 3600000;
    const h = harness({reported: state(91, old)});
    h.run(); h.correct(23);
    const charged = h.run({now: T + 30000, counter: state(10.5, T + 30000),
        reported: {...state(82, old - 1000), lc: T + 30000}});
    assert.equal(charged.value, 23.9);
    assert.equal(charged.sourceTimestamp, T);
    assert.equal(charged.manual, true);
    assert.equal(charged.reported, 82, 'raw diagnostics remain visible');
    const restarted = estimateSoc({...h.input(), ledgerText: JSON.stringify(charged.ledger)});
    assert.equal(restarted.value, 23.9);
    assert.equal(restarted.ledger.latestReport.ts, old);
});

test('a newer vehicle measurement replaces even a higher manual correction without counter alignment', () => {
    const h = harness(); h.run(); h.correct(94);
    const fresh = h.run({now: T + 120000, reported: state(12, T + 90000)});
    assert.equal(fresh.value, 12);
    assert.equal(fresh.sourceTimestamp, T + 90000);
    assert.equal(fresh.manualCleared, true);
    assert.equal(fresh.ledger.manual, undefined);
    assert.match(fresh.correctionStatus, /Neuere Fahrzeugmessung/);
    assert.equal(h.run({reported: state(99, T + 1000)}).value, 12);
});

test('vehicle authority is the observation time, not the last energy-counter time', () => {
    const h = harness(); h.run(); h.correct(60);
    assert.equal(h.run({now: T + 30000, counter: state(10.5, T + 30000)}).value, 60.9);
    const fresh = h.run({now: T + 60000, counter: state(11, T + 60000), reported: state(50, T + 30000)});
    assert.equal(fresh.value, 50.9, 'only energy measured after the new report is added');
    assert.equal(fresh.sourceTimestamp, T + 30000);
    assert.equal(fresh.manual, undefined);
    assert.equal(h.run().value, 50.9, 'replaying the frame never counts the charge twice');
});

for (const estimationEnabled of [false, true]) test(`newest vehicle report survives replay and restart; estimation=${estimationEnabled}`, () => {
    const h = harness({estimationEnabled, reported: state(72)});
    h.run();
    const delayed = h.run({now: T + 10000, reported: {...state(91, T - 1000), lc: T + 10000}});
    assert.equal(delayed.value, 72);
    assert.equal(delayed.sourceTimestamp, T);
    assert.equal(estimateSoc(h.input()).value, 72);
    assert.equal(h.run({now: T + 20000, reported: state(35, T + 20000)}).value, 35,
        'the newest percentage wins, not the largest one');
});

for (const invalid of [state(90, 0), {...state(90), ack: false}, {...state(90), q: 1},
    state(90, T + 5000), state(-1), state(101), undefined]) test(`invalid source cannot replace a valid observation: ${JSON.stringify(invalid)}`, () => {
    const h = harness({reported: state(72)}); h.run();
    const retained = h.run({reported: invalid});
    assert.equal(retained.value, 72);
    assert.equal(retained.sourceTimestamp, T);
    assert.equal(retained.ledger.latestReport.value, 72);
});

test('manual correction wins an equal measurement timestamp and operator reset remains explicit', () => {
    const h = harness(); h.run(); h.correct(23);
    assert.equal(h.run({reported: state(91)}).value, 23);
    assert.equal(h.run({now: T + 1000, reported: {...state(91), lc: T + 1000}}).value, 23);
    h.correct(-1);
    assert.equal(h.run().value, 91);
});

test('an explicit measurement clock takes priority over the publication clock', () => {
    const h = harness({measurementTimeConfigured: true, measurementTime: state(T - 3600000)});
    h.run(); h.correct(23);
    assert.equal(h.run({now: T + 2000, reported: state(91, T + 2000)}).value, 23);
    const latest = h.run({measurementTime: state(T + 1500, T + 2000)});
    assert.equal(latest.value, 91);
    assert.equal(latest.sourceTimestamp, T + 1500);
});

test('upgrade discards old publication-clock authority while retaining manual charge progress', () => {
    const legacy = harness({useStateTimestamp: false}); legacy.run(); legacy.correct(23);
    const charged = legacy.run({now: T + 30000, counter: state(10.5, T + 30000)});
    charged.ledger.lastKnownReport = {value: 91, ts: T + 20000};
    const upgraded = estimateSoc({...legacy.input(), useStateTimestamp: true,
        reported: state(91, T - 40 * 3600000), ledgerText: JSON.stringify(charged.ledger)});
    assert.equal(upgraded.value, 23.9);
    assert.equal(upgraded.sourceTimestamp, T);
    assert.equal(upgraded.ledger.latestReport.ts, T - 40 * 3600000);
    assert.equal(upgraded.ledger.manual.kwh, 10);
});

test('unplug ends charging accounting without allowing an older report to undo the manual observation', () => {
    const h = harness(); h.run(); h.correct(23);
    assert.equal(h.run({now: T + 30000, counter: state(10.5, T + 30000)}).value, 23.9);
    const unplugged = h.run({now: T + 31000, car: state(1, T + 31000)});
    assert.equal(unplugged.value, 23.9);
    assert.equal(unplugged.ledger.manual, undefined);
    const reconnected = h.run({now: T + 32000, car: state(2, T + 32000), counter: state(0, T + 32000)});
    assert.equal(reconnected.value, 23.9);
    assert.equal(h.run({now: T + 33000, reported: state(18, T + 33000), counter: state(0, T + 33000)}).value, 18);
});

test('manual authority uses the command timestamp rather than its later processing time', () => {
    const h = harness({now: T + 10000, reported: state(72, T + 5000)});
    h.run();
    const correction = correctSoc({...h.input(), value: 23, timestamp: T});
    assert.equal(correction.ok, true);
    assert.equal(correction.ledger.manual.at, T);
    const result = h.run({ledgerText: JSON.stringify(correction.ledger)});
    assert.equal(result.value, 72);
    assert.equal(result.sourceTimestamp, T + 5000);
});

test('a queued manual correction keeps its original observation time when the cable is connected', () => {
    const h = harness({car: state(1), reported: state(49, T - 1000)});
    h.run(); h.correct(65);
    const connected = h.run({now: T + 30000, car: state(2, T + 30000), counter: state(0, T + 30000)});
    assert.equal(connected.value, 65);
    assert.equal(connected.sourceTimestamp, T);
    assert.equal(connected.ledger.manual.at, T);
    const fresh = h.run({now: T + 31000, reported: state(60, T + 10000), counter: state(0, T + 31000)});
    assert.equal(fresh.value, 60);
    assert.equal(fresh.ledger.manual, undefined);
});


test('a delayed whole-percent morning rollback has one bounded receipt-time confirmation window', () => {
    const h = harness({reported: state(74), capacityKWh: 32.3, morningPacing: true,
        canWaitForReport: (previous, lower) => previous >= 75 && lower < 75});
    h.run();
    const meter = 10.36, minute = 60000;
    let at = T + minute;
    h.run({now: at, counter: state(meter, at)});
    at += minute;
    h.run({now: at, counter: state(meter, at), car: state(4, at)});
    const measured = at;
    for (let i = 0; i < 19; i++) {
        at += minute;
        h.run({now: at, counter: state(meter, at)});
    }
    const before = h.input();
    const substantial = estimateSoc({...before, reported: state(72, measured)});
    assert.equal(substantial.reason, 'morning-drop-pending');
    assert.equal(estimateSoc({...before, now: at + minute, reported: state(72, measured),
        counter: state(meter, at + minute), ledgerText: JSON.stringify(substantial.ledger)}).value, 72,
        'larger rollbacks retain the original source-time limit');
    const report = state(74, measured);
    const held = h.run({reported: report});
    assert.equal(held.reason, 'morning-drop-pending');
    assert.equal(held.reported, 74);
    assert.ok(held.value >= 75);
    assert.equal(held.ledger.pendingMorningDrop.firstSeenAt, at);
    const saved = h.input();
    assert.equal(estimateSoc(saved).reason, 'morning-drop-pending');
    assert.equal(estimateSoc({...saved, reported: state(74, measured + 1000)}).value, 74,
        'a distinct measurement confirms the lower level');
    assert.equal(estimateSoc({...saved, canWaitForReport: () => false}).value, 74,
        'deadline or mobility reserve takes precedence');
    for (let i = 0; i < 19; i++) {
        at += minute;
        const still = h.run({now: at, counter: state(meter, at)});
        assert.equal(still.reason, 'morning-drop-pending');
        assert.equal(still.ledger.pendingMorningDrop.firstSeenAt, saved.now);
    }
    at += minute;
    const expired = h.run({now: at, counter: state(meter, at)});
    assert.equal(expired.value, 74);
    assert.equal(expired.ledger.pendingMorningDrop, undefined);
});
