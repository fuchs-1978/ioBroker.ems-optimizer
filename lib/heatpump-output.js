'use strict';

const {CHANNELS, addresses, isgProfile, fresh, eligibleBase, planSetpoints} = require('./heatpump-setpoints');
const {outputIds} = require('./output-metadata');

const READBACK_MS = 45000;
const targetName = key => `Setpoints.${key}`;
const claimName = key => `${targetName(key)}.Claim_JSON`;

function validClaim(key, claim) {
    return claim?.version === 1 && isgProfile(claim.instance) && eligibleBase(key, claim.base)
        && Number.isFinite(claim.target) && claim.target !== claim.base
        && (key === 'DHW' ? claim.target > claim.base && claim.target <= Math.min(55, claim.base + 5)
            : key.startsWith('KK') ? eligibleBase(key, claim.target) && claim.target < claim.base
                : claim.target >= claim.base - 1 && claim.target <= Math.min(26, claim.base + 1.5))
        && Number.isSafeInteger(claim.sentAt) && claim.sentAt > 0
        && Number.isSafeInteger(claim.returnAt) && (claim.returnAt === 0 || claim.returnAt >= claim.sentAt);
}

// This driver is never injected into the shadow VM. Unlike the watt outputs,
// zero would itself be an unsafe command. Persist the original °C value first,
// and allow a return only from a freshly observed value that we still own.
class HeatPumpOutput {
    constructor(adapter) {
        this.adapter = adapter;
        this.base = `${adapter.namespace}.Devices.HeatPump.`;
        this.channels = {};
        this.previous = {};
        this.running = null;
    }

    own(suffix) {
        return this.adapter.getCachedState(`${this.adapter.namespace}.${suffix}`)?.val;
    }

    publish(suffix, value) {
        const id = this.base + suffix;
        if (this.adapter.getCachedState(id)?.val !== value || this.adapter.failedOwnWrites?.has(id))
            return this.adapter.setCompatState(id, value, true);
    }

    start() {
        for (const key of CHANNELS) {
            const channel = this.channels[key] = {active: false, claim: null, blockedUntil: 0};
            const state = this.adapter.getCachedState(this.base + claimName(key));
            if (state?.val === '') continue;
            try {
                const claim = JSON.parse(state.val);
                if (!validClaim(key, claim) || state.ack !== true || state.q
                    || state.from !== `system.adapter.${this.adapter.namespace}`) throw new Error('invalid ownership');
                channel.claim = claim;
                channel.recovering = true;
            } catch {
                channel.fault = 'Unklare gespeicherte Zuordnung · WPM prüfen';
                this.adapter.log.error(`Heat pump ${key}: persisted ownership unclear; check WPM locally`);
            }
        }
        void this.tick();
        if (['active', 'preview'].includes(this.adapter.config.heatPumpSetpointMode)
            || Object.values(this.channels).some(c => c.claim))
            this.adapter.registerSchedule('*/10 * * * * *', () => void this.tick());
    }

    armed() {
        const {config, unloading} = this.adapter;
        return !unloading && config.heatPumpSetpointMode === 'active' && config.globalWriteEnabled === true
            && config.heatPumpPresent === true && config.heatPumpControlEnabled === true && config.controlEnabled !== false
            && this.own('System.RealOutputsEnabled') === true && this.own('Control.Enabled') === true
            && this.own('Devices.HeatPump.ControlEnabled') === true && this.own('Devices.HeatPump.Present') === true;
    }

    plan() {
        const {config, unloading, engineContext} = this.adapter;
        if (unloading || !['active', 'preview'].includes(config.heatPumpSetpointMode))
            return {valid: false, reason: unloading ? 'Adapter stoppt' : 'Sollwertsteuerung aus'};
        const now = Date.now();
        try {
            return planSetpoints(config, engineContext.heatPumpSetpointInputs(now),
                id => this.adapter.getCachedState(id), now, this.previous);
        } catch (error) {
            return {valid: false, reason: `Berechnung gesperrt · ${error.message}`};
        }
    }

    async checkMetadata(profile, key) {
        const id = profile.targets[key];
        const config = this.adapter.config;
        if (outputIds(config).includes(id) || config.deviceSetpoints?.some(row => row?.writeObject === id))
            throw new Error('Output mapped more than once');
        const [mode, target] = await Promise.all([profile.mode, id].map(name => this.adapter.getForeignObjectAsync(name)));
        for (const [object, address] of [[mode, 1500], [target, addresses[key]]]) {
            const {common, native} = object || {};
            if (object?.type !== 'state' || common?.type !== 'number' || common.read !== true
                || native?.regType !== 'holdingRegs' || native.address !== address || native.deviceId !== 1
                || native.poll !== true || native.len !== 1 || native.offset !== 0
                || (address === 1500 ? native.type !== 'uint16be' || native.factor !== 1
                    : common.write !== true || common.unit !== '°C' || native.type !== 'int16be' || native.factor !== 0.1))
                throw new Error(`Check ISG object ${address}: address, device, type, scale or polling`);
        }
    }

