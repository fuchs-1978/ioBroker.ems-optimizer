const LASSO_MAX_ESTIMATED_GAP_MS = 30000;

// Translate adapter-authored errors only when rendering a log message.
// Keep original error strings, codes and persisted history status unchanged.
function historyLogError(error) {
    const message = String(error?.message ?? error);
    const exact = {
        'SQL-Aufzeichnung kann nicht geprueft werden': 'SQL recording cannot be verified',
        'SQL-Adapter noch nicht verbunden': 'SQL adapter not yet connected',
        'Aussentemperatur nicht in SQL aktiviert': 'Outside temperature not enabled for SQL recording'
    };
    if (Object.hasOwn(exact, message)) return exact[message];
    return message
        .replace(/^SQL-Historie: keine Antwort innerhalb 30 s \((.*)\)$/, 'SQL history: no response within 30 s ($1)')
        .replace(/^SQL-Aufzeichnung nicht aktiviert \((.*)\)$/, 'SQL recording not enabled ($1)')
        .replace(/^SQL-Historie (.*): ungueltige Antwort$/, 'SQL history $1: invalid response')
        .replace(/^SQL-Historie (.*?): /, 'SQL history $1: ')
        .replace(/^SQL-Rohhistorie zu dicht \((.*)\); keine unvollstaendige Mittelung$/, 'SQL raw history too dense ($1); no incomplete averaging')
        .replace(/^SQL-Rohhistorie: Abfragelimit innerhalb einer Viertelstunde \((.*)\)$/, 'SQL raw history: query limit within a quarter-hour ($1)');
}

function getHistory(id, start, end, power = false, extraLookbackMs = 0) {
    let maxGapMs = 95000;
    return new Promise((resolve, reject) => {
        let settled = false;
        let issued = false, backendDone = false;
        const timeout = engineTimers.setTimeout(() => {
            if (settled) return;
            settled = true;
            const error = new Error(`SQL-Historie: keine Antwort innerhalb 30 s (${id})`);
            error.backendCompletionObserved = !issued;
            reject(error);
        }, 30000);
        // Metadata read shares the query timeout. Never ask SQL for an
        // unrecorded source: that produces misleading id-not-found warnings.
        Promise.resolve().then(() => {
            if (typeof historySourceEnabled !== 'function')
                throw new Error('SQL-Aufzeichnung kann nicht geprueft werden');
            return power && typeof historySourceSettings === 'function'
                ? historySourceSettings(id, CFG.sqlInstance) : historySourceEnabled(id, CFG.sqlInstance);
        }).then(enabled => {
            if (settled) return;
            if ((typeof enabled === 'object' ? enabled?.enabled : enabled) !== true) throw new Error(`SQL-Aufzeichnung nicht aktiviert (${id}, ${CFG.sqlInstance})`);
            if (power) {
                const relogS = numericValue(enabled?.changesRelogInterval);
                // Allow logger jitter, not an indefinite carry through outages.
                // No declared heartbeat: retain the conservative 95 s default.
                if (relogS !== null && relogS > 0) maxGapMs = Math.min(900000, relogS * 1500 + 5000);
            }
            issued = true; historyUnresolvedQueries++;
            sendTo(CFG.sqlInstance, 'getHistory', {
                id,
                options: {
                    start: power ? start - maxGapMs - extraLookbackMs : start,
                    end,
                    aggregate: power ? 'none' : 'average',
                    ...(power ? {ignoreNull: false, q: true, removeBorderValues: true,
                        count: 10000, returnNewestEntries: false} : {step: 900000}),
                    addId: false,
                    limit: 10000
                }
            }, result => {
                if (!backendDone) {backendDone = true; historyUnresolvedQueries--;}
                if (settled) {
                    if (historyRetryAt === null) scheduleHistoryRetry();
                    return;
                }
                settled = true;
                engineTimers.clearTimeout(timeout);
                if (!result || result.error || !Array.isArray(result.result)) {
                    const error = new Error(`SQL-Historie ${id}: ${result?.error || 'ungueltige Antwort'}`);
                    error.backendCompletionObserved = true;
                    reject(error);
                    return;
                }
                // NULL/quality markers must survive the raw path: removing
                // them would carry the preceding power across a known outage.
                const rows = result.result.filter(x => numericValue(x?.ts) !== null
                    && (power || numericValue(x?.val) !== null));
                if (power) {rows.maxGapMs = maxGapMs; rows.responseLength = result.result.length;}
                resolve(rows);
            });
        }).catch(error => {
            if (settled) return;
            settled = true;
            engineTimers.clearTimeout(timeout);
            error.backendCompletionObserved = !issued || backendDone;
            reject(error);
        });
    });
}

function addHistoryPowerPoints(points, rows, end, estimateLags) {
    const lastTimestamp = end + (estimateLags ? LASSO_MAX_ESTIMATED_GAP_MS : 0);
    for (const row of rows) {
        const ts = numericValue(row?.ts), value = numericValue(row?.val);
        if (ts === null || ts > lastTimestamp || row.i === true) continue;
        const val = value !== null && (row.q === undefined || row.q === 0) ? value : null;
        const previous = points.get(ts);
        if (previous === undefined) points.set(ts, val);
        else if (previous !== val) points.set(ts, null);
    }
}

