'use strict';

// Only own relative object IDs are accepted; never inspect or modify foreign
// objects. Parent creation is shared across the engine and the extensions.
const parentCaches = new WeakMap();
const ownInventories = new WeakMap();
const generatedNames = new WeakMap();

function namesFor(adapter) {
    if (!generatedNames.has(adapter)) generatedNames.set(adapter, new Map());
    return generatedNames.get(adapter);
}

async function repairGeneratedName(adapter, id, existing, generated) {
    if (adapter.unloading || existing?.type !== 'state' || !generated
        || typeof existing.common?.name !== 'string' || existing.common.name !== generated.original
        || typeof adapter.extendObjectAsync !== 'function') return;
    try {
        await adapter.extendObjectAsync(id, {common: {name: generated.translated}});
        existing.common = {...existing.common, name: generated.translated};
    } catch (error) {
        // Cosmetic metadata failure must not block initial state reads or control.
        adapter.log?.warn?.(`Cannot migrate generated name of ${id}: ${error.message}`);
    }
}


// Keep state IDs and values stable; only repair roles that contradict ioBroker's
// published role attributes. Never replace the complete common object.
function normalizedStateRole(id, common) {
    const role = common.role;
    if (role === 'indicator.reachable' || role === 'indicator.connected' && id !== 'info.connection') return 'indicator';
    if (!/^value(?:\.|$)/.test(role || '')) return role;
    if (common.type === 'string') return 'text';
    if (common.type === 'number' && common.write === true) {
        if (role === 'value.temperature') return 'level.temperature';
        if (role === 'value.current') return 'level.current';
        if (role === 'value.voltage') return 'level.voltage';
        return 'level';
    }
    if (common.type === 'number' && common.unit === 'W'
        && ['value.power.consumption', 'value.power.production'].includes(role)) return 'value.power';
    return role;
}

// Command buttons are write-only in the public ioBroker role contract. This
// is object metadata only: stored values, ACKs and command handlers stay intact.
function stateMetadataPatch(id, common) {
    const patch = {};
    const role = normalizedStateRole(id, common);
    if (role !== common.role) patch.role = role;
    if (role === 'button' && common.type === 'boolean' && common.write === true
        && common.read !== false) patch.read = false;
    return patch;
}

function localizedStateName(id, name) {
    if (typeof name !== 'string' || name === id || name === id.split('.').at(-1)) return name;
    const english = id.split('.').slice(-2).join(' ').replaceAll('_', ' ')
        .replace(/([a-z0-9])([A-Z])/g, '$1 $2');
    return {en: english, de: name};
}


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

async function createOwnObject(adapter, id, object, {localizeName = false} = {}) {
    if (typeof id !== 'string' || id.startsWith(`${adapter.namespace}.`))
        throw new Error('Expected a relative own object ID');
    for (const parent of parentsOf(id)) await ensureParent(adapter, parent);
    let definition = object;
    if (object.type === 'state' && object.common) {
        const patch = stateMetadataPatch(id, object.common);
        const name = localizeName ? localizedStateName(id, object.common.name) : object.common.name;
        if (Object.keys(patch).length || name !== object.common.name)
            definition = {...object, common: {...object.common, ...patch, name}};
        // Record generated defaults even if the startup inventory is still loading.
        // On either ordering the repair compares the old exact generated name.
        if (localizeName && name !== object.common.name) {
            const generated = {original: object.common.name, translated: name};
            namesFor(adapter).set(id, generated);
            await repairGeneratedName(adapter, id, ownInventories.get(adapter)?.get(id), generated);
        }
    }
    await adapter.setObjectNotExistsAsync(id, definition);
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
    const inventory = new Map(result.rows.filter(row => typeof row.id === 'string' && row.id.startsWith(prefix))
        .map(row => [row.id.slice(prefix.length), row.doc || row.value]));
    ownInventories.set(adapter, inventory);
    if (typeof adapter.extendObjectAsync === 'function') {
        for (const [id, object] of inventory) {
            if (adapter.unloading) return;
            if (object?.type !== 'state' || !object.common) continue;
            const patch = stateMetadataPatch(id, object.common);
            if (Object.keys(patch).length) {
                try { await adapter.extendObjectAsync(id, {common: patch}); }
                catch (error) { adapter.log?.warn?.(`Cannot migrate state metadata of ${id}: ${error.message}`); }
            }
            await repairGeneratedName(adapter, id, object, namesFor(adapter).get(id));
        }
    }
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

module.exports = {createOwnObject, repairExistingOwnObjectParents, normalizedStateRole, localizedStateName};
