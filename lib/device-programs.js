'use strict';

const {createOwnObject} = require('./own-object-hierarchy');

const {createHash} = require('node:crypto');
const {adapterTimers} = require('./adapter-timers');
const {meanProgramWatts, programEnd, programIdentity, programProfileId, programHistoryId} = require('./appliance-load');
const SLOT = 15 * 60000;
const START_RETRY_MS = 15 * 60000;
const START_FINAL_CHECK_MS = 5 * 60000;

function parse(value) {
    try { return JSON.parse(value); } catch { return null; }
}

function usableProfile(profile) {
    return Array.isArray(profile) && profile.length > 0 && profile.length <= 96
        && profile.every(w => Number.isFinite(w) && w >= 0) && profile.some(w => w > 0);
}

function planProgram(profile, grid, prices, now, latest, reservations = [], latestStart = Infinity) {
    if (!usableProfile(profile)) return null;
    // The grid embeds the appliance watts of that exact plan generation. Replace
    // them with the current reservations at their precise program boundaries.
    const gridByTime = new Map(grid.map(({timestamp, valueW, applianceW = 0}) =>
        [timestamp, Number.isFinite(valueW) && Number.isFinite(applianceW) && applianceW >= 0 ? valueW - applianceW : null]));
    const priceByTime = new Map(prices.filter(slot => slot.valid).map(slot => [slot.timestamp, slot.value_ct_kWh]));
    function cost(start) {
        let euros = 0;
        for (let i = 0; i < profile.length; i++) {
            let at = start + i * SLOT;
            const end = at + SLOT;
            while (at < end) {
                const slot = Math.floor(at / SLOT) * SLOT;
                let until = Math.min(slot + SLOT, end);
                const baseline = gridByTime.get(slot), price = priceByTime.get(slot);
                if (!Number.isFinite(baseline) || !Number.isFinite(price)) return null;
                let gridW = baseline;
                for (const run of reservations) {
                    if (at >= programEnd(run)) continue;
                    const index = Math.floor((at - run.start) / SLOT);
                    if (index < 0) until = Math.min(until, run.start);
                    else {
                        gridW += run.watts[index] ?? run.tailW;
                        until = Math.min(until, programEnd(run), run.start + (index + 1) * SLOT);
                    }
                }
                const incremental = Math.max(0, gridW + profile[i]) - Math.max(0, gridW);
                euros += incremental * (until - at) * price / 360000000000;
                at = until;
            }
        }
        return euros;
    }
    const immediate = cost(now);
    const duration = profile.length * SLOT;
    let selected = null;
    const starts = new Set([now, ...(Number.isFinite(latestStart) ? [latestStart] : []), ...gridByTime.keys()]);
    for (const run of reservations) {
        const end = programEnd(run);
        for (let i = 0; i < run.watts.length && run.start + i * SLOT < end; i++) starts.add(run.start + i * SLOT);
        starts.add(Math.min(run.start + run.watts.length * SLOT, end));
        starts.add(end);
    }
    for (const start of [...starts].filter(at => at >= now).sort((a, b) => a - b)) {
        if (start > latestStart || start + duration > latest) continue;
        const euros = cost(start);
        if (euros !== null && (!selected || euros < selected.estimatedGridCost_EUR - 0.000001)) {
            selected = {plannedStartAt: start, expectedEndAt: start + duration, estimatedGridCost_EUR: euros};
        }
    }
    return selected && {...selected, estimatedImmediateGridCost_EUR: immediate,
        estimatedSavings_EUR: immediate === null ? null : immediate - selected.estimatedGridCost_EUR};
}

function powerInWatts(value, unit) {
    if (!Number.isFinite(value)) return null;
    switch (unit) {
        case "mW": return value / 1000;
        case "kW": return value * 1000;
        case "W": case undefined: case "": return value;
        default: return null;
    }
}

function remainingTimeSource(row) {
    if (row.remainingTimeObject) return row.remainingTimeObject;
    const status = row.statusObject || '';
    if (/^electrolux-aeg\.\d+\..+\.status\.properties\.reported\.applianceState$/.test(status))
        return status.replace(/applianceState$/, 'timeToEnd');
    if (/^homeconnect\.\d+\..+\.status\.BSH_Common_Status_OperationState$/.test(status))
        return status.replace(/status\.BSH_Common_Status_OperationState$/, 'programs.active.options.BSH_Common_Option_RemainingProgramTime');
    return null;
}

// Keep a one-minute moving average of distinct plug readings from this run.
// The appliance and the plug report independently of the 15-second scheduler.
function recentProgramPower(previous, power, watts, start, now) {
    const fresh = at => Number.isSafeInteger(at) && at >= start && at <= now && now - at <= 5 * 60000;
    const prior = fresh(previous?.at) && Number.isFinite(previous.watts) && previous.watts >= 0 ? previous : null;
    if (!fresh(power?.ts) || !Number.isFinite(watts) || watts < 0 || prior && power.ts <= prior.at) return prior;
    const weight = prior ? 1 - Math.exp(-(power.ts - prior.at) / 60000) : 1;
    return {at: power.ts, watts: prior ? prior.watts + weight * (watts - prior.watts) : watts};
}

