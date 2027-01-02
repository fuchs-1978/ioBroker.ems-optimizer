'use strict';

// Bounded diagnostic/shutdown deadlines must survive ordinary adapter timer cleanup.
const deadlineTimers = require('node:timers');

const {randomUUID} = require('node:crypto');
const {WARN_AFTER_MS, RESTART_AFTER_MS, RESTART_COOLDOWN_MS, sqlInstance, dedicatedMySql,
    autoRestartEligible} = require('./sql-restart-policy');
const GRANTS = 'SHOW GRANTS';
const QUIET = "SELECT ID, COMMAND FROM INFORMATION_SCHEMA.PROCESSLIST WHERE ID <> CONNECTION_ID() AND COMMAND <> 'Sleep' LIMIT 129";

function restarted(states, query, now) {
    const {alive, kill, connection, uptime} = states;
    const good = state => state?.ack === true && (state.q === undefined || state.q === 0);
    return good(alive) && alive.val === true && Number.isFinite(alive.ts) && now - alive.ts >= 0
        && now - alive.ts <= 30000 && Number.isFinite(alive.lc) && alive.lc > query.beganAt
        && good(kill) && Number.isInteger(kill.val) && kill.val > 0
        && kill.ts > query.beganAt && kill.ts < alive.lc
        && good(uptime) && Number.isFinite(uptime.val) && uptime.val >= 60
        && Number.isFinite(uptime.ts) && now - uptime.ts >= 0 && now - uptime.ts <= 30000
        && Math.abs(uptime.ts - uptime.val * 1000 - alive.lc) <= 30000
        && good(connection) && connection.val === true && connection.ts >= alive.lc;
}

// Publish a bounded recommendation in our own namespace only. The operator
// decides whether to restart the SQL adapter; EMS never changes its objects.
async function requestAutomaticSqlRestart(adapter, journal, delivery, reservation, now = Date.now) {
    const {instance, verificationId, generation} = reservation;
    const configured = () => !adapter.unloading && adapter.config.recorderSqlAutoRestartEnabled === true
        && String(adapter.config.historyInstance || '').trim() === instance
        && adapter.getCachedState(`${adapter.namespace}.History.Building`)?.val === false;
    if (!sqlInstance(instance) || !configured()) throw new Error('automatic SQL restart no longer enabled/configured');
    const id = `system.adapter.${instance}`;
    const [object, alive, connection, uptime] = await Promise.all([
        adapter.getForeignObjectAsync(id), adapter.getForeignStateAsync(`${id}.alive`),
        adapter.getForeignStateAsync(`${instance}.info.connection`), adapter.getForeignStateAsync(`${id}.uptime`)]);
    const health = journal.health({details: false}), original = health.sqlVerificationQuery;
    if (!configured() || !health.sqlVerificationPending || health.sqlVerificationUnknown || health.sqlRecoveryInspection
        || original?.verificationId !== verificationId || health.lastSqlAutoRestart?.verificationId !== verificationId
        || health.lastSqlAutoRestart?.instance !== instance || health.lastSqlAutoRestart?.generation !== generation
        || health.lastSqlAutoRestart?.at !== reservation.at
        || delivery.backendBlocked !== true || delivery.stopped || alive?.lc !== generation
        || !autoRestartEligible({alive, connection, uptime, restartEligible: dedicatedMySql(object)}, original, instance, now()))
        throw new Error('SQL restart eligibility, generation or fence changed; intervention not issued');
    // Flag first; the JSON is the final publication marker. No foreign writes.
    await adapter.setCompatState(`${adapter.namespace}.Diagnostics.SQLRestartRecommended`, true, true);
    if (!configured()) throw new Error('SQL restart recommendation no longer enabled/configured');
    await adapter.setCompatState(`${adapter.namespace}.Diagnostics.SQLRestartRequest_JSON`,
        JSON.stringify({schema: 1, instance, verificationId, generation, at: reservation.at, beganAt: original.beganAt}), true);
}

