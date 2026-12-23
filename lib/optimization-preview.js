'use strict';

// Joint, deliberately non-authoritative comparison of the existing 48h plan.
// EV, heat and appliance commitments are fixed. Only already planned optional
// battery purchases may be moved earlier, into another authorized purchase
// slot. No new permission, no device writes, no export-credit assumptions.
const STEP = 900000;
const finite = n => typeof n === 'number' && Number.isFinite(n);
const rounded = n => Math.round(n * 1000) / 1000;
function mapSeries(series, field, nonnegative = false, allowInvalid = false) {
    if (!Array.isArray(series) || !series.length || series.length > 192) return null;
    const map = new Map();
    for (const p of series) {
        if (!finite(p?.timestamp) || p.timestamp % STEP || map.has(p.timestamp)
            || (!finite(p[field]) && !(allowInvalid && p.valid === false && p[field] === null)) || nonnegative && p[field] < 0) return null;
        map.set(p.timestamp, p);
    }
    return map;
}

function jointPlanPreview({now, planAt, grid, battery, soc, prices, pv, house, vehicles, dhw, heating,
    profile, lower, upper, efficiency, pvRiskW = null, loadRiskW = null, heatPumpPresent = false}) {
    const base = {schema: 1, previewOnly: true, productionReady: false, status: 'unavailable',
        reason: '', at: now, planAt: planAt ?? null, baseline: null, candidate: null, changes: [],
        heatPump: heatPumpPresent ? 'No separately metered forecast of thermal flexibility; existing plan is fixed' : 'not-configured',
        constraints: 'Fixed EV/heat/appliance plans; original grid purchase slots only; no new grid permission, no phase or comfort proof. No actuator output.'};
    const fail = reason => ({...base, reason});
    if (!finite(now) || !finite(planAt) || planAt <= 0 || planAt > now || now - planAt > 1200000)
        return fail('missing-or-stale-plan');
    if (!profile || profile.Valid !== true || profile.CapacityValid !== true
        || ![profile.Capacity_kWh, profile.MaxCharge_W, lower, upper, efficiency].every(finite)
        || profile.Capacity_kWh <= 0 || profile.MaxCharge_W < 0 || lower < 0 || lower >= upper || upper > 100
        || efficiency < 0.5 || efficiency > 1) return fail('invalid-storage-limits');
    const g = mapSeries(grid, 'valueW'), b = mapSeries(battery, 'valueW'), s = mapSeries(soc, 'value_pct'),
        p = mapSeries(prices, 'value_ct_kWh', false, true), v = mapSeries(pv, 'valueW', true), h = mapSeries(house, 'valueW', true),
        d = mapSeries(dhw, 'valueW', true), ht = mapSeries(heating, 'valueW', true);
    const ev = Array.isArray(vehicles) && vehicles.length === 3 ? vehicles.map(x => mapSeries(x, 'valueW', true)) : [];
    if (!g || !b || !s || !p || !v || !h || !d || !ht || ev.length !== 3 || ev.some(x => !x))
        return fail('missing-plan-inputs');
    const start = Math.ceil(now / STEP) * STEP;
    const plannedTimes = [...g.keys()].filter(t => t >= start && t < start + 192 * STEP).sort((a, z) => a - z);
    const times = [];
    for (const t of plannedTimes) {
        if (t !== start + times.length * STEP || [b, s, p, v, h, d, ht, ...ev].some(m => !m.has(t))
            || p.get(t).valid !== true || !finite(p.get(t).value_ct_kWh)) break;
        times.push(t);
    }
    if (!times.length) return fail('incomplete-or-unmatched-quarters');
    const slots = times.map(t => ({t, grid: g.get(t).valueW, battery: b.get(t), soc: s.get(t).value_pct,
        price: p.get(t).value_ct_kWh, pv: v.get(t).valueW, house: h.get(t).valueW,
        appliance: finite(g.get(t).applianceW) ? g.get(t).applianceW : 0,
        ev: ev.reduce((sum, m) => sum + m.get(t).valueW, 0), heat: d.get(t).valueW + ht.get(t).valueW}));
    if (slots.some(x => x.soc < 0 || x.soc > 100 || Math.abs(x.price) > 1000))
        return fail('invalid-soc-or-price');
    const riskW = finite(pvRiskW) && finite(loadRiskW) ? Math.max(0, pvRiskW) + Math.max(0, loadRiskW) : null;
    const summarize = (changes) => {
        let importKWh = 0, exportKWh = 0, buyEUR = 0, peakW = 0, stressPeakW = 0;
        slots.forEach((x, i) => {
            const power = x.grid + changes[i];
            importKWh += Math.max(0, power) / 4000; exportKWh += Math.max(0, -power) / 4000;
            buyEUR += Math.max(0, power) / 4000 * x.price / 100;
            peakW = Math.max(peakW, power);
            if (riskW !== null) stressPeakW = Math.max(stressPeakW, power + Math.min(x.pv, Math.max(0, pvRiskW)) + Math.max(0, loadRiskW));
        });
        return {importKWh: rounded(importKWh), exportKWh: rounded(exportKWh), buyEUR: rounded(buyEUR), peakW,
            stressPeakW: riskW === null ? null : stressPeakW};
    };
    const delta = slots.map(() => 0), socDelta = slots.map(() => 0);
    const baseline = summarize(delta);
    const eligible = x => x.battery.priceOptimized === true && x.battery.forecastValid === true
        && finite(x.battery.gridChargeW) && x.battery.gridChargeW > 0
        && finite(x.battery.valueW) && x.battery.valueW >= x.battery.gridChargeW
        && finite(x.battery.priceLimitCt) && x.price <= x.battery.priceLimitCt
        && !(x.battery.reserveGridChargeW > 0) && x.grid >= x.battery.gridChargeW
        && !(x.battery.operatingWindow?.calibrationStart)
        && x.soc >= lower && x.soc <= upper;
    const whToPct = efficiency / (profile.Capacity_kWh * 40);
    // Only earlier moves: all intermediate SoCs rise, the final SoC and
    // all subsequent commitments remain unchanged. Preserve upper bound and
    // original per-slot forecast target where present. 1% margin for rounding.
    for (let j = slots.length - 1; j > 0; j--) {
        const donor = slots[j];
        if (!eligible(donor)) continue;
        const earlier = slots.slice(0, j).map((x, i) => ({x, i})).filter(({x}) =>
            eligible(x) && x.price <= donor.price && x.price <= donor.battery.priceLimitCt)
            .sort((a, z) => a.x.price - z.x.price || (a.x.grid + delta[a.i]) - (z.x.grid + delta[z.i]));
        for (const {x, i} of earlier) {
            let room = Math.min(donor.battery.gridChargeW + delta[j], profile.MaxCharge_W - x.battery.valueW - delta[i],
                baseline.peakW - x.grid - delta[i], donor.grid + delta[j]);
            // Same-price moves must actually level the two quarters.
            if (x.price === donor.price) room = Math.min(room, (donor.grid + delta[j] - x.grid - delta[i]) / 2);
            for (let k = i; k < j && room > 0; k++) {
                const q = slots[k];
                if (!finite(q.battery.targetSoCPct) || q.battery.operatingWindow?.calibrationStart
                    || q.soc < lower || q.soc > upper) { room = 0; break; }
                const cap = Math.min(upper, q.battery.targetSoCPct);
                room = Math.min(room, (cap - 1 - q.soc - socDelta[k]) / whToPct);
            }
            const moveW = Math.floor(room);
            if (moveW < 10) continue;
            delta[i] += moveW; delta[j] -= moveW;
            for (let k = i; k < j; k++) socDelta[k] += moveW * whToPct;
        }
    }
    const candidate = summarize(delta);
    const changed = delta.filter(Boolean).length;
    // Do not publish a proposal when modeled costs/export/peak regress.
    if (candidate.buyEUR > baseline.buyEUR || candidate.exportKWh !== baseline.exportKWh
        || candidate.peakW > baseline.peakW || riskW !== null && candidate.stressPeakW > baseline.stressPeakW)
        return {...base, baseline, candidate: baseline, status: 'no-improvement', reason: 'candidate-rejected'};
    const totals = key => rounded(slots.reduce((sum, x) => sum + x[key], 0) / 4000);
    return {...base, status: changed ? 'candidate' : 'no-improvement',
        reason: changed ? 'earlier-authorized-purchases' : 'no-qualified-shift',
        baseline, candidate, from: start, to: times.at(-1) + STEP, slots: slots.length, plannedSlots: plannedTimes.length, completeHorizon: times.length === plannedTimes.length,
        fixedEnergyKWh: {house: totals('house'), ev: totals('ev'), heat: totals('heat'), appliance: totals('appliance'), pv: totals('pv')},
        changedSlots: changed, savingsEUR: rounded(baseline.buyEUR - candidate.buyEUR),
        // Compact but complete change list, only future full slots.
        changes: delta.flatMap((w, i) => w ? [{timestamp: slots[i].t, deltaW: w,
            originalBatteryW: slots[i].battery.valueW, candidateBatteryW: slots[i].battery.valueW + w}] : []),
        risk: riskW === null ? 'unavailable' : 'assumed additive forecast stress; not a confidence guarantee'};
}
module.exports = {jointPlanPreview, mapSeries};
