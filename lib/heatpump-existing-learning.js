'use strict';

const {createHash} = require('node:crypto');
const {adapterTimers} = require('./adapter-timers');
const {fresh} = require('./heatpump-setpoints');
const {centralTopology, HEATING} = require('./heatpump-room-topology');
const {simpleEntry, validId} = require('./heatpump-room-entry');
const {adviceSettings, context, classify, LearningAdvice} = require('./heatpump-learning-advice');
const {RoomInfluences, influenceSettings} = require('./heatpump-room-influences');
const {RoomSetpointTransitions} = require('./heatpump-setpoint-transitions');
const {RoomTemperatureForecast} = require('./heatpump-room-forecast');
const {electricSettings} = require('./electric-heating-settings');
const {manualSettings, ManualHeatingParameters} = require('./heatpump-manual-parameters');
const {buildingSettings, buildingReport} = require('./heatpump-building-physics');
const MINUTE = 60000;
const range = (n, min, max) => Number.isFinite(n) && n >= min && n <= max;
const round = n => Number.isFinite(n) ? Math.round(n * 1000) / 1000 : null;

function existingSettings(config, namespace) {
    if (!config.heatPumpCentralRoomsEnabled || !config.heatPumpRoomLearningEnabled || !simpleEntry(config)) return null;
    const demandScale = config.heatPumpRoomLearningDemandScale === undefined ? 'percent' : config.heatPumpRoomLearningDemandScale;
    if (!['percent', 'byte'].includes(demandScale)) return null;
    const demandMax = demandScale === 'byte' ? 255 : 100;
    const topology = centralTopology(config, namespace);
    const outsideId = config.heatPumpRoomLearningOutsideId || config.outsideTemperatureId;
    if (!topology.valid || !validId(outsideId) || topology.rooms.some(room => room.humidityId === outsideId)) return null;
    const ids = new Set([outsideId]), rooms = [];
    for (const room of topology.rooms) {
        const input = config.heatPumpSimpleRooms.find(row => row.temperatureId === room.temperatureId);
        const links = topology.links.filter(link => link.physicalRoomKey === room.key && HEATING.has(link.role)).map(link => ({
            circuit: link.circuit, name: String(config['heatPumpHk' + link.circuit.slice(2) + 'Name'] || link.circuit).slice(0, 60),
            type: link.type, sharePct: link.sharePct,
            demandId: input.circuitA === link.circuit ? input.demandAId || '' : input.demandBId || ''
        }));
        if (!links.length) continue;
        const setpointId = input.setpointId || '';
        for (const id of [room.temperatureId, setpointId, ...links.map(link => link.demandId)].filter(Boolean)) {
            if (!validId(id) || ids.has(id)) return null;
            ids.add(id);
        }
        rooms.push({key: room.key, name: room.name, temperatureId: room.temperatureId, setpointId, links});
    }
    if (!rooms.length) return null;
    // Preserve compatible Beta 21 percent aggregates. Changing scale invalidates
    // all earlier demand-conditioned observations, including their mode buckets.
    const signature = createHash('sha256').update(JSON.stringify({outsideId, rooms,
        ...(demandScale === 'byte' ? {demandScale} : {})})).digest('hex');
    const settings = {outsideId, rooms, ids: [...ids], demandScale, demandMax, signature};
    settings.advice = adviceSettings(config, settings, topology.rooms.map(room => room.humidityId).filter(Boolean));
    if (settings.advice) settings.ids.push(...settings.advice.sources);
    settings.influences = influenceSettings(config, settings, topology.rooms.map(room => room.humidityId).filter(Boolean));
    settings.ids.push(...settings.influences.sources);
    if (settings.advice && !settings.advice.error) settings.advice.influenceKeys = Object.fromEntries(settings.influences.rooms.map(room => [room.key, room.signature]));
    settings.manualParameters = manualSettings(config, settings);
    settings.buildingPhysics = buildingSettings(config, settings);
    return settings;
}
const mean = (prior, value) => {
    const count = Math.min(120, (prior?.count || 0) + 1);
    return {count, value: (prior?.value || 0) + (value - (prior?.value || 0)) / count};
};