class SqlVerificationRecovery {
    constructor({journal, delivery, query, states, instance = null, autoRestartEnabled = () => false,
        restart = null, warn = () => {}, now = () => Date.now(), timeoutMs = 10000} = {}) {
        Object.assign(this, {journal, delivery, query, states, instance, autoRestartEnabled, restart, warn, now, timeoutMs});
        this.warnedFence = null; this.warnedFailureFence = null;
        this.busy = false; this.lastAt = null; this.attempts = new Map();
        this.status = {state: 'idle', reason: 'No recovery inspection issued'};
    }

    async inspect(original, sql) {
        const id = `recovery-inspection:${randomUUID()}`, at = this.now();
        await this.journal.beginRecoveryInspection(original.verificationId,
            {verificationId: id, start: at, end: at, limit: 129, beganAt: at});
        let timer;
        const operation = Promise.resolve().then(() => this.query(sql)).then(async response => {
            if (response?.backendRequestIssued === false && response.localNotIssuedEvidence) {
                await this.journal.completeRecoveryInspection(id);
                throw new Error('Recovery inspection was locally never issued');
            }
            if (response?.backendCompletionObserved !== true)
                throw new Error('Recovery inspection backend completion unknown');
            await this.journal.completeRecoveryInspection(id);
            if (response.error) throw new Error('Recovery inspection returned a database error');
            if (!Array.isArray(response.result) || response.result.length > 129
                || Buffer.byteLength(JSON.stringify(response.result)) > 65536)
                throw new Error('Recovery inspection response is not bounded valid rows');
            return response.result;
        });
        // A late actual callback clears only its own inspection fence. It does
        // not free the original history fence or certify any stored record.
        try {
            return await Promise.race([operation, new Promise((resolve, reject) => {
                timer = deadlineTimers.setTimeout(() => reject(new Error('Recovery inspection deadline; original and inspection remain unknown')), this.timeoutMs);
            })]);
        } finally {deadlineTimers.clearTimeout(timer);}
    }

    async considerAutomaticRestart(original, before, health) {
        const at = this.now(), age = at - original.beganAt;
        const manual = {state: 'blocked', reason: 'No observed later SQL process termination/restart and stable connection',
            action: 'Restart the SQL adapter once manually; restarting EMS alone is insufficient. Read-only verification follows; storage coverage remains unknown until each original is proved.'};
        if (age >= WARN_AFTER_MS && this.warnedFence !== original.verificationId) {
            this.warnedFence = original.verificationId;
            this.warn('Recorder SQL verification blocked for at least 15 minutes; retained originals are protected, SQL coverage unknown.');
        }
        if (this.autoRestartEnabled() !== true || typeof this.restart !== 'function') return manual;
        const last = health.lastSqlAutoRestart;
        if (last?.verificationId === original.verificationId) return {...manual,
            state: at - last.at < 120000 ? 'restart-requested' : 'blocked',
            reason: 'One restart recommendation already reserved for this fence; wait for observed termination/start or intervene manually',
            restartRequestedAt: last.at};
        if (age < RESTART_AFTER_MS) return {...manual, reason: 'SQL restart recommendation waiting for 30-minute persistent fence',
            restartEligibleAt: original.beganAt + RESTART_AFTER_MS};
        if (last && at - last.at < RESTART_COOLDOWN_MS) return {...manual,
            reason: 'SQL restart recommendation cooling down; no further recommendation', retryAt: last.at + RESTART_COOLDOWN_MS};
        if (this.delivery.backendBlocked !== true || this.delivery.stopped
            || !autoRestartEligible(before, original, this.instance, at)) return {...manual,
            reason: 'SQL restart recommendation requires an exact bound fence and the same healthy enabled dedicated MySQL generation'};
        const reservation = {verificationId: original.verificationId, instance: this.instance, at, generation: before.alive.lc};
        // Durable single attempt, even if the request times out or the EMS is
        // restarted. Reservation is not a backend completion/SQL storage proof.
        await this.journal.reserveSqlAutoRestart(reservation);
        let timer;
        try {
            await Promise.race([this.restart(reservation), new Promise((resolve, reject) => {
                timer = deadlineTimers.setTimeout(() => reject(new Error('SQL restart recommendation publication deadline; outcome unknown')), this.timeoutMs);
            })]);
            this.warn('Recorder: SQL adapter restart recommended; EMS does not restart other adapters. Waiting for observed backend completion and exact original proofs.');
            return {state: 'restart-requested', restartRequestedAt: at,
                reason: 'SQL restart recommended; no restart performed by EMS; original fence and all unconfirmed originals retained'};
        } catch (error) {
            this.warn('Recorder: SQL restart recommendation publication failed; no additional recommendation for this fence.');
            return {...manual, reason: String(error.message).slice(0, 300), restartRequestedAt: at};
        } finally {deadlineTimers.clearTimeout(timer);}
    }

