'use strict';

const {createHash} = require('node:crypto');
const {fresh} = require('./heatpump-setpoints');
const {validId} = require('./heatpump-room-entry');
const DAY = 86400000;
const range = (n, lo, hi) => Number.isFinite(n) && n >= lo && n <= hi;
const round = n => Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
const fields = ['pumpRequestId', 'pumpFeedbackId', 'flowId', 'returnId', 'boostId', 'slopeId', 'levelId'];
const minWindows = 6;
const maxCells = 48;
const transitionPolicy = 1;

// Context is optional and independent of the WPM and its write interlocks.
function adviceSettings(config, settings, forbiddenIds = []) {
    if (config.heatPumpLearningAdviceEnabled !== true) return null;
    const ids = new Set([...settings.ids, ...forbiddenIds]), sources = [];
    const source = id => {
        if (!id) return '';
        if (!validId(id) || ids.has(id)) throw new Error('Doppelte oder ungültige Diagnose-ID');
        ids.add(id); sources.push(id); return id;
    };
    try {
        const summerId = source(config.heatPumpLearningSummerId);
        const rows = config.heatPumpLearningCircuitSources ?? [];
        if (!Array.isArray(rows) || rows.length > 5) throw new Error('Maximal fünf Heizkreise');
        const circuits = {};
        for (const row of rows) {
            if (!row || !/^HK[1-5]$/.test(row.circuit) || circuits[row.circuit]) throw new Error('Heizkreis doppelt oder ungültig');
            circuits[row.circuit] = Object.fromEntries(fields.map(key => [key, source(row[key])]));
        }
        const excluded = settings.rooms.filter(room => config.heatPumpSimpleRooms.find(r => r.temperatureId === room.temperatureId)?.adviceExclude === true).map(r => r.key);
        const signature = createHash('sha256').update(JSON.stringify({base: settings.signature, summerId, circuits, excluded})).digest('hex');
        return {signature, sources, circuits, summerId, excluded,
            period: String(config.heatPumpLearningAdvicePeriod || 'Basis').trim().slice(0, 60) || 'Basis'};
    } catch (error) {return {error: error.message, sources: []};}
}