// Integrate raw rows or the shared index of a paged query, retaining the
// source unit (W/kW). Only fully covered UTC quarter-hours enter the profile.
function timeWeightedPower(samples, start, end, maxGapMs, estimateLags = false) {
    let points = samples;
    if (!(samples instanceof Map)) {
        points = new Map();
        addHistoryPowerPoints(points, samples, end, estimateLags);
    }
    const step = 900000, buckets = new Map();
    const ordered = [...points.keys()].sort((a, b) => a - b);
    function integrate(from, to, val, nextVal = null) {
        const slope = nextVal === null ? 0 : (nextVal - val) / (to - from);
        const origin = from;
        from = Math.max(start, from);
        to = Math.min(end, to);
        while (from < to) {
            const slot = Math.floor(from / step) * step, stop = Math.min(to, slot + step);
            const bucket = buckets.get(slot) || {duration: 0, integral: 0};
            bucket.duration += stop - from;
            bucket.integral += (val + slope * ((from + stop) / 2 - origin)) * (stop - from);
            if (nextVal !== null) (bucket.estimatedGaps ??= []).push([from, stop]);
            buckets.set(slot, bucket); from = stop;
        }
    }
    let previous;
    for (let index = 0; index < ordered.length; index++) {
        const ts = ordered[index], val = points.get(ts);
        if (val === null) continue;
        const to = Math.min(ordered[index + 1] ?? Infinity, ts + maxGapMs);
        // Preserve observed holds. Estimate only the missing span between the
        // end of that hold and a new valid sample, including across SQL chunks.
        if (estimateLags && previous && ts > previous.end && ts - previous.end <= LASSO_MAX_ESTIMATED_GAP_MS) {
            integrate(previous.end, ts, previous.val, val);
        }
        integrate(ts, to, val);
        if (estimateLags) previous = {end: to, val};
    }
    return [...buckets].filter(([ts, bucket]) => ts >= start && ts + step <= end && bucket.duration === step)
        .map(([ts, bucket]) => ({ts, val: bucket.integral / step,
            ...(bucket.estimatedGaps ? {estimatedGaps: bucket.estimatedGaps} : {})}));
}

async function getTimeWeightedHistory(id, start, end, estimateLags = false, availableThrough = end) {
    const points = new Map();
    let requests = 0, maxGapMs = Infinity;
    async function readRange(from, to) {
        if (++requests > 255) {
            const error = new Error(`SQL-Rohhistorie zu dicht (${id}); keine unvollstaendige Mittelung`);
            error.backendCompletionObserved = true; throw error;
        }
        {
            const rows = await getHistory(id, from, to, true, estimateLags ? LASSO_MAX_ESTIMATED_GAP_MS : 0);
            if ((rows.responseLength ?? rows.length) < 10000) {
                addHistoryPowerPoints(points, rows, end, estimateLags);
                maxGapMs = Math.min(maxGapMs, rows.maxGapMs);
                return;
            }
        }
        // A full reply may have been truncated at either end. Release it before
        // reading the two subranges; their overlapping points share one index.
        if (to - from <= 900000) {
            const error = new Error(`SQL-Rohhistorie: Abfragelimit innerhalb einer Viertelstunde (${id})`);
            error.backendCompletionObserved = true; throw error;
        }
        const mid = from + Math.max(900000, Math.floor((to - from) / 1800000) * 900000);
        await pause(100);
        await readRange(from, mid);
        await readRange(mid, to);
    }
    const queryEnd = estimateLags ? Math.min(end + LASSO_MAX_ESTIMATED_GAP_MS, availableThrough) : end;
    await readRange(start, queryEnd);
    return timeWeightedPower(points, start, end, maxGapMs, estimateLags);
}

function pause(ms) {
    return new Promise(resolve => engineTimers.setTimeout(resolve, ms));
}

// Commit each completed chunk so a retry resumes rather than repeating old work.
const historySourceCache = new Map();
const historySourceKey = (id, aggregation, estimateLags) =>
    `${CFG.sqlInstance}:${id}:${aggregation}${estimateLags ? ':lasso-gaps' : ''}`;

function clipHistoryWindows(windows, start, end) {
    return windows.map(([from, to]) => [Math.max(start, from), Math.min(end, to)])
        .filter(([from, to]) => from < to);
}

function historyLowerBound(values, timestamp) {
    let left = 0, right = values.length;
    while (left < right) {
        const mid = Math.floor((left + right) / 2);
        if (Number(values[mid].ts) < timestamp) left = mid + 1;
        else right = mid;
    }
    return left;
}

async function getHistoryChunked(id, start, end, aggregation = 'power', estimateLags = false) {
    if (!id) return [];
    const step = 15 * 60 * 1000;
    const chunkMs = 86400000;
    start = Math.floor(start / step) * step;
    end = Math.floor(end / step) * step;
    const key = historySourceKey(id, aggregation, estimateLags);
    let cache = historySourceCache.get(key);
    if (!cache || cache.start > start || cache.end > end || cache.end < start) {
        cache = {start, end: start, values: [], empty: []};
        historySourceCache.set(key, cache);
    }
    // Validate ordering while clipping. Restored data can contain duplicate
    // or unsorted timestamps, even outside the window being refreshed.
    let ordered = true, lastTs = -Infinity;
    cache.values = cache.values.filter(value => {
        const ts = Number(value.ts);
        if (!(ts >= start && ts < end)) return false;
        if (ts <= lastTs) ordered = false;
        lastTs = ts;
        return true;
    });
    cache.start = start;
    // Empty SQL replies are provisional, not proof that a day was read.
    // Retry them alongside the overlapping tail, but never repeat populated days.
    // Trim the stored windows as well, so splitting them leaves no expired prefix.
    cache.empty = clipHistoryWindows(cache.empty, start, end);
    const windows = [...cache.empty, [Math.max(start, cache.end - 2 * step), end]]
        .filter(([from, to]) => from < to).sort((a, b) => a[0] - b[0]);
    const merged = [];
    for (const window of windows) {
        const previous = merged.at(-1);
        if (previous && window[0] <= previous[1]) previous[1] = Math.max(previous[1], window[1]);
        else merged.push(window.slice());
    }
    for (const [from, to] of merged) for (let chunkStart = from; chunkStart < to; chunkStart += chunkMs) {
        const chunkEnd = Math.min(to, chunkStart + chunkMs);
        const rows = aggregation === 'average' ? await getHistory(id, chunkStart, chunkEnd)
            : await getTimeWeightedHistory(id, chunkStart, chunkEnd, estimateLags, end);
        const chunk = rows.filter(value =>
            Number(value.ts) >= chunkStart && Number(value.ts) < chunkEnd);
        // Only replace successfully returned data. An empty refresh must not
        // erase previously recorded samples or an already usable profile.
        if (chunk.length) {
            const sorted = ordered && chunk.length <= 10000
                && chunk.every((value, i) => i === 0 || Number(chunk[i - 1].ts) < Number(value.ts));
            if (sorted && (!cache.values.length || Number(cache.values.at(-1).ts) < chunkStart)) {
                for (const value of chunk) cache.values.push(value);
            } else if (sorted) {
                // Refresh the overlapping tail or repair an interior gap
                // without indexing and sorting months of unchanged samples.
                const first = historyLowerBound(cache.values, chunkStart);
                const after = historyLowerBound(cache.values, chunkEnd);
                cache.values.splice(first, after - first, ...chunk);
            } else {
                const byTime = new Map();
                for (const value of cache.values) {
                    const ts = Number(value.ts);
                    if (ts < chunkStart || ts >= chunkEnd) byTime.set(ts, value);
                }
                for (const value of chunk) byTime.set(Number(value.ts), value);
                cache.values = [...byTime.values()].sort((a, b) => a.ts - b.ts);
            }
            ordered = true;
        }
        cache.empty = cache.empty.flatMap(([left, right]) => right <= chunkStart || left >= chunkEnd
            ? [[left, right]] : [...(left < chunkStart ? [[left, chunkStart]] : []),
                ...(right > chunkEnd ? [[chunkEnd, right]] : [])]);
        if (!chunk.length) cache.empty.push([chunkStart, chunkEnd]);
        cache.end = Math.max(cache.end, chunkEnd);
        await pause(100);
    }
    return cache.values.slice();
}

