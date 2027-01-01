'use strict';

const MINUTE = 60000;
const DAY = 86400000;
const range = (n, lo, hi) => Number.isFinite(n) && n >= lo && n <= hi;
const directions = ['lowering', 'raising', 'unknown'];
const bounds = room => room.links.some(link => link.type !== 'radiator') ? [240, 720] : [90, 360];
const mean = (prior, value) => {
    const count = Math.min(120, (prior?.count || 0) + 1);
    return {count, value: (prior?.value || 0) + (value - (prior?.value || 0)) / count};
};

// This is a conservative observation guard, not a measured thermal time
// constant. No target, demand, valve or heating output is ever written.
class RoomSetpointTransitions {
    constructor(rooms) {
        this.rooms = new Map(rooms.map(room => [room.key, room]));
        this.last = new Map();
        this.stats = {};
    }

    observe(room, goal, temp, state, now) {
        if (goal === null) return null;
        const prior = this.last.get(room.key);
        const [minimum, maximum] = bounds(room);
        const lc = range(state?.lc, now - maximum * MINUTE, now)
            && range(state?.ts, state.lc, now + 1000) ? state.lc : null;
        let change = prior?.change || null;
        let settledAt = prior?.settledAt ?? null;
        if (prior && prior.targetC !== goal) {
            change = {direction: goal < prior.targetC ? 'lowering' : 'raising',
                fromC: prior.targetC, startedAt: now};
        } else if (lc !== null && (!prior || prior.legacy || lc > prior.seenAt)) {
            // A recent change at startup or a change away and back during a
            // gap could have an unknown previous setpoint. Never invent one.
            change = {direction: 'unknown', fromC: null, startedAt: lc};
        } else if (prior?.legacy && lc === null && range(temp, 5, 40) && Math.abs(temp - goal) > 0.3) {
            // Beta <=26 did not store transition timing. A warm/cold room
            // cannot be certified settled simply because the adapter restarted.
            change = {direction: 'unknown', fromC: null, startedAt: now};
        }
        let result = null;
        if (change) {
            settledAt = null;
            const age = Math.max(0, (now - change.startedAt) / MINUTE);
            const settled = range(temp, 5, 40) && (change.direction === 'lowering' ? temp <= goal + 0.3
                : change.direction === 'raising' ? temp >= goal - 0.3 : Math.abs(temp - goal) <= 0.3);
            if (age >= maximum || (age >= minimum && settled)) {
                change = null; settledAt = now;
            }
            else result = {...change, targetC: goal, ageMinutes: Math.floor(age), minimumMinutes: minimum,
                maximumMinutes: maximum, emitter: minimum === 90 ? 'radiator' : 'floor-or-mixed'};
        }
        this.last.set(room.key, {targetC: goal, seenAt: now, change, settledAt});
        return result;
    }

    settledAt(key) {return this.last.get(key)?.settledAt ?? null;}

    sample(key, transition, mode, band, slope) {
        // Only direction-known, clean cooling with no heat request or
        // warm-up with heat request. Request does not prove heat delivery.
        if (!transition || (transition.direction === 'lowering' ? mode !== 'no-request'
            : transition.direction !== 'raising' || mode === 'no-request' || mode === 'unknown')) return;
        const buckets = this.stats[key] || (this.stats[key] = {});
        const bucket = transition.direction + ':' + mode + ':' + band;
        buckets[bucket] = mean(buckets[bucket], slope);
    }

    save() {return {rooms: Object.fromEntries(this.last), stats: this.stats};}

    restore(data, legacyRooms, savedAt, now) {
        const previous = data?.rooms;
        if (previous && typeof previous === 'object' && !Array.isArray(previous)) {
            for (const [key, room] of this.rooms) {
                const state = previous[key];
                if (!state || !range(state.targetC, 5, 35) || !range(state.seenAt, now - 30 * DAY, now + 1000)) continue;
                let change = null;
                const c = state.change;
                if (c && directions.includes(c.direction) && range(c.startedAt, now - 30 * DAY, state.seenAt)
                    && (c.direction === 'unknown' ? c.fromC === null : range(c.fromC, 5, 35)
                        && (c.direction === 'lowering' ? c.fromC > state.targetC : c.fromC < state.targetC))) {
                    // Preserve expired guards too until the first live sample can
                    // resolve them, without extending them at every restart.
                    change = {direction: c.direction, fromC: c.fromC, startedAt: c.startedAt};
                }
                this.last.set(key, {targetC: state.targetC, seenAt: state.seenAt, change,
                    settledAt: !change && range(state.settledAt, now - 30 * DAY, state.seenAt) ? state.settledAt : null});
                const buckets = data.stats?.[key];
                if (!buckets || typeof buckets !== 'object' || Array.isArray(buckets) || Object.keys(buckets).length > 64) continue;
                const accepted = {};
                for (const [bucket, cell] of Object.entries(buckets)) {
                    const [direction, mode, band, extra] = bucket.split(':');
                    const validMode = direction === 'lowering' ? mode === 'no-request' : direction === 'raising'
                        && ['mixed', ...room.links.map(link => link.circuit)].includes(mode);
                    if (extra !== undefined || !validMode || !/^-?\d+$/.test(band) || !range(Number(band), -35, 40)
                        || Number(band) % 5 || !cell || !Number.isInteger(cell.count) || !range(cell.count, 1, 120)
                        || !range(cell.value, -4, 4)) continue;
                    accepted[bucket] = {count: cell.count, value: cell.value};
                }
                if (Object.keys(accepted).length) this.stats[key] = accepted;
            }
        } else if (Array.isArray(legacyRooms)) {
            for (const room of legacyRooms) if (this.rooms.has(room?.key) && range(room.targetC, 5, 35))
                this.last.set(room.key, {targetC: room.targetC, seenAt: savedAt, change: null, legacy: true});
        }
    }
}

module.exports = {RoomSetpointTransitions};