function runningReservation(start, watts, program, remaining, averageW, now) {
    const hasProfile = usableProfile(watts);
    const run = {kind: 'running', start, watts: hasProfile ? watts : [], program};
    // Anchor the countdown to the change in the appliance, including across a restart.
    const at = remaining?.lc || remaining?.ts;
    const seconds = remaining?.val;
    const end = at + seconds * 1000;
    if (Number.isSafeInteger(at) && at >= start && at <= now && remaining.ts <= now
        && Number.isFinite(seconds) && seconds > 0 && end > now && end <= start + 96 * SLOT) {
        if (hasProfile && end <= programEnd(run)) return {...run, end};
        const tailW = averageW ?? (hasProfile ? watts.reduce((sum, w) => sum + w, 0) / watts.length : null);
        if (Number.isFinite(tailW) && tailW >= 0) return {...run, end, tailW: Math.round(tailW)};
    }
    return hasProfile ? run : null;
}

function learnProfile(rows, start, end, unit) {
    const duration = end - start;
    if (!Array.isArray(rows) || rows.responseLength >= 10000 || duration <= 0 || duration > 96 * SLOT) return null;
    const points = new Map();
    for (const sample of rows) {
        if (!Number.isFinite(sample.ts) || sample.ts > end || sample.i === true) continue;
        const value = Number.isFinite(sample.val) && sample.val >= 0 && !sample.q ? powerInWatts(sample.val, unit) : null;
        points.set(sample.ts, points.has(sample.ts) && points.get(sample.ts) !== value ? null : value);
    }
    const sorted = [...points].sort(([a], [b]) => a - b);
    const watts = Array(Math.ceil(duration / SLOT)).fill(0);
    const first = Math.floor(start / SLOT) * SLOT;
    const gridWatts = Array(Math.ceil((end - first) / SLOT)).fill(0);
    let covered = 0, integral = 0;
    for (const [index, [ts, power]] of sorted.entries()) {
        if (power === null) continue;
        let at = Math.max(ts, start);
        const limit = Math.min(end, sorted[index + 1]?.[0] ?? end, ts + (rows.maxGapMs ?? 95000));
        while (at < limit) {
            const bucket = Math.floor((at - start) / SLOT);
            const quarter = Math.floor((at - first) / SLOT);
            const stop = Math.min(limit, start + (bucket + 1) * SLOT, first + (quarter + 1) * SLOT);
            const elapsed = stop - at;
            covered += elapsed;
            integral += elapsed * power;
            watts[bucket] += elapsed * power / SLOT;
            gridWatts[quarter] += elapsed * power / SLOT;
            at = stop;
        }
    }
    if (covered !== duration || integral <= 0) return null;
    return {watts, gridWatts, durationMs: duration, energyKWh: integral / 3600000000};
}

function typicalProfile(runs) {
    const middle = values => values.sort((a, b) => a - b)[Math.floor(values.length / 2)];
    const durationMs = middle(runs.map(run => run.durationMs));
    return {durationMs, energyKWh: middle(runs.map(run => run.energyKWh)),
        watts: Array.from({length: Math.ceil(durationMs / SLOT)}, (_, i) => middle(runs.map(run => run.watts[i] ?? 0)))};
}

function programAnnouncement(name, plan, release, program, now) {
    const {plannedStartAt, estimatedSavings_EUR} = plan;
    const clock = new Intl.DateTimeFormat('de-DE', {timeZone: 'Europe/Berlin', hour: 'numeric', minute: '2-digit'});
    const date = new Intl.DateTimeFormat('de-DE', {timeZone: 'Europe/Berlin', dateStyle: 'short'});
    const start = plannedStartAt <= now ? 'jetzt' :
        `${date.format(plannedStartAt) === date.format(now) ? 'heute' : 'am ' + date.format(plannedStartAt)} um ${clock.format(plannedStartAt)} Uhr`;
    let text = `Optimierter Start für ${name || 'das Haushaltsgerät'}. Geplanter Start: ${start}.`;
    if (Number.isFinite(estimatedSavings_EUR)) {
        const cents = Math.round(estimatedSavings_EUR * 100);
        const amount = Math.abs(cents);
        text += cents > 0 ? ` Gegenüber einem Sofortstart sparst du voraussichtlich ${amount} Cent.`
            : cents < 0 ? ` Gegenüber einem Sofortstart kostet der Lauf voraussichtlich ${amount} Cent mehr.`
                : ' Die geschätzten Stromkosten sind ungefähr gleich.';
    }
    return {
        id: createHash('sha256').update(JSON.stringify([release, program])).digest('hex'),
        text
    };
}

function deadline(value, now) {
    if (!value) return now + 48 * 60 * 60000;
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) return 0;
    const next = new Date(now);
    const [hours, minutes] = value.split(':').map(Number);
    next.setHours(hours, minutes, 0, 0);
    if (+next <= now) next.setDate(next.getDate() + 1);
    return +next;
}