function slotOf(ts) {
    const d = new Date(Number(ts));
    return d.getHours() * 4 + Math.floor(d.getMinutes() / 15);
}

// Opt-in recency weighting, using already loaded rows; never another SQL query.
function recentProfile(values, filter, now = Date.now()) {
    const buckets = Array.from({length: 96}, () => []), days = new Map(), irregularDays = new Set();
    for (const x of values) {
        const value = numericValue(x?.val), ts = numericValue(x?.ts);
        if (value === null || ts === null || ts > now || value < 0 || (filter && !filter(new Date(ts)))) continue;
        const slot = slotOf(ts), weight = Math.pow(0.5, (now - ts) / (28 * 86400000));
        buckets[slot].push({value, weight});
        const date = new Date(ts), key = localDateKey(date);
        if (new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1).getTime()
            - new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime() !== 86400000) irregularDays.add(key);
        if (!days.has(key)) days.set(key, new Map());
        days.get(key).set(slot, value);
    }
    const median = list => {
        if (!list.length) return null;
        list.sort((a, b) => a - b); const mid = Math.floor(list.length / 2);
        return list.length % 2 ? list[mid] : (list[mid - 1] + list[mid]) / 2;
    };
    const result = buckets.map(list => {
        if (!list.length) return null;
        list.sort((a, b) => a.value - b.value);
        const half = list.reduce((sum, x) => sum + x.weight, 0) / 2;
        let sum = 0;
        for (let i = 0; i < list.length; i++) {
            sum += list[i].weight;
            if (sum >= half) return sum === half && list[i + 1] ? (list[i].value + list[i + 1].value) / 2 : list[i].value;
        }
        return list.at(-1).value;
    });
    // Compare only complete local days. Missing slots never become zero and
    // a partial day cannot pull the daily energy target down.
    const dailyWh = [...days].filter(([key, day]) => day.size === 96 && !irregularDays.has(key)).map(([, day]) => day)
        .map(day => [...day.values()].reduce((sum, value) => sum + value * 0.25, 0));
    const sumWh = result.every(Number.isFinite) ? result.reduce((sum, value) => sum + value * 0.25, 0) : null;
    const targetWh = dailyWh.length >= 3 ? median(dailyWh) : null;
    const scale = targetWh !== null && sumWh > 0 ? Math.max(0.8, Math.min(1.25, targetWh / sumWh)) : 1;
    return result.map(value => value === null ? null : Math.round(value * scale));
}

function profile(values, filter) {
    if (typeof nativeConfig !== 'undefined' && nativeConfig.historyProfileMethod === 'recent-weighted' && filter)
        return recentProfile(values, filter);
    const buckets = Array.from({length: 96}, () => []);
    values.forEach(x => {
        const slot = slotOf(x.ts);
        if (numericValue(x?.val) !== null && Number.isInteger(slot)
            && (!filter || filter(new Date(Number(x.ts))))) {
            buckets[slot].push(Number(x.val));
        }
    });
    return buckets.map(list => {
        if (!list.length) return null;
        list.sort((a, b) => a - b);
        // Median ist robuster gegen einzelne Lade- und Heizspitzen.
        const m = Math.floor(list.length / 2);
        return Math.round(list.length % 2 ? list[m] : (list[m - 1] + list[m]) / 2);
    });
}

// Classify each reading once; each reducer still sees its original row order.
function dayTypeProfiles(values) {
    const groups = Object.fromEntries(DAY_TYPES.map(type => [type, []]));
    for (const row of values) groups[historicDayType(new Date(Number(row.ts)))]?.push(row);
    const weighted = nativeConfig.historyProfileMethod === 'recent-weighted';
    return Object.fromEntries(DAY_TYPES.map(type =>
        [type, weighted ? recentProfile(groups[type]) : profile(groups[type])]));
}

