'use strict';

// Presentation only: no SQL, source subscriptions, configuration or actuator writes.
const {validPeriod} = require('./daily-summary');
const {strategy: batteryStrategy} = require('./battery-strategy');
const {ForecastLearning, LoadAdjustment} = require('./forecast-learning');
const {RegulationQuality} = require('./regulation-quality');
const {TransitionAssessment} = require('./transition-assessment');
const {finishedPause} = require('./wallbox-no-draw');
const {feasibility, configuration} = require('./planning-explanation');
const {LatestStateWriter} = require('./latest-state-writer');
const {classifyConnectionError} = require('./sql-diagnostic-backoff');
const {jointPlanPreview} = require('./optimization-preview');
const {BatteryLearning} = require('./battery-learning');
const {DecisionHistory} = require('./decision-history');
const MAX_BYTES = 48000;
const dateTimeFormat = new Intl.DateTimeFormat('de-DE', {timeZone: 'Europe/Berlin',
    year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric'});
const dayFormat = new Intl.DateTimeFormat('sv-SE', {timeZone: 'Europe/Berlin'});
const finite = n => typeof n === 'number' && Number.isFinite(n);
const num = n => finite(n) ? n : null;
const text = value => typeof value === 'string' ? value.slice(0, 350) : '';
const show = (n, unit = '') => finite(n) ? `${Math.round(n * 100) / 100}${unit}` : 'unbekannt';
const socLabel = w => `${show(w.soc, ' %')}${w.socWarning === true ? ' (unsicher)' : ''}`;
const date = n => finite(n) && n > 0 && Number.isFinite(new Date(n).getTime())
    ? dateTimeFormat.format(n) : 'unbekannt';
const names = ['Mii', 'EQV', 'EQE'];
function configuredPercent(state, now) {
    return state && typeof state.ack === 'boolean' && !state.q && finite(state.ts) && state.ts > 0 && state.ts <= now
        && finite(state.val) && state.val >= 0 && state.val <= 100 ? state.val : null;
}
function cachedJSON(state, now, maximum = 120000, bytes = 262144) {
    if (!state || state.ack !== true || state.q || !finite(state.ts) || state.ts > now || now - state.ts > maximum
        || typeof state.val !== 'string' || Buffer.byteLength(state.val) > bytes) return null;
    try { const v = JSON.parse(state.val); return v && typeof v === 'object' && !Array.isArray(v) ? v : null; }
    catch { return null; }
}
function source(m) {
    return {valid: typeof m?.valid === 'boolean' ? m.valid : null, ts: num(m?.ts),
        ageMs: num(m?.ageMs), reason: text(m?.reason)};
}
function liveExplanation(s = {}) {
    const c = s.control || {}, system = s.system || {};
    const age = s.freshness?.control?.ageMs;
    const current = finite(age) && age >= 0 && age <= 30000;
    const released = system.RealOutputsEnabled === true && c.Enabled === true;
    const usable = current && c.Valid === true;
    const status = !current ? 'Regelzustand nicht frisch belegt' : !released ? 'Produktive Freigabe AUS'
        : c.Valid !== true ? 'Regelung aktuell nicht gültig' : text(c.Status) || 'Regelung gültig; Einzelgründe siehe Fahrzeuge';
    const vehicles = (s.wallboxes || []).filter(w => [0, 1, 2].includes(w.wb)).slice(0, 3).map(w => {
        let reason;
        if (!usable) reason = 'Aktuelle Entscheidung nicht bewertbar';
        else if (!released) reason = 'Produktive Freigabe AUS';
        else if (w.Present !== true || w.ControlEnabled !== true) reason = 'Nicht vorhanden oder Regelung deaktiviert';
        else if (w.OutputFault) reason = `Aktuelle Ausgangsstörung: ${text(w.OutputFault)}`;
        else if (w.StopPowerPending === true) reason = 'AUS wird abgeschlossen; elektrische Ruhe noch nicht bestätigt';
        else if (w.PhaseTransitionActive === true) reason = 'Phasenwechsel läuft; Bestätigung und elektrische Antwort abwarten';
        else if (w.ResponsePending === true || w.pending) reason = 'Befehl unterwegs; unabhängige Bestätigung oder elektrische Antwort abwarten';
        else if (w.StartDelayActive === true) reason = `Startqualifikation läuft: ${show(w.StartDelayRemaining_s, ' s')}`;
        else reason = text(w.OutputStatus) || text(w.Status) || 'Kein eindeutiger aktueller Grund vorhanden';
        return {wb: w.wb, name: names[w.wb], reason, release: w.Release ?? null, userRelease: w.UserRelease ?? null,
            connected: w.Connected ?? null, targetA: num(w.target_A), commandA: num(w.OutputCommand_A),
            actualW: num(w.actual_W), phases: num(w.ConfirmedPhases), response: text(w.ResponseState),
            soc: w.SoCValid === true ? num(w.SoC_pct) : null, targetSoc: num(w.TargetSoC_pct),
            chargeFinished: w.ChargeFinished === true,
            socWarning: typeof w.SoCWarning === 'boolean' ? w.SoCWarning : null,
            socWarningText: w.SoCWarning === true ? text(w.SoCWarningText)
                || 'Fahrzeug-SoC anhand der Anzeige im Fahrzeug oder in der App prüfen.' : '',
            timers: {startS: num(w.StartDelayRemaining_s), minimumRunS: num(w.MinimumRunTimeRemaining_s),
                stopS: num(w.StopDelayRemaining_s), responseS: num(w.ResponseRemaining_s)},
            budget: {availableW: num(w.allocation?.safetyBudgetW), pvW: num(w.allocation?.pvBudgetW),
                reason: text(w.allocation?.reason)},
            powerSource: source(w.measurements?.power),
            historicalStop: {at: num(w.LastStopAt), reason: text(w.LastStopReason)}};
    });
    const ehz = {actualW: num(s.ehz?.actual_W), commandW: num(s.ehz?.OutputCommand_W),
        release: s.ehz?.Release ?? null, reason: !released ? 'Produktive Freigabe AUS' : usable ? text(s.ehz?.OutputStatus) || text(s.ehz?.ControlReason)
            || 'Kein eindeutiger aktueller Grund vorhanden' : 'Aktuelle Entscheidung nicht bewertbar'};
    return {at: num(s.ts), current, released, valid: usable, reason: status, vehicles, ehz,
        gridW: num(s.power?.grid_W), targetGridW: num(c.TargetGridPower_W),
        gridSources: {import: source(s.measurements?.gridImport), export: source(s.measurements?.gridExport)},
        note: 'Cache-Beobachtung; Soll, Geräte-ACK und elektrische Wirkung sind unterschiedliche Nachweise.'};
}
function quality({journal: j, delivery: d, dropped, writeErrors, queue, backpressure, session, previous, now, oldestUnconfirmedAt}) {
    const same = previous?.session === session;
    const increased = (key, value) => same && finite(value) && finite(previous?.[key]) && value > previous[key];
    const newLoss = increased('dropped', dropped), newWriteError = increased('writeErrors', writeErrors);
    const fill = j && finite(j.bytes) && finite(j.maxBytes) && j.maxBytes > 0 ? j.bytes / j.maxBytes : null;
    const recording = !j || j.initialized !== true || j.closed === true || !finite(dropped) || !finite(writeErrors) ? 'ungeprüft'
        : j.integrityValid !== true || j.capacityVerified !== true ? 'gestört'
            : newLoss || newWriteError ? 'neuer Verlust/Schreibfehler'
                : backpressure === true || fill >= 0.8 ? 'Rückstau' : 'arbeitsfähig';
    const proofAt = num(d?.lastFreshSQLProof?.observedAt);
    const proofAgeMs = proofAt !== null && proofAt <= now && proofAt > 0 ? now - proofAt : null;
    const freshProof = proofAgeMs !== null && proofAgeMs <= (d?.limits?.freshProofMaxAgeMs || 60000);
    const sql = !d || d.stopped === true ? 'ungeprüft'
        : d.backendBlocked === true || d.persistentVerificationFence === true && d.activeSqlRequests === 0 || d.sqlBackoff?.paused === true
            ? 'blockiert' : d.sqlBackoff?.degraded === true || !freshProof ? 'verzögert / Nachweis fehlt'
                : 'frisch bestätigt';
    const connection = d?.sqlBackoff?.degraded === true
        ? classifyConnectionError({code: d.sqlBackoff.errorCode, syscall: 'connect'}) : null;
    return {recorder: {status: recording, droppedSinceStart: num(dropped), writeErrorsSinceStart: num(writeErrors),
        newLoss, newWriteError, queue: num(queue), journalBytes: num(j?.bytes), journalMaxBytes: num(j?.maxBytes),
        fillPercent: fill === null ? null : Math.round(fill * 1000) / 10,
        unconfirmed: num(j?.unconfirmedRecords), oldestUnconfirmedAt: num(oldestUnconfirmedAt),
        historicalExpiredUnconfirmed: num(j?.expiredUnconfirmedRecords)},
    sql: {status: sql, proofAt, proofAgeMs, confirmed: num(d?.sqlConfirmed), checks: num(d?.queryCount),
        ...(connection ? {errorCode: connection.code, reason: connection.message,
            retryAt: num(d.sqlBackoff.retryAt)} : {}),
        historicalErrorsSinceStart: num(d?.queryErrors), pending: num(d?.pendingEntries),
        activeRequests: num(d?.activeSqlRequests), transportMs: num(d?.lastQuery?.transportWaitMs),
        lastOutcome: text(d?.lastQuery?.outcome)},
    externalHistory: {status: 'nicht geprüft', lastSuccessfulReadAt: null, coveredMs: null,
        decoderGaps: null, sequenceGaps: null,
        reason: 'Kein angebundener externer Abrufprüfstand. Frische SQL-Bestätigung beweist keine vollständige externe Historienauswertung.'}};
}
function dailyPeriod(p, now, ongoing) {
    if (!validPeriod(p) || p.observedUntil > now) return null;
    const observedMs = p.observedUntil - p.from;
    if (Object.values(p.sources).some(x => x.coveredMs > observedMs || x.importWh < 0 || x.exportWh < 0)) return null;
    const sources = Object.fromEntries(['grid', 'pv', 'bhkw', 'wallbox0', 'wallbox1', 'wallbox2', 'ehz'].map(k => {
        const x = p.sources[k], coveredMs = x.coveredMs;
        return [k, {importKWh: coveredMs > 0 ? x.importWh / 1000 : null,
            exportKWh: coveredMs > 0 ? x.exportWh / 1000 : null, coveredMs,
            pastUnknownMs: Math.max(0, observedMs - coveredMs), futureMs: Math.max(0, p.to - p.observedUntil),
            coveragePercent: observedMs > 0 ? 100 * coveredMs / observedMs : null}];
    }));
    const events = p.events.filter(e => finite(e?.at) && e.at >= p.from && e.at <= p.observedUntil).slice(-6)
        .map(e => ({at: e.at, type: text(e.type), reason: text(e.detail?.reason)}));
    return {from: p.from, to: p.to, observedUntil: p.observedUntil, ongoing, sources,
        lossesObserved: p.recorder.droppedObserved, eventOverflow: p.eventOverflow, events,
        goals: 'Zielerreichung nicht durch vollständige historische SoC-/Freigabeketten bewertet.',
        costs: null, savings: null, costReason: 'Keine passende belegte Preis-/Vergleichsbasis in den Tagesaggregaten.',
        protection: 'Nicht abgenommen', energyMethod: 'Begrenzte Leistungsintegrale, keine Zählerdifferenzen; EHZ elektrisch, nicht thermisch.'};
}
function dailyText(p) {
    if (!p) return 'Keine gültige Tagesbilanz vorhanden; unbekannt, nicht null.';
    const labels = {grid: 'Netzbezug / Einspeisung', pv: 'PV', bhkw: 'BHKW', wallbox0: 'Mii', wallbox1: 'EQV', wallbox2: 'EQE', ehz: 'EHZ elektrisch'};
    const lines = [`${p.ongoing ? 'Laufende' : 'Vorherige'} Bilanz: ${date(p.from)} bis ${date(p.to)}. Beobachtet bis ${date(p.observedUntil)}.`,
        p.energyMethod];
    for (const [key, x] of Object.entries(p.sources)) lines.push(`${labels[key]}: ${show(x.importKWh, ' kWh')}${key === 'grid' ? ` / ${show(x.exportKWh, ' kWh')}` : ''}; Abdeckung ${show(x.coveragePercent, ' %')}, vergangen unbekannt ${show(x.pastUnknownMs / 1000, ' s')}, noch nicht beobachtet ${show(x.futureMs / 1000, ' s')}.`);
    lines.push(`Beobachtete Recorderverluste: ${p.lossesObserved}. Verdrängte Ereignisdetails: ${p.eventOverflow}.`, p.goals,
        `Kosten/Ersparnis: unbekannt. ${p.costReason}`, 'Schutzabnahme: nicht bewertet.');
    for (const e of p.events) lines.push(`Beobachtung ${date(e.at)}: ${e.type}${e.reason ? ` – ${e.reason}` : ''}`);
    return lines.join('\n');
}
function measuredPower(sample) {
    if (sample?.valid !== true) return 'unbekannt';
    const watts = typeof sample.val === 'string' && sample.val.trim() ? Number(sample.val) : sample.val;
    return show(watts, ' W');
}
function overviewDisplay(live, q, conflicts, config, now, measurements = {}) {
    const notices = [];
    if (!live.current || !live.valid || !live.released) notices.push(live.reason);
    for (const f of conflicts.findings) notices.push(`${f.reason}. ${f.action}.`);
    const socWarnings = live.vehicles.filter(w => w.socWarning === true);
    for (const w of socWarnings) notices.push(`${w.name}: SoC unsicher – ${w.socWarningText}`);
    const finished = live.vehicles.filter(w => w.chargeFinished);
    for (const w of finished) notices.push(`${w.name}: Ladeende gemeldet – möglicherweise voll geladen. Bitte SoC und Fahrzeug-Ladelimit prüfen; EMS-SoC ${show(w.soc, ' %')}.`);
    if (q.recorder.status !== 'arbeitsfähig') notices.push(`Aufzeichnung: ${q.recorder.status}; technische Diagnose öffnen.`);
    if (q.recorder.droppedSinceStart > 0 || q.recorder.writeErrorsSinceStart > 0)
        notices.push(`Seit Start: ${show(q.recorder.droppedSinceStart)} Recorderverluste, ${show(q.recorder.writeErrorsSinceStart)} Schreibfehler; technische Diagnose prüfen.`);
    if (q.sql.status !== 'frisch bestätigt') notices.push(`SQL: ${q.sql.status}${q.sql.reason ? `; ${q.sql.reason}` : ''}; technische Diagnose öffnen.`);
    const watts = live.current ? live.gridW : null;
    const grid = watts === null ? 'Netzleistung unbekannt' : watts >= 0
        ? `Netzbezug ${show(watts, ' W')}` : `Einspeisung ${show(-watts, ' W')}`;
    return {
        Overview: `Stand ${date(now)}\nBezug ${measuredPower(measurements.gridImport)} · Einspeisung ${measuredPower(measurements.gridExport)} · PV-Erzeugung ${measuredPower(measurements.pv)}\n`
            + `${live.reason}\n${grid}; Ziel ${show(live.targetGridW, ' W')}.\nAufzeichnung: ${q.recorder.status}; SQL: ${q.sql.status}.`
            + (socWarnings.length ? `\nSoC unsicher: ${socWarnings.map(w => w.name).join(', ')}.` : '')
            + (finished.length ? `\nLadeende bitte prüfen: ${finished.map(w => w.name).join(', ')}.` : ''),
        Attention: [...new Set(notices)].join('\n') || 'Keine aktuellen Hinweise aus diesen Prüfungen. Keine vollständige Anlagen- oder Schutzabnahme.',
        Devices: [...live.vehicles.map(w => `${w.name}: ${show(live.current ? w.actualW : null, ' W')} · SoC ${socLabel(w)} / Ziel ${show(w.targetSoc, ' %')} · Soll ${show(live.current ? w.commandA : null, ' A')}\n${w.reason}`),
            `Heizstab: ${show(live.current ? live.ehz.actualW : null, ' W')} · Soll ${show(live.current ? live.ehz.commandW : null, ' W')}\n${live.ehz.reason}`,
            config.batteryPresent === true ? 'Batterie: eingerichtet; Strategie und Grenzen unter „Fahrplan und Batterie-Vorschau“.'
                : 'Batterie: nicht eingerichtet.'].join('\n\n')
    };
}
function buildReport(s, q, daily, now, planning = {}) {
    const live = liveExplanation(s);
    const goals = (s.wallboxes || []).map(w => feasibility(w, planning.vehicles?.[w.wb], now, live.current));
    const conflicts = configuration(planning.config || {}, s);
    const current = dailyPeriod(daily?.current, now, true), previous = dailyPeriod(daily?.previous, now, false);
    const liveText = [`Stand ${date(now)}: ${live.reason}. Netz ${show(live.gridW, ' W')}, Ziel ${show(live.targetGridW, ' W')}.`,
        ...live.vehicles.map(w => `${w.name}: ${w.reason}. Soll ${show(w.commandA, ' A')}, Ist ${show(w.actualW, ' W')}; Freigabe ${w.release === null ? 'unbekannt' : w.release ? 'EIN' : 'AUS'}; SoC ${socLabel(w)} / Ziel ${show(w.targetSoc, ' %')}; PV-Budget ${show(w.budget.pvW, ' W')}; Mindestlauf ${show(w.timers.minimumRunS, ' s')}, Stopp ${show(w.timers.stopS, ' s')}; Leistungsquelle ${w.powerSource.reason || 'unbekannt'}, Alter ${show(w.powerSource.ageMs === null ? null : w.powerSource.ageMs / 1000, ' s')}.`),
        `EHZ: ${live.ehz.reason}; Soll ${show(live.ehz.commandW, ' W')}, Ist ${show(live.ehz.actualW, ' W')}.`, live.note].join('\n');
    const planningText = goals.map(g => g.status === 'overdue'
        ? `${g.name}: ${g.reason}. Offener AC-Bedarf ${show(g.acRequiredKWh, ' kWh')}.`
        : `${g.name}: ${g.reason}. AC-Bedarf ${show(g.acRequiredKWh, ' kWh')}; bis Abfahrt eingeplant ${show(g.plannedAcKWh, ' kWh')}; ungedeckt ${show(g.missingPlannedAcKWh, ' kWh')}.`).join('\n');
    return {schema: 1, at: now, quality: q, live, planning: {goals, conflicts}, daily: {current, previous},
        display: {...overviewDisplay(live, q, conflicts, planning.config || {}, now, s.measurements), Live: liveText, Planning: planningText, Configuration: conflicts.findings.map(f => `${f.severity}: ${f.reason}. ${f.action}.`).join('\n') || conflicts.scope, Recorder: `${q.recorder.status}; Verluste seit Start ${show(q.recorder.droppedSinceStart)}, Schreibfehler seit Start ${show(q.recorder.writeErrorsSinceStart)}; Journal ${show(q.recorder.fillPercent, ' %')}, unbestätigt ${show(q.recorder.unconfirmed)}. Historisch unbestätigt abgelaufen ${show(q.recorder.historicalExpiredUnconfirmed)}. Ältestes unbestätigtes Original: ${date(q.recorder.oldestUnconfirmedAt)}.`,
            SQL: `${q.sql.status}${q.sql.reason ? `; ${q.sql.reason}; naechster Versuch fruehestens ${date(q.sql.retryAt)}` : ''}; letzter echter Nachweis ${date(q.sql.proofAt)}; Prüfungen ${show(q.sql.checks)}, Fehler seit Start ${show(q.sql.historicalErrorsSinceStart)}; wartend ${show(q.sql.pending)}, aktive Anfragen ${show(q.sql.activeRequests)}; letzte Transportzeit ${show(q.sql.transportMs, ' ms')}. Alte Fehler sind keine aktuelle Blockade.`,
            History: `${q.externalHistory.status}: ${q.externalHistory.reason}`, CurrentDay: dailyText(current), PreviousDay: dailyText(previous)}};
}
class OperatorDiagnostics {
    constructor(adapter) {
        this.adapter = adapter; this.stopped = false; this.ready = false; this.previous = null;
        this.transitions = new TransitionAssessment();
        this.forecastLearning = new ForecastLearning(); this.loadAdjustment = new LoadAdjustment(); this.regulation = new RegulationQuality();
        this.batteryLearning = new BatteryLearning(); this.decisionHistory = new DecisionHistory();
        this.jointPreview = null; this.jointAt = null; this.jointPlanAt = null; this.jointValid = null; this.extendedPublished = new Map();
        this.writer = new LatestStateWriter((id, state) => this.stopped ? undefined : adapter.setStateAsync(id, state));
    }
    async initialize() {
        for (const name of ['Overview', 'Attention', 'Devices', 'Live', 'Planning', 'Configuration', 'Transitions', 'ForecastInsights', 'RegulationQuality', 'BatteryStrategy', 'Recorder', 'SQL', 'History', 'CurrentDay', 'PreviousDay', 'Snapshot_JSON', 'Optimization', 'Optimization_JSON', 'BatteryLearning', 'BatteryLearning_JSON', 'DecisionHistory', 'DecisionHistory_JSON']) {
            if (this.stopped) return;
            await this.adapter.queueCompatState(`${this.adapter.namespace}.Diagnostics.${name}`, '',
                {type: 'string', role: name.endsWith('_JSON') ? 'json' : 'text', read: true, write: false, name: `EMS ${name}`});
        }
        this.ready = !this.stopped;
    }
    publish(snapshot, daily) {
        if (!this.ready || this.stopped) return;
        const now = snapshot.ts, state = key => this.adapter.getCachedState(`${this.adapter.namespace}.Debug.Shadow.${key}`);
        const journal = cachedJSON(state('RecordJournalStatus'), now), delivery = cachedJSON(state('RecordDeliveryStatus'), now);
        const diagnostic = {session: this.adapter.shadowController?.recordSession,
            dropped: this.adapter.shadowController?.recordDropped, writeErrors: this.adapter.shadowController?.recordWriteErrors,
            queue: state('RecordQueueDepth')?.val, backpressure: state('RecordBackpressure')?.val};
        const q = quality({...diagnostic, journal, delivery, previous: this.previous, now,
            oldestUnconfirmedAt: oldestUnconfirmed(this.adapter.decisionRecordJournal?.entries, journal?.unconfirmedRecords)});
        this.previous = diagnostic;
        const own = key => {
            const state = this.adapter.getCachedState(`${this.adapter.namespace}.${key}`);
            return state?.ack === true && !state.q && finite(state.ts) && state.ts > 0 && state.ts <= now ? state.val : null;
        };
        const planAt = own('Plan.LastUpdate');
        const planning = {config: this.adapter.config || {}, vehicles: [0, 1, 2].map(wb => {
            const departureAt = own(`Vehicles.Wallbox${wb}.DepartureTimestamp`);
            const departurePlan = finite(departureAt) && departureAt > 0 && departureAt <= now
                ? cachedJSON(this.adapter.getCachedState(`${this.adapter.namespace}.Vehicles.Wallbox${wb}.DeparturePlan_JSON`), now, Infinity, 16000)
                : null;
            return {departureAt, departurePlan,
                capacityKWh: own(`Vehicles.Wallbox${wb}.Capacity_kWh`),
                mobilityReservePct: configuredPercent(this.adapter.getCachedState(
                    `${this.adapter.namespace}.Vehicles.Wallbox${wb}.MobilityReserve_pct`), now),
                efficiencyPct: own('Config.VehicleChargingEfficiency_pct'),
                deadlineEnabled: this.adapter.config?.[`wb${wb}DeadlineEnabled`] === true,
                planValid: own('Plan.Valid') === true && finite(planAt) && planAt > 0 && now - planAt <= 1200000,
                series: (() => {try {const raw = own(`Plan.Wallbox${wb}_48h_JSON`);
                    return typeof raw === 'string' && raw.length <= 100000 ? JSON.parse(raw) : null;
                } catch {return null;}})()};
        })};
        const heaterId = String(this.adapter.config?.dhwSetpointId || '');
        const heaterAck = heaterId ? this.adapter.getCachedState(heaterId) : null;
        const transitions = this.transitions.observe({...snapshot, wallboxes: (snapshot.wallboxes || []).map(w => ({...w,
            ResponseCommand_A: own(`Devices.Wallbox${w.wb}.ResponseCommand_A`),
            ResponsePreviousCommand_A: own(`Devices.Wallbox${w.wb}.ResponsePreviousCommand_A`),
            OutputReservedPower_W: own(`Devices.Wallbox${w.wb}.OutputReservedPower_W`)}))}, {
            wallboxCommands: Object.fromEntries((this.adapter.wallboxOutput?.devices || []).map(d => [d.wb,
                this.adapter.shadowController?.productionCommands?.get(d.ids?.command)])),
            heaterCommand: this.adapter.shadowController?.productionCommands?.get(heaterId), heaterAck,
            heaterDriver: heaterId ? `system.adapter.${heaterId.split('.').slice(0, 2).join('.')}` : null,
            heaterReceipt: this.adapter.heaterWriteProof?.zeroStatus(heaterId, heaterAck),
            owner: `system.adapter.${this.adapter.namespace}`});
        // The production snapshot does not carry the retained SoC warning states.
        // Enrich only this display copy; never change control inputs or the alarm.
        const displaySnapshot = {...snapshot, wallboxes: (snapshot.wallboxes || []).map(w => ({...w,
            SoCWarning: own(`Vehicles.Wallbox${w.wb}.SoCWarning`),
            ChargeFinished: own(`Devices.Wallbox${w.wb}.NoDrawPaused`) === true
                && Boolean(finishedPause(own(`Devices.Wallbox${w.wb}.NoDrawPause_JSON`), now))
                && !(w.SoCValid === true && finite(w.SoC_pct) && finite(w.TargetSoC_pct) && w.SoC_pct >= w.TargetSoC_pct),
            SoCWarningText: own(`Vehicles.Wallbox${w.wb}.SoCWarningText`)}))};
        const report = buildReport(displaySnapshot, q, daily, now, planning);
        report.transitions = transitions;
        report.display.Transitions = [...transitions.events.slice(-6).map(e => `${date(e.at)} ${e.actor || ''} ${e.kind}: ${e.status}. ${e.reason}`),
            ...transitions.pendingCurrents.map(c => `${c.actor}: ${c.commandA} A; ACK-/Leistungsnachweis noch offen; Diagnosefrist ${date(c.until)}.`),
            ...transitions.pendingStops.map(c => `${c.actor} ${c.kind}: AUS-/Null-Nachweis noch offen; Diagnosefrist ${date(c.until)}.`),
            ...transitions.reactions.map(r => `${r.actor}: n=${r.count}; ACK P50/P90 ${show(r.ackP50Ms, ' ms')}/${show(r.ackP90Ms, ' ms')}; elektrische Beobachtung P50/P90 ${show(r.electricalP50Ms, ' ms')}/${show(r.electricalP90Ms, ' ms')}; Transport P50 ${show(r.transportP50Ms, ' ms')}.`),
            transitions.scope].join('\n');
        const series = key => {try {const raw = own(key); return typeof raw === 'string' && raw.length <= 100000 ? JSON.parse(raw) : null;} catch {return null;}};
        const pvSeries = series('Forecast.PV_48h_JSON'), houseSeries = series('Forecast.Baseload_48h_JSON');
        const forecast = this.forecastLearning.observe(snapshot, pvSeries, own('Forecast.LastUpdate'));
        const actualBase = this.adapter.getCachedState(`${this.adapter.namespace}.Actual.Baseload_W`);
        const load = this.loadAdjustment.observe(now, own('Actual.Baseload_W'), houseSeries,
            own('System.DataValid') === true && finite(actualBase?.ts) && now - actualBase.ts <= 30000);
        report.forecast = {...forecast, load};
        report.regulationQuality = this.regulation.sample(snapshot);
        report.display.ForecastInsights = `PV: ${forecast.status}; ${forecast.samples} Viertelstunden; Medianfehler ${show(forecast.medianErrorW, ' W')}; vorab bewertete Intervalle ${forecast.evaluatedBands}; Trefferquote ${show(forecast.observedCoverage === null ? null : forecast.observedCoverage * 100, ' %')}. ${forecast.note}\nHauslast: ${load.status}; ${load.note}`;
        const rq = report.regulationQuality.current;
        report.display.RegulationQuality = `Seit ${date(rq.from)} (Sitzungsabdeckung ${show(rq.coveredMs / 1000, ' s')}): Bezug ${show(rq.importWh, ' Wh')}, Export ${show(rq.exportWh, ' Wh')}; Export bei beobachtet zugelassenem Stellbudget ${show(rq.exportWithAdmittedBudgetWh, ' Wh')}; davon potenziell aufnehmbar ${show(rq.candidateAbsorbableWh, ' Wh')}. ${report.regulationQuality.note}`;
        const targetSeries = series('Plan.BatteryTargetSoC_48h_JSON');
        const targetPoint = Array.isArray(targetSeries) && targetSeries.length <= 192
            ? targetSeries.find(p => finite(p.timestamp) && p.timestamp <= now && now < p.timestamp + 900000) : null;
        const forecastAt = own('Forecast.LastUpdate');
        const remaining = Array.isArray(pvSeries) && pvSeries.length <= 192
            ? pvSeries.filter(p => finite(p.timestamp) && p.timestamp >= now && p.timestamp < now + 86400000 && p.valueW > 200) : [];
        const firstDay = remaining.length ? dayFormat.format(remaining[0].timestamp) : null;
        const lastDaylight = remaining.findLast(p => dayFormat.format(p.timestamp) === firstDay);
        const reserve = own('Config.BatteryFinalChargeReserve_min');
        const horizonEnd = lastDaylight && finite(forecastAt) && forecastAt > 0 && forecastAt <= now && now - forecastAt <= 21600000
            && finite(reserve) && reserve >= 0 && reserve <= 180
            ? lastDaylight.timestamp + 900000 - reserve * 60000 : null;
        const roundTrip = own('Config.BatteryRoundTripEfficiency_pct');
        const efficiency = finite(roundTrip) && roundTrip > 0 ? Math.sqrt(roundTrip / 100)
            : finite(own('Config.BatteryEfficiency_pct')) ? own('Config.BatteryEfficiency_pct') / 100 : null;
        const battery = batteryStrategy({now, snapshot, planning, planAt: own('Plan.Valid') === true ? planAt : null,
            targetPct: targetPoint?.value_pct, targetAt: targetPoint?.timestamp,
            sourceAt: own('Devices.Battery.Profile.OldestSourceAt'), horizonEnd, efficiency,
            pv: pvSeries, house: houseSeries});
        report.batteryStrategy = battery;
        report.inputStates = this.adapter.inputStates?.report() || null;
        report.gridMeasurement = this.adapter.gridMeasurement?.latest || null;
        report.display.BatteryStrategy = `VORSCHAU, keine Stellfreigabe: ${battery.mode}. ${battery.reason}. Zwischenziel ${show(battery.targetPct, ' %')}; Pufferuntergrenze ${show(battery.floorPct, ' %')}; Maximum ${show(battery.maximumPct, ' %')}. Begrenzte Fahrzeugunterstützung ${show(battery.vehicleSupportW, ' W')}; Fahrzeugschritt höchstens ${battery.vehicleIncreaseMaxA} A. Abendziel mit ${show(reserve, ' min')} Prognosepuffer. Nächtlicher Batterie-AC-Bedarf ${show(battery.nightBattery.acKWh, ' kWh')} (Energiebilanz-Vorschau, kein ausgeführter Preisplan).\n` + battery.vehicleNightTargets.map(v => `Wallbox${v.wb}: Nachtziel Mindest-SoC ${show(v.targetSoc, ' %')}, Bedarf ${show(v.acKWh, ' kWh')}; ${v.status}. Mobilitätsreserve ${show(v.mobilityReserve.targetPct, ' %')} (${v.mobilityReserve.status}); Teilbedarf ${show(v.mobilityReserve.acKWh, ' kWh')}, bereits im Mindestbedarf enthalten. Abfahrt ${date(v.departureAt)}.`).join('\n') + `\n${battery.note}`;
        // Bounded, separate display states. A larger investigation timeline
        // cannot evict or overflow the existing operator snapshot.
        const usableProfile = own('Devices.Battery.Profile.OldestSourceAt');
        const profileFresh = finite(usableProfile) && usableProfile > 0 && now - usableProfile <= 30000;
        const validPlan = own('Plan.Valid') === true && finite(planAt) && planAt > 0
            && now - planAt <= 1200000 && snapshot.system?.DataValid === true && profileFresh;
        if (this.jointValid !== validPlan || this.jointPlanAt !== planAt || this.jointAt === null || now - this.jointAt >= 60000) {
            const planSeries = key => {
                const state = this.adapter.getCachedState(`${this.adapter.namespace}.Plan.${key}`);
                return state?.ack === true && !state.q && finite(state.ts) && state.ts <= now
                    && state.ts <= planAt + 5000 && state.ts >= Math.floor(planAt / 900000) * 900000 - 30000 ? series(`Plan.${key}`) : null;
            };
            const priceFresh = finite(forecastAt) && forecastAt > 0 && now - forecastAt <= 21600000;
            this.jointPreview = jointPlanPreview({now, planAt: validPlan && priceFresh ? planAt : null,
                grid: planSeries('GridPower_48h_JSON'), battery: planSeries('BatteryPower_48h_JSON'),
                soc: planSeries('BatterySoC_48h_JSON'), prices: series('Forecast.TotalPrice_48h_JSON'),
                pv: pvSeries, house: houseSeries, vehicles: [0, 1, 2].map(wb => planSeries(`Wallbox${wb}_48h_JSON`)),
                dhw: planSeries('MyPV_DHW_48h_JSON'), heating: planSeries('MyPV_Heating_48h_JSON'),
                profile: snapshot.battery?.deviceProfile, lower: finite(snapshot.battery?.minimumSoC_pct) && finite(snapshot.battery?.deviceProfile?.DeviceMinSoC_pct)
                    ? Math.max(snapshot.battery.minimumSoC_pct, snapshot.battery.deviceProfile.DeviceMinSoC_pct) : null,
                upper: finite(snapshot.battery?.maximumSoC_pct) && finite(snapshot.battery?.deviceProfile?.DeviceMaxSoC_pct)
                    ? Math.min(snapshot.battery.maximumSoC_pct, snapshot.battery.deviceProfile.DeviceMaxSoC_pct) : null, efficiency,
                pvRiskW: forecast.status === 'empirical' && finite(forecast.medianErrorW) ? Math.max(0, -forecast.medianErrorW) : null,
                loadRiskW: load.status === 'preview' && finite(load.biasW) ? Math.max(0, load.biasW) : null,
                heatPumpPresent: snapshot.heatPump?.Present === true});
            this.jointAt = now; this.jointPlanAt = planAt; this.jointValid = validPlan;
        }
        const joint = this.jointPreview;
        const learned = this.batteryLearning.observe(snapshot, own('Control.ThermalPriceValid') === true
            ? own('Control.CurrentTotalPrice_ct_kWh') : null, finite(efficiency) ? efficiency ** 2 : null);
        const history = this.decisionHistory.observe(snapshot, report.live, planAt);
        const extended = {
            Optimization: `Vorschau: ${joint.status} (${joint.reason}). Kaufkosten Modell ${show(joint.baseline?.buyEUR, ' EUR')} → ${show(joint.candidate?.buyEUR, ' EUR')}; Netzspitze ${show(joint.baseline?.peakW, ' W')} → ${show(joint.candidate?.peakW, ' W')}; ${joint.changedSlots ?? 0} geänderte Viertelstunden. Keine Stellfreigabe.`,
            Optimization_JSON: JSON.stringify(joint),
            BatteryLearning: `Vorschau: ${learned.status}. ${learned.responses.reduce((n, h) => n + h.samples, 0)} beobachtete GP-Einschwingvorgänge; ${learned.efficiency.reduce((n, c) => n + c.samples, 0)} qualifizierte AC/SoC-Energieabschnitte. Keine automatische Regleranpassung.`,
            BatteryLearning_JSON: JSON.stringify(learned),
            DecisionHistory: history.events.slice(-6).map(e => `${date(e.at)} ${e.actor}: ${e.kind}; Soll ${show(e.targetA ?? e.targetW, e.targetA !== null ? ' A' : ' W')}; ${e.reason}`).join('\n') || 'Noch keine beobachteten Entscheidungen',
            DecisionHistory_JSON: JSON.stringify(history)
        };
        for (const [key, value] of Object.entries(extended)) {
            // Publish the event timeline only when its contents change (not
            // merely because a fresh five-second poll advanced through).
            const signature = key === 'DecisionHistory_JSON'
                ? [history.events.at(-1)?.at, history.events.length, history.evicted].join(':')
                : key === 'BatteryLearning_JSON' ? JSON.stringify({...learned, at: null}) : value;
            if (this.extendedPublished.get(key) === signature) continue;
            this.extendedPublished.set(key, signature);
            void this.writer.enqueue(`Diagnostics.${key}`, {val: value, ack: true}).catch(e => {
                this.extendedPublished.delete(key); this.adapter.warnDebug(e);
            });
        }
        const json = JSON.stringify(report);
        if (Buffer.byteLength(json) > MAX_BYTES) throw new Error('Operator diagnostics exceeded bounded state size');
        for (const [key, value] of Object.entries({...report.display, Snapshot_JSON: json}))
            void this.writer.enqueue(`Diagnostics.${key}`, {val: value, ack: true}).catch(e => this.adapter.warnDebug(e));
    }
    stop() { this.stopped = true; }
}
function oldestUnconfirmed(entries, expected) {
    if (!(entries instanceof Map) || !finite(expected) || expected <= 0 || entries.size > 65536) return null;
    let oldest = null, count = 0;
    for (const entry of entries.values()) if (!entry.confirmedStored) {
        count++;
        if (!finite(entry.eventTimestamp) || entry.eventTimestamp <= 0) return null;
        oldest = oldest === null ? entry.eventTimestamp : Math.min(oldest, entry.eventTimestamp);
    }
    // Cached health and live metadata may straddle an append/confirmation.
    return count === expected ? oldest : null;
}
module.exports = {OperatorDiagnostics, configuredPercent, cachedJSON, liveExplanation, quality, dailyPeriod, dailyText, buildReport, oldestUnconfirmed, MAX_BYTES};