function coordinatePrograms(entries, forecast) {
    if (!forecast) return;
    const reservations = [];
    const unknown = [];
    for (const {id, current} of entries) {
        if (current.reservation && programEnd(current.reservation) > forecast.now) {
            reservations.push(current.reservation);
        } else if (current.running) {
            unknown.push(current.name || id);
        }
    }
    // Real loads have priority. Waiting observation rows share the remaining capacity in a preview.
    const waiting = entries.filter(({current, release}) => current.ready && current.released && !current.running
        && !current.reservation && current.attemptedRelease !== release && current.runningRelease !== release);
    for (const {current, watts} of waiting) {
        if (unknown.length) {
            current.waitingForRunningProfile = unknown;
            continue;
        }
        // Leave one scheduler interval before the hard edge so a final off-grid optimum can actually dispatch.
        const startLimit = current.startByAt > forecast.now
            ? Math.max(forecast.now, current.startByAt - 15000) : current.startByAt ?? Infinity;
        const plan = planProgram(watts, forecast.grid, forecast.prices, forecast.now, current.finishByAt, reservations, startLimit);
        if (plan) {
            current.plan = {...plan, forecastUpdatedAt: forecast.updated};
            reservations.push({start: plan.plannedStartAt, watts});
        }
    }
}

function expectedRun({current, watts}) {
    return current.reservation || (current.plan && usableProfile(watts)
        ? {start: current.plan.plannedStartAt, watts} : null);
}

function scheduledRun(entry, writesEnabled) {
    return Boolean(entry.current.reservation) || entry.automatic && writesEnabled;
}

function applianceForecast(entries, forecast, now, writesEnabled = true) {
    const start = Math.floor(now / SLOT) * SLOT;
    const devices = entries.map(entry => {
        const {id, current} = entry;
        const run = expectedRun(entry);
        if (!run) return null;
        const scheduled = scheduledRun(entry, writesEnabled);
        const series = Array.from({length: 192}, (_, i) => {
            const timestamp = start + i * SLOT;
            const valueW = meanProgramWatts(run, timestamp, timestamp + SLOT);
            return {timestamp, valueW, energy_kWh: valueW / 4000};
        });
        return {id, deviceKey: createHash('sha256').update(current.identity || id).digest('hex').slice(0, 32),
            name: current.name || id, program: current.reservation?.program ?? current.program,
            mode: current.mode, scheduled, status: current.reservation?.kind || 'planned',
            profileSource: current.profileSource || null, profileSamples: current.profileSamples || 0,
            gridPhase: current.gridPhase || 0, startAt: run.start, endAt: programEnd(run),
            startByAt: current.startByAt ?? null, series};
    }).filter(Boolean);
    const scheduledDevices = devices.filter(device => device.scheduled);
    const series = Array.from({length: 192}, (_, i) => {
        const valueW = scheduledDevices.reduce((sum, device) => sum + device.series[i].valueW, 0);
        return {timestamp: start + i * SLOT, valueW, energy_kWh: valueW / 4000};
    });
    return {schemaVersion: 1, updatedAt: now, forecastUpdatedAt: forecast?.updated ?? null,
        valid: Boolean(forecast), slotMinutes: 15,
        unresolvedDevices: entries.filter(({current}) => current.running && (!current.reservation
            || programEnd(current.reservation) <= now))
            .map(({id, current}) => ({id, name: current.name || id, reason: 'missing or exhausted running profile'})),
        devices, series};
}

const PROGRAM_CHANNEL = /^Devices\.Programs\.\d+$/;
const PROGRAM_STATUS = /\.Programs\.\d+(?:\.Status_JSON)?$/;

function statusId(id) { return PROGRAM_CHANNEL.test(id) ? `${id}.Status_JSON` : id; }

// Keep the announcement address and the logical forecast device ID stable.
// Copy the retained JSON (including start intent, reservations and observation
// time) before replacing the old leaf object. Never delete descendants.
async function prepareProgramObjects(adapter, rows, active) {
    const prefix = `${adapter.namespace}.Devices.Programs.`;
    const inventory = await adapter.getObjectViewAsync('system', 'state', {
        startkey: prefix, endkey: `${prefix}\u9999`, include_docs: true
    });
    if (!Array.isArray(inventory?.rows)) throw new Error('Appliance program object inventory unavailable');
    const legacy = new Map(inventory.rows
        .filter(row => typeof row.id === 'string' && row.id.startsWith(prefix))
        .map(row => [row.id.slice(adapter.namespace.length + 1), row.value])
        .filter(([id]) => PROGRAM_CHANNEL.test(id)));
    const channels = new Set([...legacy.keys(), ...(active ? rows.map((_, index) =>
        `Devices.Programs.${index + 1}`) : [])]);
    if (!channels.size || adapter.unloading) return;
    await createOwnObject(adapter, 'Devices.Programs', {
        type: 'channel', common: {name: 'Appliance programs'}, native: {}
    });
    for (const id of channels) {
        if (adapter.unloading) return;
        const index = Number(id.split('.').at(-1)) - 1;
        const channel = {type: 'channel', common: {
            name: rows[index]?.name || `Appliance ${index + 1}`
        }, native: {}};
        if (!legacy.has(id)) {
            await createOwnObject(adapter, id, channel);
            continue;
        }
        const oldObject = legacy.get(id);
        if (oldObject?.type !== 'state' || oldObject.common?.type !== 'string'
            || oldObject.common?.role !== 'json' || oldObject.common?.write !== false)
            throw new Error(`Unexpected legacy appliance status object: ${id}`);
        // A legacy state with custom history/visualization settings must not be
        // replaced automatically: the old history key cannot be migrated safely.
        if (oldObject.common.custom && Object.keys(oldObject.common.custom).length)
            throw new Error(`Manual appliance status migration required for ${id}: existing user custom settings are preserved`);
        const old = await adapter.getStateAsync(id);
        const target = statusId(id);
        const retained = await adapter.getStateAsync(target);
        await createOwnObject(adapter, target, {
            type: 'state', common: {...oldObject.common}, native: {...oldObject.native}
        });
        // An interrupted migration or a reinstall must not overwrite newer
        // persisted status. Preserve the old sample time when copying.
        if (old?.val != null && typeof old.val !== 'string')
            throw new Error(`Unexpected legacy appliance status value: ${id}`);
        if (typeof old?.val === 'string' && (!retained || typeof retained.val !== 'string'
            || old.ts > retained.ts)) {
            await adapter.setStateAsync(target, {val: old.val, ack: old.ack === true,
                ts: old.ts, lc: old.lc ?? old.ts, q: old.q || 0});
            const copied = await adapter.getStateAsync(target);
            if (copied?.val !== old.val)
                throw new Error(`Could not verify migrated appliance status: ${id}`);
        }
        if (adapter.unloading) return;
        // delState removes only the value. Replacing the object with a
        // channel does not delete the existing Announcement child or its state.
        await adapter.delStateAsync(id);
        await adapter.setObjectAsync(id, channel);
    }
}