function mergeSubmeterProfile(meterSeries, flexibleSeries) {
    const byTs = new Map();
    const round = ts => Math.floor(Number(ts) / 900000) * 900000;
    meterSeries.forEach((series, index) => {
        const readings = new Map();
        for (const x of series) {
            if (numericValue(x?.ts) === null || numericValue(x?.val) === null) continue;
            const key = round(x.ts);
            let slot = byTs.get(key);
            if (!slot) {
                if (index !== 0) continue; // Each complete quarter must occur in the first meter.
                slot = {meterCount: 0, flexibleCount: 0, meterW: 0, flexibleW: 0};
                byTs.set(key, slot);
            }
            // The final valid reading wins; retain all observed meter gaps.
            readings.set(slot, Number(x.val));
            if (x.estimatedGaps) {
                slot.meterEstimated = true;
                (slot.estimatedGaps ??= []).push(...x.estimatedGaps);
            }
        }
        for (const [slot, watts] of readings) {
            slot.meterCount++;
            slot.meterW += watts;
        }
    });
    for (const item of flexibleSeries) {
        const readings = new Map();
        for (const x of item.series) {
            if (numericValue(x?.ts) === null || numericValue(x?.val) === null) continue;
            const slot = byTs.get(round(x.ts));
            if (slot?.meterCount === meterSeries.length) readings.set(slot, x);
        }
        for (const [slot, x] of readings) {
            const watts = Number(x.val) * item.multiplier;
            if (!Number.isFinite(watts)) continue;
            slot.flexibleCount++;
            slot.flexibleW += watts;
            if (x.estimatedGaps) (slot.estimatedGaps ??= []).push(...x.estimatedGaps);
        }
    }
    const totalValues = [];
    const baseloadValues = [];
    const estimatedBaseloadValues = [];
    byTs.forEach((o, ts) => {
        if (o.meterCount === meterSeries.length) {
            if (!o.meterEstimated) totalValues.push({ts, val: Math.max(0, o.meterW)});
            // Known zero counts as coverage. Gaps never become zero subtraction.
            if (o.flexibleCount === flexibleSeries.length) {
                const row = {ts, val: Math.max(0, o.meterW - o.flexibleW)};
                if (!o.estimatedGaps) baseloadValues.push(row);
                else {
                    // A common recorder interruption counts once across sources.
                    let estimatedMs = 0, coveredUntil = ts;
                    for (const [from, to] of o.estimatedGaps.sort((a, b) => a[0] - b[0])) {
                        estimatedMs += Math.max(0, to - Math.max(coveredUntil, from));
                        coveredUntil = Math.max(coveredUntil, to);
                    }
                    if (estimatedMs <= LASSO_MAX_ESTIMATED_GAP_MS) estimatedBaseloadValues.push(row);
                }
            }
        }
    });
    return {totalValues, baseloadValues, estimatedBaseloadValues};
}

function easterSunday(year) {
    const a = year % 19;
    const b = Math.floor(year / 100);
    const c = year % 100;
    const d = Math.floor(b / 4);
    const e = b % 4;
    const f = Math.floor((b + 8) / 25);
    const g = Math.floor((b - f + 1) / 3);
    const h = (19 * a + b - d - g + 15) % 30;
    const i = Math.floor(c / 4);
    const k = c % 4;
    const l = (32 + 2 * e + 2 * i - h - k) % 7;
    const m = Math.floor((a + 11 * h + 22 * l) / 451);
    const month = Math.floor((h + l - 7 * m + 114) / 31) - 1;
    const day = ((h + l - 7 * m + 114) % 31) + 1;
    return new Date(year, month, day);
}

function isHolidayNI(date) {
    const key = `${date.getMonth() + 1}-${date.getDate()}`;
    if (['1-1', '5-1', '10-3', '10-31', '12-25', '12-26'].includes(key)) return true;
    const easter = easterSunday(date.getFullYear());
    const offset = calendarDayNumber(date) - calendarDayNumber(easter);
    return [-2, 1, 39, 50].includes(offset); // Karfreitag, Ostermontag, Himmelfahrt, Pfingstmontag
}

let lastHistoricDay;
function historicDayType(date) {
    const year = date.getFullYear(), month = date.getMonth(), day = date.getDate();
    if (lastHistoricDay && lastHistoricDay.year === year && lastHistoricDay.month === month && lastHistoricDay.day === day)
        return lastHistoricDay.type;
    const type = isHolidayNI(date) ? 'HOLIDAY'
        : ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'][date.getDay()];
    lastHistoricDay = {year, month, day, type};
    return type;
}

function forecastDayType(date, dayOffset) {
    const holidayIds = [CFG.dp.holidayToday, CFG.dp.holidayTomorrow, CFG.dp.holidayAfterTomorrow];
    const holiday = dayOffset >= 0 && dayOffset < holidayIds.length
        ? Boolean(getState(holidayIds[dayOffset])?.val)
        : false;
    if (holiday || isHolidayNI(date)) return 'HOLIDAY';
    return ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'][date.getDay()];
}

function calendarDayNumber(date) {
    return Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000);
}