    sample(profile, key) {
        const state = this.adapter.getCachedState(profile.targets[key]);
        const maximum = this.own('Config.HeatPumpFeedbackMaxAge_s') ?? this.adapter.config.heatPumpFeedbackMaxAgeS;
        const age = Number.isFinite(maximum) && maximum >= 5 ? Math.min(120, maximum) : 0;
        return {value: fresh(state, Date.now(), age, profile.instance), ts: state?.ts};
    }

    async persist(key, claim) {
        // Never start based on a cache echo of a failed durable write.
        await this.adapter.setCompatState(this.base + claimName(key), claim ? JSON.stringify(claim) : '', true);
        this.channels[key].claim = claim;
    }

    async release(key, reason, fault = false) {
        const c = this.channels[key];
        await this.persist(key, null);
        c.active = c.recovering = false;
        c.blockedUntil = Date.now() + Math.max(60, this.previous.settings?.holdS || 300) * 1000;
        if (fault) c.fault = reason;
        return reason;
    }

    online() {
        const id = this.adapter.config.heatPumpConnectionId;
        if (!id) return true;
        const state = this.adapter.getCachedState(id);
        const age = this.own('Config.HeatPumpFeedbackMaxAge_s') ?? this.adapter.config.heatPumpFeedbackMaxAgeS;
        return [true, 1, '1'].includes(state?.val) && Number.isFinite(age) && age > 0
            && fresh({...state, val: 1}, Date.now(), age) === 1;
    }

    canStart(key, proposal) {
        if (!this.armed() || !proposal?.valid || proposal.previewOnly) return false;
        // Never start the other operating direction while a return is outstanding.
        return !CHANNELS.some(other => this.channels[other].claim
            && other.startsWith('KK') !== key.startsWith('KK'));
    }

    async command(key, p, proposed, returning) {
        const c = this.channels[key];
        await this.checkMetadata(p, key);
        const expected = returning ? c.claim.target : proposed.base;
        const target = returning ? c.claim.base : proposed.target;
        const claim = returning ? {...c.claim, returnAt: Date.now()} : {
            version: 1, instance: p.instance, target, base: expected, sentAt: Date.now(), returnAt: 0
        };
        await this.persist(key, claim);
        const plan = returning ? null : this.plan();
        const latest = plan?.channels?.[key];
        const cancelled = !returning && (!this.canStart(key, latest) || !plan.valid || latest?.target !== target
            || latest?.base !== expected || latest?.source !== proposed.source || !plan.budgetReady);
        const observed = this.sample(p, key);
        if (cancelled || !this.online() || observed.value !== expected || p.instance !== this.adapter.config.heatPumpIsgInstance) {
            if (returning) await this.persist(key, {...claim, returnAt: 0});
            else await this.release(key, 'Freigabe entfallen');
            return 'Rückmeldung oder Freigabe hat sich geändert';
        }
        // The target comes exclusively from the closed ISG profile above.
        // Transport completion is never used as WPM confirmation.
        await this.adapter.writeRecordedForeignState(p.targets[key], target);
        return returning ? 'Rückgabe gesendet' : 'Gesendet · warte auf Rücklesung';
    }

    async reconcile(key, plan, p) {
        const c = this.channels[key], claim = c.claim;
        const proposal = plan.channels?.[key];
        c.active = false;
        if (!p || claim && claim.instance !== p.instance) {
            this.publish(`${targetName(key)}.Readback_C`, null);
            return claim ? 'Rückgabe offen · frühere ISG-Instanz prüfen' : c.fault || plan.reason;
        }
        const {value, ts} = this.sample(p, key);
        this.publish(`${targetName(key)}.Readback_C`, value);
        if (claim) {
            const sent = claim.returnAt || claim.sentAt;
            const elapsed = Date.now() - sent;
            if (value === null || ts <= sent + 1000 || !this.online()) {
                // A stale link must not receive a blind restore. Latch a
                // return as soon as the original channel can be verified.
                if (elapsed >= READBACK_MS || !plan.valid || !this.armed()
                    || (key !== 'DHW' && (proposal?.target !== claim.target || proposal.previewOnly)))
                    c.recovering = true;
                return c.recovering ? 'Rückgabe offen · Rückmeldung fehlt' : 'Warte auf frische Rücklesung';
            }
            if (value !== claim.target && value !== claim.base)
                return this.release(key, 'Manuelle Änderung · WPM hat Vorrang', true);
            if (claim.returnAt) {
                if (value === claim.base) return this.release(key, 'Normalwert bestätigt');
                return elapsed >= READBACK_MS ? 'Rückgabe unbestätigt · WPM prüfen' : 'Rückgabe läuft';
            }
            if (value === claim.base) {
                if (c.confirmed) return this.release(key, 'Manuelle Rückstellung · WPM hat Vorrang', true);
                if (elapsed < READBACK_MS) return 'Warte auf Übernahme';
                return this.release(key, 'Sollwert nicht übernommen · WPM prüfen', true);
            }
            c.active = c.confirmed = true;
            if (!c.recovering && !c.fault && this.canStart(key, proposal) && plan.budgetReady
                && proposal?.base === claim.base && proposal?.target === value) return 'Sollwert bestätigt';
            return this.command(key, p, proposal, true);
        }
        if (c.fault) return c.fault;
        if (!proposal?.valid) return proposal?.reason || plan.reason;
        if (value === null) return 'Frischer Sollwert fehlt';
        if (value !== proposal.base) return `WPM ${value} °C weicht vom Normalwert ab`;
        if (!this.armed() || proposal.previewOnly || proposal.target === proposal.base) return '';
        if (!this.canStart(key, proposal)) return 'Warte auf Rückgabe vor Betriebswechsel';
        if (!plan.budgetReady) return 'Warte auf freies Wärmebudget';
        if (Date.now() < c.blockedUntil) return 'Wiedereinschaltsperre';
        c.confirmed = false;
        return this.command(key, p, proposal, false);
    }