// KNX and script command states may be event-driven: the last observed command
// is not proof of actual actuation, freshness or source availability.
function command(read, id, now, acknowledged = false) {
    if (!id) return null;
    const s = read(id);
    if (!s || (acknowledged && s.ack !== true) || (s.q !== undefined && s.q !== 0)
        || !range(s.ts, 0, now + 1000)) return null;
    const value = typeof s.val === 'boolean' ? s.val : s.val === 0 ? false : s.val === 1 ? true : null;
    return value === null ? null : {value, acknowledged: s.ack === true, ageMinutes: Math.round((now - s.ts) / 60000)};
}
function context(settings, read, now) {
    const summer = command(read, settings.summerId, now);
    const circuits = {};
    for (const [hk, row] of Object.entries(settings.circuits)) {
        const actual = command(read, row.pumpFeedbackId, now, true);
        const numeric = (id, age, lo, hi) => {
            const value = id ? fresh(read(id), now, age) : null;
            return range(value, lo, hi) ? value : null;
        };
        circuits[hk] = {pumpRequest: command(read, row.pumpRequestId, now),
            pumpFeedback: actual && actual.ageMinutes <= 10 ? actual : null,
            boost: command(read, row.boostId, now),
            flowC: numeric(row.flowId, 600, 5, 85), returnC: numeric(row.returnId, 600, 5, 85),
            slope: numeric(row.slopeId, 86400, 0, 5), level: numeric(row.levelId, 86400, -40, 50)};
    }
    return {summer, circuits};
}
function classify(ctx, links, settings) {
    // All linked circuits matter: mixed heating, summer and boost can never
    // be silently attributed to one heat emitter.
    const relevant = links.map(link => ctx.circuits[link.circuit]);
    const special = ctx.summer?.value === true || relevant.some(c => c?.boost?.value === true);
    const unknown = !!(settings.summerId && !ctx.summer) || links.some(l => settings.circuits[l.circuit]?.boostId && !ctx.circuits[l.circuit]?.boost);
    return {special, unknown};
}
function evidenceKey(mode, band, target) {return JSON.stringify([mode, band, target]);}
function addCell(cells, key, sample, now, curveKey) {
    if (!cells[key] && Object.keys(cells).length >= maxCells) {
        const oldest = Object.keys(cells).sort((a, b) => cells[a].last - cells[b].last)[0];
        delete cells[oldest];
    }
    const old = cells[key];
    const prev = old && old.first >= now - 14 * DAY && (!curveKey || !old.curveKey || old.curveKey === curveKey) ? old : null;
    const count = Math.min(120, (prev?.count || 0) + 1);
    const next = {count, last: now, first: prev?.first || now, curveKey: curveKey || prev?.curveKey || ''};
    for (const [k, v] of Object.entries(sample)) next[k] = (prev?.[k] || 0) + (v - (prev?.[k] || 0)) / count;
    cells[key] = next;
}
const sampleFields = ['deviation', 'absoluteError', 'slope', 'request', 'coldHigh', 'warmHigh', 'warmLow', 'curveCold', 'curveWarm', 'physical', 'pumpRequested'];
function checkedStats(value, keys, now) {
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length > keys.size) return {};
    const result = {};
    for (const [room, cells] of Object.entries(value)) {
        if (!keys.has(room) || !cells || typeof cells !== 'object' || Array.isArray(cells) || Object.keys(cells).length > maxCells) return {};
        result[room] = {};
        for (const [key, cell] of Object.entries(cells)) {
            let parts;
            try {parts = JSON.parse(key);} catch {return {};}
            if (!Array.isArray(parts) || parts.length !== 3 || !['no-request', 'mixed', ...keys.get(room)].includes(parts[0])
                || !range(parts[1], -35, 40) || parts[1] % 5 || !range(parts[2], 16, 26)
                || !cell || !Number.isInteger(cell.count) || !range(cell.count, 1, 120) || !range(cell.last, 0, now + 1000) || !range(cell.first, 0, cell.last) || typeof cell.curveKey !== 'string' || cell.curveKey.length > 50
                || !sampleFields.every(k => range(cell[k], k === 'deviation' ? -25 : k === 'slope' ? -4 : 0,
                    k === 'request' ? 100 : k === 'absoluteError' || k === 'deviation' ? 25 : k === 'slope' ? 4 : 1))) return {};
            if (cell.first >= now - 14 * DAY) result[room][key] = Object.fromEntries(['count', 'last', 'first', 'curveKey', ...sampleFields].map(k => [k, cell[k]]));
        }
    }
    return result;
}
class LearningAdvice {
    constructor(settings, rooms) {
        this.settings = settings;
        this.rooms = rooms;
        this.keys = new Map(rooms.map(r => [r.key, r.links.map(l => l.circuit)]));
        this.stats = {};
        this.baseline = null;
        this.legacy = null;
    }
    restore(saved, now) {
        if (!saved || saved.signature !== this.settings.signature || !range(saved.savedAt, now - 14 * DAY, now + 1000)) return;
        // Preserve the original aggregate and unaffected room advice. History
        // for a changed influence configuration cannot serve as clean advice.
        const compatible = value => {
            const stats = checkedStats(value, this.keys, now);
            for (const key of Object.keys(stats)) if ((saved.influenceKeys?.[key] || '') !== (this.settings.influenceKeys?.[key] || ''))
                delete stats[key];
            return stats;
        };
        const stats = compatible(saved.stats);
        // Pre-Beta-27 cells cannot distinguish settling from steady operation.
        // Keep the validated historical aggregates, but do not use them as
        // evidence for a new recommendation or a before/after comparison.
        const archive = saved.transitionPolicy !== transitionPolicy ? saved : saved.legacy;
        if (archive) this.legacy = {period: String(archive.period || 'Basis').slice(0, 60),
            stats: compatible(archive.stats), ...(archive.baseline ? {baseline: {
                period: String(archive.baseline.period || '').slice(0, 60),
                stats: compatible(archive.baseline.stats)}} : {})};
        if (saved.transitionPolicy !== transitionPolicy) return;
        if (saved.period !== this.settings.period) {
            this.baseline = {period: String(saved.period || 'Basis').slice(0, 60), stats};
        } else {
            this.stats = stats;
            if (saved.baseline) this.baseline = {period: String(saved.baseline.period || '').slice(0, 60),
                stats: compatible(saved.baseline.stats)};
        }
    }
    sample(room, window, ctx, now) {
        const {key, mode, band, goal, deviation, slope, request, clean, physical} = window;
        const flags = classify(ctx, room.links, this.settings);
        if (this.settings.excluded.includes(key) || window.transition || !clean || mode === 'unknown' || !range(goal, 16, 26)
            || flags.special || flags.unknown || !range(deviation, -25, 25)) return;
        const cells = this.stats[key] || (this.stats[key] = {});
        const high = request >= 75, low = request <= 15;
        addCell(cells, evidenceKey(mode, band, goal), {deviation, absoluteError: Math.abs(deviation), slope, request,
            coldHigh: Number(deviation <= -0.5 && high), warmHigh: Number(deviation >= 0.5 && request >= 25),
            warmLow: Number(deviation >= 0.5 && low), curveCold: Number(physical && deviation <= -0.5 && high),
            curveWarm: Number(physical && deviation >= 0.5 && low), physical: Number(physical), pumpRequested: Number(window.pumpRequested)}, now, window.curveKey);
    }
    report(live, ctx, now) {
        this.stats = checkedStats(this.stats, this.keys, now);
        const rooms = live.rooms.map(room => {
            const current = {temperatureC: room.temperatureC, targetC: room.targetC, requests: room.links.map(l => ({circuit: l.circuit, pct: round(l.demandPct)}))};
            if (this.settings.excluded.includes(room.key)) return {name: room.name, current, action: 'Nur beobachten', confidence: 'keine', windows: 0};
            const entries = Object.entries(this.stats[room.key] || {}).filter(([key, cell]) => JSON.parse(key)[2] === room.targetC
                && (!room.setpointSettledAt || cell.last > room.setpointSettledAt));
            const windows = entries.reduce((sum, [, c]) => sum + c.count, 0);
            const avg = field => windows ? entries.reduce((sum, [, c]) => sum + c[field] * c.count, 0) / windows : 0;
            const comparable = entries.filter(([, c]) => c.count >= 2).length;
            const flags = classify(ctx, room.links, this.settings);
            const clear = !room.influence || room.influence.category === 'clear';
            const transition = room.setpointTransition;
            const ready = !transition && clear && room.valid && room.mode !== 'unknown' && range(room.targetC, 16, 26) && !flags.special && !flags.unknown
                && windows >= minWindows && comparable > 0;
            let action = 'Weitere vergleichbare Lernfenster abwarten';
            if (!range(room.targetC, 16, 26)) action = 'Kein üblicher Komfort-Sollwert: keine Optimierung';
            else if (!room.valid || room.mode === 'unknown') action = 'Raumwerte oder Heizanforderung fehlen';
            else if (transition) action = (transition.direction === 'lowering' ? 'Sollwertabsenkung: Abkühlung beobachten'
                : transition.direction === 'raising' ? 'Sollwertanhebung: Aufwärmung beobachten' : 'Sollwertübergang: Einschwingen beobachten')
                + ' · keine aktuelle Empfehlung';
            else if (!clear) action = room.influence.label + ': keine aktuelle Empfehlung';
            else if (flags.special) action = 'Sonderbetrieb: keine Empfehlung';
            else if (flags.unknown) action = 'Sonderbetriebszustand fehlt: keine aktuelle Empfehlung';
            else if (ready) {
                if (avg('warmHigh') >= 0.65) action = 'Regler prüfen: trotz Übertemperatur Heizanforderung aktiv. PI, Zusatzstufe und Sensorabgleich in ETS prüfen; keine feste Parameteränderung ableitbar.';
                else if (avg('coldHigh') >= 0.65) action = 'Wärmeversorgung prüfen: wiederholt zu kalt bei hoher Anforderung. Ventil, Durchfluss und Vorlauf prüfen; PI nicht blind erhöhen.';
                else if (avg('warmLow') >= 0.65 && room.temperatureC - room.targetC >= 0.5) action = 'Fremdwärme oder Nachheizen prüfen: warm trotz geringer Anforderung.';
                else action = 'Keine eindeutige Änderung empfohlen';
            }
            const before = this.baseline?.stats[room.key] || {};
            const pairs = (!transition && clear && room.valid && room.mode !== 'unknown' && !flags.special && !flags.unknown ? entries : []).filter(([key, c]) => c.count >= 3 && before[key]?.count >= 3 && before[key].last >= now - 14 * DAY);
            const comparison = pairs.length ? {before: this.baseline.period, after: this.settings.period, matchedGroups: pairs.length,
                beforeAbsoluteErrorK: round(pairs.reduce((s, [k]) => s + before[k].absoluteError, 0) / pairs.length),
                afterAbsoluteErrorK: round(pairs.reduce((s, [, c]) => s + c.absoluteError, 0) / pairs.length)} : null;
            return {name: room.name, current, windows, groups: comparable,
                ...(transition ? {setpointTransition: transition} : {}),
                legacyWindows: Object.values(this.legacy?.stats[room.key] || {}).reduce((sum, cell) => sum + cell.count, 0), meanDeviationK: windows ? round(avg('deviation')) : null,
                meanRequestPct: windows ? round(avg('request')) : null, confidence: ready ? 'Hinweis (beobachtet, nicht kausal)' : 'keine',
                action, comparison, followUp: 'Nur eine Einstellung ändern; Vergleichskennung wechseln und vergleichbare Sollwerte, Außentemperaturbereiche und Anforderungsmodi abwarten.'};
        });
        const circuits = [...new Set(this.rooms.flatMap(r => r.links.map(l => l.circuit)))].map(circuit => {
            const measured = ctx.circuits[circuit] || {};
            const joined = this.rooms.filter(r => !this.settings.excluded.includes(r.key) && r.links.some(l => l.circuit === circuit));
            // Only isolated single-circuit windows with fresh measured flow and
            // confirmed running pump throughout can support a curve hypothesis.
            const transitioning = new Set(live.rooms.filter(r => r.setpointTransition).map(r => r.key));
            const eligible = new Map(live.rooms.filter(r => r.valid && range(r.targetC, 16, 26) && !r.setpointTransition).map(r => [r.key, r]));
            const observed = joined.filter(r => eligible.has(r.key)).flatMap(r => Object.entries(this.stats[r.key] || {}).map(([k, c]) => ({room: r.key, parts: JSON.parse(k), c})))
                .filter(e => e.parts[0] === circuit && e.c.count >= 3
                    && (!eligible.get(e.room).setpointSettledAt || e.c.last > eligible.get(e.room).setpointSettledAt)
                    && e.parts[2] === eligible.get(e.room).targetC);
            const evidence = observed.filter(e => e.c.physical >= 0.99 && e.c.curveKey === JSON.stringify([measured.slope, measured.level]));
            const cold = evidence.filter(e => e.c.curveCold >= 0.75);
            // Warm-low cases usually have no active request. No attribution
            // to a circuit from no-request or mixed observations.
            const warm = evidence.filter(e => e.c.curveWarm >= 0.75);
            const qualifies = list => new Set(list.map(e => e.room)).size >= 2 && new Set(list.map(e => e.parts[1])).size >= 2;
            const requested = observed.filter(e => e.c.pumpRequested >= 0.99);
            const hintCold = qualifies(requested.filter(e => e.c.coldHigh >= 0.75));
            const hintWarm = qualifies(requested.filter(e => e.c.warmLow >= 0.75));
            let indirect = 'Noch kein eindeutiges Indiz aus Raumwerten und Pumpenanforderungen';
            if (hintCold && !hintWarm) indirect = 'Indiz: mehrere Räume zu kalt trotz hoher Heiz- und Pumpenanforderung. Heizkurve, Hydraulik und Pumpenfunktion prüfen (kein Nachweis tatsächlichen Durchflusses).';
            else if (hintWarm && !hintCold) indirect = 'Indiz: mehrere Räume zu warm trotz geringer Heizanforderung. Heizkurve, Fremdwärme und Nachlauf prüfen (kein Nachweis tatsächlichen Durchflusses).';
            let action = 'Weitere isolierte Messfenster aus mehreren Räumen und Außenbereichen nötig';
            const special = ctx.summer?.value === true || measured.boost?.value === true;
            const unknown = !!(this.settings.summerId && !ctx.summer) || !!(this.settings.circuits[circuit]?.boostId && !measured.boost);
            if (special || unknown) indirect = 'Sonderbetrieb oder unbekannter Sonderbetriebszustand: keine aktuelle Empfehlung';
            const missing = [];
            if (measured.flowC == null) missing.push('Ist-Vorlauf');
            if (measured.pumpFeedback?.value !== true) missing.push('frische Pumpenrückmeldung (Ein)');
            if (measured.slope == null || measured.level == null) missing.push('aktuelle aktive Heizkurvenparameter');
            if (special) action = 'Sonderbetrieb: keine Kurvenempfehlung';
            else if (unknown) action = 'Sonderbetriebszustand fehlt: keine Kurvenempfehlung';
            else if (missing.length) action = 'Keine Kurvenänderung ableitbar; ergänzen/prüfen: ' + missing.join(', ');
            else if (qualifies(cold) && !qualifies(warm)) action = 'Versorgung/Niveau prüfen: in mehreren Außenbereichen zu kalt. Erst Hydraulik prüfen, dann ggf. kleine Niveauanhebung manuell testen.';
            else if (qualifies(warm) && !qualifies(cold)) action = 'Niveau prüfen: wiederholt zu warm bei niedriger Anforderung. Ggf. kleine Niveauabsenkung manuell testen.';
            return {circuit, name: joined[0]?.links.find(l => l.circuit === circuit)?.name || circuit,
                ...measured, transitioningRooms: joined.filter(r => transitioning.has(r.key)).length, windows: evidence.reduce((s, e) => s + e.c.count, 0), indirectWindows: requested.reduce((s, e) => s + e.c.count, 0), indirect, missing, action,
                confidence: !missing.length && (qualifies(cold) !== qualifies(warm)) && !special && !unknown ? 'Hinweis (nicht kausal)' : 'keine'};
        });
        return {period: this.settings.period, baseline: this.baseline?.period || null, context: ctx, rooms, circuits};
    }
    save(now) {
        if (this.legacy) {
            this.legacy.stats = checkedStats(this.legacy.stats, this.keys, now);
            if (this.legacy.baseline) this.legacy.baseline.stats = checkedStats(this.legacy.baseline.stats, this.keys, now);
            if (!Object.keys(this.legacy.stats).length && !Object.keys(this.legacy.baseline?.stats || {}).length) this.legacy = null;
        }
        return {signature: this.settings.signature, savedAt: now, period: this.settings.period, transitionPolicy,
            influenceKeys: this.settings.influenceKeys || {}, stats: this.stats, baseline: this.baseline, legacy: this.legacy};
    }
}
module.exports = {adviceSettings, context, classify, LearningAdvice};