function localDateKey(date) {
    const pad = value => String(value).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function historyQueries() {
    const historyIds = [
        CFG.dp.pvPower,
        ...CFG.dp.houseMetersW,
        ...CFG.dp.wallboxesKW,
        ...(CFG.dp.myPvDhwHistoryW ? [CFG.dp.myPvDhwHistoryW] : []),
        ...(CFG.dp.myPvHeatingHistoryW ? [CFG.dp.myPvHeatingHistoryW] : [])
    ];
    const estimateSources = typeof nativeConfig !== 'undefined' && nativeConfig.loadComparisonEnabled === true
        && (typeof loadComparisonAllowed !== 'function' || loadComparisonAllowed())
        ? new Set([...CFG.dp.houseMetersW,
            ...(getState(`${CFG.root}.Config.WallboxesIncludedInSubmeters`)?.val ? CFG.dp.wallboxesKW : []),
            ...(getState(`${CFG.root}.Config.MyPV_DHW_IncludedInSubmeters`)?.val ? [CFG.dp.myPvDhwHistoryW] : []),
            ...(getState(`${CFG.root}.Config.MyPV_Heating_IncludedInSubmeters`)?.val ? [CFG.dp.myPvHeatingHistoryW] : [])])
        : new Set();
    return historyIds.map((id, index) => ({id, aggregation: 'power',
        estimateLags: index > 0 && estimateSources.has(id)}));
}

function historyProfileCandidate(result) {
    let cursor = 0;
    const pv = result[cursor++];
    const meters = CFG.dp.houseMetersW.map(() => result[cursor++]);
    const wallboxes = CFG.dp.wallboxesKW.map(() => result[cursor++]);
    const myPvDhw = CFG.dp.myPvDhwHistoryW ? result[cursor++] : [];
    const myPvHeating = CFG.dp.myPvHeatingHistoryW ? result[cursor++] : [];
    const flexibleSeries = [];
    if (Boolean(getState(`${CFG.root}.Config.WallboxesIncludedInSubmeters`)?.val)) {
        wallboxes.forEach(series => flexibleSeries.push({series, multiplier: 1000}));
    }
    if (Boolean(getState(`${CFG.root}.Config.MyPV_DHW_IncludedInSubmeters`)?.val)) {
        flexibleSeries.push({series: myPvDhw, multiplier: 1});
    }
    if (Boolean(getState(`${CFG.root}.Config.MyPV_Heating_IncludedInSubmeters`)?.val)) {
        flexibleSeries.push({series: myPvHeating, multiplier: 1});
    }
    const house = mergeSubmeterProfile(meters, flexibleSeries);
    let houseForForecast = house.totalValues;
    if (typeof readApplianceHistory === 'function' && nativeConfig.devicePrograms?.length) {
        const corrections = readApplianceHistory();
        // One sum per absolute clock quarter across all confirmed runs. A missing
        // measurement or an unconfirmed meter boundary excludes that observation.
        const clean = rows => rows.flatMap(row => {
            if (!corrections.has(row.ts)) return [row];
            const watts = corrections.get(row.ts);
            return watts !== null && watts <= row.val ? [{...row, val: row.val - watts}] : [];
        });
        houseForForecast = clean(house.totalValues);
        house.baseloadValues = clean(house.baseloadValues);
        house.estimatedBaseloadValues = clean(house.estimatedBaseloadValues);
    }
    const profiles = {pv: profile(pv), houseTotal: dayTypeProfiles(houseForForecast),
        baseload: dayTypeProfiles(house.baseloadValues)};
    const profileCounts = {
        houseTotal: Object.fromEntries(Object.entries(profiles.houseTotal)
            .map(([type, values]) => [type, values.filter(Number.isFinite).length])),
        baseload: Object.fromEntries(Object.entries(profiles.baseload)
            .map(([type, values]) => [type, values.filter(Number.isFinite).length]))
    };
    const weekdayProfilesReady = [
        'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY',
        'FRIDAY', 'SATURDAY', 'SUNDAY'
    ].every(type => profileCounts.houseTotal[type] >= 90 && profileCounts.baseload[type] >= 90);
    const ready = house.totalValues.length >= CFG.minHistorySamples
        && house.baseloadValues.length >= CFG.minHistorySamples && weekdayProfilesReady;
    return {profiles, profileCounts, house, pv, meters, ready};
}

function applyHistoryProfiles(candidate) {
    if (candidate.ready || !historyReady) {
        historyProfiles = candidate.profiles;
        historyReady = candidate.ready;
    }
    write(`${CFG.root}.History.PVSamples`, candidate.pv.length);
    write(`${CFG.root}.History.SubmeterSamples`, Math.min(...candidate.meters.map(series => series.length)));
    write(`${CFG.root}.History.Ready`, historyReady);
    write(`${CFG.root}.History.Profiles_JSON`, JSON.stringify(candidate.profileCounts));
}

const HISTORY_CACHE_MAX_AGE_MS = 36 * 3600000;
const HISTORY_CACHE_FULL_REFRESH_MS = 7 * 86400000;
let historyCacheStartup = true;
let historyCacheFullAt = 0;
let historyCacheGeneration = 0;
let historyCacheSignature = null;

async function historyCacheContract(queries) {
    const optionalTemperature = nativeConfig.loadComparisonEnabled === true
        && nativeConfig.loadComparisonTemperature !== false ? String(nativeConfig.outsideTemperatureId || '') : '';
    const backendRevision = typeof historyBackendRevision === 'function'
        ? await historyBackendRevision(CFG.sqlInstance) : null;
    const sources = await Promise.all([...queries, ...(optionalTemperature
        ? [{id: optionalTemperature, aggregation: 'average', estimateLags: false}] : [])].map(async query => {
        const {id, aggregation, estimateLags} = query;
        const settings = !id ? null : aggregation === 'power'
            ? await historySourceSettings(id, CFG.sqlInstance)
            : {enabled: await historySourceEnabled(id, CFG.sqlInstance)};
        return {key: id ? historySourceKey(id, aggregation, estimateLags) : null, aggregation,
            enabled: settings?.enabled === true, relogS: numericValue(settings?.changesRelogInterval)};
    }));
    const include = ['WallboxesIncludedInSubmeters', 'MyPV_DHW_IncludedInSubmeters', 'MyPV_Heating_IncludedInSubmeters']
        .map(key => getState(`${CFG.root}.Config.${key}`)?.val === true);
    const signature = JSON.stringify({schema: 1, sql: CFG.sqlInstance, backendRevision, days: CFG.historyDays,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        method: nativeConfig.historyProfileMethod, include, sources});
    return {signature, sources};
}

function restoreHistoryCache(snapshot, contract, start, end, queryCount) {
    const step = 900000;
    const first = Math.floor(start / step) * step;
    const last = Math.floor(end / step) * step;
    if (snapshot?.signature !== contract.signature || !Number.isSafeInteger(snapshot.builtAt)
        || !Number.isSafeInteger(snapshot.fullAt) || snapshot.fullAt <= 0 || snapshot.fullAt > snapshot.builtAt
        || snapshot.builtAt > end || end - snapshot.builtAt > HISTORY_CACHE_MAX_AGE_MS
        || !Array.isArray(snapshot.entries) || snapshot.entries.length > contract.sources.length) return false;
    const allowed = new Map(contract.sources.filter(item => item.key && item.enabled)
        .map(item => [item.key, item.aggregation]));
    const entries = new Map();
    for (const [key, item] of snapshot.entries) {
        // The SQL adapter may place temperature averages inside the interval.
        // Our own time-weighted power readings are quarter-hour-start aligned.
        const power = allowed.get(key) === 'power';
        if (!allowed.has(key) || entries.has(key) || !item
            || !Number.isSafeInteger(item.start) || !Number.isSafeInteger(item.end)
            || item.start % step || item.end % step || item.end <= first || item.end > last || item.start >= item.end
            || item.end - item.start > (CFG.historyDays + 1) * 86400000
            || !Array.isArray(item.values) || !Array.isArray(item.empty)
            || (power && item.values.length > (item.end - item.start) / step)
            || item.values.some(row => {
                const ts = numericValue(row?.ts);
                return !Number.isSafeInteger(ts) || (power && ts % step !== 0)
                    || ts < item.start || ts >= item.end || numericValue(row.val) === null;
            })
            || item.empty.some(window => !Array.isArray(window) || window.length !== 2
                || !window.every(Number.isSafeInteger) || window[0] >= window[1]
                || window[1] > item.end)) return false;
        // Older snapshots can retain an expired prefix of a provisional
        // interval. Trim the retry metadata, keeping the row checks above.
        entries.set(key, {...item, empty: clipHistoryWindows(item.empty, item.start, item.end)});
    }
    const powerSources = contract.sources.slice(0, queryCount);
    if (powerSources.some(source => source.key && (!source.enabled || !entries.has(source.key)))) return false;
    const candidate = historyProfileCandidate(powerSources.map(source =>
        (entries.get(source.key)?.values || []).filter(row => row.ts >= first && row.ts < last)));
    if (!candidate.ready) return false;
    // The retained profile is available while SQL fills the tail. Periodically
    // rebuild old populated days too, so late SQL corrections can be picked up.
    if (end - snapshot.fullAt < HISTORY_CACHE_FULL_REFRESH_MS) {
        for (const [key, item] of entries) historySourceCache.set(key, item);
        historyCacheFullAt = snapshot.fullAt;
    }
    applyHistoryProfiles(candidate);
    write(`${CFG.root}.History.LastBuild`, snapshot.builtAt);
    write(`${CFG.root}.History.Status`, 'Gepruefte Viertelstunden geladen; SQL-Aktualisierung laeuft');
    log('SQL history: stored quarter-hour values loaded; SQL refresh in background', 'info');
    buildForecast();
    return true;
}

async function buildHistory() {
    if (historyBuilding || historyUnresolvedQueries > 0) return;
    historyBuilding = true;
    write(`${CFG.root}.History.Building`, true);
    write(`${CFG.root}.History.Status`, 'SQL-Rohhistorie wird zeitgewichtet ausgewertet');

    const end = Date.now();
    const start = end - CFG.historyDays * 86400000;
    let cacheContract = null;
    const generation = ++historyCacheGeneration;
    let progress = 'preparing source list';
    const elapsedS = () => Math.max(0, (Date.now() - end) / 1000).toFixed(1);
    try {
        const queries = historyQueries();
        const historyIds = queries.map(query => query.id);
        if (typeof readHistoryCache === 'function' && typeof writeHistoryCache === 'function') {
            try {
                cacheContract = await historyCacheContract(queries);
                if (historyCacheSignature !== null && historyCacheSignature !== cacheContract.signature) {
                    historySourceCache.clear();
                    historyCacheFullAt = 0;
                }
                historyCacheSignature = cacheContract.signature;
                if (historyCacheStartup) {
                    historyCacheStartup = false;
                    if (!historyReady)
                        restoreHistoryCache(await readHistoryCache(), cacheContract, start, end, queries.length);
                }
            } catch (error) {
                log(`SQL history cache skipped: ${historyLogError(error)}`, 'info');
            }
            if (historyCacheFullAt > 0 && end - historyCacheFullAt >= HISTORY_CACHE_FULL_REFRESH_MS) {
                historySourceCache.clear();
                historyCacheFullAt = 0;
            }
        }
        if (typeof historyBackendReady === 'function' && !await historyBackendReady(CFG.sqlInstance)) {
            const error = new Error('SQL-Adapter noch nicht verbunden');
            error.backendCompletionObserved = true;
            throw error;
        }
        log(`SQL history: start; ${historyIds.length} sources, ${CFG.historyDays} days`, 'info');
        const result = [];
        for (let index = 0; index < historyIds.length; index++) {
            const id = historyIds[index];
            progress = `source ${index + 1}/${historyIds.length}: ${id}`;
            write(`${CFG.root}.History.Status`,
                `SQL-Historie ${index + 1}/${historyIds.length}: ${id}`);
            log(`SQL history: reading ${progress} (${elapsedS()} s since start)`, 'info');
            result.push(await getHistoryChunked(id, start, end, 'power', queries[index].estimateLags));
            await pause(250);
        }
        const candidate = historyProfileCandidate(result);
        const previousReady = historyReady;
        const {house, pv, ready: candidateReady} = candidate;
        applyHistoryProfiles(candidate);
        const builtAt = Date.now();
        write(`${CFG.root}.History.LastBuild`, builtAt);
        write(`${CFG.root}.History.Status`, candidateReady
            ? `Bereit (zeitgewichtet): ${house.totalValues.length} Hauslastwerte, ${house.baseloadValues.length} Grundlastwerte; ${pv.length} PV-Lernwerte`
            : `${previousReady ? 'Vorheriges vollstaendiges Profil bleibt aktiv; ' : ''}Unvollstaendige Hauslast-/Grundlast-Historie: ${house.totalValues.length} Hauslastwerte, ${house.baseloadValues.length} Grundlastwerte; vollstaendige Wochentagsprofile erforderlich`);
        log(`SQL history: completed after ${elapsedS()} s; ${candidateReady
            ? 'ready' : 'incomplete, schedule learning data will be reloaded'}; ${house.totalValues.length} household load samples, ${house.baseloadValues.length} baseload samples, ${pv.length} PV samples`,
            candidateReady ? 'info' : 'warn');
        buildForecast();
        const comparison = updateLoadComparisonHistory(house.baseloadValues, end, house.estimatedBaseloadValues);
        if (candidateReady && cacheContract) {
            if (!historyCacheFullAt) historyCacheFullAt = builtAt;
            void comparison.then(async () => {
                if (generation !== historyCacheGeneration) return;
                const current = await historyCacheContract(historyQueries());
                if (generation !== historyCacheGeneration || current.signature !== cacheContract.signature) return;
                const keys = new Set(current.sources.filter(source => source.enabled).map(source => source.key));
                const entries = [...historySourceCache].filter(([key]) => keys.has(key));
                await writeHistoryCache({signature: current.signature, builtAt, fullAt: historyCacheFullAt, entries});
            }).catch(error => log(`SQL history cache not saved: ${historyLogError(error)}`, 'info'));
        }
        if (candidateReady) {historyRetryAt = null; historyRetryAttempts = 0;}
        else scheduleHistoryRetry();
    } catch (e) {
        // Keep an already completed profile on a failed background refresh.
        // A cold start without a validated cache still has historyReady=false.
        write(`${CFG.root}.History.Ready`, historyReady);
        write(`${CFG.root}.History.Status`, `Fehler: ${e}`);
        const originalMessage = String(e?.message ?? e);
        const translatedMessage = historyLogError(e);
        const loggedError = translatedMessage === originalMessage ? String(e) : translatedMessage;
        log(`EMS observer history error after ${elapsedS()} s (${progress}): ${loggedError}`, 'warn');
        if (e.backendCompletionObserved === true) scheduleHistoryRetry();
    } finally {
        historyBuilding = false;
        write(`${CFG.root}.History.Building`, false);
    }
}

function scheduleHistoryRetry() {
    historyRetryAt = Date.now() + (historyRetryAttempts >= 3 ? 15 * 60000 : 60000);
}

function retryStartupHistory() {
    if (historyBuilding || historyRetryAt === null || Date.now() < historyRetryAt
        || historyUnresolvedQueries > 0
        || typeof historyRetryAllowed === 'function' && !historyRetryAllowed()) return;
    if (historyRetryAttempts >= 3) historyRetryAttempts = 0;
    historyRetryAt = null; historyRetryAttempts++;
    log(`SQL history: automatic history retry ${historyRetryAttempts}/3`, 'info');
    void buildHistory();
}

// The day-ahead comparison retains its own model and ledger. The optional
// production blend consumes only validated, frozen pairs and keeps the median profile.
let loadComparisonTraining = false;
let loadComparisonModel = null;
let loadComparisonSignature = '';
function loadComparisonContract() {
    // Keep the source identity stable: issued forecasts must remain frozen
    // when only actual aggregation changes. New entries declare their method.
    const programs = typeof applianceHistorySources === 'function' ? applianceHistorySources(nativeConfig.devicePrograms) : [];
    return JSON.stringify({version: 2, ...(programs.length ? {programs} : {}), meters: CFG.dp.houseMetersW, wallboxes: CFG.dp.wallboxesKW,
        dhw: CFG.dp.myPvDhwHistoryW, heating: CFG.dp.myPvHeatingHistoryW,
        subtract: ['WallboxesIncludedInSubmeters', 'MyPV_DHW_IncludedInSubmeters', 'MyPV_Heating_IncludedInSubmeters']
            .map(key => getState(`${CFG.root}.Config.${key}`)?.val === true),
        temperature: nativeConfig.loadComparisonTemperature !== false ? nativeConfig.outsideTemperatureId : null,
        sql: CFG.sqlInstance, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone});
}
function readFrozenBaseloadBlend(now, from, to) {
    if (nativeConfig.loadComparisonEnabled !== true || typeof loadForecastComparison === 'undefined'
        || typeof loadComparisonAllowed === 'function' && !loadComparisonAllowed()) return new Map();
    const state = getState(`${CFG.root}.Forecast.LoadComparison.Ledger_JSON`);
    if (state?.ack !== true || (state.q !== undefined && state.q !== 0)) return new Map();
    return loadForecastComparison.frozenBlendSlots(state.val, loadComparisonContract(), now, from, to, nativeConfig.historyProfileMethod === 'median-lasso-adaptive');
}
function loadComparisonWrite(name, value) {write(`${CFG.root}.Forecast.LoadComparison.${name}`, value);}
function publishLoadComparison(now = Date.now()) {
    if (typeof nativeConfig === 'undefined' || nativeConfig.loadComparisonEnabled !== true
        || typeof loadComparisonAllowed === 'function' && !loadComparisonAllowed()) return;
    if (!loadComparisonModel?.ready) return;
    if (loadComparisonSignature !== loadComparisonContract()) {
        loadComparisonWrite('Ready', false); loadComparisonWrite('Forecast_JSON', '{}');
        loadComparisonWrite('Status', 'Quellen geaendert; warte auf neue SQL-Lernbasis'); return;
    }
    if (now - loadComparisonModel.diagnostics.trainedAt > 36 * 3600000) {
        loadComparisonWrite('Ready', false); loadComparisonWrite('Status', 'Lernbasis aelter als 36 Stunden; keine neue Vergleichsprognose'); return;
    }
    const raw = getState(`${CFG.root}.Forecast.LoadComparison.Ledger_JSON`)?.val;
    const entries = loadForecastComparison.restore(raw, loadComparisonSignature, now);
    const interpolations = loadForecastComparison.restore(raw, loadComparisonSignature, now, 'interpolations');
    const weather = weatherHours();
    const entry = {...loadForecastComparison.issue(loadComparisonModel, now,
        ts => nearestWeather(weather, ts)?.temperatureC ?? null), historyAggregation: 'time-weighted-hold-v1'};
    const adaptive = loadForecastComparison.adaptiveWeight(entries, loadComparisonModel.values, now);
    if (adaptive.status === 'qualified') entry.adaptive = adaptive;
    if (!entries.some(previous => previous.start === entry.start) && entry.slots.length === 96
        && entry.slots.every(row => Number.isFinite(row.medianW) && Number.isFinite(row.lassoW))) entries.push(entry);
    const current = entries.find(previous => previous.start === entry.start);
    let candidate = interpolations.find(previous => previous.start === entry.start);
    if (!current && !candidate && entry.issuedAt < entry.start) {
        const interpolation = loadForecastComparison.lassoInterpolation(entry.slots);
        if (interpolation) {
            candidate = {...entry, interpolation};
            interpolations.push(candidate);
        }
    }
    const forecast = current || {date: entry.date, slots: entry.slots, issuedAt: null};
    const output = candidate ? {...forecast, lassoInterpolation: {
        issuedAt: candidate.issuedAt, ...candidate.interpolation,
        slots: candidate.slots.map(row => ({timestamp: row.timestamp,
            valueW: row.lassoW ?? candidate.interpolation.valueW}))
    }} : forecast;
    loadComparisonWrite('Ledger_JSON', JSON.stringify({schema: 1, signature: loadComparisonSignature,
        entries: entries.slice(-16), ...(interpolations.length ? {interpolations: interpolations.slice(-16)} : {})}));
    loadComparisonWrite('Ready', Boolean(current));
    loadComparisonWrite('Forecast_JSON', JSON.stringify(output));
    const status = current
        ? `Vergleich fuer ${new Date(entry.start).toLocaleDateString('de-DE')}; Median / Lasso; vorab gespeichert`
        : 'Warte auf vollstaendige Tagesprognose: Luecken bei Lags, Median oder Wetter; keine Nullauffuellung';
    loadComparisonWrite('Status', candidate ? `${status}; Lasso mit einer interpolierten Viertelstunde separat gespeichert` : status);
}
async function updateLoadComparisonHistory(rows, now, estimatedRows = []) {
    if (typeof nativeConfig === 'undefined' || nativeConfig.loadComparisonEnabled !== true
        || typeof loadForecastComparison === 'undefined' || loadComparisonTraining
        || typeof loadComparisonAllowed === 'function' && !loadComparisonAllowed()) return;
    loadComparisonTraining = true;
    loadComparisonWrite('Status', 'Lasso-Vergleich wird trainiert; Produktion bleibt unveraendert');
    try {
        const signature = loadComparisonContract();
        const useTemperature = nativeConfig.loadComparisonTemperature !== false;
        let temperatures = [];
        if (useTemperature) {
            const id = nativeConfig.outsideTemperatureId;
            if (!id || await historySourceEnabled(id, CFG.sqlInstance) !== true)
                throw new Error('Aussentemperatur nicht in SQL aktiviert');
            temperatures = await getHistoryChunked(id, now - Math.min(CFG.historyDays, 84) * 86400000, now, 'average');
        }
        const model = await loadForecastComparison.train(rows, now, historicDayType, temperatures, useTemperature,
            () => typeof loadComparisonAllowed !== 'function' || loadComparisonAllowed());
        if (signature !== loadComparisonContract() || typeof loadComparisonAllowed === 'function' && !loadComparisonAllowed()) return;
        if (model.ready) {
            model.estimatedValues = loadForecastComparison.cleanRows(estimatedRows, now);
            model.diagnostics.historyAggregation = 'time-weighted-hold-v1';
            model.diagnostics.forecastLagGapLimit_s = LASSO_MAX_ESTIMATED_GAP_MS / 1000;
        }
        loadComparisonModel = model; loadComparisonSignature = signature;
        loadComparisonWrite('Model_JSON', JSON.stringify(model.diagnostics || {reason: model.reason, samples: model.samples, days: model.days}));
        const raw = getState(`${CFG.root}.Forecast.LoadComparison.Ledger_JSON`)?.val;
        const entries = loadForecastComparison.restore(raw, signature, now);
        const interpolations = loadForecastComparison.restore(raw, signature, now, 'interpolations');
        const evaluation = loadForecastComparison.score(entries, rows, now, interpolations);
        evaluation.actualAggregation = 'time-weighted-hold-v1';
        evaluation.days.forEach(day => {day.forecastHistoryAggregation = entries.find(entry => entry.date === day.date)
            ?.historyAggregation || 'legacy-point-average';});
        loadComparisonWrite('Evaluation_JSON', JSON.stringify(evaluation));
        const complete = evaluation.days.filter(day => day.complete);
        const dailyResult = complete.length
            ? complete.slice(-3).map(day => {
                const ensemble = (label, metric) => metric.pairedSlots === 96
                    ? `; ${label} MAE ${Math.round(metric.maeW)} W, Energieabweichung ${metric.energyBiasKWh.toFixed(2)} kWh`
                    : `; ${label} nicht verfuegbar (${metric.pairedSlots}/96)`;
                return `${day.date}: Median MAE ${Math.round(day.median.maeW)} W; Lasso MAE ${Math.round(day.lasso.maeW)} W; Energieabweichung ${day.median.energyBiasKWh.toFixed(2)} / ${day.lasso.energyBiasKWh.toFixed(2)} kWh`
                    + ensemble('50/50', day.blend) + ensemble('Lasso-Energie/Median-Verlauf', day.hybrid);
            }).join('\n')
            : `Noch kein vollstaendiger vorab prognostizierter Tag bewertet; ${evaluation.days.length} abgeschlossene Tage mit Vergleichseintrag, Luecken bleiben unbekannt`;
        const interpolationResult = evaluation.lassoInterpolationDays.slice(-3).map(day => {
            const gap = day.gap;
            const time = new Date(gap.timestamp).toLocaleTimeString('de-DE', {hour: '2-digit', minute: '2-digit'});
            const error = value => Math.round(Math.abs(value - gap.actualW));
            return gap.actualW === null
                ? `${day.date} ${time}: kein gueltiger Istwert fuer die interpolierte Viertelstunde`
                : `${day.date} ${time}: interpoliertes Lasso ${error(gap.lassoInterpolatedW)} W Fehler, Median ${error(gap.medianW)} W Fehler`;
        });
        loadComparisonWrite('Result', [dailyResult, ...interpolationResult,
            ...evaluation.windows.map(loadForecastComparison.windowText),
            'Adaptiver Vergleich: ' + evaluation.adaptive.status + '; Lasso-Gewicht '
                + Math.round(100 * evaluation.adaptive.lassoWeight) + '%; vorwaerts gepruefte Tage '
                + evaluation.adaptive.validationDays + '; 50/50 bleibt ohne Nachweis erhalten.'].join('\n\n'));
        loadComparisonWrite('Ready', false);
        if (model.ready) publishLoadComparison();
        else loadComparisonWrite('Status', `Lasso noch nicht bereit: ${model.reason}; mindestens 28 Tage mit vollstaendigen Merkmalen erforderlich`);
    } catch (error) {
        if (typeof loadComparisonAllowed === 'function' && !loadComparisonAllowed()) return;
        loadComparisonModel = null;
        loadComparisonWrite('Ready', false);
        loadComparisonWrite('Status', `Vergleich nicht verfuegbar: ${error.message || error}`);
    } finally {loadComparisonTraining = false;}
}
