'use strict';

const finite = v => typeof v === 'number' && Number.isFinite(v);
const num = v => finite(v) ? v : null;
const text = v => typeof v === 'string' ? v.slice(0, 144) : '';
const meaningfulW = (a, b) => a !== b && (a === null || b === null || Math.sign(a) !== Math.sign(b) || Math.abs(a - b) >= 100);

// Compact sampled timeline. Existing DecisionRecords remain authoritative;
// a five-second snapshot cannot prove intermediate commands or their causes.
class DecisionHistory {
    constructor() {this.events = []; this.previous = new Map(); this.lastEvent = new Map(); this.lastAt = null; this.startedAt = null; this.evicted = 0;}
    observe(snapshot, live, planAt) {
        const now = snapshot.ts;
        if (!finite(now)) return this.report();
        if (this.startedAt === null) this.startedAt = now;
        const fresh = this.lastAt === null || now > this.lastAt && now - this.lastAt <= 10000;
        if (this.lastAt !== null && now <= this.lastAt) return this.report();
        const control = snapshot.control || {};
        const common = {at: now, gridW: num(live.gridW), planAt: num(planAt),
            valid: live.valid === true && live.released === true, gridLimitActive: control.GridOperatorLimitActive === true};
        const rows = (live.vehicles || []).slice(0, 3).map(w => {
            const raw = snapshot.wallboxes?.find(x => x.wb === w.wb);
            return {...common, actor: 'wallbox' + w.wb, targetA: num(w.targetA), commandA: num(w.commandA),
                targetW: num(raw?.target_W), commandW: null, actualW: num(w.actualW), phases: num(w.phases),
                active: raw?.OutputActive ?? null, soc: num(w.soc), targetSoc: num(w.targetSoc),
                reason: text(w.reason), allocationReason: text(w.budget?.reason),
                availableW: num(w.budget?.availableW), pvW: num(w.budget?.pvW)};
        });
        for (const [actor, d] of [['battery', snapshot.battery], ['dhw', snapshot.ehz], ['heating', snapshot.heating], ['heatpump', snapshot.heatPump]]) {
            if (!d || d.Present !== true) continue;
            rows.push({...common, actor, targetA: null, commandA: null, targetW: num(d.target_W),
                commandW: num(d.OutputCommandInternal_W ?? d.OutputCommand_W), actualW: num(d.actual_W),
                phases: null, active: d.OutputActive ?? null, soc: num(d.soc_pct), targetSoc: null,
                mode: actor === 'heatpump' ? text(d.RequestedMode) : '',
                reason: text(d.OutputStatus || d.AdviceReason || d.Status || d.ControlReason), allocationReason: ''});
        }
        for (const row of rows) {
            const prior = this.previous.get(row.actor), last = this.lastEvent.get(row.actor);
            const changed = !last || ['targetA', 'commandA', 'phases', 'active', 'valid', 'gridLimitActive', 'mode']
                .some(key => row[key] !== last[key])
                || meaningfulW(row.targetW, last.targetW) || meaningfulW(row.commandW, last.commandW);
            const reasonChange = last && now - last.at >= 60000
                && (row.reason !== last.reason || row.allocationReason !== last.allocationReason);
            if (!fresh || changed || reasonChange) {
                this.events.push({...row, kind: !fresh ? 'observation-gap' : !prior ? 'initial' : 'observed-change',
                    previous: prior ? {at: prior.at, targetA: prior.targetA, commandA: prior.commandA,
                        targetW: prior.targetW, commandW: prior.commandW, soc: prior.soc, reason: prior.reason} : null});
                this.lastEvent.set(row.actor, row);
                while (this.events.length > 128 || Buffer.byteLength(JSON.stringify(this.events)) > 44000) {
                    this.events.shift(); this.evicted++;
                }
            }
            this.previous.set(row.actor, row);
        }
        this.lastAt = now;
        return this.report();
    }
    report() {return {schema: 1, from: this.startedAt, through: this.lastAt, evicted: this.evicted, events: this.events,
        note: 'Sampled five-second observations. Reasons are contemporaneous controller/allocator messages, not inferred causality. Intermediate or unobserved decisions remain unknown; original DecisionRecords are authoritative.'};}
}
module.exports = {DecisionHistory};
