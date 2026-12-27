'use strict';

// Only own relative object IDs are accepted; never inspect or modify foreign
// objects. Parent creation is shared across the engine and the extensions.
const parentCaches = new WeakMap();

function cacheFor(adapter) {
    if (!parentCaches.has(adapter)) parentCaches.set(adapter, new Map());
    return parentCaches.get(adapter);
}

function parentsOf(id) {
    const parts = id.split('.');
    if (parts.some(part => !part)) throw new Error(`Invalid own object ID: ${id}`);
    return parts.slice(0, -1).map((_, index) => parts.slice(0, index + 1).join('.'));
}

async function ensureParent(adapter, id) {
    const cache = cacheFor(adapter);
    if (!cache.has(id)) {
        const pending = Promise.resolve().then(() => adapter.setObjectNotExistsAsync(id, {
            type: id === 'info' ? 'channel' : 'folder',
            common: {name: id.split('.').at(-1)}, native: {}
        }));
        cache.set(id, pending);
        pending.catch(() => {
            if (cache.get(id) === pending) cache.delete(id);
        });
    }
    await cache.get(id);
}

async function createOwnObject(adapter, id, object) {
    if (typeof id !== 'string' || id.startsWith(`${adapter.namespace}.`))
        throw new Error('Expected a relative own object ID');
    for (const parent of parentsOf(id)) await ensureParent(adapter, parent);
    await adapter.setObjectNotExistsAsync(id, object);
    if (object.type !== 'state' && !cacheFor(adapter).has(id))
        cacheFor(adapter).set(id, Promise.resolve());
}

// Repair historical objects, including disabled features and old debug data
// that the current configuration may never create again. Existing objects
// (including legacy state parents) must not be overwritten by this repair.
async function repairExistingOwnObjectParents(adapter) {
    const prefix = `${adapter.namespace}.`;
    const result = await adapter.getObjectListAsync({
        startkey: prefix, endkey: `${prefix}\u9999`, include_docs: true
    });
    if (!Array.isArray(result?.rows)) throw new Error('Own object inventory unavailable');
    const ids = result.rows.filter(row => typeof row.id === 'string' && row.id.startsWith(prefix))
        .map(row => row.id.slice(prefix.length)).filter(id => id && !id.split('.').some(part => !part));
    const existing = new Set(ids);
    const missing = new Set();
    const cache = cacheFor(adapter);
    for (const id of ids) {
        for (const parent of parentsOf(id)) {
            if (existing.has(parent)) {
                if (!cache.has(parent)) cache.set(parent, Promise.resolve());
            } else missing.add(parent);
        }
    }
    for (const id of [...missing].sort((a, b) => a.split('.').length - b.split('.').length || a.localeCompare(b))) {
        if (adapter.unloading) return;
        await ensureParent(adapter, id);
    }
}

module.exports = {createOwnObject, repairExistingOwnObjectParents};
