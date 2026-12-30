'use strict';

const {createHash} = require('node:crypto');
const {classify} = require('./heatpump-learning-advice');
const MINUTE = 60000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const HORIZONS = [1, 2, 4, 6];
const SOURCES = ['matched', 'settled-aggregate', 'transition-aggregate'];
const MAX_SAMPLES = 120, MAX_AGE = 14 * DAY;
const range = (n, lo, hi) => Number.isFinite(n) && n >= lo && n <= hi;
const round = n => Number.isFinite(n) ? Math.round(n * 1000) / 1000 : null;
const demandClose = (a, b) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= 20);
const phaseOf = room => room.setpointTransition?.direction || 'steady';

function regime(room, outside, ctx, settings) {
    if (!room.valid || !range(room.temperatureC, 5, 40) || !range(outside, -35, 40)) return {reason: 'Raum-/Außenwert fehlt'};
    if (!range(room.targetC, 16, 26)) return {reason: 'Komfort-Sollwert fehlt oder Sonderbetrieb'};
    if (room.mode === 'unknown' || room.links.some(l => !range(l.demandPct, 0, 100))) return {reason: 'Heizanforderung unbekannt'};
    if (room.influence && room.influence.category !== 'clear') return {reason: room.influence.label};
    if (settings.advice?.error) return {reason: 'Diagnosekonfiguration prüfen'};
    const flags = ctx && settings.advice ? classify(ctx, room.links, settings.advice) : null;
    if (flags?.special || flags?.unknown) return {reason: 'Sonderbetrieb oder fehlender Betriebszustand'};
    const phase = phaseOf(room), transition = room.setpointTransition;
    if (phase === 'unknown') return {reason: 'Sollwertübergang unbekannter Richtung'};
    if (phase === 'lowering' && room.mode !== 'no-request' || phase === 'raising' && room.mode === 'no-request')
        return {reason: 'Sollwertwechsel: passende Anforderung abwarten'};
    return {temp: room.temperatureC, goal: room.targetC, outside, mode: room.mode,
        demand: room.links.map(l => l.demandPct), phase, from: transition?.fromC ?? null,
        transitionAge: transition?.ageMinutes ?? null, transitionAt: transition?.startedAt ?? null};
}

function validSample(s, room, now) {
    return s && range(s.at, now - MAX_AGE, now + 1000) && range(s.temp, 5, 40) && range(s.goal, 16, 26)
        && range(s.outside, -35, 40) && ['no-request', 'mixed', ...room.links.map(l => l.circuit)].includes(s.mode)
        && Array.isArray(s.demand) && s.demand.length === room.links.length && s.demand.every(v => range(v, 0, 100))
        && range(s.slope, -4, 4) && (s.phase === 'steady' ? s.from === null && s.transitionAge === null
            : range(s.from, 5, 35) && range(s.transitionAge, 0, 720)
            && (s.phase === 'lowering' ? s.mode === 'no-request' && s.from > s.goal
                : s.phase === 'raising' && s.mode !== 'no-request' && s.from < s.goal));
}

function matching(s, state, now) {
    return s.at >= now - MAX_AGE && s.phase === state.phase && s.mode === state.mode
        && Math.abs(s.goal - state.goal) <= 1 && Math.abs(s.temp - state.temp) <= 1.5
        && Math.abs(s.outside - state.outside) <= 2.5 && demandClose(s.demand, state.demand)
        && (s.phase === 'steady' || Math.abs((s.goal - s.from) - (state.goal - state.from)) <= 2
            && Math.abs(s.transitionAge - state.transitionAge) <= 120);
}
function sameRegime(a, b) {
    return b && !b.reason && a.goal === b.goal && a.mode === b.mode && a.phase === b.phase
        && a.transitionAt === b.transitionAt && Math.abs(a.outside - b.outside) <= 2 && demandClose(a.demand, b.demand);
}
const blank = () => ({issued: 0, count: 0, discarded: 0, maeK: 0, biasK: 0, persistenceMaeK: 0});
function validMetric(m) {
    return m && ['issued', 'count', 'discarded'].every(k => Number.isSafeInteger(m[k]) && range(m[k], 0, 1000000000))
        && m.count + m.discarded <= m.issued && range(m.maeK, 0, 35) && range(m.biasK, -35, 35)
        && range(m.persistenceMaeK, 0, 35);
}

