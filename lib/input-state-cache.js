'use strict';

// Admission order is local evidence, never a replacement measurement time.
// Invalid samples invalidate consumers, but cannot poison the ts watermark.
class InputStateCache {
    constructor(cache, {now = Date.now, log = () => {}} = {}) {
        this.cache = cache;
        this.now = now;
        this.log = log;
        this.entries = new Map();
        this.revision = 0;
        this.rejected = 0;
        this.invalid = 0;
        this.lastRejection = null;
        this.lastLogAt = null;
    }
    beginRead() { return this.revision; }

    getReceipt(id) {
        const entry = this.entries.get(id);
        // Diagnostics may keep this observation across an asynchronous direct read.
        return entry && entry.receivedAt !== null ? {receivedAt: entry.receivedAt, via: entry.via} : null;
    }

    accept(id, state, via = 'stateChange', readRevision = null, command = false) {
        const now = this.now(), prior = this.entries.get(id);
        const ts = state?.ts;
        const validTs = typeof ts === 'number' && Number.isFinite(ts) && ts > 0 && ts <= now + 1000;
        const cachedTs = prior ? null : this.cache.get(id)?.ts;
        const watermark = prior ? prior.watermark : (
            typeof cachedTs === 'number' && Number.isFinite(cachedTs) && cachedTs > 0 && cachedTs <= now + 1000 ? cachedTs : 0);
        const reason = readRevision !== null && (prior?.revision || 0) > readRevision
            ? 'read-superseded-by-event' : !command && validTs && ts < watermark ? 'older-source-timestamp' : null;
        if (reason) {
            this.rejected++;
            this.lastRejection = {id: id.slice(0, 512), reason, sourceTs: Number.isFinite(ts) ? ts : null, watermark, observedAt: now, via};
            // One global rate limit, no unbounded per-ID logging map.
            if (this.lastLogAt === null || now - this.lastLogAt >= 60000) {
                this.lastLogAt = now;
                this.log(`Input cache: discarded ${reason} for ${id.slice(0, 512)}; ts=${ts}; watermark=${watermark}; discarded total=${this.rejected}`);
            }
            return false;
        }
        if (state && !validTs) this.invalid++;
        const entry = prior || {revision: 0, watermark, receivedAt: null, via: null};
        if (!prior) this.entries.set(id, entry);
        entry.revision = ++this.revision;
        if (validTs) entry.watermark = Math.max(watermark, ts);
        entry.receivedAt = state ? now : null;
        entry.via = state ? via : null;
        if (state) this.cache.set(id, {...state});
        else this.cache.delete(id);
        return true;
    }
    report() {
        return {rejected: this.rejected, invalidTimestamps: this.invalid, lastRejection: this.lastRejection};
    }
}
module.exports = {InputStateCache};
