'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {jointPlanPreview} = require('../lib/optimization-preview');
const {BatteryLearning} = require('../lib/battery-learning');
const {DecisionHistory} = require('../lib/decision-history');
const {adaptiveWeight, frozenBlendSlots, SLOT} = require('../lib/load-forecast-comparison');
const now = Date.parse('2026-12-23T00:00:00Z');
const curve = (vals, key = 'valueW') => vals.map((v, i) => ({timestamp: now + i * SLOT, [key]: v}));
function plan() {
    const battery = curve([500, 1500, 0, -500]).map(x => ({...x, priceOptimized: true, forecastValid: true,
        gridChargeW: Math.max(0, x.valueW), priceLimitCt: 25, targetSoCPct: 80}));
    return {now, planAt: now, grid: curve([1500, 4000, 1000, 500]), battery,
        soc: curve([40, 45, 45, 43], 'value_pct'), prices: curve([10, 20, 35, 40], 'value_ct_kWh').map(x => ({...x, valid: true})),
        pv: curve([0, 0, 0, 0]), house: curve([1000, 1000, 1000, 1000]),
        vehicles: [curve([0, 1000, 0, 0]), curve([0, 0, 0, 0]), curve([0, 0, 0, 0])],
        dhw: curve([0, 500, 0, 0]), heating: curve([0, 0, 0, 0]),
        profile: {Valid: true, CapacityValid: true, Capacity_kWh: 15, MaxCharge_W: 2400},
        lower: 20, upper: 90, efficiency: 0.9};
}
test('joint comparison shifts only optional approved battery charging earlier, preserving grid energy and fixed loads', () => {
    const p = plan(), original = structuredClone(p), result = jointPlanPreview(p);
    assert.deepEqual(p, original); assert.equal(result.previewOnly, true);
    assert.equal(result.status, 'candidate'); assert.equal(result.changedSlots, 2);
    assert.equal(result.changes.reduce((a, x) => a + x.deltaW, 0), 0);
    assert.equal(result.candidate.importKWh, result.baseline.importKWh);
    assert.equal(result.candidate.exportKWh, result.baseline.exportKWh);
    assert.ok(result.candidate.buyEUR < result.baseline.buyEUR);
    assert.ok(result.candidate.peakW < result.baseline.peakW);
    assert.equal(result.fixedEnergyKWh.ev, 0.25); assert.equal(result.fixedEnergyKWh.heat, 0.125);
});
test('joint comparison rejects missing permission, reserve, higher price, tight SoC, stale or incomplete plan', () => {
    for (const change of [
        p => p.battery[0].gridChargeW = 0, p => p.battery[1].reserveGridChargeW = 500,
        p => p.prices[0].value_ct_kWh = 25, p => p.soc[0].value_pct = 79.9,
        p => p.battery[0].priceLimitCt = null
    ]) {
        const p = plan(); change(p); assert.notEqual(jointPlanPreview(p).status, 'candidate');
    }
    const p = plan(); p.planAt -= 1200001; assert.equal(jointPlanPreview(p).status, 'unavailable');
    const q = plan(); q.prices[0].valid = false; assert.equal(jointPlanPreview(q).status, 'unavailable');
    const r = plan(); r.prices[2].valid = false; r.prices[2].value_ct_kWh = null;
    const prefix = jointPlanPreview(r); assert.equal(prefix.completeHorizon, false); assert.equal(prefix.slots, 2);
});
function head(at, extra = {}) {
    return {index: 1, setpointId: 'sunenergyxt500.0.heads.1.control.GS', valid: true, sourceAck: true,
        deviceTs: at, actual_W: 2000, soc_pct: 40, packs: 3, owned: true, settled: true,
        reportedGS_W: -2000, ...extra};
}
function snap(at, h) {
    return {ts: at, battery: {deviceProfile: {Valid: true, CapacityValid: true, Capacity_kWh: 15},
        headFeedback: {valid: true, heads: [h]}}};
}
test('GP settling samples require real distinct timestamps, command echo and sustained settled feedback', () => {
    const l = new BatteryLearning();
    const timing = {commandId: 'a', issuedAt: now, deadlineAt: now + 15000, requestedGS_W: -2000,
        baseline: {gpInternal_W: 0}, gsEcho: {state: 'observed'}, gpResponse: {state: 'observed', latency_ms: 1000, deviceTs: now + 1000}};
    const first = snap(now + 5000, head(now + 5000, {feedbackTiming: timing}));
    assert.equal(l.observe(first).responses[0].samples, 0);
    assert.equal(l.observe(first).responses[0].samples, 0);
    const second = snap(now + 10000, head(now + 10000, {feedbackTiming: timing}));
    const r = l.observe(second);
    assert.equal(r.responses[0].samples, 1); assert.equal(r.responses[0].settlingP90Ms, 5000);
    assert.equal(r.responses[0].suggestedWaitMs, null);
    assert.equal(l.observe(snap(now + 15000, head(now + 15000, {feedbackTiming: timing}))).responses[0].samples, 1);
});
test('apparent efficiency needs substantial contiguous AC energy and SoC change, rejects gaps and resets on topology change', () => {
    const l = new BatteryLearning(); let r;
    for (let i = 0; i <= 360; i++) {
        const at = now + i * 10000;
        r = l.observe(snap(at, head(at, {soc_pct: 40 + i / 36})), 20, 0.81);
    }
    assert.equal(r.efficiency.length, 1); assert.equal(r.efficiency[0].samples, 1);
    assert.ok(Math.abs(r.efficiency[0].median - 0.75) < 0.0001);
    assert.equal(r.costs.length, 0, 'not a round trip without discharge evidence');
    const at = now + 4000000;
    assert.equal(l.observe(snap(at, head(at, {packs: 2}))).efficiency.length, 0);
    const another = new BatteryLearning();
    for (let i = 0; i < 30; i++) {
        const t = now + i * 60000;
        r = another.observe(snap(t, head(t, {soc_pct: 40 + i})));
    }
    assert.equal(r.efficiency.length, 0);
});
test('decision timeline has observed reasons, old/new current and bounded explicit gaps', () => {
    const h = new DecisionHistory();
    const observe = (t, amp) => h.observe({ts: t, control: {}, wallboxes: [{wb: 0, OutputActive: true, target_W: amp * 230}]},
        {valid: true, released: true, gridW: 6000, vehicles: [{wb: 0, targetA: amp, commandA: amp,
            soc: 45, reason: 'Pflichtladung', budget: {reason: 'NT budget'}}]}, now);
    observe(now, 10); observe(now + 5000, 9);
    const r = observe(now + 20000, 9);
    assert.equal(r.events.length, 3); assert.equal(r.events[1].previous.commandA, 10);
    assert.equal(r.events[1].allocationReason, 'NT budget'); assert.equal(r.events[2].kind, 'observation-gap');
    for (let i = 1; i < 300; i++) observe(now + 20000 + i * 5000, 6 + i % 2);
    assert.ok(h.report().evicted > 0); assert.ok(Buffer.byteLength(JSON.stringify(h.report())) < 48000);
});
function forecastDays() {
    const start = new Date(2026, 11, 1).getTime(), entries = [], actual = new Map();
    for (let i = 0; i < 10; i++) {
        const day = start + i * 86400000;
        entries.push({start: day, end: day + 86400000, issuedAt: day - 3600000, date: String(i), ensembleVersion: 1,
            slots: Array.from({length: 96}, (_, k) => {
                const timestamp = day + k * SLOT; actual.set(timestamp, 1800);
                return {timestamp, medianW: 1000, lassoW: 2000, blendW: 1500, hybridW: 2000};
            })});
    }
    return {entries, actual, time: entries.at(-1).end + 3600000};
}
test('adaptive Lasso weight requires forward-tested complete days and freezes only an independently issued candidate', () => {
    const {entries, actual, time} = forecastDays();
    const a = adaptiveWeight(entries, actual, time);
    assert.equal(a.status, 'qualified'); assert.equal(a.lassoWeight, 0.8); assert.equal(a.validationDays, 4);
    assert.equal(adaptiveWeight(entries.slice(-6), actual, time).lassoWeight, 0.5);
    const start = entries.at(-1).end + 86400000;
    const next = {...entries.at(-1), start, end: start + 86400000, issuedAt: time,
        slots: entries.at(-1).slots.map((row, i) => ({...row, timestamp: start + i * SLOT})), adaptive: a};
    // Issuance must be on the previous local calendar day.
    const raw = JSON.stringify({schema: 1, signature: 's', entries: [next]});
    assert.equal(frozenBlendSlots(raw, 's', time, start, start + SLOT, true).get(start), 1800);
    assert.equal(frozenBlendSlots(raw, 's', time, start, start + SLOT, false).get(start), 1500);
    next.adaptive = {...a, trainedThrough: time + 1};
    assert.equal(frozenBlendSlots(JSON.stringify({schema: 1, signature: 's', entries: [next]}), 's', time, start, start + SLOT, true).get(start), 1500);
    actual.delete(entries.at(-1).slots[0].timestamp);
    // Last complete day remains within 3 days; missing last day is not invented.
    assert.equal(adaptiveWeight(entries, actual, time).validationDays, 3);
});
