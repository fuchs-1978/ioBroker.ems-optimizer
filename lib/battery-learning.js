'use strict';

const {quantile} = require('./transition-assessment');
const finite = x => typeof x === 'number' && Number.isFinite(x);
const MAX_SAMPLES = 64;
const powerBand = w => Math.abs(w) < 500 ? '100-499W' : Math.abs(w) < 1000 ? '500-999W'
    : Math.abs(w) < 2000 ? '1000-1999W' : '2000W+';
const append = (a, x) => { a.push(x); if (a.length > MAX_SAMPLES) a.shift(); };

class BatteryLearning {
    constructor() {
        this.heads = new Map(); this.efficiency = new Map(); this.segment = null; this.topology = null;
    }
    observe(snapshot, priceCt = null, configuredRoundTrip = null) {
        const now = snapshot.ts, battery = snapshot.battery;
        const heads = battery?.headFeedback?.heads;
        const profile = battery?.deviceProfile;
        const valid = finite(now) && battery?.headFeedback?.valid === true && profile?.Valid === true
            && profile.CapacityValid === true && finite(profile.Capacity_kWh) && profile.Capacity_kWh > 0
            && Array.isArray(heads) && heads.length > 0 && heads.length <= 3
            && heads.every(h => h.valid === true && h.sourceAck === true && !h.sourceQ
                && finite(h.deviceTs) && h.deviceTs > 0 && h.deviceTs <= now && now - h.deviceTs <= 30000
                && finite(h.actual_W) && finite(h.soc_pct) && h.soc_pct >= 0 && h.soc_pct <= 100
                && Number.isInteger(h.packs) && h.packs > 0 && typeof h.setpointId === 'string');
        if (valid) {
            const topology = JSON.stringify([profile.Capacity_kWh, ...heads.map(h => [h.setpointId, h.packs])]);
            if (topology !== this.topology) {
                this.topology = topology; this.heads.clear(); this.efficiency.clear(); this.segment = null;
            }
            heads.forEach(h => this.observeHead(h, now));
            this.observeEnergy(heads, profile);
        } else {
            this.segment = null;
            for (const observed of this.heads.values()) observed.pending = null;
        }
        const responses = [...this.heads.values()].map(({index, samples}) => {
            const settled = samples.map(s => s.settleMs);
            return {head: index, samples: settled.length, responseP50Ms: quantile(samples.map(s => s.responseMs), 0.5),
                responseP90Ms: quantile(samples.map(s => s.responseMs), 0.9),
                settlingP90Ms: quantile(settled, 0.9),
                suggestedWaitMs: settled.length >= 5 ? Math.ceil(quantile(settled, 0.9) / 1000) * 1000 : null};
        });
        const curves = [...this.efficiency.entries()].map(([key, samples]) => ({key, samples: samples.length,
            median: quantile(samples.map(s => s.estimate), 0.5),
            lower: quantile(samples.map(s => s.lower), 0.1),
            upper: quantile(samples.map(s => s.upper), 0.9),
            acKWh: samples.reduce((sum, s) => sum + s.acKWh, 0)}));
        const costs = curves.filter(c => c.key.startsWith('charge:')).flatMap(charge => {
            const discharge = curves.find(c => c.key === charge.key.replace('charge:', 'discharge:'));
            if (!discharge || discharge.samples < 3 || charge.samples < 3 || !(charge.lower > 0) || !(discharge.lower > 0)) return [];
            const conservativeRoundTrip = charge.lower * discharge.lower;
            return [{band: charge.key.slice(7), conservativeRoundTrip,
                deliveryCostCtPerKWh: finite(priceCt) && priceCt >= 0 ? priceCt / conservativeRoundTrip : null}];
        });
        return {schema: 1, at: now, status: valid ? 'observing' : 'missing-fresh-sunenergy-heads', previewOnly: true,
            responses, efficiency: curves, costs,
            configuredRoundTrip: finite(configuredRoundTrip) && configuredRoundTrip > 0 && configuredRoundTrip <= 1 ? configuredRoundTrip : null,
            note: 'Session-only; response/settling are GP observations, not causal SMA grid response. Efficiency is apparent AC/SoC conversion (nominal capacity, ±2 percentage-point endpoint uncertainty); other energy paths and temperature may distort it. Never tunes control automatically.'};
    }
    observeHead(h, now) {
        let o = this.heads.get(h.setpointId);
        if (!o) { o = {index: h.index, lastTs: 0, lastToken: null, pending: null, samples: []}; this.heads.set(h.setpointId, o); }
        if (h.deviceTs <= o.lastTs) return;
        o.lastTs = h.deviceTs;
        const t = h.feedbackTiming, token = t?.commandId;
        if (!token || h.owned !== true || h.fault || !finite(t.issuedAt) || !finite(t.deadlineAt)
            || t.issuedAt > h.deviceTs || now > t.deadlineAt + 30000
            || !finite(t.requestedGS_W) || h.reportedGS_W !== t.requestedGS_W
            || t.gsEcho?.state !== 'observed' || t.gpResponse?.state !== 'observed'
            || !finite(t.gpResponse.latency_ms) || t.gpResponse.latency_ms < 0
            || !finite(t.gpResponse.deviceTs) || t.gpResponse.deviceTs > h.deviceTs
            || !finite(t.baseline?.gpInternal_W) || Math.abs(-t.requestedGS_W - t.baseline.gpInternal_W) < 100) {
            o.pending = null; return;
        }
        if (token !== o.lastToken) {
            o.lastToken = token; o.pending = {token, first: null};
        }
        if (!o.pending) return;
        const tolerance = Math.max(20, Math.abs(t.requestedGS_W) * 0.05);
        if (Math.abs(h.actual_W + t.requestedGS_W) > tolerance || h.settled !== true) { o.pending.first = null; return; }
        if (o.pending.first === null) { o.pending.first = h.deviceTs; return; }
        if (h.deviceTs - o.pending.first < 3000) return;
        append(o.samples, {responseMs: t.gpResponse.latency_ms, settleMs: o.pending.first - t.issuedAt});
        o.pending = null;
    }
    observeEnergy(heads, profile) {
        const times = heads.map(h => h.deviceTs), at = Math.min(...times);
        const active = heads.filter(h => Math.abs(h.actual_W) >= 100);
        const watts = heads.reduce((sum, h) => sum + h.actual_W, 0), direction = Math.sign(watts);
        const packs = heads.reduce((n, h) => n + h.packs, 0);
        const soc = heads.reduce((sum, h) => sum + h.packs * h.soc_pct, 0) / packs;
        const key = (direction > 0 ? 'charge:' : 'discharge:') + powerBand(watts) + ':' + active.length + 'head(s)';
        if (Math.max(...times) - at > 3000 || Math.abs(watts) < 100 || !active.length
            || active.some(h => Math.sign(h.actual_W) !== direction)
            || heads.some(h => h.fault || h.owned !== true && Math.abs(h.actual_W) >= 100 || h.unobservedCommand_W)) {
            this.segment = null; return;
        }
        const q = this.segment;
        if (q && at === q.at) return;
        if (!q || q.key !== key || at < q.at || at - q.at > 30000
            || (soc - q.soc) * direction < -0.5) {
            this.segment = {key, start: at, at, soc, initialSoc: soc, watts, acKWh: 0}; return;
        }
        q.acKWh += Math.abs(q.watts) * (at - q.at) / 3600000000;
        q.at = at; q.watts = watts; q.soc = soc;
        const difference = (soc - q.initialSoc) * direction;
        if (difference < 10 || at - q.start < 1800000 || q.acKWh < 0.2) return;
        const dc = profile.Capacity_kWh * difference / 100;
        const uncertainty = profile.Capacity_kWh * 2 / 100;
        const estimate = direction > 0 ? dc / q.acKWh : q.acKWh / dc;
        const lower = direction > 0 ? (dc - uncertainty) / q.acKWh : q.acKWh / (dc + uncertainty);
        const upper = direction > 0 ? (dc + uncertainty) / q.acKWh : q.acKWh / (dc - uncertainty);
        // Reject inconsistent energy paths, do not silently clamp an
        // impossible point estimate into a supposedly efficient measurement.
        if (estimate >= 0.3 && estimate <= 1 && lower > 0 && upper >= estimate) {
            const list = this.efficiency.get(key) || [];
            append(list, {estimate, lower, upper: Math.min(1, upper), acKWh: q.acKWh});
            this.efficiency.set(key, list);
        }
        this.segment = null;
    }
}
module.exports = {BatteryLearning, powerBand};