    tick() {
        if (!this.running) this.running = this.update().catch(error =>
            this.adapter.log.error(`Check heat pump setpoints · ${error.message}`)).finally(() => { this.running = null; });
        return this.running;
    }

    async update() {
        const plan = this.plan();
        const p = isgProfile(this.adapter.config.heatPumpIsgInstance);
        const active = this.armed();
        const reservable = p && plan.gridW && CHANNELS.some(key => {
            const c = this.channels[key], proposal = plan.channels[key];
            if (proposal.source !== 'grid' || c.fault || c.recovering) return false;
            return c.claim ? !c.claim.returnAt && c.claim.target === proposal.target
                : Date.now() >= c.blockedUntil && this.sample(p, key).value === proposal.base;
        });
        this.publish('Setpoints.GridReserve_W', active && reservable ? plan.gridW : 0);
        const mode = this.adapter.config.heatPumpSetpointMode;
        const label = mode === 'preview' ? 'Vorschau' : active ? plan.valid ? 'Freigegeben' : 'Gesperrt'
            : mode === 'active' ? 'Schreibfreigabe fehlt' : '';
        const summary = [label, plan.reason];
        if (Number.isFinite(plan.forecast)) summary.push(`${plan.forecast.toFixed(1)} kWh PV erwartet`);
        this.publish('Setpoints.ForecastSurplus_kWh', plan.forecast ?? null);
        for (const key of CHANNELS) {
            const proposal = plan.channels?.[key];
            const prefix = targetName(key);
            const measurement = plan.rooms?.[key];
            if (key.startsWith('HK')) {
                const cooling = plan.rooms?.['KK' + key.slice(2)];
                this.publish(`${prefix}.ColdestRoom_C`, measurement?.coldest ?? null);
                this.publish(`${prefix}.RoomsStatus`, [measurement?.reason, cooling?.reason].filter(Boolean).join(' | '));
            } else if (key.startsWith('KK')) {
                this.publish(`${prefix}.HottestRoom_C`, measurement?.hottest ?? null);
                this.publish(`${prefix}.MaxDewPoint_C`, measurement?.dew ?? null);
            }
            this.publish(`${prefix}.Target_C`, proposal?.target ?? null);
            let result;
            try {
                result = await this.reconcile(key, plan, p);
            } catch (error) {
                const c = this.channels[key];
                result = `Ausgang prüfen · ${error.message}`;
                if (c.fault !== result) this.adapter.log.error(`Heat pump ${key}: output reconciliation failed: ${error.message}`);
                c.fault = result;
            }
            const c = this.channels[key];
            if (c.fault || c.claim && (!active || c.recovering || c.claim.returnAt))
                summary.push(`${key} ${result}`);
            const details = proposal?.valid ? [`${proposal.target} °C`, proposal.reason] : [];
            this.publish(`${prefix}.Status`, [...details, result].filter(Boolean).join(' · '));
        }
        this.publish('Setpoints.Status', summary.filter(Boolean).join(' · '));
        plan.pvOwned = CHANNELS.filter(key => this.channels[key].claim && !this.channels[key].claim.returnAt
            && plan.channels?.[key].source === 'pv' && this.channels[key].claim.target === plan.channels[key].target);
        this.previous = plan;
        const channels = Object.values(this.channels);
        const owned = channels.some(c => c.claim);
        this.publish('OutputOwned', owned);
        this.publish('OutputActive', channels.some(c => c.active));
        if (owned && this.own('System.NoActuation') !== false)
            this.adapter.setCompatState(`${this.adapter.namespace}.System.NoActuation`, false, true);
    }

    async stop() {
        if (this.running) await this.running;
        if (!this.channels.HK1) return;
        await this.tick();
        for (const key of CHANNELS) {
            const claim = this.channels[key].claim;
            if (claim && !claim.returnAt)
                this.adapter.log.warn?.(`Heat pump ${key}: return to ${claim.base} °C unresolved; check WPM locally`);
        }
    }
}

module.exports = {HeatPumpOutput};