// Independent from heat pump/COP calibration. Demand is a thermostat command,
// not a valve measurement, water flow, heat delivery or a causal gain estimate.
class ExistingRoomModel {
    constructor(settings) {
        this.settings = settings;
        this.stats = {};
        this.windows = new Map();
        this.setpoints = new RoomSetpointTransitions(settings.rooms);
        this.forecast = new RoomTemperatureForecast(settings);
        this.parameters = new ManualHeatingParameters(settings.manualParameters);
        this.influences = new RoomInfluences(settings.influences);
        this.advice = settings.advice && !settings.advice.error ? new LearningAdvice(settings.advice, settings.rooms) : null;
    }
    gap() { this.windows.clear(); this.influences.gap(); this.forecast.gap(); }
    observe(read, now) {
        const outside = fresh(read(this.settings.outsideId), now, 600);
        const live = [];
        const ctx = this.advice ? context(this.settings.advice, read, now) : null;
        const influences = this.influences.observe(read, ctx, now);
        for (const room of this.settings.rooms) {
            const temp = fresh(read(room.temperatureId), now, 600);
            const targetState = room.setpointId ? read(room.setpointId) : null;
            const target = fresh(targetState, now, 1800);
            const links = room.links.map(link => {
                const demand = link.demandId ? fresh(read(link.demandId), now, 900) : null;
                return {...link, demandRaw: demand, demandPct: range(demand, 0, this.settings.demandMax)
                    ? (this.settings.demandScale === 'byte' ? demand / 255 * 100 : demand) : null};
            });
            const {key} = room;
            const valid = range(temp, 5, 40) && range(outside, -35, 40);
            const active = links.filter(link => link.demandPct !== null && link.demandPct > 5);
            const mode = links.some(link => link.demandPct === null) ? 'unknown'
                : active.length === 0 ? 'no-request' : active.length === 1 ? active[0].circuit : 'mixed';
            const band = valid ? Math.floor(outside / 5) * 5 : null;
            const goal = range(target, 5, 35) ? target : null;
            const transition = this.setpoints.observe(room, goal, temp, targetState, now);
            const settledAt = this.setpoints.settledAt(key);
            const influence = influences.get(key);
            const interference = influence && influence.category !== 'clear';
            live.push({name: room.name, key, temperatureC: valid ? temp : null, targetC: goal,
                mode, links, valid, ...(transition ? {setpointTransition: transition} : {}),
                ...(settledAt !== null ? {setpointSettledAt: settledAt} : {}), ...(influence ? {influence} : {})});
            if (!valid) {this.windows.delete(key); continue;}
            const prev = this.windows.get(key);
            const flags = ctx ? classify(ctx, links, this.settings.advice) : null;
            const parameterClean = !this.settings.advice?.error && this.parameters.comparable(room, ctx);
            const source = ctx?.circuits[mode];
            const curveKey = source?.slope != null && source?.level != null ? JSON.stringify([source.slope, source.level]) : '';
            const pumpRequested = source?.pumpRequest?.value === true;
            const physical = !!(source?.pumpFeedback?.value === true && source.flowC != null && curveKey
                && !flags?.special && !flags?.unknown);
            // An unknown command still allows tracking room temperature, but not
            // attributing changes to an individual heating circuit.
            if (!prev || !range(now - prev.last, 30000, 120000) || prev.mode !== mode || prev.band !== band
                || Math.abs(outside - prev.outside) > 2 || prev.goal !== goal
                || prev.transition?.startedAt !== transition?.startedAt || prev.transition?.direction !== transition?.direction) {
                this.windows.set(key, {start: now, last: now, temp, outside, mode, band, goal, transition,
                    integrated: links.map(() => 0), lastDemand: links.map(link => link.demandPct),
                    startDemand: links.map(link => link.demandPct), stableDemand: true, parameterClean,
                    clean: !flags?.special && !flags?.unknown && !interference, physical, curveKey, pumpRequested,
                    influenceCategory: influence?.category});
                continue;
            }
            prev.clean = prev.clean && !flags?.special && !flags?.unknown && !interference;
            prev.parameterClean = prev.parameterClean && parameterClean;
            prev.stableDemand = prev.stableDemand && links.every((link, i) => link.demandPct !== null
                && prev.startDemand[i] !== null && Math.abs(link.demandPct - prev.startDemand[i]) <= 10);
            if (influence && prev.influenceCategory !== influence.category) {
                prev.influenceCategory = prev.influenceCategory === 'unknown' || influence.category === 'unknown' ? 'unknown' : 'mixed';
            }
            prev.pumpRequested = prev.pumpRequested && pumpRequested;
            prev.physical = prev.physical && physical && prev.curveKey === curveKey;
            const dt = (now - prev.last) / MINUTE;
            for (const [i, link] of links.entries()) if (link.demandPct !== null && prev.lastDemand[i] !== null)
                prev.integrated[i] += (link.demandPct + prev.lastDemand[i]) / 2 * dt;
            prev.last = now; prev.lastDemand = links.map(link => link.demandPct);
            // Longer windows for floor/mixed requests and the no-request baseline
            // reduce (but cannot eliminate) residual heat and sensor noise.
            const minutes = (now - prev.start) / MINUTE;
            const selected = active.length === 1 && mode !== 'unknown' ? active[0] : null;
            const duration = selected?.type === 'radiator' ? 30 : 60;
            if (minutes < duration) continue;
            const slope = (temp - prev.temp) * 60 / minutes;
            if (range(slope, -4, 4)) {
                const stats = this.stats[key] || (this.stats[key] = {});
                const bucket = mode + ':' + band;
                const cell = stats[bucket] || {};
                cell.temperatureChangeKPerHour = mean(cell.temperatureChangeKPerHour, slope);
                cell.outsideC = mean(cell.outsideC, (outside + prev.outside) / 2);
                if (mode !== 'unknown') cell.requestPct = Object.fromEntries(links.map((link, i) => [
                    link.circuit, mean(cell.requestPct?.[link.circuit], prev.integrated[i] / minutes)]));
                if (goal !== null) cell.deviationK = mean(cell.deviationK, (temp + prev.temp) / 2 - goal);
                stats[bucket] = cell;
                // Raw temperature slopes remain useful observations. Transition
                // slopes are additionally kept separate; never credit them to
                // a device, heating curve or steady-state regulation.
                if (transition && prev.clean) this.setpoints.sample(key, transition, mode, band, slope);
                if (prev.clean && prev.stableDemand && mode !== 'unknown') this.forecast.sample(key, {
                    at: now, temp: prev.temp, goal, outside: (outside + prev.outside) / 2, mode,
                    demand: prev.integrated.map(v => v / minutes), slope, phase: prev.transition?.direction || 'steady',
                    from: prev.transition?.fromC ?? null, transitionAge: prev.transition?.ageMinutes ?? null
                }, now);
                if (prev.clean && prev.parameterClean && mode !== 'unknown' && goal !== null)
                    this.parameters.sample(room, {phase: transition?.direction || 'steady', mode, band, goal, slope,
                        deviation: (temp + prev.temp) / 2 - goal, request: Math.max(...prev.integrated.map(v => v / minutes))}, now);
                // Rooms with no configured setpoint can still observe influences.
                if (!transition && influence && (goal !== null || !room.setpointId)) this.influences.sample(key, prev.influenceCategory, mode, band, slope, now);
                if (!transition && this.advice && mode !== 'unknown') this.advice.sample(room, {
                    key, mode, band, goal, deviation: goal === null ? null : (temp + prev.temp) / 2 - goal, slope,
                    request: Math.max(...prev.integrated.map(v => v / minutes)), clean: prev.clean,
                    physical: prev.physical, pumpRequested: prev.pumpRequested, curveKey: prev.physical ? prev.curveKey : ''
                }, ctx, now);
            }
            this.windows.delete(key);
        }
        const result = {outsideC: range(outside, -35, 40) ? outside : null, rooms: live, ...(ctx ? {context: ctx} : {})};
        this.forecast.observe(result, now);
        return result;
    }
    restore(saved, now) {
        if (!saved || saved.signature !== this.settings.signature || !range(saved.savedAt, now - 30 * 86400000, now + 1000)) return;
        const stats = {};
        const allowed = new Map(this.settings.rooms.map(room => [room.key, new Set(['no-request', 'mixed', 'unknown', ...room.links.map(l => l.circuit)])]));
        const validMean = (m, lo, hi) => m && Number.isInteger(m.count) && range(m.count, 1, 120) && range(m.value, lo, hi);
        if (!saved.stats || typeof saved.stats !== 'object' || Array.isArray(saved.stats) || Object.keys(saved.stats).length > allowed.size) return;
        for (const [key, buckets] of Object.entries(saved.stats)) {
            if (!allowed.has(key) || !buckets || typeof buckets !== 'object' || Array.isArray(buckets) || Object.keys(buckets).length > 128) return;
            const next = {};
            for (const [bucket, cell] of Object.entries(buckets)) {
                const [mode, band, extra] = bucket.split(':');
                if (extra !== undefined || !allowed.get(key).has(mode) || !/^-?\d+$/.test(band) || !range(Number(band), -35, 40)
                    || Number(band) % 5 || !cell || !validMean(cell.temperatureChangeKPerHour, -4, 4) || !validMean(cell.outsideC, -35, 40)
                    || cell.deviationK && !validMean(cell.deviationK, -35, 35)) return;
                const requests = cell.requestPct;
                if (requests && (typeof requests !== 'object' || Array.isArray(requests) || Object.keys(requests).some(hk =>
                    !allowed.get(key).has(hk) || ['unknown', 'mixed', 'no-request'].includes(hk) || !validMean(requests[hk], 0, 100)))) return;
                next[bucket] = {temperatureChangeKPerHour: cell.temperatureChangeKPerHour, outsideC: cell.outsideC,
                    ...(cell.deviationK ? {deviationK: cell.deviationK} : {}), ...(requests ? {requestPct: requests} : {})};
            }
            stats[key] = next;
        }
        this.stats = stats;
        this.setpoints.restore(saved.setpointTransitions, saved.rooms, saved.savedAt, now);
    }
}