function startDevicePrograms(adapter, updateForecastRuns = () => {}) {
    const rows = Array.isArray(adapter.config.devicePrograms) ? adapter.config.devicePrograms : [];
    const chartIds = new Set(rows.map((_, index) => `Chart.DeviceProgram${index + 1}_48h_json_chart`));
    let chartInventoryLoaded = false;
    // Pure display series do not need a new event every poll. Periodically
    // republish even unchanged values to recover deleted objects/states.
    const chartPublished = new Map();
    const chartRefreshMs = 5 * 60000;
    async function publishCharts(payload) {
        if (!chartInventoryLoaded && typeof adapter.getStatesAsync === 'function') {
            const existing = await adapter.getStatesAsync('Chart.DeviceProgram*_48h_json_chart');
            for (const id of Object.keys(existing || {})) {
                const relative = id.startsWith(`${adapter.namespace}.`) ? id.slice(adapter.namespace.length + 1) : id;
                if (/^Chart\.DeviceProgram\d+_48h_json_chart$/.test(relative)) chartIds.add(relative);
            }
            chartInventoryLoaded = true;
        }
        for (const id of chartIds) {
            if (adapter.unloading) return;
            const index = Number(id.match(/DeviceProgram(\d+)/)[1]) - 1;
            const device = payload.devices.find(device => device.id === `Devices.Programs.${index + 1}`);
            // Charts contain committed plans and real runs, never observation-only previews.
            const unresolved = payload.unresolvedDevices.some(device => device.id === `Devices.Programs.${index + 1}`);
            const enabled = ['observe', 'automatic'].includes(rows[index]?.mode);
            const series = enabled && device?.scheduled && !unresolved ? device.series
                : enabled && payload.valid && !device && !unresolved ? payload.series.map(slot => ({...slot, valueW: 0})) : [];
            const value = JSON.stringify(series.map(slot => ({ts: slot.timestamp, val: slot.valueW})));
            const now = Date.now(), previous = chartPublished.get(id);
            if (previous?.value === value && now >= previous.at && now - previous.at < chartRefreshMs) continue;
            chartPublished.delete(id); // failures must retry on the next tick
            await createOwnObject(adapter, id, {
                type: 'state', common: {name: `${rows[index]?.name || `Appliance ${index + 1}`} forecast (W)`,
                    type: 'string', role: 'json', read: true, write: false}, native: {}
            });
            await adapter.setStateAsync(id, value, true);
            chartPublished.set(id, {value, at: now});
        }
    }
    if (!rows.some(row => row.mode === 'observe' || row.mode === 'automatic')) {
        const payload = applianceForecast([], null, Date.now());
        void prepareProgramObjects(adapter, rows, false)
            .catch(error => adapter.log.warn(`Appliance status migration: ${error.message}`))
            .then(() => adapter.unloading ? undefined : publish('Plan.Appliances_48h_JSON', payload))
            .then(() => publishCharts(payload))
            .catch(error => adapter.log.warn(`Appliance forecast: ${error.message}`));
        return;
    }
    const timers = adapterTimers(adapter);
    const own = async id => (await adapter.getStateAsync(id))?.val;
    const read = async id => {
        if (!id) return null;
        const state = await adapter.getForeignStateAsync(id);
        return state?.ack === true && !state.q ? state : null;
    };
    const signalsFor = row => Promise.all([row.remoteObject, row.statusObject, row.programObject, row.activeProgramObject].map(read));
    const forecastValues = () => Promise.all(['Plan.Valid', 'Plan.LastUpdate', 'Plan.GridPower_48h_JSON',
        'Forecast.TotalPrice_48h_JSON'].map(own));
    const writeEnabled = () => adapter.config.globalWriteEnabled === true && adapter.config.controlEnabled !== false;
    const deviceAverages = new Map();
    let firstTick = true;

    async function averageForDevice(identity) {
        if (deviceAverages.has(identity)) return deviceAverages.get(identity);
        const states = await adapter.getStatesAsync('Devices.ProgramProfiles.*');
        const totals = [];
        let programCount = 0;
        for (const [id, state] of Object.entries(states || {})) {
            const profile = parse(state?.val);
            if (typeof profile?.program !== 'string' || !profile.program || !usableProfile(profile.watts)
                || !Number.isInteger(profile.sampleCount) || profile.sampleCount < 1) continue;
            // Existing profiles identify their appliance through the state ID, even after a row is renamed or moved.
            const expected = programProfileId(identity, profile.program);
            if (id !== expected && id !== `${adapter.namespace}.${expected}`) continue;
            programCount++;
            for (const [slot, watts] of profile.watts.entries()) totals[slot] = (totals[slot] ?? 0) + watts;
        }
        // A shorter program draws zero after its last slot. Each program has one vote regardless of run count.
        const average = programCount ? {watts: totals.map(total => total / programCount), programCount} : null;
        deviceAverages.set(identity, average);
        return average;
    }

    async function savedPrograms() {
        const byIdentity = new Map();
        const states = await adapter.getStatesAsync('Devices.Programs.*');
        for (const [id, state] of Object.entries(states || {})) {
            if (!PROGRAM_STATUS.test(id)) continue;
            const status = parse(state?.val);
            if (status?.identity && (!byIdentity.has(status.identity) || state.ts > byIdentity.get(status.identity).ts
                || state.ts === byIdentity.get(status.identity).ts && id.endsWith('.Status_JSON'))) {
                byIdentity.set(status.identity, {ts: state.ts, status});
            }
        }
        return byIdentity;
    }
    async function publish(id, value) {
        id = statusId(id);
        await createOwnObject(adapter, id, {
            type: 'state', common: {name: id === 'Plan.Appliances_48h_JSON' ? 'Appliance quarter-hour forecast' : id.endsWith('.Announcement') ? 'Appliance program announcement' : 'Appliance program status', type: 'string', role: 'json', read: true, write: false},
            native: {}
        });
        await adapter.setStateAsync(id, JSON.stringify(value), true);
    }
    async function archiveRun(identity, start, end, gridWatts) {
        const id = programHistoryId(identity);
        const previous = parse(await own(id));
        const days = Math.max(7, Math.min(365, Number(adapter.config.historyDays) || 84));
        const since = Date.now() - days * 86400000;
        const runs = (Array.isArray(previous) ? previous : []).filter(run => run.end >= since && run.start !== start);
        runs.push({start, end, ...(gridWatts?.length ? {gridWatts} : {})});
        await publish(id, runs);
    }
    async function learnFinishedRun(row, identity, run, gridPhase) {
        const {start, end, program} = run;
        const profileId = programProfileId(identity, program);
        const prior = program ? parse(await own(profileId)) : null;
        if (Array.isArray(prior?.runs) && prior.runs.some(saved => saved.start === start)) return;
        let measured, failure;
        if (row.powerObject) {
            try {
                const samples = await adapter.runEngine(`getHistory(${JSON.stringify(row.powerObject)}, ${start}, ${end}, true)`);
                measured = learnProfile(samples, start, end, row.powerUnit);
            } catch (error) { failure = error.message; }
        }
        if (adapter.unloading) return;
        await archiveRun(identity, start, end, measured?.gridWatts);
        if (!measured) return failure || 'incomplete power history';
        if (!program) return;
        const {watts, durationMs, energyKWh} = measured;
        const runs = [...(prior?.runs ?? []), {watts, durationMs, energyKWh, start, end}].slice(-9);
        await publish(profileId, {name: row.name, program, sampleCount: runs.length,
            gridPhase: gridPhase ?? 0, ...typicalProfile(runs), runs});
        deviceAverages.delete(identity);
        return 'learned';
    }
    async function inspect(row, index, saved) {
        const id = `Devices.Programs.${index + 1}`;
        const announcementId = `${id}.Announcement`;
        if (!['observe', 'automatic'].includes(row.mode)) {
            if (!adapter.unloading && await own(announcementId) !== 'null') await publish(announcementId, null);
            return;
        }
        const remainingId = remainingTimeSource(row);
        const [signals, power, remaining] = await Promise.all([signalsFor(row), read(row.powerObject), read(remainingId)]);
        const [remote, operation, selected, active] = signals;
        if (adapter.unloading) return;
        const allowed = parse(row.remoteValue);
        const program = typeof selected?.val === 'string' && selected.val ? selected.val : null;
        const command = row.startFromSelection === true ? program : parse(row.startValue);
        const identity = programIdentity(row);
        const retained = saved?.get(identity) || await adapter.getStateAsync(statusId(id));
        const prior = retained?.status || parse(retained?.val) || {};
        const sameDevice = prior.identity === identity;
        const running = Boolean(row.runningValue && operation?.val === row.runningValue);
        const ready = Boolean(row.readyValue && operation?.val === row.readyValue);
        const releaseAt = remote?.lc || remote?.ts;
        const released = Boolean(Number.isFinite(releaseAt) && allowed !== null && remote.val === allowed);
        const release = released ? `${row.remoteObject}:${releaseAt}` : null;
        const current = {name: row.name, mode: row.mode, running, ready, released,
            powerW: powerInWatts(power?.val, row.powerUnit), plan: null,
            ...(adapter.appliancePhases?.resultFor(row.powerObject, row.powerUnit) || {}),
            attemptedRelease: prior.attemptedRelease ?? null, identity, program, release, reservation: null,
            run: sameDevice ? prior.run ?? null : null,
            startAttempt: sameDevice ? prior.startAttempt ?? null : null};
        const runningRelease = running && release || (sameDevice && prior.runningRelease);
        if (runningRelease) current.runningRelease = runningRelease;
        const transitionAt = operation?.lc || operation?.ts;
        const runtime = Date.now();
        const previous = sameDevice && Number.isFinite(prior.reservation?.start) && usableProfile(prior.reservation.watts)
            ? prior.reservation : null;
        const issuedProgram = previous?.kind === 'sent' && transitionAt >= previous.start
            && transitionAt < previous.start + previous.watts.length * SLOT ? previous.program : null;
        if (running && current.run && !current.run.end && Number.isSafeInteger(operation.lc)
            && operation.lc > current.run.start && operation.lc <= runtime) {
            // A different running edge after downtime belongs to a new program.
            // Only the part of the previous run actually observed is attributable.
            const lastSeen = Math.min(retained.ts, operation.lc);
            if (lastSeen > current.run.start) await archiveRun(identity, current.run.start, lastSeen);
            current.run = null;
        }
        // Some appliances clear their selection on start. A selection observed immediately
        // before the actual transition can identify a manual run without a remote release.
        const lastSelection = sameDevice && prior.ready && retained.ts <= transitionAt
            && transitionAt - retained.ts <= 30000 ? prior.program : null;
        const reportedProgram = typeof active?.val === 'string' && active.val || null;
        const activeProgram = reportedProgram || (!current.run?.end && current.run?.program) || program || issuedProgram || lastSelection || null;
        const stopped = ready || /(?:^|[._])(inactive|idle|off|stopped|aborting|aborted|canceled|cancelled|error)$/i.test(String(operation?.val));
        if (current.run && !running && operation && transitionAt > current.run.start) {
            if (row.finishedValue && operation.val === row.finishedValue && transitionAt <= runtime) {
                current.run.end ??= transitionAt;
            } else if (stopped && !current.run.end && transitionAt <= runtime) {
                await archiveRun(identity, current.run.start, transitionAt);
                current.run = null;
            }
        }
        if (current.run?.end && (running || runtime - current.run.end >= 30000)) {
            current.learning = await learnFinishedRun(row, identity, current.run, current.gridPhase);
            current.run = null;
        }
        if (running && !current.run && Number.isFinite(transitionAt) && transitionAt > 0
            && transitionAt <= runtime && runtime - transitionAt < 96 * SLOT) {
            current.run = {program: activeProgram, start: transitionAt};
        } else if (running && current.run && activeProgram) {
            current.run.program = activeProgram;
        }
        const uid = running ? activeProgram || current.run?.program : program;
        let watts = null;
        if (running || released && ready) {
            const hasProgram = row.programObject && typeof uid === 'string' && uid.length > 0;
            const learned = hasProgram ? parse(await own(programProfileId(identity, uid))) : null;
            watts = row.programObject ? learned?.watts : parse(row.profileJson);
            current.profileSamples = 0;
            if (usableProfile(watts)) {
                current.profileSamples = learned?.sampleCount ?? 0;
                current.profileSource = row.programObject ? 'program' : 'configured';
            } else if (hasProgram || running && row.programObject) {
                const average = await averageForDevice(identity);
                if (average) {
                    watts = average.watts;
                    current.profileSource = 'deviceAverage';
                    current.fallbackProgramCount = average.programCount;
                }
            }
        }

        if (running) {
            const start = operation.lc || current.run?.start || (prior.running && previous?.start) || operation.ts;
            if (!usableProfile(watts) && previous && previous.program === (uid ?? null)) watts = previous.watts;
            if (Number.isFinite(start) && start > 0 && start <= runtime) {
                if (remainingId && current.run) current.run.powerAverage = recentProgramPower(current.run.powerAverage,
                    power, current.powerW, start, runtime);
                current.reservation = runningReservation(start, watts, uid ?? null, remaining, current.run?.powerAverage?.watts, runtime);
            }
        } else if (previous && programEnd(previous) > runtime) {
            // A start can take a while to appear in the appliance adapter. Keep its expected load across ticks and restarts.
            const ended = operation && transitionAt >= previous.start && (operation.val === row.finishedValue ||
                stopped && (!ready || previous.kind === 'running' || transitionAt > previous.start));
            if (!ended && previous.end === undefined) current.reservation = previous;
        } else if (sameDevice && !Object.hasOwn(prior, 'reservation') && ready && release
            && prior.attemptedRelease === release && prior.program === program && usableProfile(watts)
            && Number.isFinite(prior.plan?.plannedStartAt) && prior.plan.plannedStartAt <= runtime
            && prior.plan.plannedStartAt + watts.length * SLOT > runtime) {
            // Older builds persisted the issued release and plan, without the separate reservation.
            current.reservation = {kind: 'sent', start: prior.plan.plannedStartAt, watts, program};
        }
        const setting = String(row.finishBy || '').trim();
        const relative = /^\+(?:\d+(?:\.\d+)?)$/.test(setting) && Number(setting.slice(1)) > 0
            && Number(setting.slice(1)) <= 48;
        if (relative && released) {
            // Anchor to the physical release edge, never to the next planning tick or adapter restart.
            current.releaseAt = releaseAt;
            current.startByAt = releaseAt + Number(setting.slice(1)) * 3600000;
            current.finishByAt = runtime + 48 * 3600000;
            current.finishBySetting = setting;
            current.deadlineRelease = release;
            if (runtime > current.startByAt && !running && !current.reservation) current.schedulingStatus = 'start window expired';
        } else {
            if (setting && sameDevice && prior.finishBySetting === setting && Number.isFinite(prior.finishByAt)) {
                current.finishBySetting = setting;
                current.deadlineRelease = prior.deadlineRelease;
                current.finishByAt = prior.finishByAt;
            }
            if (released && ready && !running && (!setting || current.deadlineRelease !== release)) {
                current.finishByAt = deadline(setting, runtime);
                if (setting) {
                    current.finishBySetting = setting;
                    current.deadlineRelease = release;
                }
            }
        }
        const automatic = row.mode === 'automatic' && Boolean(row.startObject) && command !== null
            && (!row.programObject || typeof command !== 'string' || command === program)
            && rows.filter(other => other.mode === 'automatic' && other.startObject === row.startObject).length === 1;
        return {id, index, row, signals, release, releaseAt, current, watts, command, automatic};
    }

    async function canStillStart(entry, entries, forecast) {
        const readings = await Promise.all(entries.map(({row}) => signalsFor(row)));
        const latest = await forecastValues();
        const now = Date.now();
        if (adapter.unloading || !writeEnabled() || latest.some((value, i) => value !== forecast.values[i])
            || now < entry.current.plan.plannedStartAt || now < forecast.updated || now - forecast.updated >= 20 * 60000
            || Math.floor(now / SLOT) !== Math.floor(forecast.now / SLOT)
            || now > (entry.current.startByAt ?? Infinity)
            || now + entry.watts.length * SLOT > entry.current.finishByAt) return false;
        return readings.every((signals, i) => signals.every((state, k) => {
            const old = entries[i].signals[k];
            // The release and operating-state edges identify the same release and run.
            return state?.val === old?.val && (k > 1 || (state?.lc || state?.ts) === (old?.lc || old?.ts));
        }));
    }

    async function sendStart(entry) {
        try {
            await adapter.setForeignStateAsync(entry.row.startObject, entry.current.startAttempt.command, false);
        } catch (error) {
            // An accepted write is not proof of a running appliance; even a transport error
            // may have delivered the command. Keep the same confirmation/retry deadline.
            entry.current.startAttempt.writeError = error.message;
            await publish(entry.id, entry.current);
        }
    }

    async function checkStart(entry) {
        const {current, row, id} = entry;
        const attempt = current.startAttempt;
        if (!attempt || !['waiting', 'failed'].includes(attempt.status)) return;
        const now = Date.now();
        const [remote, operation, selected] = await signalsFor(row);
        const transitionAt = operation?.lc || operation?.ts;
        if (operation?.val === row.runningValue && transitionAt >= attempt.firstSentAt && transitionAt <= now) {
            current.startAttempt = {...attempt, status: 'confirmed', confirmedAt: now, error: null};
            return;
        }
        if (attempt.status !== 'waiting') {
            if (current.release && current.release !== attempt.release) current.startAttempt = null;
            return;
        }
        const sameRelease = remote && remote.val === parse(row.remoteValue)
            && `${row.remoteObject}:${remote.lc || remote.ts}` === attempt.release;
        const selectedProgram = typeof selected?.val === 'string' && selected.val ? selected.val : null;
        if (!entry.automatic || !writeEnabled() || !sameRelease
            || selectedProgram !== attempt.program || entry.command !== attempt.command) {
            current.startAttempt = {...attempt, status: 'cancelled', cancelledAt: now};
            if (current.reservation?.kind === 'sent') current.reservation = null;
            return;
        }
        // Retain the pending run in the forecast, including short profiles that expire
        // before confirmation. A restart must not reset the retry counter or its clock.
        current.reservation = {kind: 'sent', start: attempt.lastSentAt, watts: attempt.watts, program: attempt.program};
        const delay = attempt.attempts < 3 ? START_RETRY_MS : START_FINAL_CHECK_MS;
        if (now - attempt.lastSentAt < delay) return;
        const fail = async (reason, logReason) => {
            const error = `${row.name || 'Gerät'}: ${reason}`;
            current.startAttempt = {...attempt, status: 'failed', failedAt: now, error};
            current.reservation = null;
            adapter.log.warn(`${row.name || "Appliance"}: ${logReason}`);
            await publish(id, current);
        };
        if (attempt.attempts >= 3) {
            await fail('Nach drei Startversuchen wurde innerhalb von fünf Minuten nach dem letzten Versuch kein Start bestätigt.',
                'No start confirmed within five minutes of the third start attempt.');
            return;
        }
        if (operation?.val !== row.readyValue || !Number.isFinite(transitionAt) || transitionAt > now) {
            await fail('Kein Start bestätigt; eine gültige Bereit-Rückmeldung für den erneuten Start fehlt.',
                'No start confirmed; valid ready feedback for a retry is missing.');
            return;
        }
        if (now > (current.startByAt ?? Infinity) || now + attempt.watts.length * SLOT > current.finishByAt) {
            await fail('Kein Start bestätigt; das freigegebene Startfenster ist abgelaufen.',
                'No start confirmed; the approved start window has expired.');
            return;
        }
        const object = await adapter.getForeignObjectAsync(row.startObject);
        // Check again after asynchronous I/O; a manual start or withdrawn release wins.
        const latest = await signalsFor(row);
        if (adapter.unloading || !writeEnabled() || !object?.common?.write
            || object.common.type !== typeof attempt.command
            || latest.some((state, k) => state?.val !== [remote, operation, selected, entry.signals[3]][k]?.val
                || k < 2 && (state?.lc || state?.ts) !== ([remote, operation][k]?.lc || [remote, operation][k]?.ts))) return;
        current.startAttempt = {...attempt, attempts: attempt.attempts + 1, lastSentAt: Date.now()};
        current.reservation.start = current.startAttempt.lastSentAt;
        await publish(id, current);
        const confirmedSignals = await signalsFor(row);
        if (!adapter.unloading && writeEnabled() && confirmedSignals.every((state, k) => state?.val === latest[k]?.val
            && (k > 1 || (state?.lc || state?.ts) === (latest[k]?.lc || latest[k]?.ts)))) await sendStart(entry);
    }

    async function publishAndStart(entry, entries, forecast) {
        const {id, row, release, current, watts, command, automatic} = entry;
        const announcementId = `${id}.Announcement`;
        const armed = automatic && writeEnabled();
        const failure = current.startAttempt?.status === 'failed' ? current.startAttempt : null;
        const announcement = failure
            ? {id: createHash('sha256').update(JSON.stringify([current.identity, failure.release, 'start-failed'])).digest('hex'),
                text: failure.error}
            : armed && current.plan
                ? programAnnouncement(row.name, current.plan, release, current.program, forecast.now) : null;
        if (await own(announcementId) !== JSON.stringify(announcement) && !adapter.unloading) {
            await publish(announcementId, announcement);
        }
        if (adapter.unloading) return;
        if (armed && current.plan && current.plan.plannedStartAt <= forecast.now) {
            const object = await adapter.getForeignObjectAsync(row.startObject);
            if (!adapter.unloading && object?.common?.write === true && object.common.type === typeof command) {
                const previousAttempt = current.attemptedRelease;
                const previousConfirmation = current.startAttempt;
                current.attemptedRelease = release;
                current.reservation = {kind: 'sent', start: Date.now(), watts, program: current.program};
                current.startAttempt = {status: 'waiting', release, program: current.program, command, watts,
                    firstSentAt: current.reservation.start, lastSentAt: current.reservation.start, attempts: 1};
                // Persist the intent before the external write so a restart cannot repeat the command.
                await publish(id, current);
                let verified = false;
                try {
                    verified = await canStillStart(entry, entries, forecast);
                } finally {
                    if (!verified) {
                        current.attemptedRelease = previousAttempt;
                        current.startAttempt = previousConfirmation;
                        current.reservation = null;
                        current.plan = null;
                        await publish(id, current);
                        await publish(announcementId, null);
                    }
                }
                if (verified) await sendStart(entry);
                return;
            }
        }
        await publish(id, current);
    }

    async function tick() {
        try {
            if (adapter.unloading) return;
            const entries = [];
            if (firstTick) await prepareProgramObjects(adapter, rows, true);
            if (adapter.unloading) return;
            const saved = firstTick && typeof adapter.getStatesAsync === 'function' ? await savedPrograms() : null;
            for (const [index, row] of rows.entries()) {
                const entry = await inspect(row, index, saved);
                if (adapter.unloading) return;
                if (entry) entries.push(entry);
            }
            firstTick = false;
            const values = await forecastValues();
            const [valid, updated, gridJson, pricesJson] = values;
            const now = Date.now(), grid = parse(gridJson), prices = parse(pricesJson);
            const forecast = valid === true && Number.isFinite(updated) && updated <= now
                && now - updated < 20 * 60000 && Array.isArray(grid) && Array.isArray(prices)
                ? {now, updated, grid, prices, values} : null;
            entries.sort((a, b) => Number(b.automatic) - Number(a.automatic)
                || (a.releaseAt ?? Infinity) - (b.releaseAt ?? Infinity) || a.index - b.index);
            for (const entry of entries) await checkStart(entry);
            coordinatePrograms(entries, forecast);
            for (const entry of entries) {
                if (adapter.unloading) return;
                await publishAndStart(entry, entries, forecast);
            }
            if (!adapter.unloading) {
                const enabled = writeEnabled();
                const runs = entries.filter(entry => scheduledRun(entry, enabled)).sort((a, b) => a.index - b.index)
                    .map(expectedRun).filter(run => run && programEnd(run) > now)
                    .map(({start, watts, end, tailW}) => ({start, watts, ...(end !== undefined ? {end} : {}),
                        ...(tailW !== undefined ? {tailW} : {})}));
                updateForecastRuns(runs, now);
                const payload = applianceForecast(entries, forecast, now, enabled);
                await publish('Plan.Appliances_48h_JSON', payload);
                await publishCharts(payload);
            }
        } catch (error) {
            adapter.log.warn(`Appliance programs: ${error.message}`);
            if (!adapter.unloading) updateForecastRuns(null, Date.now());
        }
        finally { if (!adapter.unloading) timers.setTimeout(() => void tick(), 15000); }
    }
    void tick();
}

module.exports = {applianceForecast, learnProfile, planProgram, powerInWatts, programAnnouncement, startDevicePrograms};