    async tick() {
        if (this.busy || this.lastAt !== null && this.now() - this.lastAt < 60000) return this.status;
        const health = this.journal.health(), original = health.sqlVerificationQuery;
        if (!health.sqlVerificationPending) {
            this.warnedFence = null; this.warnedFailureFence = null;
            return this.status = {state: 'idle', reason: 'No unresolved history request'};
        }
        const attempt = health.lastSqlAutoRestart;
        if (original && attempt?.verificationId === original.verificationId && this.now() - attempt.at >= 180000
            && this.warnedFailureFence !== original.verificationId) {
            this.warnedFailureFence = original.verificationId;
            this.warn('Recorder: original fence remains three minutes after the restart recommendation; manual inspection may be required. No repeat.');
        }
        if (!original || health.sqlVerificationUnknown || health.sqlRecoveryInspection)
            return this.status = {state: 'blocked', reason: 'Original or recovery inspection completion unknown'};
        if (original.instance !== undefined && original.instance !== this.instance)
            return this.status = {state: 'blocked', reason: 'Original SQL instance differs from configured instance; intervention required'};
        this.busy = true;
        try {
            const before = await this.states();
            if (!restarted(before, original, this.now()) || this.now() - before.alive.lc < 60000)
                return this.status = await this.considerAutomaticRestart(original, before, health);
            // Ordinary concurrent DB writes must not exhaust recovery forever.
            // Keep a bounded three-attempt burst, then cool down for 15 minutes.
            // A new observed SQL generation gets its own bounded burst.
            let attempts = this.attempts.get(original.verificationId);
            if (!attempts || attempts.generation !== before.alive.lc
                || this.now() - attempts.at >= 15 * 60000)
                attempts = {count: 0, at: this.now(), generation: before.alive.lc};
            if (attempts.count >= 3) return this.status = {state: 'blocked',
                reason: 'Bounded recovery inspection cooling down; original fence retained',
                retryAt: attempts.at + 15 * 60000};
            this.lastAt = this.now(); this.attempts.set(original.verificationId,
                {...attempts, count: attempts.count + 1});
            if (this.attempts.size > 16) this.attempts.delete(this.attempts.keys().next().value);
            const grants = await this.inspect(original, GRANTS);
            const globalProcess = grants.some(row => Object.values(row).some(value => typeof value === 'string'
                && /GRANT\s+(?:ALL PRIVILEGES|[^;]*\bPROCESS\b[^;]*)\s+ON\s+\*\.\*\s+TO\b/i.test(value.replaceAll('`', ''))));
            if (!globalProcess) return this.status = {state: 'blocked', reason: 'Global PROCESS visibility not proved; no privileges changed'};
            const active = await this.inspect(original, QUIET);
            if (active.length) return this.status = {state: 'blocked', reason: 'Other active database work observed; no history retry'};
            const after = await this.states();
            if (!restarted(after, original, this.now()) || after.alive.lc !== before.alive.lc
                || this.journal.health().sqlVerificationQuery?.verificationId !== original.verificationId)
                return this.status = {state: 'blocked', reason: 'SQL generation or original identity changed during inspection'};
            await this.delivery.recoverBackend({kind: 'observed-backend-completion',
                verificationId: original.verificationId,
                evidence: 'Observed old SQL adapter termination and newer live generation; fresh globally visible processlist has no other active database work'});
            return this.status = {state: 'recovered', at: this.now(), reason: 'Orphan request ended; storage coverage still unknown, ordinary bounded verification resumes'};
        } catch (error) {
            return this.status = {state: 'blocked', reason: String(error.message).slice(0, 300)};
        } finally {this.busy = false;}
    }
}

module.exports = {SqlVerificationRecovery, requestAutomaticSqlRestart, restarted, GRANTS, QUIET};