class ExistingHeatingLearning {
    constructor(adapter, {now = Date.now, electric = false} = {}) {
        this.adapter = adapter;
        this.electric = electric;
        this.now = now;
        this.timers = adapterTimers(adapter);
        this.active = true;
        this.lastPublish = null;
    }
    id(key) { return this.adapter.namespace + (this.electric ? '.Debug.ElectricHeating.' : '.Debug.ExistingHeating.') + key; }
    async publish(key, value) {
        if (this.active && this.adapter.getCachedState(this.id(key))?.val !== value)
            await this.adapter.setCompatState(this.id(key), value, true);
    }
    async initialize() {
        const enabled = this.electric ? this.adapter.config.electricHeatingLearningEnabled : this.adapter.config.heatPumpRoomLearningEnabled;
        const adviceEnabled = !this.electric && this.adapter.config.heatPumpLearningAdviceEnabled;
        const buildingEnabled = !this.electric && this.adapter.config.heatPumpBuildingPhysicsEnabled === true;
        if (!this.electric && (!enabled || !buildingEnabled)) {
            if (this.adapter.getCachedState(this.id('BuildingPhysicsSummary'))) await this.publish('BuildingPhysicsSummary', 'Aus');
            if (this.adapter.getCachedState(this.id('BuildingPhysics_JSON'))) await this.publish('BuildingPhysics_JSON', '{}');
        }
        if (!enabled) {
            if (this.adapter.getCachedState(this.id('Status'))) await this.publish('Status', 'Aus');
            if (this.adapter.getCachedState(this.id('ForecastSummary'))) await this.publish('ForecastSummary', 'Aus');
            if (this.adapter.getCachedState(this.id('ForecastQuality'))) await this.publish('ForecastQuality', 'Aus');
            if (this.adapter.getCachedState(this.id('ParameterSettingsSummary'))) await this.publish('ParameterSettingsSummary', 'Aus');
            if (this.adapter.getCachedState(this.id('AdviceSummary'))) await this.publish('AdviceSummary', 'Aus');
            if (this.adapter.getCachedState(this.id('CircuitSummary'))) await this.publish('CircuitSummary', 'Aus');
            if (this.adapter.getCachedState(this.id('InfluenceSummary'))) await this.publish('InfluenceSummary', 'Aus');
            return;
        }
        const outputs = [['Status', 'Warte auf Daten'], ['Learning_JSON', '{}'], ['InfluenceSummary', 'Warte auf Daten'], ['Influence_JSON', '{}'],
            ['ForecastSummary', 'Warte auf Daten'], ['ForecastQuality', 'Warte auf Daten'], ['Forecast_JSON', '{}'],
            ['ParameterSettingsSummary', 'Warte auf Daten'], ['ParameterSettings_JSON', '{}']];
        if (buildingEnabled) outputs.push(['BuildingPhysicsSummary', 'Warte auf Daten'], ['BuildingPhysics_JSON', '{}']);
        if (adviceEnabled) outputs.push(['AdviceSummary', 'Warte auf Daten'], ['CircuitSummary', 'Warte auf Daten'], ['Advice_JSON', '{}']);
        else {
            if (this.adapter.getCachedState(this.id('AdviceSummary'))) await this.publish('AdviceSummary', 'Aus');
            if (this.adapter.getCachedState(this.id('CircuitSummary'))) await this.publish('CircuitSummary', 'Aus');
        }
        for (const [key, val] of outputs) {
            if (!this.active) return;
            await this.adapter.queueCompatState(this.id(key), val, {type: 'string', role: key.endsWith('JSON') ? 'json' : 'text',
                read: true, write: false, name: (this.electric ? 'Elektroheizung · ' : 'Bestandsheizung · ') + key});
        }
        this.settings = (this.electric ? electricSettings : existingSettings)(this.adapter.config, this.adapter.namespace);
        if (!this.settings) {
            await this.publish('Status', this.electric ? 'Elektroraum, Skalierung oder Außenfühler prüfen' : 'Raumzuordnung, Skalierung oder Außenfühler prüfen (Einfache Raumtabelle)');
            await this.publish('InfluenceSummary', 'Raumzuordnung prüfen');
            await this.publish('ForecastSummary', 'Raumzuordnung prüfen');
            await this.publish('ForecastQuality', 'Keine aktuelle Prognose');
            await this.publish('ParameterSettingsSummary', 'Raumzuordnung prüfen');
            if (buildingEnabled) {
                await this.publish('BuildingPhysicsSummary', 'Raumzuordnung prüfen');
                await this.publish('BuildingPhysics_JSON', '{}');
            }
            if (adviceEnabled) {
                await this.publish('AdviceSummary', 'Raumzuordnung prüfen'); await this.publish('CircuitSummary', 'Raumzuordnung prüfen');
            }
            return;
        }
        this.model = new ExistingRoomModel(this.settings);
        if (this.settings.advice?.error) {
            await this.publish('AdviceSummary', this.settings.advice.error);
            await this.publish('CircuitSummary', 'Diagnosekonfiguration prüfen');
        }
        try {
            const saved = this.adapter.getCachedState(this.id('Learning_JSON'))?.val;
            if (typeof saved === 'string' && saved.length <= 600000) this.model.restore(JSON.parse(saved), this.now());
        } catch { /* incompatible or malformed aggregate: relearn */ }
        if (this.model.advice) try {
            const saved = this.adapter.getCachedState(this.id('Advice_JSON'))?.val;
            if (typeof saved === 'string' && saved.length <= 1500000) this.model.advice.restore(JSON.parse(saved), this.now());
        } catch { /* incompatible or malformed advice: relearn */ }
        try {
            const saved = this.adapter.getCachedState(this.id('Influence_JSON'))?.val;
            if (typeof saved === 'string' && saved.length <= 600000) this.model.influences.restore(JSON.parse(saved), this.now());
        } catch { /* incompatible or malformed influence history: relearn */ }
        try {
            const saved = this.adapter.getCachedState(this.id('Forecast_JSON'))?.val;
            if (typeof saved === 'string' && saved.length <= 1200000) this.model.forecast.restore(JSON.parse(saved), this.now());
        } catch { /* incompatible or malformed forecast history: relearn */ }
        let savedParameters;
        try {
            const saved = this.adapter.getCachedState(this.id('ParameterSettings_JSON'))?.val;
            if (typeof saved === 'string' && saved.length <= 1500000) savedParameters = JSON.parse(saved);
        } catch { /* malformed documentation: start a new record */ }
        this.model.parameters.initialize(this.now(), savedParameters);
        await this.tick();
    }
    async tick() {
        if (!this.active || !this.model) return;
        try {
            if (this.reading) {this.model.gap(); return;}
            const values = new Map();
            let index = 0, expired = false, timeout;
            const worker = async () => {
                while (this.active && !expired && index < this.settings.ids.length) {
                    const id = this.settings.ids[index++];
                    try {values.set(id, await this.adapter.getForeignStateAsync(id));}
                    catch {values.set(id, null);}
                }
            };
            const reads = Promise.all(Array.from({length: Math.min(8, this.settings.ids.length)}, worker));
            this.reading = reads;
            void reads.finally(() => {if (this.reading === reads) this.reading = null;});
            const ok = await Promise.race([reads.then(() => true), new Promise(resolve => {
                timeout = this.timers.setTimeout(() => {expired = true; resolve(false);}, 5000);
            })]);
            this.timers.clearTimeout(timeout);
            if (!this.active) return;
            if (!ok) {
                this.model.gap(); await this.publish('Status', 'Lesetimeout · kein Lernintervall');
                await this.publish('InfluenceSummary', 'Lesetimeout · keine aktuelle Auswertung');
                await this.publish('ForecastSummary', 'Lesetimeout · keine aktuelle Prognose');
                await this.publish('ForecastQuality', 'Lesetimeout · keine aktuelle Bewertung');
                await this.publish('ParameterSettingsSummary', 'Lesetimeout · keine neue Beobachtung');
                if (this.settings.buildingPhysics) {
                    await this.publish('BuildingPhysicsSummary', 'Lesetimeout · keine aktuelle Auswertung');
                    await this.publish('BuildingPhysics_JSON', '{}');
                }
                await this.publish('Forecast_JSON', JSON.stringify({...this.model.forecast.save(this.now()), report: null}));
                if (this.model.advice) {
                    await this.publish('AdviceSummary', 'Lesetimeout · keine aktuelle Auswertung');
                    await this.publish('CircuitSummary', 'Lesetimeout · keine aktuelle Auswertung');
                }
                return;
            }
            const now = this.now(), live = this.model.observe(id => values.get(id), now);
            const count = live.rooms.filter(r => r.valid).length;
            const known = live.rooms.filter(r => r.valid && r.mode !== 'unknown').length;
            const requested = live.rooms.filter(r => r.valid && r.links.some(l => l.demandPct > 5)).length;
            const transitioning = live.rooms.filter(r => r.setpointTransition).length;
            const windows = Object.values(this.model.stats).reduce((sum, buckets) => sum + Object.values(buckets)
                .reduce((n, cell) => n + cell.temperatureChangeKPerHour.count, 0), 0);
            await this.publish('Status', `Passiv · ${count}/${live.rooms.length} Raumwerte · ${known} mit bekanntem Anforderungssignal · ${requested} aktuell >5 % · ${windows} Lernfenster · ${transitioning} Sollwertübergänge`);
            if (this.lastPublish === null || now - this.lastPublish >= 5 * MINUTE) {
                this.lastPublish = now;
                if (this.model.advice) {
                    const report = this.model.advice.report(live, live.context, now);
                    await this.publish('AdviceSummary', report.rooms.map(r => r.name + ': ' + r.action + ' (' + r.windows + ' Fenster; Ist/Soll ' + (r.current.temperatureC ?? '–') + '/' + (r.current.targetC ?? '–') + ' °C)'
                        + (r.comparison ? ' · mittlere absolute Abweichung ' + r.comparison.beforeAbsoluteErrorK + ' → ' + r.comparison.afterAbsoluteErrorK + ' K' : '')).join(' | '));
                    await this.publish('CircuitSummary', report.circuits.map(c => c.name + ': ' + c.action + ' · ' + c.indirect + ' (' + c.windows + ' qualifizierte/' + c.indirectWindows + ' indirekte Fenster; Pumpenanforderung ' + (c.pumpRequest == null ? 'unbekannt' : c.pumpRequest.value ? 'Ein' : 'Aus') + ')').join(' | '));
                    await this.publish('Advice_JSON', JSON.stringify({...this.model.advice.save(now), report}));
                }
                const forecast = this.model.forecast.report(live, now, this.model.setpoints.stats, this.model.advice?.stats);
                await this.publish('ForecastSummary', forecast.rooms.map(room => room.name + ': ' + room.status
                    + (room.predictions.length ? ' · ' + room.predictions.map(p => p.hours + 'h: ' + (p.temperatureC ?? '–') + ' °C').join(', ')
                        + ' (' + room.windows + ' Fenster, ' + room.phase + ')'
                        + (room.minutesToReference != null ? ' · bis Soll−0,5 K: ' + room.minutesToReference + ' min' : '')
                        + (room.minutesToTarget != null ? ' · bis Soll: ' + room.minutesToTarget + ' min' : '') : '')).join(' | '));
                await this.publish('ForecastQuality', forecast.validation.map(q => q.hours + 'h: ' + q.count + ' geprüft, '
                    + q.discarded + ' verworfen, ' + q.pending + ' offen'
                    + (q.count ? ' · MAE ' + q.maeK + ' K (konstante Temperatur: ' + q.persistenceMaeK + ' K)' : '')).join(' | '));
                await this.publish('Forecast_JSON', JSON.stringify({...this.model.forecast.save(now), report: forecast}));
                if (this.settings.buildingPhysics) {
                    const building = buildingReport(this.settings.buildingPhysics, live, this.model.forecast.samples, now);
                    await this.publish('BuildingPhysicsSummary', building.summary);
                    await this.publish('BuildingPhysics_JSON', JSON.stringify(building));
                }
                const parameters = this.model.parameters.report(live.context, now);
                await this.publish('ParameterSettingsSummary', parameters.summary);
                await this.publish('ParameterSettings_JSON', JSON.stringify(parameters));
                const influence = this.model.influences.report(live, now);
                await this.publish('InfluenceSummary', [...influence.rooms.map(room => room.name + ': ' + room.label
                    + (room.devices.length ? ' (' + room.devices.map(d => d.name + ' ' + (d.powerW ?? '–') + ' W / ' + d.state).join(', ') + ')' : '')
                    + ' · ' + room.windows + ' Lernfenster'), ...influence.issues].join(' | ') || 'Keine Einflussquellen zugeordnet');
                await this.publish('Influence_JSON', JSON.stringify(influence));
                await this.publish('Learning_JSON', JSON.stringify({schema: 1, signature: this.settings.signature,
                    savedAt: now, demandScale: this.settings.demandScale, demandMax: this.settings.demandMax,
                    ...live, outsideC: round(live.outsideC), stats: this.model.stats, setpointTransitions: this.model.setpoints.save(),
                    scope: this.electric ? 'Nur elektrische Raumheizung: Anforderung ≠ gemessene Leistung oder Energie. Nicht Teil der hydraulischen Heizkurven- und WP-Bewertung. Keine Steuerung.'
                        : 'Nur Beobachtung: Heizanforderung ≠ Wärmeleistung/ Ventilposition. Keine kausale Attribution, kein COP, keine Steuerung.'}));
            }
        } catch (error) {
            this.model.gap();
            await this.publish('Status', 'Lerndiagnose fehlgeschlagen');
            await this.publish('InfluenceSummary', 'Lerndiagnose fehlgeschlagen');
            await this.publish('ForecastSummary', 'Lerndiagnose fehlgeschlagen');
            await this.publish('ForecastQuality', 'Keine aktuelle Bewertung');
            await this.publish('ParameterSettingsSummary', 'Lerndiagnose fehlgeschlagen');
            if (this.settings.buildingPhysics) {
                await this.publish('BuildingPhysicsSummary', 'Lerndiagnose fehlgeschlagen');
                await this.publish('BuildingPhysics_JSON', '{}');
            }
            await this.publish('Forecast_JSON', JSON.stringify({...this.model.forecast.save(this.now()), report: null}));
            if (this.model.advice) {
                await this.publish('AdviceSummary', 'Lerndiagnose fehlgeschlagen');
                await this.publish('CircuitSummary', 'Lerndiagnose fehlgeschlagen');
            }
            this.adapter.warnDebug?.(error);
        } finally {
            if (this.active) this.timer = this.timers.setTimeout(() => void this.tick().catch(error => this.adapter.warnDebug?.(error)), MINUTE);
        }
    }
    stop() { this.active = false; this.timers.clearTimeout(this.timer); }
}

module.exports = {ExistingHeatingLearning, ExistingRoomModel, existingSettings};