// A conditional, passive rate projection. No heat output, valve command, curve
// or setpoint is written. Only forecasts issued before the measured outcome
// are scored, and only while their declared assumptions were observed to hold.
class RoomTemperatureForecast {
    constructor(settings) {
        this.settings = settings;
        this.rooms = new Map(settings.rooms.map(r => [r.key, r]));
        this.signature = createHash('sha256').update(JSON.stringify({version: 1, base: settings.signature,
            advice: settings.advice?.signature, influences: settings.influences.rooms.map(r => [r.key, r.signature])})).digest('hex');
        this.samples = {};
        this.metrics = {};
        this.pending = new Map();
        this.lastIssue = new Map();
        this.lastObserve = null;
    }

    sample(key, sample, now) {
        const room = this.rooms.get(key);
        if (!room || !validSample(sample, room, now)) return;
        const previous = this.samples[key] || [];
        this.samples[key] = [...previous.filter(s => s.at >= now - MAX_AGE), sample].slice(-MAX_SAMPLES);
    }

    metric(key, source, horizon) {
        const room = this.metrics[key] || (this.metrics[key] = {});
        const group = room[source] || (room[source] = {});
        return group[horizon] || (group[horizon] = blank());
    }

    discard(key, rows) {
        for (const p of rows) this.metric(key, p.source, p.horizon).discarded++;
    }

    gap() {
        for (const [key, rows] of this.pending) this.discard(key, rows);
        this.pending.clear();
        this.lastIssue.clear();
        this.lastObserve = null;
    }

    observe(live, now) {
        if (this.lastObserve !== null && !range(now - this.lastObserve, 0, 2 * MINUTE)) this.gap();
        this.lastObserve = now;
        for (const room of live.rooms) {
            const state = regime(room, live.outsideC, live.context, this.settings);
            const rows = this.pending.get(room.key) || [];
            const latest = this.lastIssue.get(room.key);
            if (latest && !sameRegime(latest.state, state)) this.lastIssue.delete(room.key);
            const remaining = [];
            for (const p of rows) {
                if (!sameRegime(p.state, state) || now > p.due + 2 * MINUTE) {
                    this.discard(room.key, [p]);
                } else if (now >= p.due) {
                    const m = this.metric(room.key, p.source, p.horizon);
                    const error = p.prediction - state.temp;
                    const count = ++m.count;
                    m.maeK += (Math.abs(error) - m.maeK) / count;
                    m.biasK += (error - m.biasK) / count;
                    m.persistenceMaeK += (Math.abs(p.state.temp - state.temp) - m.persistenceMaeK) / count;
                } else remaining.push(p);
            }
            if (remaining.length) this.pending.set(room.key, remaining);
            else this.pending.delete(room.key);
        }
    }

    estimate(key, state, now, transitionStats, adviceStats) {
        const matched = (this.samples[key] || []).filter(s => matching(s, state, now));
        if (matched.length >= 3) {
            const slope = matched.reduce((sum, s) => sum + s.slope, 0) / matched.length;
            return {source: 'matched', count: matched.length, slope, maxHours: matched.length >= 6 ? 6 : 2};
        }
        // Beta 27 aggregates can supply a provisional projection without
        // mixing transition and steady-state records. Their feature coverage
        // is weaker than the new samples; only use them for 1–2 hours.
        const band = Math.floor(state.outside / 5) * 5;
        if (state.phase !== 'steady') {
            const cell = transitionStats?.[key]?.[state.phase + ':' + state.mode + ':' + band];
            if (cell && range(cell.count, 3, 120) && range(cell.value, -4, 4))
                return {source: 'transition-aggregate', count: cell.count, slope: cell.value, maxHours: 2};
        } else if (state.mode !== 'mixed') {
            const cell = adviceStats?.[key]?.[JSON.stringify([state.mode, band, state.goal])];
            if (cell && range(cell.count, 3, 120) && range(cell.last, now - MAX_AGE, now)
                && range(cell.slope, -4, 4) && range(cell.request, 0, 100) && range(cell.deviation, -25, 25)
                && Math.abs(cell.request - Math.max(...state.demand)) <= 15
                && Math.abs(cell.deviation - (state.temp - state.goal)) <= 1)
                return {source: 'settled-aggregate', count: cell.count, slope: cell.slope, maxHours: 2};
        }
        return null;
    }

