'use strict';

// Independent of regulation: only a persistent, bound diagnostic SQL fence.
const WARN_AFTER_MS = 15 * 60000;
const RESTART_AFTER_MS = 30 * 60000;
const RESTART_COOLDOWN_MS = 6 * 60 * 60000;
const sqlInstance = value => typeof value === 'string' && /^sql\.\d{1,6}$/.test(value);
const good = state => state?.ack === true && (state.q === undefined || state.q === 0);

function runningGeneration({alive, connection, uptime}, now) {
    return good(alive) && alive.val === true && Number.isSafeInteger(alive.lc) && alive.lc >= 0
        && Number.isFinite(alive.ts) && now >= alive.ts && now - alive.ts <= 30000
        && good(connection) && connection.val === true && connection.ts >= alive.lc
        && good(uptime) && Number.isFinite(uptime.val) && uptime.val >= 60
        && Number.isFinite(uptime.ts) && now >= uptime.ts && now - uptime.ts <= 30000
        && Math.abs(uptime.ts - uptime.val * 1000 - alive.lc) <= 30000;
}

function dedicatedMySql(object) {
    return object?.type === 'instance' && object.common?.enabled === true
        && object.common.mode === 'daemon' && object.common.runAsCompactMode !== true
        && object.native?.dbtype === 'mysql';
}

function autoRestartEligible(states, original, instance, now) {
    return sqlInstance(instance) && original?.instance === instance
        && states?.restartEligible === true && runningGeneration(states, now)
        // Do not restart an already newer generation that is starting or
        // whose termination evidence has not yet been established.
        && states.alive.lc <= original.beganAt;
}
module.exports = {WARN_AFTER_MS, RESTART_AFTER_MS, RESTART_COOLDOWN_MS, sqlInstance, dedicatedMySql,
    runningGeneration, autoRestartEligible};