    report(live, now, transitionStats, adviceStats) {
        const rooms = live.rooms.map(room => {
            const state = regime(room, live.outsideC, live.context, this.settings);
            const base = {key: room.key, name: room.name, temperatureC: room.temperatureC, targetC: room.targetC,
                mode: room.mode, phase: phaseOf(room)};
            if (state.reason) return {...base, status: state.reason, predictions: []};
            const model = this.estimate(room.key, state, now, transitionStats, adviceStats);
            if (!model) return {...base, status: 'Vergleichbare Lernfenster fehlen', predictions: []};
            const predictions = HORIZONS.map(hours => {
                const value = state.temp + model.slope * hours;
                return {hours, temperatureC: hours <= model.maxHours && range(value, 5, 40) ? round(value) : null};
            });
            // A 0.5 K reference margin is an explicit diagnostic assumption,
            // not a configured comfort floor or an instruction to switch off.
            const referenceC = state.goal - 0.5;
            const minutes = (to, slope) => {
                const t = (to - state.temp) / slope * 60;
                return range(t, 0, model.maxHours * 60) ? Math.ceil(t) : null;
            };
            const minutesToReference = state.mode === 'no-request'
                ? state.temp <= referenceC ? 0 : model.slope < -0.01 ? minutes(referenceC, model.slope) : null : null;
            const minutesToTarget = state.mode !== 'no-request' && state.temp < state.goal && model.slope > 0.01
                ? minutes(state.goal, model.slope) : null;
            // Publish rolling scenarios, but score at most one issue per hour
            // and regime. Changes immediately invalidate previous scenarios.
            const previous = this.lastIssue.get(room.key);
            if (!previous || now - previous.at >= HOUR || !sameRegime(previous.state, state)) {
                const rows = this.pending.get(room.key) || [];
                for (const p of predictions) if (p.temperatureC !== null) {
                    this.metric(room.key, model.source, p.hours).issued++;
                    rows.push({source: model.source, horizon: p.hours, due: now + p.hours * HOUR, prediction: p.temperatureC, state});
                }
                if (rows.length) this.pending.set(room.key, rows);
                this.lastIssue.set(room.key, {at: now, state});
            }
            return {...base, status: model.source === 'matched' ? 'Bedingte Prognose' : 'Vorläufige bedingte Prognose',
                source: model.source, windows: model.count, slopeKPerHour: round(model.slope), predictions,
                referenceC: round(referenceC), minutesToReference, minutesToTarget};
        });
        return {at: now, outsideC: live.outsideC, rooms, scope: 'Nur Diagnose · aktuelle Anforderung, Sollwert, Einflusslage und Außentemperatur unverändert angenommen. Keine Wärmezufuhr messbar; keine Stellbefehle.',
            validation: this.quality()};
    }

    quality() {
        return HORIZONS.map(hours => {
            const values = Object.values(this.metrics).flatMap(room => Object.values(room).map(group => group[hours]).filter(Boolean));
            const sum = name => values.reduce((n, m) => n + m[name], 0);
            const count = sum('count'), issued = sum('issued'), discarded = sum('discarded');
            const mean = name => count ? round(values.reduce((n, m) => n + m[name] * m.count, 0) / count) : null;
            return {hours, issued, count, discarded, pending: Math.max(0, issued - count - discarded),
                maeK: mean('maeK'), biasK: mean('biasK'), persistenceMaeK: mean('persistenceMaeK')};
        });
    }

    save(now) {
        return {schema: 1, signature: this.signature, savedAt: now, samples: this.samples, metrics: this.metrics};
    }

    restore(data, now) {
        if (!data || data.schema !== 1 || data.signature !== this.signature || !range(data.savedAt, now - 30 * DAY, now + 1000)) return;
        for (const [key, room] of this.rooms) {
            const samples = data.samples?.[key];
            if (Array.isArray(samples) && samples.length <= MAX_SAMPLES)
                this.samples[key] = samples.filter(s => validSample(s, room, now)).map(s => ({
                    at: s.at, temp: s.temp, goal: s.goal, outside: s.outside, mode: s.mode, demand: s.demand,
                    phase: s.phase, from: s.from, transitionAge: s.transitionAge, slope: s.slope
                }));
            for (const source of SOURCES) for (const horizon of HORIZONS) {
                const m = data.metrics?.[key]?.[source]?.[horizon];
                if (!validMetric(m)) continue;
                // Continuity across restart cannot be proven. Mark the
                // previously issued but unscored predictions as discarded.
                const next = this.metric(key, source, horizon);
                Object.assign(next, {issued: m.issued, count: m.count, discarded: m.issued - m.count,
                    maeK: m.maeK, biasK: m.biasK, persistenceMaeK: m.persistenceMaeK});
            }
        }
    }
}

module.exports = {RoomTemperatureForecast};
