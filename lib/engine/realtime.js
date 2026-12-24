/* NVP allocation for observer mode and explicitly armed production outputs.
 * The configured slow cycle calculates budgets; output controllers own writes.
 */
'use strict';

const parsedPlanSeries = new Map();
function parsePlanSeries(id) {
    let raw;
    try { raw = getState(id)?.val; } catch { return []; }
    if (typeof raw !== 'string') {
        parsedPlanSeries.delete(id);
        return Array.isArray(raw) ? raw : [];
    }
    const cached = parsedPlanSeries.get(id);
    if (cached?.raw === raw) return cached.series;
    let series;
    try { series = JSON.parse(raw); } catch { /* An invalid replacement revokes the old series. */ }
    if (!Array.isArray(series)) series = [];
    const first = series[0]?.timestamp;
    const regular = Number.isSafeInteger(first) && first > 0 && Number.isSafeInteger(first + series.length * 900000)
        && series.every((item, index) => item?.timestamp === first + index * 900000);
    parsedPlanSeries.set(id, {raw, series, first: regular ? first : null});
    return series;
}

function currentPlanItem(name, now, field = 'valueW') {
    const id = `${CFG.root}.Plan.${name}_48h_JSON`;
    const series = parsePlanSeries(id);
    const cached = parsedPlanSeries.get(id);
    let selected = null;
    if (cached?.series === series && cached.first !== null && Number.isSafeInteger(now)) {
        selected = series[Math.floor((now - cached.first) / 900000)];
    } else {
        // Older, unaligned, overlapping and mutable inputs retain their original selection rules.
        for (const item of series) {
            const timestamp = Number(item?.timestamp);
            if (!Number.isFinite(timestamp) || timestamp <= 0 || timestamp > now
                || now >= timestamp + 15 * 60000) continue;
            if (!selected || timestamp > Number(selected.timestamp)) selected = item;
        }
    }
    if (!selected) return null;
    if (name !== 'PVBoost') {
        const value = selected[field];
        if ((typeof value !== 'number' && !(typeof value === 'string' && value.trim()))
            || !Number.isFinite(Number(value))) return null;
    }
    if (selected.pvHeadroom && /^Wallbox[0-2]$/.test(name)) {
        const {baseA, stepW, from} = selected.pvHeadroom;
        if (Number.isInteger(baseA) && baseA > 0 && Number.isInteger(selected.currentA) && selected.currentA > baseA
            && Number.isFinite(stepW) && stepW > 0 && Number.isFinite(from)
            && from >= selected.timestamp && from < selected.timestamp + 900000) {
            const currentA = now >= from ? selected.currentA : selected.currentA - 1;
            return {...selected, currentA, valueW: currentA * stepW};
        }
    }
    return selected;
}

function freshPlanItem(name, plan, now, field = 'valueW') {
    const r = CFG.root;
    if (measurementFallbackActive) return null;
    plan = plan || currentPlanItem(name, now, field);
    const source = getState(`${r}.Plan.${name}_48h_JSON`);
    const updated = numericValue(getState(`${r}.Plan.LastUpdate`)?.val);
    if (getState(`${r}.Plan.Valid`)?.val !== true || !source || source.ack !== true
        || source.q !== undefined && Number(source.q) !== 0
        || updated === null || updated <= 0 || updated > now + 1000 || now - updated > 20 * 60000
        || !plan || !Number.isFinite(Number(plan.timestamp)) || Number(plan.timestamp) > now
        || now >= Number(plan.timestamp) + 15 * 60000) return null;
    return plan;
}

// A forecast is never a durable permission to import. Revalidate the current
// interval, tariff and the vehicle session immediately before using its watts.
function priceChargingAuthorization(device, plan = null, now = Date.now()) {
    const r = CFG.root;
    const enabled = getState(`${r}.Config.${device}PriceChargingEnabled`)?.val === true;
    const denied = reason => ({enabled, allowed: false, gridW: 0, reason});
    // A confirmed one-off booking can authorize its own purchases with the
    // optional wallbox price switch off. Ordinary plans still need that switch.
    const booked = device !== 'Battery' && (plan || (getState(`${r}.Vehicles.${device}.DepartureTrip_JSON`)?.val
        && currentPlanItem(device, now)))?.bookedPurchase === true;
    if (!enabled && !booked) return denied('Preisladung deaktiviert');
    if (measurementFallbackActive) return denied('Istwertverteilung ohne Preisfahrplan');
    plan = freshPlanItem(device === 'Battery' ? 'BatteryPower' : device, plan, now);
    if (!plan) return denied('Aktueller Preisfahrplan fehlt/veraltet');
    const watts = numericValue(plan.gridChargeW), limit = numericValue(plan.priceLimitCt);
    if (plan.priceOptimized !== true || watts === null || watts <= 0 || limit === null)
        return denied('Kein Netzladefenster');
    if (plan.priceChargeUntil !== undefined && (!Number.isFinite(Number(plan.priceChargeUntil))
        || now >= Number(plan.priceChargeUntil))) return denied('Ladezeit im Preisfenster beendet');
    const price = typeof evaluatePriceAt === 'function' ? evaluatePriceAt(now) : {valid: false};
    const maximum = numericValue(getState(`${r}.Config.${device}PriceMax_ct_kWh`)?.val);
    const readinessPurchase = device !== 'Battery' && plan.readinessPurchase === true;
    if (!price.valid || !Number.isFinite(price.totalCt) || price.totalCt > limit + 0.001
        || !booked && (maximum === null || !readinessPurchase && maximum !== 0 && price.totalCt > maximum + 0.001))
        return denied('Aktueller Gesamtpreis fehlt oder Preisfreigabe ueberschritten');
    if (device === 'Battery') {
        const headMode = typeof batteryHeadsMode === 'function' && batteryHeadsMode();
        const profile = headMode && typeof batteryPlanningProfile === 'function' ? batteryPlanningProfile() : null;
        const measured = headMode ? null : typeof batteryCoherentMeasurement === 'function'
            ? batteryCoherentMeasurement(CFG.dp.batterySoc, 5 * 60000) : getState(CFG.dp.batterySoc);
        const soc = headMode ? profile?.valid && profile.capacityValid ? profile.soc : null
            : measured?.ack === true && !measured.q ? numericValue(measured.val) : null;
        const target = numericValue(plan.targetSoCPct);
        const gridMaximum = readNumber(`${r}.Config.BatteryPriceMaxSoC_pct`, 100);
        if (!Number.isFinite(soc) || target === null || target <= 0 || target > 100
            || gridMaximum < 0 || gridMaximum > 100 || soc >= Math.min(target, gridMaximum, currentBatteryOperatingLimits(now)?.evening ?? 100))
            return denied('Speicher-Preisziel erreicht oder SoC/Preisziel ungueltig');
    } else {
        const wb = Number(device.slice(-1)), vehicle = vehicleState(wb);
        if (booked) {
            const trip = vehicle.datedTrip, proof = plan.bookedTariff;
            const sample = vehicleSocSample(wb, now);
            const soc = bookedChargeSoc(datedWallboxTrip(wb), sample, vehicle.departureMeter,
                vehicle.readinessSocPct ?? sample.value);
            if (!trip?.tariffManaged || !trip.allowGrid || !vehicle.release || !vehicle.socValid
                || proof?.key !== trip.key || proof.connectedSince !== wallboxConnectionSince(wb)
                || !sample.valid || !(now < trip.at && soc < Math.min(trip.gridGoal, proof.gridCeilingSoc ?? proof.ceilingSoc)))
                return denied('Termin, Fahrzeug oder Restbedarf seit Preisplanung geaendert');
            return {enabled: true, allowed: true, gridW: watts, totalCt: price.totalCt, plan,
                bookedThreePhaseKey: plan.phases === 3 ? trip.key : null,
                reason: 'Preisfenster fuer gebuchte Abfahrt freigegeben'};
        }
        if ((vehicle.datedTrip?.at || plan.priceDepartureAt !== undefined || wallboxReadinessEnabled(wb))
            && (plan.priceDepartureAt ?? plan.readyBy?.departureAt) !== vehicle.priceDeadlineTimestamp)
            return denied('Abfahrtsfrist seit Preisplanung geaendert');
        const soc = vehicle.readinessSocPct ?? vehicle.socPct;
        if (vehicle.datedTrip?.at && (!vehicle.socValid || soc >= vehicle.datedTrip.gridGoal))
            return denied('Netzladeziel der einmaligen Abfahrt erreicht');
        if (readinessPurchase && (!vehicle.socValid || soc >= vehicle.minimumSocPct
            || !wallboxReadinessPolicy(wb, vehicle.minimumSocPct, now, vehicle, null, soc)))
            return denied('Bereitschaftsziel erreicht oder Abfahrtsfreigabe ungueltig');
        if (!vehicle.release || vehicle.priceSessionValid !== true || !vehicle.priceSessionId
            || plan.priceSessionId !== vehicle.priceSessionId
            || !Number.isFinite(vehicle.priceRemainingKWh) || vehicle.priceRemainingKWh <= 0)
            return denied('Fahrzeug-Preisbedarf/Stecksession nicht mehr gueltig');
    }
    return {enabled, allowed: true, gridW: watts, totalCt: price.totalCt, plan,
        reason: 'Aktueller Brutto-Gesamtpreis und Preisfahrplan freigegeben'};
}

function wallboxManualEnergyAuthorization(wb) {
    const enabled = getState(`${CFG.root}.Config.Wallbox${wb}PriceChargingEnabled`)?.val === true;
    const quota = numericValue(getState(`${CFG.root}.Config.Wallbox${wb}PriceEnergy_kWh`)?.val);
    if (!enabled || quota === null || quota <= 0) return false;
    const vehicle = vehicleState(wb);
    // The session tracker rejects a formerly known SoC becoming invalid.
    // A genuine no-SoC car can use its bounded quota with PV as well as with
    // an explicitly authorized purchase, without needing a price window.
    return !vehicle.socValid && vehicle.release && vehicle.priceSessionValid === true
        && Number.isFinite(vehicle.priceRemainingKWh) && vehicle.priceRemainingKWh > 0;
}

function batteryPriceDischargeFloor(now = Date.now()) {
    if (typeof batteryLowTariffActive === 'function' && batteryLowTariffActive(now)) return 100;
    const reserveFloor = typeof batteryForecastReserve === 'function' && batteryForecastReserve(now)
        ? BATTERY_FORECAST_RESERVE_SOC : 0;
    const priceCharging = getState(`${CFG.root}.Config.BatteryPriceChargingEnabled`)?.val === true;
    const highTariffReserve = getState(`${CFG.root}.Config.BatteryHighTariffReserveEnabled`)?.val === true;
    if (!priceCharging && !highTariffReserve) return reserveFloor;
    const plan = currentPlanItem('BatteryPower', now);
    const updated = numericValue(getState(`${CFG.root}.Plan.LastUpdate`)?.val);
    const floor = numericValue(plan?.dischargeFloorPct);
    // Retain bought energy when the price-charging schedule is unknown.
    if (measurementFallbackActive || getState(`${CFG.root}.Plan.Valid`)?.val !== true || updated === null
        || updated <= 0 || now - updated > 20 * 60000 || updated > now + 1000
        || floor === null || floor < 0 || floor > 100) return priceCharging ? 100 : reserveFloor;
    if (!priceCharging && (plan?.highTariffReserve !== true || plan.forecastValid !== true
        || getState(`${CFG.root}.Plan.BatteryForecastValid`)?.val !== true)) return reserveFloor;
    return Math.max(reserveFloor, floor);
}

function batteryPriceSafeTarget(rawTarget, now = Date.now()) {
    if (!(rawTarget > 0)) return rawTarget;
    const allocated = Math.max(0, readNumber(`${CFG.root}.Control.BatteryPriceGridCharge_W`, 0));
    const pvW = Math.max(0, rawTarget - allocated);
    if (allocated <= 0) return pvW;
    const current = priceChargingAuthorization('Battery', null, now);
    return pvW + Math.min(rawTarget, allocated, current.gridW);
}

function priceProtectedPeerImportW() {
    if (typeof coordinatedEnergyEnabled !== 'function' || !coordinatedEnergyEnabled()) return 0;
    const r = CFG.root;
    const actualBattery = typeof batteryMeasuredPowerW === 'function' ? batteryMeasuredPowerW() : 0;
    const reservePVW = Math.max(0, readNumber(`${r}.Control.BatteryForecastReserveCharge_W`, 0)
        - readNumber(`${r}.Control.BatteryForecastReserveGridCharge_W`, 0));
    const batteryW = Math.min(Math.max(0, (actualBattery || 0) - reservePVW),
        Math.max(0, readNumber(`${r}.Control.BatteryPriceGridCharge_W`, 0),
            readNumber(`${r}.Control.BatteryReserveGridCharge_W`, 0)));
    const loads = typeof coordinatedConsumptionLoads === 'function' ? coordinatedConsumptionLoads() : null;
    // Heater reservations include pending commands, so use the real AC
    // measurements here rather than the command/high-water values.
    const dhw = (CFG.dp.myPvDhwOutputW || []).map(id => freshDhwNumber(id, 120000));
    const heating = typeof heatingActualPower === 'function' ? heatingActualPower() : null;
    const actualHeatW = dhw.every(Number.isFinite) ? dhw.reduce((sum, w) => sum + w, 0)
        + (heating?.valid ? heating.totalW : 0) : 0;
    const heatW = loads?.valid ? Math.min(Math.max(0, readNumber(`${r}.Control.HeaterCheapGridAllocation_W`, 0)),
        Math.max(0, actualHeatW - readNumber(`${r}.Control.HeaterPVAllocation_W`, 0))) : 0;
    return batteryW + heatW;
}

function clamp(value, minimum, maximum) { return Math.max(minimum, Math.min(maximum, value)); }


function freshConstraintValue(id, maxAgeMs = CFG.dataMaxAgeMs) {
    if (!id || !existsState(id)) return null;
    const state = getState(id);
    if (!state || state.val === null || state.val === '' || state.ack === false
        || (state.q && state.q !== 0) || !Number.isFinite(state.ts) || state.ts <= 0
        || state.ts > Date.now() + 1000 || Date.now() - state.ts > maxAgeMs) return null;
    return state.val;
}

function staticConstraintValue(id) {
    if (!id || !existsState(id)) return null;
    const state = getState(id);
    if (!state || state.val === null || state.val === '' || state.ack === false
        || (state.q && state.q !== 0) || Number(state.ts || 0) > Date.now() + 1000) return null;
    return state.val;
}

function heatPumpPowerMeasurement(now = Date.now()) {
    const scope = String(nativeConfig.heatPumpPowerScope ?? 'total');
    if (typeof heatPumpTelemetryParser !== 'object'
        || typeof heatPumpTelemetryParser.evaluateHeatPumpPower !== 'function')
        return {valid: false, watts: null, scope, ageS: null, reason: 'WP-Leistungspruefung nicht verfuegbar'};
    const id = String(nativeConfig.heatPumpPowerId || CFG.dp.heatPumpPower || '').trim();
    const ageState = getState(`${CFG.root}.Config.HeatPumpPowerMaxAge_s`);
    const ageS = ageState ? numericValue(ageState.val) : numericValue(nativeConfig.heatPumpPowerMaxAgeS ?? 30);
    return heatPumpTelemetryParser.evaluateHeatPumpPower({id, scope, now,
        unit: String(nativeConfig.heatPumpPowerUnit ?? 'W'), maxAgeMs: ageS === null ? NaN : ageS * 1000,
        state: id ? getState(id) : null});
}

function currentConsumptionLimit() {
    if (nativeConfig.par14aAccountingMode !== undefined && nativeConfig.par14aAccountingMode !== 'legacyGross')
        return typeof currentGridGroupLimit === 'function' ? currentGridGroupLimit()
            : {groupNet: true, valid: false, active: true, budgetW: 0, snapshot: null, reason: 'Gruppen-Netzbilanzmodul fehlt'};
    const legacyConfigured = Boolean(CFG.dp.par14a);
    const lpcConfigured = Boolean(CFG.dp.lpcState || CFG.dp.lpcLimit);
    const legacyValue = staticConstraintValue(CFG.dp.par14a);
    const legacyBoolean = [true, 1, '1'].includes(legacyValue) ? true
        : [false, 0, '0'].includes(legacyValue) ? false : null;
    const legacyActive = !legacyConfigured || legacyBoolean === null ? legacyBoolean
        : nativeConfig.par14aActiveHigh === false ? !legacyBoolean : legacyBoolean;
    const limitValue = freshConstraintValue(CFG.dp.lpcLimit);
    const legacyBudget = gridConstraints.binaryContactBudget(nativeConfig,
        freshConstraintValue(CFG.dp.par14aLimit, 15000));
    write(`${CFG.root}.Control.GridOperatorCalculation_JSON`, JSON.stringify({...legacyBudget,
        accounting: 'conservative-gross-ceiling; no own-generation uplift', lpcRecalculated: false}));
    const result = gridConstraints.evaluateConsumptionLimit({
        legacyConfigured,
        legacyActive,
        legacyLimitW: Number(nativeConfig.par14aLimitW ?? 4200), legacyBudget,
        lpcConfigured,
        lpcState: freshConstraintValue(CFG.dp.lpcState),
        lpcLimitW: limitValue === null ? null : Number(limitValue)
    });
    if (!result.valid || !result.active
        || !Boolean(getState(`${CFG.root}.Devices.HeatPump.Present`)?.val)) return result;
    const power = heatPumpPowerMeasurement();
    if (!power.valid || power.scope !== 'total') {
        return {valid: false, active: true, budgetW: 0,
            reason: 'Wärmepumpenleistung für gemeinsames LPC-Budget fehlt/ungueltig: '
                + (power.scope === 'inverter' ? 'Inverter-Teilleistung ist keine Gesamtleistung' : power.reason)};
    }
    const measuredW = power.watts;
    const remainingW = Math.max(0, result.budgetW - measuredW);
    return {...result, budgetW: Math.floor(remainingW),
        reason: `${result.reason}; Wärmepumpe ${Math.round(measuredW)} W; Wallbox-Rest ${Math.floor(remainingW)} W`};
}

function publishConsumptionLimit(limit) {
    write(`${CFG.root}.Control.GridOperatorLimitActive`, limit.active);
    write(`${CFG.root}.Control.GridOperatorBudget_W`, limit.groupNet
        ? limit.snapshot?.netBudgetW ?? (limit.active ? 0 : -1) : limit.budgetW === null ? -1 : limit.budgetW);
    write(`${CFG.root}.Control.GridOperatorStatus`, limit.reason);
}

let realtimeParallelActive = false;
let lastSlowUpdate = 0;
let lastConsumptionBudgetW = Infinity;
let lastGroupConsumptionKey = '';
let stableWallboxPhases = [null, null, null];
let lastPhaseChangeAt = [0, 0, 0];
const lastRealPhaseChangeAt = [0, 0, 0];
const wallboxRealPhaseCandidate = [0, 1, 2].map(() => ({phase: 0, since: 0, lastObservationAt: 0}));
const wallboxRealPhaseEpisode = [false, false, false];
const wallboxPhaseDecision = [{}, {}, {}];
const wallboxStartPreparation = [null, null, null];
let wallboxStartCandidateSince = [0, 0, 0];
// A short, observed PV/battery budget dip may pause an ordinary cold start.
// No elapsed time during a dip is credited toward the start qualification.
const WALLBOX_START_SOFT_PAUSE_MS = 15000;
const WALLBOX_START_TOTAL_PAUSE_MS = 30000;
const wallboxStartSoftPause = [null, null, null];
function clearWallboxStartCandidate(wb) {
    wallboxStartCandidateSince[wb] = 0;
    wallboxStartSoftPause[wb] = null;
}

function advanceWallboxStartPause(wb, now, phases, minimumW, shortfall) {
    const observation = wallboxStartSoftPause[wb];
    if (!observation || observation.phases !== phases || observation.minimumW !== minimumW
        || wallboxStartCandidateSince[wb] <= 0) return false;
    const elapsed = now - observation.lastAt;
    if (elapsed < 0 || elapsed > wallboxHandoffMaximumGapMs()) return false;
    const pausedAt = observation.pausedAt ?? observation.lastAt;
    if (now - pausedAt > WALLBOX_START_SOFT_PAUSE_MS
        || observation.totalMs + elapsed > WALLBOX_START_TOTAL_PAUSE_MS) return false;
    // Include both boundary intervals conservatively: the actual instant of
    // loss/recovery between samples is unknown.
    wallboxStartCandidateSince[wb] += elapsed;
    observation.totalMs += elapsed;
    observation.lastAt = now;
    observation.pausedAt = shortfall ? pausedAt : null;
    return true;
}
let batteryWallboxStartTransfer = null;
let batteryWallboxStartFailure = null;
const wallboxStartHistory = [0, 1, 2].map(() => ({armedCount: 0, resetCount: 0,
    lastArmedAt: null, lastResetAt: null, lastResetReason: '', lastResetBudgetW: null}));
function resetWallboxStartCandidate(wb, reason, now = Date.now(), budgetW = null) {
    if (wallboxStartCandidateSince[wb] > 0) {
        Object.assign(wallboxStartHistory[wb], {resetCount: wallboxStartHistory[wb].resetCount + 1,
            lastResetAt: now, lastResetReason: reason, lastResetBudgetW: budgetW});
    }
    clearWallboxStartCandidate(wb);
    if (batteryWallboxStartTransfer?.wb === wb) batteryWallboxStartTransfer = null;
    if (['control-reset', 'parallel-ineligible', 'selection-lost'].includes(reason))
        wallboxStartPreparation[wb] = null;
}
let wallboxRunStartedAt = [0, 0, 0];
let wallboxOutputWasActive = [false, false, false];
let wallboxLastHandoffSince = [0, 0, 0];
let wallboxManualHandoff = null;
let lastSelectedRealtimeWallbox = -1;
// A vehicle change may reuse a running charge's start qualification, but only
// after this engine saw a genuine inactive-to-active edge or independently
// verified a completed current-process adoption. Retained flags are insufficient.
const wallboxVehicleHandoffObservation = [0, 1, 2].map(() => ({inactiveObserved: false,
    inactiveAt: 0, wasActive: false, qualified: false, lastActiveAt: 0, lastObservationAt: 0,
    adoptedGeneration: 0, episodeIdentity: null, recovery: null, responseFaultAt: 0}));
let wallboxHandoffSessionStartedAt = Date.now();
let wallboxVehicleHandoff = null;
let wallboxDisconnectedDonor = null;
let wallboxParallelPriorityHandoff = null;
let wallboxParallelPriorityRequest = null;
const wallboxReplugObservation = [null, null, null];
const wallboxUptakeObservation = [null, null, null];
const wallboxUptakeStarts = [null, null, null];
const wallboxMinimumPvRise = [null, null, null];
const MINIMUM_PV_RISE_MS = 45000;

function wallboxHandoffMaximumGapMs() {
    return Math.min(10000, Math.max(2,
        readNumber(`${CFG.root}.Config.SlowControlCycle_s`, 5)) * 1000 + 2000);
}

// After a running minimum charge falls back, qualify each additional amp
// against successive meter readings. A brief higher peak must neither earn
// extra amps nor restart the observation for a lower, sustained step.
function qualifyMinimumPvRise(wb, targetA, supportedA, minimumA, currentA, phases, now, gridSample) {
    let state = wallboxMinimumPvRise[wb];
    const session = wallboxConnectionSince(wb);
    if (state && (state.session !== session || state.phases !== phases)) state = null;
    if (!state) {
        wallboxMinimumPvRise[wb] = null;
        // Adopt an existing allocation until the first observed trough.
        if (targetA > minimumA && targetA >= currentA - 1) return targetA;
        state = {session, phases, since: [], filtering: false, approvedA: currentA, lastAt: now, sampleAt: 0};
        wallboxMinimumPvRise[wb] = state;
    }
    if (!state.filtering) {
        // A funded single-amp correction already has its own electrical
        // confirmation. Start filtering when the budget moves several amps.
        if (supportedA <= currentA + 1 && targetA >= currentA - 1) return targetA;
        state.filtering = true;
        state.approvedA = Math.min(currentA, targetA);
    }
    const grid = gridSample || realtimeGridMeasurement();
    const sampleAt = grid.valid && !grid.held && grid.sourceTs?.length === 2 ? Math.min(now, ...grid.sourceTs) : 0;
    if (!sampleAt || sampleAt < state.sampleAt || sampleAt - state.sampleAt > SMA_GRID_MAX_AGE_MS
        || now < state.lastAt || now - state.lastAt > wallboxHandoffMaximumGapMs()) state.since.length = 0;
    state.lastAt = now;
    state.sampleAt = sampleAt;
    // A pending electrical response can briefly lower the raw allocation.
    // Holding an existing command within today's budget is not an increase.
    state.approvedA = Math.min(targetA, Math.max(minimumA, currentA, state.approvedA));
    supportedA = Math.max(targetA, supportedA);
    state.since.length = supportedA + 1;
    if (sampleAt) {
        for (let amp = state.approvedA + 1; amp <= supportedA; amp++) {
            state.since[amp] ??= now;
            if (sampleAt - state.since[amp] >= MINIMUM_PV_RISE_MS && amp <= targetA) state.approvedA = amp;
        }
    }
    if (state.approvedA === supportedA && currentA === supportedA && currentA > minimumA)
        wallboxMinimumPvRise[wb] = null;
    return state.approvedA;
}

// A witnessed charge may reach zero before the driver confirms charger Finish.
// Preserve its original age only long enough for the 10-second confirmation
// and two control cycles. A retained pause cannot create a charging episode.
function wallboxFinishedHandoffWindowMs() {
    return 10000 + 2 * wallboxHandoffMaximumGapMs();
}

function wallboxFinishedPause(wb, now, proof = null) {
    const base = `${CFG.root}.Devices.Wallbox${wb}`;
    const good = state => state?.ack === true && !state.q && Number.isFinite(state.ts)
        && state.ts > 0 && state.ts <= now + 1000;
    const paused = getState(`${base}.NoDrawPaused`);
    const marker = getState(`${base}.NoDrawPause_JSON`);
    if (!good(paused) || paused.val !== true || !good(marker)) return null;
    const pause = wallboxAllocationPolicy.finishedPause(marker.val, now);
    if (!pause || proof && (proof.lastActiveAt <= 0 || pause.at < proof.lastActiveAt
        || now < proof.lastActiveAt
        || now - proof.lastActiveAt > wallboxFinishedHandoffWindowMs())) return null;
    return pause;
}

function wallboxHandoffShadowValid() {
    // The shadow controller supplies this private current-frame flag before
    // allocation; neither a published Debug state nor real foreign load is a
    // valid substitute for an unknown electrical model response.
    return typeof getActualState !== 'function'
        || typeof shadowElectricalResponseValid === 'boolean' && shadowElectricalResponseValid;
}

function wallboxHandoffSourceValid(wb, now, running = false, sessionInactiveAt = 0,
    disconnected = false, responseFault = false) {
    const maxAgeMs = Math.max(5, Number(nativeConfig.wallboxMeasurementMaxAgeS) || 30) * 1000;
    const good = state => state?.ack === true && !state.q && Number.isFinite(state.ts)
        && state.ts > 0 && state.ts <= now + 1000;
    const freshNumber = id => {
        const state = id ? getState(id) : null;
        return good(state) && now - state.ts <= maxAgeMs ? numericValue(state.val) : null;
    };
    const base = `${CFG.root}.Devices.Wallbox${wb}`;
    const active = getState(`${base}.OutputActive`), owned = getState(`${base}.OutputOwned`);
    const fault = getState(`${base}.OutputFault`)?.val;
    if (!good(active) || typeof active.val !== 'boolean' || !good(owned)
        || typeof owned.val !== 'boolean'
        || fault && !(responseFault && fault === wallboxAllocationPolicy.RUNNING_CURRENT_ACK_TIMEOUT_STOP)) return false;
    const power = freshNumber(CFG.dp.wallboxesKW[wb]);
    const currents = CFG.dp.wallboxPhaseCurrents[wb].map(freshNumber);
    const car = freshNumber(CFG.dp.wallboxCar[wb]);
    if (power === null || normalizeWallboxPowerKW(power) === null || currents.some(value => value === null || value < 0)
        || !(disconnected && !running ? [1] : [2, 3, 4]).includes(car)) return false;
    for (const [key, expected] of [['ErrorId', 0], ['ConnectionId', true]]) {
        const id = nativeConfig[`wb${wb}${key}`];
        if (!id) continue;
        const state = getState(id);
        if (!good(state) || state.val !== expected
            || key === 'ErrorId' && now - state.ts > maxAgeMs) return false;
    }
    if (!running) return true;
    const command = getState(`${base}.OutputCommand_A`);
    const phases = numericValue(getState(`${base}.OutputPhases`)?.val);
    const feedbackId = nativeConfig[`wb${wb}AmpereFeedbackId`];
    const allowId = nativeConfig[`wb${wb}AllowOutputId`];
    return active.val === true && owned.val === true && good(command)
        && active.ts >= sessionInactiveAt && command.ts >= sessionInactiveAt
        && now - active.ts <= maxAgeMs && now - command.ts <= maxAgeMs
        && numericValue(command.val) > 0 && [1, 3].includes(phases)
        && power * 1000 > 20 && (typeof getActualState === 'function' || Math.max(...currents) > 0.5)
        && (!feedbackId || freshNumber(feedbackId) > 0)
        && (!allowId || freshNumber(allowId) === 1);
}

// A start topology may be chosen without running-change delays only for a
// genuinely stopped target. Unknown feedback and an owned stop sequence do
// not qualify. The productive output guard independently checks it again.
function wallboxPreStartPhaseReady(wb, now, disconnected = false, responseFaultAt = 0) {
    const base = `${CFG.root}.Devices.Wallbox${wb}`;
    if (getState(`${base}.OutputActive`)?.val !== false
        || getState(`${base}.OutputOwned`)?.val !== false
        || !wallboxHandoffSourceValid(wb, now, false, 0, disconnected, responseFaultAt > 0)) return false;
    const maxAgeMs = Math.max(5, Number(nativeConfig.wallboxMeasurementMaxAgeS) || 30) * 1000;
    const value = id => {
        const state = id ? getState(id) : null;
        return state?.ack === true && !state.q && state.ts > 0 && state.ts >= responseFaultAt
            && state.ts <= now + 1000 && now - state.ts <= maxAgeMs
            ? numericValue(state.val) : null;
    };
    return value(nativeConfig[`wb${wb}AllowOutputId`]) === 0
        && value(CFG.dp.wallboxesKW[wb]) !== null
        && normalizeWallboxPowerKW(value(CFG.dp.wallboxesKW[wb])) !== null
        && normalizeWallboxPowerKW(value(CFG.dp.wallboxesKW[wb])) <= 0.02
        && CFG.dp.wallboxPhaseCurrents[wb].every(id => {
            const amps = value(id); return amps !== null && amps >= 0 && amps <= 0.5;
        });
}

function wallboxHandoffDonorStopReady(wb, now, disconnected = false, responseFaultAt = 0) {
    const base = `${CFG.root}.Devices.Wallbox${wb}`;
    return getState(`${base}.PhaseSwitchPending`)?.val !== true
        && getState(`${base}.PhaseTransitionActive`)?.val !== true
        && wallboxPreStartPhaseReady(wb, now, disconnected, responseFaultAt);
}

function releasedWallboxResponseFaultAt(wb, now) {
    const base = `${CFG.root}.Devices.Wallbox${wb}`;
    const reason = getState(`${base}.LastStopReason`);
    const stop = getState(`${base}.LastStopAt`);
    const off = getState(`${base}.StopConfirmedAt`);
    const reserve = getState(`${base}.OutputReservedPower_W`);
    if (![reason, stop, off, reserve].every(s => s?.ack === true && !s.q
        && Number.isFinite(s.ts) && s.ts >= wallboxHandoffSessionStartedAt && s.ts <= now)) return 0;
    if (reason.val !== wallboxAllocationPolicy.RUNNING_CURRENT_ACK_TIMEOUT_STOP
        || reserve.val !== 0 || !Number.isFinite(stop.val) || !Number.isFinite(off.val)
        || stop.val < wallboxHandoffSessionStartedAt || stop.val > off.val
        || off.val > now || now - off.val > 60000 || reserve.ts < off.val
        || !wallboxHandoffDonorStopReady(wb, now, false, off.val)) return 0;
    return off.val;
}

// Only an exact, bounded phase request with previously confirmed topology can preserve an existing
// transfer during its ack=false echo. It remains a wait, never a real phase
// confirmation, and cannot create a qualification for an unknown mode.
function wallboxPendingPhaseEcho(wb, vehicle, phases, now, preparation = null) {
    if (vehicle.phaseControlMode !== 'ems') return false;
    const base = `${CFG.root}.Devices.Wallbox${wb}`;
    const good = state => state?.ack === true && !state.q && Number.isFinite(state.ts)
        && state.ts > 0 && state.ts <= now + 1000;
    const pending = getState(`${base}.PhaseSwitchPending`);
    const timedOut = getState(`${base}.PhaseSwitchTimedOut`);
    const remaining = getState(`${base}.PhaseSwitchRemaining_s`);
    const previous = getState(`${base}.ConfirmedPhases`);
    const target = getState(`${CFG.root}.Control.Targets.Wallbox${wb}_Phases`);
    const modeId = String(vehicleSetting(wb, 'PhaseModeId', '')).trim() || CFG.dp.wallboxPhaseModes?.[wb];
    const mode = modeId ? getState(modeId) : null;
    const timeoutMs = Math.max(30, Math.min(900, Number(nativeConfig.wallboxPhaseSwitchTimeoutS) || 180)) * 1000;
    const driverRequest = [pending, timedOut, remaining, previous, target].every(good)
        && pending.val === true && timedOut.val === false
        && numericValue(remaining.val) > 0 && numericValue(remaining.val) <= timeoutMs / 1000
        && [1, 3].includes(numericValue(previous.val)) && numericValue(previous.val) !== phases;
    const preparedRequest = preparation?.qualified === true && preparation.phaseRequestedAt > 0
        && preparation.phaseRequestedPhases === phases
        && [1, 3].includes(preparation.phasePreviouslyConfirmed)
        && preparation.phasePreviouslyConfirmed !== phases
        && now >= preparation.phaseRequestedAt && now - preparation.phaseRequestedAt <= timeoutMs
        && now < preparation.until && mode?.ts >= preparation.phaseRequestedAt;
    return good(target) && numericValue(target.val) === phases && (driverRequest || preparedRequest)
        && mode?.ack === false && !mode.q
        && Number.isFinite(mode.ts) && mode.ts > 0 && mode.ts <= now + 1000
        && mode.ts >= Number(target.lc || target.ts) && now - mode.ts <= timeoutMs
        && numericValue(mode.val) === (phases === 3 ? 2 : 1);
}

// The productive driver may adopt a charge across an adapter restart without
// producing a new inactive-to-active edge. Only its explicit current-process
// completion marker can qualify that episode, and never without independently
// revalidating the real electrical response here. A retained active flag or a
// retained marker from before this engine/reset generation is insufficient.
function wallboxCompletedAdoptionProof(wb, now, consumedGeneration) {
    if (typeof getActualState === 'function') return 0;
    const base = `${CFG.root}.Devices.Wallbox${wb}`;
    const good = state => state?.ack === true && !state.q && Number.isFinite(state.ts)
        && state.ts > 0 && state.ts <= now + 1000;
    const marker = getState(`${base}.OutputAdoptionProof_JSON`);
    if (!good(marker) || marker.ts < wallboxHandoffSessionStartedAt
        || typeof marker.val !== 'string' || marker.val.length > 1024) return 0;
    let proof;
    try { proof = JSON.parse(marker.val); } catch (_) { return 0; }
    const generation = getState(`${CFG.root}.Control.RestartHandoffSince`);
    const pending = getState(`${CFG.root}.Control.RestartHandoffActive`);
    if (proof?.schema !== 1 || proof.valid !== true || proof.wb !== wb
        || !Number.isFinite(proof.generation) || proof.generation <= 0
        || proof.generation === consumedGeneration || !good(generation)
        || proof.generation !== numericValue(generation.val)
        || !Number.isFinite(proof.adoptedAt) || proof.adoptedAt < wallboxHandoffSessionStartedAt
        || proof.adoptedAt < proof.generation || proof.adoptedAt > now
        || marker.ts < proof.adoptedAt || !good(pending) || pending.val !== false
        || pending.ts < wallboxHandoffSessionStartedAt
        || !Number.isInteger(proof.amps) || proof.amps < 6 || proof.amps > 32
        || ![1, 3].includes(proof.phases)) return 0;
    const active = getState(`${base}.OutputActive`), owned = getState(`${base}.OutputOwned`);
    const command = getState(`${base}.OutputCommand_A`), phases = getState(`${base}.OutputPhases`);
    const currentA = numericValue(command?.val), currentPhases = numericValue(phases?.val);
    if (![active, owned, command].every(state => good(state) && state.ts >= proof.adoptedAt)
        || !good(phases)
        || active.val !== true || owned.val !== true || !Number.isInteger(currentA)
        || currentA < 6 || currentA > 32 || ![1, 3].includes(currentPhases)
        || !good(getState(`${base}.OutputFault`)) || getState(`${base}.OutputFault`)?.val !== ''
        || ['ResponsePending', 'PhaseSwitchPending', 'PhaseTransitionActive'].some(suffix => {
            const state = getState(`${base}.${suffix}`); return !good(state) || state.val !== false;
        })) return 0;
    const vehicle = vehicleState(wb);
    if (vehicle.phaseControlValid === false || (vehicle.phaseSwitchEnabled
        ? !vehicle.phaseFeedbackValid || vehicle.confirmedPhases !== currentPhases
        : currentPhases !== 1)) return 0;
    const maxAgeMs = Math.max(5, Number(nativeConfig.wallboxMeasurementMaxAgeS) || 30) * 1000;
    const value = id => {
        const state = id ? getState(id) : null;
        return good(state) && state.ts >= proof.generation && now - state.ts <= maxAgeMs
            ? numericValue(state.val) : null;
    };
    const allow = value(nativeConfig[`wb${wb}AllowOutputId`]);
    const amps = value(nativeConfig[`wb${wb}AmpereFeedbackId`]);
    const power = value(CFG.dp.wallboxesKW[wb]);
    const currents = CFG.dp.wallboxPhaseCurrents[wb].map(value);
    if (allow !== 1 || amps !== currentA || power === null || power * 1000 <= 20
        || currents.some(current => current === null || current < 0)
        || (currentPhases === 3 ? currents.some(current => current <= 0.5)
            : currents[0] <= 0.5 || currents[1] > 1 || currents[2] > 1)) return 0;
    return proof.generation;
}

function observeDisconnectedWallboxDonor(previousSelected, scope, selectionAt) {
    const r = CFG.root;
    if (wallboxDisconnectedDonor) {
        const donor = wallboxDisconnectedDonor;
        if (!scope.production || selectionAt >= donor.until
            || selectionAt < donor.lastObservationAt
            || selectionAt - donor.lastObservationAt > wallboxHandoffMaximumGapMs()
            || getState(`${r}.Control.Enabled`)?.val !== true
            || getState(`${r}.System.DataValid`)?.val !== true
            || !realtimeAllocationAvailable()
            || !wallboxHandoffShadowValid()
            || !wallboxHandoffSourceValid(donor.from, selectionAt, false, 0, true))
            wallboxDisconnectedDonor = null;
        else donor.lastObservationAt = selectionAt;
    }
    // Keep a recent, genuinely observed donor episode across the short empty
    // selection between unplugging and the next eligible car. This is not a
    // persisted resume token and cannot be manufactured by a car=1 snapshot.
    if (previousSelected >= 0) {
        const proof = wallboxVehicleHandoffObservation[previousSelected];
        if (scope.production && proof.qualified && proof.lastActiveAt > 0
            && selectionAt >= proof.lastActiveAt
            && selectionAt - proof.lastActiveAt <= wallboxHandoffMaximumGapMs()
            && getState(`${r}.Control.Enabled`)?.val === true
            && getState(`${r}.System.DataValid`)?.val === true
            && realtimeAllocationAvailable() && wallboxHandoffShadowValid()
            && numericValue(getState(CFG.dp.wallboxCar[previousSelected])?.val) === 1
            && wallboxHandoffSourceValid(previousSelected, selectionAt, false, 0, true)) {
            const feedbackMs = Math.max(1, Number(nativeConfig[`wb${previousSelected}FeedbackTimeoutS`]) || 20) * 1000;
            const responseMs = Math.max(5, Math.min(120,
                Number(nativeConfig.wallboxResponseSettleTimeoutS) || 45)) * 1000;
            wallboxDisconnectedDonor = {from: previousSelected, at: selectionAt,
                lastObservationAt: selectionAt,
                until: selectionAt + Math.min(5 * 60000, 2 * feedbackMs + responseMs + 10000)};
        }
    }
}

// Recovery is local to a genuinely witnessed charging episode. Stable change
// identities prove that ownership and activation did not change during the
// source outage; retained startup flags alone can never create this token.
function wallboxHandoffRecoveryIdentity(wb, active, owned, now) {
    const base = `${CFG.root}.Devices.Wallbox${wb}`;
    const ownedAt = Number.isFinite(owned?.lc) ? owned.lc : owned?.ts;
    if (active?.val !== true || owned?.val !== true || getState(`${base}.OutputFault`)?.val
        || ['PhaseSwitchPending', 'PhaseTransitionActive'].some(key => getState(`${base}.${key}`)?.val === true)
        || !Number.isFinite(active.lc) || active.lc <= 0 || active.lc > now
        || !Number.isFinite(ownedAt) || ownedAt <= 0 || ownedAt > now
        || ![active, owned].every(state => state.ack === true && !state.q)) return null;
    const errorId = nativeConfig[`wb${wb}ErrorId`];
    const error = errorId ? getState(errorId) : null;
    // A stale but formerly clean error sample may accompany a communication
    // outage. A real error/unknown quality must not keep a recoverable episode.
    if (errorId && (error?.ack !== true || error.q || numericValue(error.val) !== 0)) return null;
    // OutputOwned is published only on ownership changes and may not carry
    // lc in the own-state cache. Its stable publication time is then stricter:
    // even a same-value republication cancels the candidate.
    return {activeLc: active.lc, ownedLc: ownedAt};
}

function requalifyWallboxHandoff(wb, proof, now) {
    const recovery = proof.recovery;
    const ids = [CFG.dp.wallboxesKW[wb], ...CFG.dp.wallboxPhaseCurrents[wb],
        nativeConfig[`wb${wb}AllowOutputId`], nativeConfig[`wb${wb}AmpereFeedbackId`]].filter(Boolean);
    const evidenceAt = Math.min(...ids.map(id => Number(getState(id)?.ts) || 0));
    if (!recovery || evidenceAt <= recovery.lostAt || evidenceAt > now + 1000) return false;
    if (!recovery.stableSince) {
        recovery.stableSince = now;
        recovery.firstEvidenceAt = evidenceAt;
    }
    const stableMs = Math.min(30000, Math.max(10000,
        2 * readNumber(`${CFG.root}.Config.SlowControlCycle_s`, 5) * 1000));
    return now - recovery.stableSince >= stableMs && evidenceAt - recovery.firstEvidenceAt >= stableMs;
}

function observeWallboxVehicleHandoff(selectedWb, scope, now) {
    const valid = scope.production && getState(`${CFG.root}.Control.Enabled`)?.val === true
        && getState(`${CFG.root}.System.DataValid`)?.val === true
        && realtimeAllocationAvailable() && wallboxHandoffShadowValid();
    for (let wb = 0; wb < 3; wb++) {
        const proof = wallboxVehicleHandoffObservation[wb];
        const base = `${CFG.root}.Devices.Wallbox${wb}`;
        const active = getState(`${base}.OutputActive`);
        const owned = getState(`${base}.OutputOwned`);
        const flagsValid = [active, owned].every(state => state?.ack === true && !state.q
            && typeof state.val === 'boolean' && Number.isFinite(state.ts)
            && state.ts > 0 && state.ts <= now + 1000);
        const running = flagsValid && active.val === true && owned.val === true;
        const gap = proof.lastObservationAt > 0 && (now < proof.lastObservationAt
            || now - proof.lastObservationAt > wallboxHandoffMaximumGapMs());
        const identity = running ? wallboxHandoffRecoveryIdentity(wb, active, owned, now) : null;
        if (proof.recovery && (!valid || !flagsValid || gap || !identity
            || !scope.wallboxes.includes(wb) || now >= proof.recovery.until
            || identity.activeLc !== proof.recovery.activeLc || identity.ownedLc !== proof.recovery.ownedLc
            || selectedWb >= 0 && wb !== selectedWb)) proof.recovery = null;
        if (!valid || !flagsValid || gap) {
            proof.recovery = null;
            proof.qualified = false;
            proof.inactiveObserved = false;
        } else if (active.val === false) {
            proof.recovery = null;
            if (!proof.inactiveObserved) proof.inactiveAt = now;
            proof.inactiveObserved = true;
        } else if (wb === selectedWb && scope.wallboxes.includes(wb)
            && wallboxHandoffSourceValid(wb, now, true, proof.inactiveAt)) {
            const adoption = !proof.inactiveObserved && !proof.qualified
                ? wallboxCompletedAdoptionProof(wb, now, proof.adoptedGeneration) : 0;
            if (proof.inactiveObserved || adoption > 0) {
                proof.qualified = true;
                proof.inactiveObserved = false;
                if (adoption > 0) proof.adoptedGeneration = adoption;
            }
            if (!proof.qualified && proof.recovery && requalifyWallboxHandoff(wb, proof, now))
                proof.qualified = true;
            if (proof.qualified) {
                proof.lastActiveAt = now;
                proof.episodeIdentity = identity;
                proof.recovery = null;
            }
        } else if (wb === selectedWb && proof.qualified && proof.lastActiveAt > 0
            && now >= proof.lastActiveAt
            && scope.wallboxes.includes(wb) && wallboxHandoffSourceValid(wb, now)
            && (now - proof.lastActiveAt <= wallboxHandoffMaximumGapMs()
                && vehicleSocSample(wb, now).valid
                && vehicleSocSample(wb, now).value >= vehicleState(wb).targetSocPct
                || now - proof.lastActiveAt <= wallboxFinishedHandoffWindowMs()
                    && numericValue(getState(CFG.dp.wallboxCar[wb])?.val) === 4)
            && normalizeWallboxPowerKW(numericValue(getState(CFG.dp.wallboxesKW[wb])?.val)) !== null
            && normalizeWallboxPowerKW(numericValue(getState(CFG.dp.wallboxesKW[wb])?.val)) <= 0.02
            && CFG.dp.wallboxPhaseCurrents[wb].every(id => numericValue(getState(id)?.val) <= 0.5)) {
            // A car may report its final SoC or charger Finish with zero load
            // before the output guard publishes its inactive edge. Preserve
            // the immediately preceding proof once, without renewing its age.
        } else {
            const sourceValid = wallboxHandoffSourceValid(wb, now);
            if (!sourceValid && identity && proof.episodeIdentity
                && identity.activeLc === proof.episodeIdentity.activeLc
                && identity.ownedLc === proof.episodeIdentity.ownedLc
                && proof.qualified && scope.wallboxes.includes(wb)
                && wb === selectedWb && proof.lastActiveAt > 0 && now >= proof.lastActiveAt
                && now - proof.lastActiveAt <= wallboxHandoffMaximumGapMs()) {
                proof.recovery = {...identity, lostAt: now, until: now + 60000,
                    stableSince: 0, firstEvidenceAt: 0};
            }
            if (proof.recovery) {
                // A fresh zero-load observation is a changed electrical episode,
                // not recovered running evidence. Invalid sources restart only
                // the stability window, never the fixed recovery deadline.
                if (sourceValid && !wallboxHandoffSourceValid(wb, now, true, proof.inactiveAt)) proof.recovery = null;
                else proof.recovery.stableSince = 0;
            }
            proof.qualified = false;
            if (!sourceValid) proof.inactiveObserved = false;
        }
        proof.wasActive = running;
        proof.lastObservationAt = now;
    }
}

function prepareWallboxVehicleHandoffSelection(previousWb, selected, scope, now, responseFaultAt = 0) {
    if (wallboxVehicleHandoff && selected?.wb !== wallboxVehicleHandoff.to) {
        wallboxVehicleHandoff.qualified = false;
        wallboxVehicleHandoff.reason = 'selection-changed';
    }
    const disconnected = wallboxDisconnectedDonor;
    const disconnectedReady = disconnected && selected && selected.wb !== disconnected.from
        && now >= disconnected.at && now < disconnected.until
        && numericValue(getState(CFG.dp.wallboxCar[disconnected.from])?.val) === 1
        && wallboxHandoffSourceValid(disconnected.from, now, false, 0, true);
    if (disconnected && (now >= disconnected.until || selected)) wallboxDisconnectedDonor = null;
    if (disconnectedReady) previousWb = disconnected.from;
    // The still-reserved donor can leave a short selection gap while its OFF
    // acknowledgement arrives. Consume the same bounded witnessed episode
    // once a recipient fits, rather than losing it with selected=-1.
    if (scope.production && previousWb < 0 && selected) previousWb = scope.wallboxes.find(wb =>
        wb !== selected.wb && wallboxVehicleHandoffObservation[wb].qualified
        && wallboxFinishedPause(wb, now, wallboxVehicleHandoffObservation[wb])
        && wallboxHandoffSourceValid(wb, now)) ?? -1;
    if (!scope.production || previousWb < 0 || !selected || previousWb === selected.wb) return;
    const donor = wallboxVehicleHandoffObservation[previousWb];
    const finished = Boolean(wallboxFinishedPause(previousWb, now, donor));
    const qualified = responseFaultAt > 0 || disconnectedReady || donor.qualified && donor.lastActiveAt > 0
        && now >= donor.lastActiveAt && now - donor.lastActiveAt <= (finished
            ? wallboxFinishedHandoffWindowMs() : wallboxHandoffMaximumGapMs());
    // One selection edge consumes this donor episode even if the new budget
    // cannot qualify. Later ticks cannot replenish a rejected preparation.
    donor.qualified = false;
    const priority = wallboxPriorityRequest(now);
    const soc = vehicleSocSample(previousWb, now);
    const target = vehicleState(previousWb).targetSocPct;
    const manual = priority.explicit && priority.index === selected.wb;
    const targetReached = soc.valid && Number.isFinite(target) && soc.value >= target;
    const feedbackMs = Math.max(1, Number(nativeConfig[`wb${previousWb}FeedbackTimeoutS`]) || 20,
        Number(nativeConfig[`wb${selected.wb}FeedbackTimeoutS`]) || 20) * 1000;
    const responseMs = Math.max(5, Math.min(120,
        Number(nativeConfig.wallboxResponseSettleTimeoutS) || 45)) * 1000;
    const phaseMs = Math.max(30, Math.min(900,
        Number(nativeConfig.wallboxPhaseSwitchTimeoutS) || 180)) * 1000;
    wallboxVehicleHandoff = {from: previousWb, to: selected.wb,
        qualified: qualified && (manual || targetReached || finished || disconnectedReady || responseFaultAt > 0), pending: true,
        disconnected: Boolean(disconnectedReady),
        responseFaultAt,
        priorityIndex: priority.index,
        reason: responseFaultAt > 0 ? 'donor-response-fault-stopped'
            : !qualified ? 'active-donor-not-observed' : disconnectedReady ? 'donor-disconnected' : manual ? 'manual-selection'
            : finished ? 'donor-charger-finished'
                : targetReached ? 'donor-target-soc-reached' : 'selection-not-controlled-handoff',
        until: now + Math.min(5 * 60000, 2 * feedbackMs + responseMs + phaseMs + 10000),
        lastObservationAt: now, phases: null, priceBasis: null};
}

function preparedWallboxVehicleHandoff(wb, vehicle, requestedW, minimumW, reserveW,
    safeMaximumW, phases, priceStart, now, context) {
    const preparation = wallboxVehicleHandoff;
    const diagnostic = {eligible: false, qualified: false, reason: 'no-vehicle-handoff',
        from: null, to: wb, until: null, remainingS: 0};
    if (!preparation || preparation.to !== wb) return diagnostic;
    Object.assign(diagnostic, {from: preparation.from, until: preparation.until,
        remainingS: Math.max(0, Math.ceil((preparation.until - now) / 1000))});
    const priceBasis = `${priceStart ? 'authorized-grid' : 'pv'}:${
        getState(`${CFG.root}.Config.Wallbox${wb}PriceChargingEnabled`)?.val === true}:${
        vehicle.priceSessionId || ''}`;
    const soc = vehicleSocSample(wb, now);
    const releaseId = CFG.dp.wallboxAllow[wb];
    const release = releaseId ? getState(releaseId) : null;
    const phasePending = ['PhaseSwitchPending', 'PhaseTransitionActive'].some(suffix => {
        const state = getState(`${CFG.root}.Devices.Wallbox${wb}.${suffix}`);
        return state?.val === true && state.ack === true && !state.q
            && Number.isFinite(state.ts) && state.ts > 0 && state.ts <= now + 1000;
    });
    const modeId = String(vehicleSetting(wb, 'PhaseModeId', '')).trim() || CFG.dp.wallboxPhaseModes?.[wb];
    const mode = modeId ? getState(modeId) : null;
    if (preparation.qualified && vehicle.phaseSwitchEnabled && vehicle.phaseFeedbackValid
        && vehicle.confirmedPhases !== phases && mode?.ack === true && !mode.q
        && Number.isFinite(mode.ts) && mode.ts > 0 && mode.ts <= now + 1000
        && !preparation.phaseRequestedAt) {
        const existingTarget = getState(`${CFG.root}.Control.Targets.Wallbox${wb}_Phases`);
        preparation.phaseRequestedAt = wallboxIdleOnePhasePreparationValid(wb, vehicle, now)
            ? Number(existingTarget.lc || existingTarget.ts) : now;
        preparation.phaseRequestedPhases = phases;
        preparation.phasePreviouslyConfirmed = vehicle.confirmedPhases;
    }
    const expectedPhaseEcho = wallboxPendingPhaseEcho(wb, vehicle, phases, now, preparation);
    let failure = '';
    if (!preparation.qualified) failure = preparation.reason;
    else if (now >= preparation.until) failure = 'handoff-expired';
    else if (now < preparation.lastObservationAt
        || now - preparation.lastObservationAt > wallboxHandoffMaximumGapMs()) failure = 'observation-gap';
    else if (context?.selected !== true || context?.valid !== true || !wallboxHandoffShadowValid())
        failure = 'control-or-shadow-response-invalid';
    else if (preparation.responseFaultAt > 0
        ? releasedWallboxResponseFaultAt(preparation.from, now) !== preparation.responseFaultAt
        : !wallboxHandoffSourceValid(preparation.from, now, false, 0, preparation.disconnected))
        failure = 'donor-source-invalid';
    else if (priceStart || getState(`${CFG.root}.Config.Wallbox${wb}PriceChargingEnabled`)?.val === true)
        failure = 'price-mode-ineligible';
    else if (vehicle.release !== true || vehicle.connected !== true || !vehicle.socValid
        || !soc.valid || !Number.isFinite(vehicle.targetSocPct) || soc.value >= vehicle.targetSocPct
        || vehicle.phaseControlValid === false
        || vehicle.phaseSwitchEnabled && vehicle.phaseFeedbackValid === false && !expectedPhaseEcho
        || !wallboxHandoffSourceValid(wb, now)
        || releaseId && (!release || release.q || !Number.isFinite(release.ts)
            || release.ts <= 0 || release.ts > now + 1000 || readBooleanInput(releaseId) !== true))
        failure = 'target-vehicle-ineligible';
    else if (context?.handoffWaiting === true) {
        // The donor's reserve is deliberately still in the allocator. Do not
        // interpret that temporary lack of free watts as a failed preparation,
        // nor qualify the recipient before the output guard releases ownership.
        preparation.lastObservationAt = now;
        return {...diagnostic, qualified: true, waiting: true,
            reason: 'donor-stop-confirmation-pending'};
    } else if (!preparation.pending && (preparation.phases !== phases || preparation.priceBasis !== priceBasis))
        failure = 'phase-or-price-basis-changed';
    else if (preparation.retainStartQualification === true
        && Number.isFinite(requestedW) && Number.isFinite(safeMaximumW)
        && Number.isFinite(minimumW) && minimumW > 0
        && Math.min(requestedW, safeMaximumW) < minimumW) {
        // A witnessed manual transfer inherits a completed start, not watts.
        // Pause on a PV dip without renewing its original bounded deadline.
        // The parallel intent still checks hard capacity, selection and price;
        // all physical reservations and output gates remain authoritative.
        preparation.lastObservationAt = now;
        return {...diagnostic, qualified: true, waiting: true,
            reason: 'handoff-budget-pending'};
    } else if (!Number.isFinite(requestedW) || !Number.isFinite(safeMaximumW)
        || !Number.isFinite(minimumW) || minimumW <= 0 || safeMaximumW < minimumW
        || Math.min(requestedW, safeMaximumW) < minimumW
            + (preparation.pending && !preparation.retainStartQualification ? reserveW : 0))
        failure = 'budget-or-cap-below-handoff-threshold';
    if (failure) {
        preparation.qualified = false;
        preparation.pending = false;
        preparation.reason = failure;
    } else if (getState(`${CFG.root}.Devices.Wallbox${wb}.OutputOwned`)?.val === true
        && getState(`${CFG.root}.Devices.Wallbox${wb}.OutputActive`)?.val === true) {
        preparation.qualified = false;
        preparation.pending = false;
        preparation.reason = 'handoff-completed';
    } else {
        preparation.pending = false;
        preparation.phases = phases;
        preparation.priceBasis = priceBasis;
        const matchingPreparedPhase = preparation.phaseRequestedAt > 0
            && vehicle.phaseFeedbackValid && vehicle.confirmedPhases === phases
            && mode?.ack === true && !mode.q && Number.isFinite(mode.ts)
            && mode.ts >= preparation.phaseRequestedAt && mode.ts <= now + 1000
            && getState(`${CFG.root}.Devices.Wallbox${wb}.PhaseSwitchPending`)?.val === false;
        if (matchingPreparedPhase && !preparation.phaseConfirmedAt && wallboxPreStartPhaseReady(wb, now))
            preparation.phaseConfirmedAt = mode.ts;
        // Once the stopped recipient independently confirmed this exact
        // topology, its authorized pending start may own the output. Demanding
        // unowned prestart again would revoke each current write before ACK.
        const confirmedPreparedPhase = matchingPreparedPhase && preparation.phaseConfirmedAt > 0
            && mode.ts >= preparation.phaseConfirmedAt;
        const phaseConfirmationPending = expectedPhaseEcho
            || (vehicle.phaseSwitchEnabled && vehicle.confirmedPhases !== phases
                || getState(`${CFG.root}.Devices.Wallbox${wb}.PhaseSwitchPending`)?.val === true
                || phasePending && !confirmedPreparedPhase);
        // Sequential allocation keeps its established logical target while an
        // exact, bounded phase-command echo waits for real ACK. The productive
        // driver still gates every physical start on confirmed topology. In
        // parallel allocation the separate minimum reservation holds that
        // budget while the logical current remains zero.
        const phaseWaiting = typeof parallelWallboxChargingEnabled === 'function'
            && parallelWallboxChargingEnabled() && phaseConfirmationPending;
        diagnostic.phaseConfirmationPending = phaseConfirmationPending;
        preparation.reason = phaseWaiting ? 'target-phase-confirmation-pending' : 'prepared-vehicle-handoff';
        diagnostic.eligible = !phaseWaiting;
        if (phaseWaiting) diagnostic.waiting = true;
    }
    preparation.lastObservationAt = now;
    return {...diagnostic, qualified: preparation.qualified, reason: preparation.reason};
}
// This qualification belongs to one continuously observed engine session.
// A persisted output target or resume token can never restore it on restart.
// A thermal pause may reuse only a witnessed charge in this engine session.
// The fixed stop deadline never renews; a fresh PV/phase/vehicle proof is still
// required after heat priority ends. No persisted output is a restart token.
const wallboxThermalResume = [0, 1, 2].map(() => ({qualified: false, blocked: false,
    wasActive: false, lastObservationAt: 0, warmAt: 0, stoppedAt: 0, until: 0,
    readySince: 0, phases: 0, basis: '', reason: 'no-witnessed-charge'}));
function revokeWallboxThermalResume(wb, reason) {
    Object.assign(wallboxThermalResume[wb], {qualified: false, blocked: true,
        warmAt: 0, stoppedAt: 0, until: 0, readySince: 0, reason});
}
function preparedWallboxThermalResume(wb, vehicle, requestedW, minimumW, safeMaximumW,
    phases, priceStart, now, context) {
    const proof = wallboxThermalResume[wb], base = `${CFG.root}.Devices.Wallbox${wb}`;
    // The private shadow exposes getActualState to separate real energy from
    // its idealized output. Neither source is a physical restart proof there.
    if (typeof getActualState === 'function') {
        revokeWallboxThermalResume(wb, 'physical-controller-required');
        return {eligible: false, qualified: false, reason: 'physical-controller-required'};
    }
    const state = name => getState(`${base}.${name}`);
    const good = value => value?.ack === true && !value.q && Number.isFinite(value.ts)
        && value.ts > 0 && value.ts <= now + 1000;
    const active = good(state('OutputActive')) && state('OutputActive').val === true
        && good(state('OutputOwned')) && state('OutputOwned').val === true;
    if (active && !proof.wasActive) proof.blocked = false;
    const maxAgeMs = Math.max(5, Number(nativeConfig.wallboxMeasurementMaxAgeS) || 30) * 1000;
    const gapMs = Math.min(10000, Math.max(2,
        readNumber(`${CFG.root}.Config.SlowControlCycle_s`, 5)) * 1000 + 2000);
    const basis = JSON.stringify([vehicle.priceSessionId || '', priceStart,
        getState(`${CFG.root}.Config.Wallbox${wb}PriceChargingEnabled`)?.val === true,
        getState(`${CFG.root}.Control.GridOperatorLimitActive`)?.val === true,
        getState(`${CFG.root}.Control.GridOperatorBudget_W`)?.val,
        vehicle.maximumPowerW]);
    const soc = vehicleSocSample(wb, now);
    let failure = '';
    if (context?.selected !== true || context?.preferred === false || context?.valid !== true
        || getState(`${CFG.root}.System.RealOutputsEnabled`)?.val !== true
        || getState(`${CFG.root}.Control.Enabled`)?.val !== true
        || getState(`${CFG.root}.System.DataValid`)?.val !== true) failure = 'control-invalid';
    else if (vehicle.release !== true || vehicle.connected !== true || !vehicle.socValid
        || !soc.valid || !(soc.value < vehicle.targetSocPct) || vehicle.phaseControlValid === false
        || !wallboxHandoffSourceValid(wb, now, active)) failure = 'vehicle-or-source-invalid';
    else if (getState(`${base}.OutputFault`)?.val || state('PhaseSwitchPending')?.val === true
        || state('PhaseTransitionActive')?.val === true
        || vehicle.phaseSwitchEnabled && (!vehicle.phaseFeedbackValid || vehicle.confirmedPhases !== phases))
        failure = 'fault-or-phase-transition';
    else if (proof.lastObservationAt && (now < proof.lastObservationAt || now - proof.lastObservationAt > gapMs))
        failure = 'observation-gap';
    else if (proof.qualified && (proof.phases !== phases || proof.basis !== basis)) failure = 'phase-or-price-changed';
    if (failure) revokeWallboxThermalResume(wb, failure);
    proof.wasActive = active; proof.lastObservationAt = now;
    if (failure) return {eligible: false, qualified: false, reason: failure};
    const heat = context.thermalPriority === true;
    if (heat) proof.readySince = 0;
    if (active && !proof.blocked) {
        const power = getState(CFG.dp.wallboxesKW[wb]);
        const responseAt = numericValue(state('ResponseConfirmedAt')?.val);
        const outputAt = numericValue(state('OutputLastWrite')?.val);
        const confirmedResponse = state('ResponseState')?.val === 'confirmed'
            && responseAt >= wallboxHandoffSessionStartedAt && outputAt > 0 && power?.ts >= outputAt;
        const adoption = !proof.qualified && !confirmedResponse ? wallboxCompletedAdoptionProof(wb, now, 0) : 0;
        const witnessed = good(power) && now - power.ts <= maxAgeMs && Number(power.val) > 0.5
            && (confirmedResponse || adoption > 0)
            && good(state('OutputActive')) && state('OutputActive').ts >= wallboxHandoffSessionStartedAt
            && good(state('OutputOwned')) && state('OutputOwned').ts >= wallboxHandoffSessionStartedAt;
        if (witnessed && !proof.qualified) Object.assign(proof, {qualified: true,
            phases, basis, reason: 'active-charge-witnessed'});
        if (!heat && !proof.stoppedAt) proof.warmAt = 0;
        if (heat && proof.qualified && !proof.stoppedAt) proof.warmAt = now;
        // An existing pause is consumed only by the real resumed output.
        if (proof.stoppedAt) Object.assign(proof, {qualified: false, blocked: false,
            stoppedAt: 0, until: 0, readySince: 0, warmAt: 0, reason: 'resume-consumed'});
        return {eligible: false, qualified: proof.qualified, reason: proof.reason};
    }
    if (!proof.qualified) return {eligible: false, qualified: false, reason: proof.reason};
    if (!proof.stoppedAt) {
        const stopAt = numericValue(state('LastStopAt')?.val);
        if (!(proof.warmAt > 0 && good(state('LastStopAt')) && good(state('LastStopReason'))
            && stopAt >= proof.warmAt && stopAt <= now
            && state('LastStopReason')?.val === 'Budget/Begrenzung unter Mindeststrom')) {
            revokeWallboxThermalResume(wb, 'not-a-thermal-budget-stop');
        } else Object.assign(proof, {stoppedAt: stopAt, until: stopAt + 15 * 60000,
            reason: 'thermal-priority-active'});
    }
    if (proof.qualified && now >= proof.until) revokeWallboxThermalResume(wb, 'thermal-resume-expired');
    if (proof.qualified && getState(`${CFG.root}.Devices.MyPV_DHW.TemperatureValid`)?.val !== true)
        revokeWallboxThermalResume(wb, 'thermal-source-invalid');
    if (proof.qualified && !heat) {
        const reserve = Math.max(0, readNumber(`${CFG.root}.Config.WallboxStartReserve_W`, 300));
        if (!(minimumW > 0 && requestedW >= minimumW + reserve && safeMaximumW >= minimumW + reserve))
            revokeWallboxThermalResume(wb, 'resume-budget-below-minimum-and-reserve');
        else {
            if (!proof.readySince) proof.readySince = now;
            proof.reason = 'thermal-resume-qualification';
            const remainingS = Math.max(0, Math.ceil((15000 - (now - proof.readySince)) / 1000));
            return {eligible: remainingS === 0, qualified: true, reason: proof.reason,
                waiting: remainingS > 0, remainingS, until: proof.until};
        }
    }
    return {eligible: false, qualified: proof.qualified, reason: proof.reason,
        until: proof.until || null};
}

const wallboxSequenceResume = [0, 1, 2].map(() => ({qualified: false,
    wasActive: false, lastObservationAt: 0, phases: 0, priceBasis: '', until: 0,
    reason: 'active-output-not-observed'}));

function revokeWallboxSequenceResume(wb, reason) {
    Object.assign(wallboxSequenceResume[wb], {qualified: false, until: 0, reason});
}

function preparedWallboxSequenceResume(wb, vehicle, requestedW, minimumW,
    safeMaximumW, phases, priceStart, now, context) {
    const retained = wallboxSequenceResume[wb];
    const base = `${CFG.root}.Devices.Wallbox${wb}`;
    const goodState = state => state?.ack === true && !state.q
        && Number.isFinite(state.ts) && state.ts > 0 && state.ts <= now + 1000;
    const activeState = getState(`${base}.OutputActive`);
    const ownedState = getState(`${base}.OutputOwned`);
    const active = goodState(activeState) && activeState.val === true
        && goodState(ownedState) && ownedState.val === true;
    const token = getState(`${base}.SequenceResumePending`);
    const deadline = getState(`${base}.SequenceResumeUntil`);
    const pending = goodState(token) && token.val === true;
    // The productive output alone issues this short-lived proof after a real
    // charging episode stopped specifically on error 5. It is cleared on
    // initialization; a retained pre-restart record cannot waive a new start.
    const error5ProofState = getState(`${base}.Error5Resume_JSON`);
    let error5Proof;
    try {error5Proof = JSON.parse(error5ProofState?.val || '{}');} catch {error5Proof = null;}
    const errorState = getState(nativeConfig[`wb${wb}ErrorId`]);
    const off = getState(nativeConfig[`wb${wb}AllowOutputId`]);
    const fresh = state => goodState(state) && now - state.ts <= Math.max(5,
        Number(nativeConfig.wallboxMeasurementMaxAgeS) || 30) * 1000;
    const stopped = goodState(activeState) && activeState.val === false
        && goodState(ownedState) && ownedState.val === false
        && fresh(off) && numericValue(off.val) === 0;
    const electric = [CFG.dp.wallboxesKW[wb], ...CFG.dp.wallboxPhaseCurrents[wb]]
        .map(id => getState(id));
    if (goodState(error5ProofState) && error5ProofState.ts >= error5Proof?.at
        && error5Proof?.schema === 1 && error5Proof.valid === true
        && Number.isFinite(error5Proof.at) && error5Proof.at >= wallboxHandoffSessionStartedAt
        && error5Proof.at <= now && error5Proof.until === error5Proof.at + 15 * 60000 && now < error5Proof.until
        && error5Proof.phases === phases && error5Proof.sessionId === (vehicle.priceSessionId || '')
        && error5Proof.priceEnabled === (getState(`${CFG.root}.Config.Wallbox${wb}PriceChargingEnabled`)?.val === true)
        && context?.selected === true && context?.valid === true && !getState(`${base}.OutputFault`)?.val
        && vehicle.release === true && vehicle.connected === true && vehicle.socValid === true
        && vehicle.phaseControlValid !== false && (!vehicle.phaseSwitchEnabled
            || vehicle.phaseFeedbackValid && vehicle.confirmedPhases === phases)
        && getState(`${base}.PhaseSwitchPending`)?.val !== true
        && getState(`${base}.PhaseTransitionActive`)?.val !== true
        && vehicleSocSample(wb, now).valid && vehicleSocSample(wb, now).value < vehicle.targetSocPct
        && stopped && off.ts >= error5Proof.at
        && fresh(errorState) && errorState.val === 0 && errorState.ts > error5Proof.at
        && fresh(getState(CFG.dp.wallboxCar[wb]))
        && [2, 3, 4].includes(numericValue(getState(CFG.dp.wallboxCar[wb])?.val))
        && electric.every(state => fresh(state) && state.ts >= error5Proof.at)
        && numericValue(electric[0]?.val) !== null && electric[0].val >= 0 && electric[0].val <= 0.02
        && electric.slice(1).every(state => numericValue(state.val) !== null && state.val >= 0 && state.val <= 0.5)
        && Number.isFinite(requestedW) && Number.isFinite(safeMaximumW)
        && minimumW > 0 && requestedW >= minimumW && safeMaximumW >= minimumW) {
        return {eligible: true, qualified: true, reason: 'error5-cleared-resume',
            until: error5Proof.until, remainingS: Math.ceil((error5Proof.until - now) / 1000)};
    }

    const maxAgeMs = Math.max(5, Number(nativeConfig.wallboxMeasurementMaxAgeS) || 30) * 1000;
    const maximumGapMs = Math.min(10000, Math.max(2,
        readNumber(`${CFG.root}.Config.SlowControlCycle_s`, 5)) * 1000 + 2000);
    const priceBasis = `${priceStart ? 'authorized-grid' : 'pv'}:${
        getState(`${CFG.root}.Config.Wallbox${wb}PriceChargingEnabled`)?.val === true}:${
        vehicle.priceSessionId || ''}`;
    const car = vehiclePriceActualState(CFG.dp.wallboxCar[wb]);
    const carNumber = numericValue(car?.val);
    const soc = vehicleSocSample(wb, now);
    let failure = '';
    if (context?.selected !== true || context?.valid !== true)
        failure = 'control-or-data-invalid';
    else if (!goodState(activeState) || typeof activeState.val !== 'boolean'
        || !goodState(ownedState) || typeof ownedState.val !== 'boolean'
        || active && (now - activeState.ts > maxAgeMs || now - ownedState.ts > maxAgeMs))
        failure = 'output-evidence-invalid';
    else if (getState(`${base}.OutputFault`)?.val)
        failure = 'output-fault';
    else if (vehicle.release !== true || vehicle.connected !== true || vehicle.socValid !== true
        || !soc.valid || !Number.isFinite(vehicle.targetSocPct) || soc.value >= vehicle.targetSocPct
        || !goodState(car) || ![2, 3, 4].includes(carNumber) || now - car.ts > maxAgeMs
        || vehicle.phaseControlValid === false)
        failure = 'vehicle-ineligible';
    else if (!Number.isFinite(requestedW) || !Number.isFinite(safeMaximumW)
        || !Number.isFinite(minimumW) || minimumW <= 0
        || requestedW < minimumW || safeMaximumW < minimumW)
        failure = 'budget-or-cap-below-minimum';
    else if (retained.lastObservationAt > 0
        && (now < retained.lastObservationAt || now - retained.lastObservationAt > maximumGapMs))
        failure = 'observation-gap';
    else if (retained.qualified && (retained.phases !== phases || retained.priceBasis !== priceBasis))
        failure = 'phase-or-price-basis-changed';

    if (failure) revokeWallboxSequenceResume(wb, failure);
    else if (active && !retained.wasActive && !pending
        && now - activeState.ts <= maxAgeMs && now - ownedState.ts <= maxAgeMs) {
        Object.assign(retained, {qualified: true, phases, priceBasis, until: 0,
            reason: 'active-output-observed'});
    }
    retained.wasActive = active;
    retained.lastObservationAt = now;
    if (!failure && !active && pending && retained.qualified) {
        const until = goodState(deadline) ? numericValue(deadline.val) : null;
        if (until === null || until <= now || (token.ts < now - maxAgeMs && retained.until === 0)
            || (retained.until > 0 && until !== retained.until)) {
            revokeWallboxSequenceResume(wb, 'resume-token-invalid-or-expired');
        } else {
            // Latch the first deadline. Repeated publication cannot extend a
            // stop/resume sequence or replenish a revoked qualification.
            retained.until = until;
            retained.reason = 'prepared-sequence-resume';
            return {eligible: true, qualified: true, reason: retained.reason,
                until, remainingS: Math.ceil((until - now) / 1000)};
        }
    } else if (!failure && !active && !pending && retained.qualified) {
        revokeWallboxSequenceResume(wb, 'stop-without-resume-token');
    }
    return {eligible: false, qualified: retained.qualified, reason: retained.reason,
        until: retained.until || null,
        remainingS: retained.until > now ? Math.ceil((retained.until - now) / 1000) : 0};
}
let slowTargets = {dhwW: 0, heatingW: 0, wallboxW: [0, 0, 0], wallboxA: [0, 0, 0],
    wallboxExpectedW: [0, 0, 0], wallboxPhases: [1, 1, 1], wallboxRecommendedPhases: [1, 1, 1]};

// Allocation owns arithmetic only; this VM keeps timers, ownership and writes.
function splitRealtimePair(availableW, dhwCapW, wallboxCapW, sharePct) {
    return wallboxAllocationPolicy.splitRealtimePair(availableW, dhwCapW, wallboxCapW, sharePct);
}

function quantizeWallbox(requestedW, vehicle, previousA, requestedPhases = 1, actualPowerW = null,
    options = {}) {
    return wallboxAllocationPolicy.quantizeWallbox(requestedW, vehicle, previousA, requestedPhases,
        actualPowerW, options, {
            readSetting: (key, fallback) => readNumber(`${CFG.root}.${key}`, fallback),
            pvImportAdmissionW: value => gridConstraints.pvImportAdmissionW(value)
        });
}

function publishWallboxAllocation(wb, details) {
    write(`${CFG.root}.Control.Wallbox${wb}.AllocationDiagnostics_JSON`,
        JSON.stringify({...details, phaseDecision: wallboxPhaseDecision[wb]}));
}

const wallboxStartDiagnostics = [{}, {}, {}];
function stabilizedWallboxPower(wb, requestedW, vehicle, previousA, requestedPhases, now,
    safetyCapW = Infinity, priceStart = false, resumeContext = null) {
    const phases = requestedPhases >= 3 && vehicle.phaseSwitchEnabled
        && vehicle.maximumPhases >= 3 ? 3 : 1;
    const voltage = Math.max(200, readNumber(`${CFG.root}.Config.WallboxNominalVoltage_V`, 230));
    const minimumA = phases === 3 ? vehicle.minCurrent3pA : vehicle.minCurrent1pA;
    const minimumW = Math.max(0, minimumA * voltage * phases);
    const mandatory = Boolean(vehicle.mustCharge);
    const reserveW = resumeContext?.startReserveW
        ?? Math.max(0, readNumber(`${CFG.root}.Config.WallboxStartReserve_W`, 300));
    // The timer qualifies volatile surplus. A live tariff grant already has
    // its own slot, session, price and remaining-energy checks.
    if (priceStart && wallboxStartCandidateSince[wb] > 0)
        resetWallboxStartCandidate(wb, 'authorized-price-start', now, requestedW);
    const startDelayMs = priceStart ? 0 : Math.min(resumeContext?.maximumStartDelayMs ?? Infinity, Math.max(0,
        readNumber(`${CFG.root}.Config.WallboxStartDelay_s`, 30)) * 1000);
    const minimumRunMs = Math.max(0,
        readNumber(`${CFG.root}.Config.WallboxMinimumRunTime_s`, 120)) * 1000;
    const safeMaximumW = Math.max(0, Math.min(vehicle.maximumPowerW, safetyCapW));
    const diagnostics = wallboxStartDiagnostics[wb] = {minimumW, reserveW,
        startThresholdW: wallboxStartCandidateSince[wb] > 0 || priceStart
            ? minimumW : minimumW + reserveW,
        requestedW, safetyMaximumW: Number.isFinite(safeMaximumW) ? safeMaximumW : null,
        priceStart, mandatory, startDelayRemainingS: 0, reason: 'running-budget',
        ...(resumeContext?.maximumStartDelayMs === undefined ? {} : {startDelayMs}),
        history: wallboxStartHistory[wb], candidateSince: wallboxStartCandidateSince[wb] || null,
        reserveShortfallW: Math.max(0, minimumW + reserveW - requestedW),
        minimumShortfallW: Math.max(0, minimumW - requestedW)};
    const productionControlEnabled = Boolean(
        getState(`${CFG.root}.Devices.Wallbox${wb}.ControlEnabled`)?.val);
    const outputState = getState(`${CFG.root}.Devices.Wallbox${wb}.OutputActive`);
    const outputActive = outputState?.val === true;
    diagnostics.vehicleHandoff = preparedWallboxVehicleHandoff(wb, vehicle,
        requestedW, minimumW, reserveW, safeMaximumW, phases, priceStart, now, resumeContext);
    diagnostics.sequenceResume = preparedWallboxSequenceResume(wb, vehicle,
        requestedW, minimumW, safeMaximumW, phases, priceStart, now, resumeContext);
    const thermalResume = preparedWallboxThermalResume(wb, vehicle,
        requestedW, minimumW, safeMaximumW, phases, priceStart, now, resumeContext);
    if (resumeContext?.thermalPriority || wallboxThermalResume[wb].warmAt
        || wallboxThermalResume[wb].stoppedAt || thermalResume.eligible || thermalResume.waiting)
        diagnostics.thermalResume = thermalResume;
    if (resumeContext?.uptakeTransfer) diagnostics.uptakeTransfer = resumeContext.uptakeTransfer;
    if (diagnostics.vehicleHandoff.qualified && wallboxVehicleHandoff?.retainStartQualification)
        diagnostics.startThresholdW = minimumW;
    if (resumeContext?.handoffWaiting === true || diagnostics.vehicleHandoff.waiting) {
        diagnostics.reason = diagnostics.vehicleHandoff.waiting
            ? diagnostics.vehicleHandoff.reason : 'donor-stop-confirmation-pending';
        resetWallboxStartCandidate(wb, diagnostics.reason, now, requestedW);
        diagnostics.candidateSince = null;
        return 0;
    }
    const handoffSince = Number(getState(`${CFG.root}.Control.RestartHandoffSince`)?.val || 0);
    const newRestartHandoff = outputActive && handoffSince > wallboxLastHandoffSince[wb]
        && handoffSince <= now && now - handoffSince < wallboxAllocationPolicy.restartHandoffTimeoutMs(nativeConfig.wallboxRestartHandoffTimeoutS)
            + Math.max(0, Number(nativeConfig.wallboxRestartHandoffSettleS) || 10) * 1000 + 120000;

    // In production the minimum run time starts with the real output, not with
    // an earlier simulated target. Otherwise it may already be expired when the
    // go-e start sequence has only just completed.
    if (productionControlEnabled) {
        if (newRestartHandoff) {
            // OutputActive remains true across the process restart, so no
            // boolean edge exists. The new handoff generation is the explicit
            // edge that starts a fresh productive minimum-run interval.
            wallboxRunStartedAt[wb] = now;
            wallboxLastHandoffSince[wb] = handoffSince;
        } else if (outputActive && !wallboxOutputWasActive[wb]) {
            // OutputActive is refreshed by the productive output after a safe
            // restart handoff. Its ts is therefore the reliable beginning of
            // the new minimum-run interval; lc may still belong to yesterday.
            const changedAt = Math.max(Number(outputState?.lc || 0), Number(outputState?.ts || 0));
            wallboxRunStartedAt[wb] = changedAt > 0 && changedAt <= now ? changedAt : now;
        } else if (!outputActive) wallboxRunStartedAt[wb] = 0;
        wallboxOutputWasActive[wb] = outputActive;
    }

    const softPauseEligible = resumeContext?.softStartPause === true && !mandatory && !priceStart
        && previousA <= 0 && !outputActive && startDelayMs > 0
        && Number.isFinite(requestedW) && Number.isFinite(safeMaximumW)
        && Number.isFinite(minimumW) && minimumW > 0
        && vehicle.maximumPowerW >= minimumW;
    const pauseObservation = wallboxStartSoftPause[wb];
    // An invalid source, a changed topology or an expired observation must
    // not carry a paused qualification into a different start episode.
    if (pauseObservation?.pausedAt != null
        && (!softPauseEligible || pauseObservation.phases !== phases || pauseObservation.minimumW !== minimumW)) {
        resetWallboxStartCandidate(wb, 'soft-start-pause-context-lost', now, requestedW);
        diagnostics.candidateSince = null;
        diagnostics.startThresholdW = minimumW + reserveW;
    } else if (!softPauseEligible) wallboxStartSoftPause[wb] = null;
    const pauseBelowMinimum = () => {
        if (!softPauseEligible || !advanceWallboxStartPause(wb, now, phases, minimumW, true)) return false;
        diagnostics.reason = 'start-delay-paused-soft-budget';
        diagnostics.candidateSince = wallboxStartCandidateSince[wb];
        diagnostics.startDelayRemainingS = Math.max(0,
            Math.ceil((startDelayMs - (now - wallboxStartCandidateSince[wb])) / 1000));
        diagnostics.softPause = {active: true, totalMs: wallboxStartSoftPause[wb].totalMs,
            episodeMs: now - wallboxStartSoftPause[wb].pausedAt,
            maximumEpisodeMs: WALLBOX_START_SOFT_PAUSE_MS, maximumTotalMs: WALLBOX_START_TOTAL_PAUSE_MS};
        return true;
    };

    // Binding device, commissioning and grid-operator limits always override
    // start hysteresis and minimum run time.
    if (!Number.isFinite(requestedW) || !Number.isFinite(safeMaximumW)
        || !Number.isFinite(minimumW) || minimumW <= 0 || safeMaximumW < minimumW) {
        if (safeMaximumW < minimumW && pauseBelowMinimum()) return 0;
        diagnostics.reason = safeMaximumW < minimumW ? 'safety-cap-below-minimum' : 'invalid-budget';
        resetWallboxStartCandidate(wb, diagnostics.reason, now, requestedW);
        diagnostics.candidateSince = null;
        wallboxRunStartedAt[wb] = 0;
        return 0;
    }
    requestedW = Math.min(requestedW, safeMaximumW);

    if (mandatory) {
        diagnostics.reason = 'mandatory-charge';
        clearWallboxStartCandidate(wb);
        if (!productionControlEnabled && (previousA <= 0 || wallboxRunStartedAt[wb] <= 0))
            wallboxRunStartedAt[wb] = now;
        return Math.min(safeMaximumW, Math.max(requestedW, minimumW));
    }
    // A confirmed productive output is authoritative. The simulated target may
    // briefly be zero while the direct output guard is holding minimum current.
    // Treating that as a stopped wallbox would incorrectly arm a second start
    // delay and erase the productive minimum-run timestamp.
    if (previousA > 0 || outputActive) {
        clearWallboxStartCandidate(wb);
        if (!productionControlEnabled && wallboxRunStartedAt[wb] <= 0)
            wallboxRunStartedAt[wb] = now;
        if (requestedW >= minimumW) return requestedW;
        diagnostics.reason = 'running-budget-shortfall';
        // Productive minimum-runtime and stop-delay guards belong to the
        // output controller. Passing a fabricated minimum-power target here
        // conceals the shortfall and starts the stop delay only *after* the
        // minimum runtime ends. Keep the real demand zero; reserve the held
        // physical load separately below when allocating the EHZ residual.
        if (productionControlEnabled
            && getState(`${CFG.root}.System.RealOutputsEnabled`)?.val === true) return 0;
        if (getState(`${CFG.root}.Config.Wallbox${wb}PriceChargingEnabled`)?.val === true
            && !priceStart) return 0;
        if (wallboxRunStartedAt[wb] > 0
            && now - wallboxRunStartedAt[wb] < minimumRunMs)
            return Math.min(safeMaximumW, minimumW);
        wallboxRunStartedAt[wb] = 0;
        return 0;
    }

    wallboxRunStartedAt[wb] = 0;
    if (diagnostics.uptakeTransfer?.eligible === true) {
        clearWallboxStartCandidate(wb);
        diagnostics.candidateSince = null;
        diagnostics.reason = 'prepared-uptake-budget-transfer';
        return requestedW;
    }
    if (diagnostics.vehicleHandoff.eligible) {
        clearWallboxStartCandidate(wb);
        diagnostics.candidateSince = null;
        diagnostics.startThresholdW = minimumW;
        diagnostics.reason = 'prepared-vehicle-handoff';
        return requestedW;
    }
    if (diagnostics.thermalResume?.qualified && !outputActive && resumeContext?.thermalPriority !== true) {
        diagnostics.reason = diagnostics.thermalResume.eligible ? 'prepared-thermal-resume' : 'thermal-resume-qualification';
        diagnostics.startDelayRemainingS = diagnostics.thermalResume.remainingS || 0;
        clearWallboxStartCandidate(wb);
        diagnostics.candidateSince = null;
        return diagnostics.thermalResume.eligible ? requestedW : 0;
    }
    if (diagnostics.sequenceResume.eligible) {
        // Only avoid a duplicate qualification delay for the same interrupted
        // charge. The output controller still owns OFF ACK, physical zero,
        // peer isolation, phase confirmation and every productive safety gate.
        clearWallboxStartCandidate(wb);
        diagnostics.candidateSince = null;
        diagnostics.startThresholdW = minimumW;
        diagnostics.reason = 'prepared-sequence-resume';
        return requestedW;
    }
    // The extra reserve is required to enter the countdown. Once armed, it
    // acts as hysteresis: the EHZ may continue using the surplus and normal
    // fluctuations inside the reserve do not restart the timer. Only a
    // bounded, explicitly eligible soft deficit may pause it.
    if (wallboxStartSoftPause[wb]?.pausedAt != null && requestedW >= minimumW) {
        if (softPauseEligible && advanceWallboxStartPause(wb, now, phases, minimumW, false)) {
            diagnostics.candidateSince = wallboxStartCandidateSince[wb];
            diagnostics.softPause = {active: false, totalMs: wallboxStartSoftPause[wb].totalMs};
        } else {
            resetWallboxStartCandidate(wb, 'soft-start-pause-expired', now, requestedW);
            diagnostics.candidateSince = null;
            diagnostics.startThresholdW = minimumW + reserveW;
        }
    }
    const startThresholdW = wallboxStartCandidateSince[wb] > 0 || priceStart
        ? minimumW : minimumW + reserveW;
    if (requestedW < startThresholdW) {
        if (pauseBelowMinimum()) return 0;
        diagnostics.reason = 'budget-below-start-threshold';
        resetWallboxStartCandidate(wb, wallboxStartCandidateSince[wb] > 0
            ? 'budget-below-minimum-during-countdown' : diagnostics.reason, now, requestedW);
        diagnostics.candidateSince = null;
        return 0;
    }
    const batteryPvQualified = resumeContext?.batteryPvSince > 0;
    const batteryStartQualified = batteryPvQualified || resumeContext?.batteryTransferReady;
    if (!batteryStartQualified && startDelayMs > 0 && wallboxStartCandidateSince[wb] <= 0) {
        wallboxStartCandidateSince[wb] = now;
        wallboxStartHistory[wb].armedCount++;
        wallboxStartHistory[wb].lastArmedAt = now;
        if (softPauseEligible) wallboxStartSoftPause[wb] = {lastAt: now, pausedAt: null, totalMs: 0, phases, minimumW};
        diagnostics.candidateSince = now;
        diagnostics.reason = 'start-delay';
        diagnostics.startDelayRemainingS = Math.ceil(startDelayMs / 1000);
        return 0;
    }
    if (softPauseEligible && wallboxStartSoftPause[wb]) {
        wallboxStartSoftPause[wb].lastAt = now;
    }
    if (!batteryStartQualified && now - wallboxStartCandidateSince[wb] < startDelayMs) {
        diagnostics.reason = 'start-delay';
        diagnostics.startDelayRemainingS = Math.ceil((startDelayMs - (now - wallboxStartCandidateSince[wb])) / 1000);
        return 0;
    }
    diagnostics.reason = resumeContext?.batteryTransferReady ? 'battery-pv-transfer-qualified'
        : batteryPvQualified ? 'battery-pv-budget-qualified' : priceStart ? 'authorized-price-start' : 'ready-to-start';
    // Keep the elapsed countdown latched until the physical start. The EHZ
    // may need several ticks to shed its existing load before the output can
    // claim the wallbox. Clearing here would re-arm a full delay next tick.
    if (!productionControlEnabled) wallboxRunStartedAt[wb] = now;
    return requestedW;
}

function forecastPhaseWindow(wb, now) {
    const lookAheadMin = Math.max(15, Number(nativeConfig.phaseSwitchLookAheadMin ?? 30));
    const end = now + lookAheadMin * 60000;
    const series = parsePlanSeries(`${CFG.root}.Plan.Wallbox${wb}_48h_JSON`);
    const duration = {1: 0, 3: 0};
    for (const slot of series) {
        const start = Number(slot?.timestamp);
        const phase = Number(slot?.phases);
        if (!Number.isFinite(start) || ![1, 3].includes(phase) || Number(slot?.valueW) <= 0) continue;
        const overlapMin = Math.max(0, Math.min(start + 15 * 60000, end) - Math.max(start, now)) / 60000;
        const chargeShare = clamp(Number(slot?.chargingMinutes ?? 15) / 15, 0, 1);
        duration[phase] += overlapMin * chargeShare;
    }
    if (duration[3] >= lookAheadMin - 0.5 && duration[1] < 0.5) return 3;
    if (duration[1] >= lookAheadMin - 0.5 && duration[3] < 0.5) return 1;
    return 0;
}

function publishWallboxPhaseDecision(wb, details) {
    wallboxPhaseDecision[wb] = details;
    const base = `${CFG.root}.Control.Wallbox${wb}`;
    write(`${base}.PhaseDecision_JSON`, JSON.stringify(details));
    write(`${base}.PhaseDecisionStatus`, details.reason);
    write(`${base}.PhaseDecisionRemaining_s`, details.remainingS || 0);
}

function resetWallboxRealPhaseCandidate(wb) {
    Object.assign(wallboxRealPhaseCandidate[wb], {phase: 0, since: 0, lastObservationAt: 0});
}

function wallboxIdleTelemetryIsolated(wb, now) {
    const base = `${CFG.root}.Devices.Wallbox${wb}`;
    return wallboxAllocationPolicy.isolatedIdleTelemetry({now,
        maximumAgeMs: Math.max(5, Number(nativeConfig.wallboxMeasurementMaxAgeS) || 30) * 1000,
        allow: getState(nativeConfig[`wb${wb}AllowOutputId`]),
        power: getState(CFG.dp.wallboxesKW[wb]),
        currents: (CFG.dp.wallboxPhaseCurrents?.[wb] || []).map(id => getState(id)),
        busy: ['OutputOwned', 'OutputActive', 'StopPowerPending', 'ResponsePending',
            'PhaseSwitchPending', 'PhaseTransitionActive'].some(key => getState(`${base}.${key}`)?.val === true)
            || ['OutputReservedPower_W', 'OutputCommand_A'].some(key => readNumber(`${base}.${key}`, 0) > 0)});
}

function wallboxPhaseBudgetSourcesValid(scope, now, coordination = null, diagnostics = null) {
    const invalid = (id, maximumAgeMs, state, reason) => {
        if (Array.isArray(diagnostics) && diagnostics.length < 12) {
            const raw = state?.val;
            diagnostics.push({id: typeof id === 'string' ? id.slice(0, 512) : null, reason,
                rawValue: typeof raw === 'string' ? raw.slice(0, 120)
                    : (typeof raw === 'number' && Number.isFinite(raw) || typeof raw === 'boolean') ? raw : null,
                ack: typeof state?.ack === 'boolean' ? state.ack : null,
                q: Number.isFinite(state?.q) ? state.q : null,
                ts: Number.isFinite(state?.ts) ? state.ts : null,
                ageMs: Number.isFinite(state?.ts) ? now - state.ts : null,
                maximumAgeMs: Number.isFinite(maximumAgeMs) ? maximumAgeMs : null});
        }
        return false;
    };
    const fresh = (id, maximumAgeMs, wallboxPower = false) => {
        const state = id ? getState(id) : null;
        const rawValue = numericValue(state?.val);
        // Apply the same bounded go-e zero-noise contract as the output guard,
        // only after retaining the original sample. Grid/EHZ values do not
        // inherit this tolerance, and missing/bad/stale sources still fail.
        const value = wallboxPower && typeof normalizeWallboxPowerKW === 'function'
            ? normalizeWallboxPowerKW(rawValue) : rawValue;
        if (!state) return invalid(id, maximumAgeMs, state, 'source-missing');
        if (state.ack !== true) return invalid(id, maximumAgeMs, state, 'source-unacknowledged');
        if (state.q) return invalid(id, maximumAgeMs, state, 'source-quality-invalid');
        if (!(value !== null && value >= 0)) return invalid(id, maximumAgeMs, state, 'source-value-invalid');
        if (!Number.isFinite(state.ts) || !(state.ts > 0 && state.ts <= now + 1000))
            return invalid(id, maximumAgeMs, state, 'source-timestamp-invalid');
        if (!(now - state.ts <= maximumAgeMs)) return invalid(id, maximumAgeMs, state, 'source-stale');
        return true;
    };
    if (![CFG.dp.gridImport, CFG.dp.gridExport].every(id => fresh(id,
        SMA_GRID_MAX_AGE_MS))) return false;
    const gridPair = gridMeasurement.read(getState, CFG.dp.gridImport, CFG.dp.gridExport, now,
        nativeConfig.gridPairTimestampMode || 'publication');
    if (!gridPair.valid) return invalid(CFG.dp.gridImport, SMA_GRID_MAX_AGE_MS, getState(CFG.dp.gridImport), 'grid-pair-incoherent');
    const wallboxAgeMs = Math.max(5, Number(nativeConfig.wallboxMeasurementMaxAgeS) || 30) * 1000;
    // Reclaimed productive load must be observed. A delayed, unused OFF peer
    // is excluded instead: its historical watts are never reclaimed.
    if (scope.wallboxes.some(wb => !wallboxIdleTelemetryIsolated(wb, now) && !fresh(CFG.dp.wallboxesKW[wb], wallboxAgeMs, true))) return false;
    if (scope.dhw) {
        if ((CFG.dp.myPvDhwOutputW || []).length !== 3)
            return invalid(null, null, null, 'dhw-power-mapping-incomplete');
        if (CFG.dp.myPvDhwOutputW.some(id => !fresh(id, coordination ? 120000 : CFG.dataMaxAgeMs))) return false;
    }
    if (coordination) {
        const heatingArmed = nativeConfig.globalWriteEnabled === true && nativeConfig.heatingPresent === true
            && nativeConfig.heatingControlEnabled === true && nativeConfig.heatingProductionArmed === true
            && getState(`${CFG.root}.Devices.MyPV_Heating.DriverReady`)?.val === true
            && getState(`${CFG.root}.Devices.MyPV_Heating.ControlEnabled`)?.val === true
            && getState(`${CFG.root}.Devices.MyPV_Heating.Present`)?.val === true;
        if (heatingArmed && (typeof heatingActualPower !== 'function' || !heatingActualPower().valid))
            return invalid(`${CFG.root}.Devices.MyPV_Heating.ActualPower_W`, null,
                getState(`${CFG.root}.Devices.MyPV_Heating.ActualPower_W`), 'heating-power-contract-invalid');
        // The battery helper already checks its identified driver's ACK,
        // quality and completed-poll heartbeat for unchanged AC measurements.
        const batteryPresent = getState(`${CFG.root}.Devices.Battery.Present`)?.val === true
            || getState(`${CFG.root}.Devices.Battery.OutputOwned`)?.val === true;
        if (batteryPresent && (typeof batteryMeasuredPowerW !== 'function'
            || !Number.isFinite(batteryMeasuredPowerW()))) {
            const id = CFG.dp.batteryAcPower || CFG.dp.batteryPower;
            return invalid(id, null, id ? getState(id) : null, 'battery-power-contract-invalid');
        }
    }
    return true;
}

// A known preparation may observe the follower's native ack=false mode
// write before the output driver has published PhaseSwitchPending. Retain
// only that exact bounded destination; it never confirms hardware or ON.
function wallboxStartPhaseEcho(wb, vehicle, now) {
    const preparation = wallboxStartPreparation[wb];
    if (!preparation || vehicle.phaseControlMode !== 'ems'
        || preparation.previousPhase === preparation.phase) return false;
    const timeoutMs = Math.max(30, Math.min(900,
        Number(nativeConfig.wallboxPhaseSwitchTimeoutS) || 180)) * 1000;
    const target = getState(`${CFG.root}.Control.Targets.Wallbox${wb}_Phases`);
    const modeId = String(vehicleSetting(wb, 'PhaseModeId', '')).trim() || CFG.dp.wallboxPhaseModes?.[wb];
    const mode = modeId ? getState(modeId) : null;
    return now >= preparation.requestedAt && now - preparation.requestedAt <= timeoutMs
        && target?.ack === true && !target.q && target.val === preparation.phase
        && target.ts > 0 && target.ts <= now + 1000
        && mode?.ack === false && !mode.q && mode.ts >= preparation.requestedAt
        && mode.ts >= Number(target.lc || target.ts) && mode.ts <= now + 1000
        && numericValue(mode.val) === (preparation.phase === 3 ? 2 : 1)
        && getState(`${CFG.root}.Devices.Wallbox${wb}.PhaseSwitchTimedOut`)?.val !== true;
}

function wallboxHousePhaseCurrentA(phase, voltage, now, directional) {
    const measured = id => {
        const state = id ? getState(id) : null;
        const value = numericValue(state?.val);
        return state?.ack === true && !state.q && value !== null && value >= 0
            && state.ts > 0 && state.ts <= now + 1000 && now - state.ts <= SMA_GRID_MAX_AGE_MS
            ? value : null;
    };
    if (!directional) return measured(CFG.dp.myPvDhwHaCurrentA?.[phase]);
    return gridConstraints.netImportCurrentA(measured(CFG.dp.haPhaseImportW?.[phase]),
        measured(CFG.dp.haPhaseExportW?.[phase]), voltage);
}

// Called only for a stopped car. Its former current setting frees no amps.
function bookedThreePhaseStartFits(wb, minimumA, voltage, now) {
    const workingA = numericValue(getState(`${CFG.root}.Config.HouseConnectionWorkingLimit_A`)?.val);
    if (!(workingA > 0) || typeof coordinatedPhaseReservations !== 'function') return false;
    const reservation = coordinatedPhaseReservations(`Wallbox${wb}`);
    if (!reservation.valid) return false;
    const directional = CFG.dp.haPhaseImportW?.some(Boolean) || CFG.dp.haPhaseExportW?.some(Boolean);
    return [0, 1, 2].every(phase => {
        const measuredA = wallboxHousePhaseCurrentA(phase, voltage, now, directional);
        const pendingW = reservation.otherW?.[phase];
        return measuredA !== null && Number.isFinite(pendingW) && pendingW >= 0
            && measuredA + pendingW / Math.min(230, voltage) + minimumA <= workingA;
    });
}

// During adoption the retained output topology is the last known physical
// command, not the default of a newly initialized target array. Holding it
// grants no amps or watts; the output driver still validates live measurements,
// the tariff/mandatory permission, and every physical hard limit.
function restartWallboxPhaseHold(wb) {
    const base = `${CFG.root}.Devices.Wallbox${wb}`;
    const good = state => state?.ack === true && !state.q;
    const handoff = getState(`${CFG.root}.Control.RestartHandoffActive`);
    if (nativeConfig[`wb${wb}PhaseControlMode`] !== 'ems' || !good(handoff) || handoff.val !== true)
        return null;
    const since = getState(`${CFG.root}.Control.RestartHandoffSince`);
    const owned = getState(`${base}.OutputOwned`), active = getState(`${base}.OutputActive`);
    const phases = getState(`${base}.OutputPhases`);
    const target = getState(`${CFG.root}.Control.Targets.Wallbox${wb}_Phases`);
    if (![since, owned, active, phases, target].every(good)
        || !Number.isFinite(since.val) || since.val <= 0
        || owned.val !== true || active.val !== true
        || ![1, 3].includes(phases.val) || ![1, 3].includes(target.val)
        || ['PhaseSwitchPending', 'PhaseTransitionActive'].some(key => getState(`${base}.${key}`)?.val === true))
        return null;
    // Do not reverse a genuine pre-restart phase destination or manufacture
    // a phase acknowledgement. Only correct a new transient target when the
    // actual acknowledged go-e topology still matches the retained output.
    if (target.val !== phases.val && !(Number(target.lc ?? target.ts) >= since.val)) return null;
    const feedback = vehiclePhaseControl(wb);
    return feedback.phaseFeedbackValid && feedback.confirmedPhases === phases.val ? phases.val : null;
}

function publishRealtimeWallboxPhaseTarget(wb, phase) {
    write(`${CFG.root}.Control.Targets.Wallbox${wb}_Phases`, restartWallboxPhaseHold(wb) ?? phase);
}

function stabilizedPhaseTarget(wb, vehicle, recommendedPhases, now, realContext = null) {
    if (typeof phaseTestWallboxCurrent === 'function' && phaseTestWallboxCurrent(wb) !== null)
        return 1;
    // One cold-start topology per continuous preparation. A changing PV
    // budget must not upgrade 1P -> 3P midway through the start countdown.
    // A genuine loss of 3P funding may downgrade once, never oscillate back.
    if (!realContext || realContext.starting !== true || realContext.active === false)
        wallboxStartPreparation[wb] = null;
    const preparation = wallboxStartPreparation[wb];
    if (preparation && (now < preparation.lastObservationAt
        || now - preparation.lastObservationAt > wallboxHandoffMaximumGapMs()
        || realContext.valid !== true && realContext.pending !== true)) {
        wallboxStartPreparation[wb] = null;
        resetWallboxStartCandidate(wb, 'start-preparation-invalid', now);
    }
    if (wallboxStartPreparation[wb]) wallboxStartPreparation[wb].lastObservationAt = now;
    const report = (phase, reason, details = {}) => {
        publishWallboxPhaseDecision(wb, {timestamp: now, phase, reason,
            basis: realContext ? 'real-budget' : 'forecast', remainingS: 0, ...details});
        return phase;
    };
    if (!vehicle.phaseSwitchEnabled) {
        const minimumW = vehicle.minCurrent1pA * Math.max(200,
            readNumber(`${CFG.root}.Config.WallboxNominalVoltage_V`, 230));
        const reserveW = Math.max(0, readNumber(`${CFG.root}.Config.WallboxStartReserve_W`, 300));
        if (wallboxStartPreparation[wb]?.fixedReclaim === true
            && realContext?.starting === true && realContext.active !== false
            && realContext.valid === true && realContext.pending !== true
            && realContext.preStartReady === true && realContext.budgetW >= minimumW + reserveW) {
            const prepared = wallboxStartPreparation[wb];
            wallboxStartPreparation[wb] = {phase: 1, since: prepared?.since ?? now,
                lastObservationAt: now, requestedAt: prepared?.requestedAt ?? now, previousPhase: 1,
                fixedReclaim: true};
        } else wallboxStartPreparation[wb] = null;
        resetWallboxRealPhaseCandidate(wb);
        wallboxRealPhaseEpisode[wb] = false;
        stableWallboxPhases[wb] = 1;
        return report(1, 'fixed-one-phase');
    }
    // When the existing phase script is the authority, its confirmed psm
    // determines both the ampere quantization and the EHZ split thresholds.
    // Forecast recommendations must not create an unfulfilled 3P request and
    // then drop a physically 1P car's budget below a fictitious 3P minimum.
    if (vehicle.phaseControlMode === 'script') {
        wallboxStartPreparation[wb] = null;
        resetWallboxRealPhaseCandidate(wb);
        wallboxRealPhaseEpisode[wb] = false;
        stableWallboxPhases[wb] = vehicle.phaseFeedbackValid ? vehicle.confirmedPhases : 0;
        return report(stableWallboxPhases[wb], 'external-phase-authority');
    }
    if (vehicle.phaseControlValid === false) {
        wallboxStartPreparation[wb] = null;
        resetWallboxRealPhaseCandidate(wb);
        wallboxRealPhaseEpisode[wb] = false;
        return report(0, 'invalid-phase-authority');
    }
    const restartPhase = realContext ? restartWallboxPhaseHold(wb) : null;
    if (restartPhase !== null) {
        stableWallboxPhases[wb] = restartPhase;
        wallboxStartPreparation[wb] = null;
        resetWallboxRealPhaseCandidate(wb);
        return report(restartPhase, 'restart-phase-hold', {
            valid: realContext.valid === true && vehicle.phaseFeedbackValid,
            budgetW: realContext.budgetW, confirmedPhases: vehicle.confirmedPhases});
    }
    if (vehicle.maximumPhases < 3) {
        wallboxStartPreparation[wb] = null;
        resetWallboxRealPhaseCandidate(wb);
        wallboxRealPhaseEpisode[wb] = false;
        stableWallboxPhases[wb] = 1;
        return report(1, 'vehicle-one-phase');
    }
    if (![1, 3].includes(stableWallboxPhases[wb])) {
        const existing = Number(getState(`${CFG.root}.Control.Targets.Wallbox${wb}_Phases`)?.val);
        // In a real episode initialize from acknowledged hardware rather than
        // an observer target retained from before the productive handover.
        stableWallboxPhases[wb] = realContext && vehicle.phaseFeedbackValid
            ? vehicle.confirmedPhases : [1, 3].includes(existing) ? existing
            : recommendedPhases >= 3 ? 3 : 1;
    }
    if (realContext) {
        if (realContext.active === false) wallboxRealPhaseEpisode[wb] = false;
        else if (!wallboxRealPhaseEpisode[wb]) {
            if (realContext.pending === true) {
                // A follower already in transition owns its bounded destination;
                // an old observer array must not cancel that target on entry.
                const target = getState(`${CFG.root}.Control.Targets.Wallbox${wb}_Phases`);
                const phases = numericValue(target?.val);
                if (target?.ack === true && !target.q && [1, 3].includes(phases))
                    stableWallboxPhases[wb] = phases;
            } else if (realContext.valid === true && vehicle.phaseFeedbackValid) {
                // A new productive selection/scope starts at observed hardware.
                // A forecast choice made before Master EIN is not a qualified
                // real request, even if the old target array happens to be valid.
                stableWallboxPhases[wb] = vehicle.confirmedPhases;
                wallboxRealPhaseEpisode[wb] = true;
                resetWallboxRealPhaseCandidate(wb);
            }
        }
    } else wallboxRealPhaseEpisode[wb] = false;
    const holdMs = Math.max(0, Number(nativeConfig.phaseSwitchMinHoldMin ?? 30)) * 60000;
    // Observer-only requests do not start a productive hold interval. Genuine
    // real requests retain theirs across temporary selection/control losses.
    const phaseChangedAt = realContext ? lastRealPhaseChangeAt[wb] : lastPhaseChangeAt[wb];
    const holdRemainingS = Math.max(0, Math.ceil((holdMs - (now - phaseChangedAt)) / 1000));
    if (realContext) {
        const proof = wallboxRealPhaseCandidate[wb];
        const gap = proof.lastObservationAt > 0 && (now < proof.lastObservationAt
            || now - proof.lastObservationAt > wallboxHandoffMaximumGapMs());
        const budgetW = numericValue(realContext.budgetW);
        const valid = realContext.active !== false && realContext.valid === true
            && vehicle.phaseFeedbackValid && budgetW !== null && budgetW >= 0;
        const baseDetails = {valid, budgetW, holdRemainingS,
            confirmedPhases: vehicle.phaseFeedbackValid ? vehicle.confirmedPhases : null,
            authorizedGridW: Number(realContext.authorizedGridW) || 0};
        // During the follower's bounded stop/change/restart handshake, retain
        // its requested destination. A command echo or zero vehicle response
        // is not a new phase decision and must never restart a qualification.
        if (!valid || realContext.pending === true || gap) {
            resetWallboxRealPhaseCandidate(wb);
            return report(stableWallboxPhases[wb], realContext.pending === true
                ? 'phase-transition-pending' : gap ? 'observation-gap'
                    : realContext.reason || 'real-budget-invalid', baseDetails);
        }
        const voltage = Math.max(200, readNumber(`${CFG.root}.Config.WallboxNominalVoltage_V`, 230));
        const reserveW = Math.max(0, readNumber(`${CFG.root}.Config.WallboxStartReserve_W`, 300));
        const deadbandW = Math.max(0, readNumber(`${CFG.root}.Control.Deadband_W`, 100));
        const minimum1W = vehicle.minCurrent1pA * voltage;
        const minimum3W = vehicle.minCurrent3pA * voltage * 3;
        // A morning tariff slot may need 3P even at 6 A, e.g. when 1P
        // headroom on the mapped grid phase is smaller than the vehicle cap.
        const morning = vehicle.datedTrip?.morning;
        const morningThree = vehicle.departurePhases === 3 && vehicle.departureW > 0
            && morning?.windows?.some(s => s.phases === 3 && s.from <= now && now < s.until);
        const bookedKey = realContext.starting === true ? realContext.bookedThreePhaseKey
            ?? (morningThree ? `morning:${morning.at}:${morning.connectedSince}` : null) : null;
        // A newly authorized tariff duty may replace an idle PV preparation.
        // Its topology also expires when the grid permission is withdrawn.
        const previous = wallboxStartPreparation[wb];
        if (previous && (previous.bookedKey ?? null) !== bookedKey) {
            wallboxStartPreparation[wb] = null;
            resetWallboxStartCandidate(wb, 'start-phase-booking-changed', now, budgetW);
        }
        if (realContext.forceOnePhase === true && vehicle.phaseControlMode === 'ems') {
            if (realContext.starting === true) {
                const prepared = wallboxStartPreparation[wb];
                if (prepared && prepared.phase !== 1)
                    resetWallboxStartCandidate(wb, 'start-topology-fallback', now, budgetW);
                wallboxStartPreparation[wb] = {phase: 1, bookedKey, since: prepared?.since ?? now,
                    lastObservationAt: now, requestedAt: prepared?.phase === 1 ? prepared.requestedAt : now,
                    previousPhase: prepared?.phase === 1 ? prepared.previousPhase : vehicle.confirmedPhases};
            }
            // A shared mandatory floor has a 1P topology. It is a request,
            // not a fabricated go-e acknowledgement; the output/follower keeps
            // the old physical reservation until the real transition completes.
            stableWallboxPhases[wb] = 1;
            resetWallboxRealPhaseCandidate(wb);
            return report(1, 'parallel-minimum-one-phase', {...baseDetails, remainingS: 0});
        }
        const maximum1W = Math.min(vehicle.maximumPowerW, vehicle.maxCurrent1pA * voltage);
        const downBelowW = minimum3W - deadbandW;
        const downMinimumW = minimum1W + reserveW;
        const upAboveW = Math.max(maximum1W + reserveW, minimum3W + reserveW);
        const departureNeedsThree = vehicle.departureW > 0 && vehicle.departurePhases === 3
            && budgetW >= minimum3W && (budgetW > maximum1W || morningThree);
        const thresholdsValid = [minimum1W, minimum3W, maximum1W, downBelowW,
            downMinimumW, upAboveW].every(Number.isFinite) && minimum1W > 0
            && minimum3W > 0 && maximum1W >= minimum1W;
        // Cold start / stopped receiving vehicle: select the usable topology
        // before release instead of applying a running-car qualification/hold.
        // A manual/mandatory minimum changes funding, not the need to choose
        // a usable topology BEFORE ON. The budget already contains only the
        // authorized own capacity; the one-phase mandatory floor above still
        // wins when that capacity cannot fund 3P. A running/pending vehicle
        // never receives this cold-start shortcut.
        if (thresholdsValid && realContext.preStartReady === true
            && (budgetW >= downMinimumW || bookedKey && budgetW >= minimum3W)) {
            const prepared = wallboxStartPreparation[wb];
            let startPhase;
            let reason = 'pre-start-budget-phase';
            if (bookedKey) {
                const fits = budgetW >= minimum3W && vehicle.maximumPowerW >= minimum3W
                    && vehicle.maxCurrent3pA >= vehicle.minCurrent3pA
                    && bookedThreePhaseStartFits(wb, vehicle.minCurrent3pA, voltage, now);
                startPhase = fits ? prepared?.phase ?? 3 : 1;
                const duty = morningThree && !realContext.bookedThreePhaseKey ? 'morning' : 'booked';
                reason = `${duty}-tariff-${startPhase === 3 ? 'three-phase-start' : 'one-phase-fallback'}`;
            } else if (prepared) startPhase = prepared.phase === 3 && budgetW < minimum3W ? 1 : prepared.phase;
            else if (departureNeedsThree) startPhase = 3;
            else if (budgetW < minimum3W + reserveW) startPhase = 1;
            else startPhase = budgetW > upAboveW ? 3 : stableWallboxPhases[wb];
            if (realContext.starting === true) {
                if (prepared && prepared.phase !== startPhase)
                    resetWallboxStartCandidate(wb, 'start-topology-fallback', now, budgetW);
                wallboxStartPreparation[wb] = {phase: startPhase, bookedKey,
                    since: prepared?.since ?? now, lastObservationAt: now,
                    requestedAt: prepared?.phase === startPhase ? prepared.requestedAt : now,
                    previousPhase: prepared?.phase === startPhase ? prepared.previousPhase : vehicle.confirmedPhases};
            }
            if (startPhase !== stableWallboxPhases[wb]) {
                stableWallboxPhases[wb] = startPhase;
                lastPhaseChangeAt[wb] = now;
                lastRealPhaseChangeAt[wb] = now;
            }
            resetWallboxRealPhaseCandidate(wb);
            return report(startPhase, reason, {...baseDetails,
                downMinimumW, minimum3StartW: bookedKey ? minimum3W : minimum3W + reserveW, upAboveW,
                preStartReady: true, remainingS: 0});
        }
        if (wallboxStartPreparation[wb] && realContext.starting === true) {
            resetWallboxRealPhaseCandidate(wb);
            return report(wallboxStartPreparation[wb].phase, 'start-topology-retained', baseDetails);
        }
        const desired = !thresholdsValid ? 0
            : !vehicle.mustCharge && budgetW < downBelowW && budgetW >= downMinimumW ? 1
                : departureNeedsThree || budgetW > upAboveW ? 3 : 0;
        const details = {...baseDetails, downBelowW, downMinimumW, upAboveW,
            mustCharge: Boolean(vehicle.mustCharge), desiredPhase: desired || null};
        if (![1, 3].includes(desired) || desired === stableWallboxPhases[wb]) {
            resetWallboxRealPhaseCandidate(wb);
            return report(stableWallboxPhases[wb], !thresholdsValid ? 'invalid-phase-thresholds'
                : desired ? 'real-budget-matches-phase'
                    : vehicle.mustCharge ? 'mandatory-charge-keeps-phase' : 'real-budget-hysteresis', details);
        }
        if (proof.phase !== desired || proof.since <= 0) Object.assign(proof,
            {phase: desired, since: now, lastObservationAt: now});
        else proof.lastObservationAt = now;
        const setting = Number(nativeConfig[desired === 1
            ? 'phaseSwitchRealDownDelayS' : 'phaseSwitchRealUpDelayS']);
        const delayS = Number.isFinite(setting) ? Math.max(desired === 1 ? 15 : 30,
            Math.min(desired === 1 ? 900 : 1800, setting)) : desired === 1 ? 120 : 300;
        const qualificationRemainingS = Math.max(0,
            Math.ceil((delayS * 1000 - (now - proof.since)) / 1000));
        Object.assign(details, {candidateSince: proof.since, delayS, qualificationRemainingS,
            remainingS: Math.max(qualificationRemainingS, holdRemainingS)});
        if (qualificationRemainingS > 0 || holdRemainingS > 0)
            return report(stableWallboxPhases[wb], qualificationRemainingS > 0
                ? 'real-budget-qualification' : 'phase-minimum-hold', details);
        stableWallboxPhases[wb] = desired;
        lastPhaseChangeAt[wb] = now;
        lastRealPhaseChangeAt[wb] = now;
        resetWallboxRealPhaseCandidate(wb);
        return report(desired, 'real-budget-phase-request', {...details, remainingS: 0});
    }
    resetWallboxRealPhaseCandidate(wb);
    const hoursRemaining = (vehicle.departureTimestamp - now) / 3600000;
    const urgentThreePhase = vehicle.datedTrip?.overdue ? vehicle.departureW > 0 && vehicle.departurePhases === 3
        : vehicle.gridEnergyRequiredKWh > 0 && hoursRemaining > 0
            && vehicle.gridEnergyRequiredKWh / hoursRemaining * 1000 > vehicle.maxCurrent1pA * 230;
    const forecastPhase = forecastPhaseWindow(wb, now);
    const desired = urgentThreePhase ? 3 : forecastPhase;
    if (![1, 3].includes(desired) || desired === stableWallboxPhases[wb])
        return report(stableWallboxPhases[wb], 'forecast-keeps-phase');
    if (holdRemainingS > 0) return report(stableWallboxPhases[wb], 'phase-minimum-hold',
        {remainingS: holdRemainingS});
    stableWallboxPhases[wb] = desired;
    lastPhaseChangeAt[wb] = now;
    return report(desired, urgentThreePhase ? 'forecast-departure-demand' : 'forecast-phase-request');
}

function resetSlowTargets() {
    liveDepartureGrants.fill(null);
    realtimeParallelActive = false;
    batteryWallboxStartTransfer = null;
    batteryWallboxStartFailure = null;
    lastSlowUpdate = 0;
    lastConsumptionBudgetW = Infinity;
    lastGroupConsumptionKey = '';
    [0, 1, 2].forEach(wb => resetWallboxRealPhaseCandidate(wb));
    wallboxRealPhaseEpisode.fill(false);
    [0, 1, 2].forEach(wb => resetWallboxStartCandidate(wb, 'control-reset'));
    wallboxRunStartedAt = [0, 0, 0];
    wallboxOutputWasActive = [false, false, false];
    wallboxLastHandoffSince = [0, 0, 0];
    wallboxManualHandoff = null;
    lastSelectedRealtimeWallbox = -1;
    wallboxVehicleHandoff = null;
    wallboxDisconnectedDonor = null;
    wallboxParallelPriorityHandoff = null;
    wallboxParallelPriorityRequest = null;
    wallboxReplugObservation.fill(null);
    wallboxUptakeObservation.fill(null);
    wallboxMinimumPvRise.fill(null);
    wallboxUptakeStarts.fill(null);
    wallboxHandoffSessionStartedAt = Date.now();
    for (const [wb, proof] of wallboxVehicleHandoffObservation.entries()) {
        let consumed = proof.adoptedGeneration;
        try {
            const marker = JSON.parse(getState(`${CFG.root}.Devices.Wallbox${wb}.OutputAdoptionProof_JSON`)?.val);
            if (marker?.schema === 1 && marker.valid === true && marker.wb === wb
                && Number.isFinite(marker.generation) && marker.generation > 0) consumed = marker.generation;
        } catch (_) { /* No valid adoption marker exists to consume. */ }
        Object.assign(proof, {inactiveObserved: false, inactiveAt: 0, wasActive: false,
            qualified: false, lastActiveAt: 0, lastObservationAt: 0, adoptedGeneration: consumed,
            episodeIdentity: null, recovery: null, responseFaultAt: 0});
    }
    [0, 1, 2].forEach(wb => {
        revokeWallboxSequenceResume(wb, 'control-reset');
        revokeWallboxThermalResume(wb, 'control-reset');
        Object.assign(wallboxSequenceResume[wb], {wasActive: false, lastObservationAt: 0});
    });
    slowTargets = {dhwW: 0, heatingW: 0, wallboxW: [0, 0, 0], wallboxA: [0, 0, 0],
        wallboxExpectedW: [0, 0, 0], wallboxPhases: [1, 1, 1], wallboxRecommendedPhases: [1, 1, 1]};
}

function publishWallboxTimingDiagnostics(wb, now, targetA) {
    const startDelayMs = wallboxStartDiagnostics[wb]?.startDelayMs ?? Math.max(0,
        readNumber(`${CFG.root}.Config.WallboxStartDelay_s`, 30)) * 1000;
    const minimumRunMs = Math.max(0,
        readNumber(`${CFG.root}.Config.WallboxMinimumRunTime_s`, 120)) * 1000;
    const startRemainingS = wallboxStartDiagnostics[wb]?.thermalResume?.waiting
        ? wallboxStartDiagnostics[wb].thermalResume.remainingS
        : wallboxStartCandidateSince[wb] > 0
            ? Math.max(0, Math.ceil((startDelayMs - (now - wallboxStartCandidateSince[wb])) / 1000)) : 0;
    const runRemainingS = wallboxRunStartedAt[wb] > 0
        ? Math.max(0, Math.ceil((minimumRunMs - (now - wallboxRunStartedAt[wb])) / 1000)) : 0;
    write(`${CFG.root}.Vehicles.Wallbox${wb}.StartDelayActive`, startRemainingS > 0);
    write(`${CFG.root}.Vehicles.Wallbox${wb}.StartDelayRemaining_s`, startRemainingS);
    const running = targetA > 0
        || (getState(`${CFG.root}.Devices.Wallbox${wb}.OutputOwned`)?.val === true
            && getState(`${CFG.root}.Devices.Wallbox${wb}.OutputActive`)?.val === true);
    write(`${CFG.root}.Vehicles.Wallbox${wb}.MinimumRunTimeActive`, running && runRemainingS > 0);
    write(`${CFG.root}.Vehicles.Wallbox${wb}.MinimumRunTimeRemaining_s`,
        running ? runRemainingS : 0);
}

function runningWallboxesBeforeBatteryGap() {
    const r = CFG.root, now = Date.now();
    const recent = (ts, maxAge = 10000) => Number.isFinite(ts) && ts > 0 && ts <= now && now - ts <= maxAge;
    const last = getState(`${r}.Control.LastUpdate`);
    if (last?.ack !== true || last.q || !recent(last.val)) return [];
    const parallel = parallelWallboxChargingEnabled();
    const published = getState(`${r}.Control.ParallelWallboxAllocation_JSON`);
    const allocationMaxAge = Math.max(10000, Number(nativeConfig.slowCycleS || 5) * 2000);
    let prior;
    if (published?.ack === true && !published.q && recent(published.ts, allocationMaxAge) && typeof published.val === 'string'
        && published.val.length <= 50000) {
        try { prior = JSON.parse(published.val); } catch { /* No usable prior allocation. */ }
    }
    if (prior?.schema !== 1 || !recent(prior.timestamp, allocationMaxAge)) prior = null;
    const valid = getState(`${r}.Control.Valid`);
    if (valid?.ack !== true || valid.q) return [];
    if (valid.val === false) return prior?.coordinatedBatteryTelemetryGap === true
        && Array.isArray(prior.heldWallboxes) ? prior.heldWallboxes : [];
    if (valid.val !== true) return [];
    return [0, 1, 2].filter(wb => {
        const base = `${r}.Devices.Wallbox${wb}`;
        const amps = readNumber(`${base}.OutputCommand_A`, 0);
        const phases = readNumber(`${base}.OutputPhases`, 0);
        if (!(amps >= 6) || getState(`${base}.OutputActive`)?.val !== true
            || getState(`${base}.OutputOwned`)?.val !== true
            || readNumber(`${r}.Control.Targets.Wallbox${wb}_A`, 0) < amps
            || readNumber(`${r}.Control.Targets.Wallbox${wb}_Phases`, 0) !== phases) return false;
        return parallel ? prior?.valid === true && Array.isArray(prior.allocations)
            && prior.allocations.some(entry => entry?.wb === wb && entry.authorized === true
                && entry.targetA >= amps && entry.phases === phases)
            : getState(`${r}.Control.SelectedWallbox`)?.val === wb;
    });
}

function zeroRealtimeTargets(status, staleWallboxPower = [], batteryTelemetryGap = false) {
    const r = CFG.root;
    const heldWallboxes = batteryTelemetryGap ? runningWallboxesBeforeBatteryGap() : [];
    if (typeof leaveEmergencyHeating === 'function') leaveEmergencyHeating();
    publishPlanFallback(false, status);
    resetSlowTargets();
    write(`${r}.Control.ParallelWallboxAllocation_JSON`, JSON.stringify({schema: 1,
        timestamp: Date.now(), valid: false, order: [], budgetW: 0, hardBudgetW: 0, allocations: [], waiting: [],
        ...(staleWallboxPower.length ? {coordinatedWallboxPowerGap: true, sourceDiagnostics: staleWallboxPower} : {}),
        ...(batteryTelemetryGap ? {coordinatedBatteryTelemetryGap: true, heldWallboxes} : {})}));
    write(`${r}.Control.ActiveWallboxes_JSON`, '[]');
    write(`${r}.Control.ParallelWallboxStatus`, status);
    write(`${r}.Control.Valid`, false);
    write(`${r}.Control.Status`, status);
    write(`${r}.Control.Targets.Battery_W`, 0);
    write(`${r}.Control.Targets.MyPV_DHW_W`, 0);
    write(`${r}.Control.Targets.MyPV_Heating_W`, 0);
    [0, 1, 2].forEach(wb => {
        publishWallboxPhaseDecision(wb, {timestamp: Date.now(), valid: false,
            phase: null, basis: 'unavailable', reason: status, remainingS: 0});
        publishWallboxAllocation(wb, {timestamp: Date.now(), valid: false,
            selected: false, targetA: 0, reason: status});
        write(`${r}.Control.Targets.Wallbox${wb}_W`, 0);
        write(`${r}.Control.Targets.Wallbox${wb}_A`, 0);
        // Keep the physical phase target through restart and wallbox poll
        // gaps. The output still validates hardware and transition deadlines.
        const inheritedPhase = (getState(`${r}.Control.RestartHandoffActive`)?.val === true
            || staleWallboxPower.length > 0 || batteryTelemetryGap)
            && getState(`${r}.Devices.Wallbox${wb}.OutputOwned`)?.val === true
            && getState(`${r}.Devices.Wallbox${wb}.OutputActive`)?.val === true
            && (batteryTelemetryGap || nativeConfig[`wb${wb}PhaseControlMode`] === 'ems');
        if (inheritedPhase) {
            const target = getState(`${r}.Control.Targets.Wallbox${wb}_Phases`);
            const restartPhase = restartWallboxPhaseHold(wb);
            if (restartPhase !== null) {
                slowTargets.wallboxPhases[wb] = restartPhase;
                publishRealtimeWallboxPhaseTarget(wb, restartPhase);
            } else if (target?.ack === true && !target.q && [1, 3].includes(target.val))
                slowTargets.wallboxPhases[wb] = target.val;
            // Missing/invalid phase evidence stays invalid, never synthesize
            // a 1P command for a possibly running 3P charger.
        } else write(`${r}.Control.Targets.Wallbox${wb}_Phases`, 1);
        write(`${r}.Vehicles.Wallbox${wb}.StartDelayActive`, false);
        write(`${r}.Vehicles.Wallbox${wb}.StartDelayRemaining_s`, 0);
        write(`${r}.Vehicles.Wallbox${wb}.MinimumRunTimeActive`, false);
        write(`${r}.Vehicles.Wallbox${wb}.MinimumRunTimeRemaining_s`, 0);
    });
    write(`${r}.Control.Targets.PVBoostRelease`, false);
    write(`${r}.Control.ParallelDistributionActive`, false);
    write(`${r}.Control.ParallelDistributionReleased`, false);
    const previous = getState(`${r}.Control.SelectedWallbox`)?.val;
    const retainSelection = heldWallboxes.includes(previous);
    write(`${r}.Control.SelectedWallbox`, retainSelection ? previous : -1);
    write(`${r}.Control.WallboxSelectionReason`, retainSelection ? status : `Keine Wallbox ausgewaehlt: ${status}`);
    if (typeof resetEnergyCoordination === 'function') resetEnergyCoordination(status, batteryTelemetryGap);
    write(`${r}.Control.LastUpdate`, Date.now());
}

function realtimeProductionScope() {
    const r = CFG.root;
    const production = getState(`${r}.System.RealOutputsEnabled`)?.val === true;
    if (!production) return {production: false, wallboxes: [0, 1, 2], dhw: true};
    // This is deliberately narrower than the forecast: a simulated/unarmed
    // consumer cannot reserve watts that a real controller would never deliver.
    const enabled = [0, 1, 2].filter(wb => nativeConfig[`wb${wb}ControlEnabled`] === true
        && getState(`${r}.Devices.Wallbox${wb}.ControlEnabled`)?.val === true
        && getState(`${r}.Devices.Wallbox${wb}.Present`)?.val === true);
    const scopeConfirmed = enabled.length <= 1 || nativeConfig.multiWallboxAlphaArmed === true;
    const allArmed = enabled.every(wb => nativeConfig[`wb${wb}ProductionArmed`] === true);
    const dhwEnabled = nativeConfig.dhwControlEnabled === true
        && getState(`${r}.Devices.MyPV_DHW.ControlEnabled`)?.val === true;
    const combinedConfirmed = !dhwEnabled || !enabled.length
        || (nativeConfig.combinedProductionArmed === true
            && getState(`${r}.Config.DHWParallelDistributionEnabled`)?.val === true);
    const allowed = nativeConfig.globalWriteEnabled === true
        && scopeConfirmed && allArmed && combinedConfirmed;
    return {production: true, wallboxes: allowed ? enabled : [],
        dhw: allowed && dhwEnabled && getState(`${r}.Devices.MyPV_DHW.Present`)?.val === true};
}

function selectRealtimeWallboxes(wallboxPlans, scope = realtimeProductionScope(), refreshVehicles = true) {
    // A fresh priority command must not use a previous observer cycle's
    // release/connection/SoC mirror. This only refreshes derived diagnostics
    // and timestamp-bounded physical price accounting, never actuator writes.
    if (refreshVehicles) updateVehicles();
    const now = Date.now();
    const groupLimit = typeof groupAccountingEnabledNow === 'function' && groupAccountingEnabledNow()
        ? currentConsumptionLimit() : null;
    const priority = wallboxPriorityRequest(now);
    const manualTargetEligible = candidate => {
        if (!candidate) return false;
        const car = vehiclePriceActualState(CFG.dp.wallboxCar[candidate.wb]);
        const userReleaseId = CFG.dp.wallboxAllow[candidate.wb];
        const userRelease = userReleaseId ? getState(userReleaseId) : null;
        const released = !userReleaseId || userRelease
            && (!userRelease.q || Number(userRelease.q) === 0)
            && Number.isFinite(userRelease.ts) && userRelease.ts > 0 && userRelease.ts <= now + 1000
            && readBooleanInput(userReleaseId) === true;
        // A retained car status need not change while plugged in. Missing,
        // unconfirmed or bad-quality evidence must nevertheless never make a
        // new manual request displace a healthy currently charging vehicle.
        return Boolean(released) && car?.ack === true && (!car.q || Number(car.q) === 0)
            && Number.isFinite(car.ts) && car.ts > 0 && car.ts <= now + 1000
            && [2, 3, 4].includes(numericValue(car.val));
    };
    const candidates = [0, 1, 2].map(wb => ({
        wb, vehicle: groupLimit ? gridGroupVehicle(wb, vehicleState(wb), groupLimit) : vehicleState(wb),
        outputActive: getState(`${CFG.root}.Devices.Wallbox${wb}.OutputOwned`)?.val === true
            && getState(`${CFG.root}.Devices.Wallbox${wb}.OutputActive`)?.val === true,
        outputOwned: Boolean(getState(`${CFG.root}.Devices.Wallbox${wb}.OutputOwned`)?.val),
        priceDue: priceChargingAuthorization(`Wallbox${wb}`, wallboxPlans[wb]).allowed,
        plannedW: Math.max(0, Number(wallboxPlans[wb]?.valueW) || 0),
        plannedPhases: Number(wallboxPlans[wb]?.phases) >= 3 ? 3 : 1
    })).filter(x => x.vehicle.release && scope.wallboxes.includes(x.wb)
        && (!wallboxPlans[x.wb]?.manualOnly || x.vehicle.manualMinimumCurrentA > 0 || x.vehicle.departureW > 0));
    const immediate = candidates.some(c => c.vehicle.minimumDeferred)
        && candidates.some(c => untimedMinimum(c.vehicle) && (!scope.production || manualTargetEligible(c)));
    const yieldsToMinimum = c => immediate && c.vehicle.minimumDeferred === true;
    const preferred = priority.explicit
        ? candidates.find(c => c.wb === priority.index && !yieldsToMinimum(c) && manualTargetEligible(c)) : null;
    const socFallback = candidates.length > 1 && wallboxPriorityVehicleUnplugged(priority, now);
    const previous = lastSelectedRealtimeWallbox;
    const commitment = candidate => candidate.outputOwned ? 2
        : Number(wallboxStartCandidateSince[candidate.wb] > 0 || slowTargets.wallboxA[candidate.wb] > 0);
    const compareFallback = (a, b) => {
        if (!socFallback) return 0;
        const aCommitment = commitment(a), bCommitment = commitment(b);
        return bCommitment - aCommitment
            || (aCommitment > 0 ? Number(b.wb === previous) - Number(a.wb === previous) : 0)
            || compareWallboxSocGap(a.vehicle, b.vehicle);
    };
    const fallbackReason = socFallback ? 'Ersatzwahl: SoC-Abstand, laufende Ladefreigabe behalten; ' : '';
    const publishSelection = reason => {
        write(`${CFG.root}.Control.WallboxSelectionReason`, reason);
        for (const candidate of candidates) candidate.selectionReason = reason;
        lastSelectedRealtimeWallbox = candidates[0]?.wb ?? -1;
        return candidates;
    };
    if (typeof parallelWallboxChargingEnabled === 'function' && parallelWallboxChargingEnabled()) {
        wallboxManualHandoff = null;
        for (let index = candidates.length - 1; index >= 0; index--) {
            if (scope.production && !manualTargetEligible(candidates[index])) candidates.splice(index, 1);
        }
        candidates.forEach(candidate => { candidate.vehicle = parallelWallboxVehicle(candidate.vehicle); });
        candidates.sort((a, b) => Number(yieldsToMinimum(a)) - Number(yieldsToMinimum(b))
            || Number(b.wb === preferred?.wb) - Number(a.wb === preferred?.wb)
            || Number(b.vehicle.belowMinimum) - Number(a.vehicle.belowMinimum)
            || Number(b.vehicle.mustCharge) - Number(a.vehicle.mustCharge)
            || compareFallback(a, b)
            || b.vehicle.effectivePriorityScore - a.vehicle.effectivePriorityScore
            || a.vehicle.latestStartTimestamp - b.vehicle.latestStartTimestamp
            || b.vehicle.priority - a.vehicle.priority || a.wb - b.wb);
        return publishSelection(`${priority.reason}; ${fallbackReason}parallele Mindestladung, Mehrleistung nach Prioritaet; `
            + `Reihenfolge ${candidates.map(candidate => candidate.wb).join(', ') || 'keine'}`);
    }
    let transitionReason = '';
    if (wallboxManualHandoff && priority.explicit && priority.index !== wallboxManualHandoff.target) {
        // A newer user choice cancels the previous intent even when its car
        // cannot currently start. Never complete a superseded preparation.
        transitionReason = 'Vorbereitete manuelle Uebergabe durch neue Prioritaetswahl ersetzt';
        wallboxManualHandoff = null;
    }
    if (wallboxManualHandoff) {
        const target = candidates.find(candidate => candidate.wb === wallboxManualHandoff.target
            && !yieldsToMinimum(candidate) && manualTargetEligible(candidate));
        if (!target || now >= wallboxManualHandoff.until) {
            transitionReason = !target ? 'Vorbereitete manuelle Uebergabe verworfen: Fahrzeug nicht mehr zulaessig'
                : 'Vorbereitete manuelle Uebergabe abgelaufen';
            wallboxManualHandoff = null;
        } else if (target.outputActive && target.outputOwned) wallboxManualHandoff = null;
    }
    const retained = wallboxManualHandoff
        ? candidates.find(candidate => candidate.wb === wallboxManualHandoff.target) : null;
    if (wallboxVehicleHandoff?.qualified && priority.explicit
        && priority.index !== wallboxVehicleHandoff.priorityIndex && priority.index !== wallboxVehicleHandoff.to) {
        wallboxVehicleHandoff.qualified = false;
        wallboxVehicleHandoff.reason = 'priority-selection-changed';
    }
    const preparedVehicle = wallboxVehicleHandoff?.qualified && now < wallboxVehicleHandoff.until
        ? candidates.find(candidate => candidate.wb === wallboxVehicleHandoff.to
            && !yieldsToMinimum(candidate) && manualTargetEligible(candidate)) : null;
    const departures = candidates.filter(c => c.vehicle.departureW > 0 && manualTargetEligible(c))
        .sort((a, b) => compareDepartureMinima(a.vehicle, b.vehicle));
    const due = departures[0];
    if (departures.length > 1) due.vehicle = {...due.vehicle, simultaneousDeparture: true};
    const requested = due || preferred || retained || preparedVehicle;
    const completedDonor = scope.production && scope.wallboxes.some(wb => {
        const proof = wallboxVehicleHandoffObservation[wb];
        const soc = vehicleSocSample(wb, now);
        const target = vehicleState(wb).targetSocPct;
        return proof.qualified && proof.lastActiveAt > 0 && now >= proof.lastActiveAt
            && now - proof.lastActiveAt <= wallboxHandoffMaximumGapMs()
            && getState(`${CFG.root}.Devices.Wallbox${wb}.OutputOwned`)?.val === true
            && !candidates.some(candidate => candidate.wb === wb)
            && soc.valid && Number.isFinite(target) && soc.value >= target;
    });
    if (!requested && scope.production && scope.wallboxes.some(wb =>
        getState(`${CFG.root}.Devices.Wallbox${wb}.OutputOwned`)?.val === true
        && !candidates.some(candidate => candidate.wb === wb)) && !completedDonor) {
        candidates.length = 0;
        return publishSelection('Keine neue Wallbox: bisheriger Ausgang wird sicher beendet');
    }
    // A scheduled purchase may hand over from a PV-only car. Physical OFF
    // acknowledgement remains the output controller's interlock, so selecting
    // the next car never authorizes simultaneous charging. Mandatory needs
    // retain the existing precedence over discretionary price plans.
    const priceHandoff = !candidates.some(candidate => candidate.vehicle.mustCharge);
    candidates.sort((a, b) => (requested ? Number(b.wb === requested.wb) - Number(a.wb === requested.wb) : 0)
        || Number(yieldsToMinimum(a)) - Number(yieldsToMinimum(b))
        || (priceHandoff ? Number(b.priceDue) - Number(a.priceDue) : 0)
        || Number(b.outputActive) - Number(a.outputActive)
        || Number(b.outputOwned) - Number(a.outputOwned)
        || Number(b.vehicle.belowMinimum) - Number(a.vehicle.belowMinimum)
        || Number(b.vehicle.mustCharge) - Number(a.vehicle.mustCharge)
        || Number(b.priceDue) - Number(a.priceDue)
        || compareFallback(a, b)
        // Remove a possibly older observer's manual boost. The current
        // request above is authoritative, including neutral/invalid changes.
        || (b.vehicle.effectivePriorityScore - Number(b.vehicle.selectedPriority))
            - (a.vehicle.effectivePriorityScore - Number(a.vehicle.selectedPriority))
        || Number(b.plannedW > 0) - Number(a.plannedW > 0)
        || a.vehicle.latestStartTimestamp - b.vehicle.latestStartTimestamp);
    const selected = candidates[0];
    if (!selected) {
        wallboxManualHandoff = null;
        return publishSelection(`${priority.reason}; keine zulaessige Wallbox`);
    }
    if (due && due !== preferred) {
        wallboxManualHandoff = null;
        return publishSelection(`Mindest-SoC zur Abfahrt an Wallbox ${due.wb}; sichere Fahrzeuguebergabe`);
    }
    if (preferred) {
        const previous = candidates.find(candidate => candidate.wb !== preferred.wb
            && (candidate.outputActive || candidate.outputOwned))?.wb
            ?? (lastSelectedRealtimeWallbox !== preferred.wb ? lastSelectedRealtimeWallbox : -1);
        if (!(preferred.outputActive && preferred.outputOwned) && previous >= 0
            && (!wallboxManualHandoff || wallboxManualHandoff.target !== preferred.wb)) {
            const startMs = Math.max(0, readNumber(`${CFG.root}.Config.WallboxStartDelay_s`, 30)) * 1000;
            const feedbackMs = Math.max(1, ...[0, 1, 2].map(wb =>
                Number(nativeConfig[`wb${wb}FeedbackTimeoutS`]) || 20)) * 1000;
            const responseMs = Math.max(5, Math.min(120,
                Number(nativeConfig.wallboxResponseSettleTimeoutS) || 45)) * 1000;
            const phaseMs = Math.max(30, Math.min(900,
                Number(nativeConfig.wallboxPhaseSwitchTimeoutS) || 180)) * 1000;
            wallboxManualHandoff = {target: preferred.wb, previous,
                until: now + Math.min(10 * 60000, Math.max(60000,
                    startMs + 2 * feedbackMs + responseMs + phaseMs + 10000))};
        }
        return publishSelection(`${priority.reason}; ${previous >= 0 && !preferred.outputActive
            ? `Uebergabe von Wallbox ${previous}: bestaetigtes AUS und elektrische Ruhe erforderlich`
            : 'ausgewaehlt; Ausgangsschutz bleibt erforderlich'}`);
    }
    if (retained) return publishSelection(`Manuelle Uebergabe zu Wallbox ${retained.wb} bleibt vorbereitet; `
        + 'keine Rueckwahl des noch abschaltenden bisherigen Ausgangs');
    if (preparedVehicle) return publishSelection(`Qualifizierte Fahrzeuguebergabe von Wallbox ${
        wallboxVehicleHandoff.from} zu Wallbox ${preparedVehicle.wb} bleibt vorbereitet; `
        + 'bestaetigtes AUS und elektrische Ruhe bleiben erforderlich');
    const unavailable = priority.explicit ? `${priority.reason} derzeit nicht zulaessig; ` : '';
    const selectedReason = selected.outputActive ? `laufender eigener Auftrag Wallbox ${selected.wb} bleibt ausgewaehlt`
        : selected.outputOwned ? `eigener Auftrag Wallbox ${selected.wb} wird abgeschlossen`
            : `Wallbox ${selected.wb} nach Ladebedarf, Preisfreigabe und automatischer Reihenfolge ausgewaehlt`;
    return publishSelection(`${unavailable || priority.reason + '; '}${transitionReason ? transitionReason + '; ' : ''}${fallbackReason}${selectedReason}`);
}

function parallelWallboxCommitment(wb, voltage, isolateIdle = false) {
    const base = `${CFG.root}.Devices.Wallbox${wb}`;
    const raw = getState(CFG.dp.wallboxesKW[wb]);
    const measured = isolateIdle && wallboxIdleTelemetryIsolated(wb, Date.now()) ? 0 : numericValue(raw?.val);
    const owned = getState(`${base}.OutputOwned`)?.val === true;
    const active = getState(`${base}.OutputActive`)?.val === true;
    const phases = readNumber(`${base}.OutputPhases`, 1) >= 3 ? 3 : 1;
    const command = owned && active ? Math.max(0, readNumber(`${base}.OutputCommand_A`, 0)) : 0;
    const reservedW = Math.max(0, readNumber(`${base}.OutputReservedPower_W`, 0));
    return {owned, active, phases, commandA: command,
        measuredW: measured === null ? null : Math.max(0, measured * 1000),
        reservedW: Math.max(measured === null ? 0 : Math.max(0, measured * 1000),
            command * voltage * phases, reservedW)};
}

// This is a demand ceiling, never a release of physical reservations. First
// nominate a lower donor current; peers still wait for the output driver's
// independent command/measurement proof before its old watts become free.
function observedWallboxUptakeLimit(candidate, commitment, scope, sourcesValid, now) {
    const wb = candidate.wb, base = `${CFG.root}.Devices.Wallbox${wb}`;
    const reset = () => {wallboxUptakeObservation[wb] = null; return null;};
    const maxAge = Math.max(5, Number(nativeConfig.wallboxMeasurementMaxAgeS) || 30) * 1000;
    const good = state => state?.ack === true && !state.q && Number.isFinite(state.ts)
        && state.ts > 0 && state.ts <= now + 1000 && now - state.ts <= maxAge;
    const current = CFG.dp.wallboxPhaseCurrents[wb].map(id => getState(id));
    const power = getState(CFG.dp.wallboxesKW[wb]);
    const feedback = getState(nativeConfig[`wb${wb}AmpereFeedbackId`]);
    const allow = getState(nativeConfig[`wb${wb}AllowOutputId`]);
    const owned = getState(`${base}.OutputOwned`);
    const commandAt = Math.max(readNumber(`${base}.OutputLastWrite`, 0),
        readNumber(`${base}.ResponseSentAt`, 0));
    const ownedAt = owned?.lc || owned?.ts;
    const pendingA = readNumber(`${base}.ResponseCommand_A`, 0);
    const pendingReductionAck = wallboxUptakeObservation[wb]?.qualified
        && getState(`${base}.ResponsePending`)?.val === true
        && pendingA >= 6 && pendingA < commitment.commandA
        && numericValue(feedback?.val) === pendingA && feedback?.ts >= commandAt;
    if (!scope.production || !sourcesValid || typeof getActualState === 'function'
        || !commitment.owned || !commitment.active || candidate.vehicle.mustCharge
        || candidate.price?.gridW > 0 || !wallboxHandoffShadowValid()
        || getState(`${CFG.root}.Control.Enabled`)?.val !== true
        || getState(`${CFG.root}.System.DataValid`)?.val !== true
        || !realtimeAllocationAvailable()
        || !wallboxHandoffSourceValid(wb, now, true)
        || ['PhaseSwitchPending', 'PhaseTransitionActive', 'StopDelayActive'].some(key =>
            getState(`${base}.${key}`)?.val === true)
        || !Number.isFinite(ownedAt) || now - ownedAt < 30000
        || commandAt < wallboxHandoffSessionStartedAt || commandAt > now
        || ![power, feedback, allow, ...current].every(good)
        || allow.val !== 1 || numericValue(feedback.val) !== commitment.commandA && !pendingReductionAck
        || [power, ...current].some(s => s.ts < commandAt)
        || commitment.measuredW === null || commitment.measuredW <= 20) return reset();
    const amps = current.map(s => numericValue(s.val));
    const used = commitment.phases === 3 ? amps : amps.slice(0, 1);
    if (amps.some(a => a === null || a < 0) || used.some(a => a <= .5)
        || commitment.phases === 1 && amps.slice(1).some(a => a > .5)
        || commitment.phases === 3 && Math.max(...used) - Math.min(...used) > 1) return reset();
    const actualA = Math.max(...used), sampleAt = Math.min(power.ts, ...current.map(s => s.ts));
    let observation = wallboxUptakeObservation[wb];
    if (observation && (observation.phases !== commitment.phases || observation.ownedAt !== ownedAt
        || now < observation.observedAt || now - observation.observedAt > wallboxHandoffMaximumGapMs()
        || sampleAt < observation.sampleAt || sampleAt - observation.sampleAt > maxAge)) observation = null;
    if (!observation?.qualified && commitment.commandA - actualA < 4) return reset();
    if (!observation) observation = {since: now, observedAt: now, sampleAt,
        ownedAt, phases: commitment.phases, maximumA: actualA, qualified: false};
    observation.maximumA = observation.qualified ? actualA : Math.max(observation.maximumA, actualA);
    observation.qualified ||= Math.min(now, sampleAt) - observation.since >= 15000;
    Object.assign(observation, {observedAt: now, sampleAt});
    wallboxUptakeObservation[wb] = observation;
    if (!observation.qualified) return null;
    const minimumA = commitment.phases === 3 ? candidate.vehicle.minCurrent3pA : candidate.vehicle.minCurrent1pA;
    const maximumA = commitment.phases === 3 ? candidate.vehicle.maxCurrent3pA : candidate.vehicle.maxCurrent1pA;
    // Two amps retain response/measurement headroom. When the vehicle accepts
    // more again this moving ceiling rises with fresh real uptake, not a timer.
    return {amps: Math.min(maximumA, Math.max(minimumA, Math.ceil(observation.maximumA + 2))),
        phases: commitment.phases, observedA: actualA, since: observation.since,
        observedAt: now, reason: 'sustained-vehicle-uptake-limit'};
}

// Transfer one completed start qualification, never the donor's unconfirmed
// watts. The tapering donor keeps charging. A fixed deadline and one recipient
// per observed episode prevent a static/retained limit from renewing starts.
function prepareUptakeBudgetStart(candidate, requestedW, safeW, phases, requests,
    commitments, limits, scope, sourcesValid, voltage, now) {
    const wb = candidate.wb, base = `${CFG.root}.Devices.Wallbox${wb}`;
    const minimumW = (phases === 3 ? candidate.vehicle.minCurrent3pA * 3
        : candidate.vehicle.minCurrent1pA) * voltage;
    let intent = wallboxUptakeStarts[wb];
    const prior = Boolean(intent);
    if (!intent) {
        if (commitments[wb].owned || commitments[wb].active) return null;
        const donor = requests.find(item => item.wb !== wb && limits.get(item.wb)
            && !wallboxUptakeObservation[item.wb]?.recipient);
        if (!donor) return null;
        intent = {from: donor.wb, until: now + 5 * 60000, phases,
            since: wallboxUptakeObservation[donor.wb].since, lastObservedAt: now};
    }
    const limit = limits.get(intent.from), observation = wallboxUptakeObservation[intent.from];
    const proof = wallboxVehicleHandoffObservation[intent.from];
    const donor = commitments[intent.from];
    const threshold = minimumW + (prior ? 0 : Math.max(0,
        readNumber(`${CFG.root}.Config.WallboxStartReserve_W`, 300)));
    const valid = scope.production && sourcesValid && wallboxHandoffShadowValid()
        && !candidate.price?.allowed && !candidate.vehicle.mustCharge
        && candidate.vehicle.release && candidate.vehicle.socValid
        && candidate.vehicle.connected && candidate.vehicle.phaseControlValid !== false
        && (!candidate.vehicle.phaseSwitchEnabled || candidate.vehicle.phaseFeedbackValid
            && candidate.vehicle.confirmedPhases === phases)
        && !['PhaseSwitchPending', 'PhaseTransitionActive'].some(key => getState(`${base}.${key}`)?.val === true)
        && now < intent.until && now >= intent.lastObservedAt
        && now - intent.lastObservedAt <= wallboxHandoffMaximumGapMs()
        && intent.phases === phases && limit && observation?.since === intent.since
        && proof?.qualified && proof.lastActiveAt > 0
        && now - proof.lastActiveAt <= wallboxHandoffMaximumGapMs()
        && donor.owned && donor.active && donor.phases === limit.phases
        && donor.commandA <= limit.amps && donor.reservedW <= limit.amps * voltage * limit.phases + .5
        && wallboxHandoffSourceValid(intent.from, now, true) && wallboxHandoffSourceValid(wb, now)
        && requestedW >= threshold && safeW >= threshold;
    if (!valid || commitments[wb].active) {wallboxUptakeStarts[wb] = null; return null;}
    observation.recipient = wb + 1;
    intent.lastObservedAt = now;
    wallboxUptakeStarts[wb] = intent;
    return {eligible: true, from: intent.from, until: intent.until,
        reason: 'confirmed-uptake-capacity-transfer'};
}

// A fixed 1P charger has no mode ACK. Its declared/committed one-phase
// topology still needs fresh quiet samples on both unused local phases.
// Switchable chargers retain their independent mode-confirmation contract.
function parallelMinimumOnePhaseTopology(wb, vehicle, now) {
    if (vehicle.phaseSwitchEnabled)
        return vehicle.phaseFeedbackValid && vehicle.confirmedPhases === 1;
    const maximumAgeMs = Math.max(5, Number(nativeConfig.wallboxMeasurementMaxAgeS) || 30) * 1000;
    const unused = CFG.dp.wallboxPhaseCurrents[wb]?.slice(1);
    return unused?.length === 2 && unused.every(id => {
        const state = getState(id), amps = numericValue(state?.val);
        return state?.ack === true && !state.q && Number.isFinite(state.ts)
            && state.ts > 0 && state.ts <= now + 1000 && now - state.ts <= maximumAgeMs
            && amps !== null && amps >= 0 && amps <= 0.5;
    });
}

// A pending start already owns a minimum reservation, even before the car
// draws watts. Ownership/reservation alone could also be an unfinished stop;
// only the output driver's explicit, stage-bounded start proof distinguishes
// it. Refreshing telemetry never extends this original command deadline.
function parallelPendingMinimumStartW(wb, vehicle, commitment, phases, minimumW, now) {
    if (!(minimumW > 0) || !commitment.owned || commitment.reservedW < minimumW
        || commitment.phases !== 1 || phases !== 1
        || !parallelMinimumOnePhaseTopology(wb, vehicle, now)) return 0;
    const base = `${CFG.root}.Devices.Wallbox${wb}`;
    if (getState(`${base}.PhaseSwitchPending`)?.val === true
        || getState(`${base}.PhaseTransitionActive`)?.val === true
        || !wallboxHandoffSourceValid(wb, now)) return 0;
    const state = getState(`${base}.OutputStartReservation_JSON`);
    if (state?.ack !== true || state.q || !Number.isFinite(state.ts) || state.ts <= 0
        || state.ts > now + 1000 || typeof state.val !== 'string' || state.val.length > 2048) return 0;
    let proof;
    try { proof = JSON.parse(state.val); } catch { return 0; }
    const awaitingVehicle = proof?.stage === 'vehicle_response';
    const feedbackSeconds = Number(nativeConfig[`wb${wb}FeedbackTimeoutS`] ?? 20);
    const responseSeconds = Number(nativeConfig.wallboxResponseSettleTimeoutS ?? 45);
    const timeoutMs = awaitingVehicle
        ? (Number.isFinite(responseSeconds) ? Math.max(5, Math.min(120, responseSeconds)) : 45) * 1000
        : (Number.isFinite(feedbackSeconds) ? Math.max(1, feedbackSeconds) : 20) * 1000;
    if (proof?.schema !== 1 || proof.pending !== true
        || !['current', 'allow', 'vehicle_response'].includes(proof.stage)
        || proof.phases !== 1 || !Number.isInteger(proof.amps)
        || proof.amps < vehicle.minCurrent1pA || proof.amps > vehicle.maxCurrent1pA
        || !Number.isFinite(proof.stageAt) || proof.stageAt <= 0 || proof.stageAt > now
        || !Number.isFinite(proof.validUntil) || proof.validUntil < now
        || proof.validUntil <= proof.stageAt || proof.validUntil > proof.stageAt + timeoutMs
        || state.ts < proof.stageAt || state.ts > proof.validUntil
        || commitment.active !== awaitingVehicle
        || awaitingVehicle && commitment.commandA < vehicle.minCurrent1pA) return 0;
    const maxAgeMs = Math.max(5, Number(nativeConfig.wallboxMeasurementMaxAgeS) || 30) * 1000;
    const freshFeedback = id => {
        const feedback = id ? getState(id) : null;
        return typeof feedback?.ack === 'boolean' && !feedback.q && Number.isFinite(feedback.ts)
            && feedback.ts > 0 && feedback.ts <= now + 1000 && now - feedback.ts <= maxAgeMs
            ? feedback : null;
    };
    const allow = freshFeedback(nativeConfig[`wb${wb}AllowOutputId`]);
    const current = freshFeedback(nativeConfig[`wb${wb}AmpereFeedbackId`]);
    const allowValue = numericValue(allow?.val), currentValue = numericValue(current?.val);
    // An in-flight Modbus write legitimately has ack=false or a previous
    // confirmed value. Its explicit stage deadline still applies. Bad/stale
    // feedback is never treated as a successful pending start, however.
    if (![0, 1].includes(allowValue) || currentValue === null || currentValue < 0 || currentValue > 32)
        return 0;
    if (awaitingVehicle && (allow.ack !== true || current.ack !== true || allowValue !== 1
        || allow.ts < proof.stageAt || currentValue !== proof.amps)) return 0;
    return minimumW;
}

// Target completion removes the donor from the candidate list. Preserve only
// the immediately preceding, positively observed charging episode as a single
// replacement opportunity; a still-full car cannot replenish this proof later.
function parallelTargetSocDonor(previousSelected, candidates, scope, now) {
    if (!scope.production || !scope.wallboxes.includes(previousSelected)
        || candidates.some(candidate => candidate.wb === previousSelected)) return null;
    const proof = wallboxVehicleHandoffObservation[previousSelected];
    const soc = vehicleSocSample(previousSelected, now);
    const target = vehicleState(previousSelected).targetSocPct;
    const finished = wallboxFinishedPause(previousSelected, now, proof);
    return proof.qualified && proof.lastActiveAt > 0 && now >= proof.lastActiveAt
        && now - proof.lastActiveAt <= (finished
            ? wallboxFinishedHandoffWindowMs() : wallboxHandoffMaximumGapMs())
        && (finished || soc.valid && Number.isFinite(target) && soc.value >= target)
        && wallboxHandoffSourceValid(previousSelected, now) ? previousSelected : null;
}

// Hypothetical replacement capacity is topology advice only. The donor's
// physical reservation remains in the real allocation until OFF and quiet.
function parallelReplacementBudgetW(from, recipient, candidates, commitments,
    carPoolW, hardW, voltage, wallboxPlans, now) {
    const otherW = commitments.reduce((sum, item, wb) => sum
        + (wb !== from && wb !== recipient.wb ? item.reservedW : 0), 0);
    const otherFloorsW = candidates.reduce((sum, item) => sum
        + (item.wb !== from && item.wb !== recipient.wb && item.vehicle.mustCharge
            ? item.vehicle.minCurrent1pA * voltage : 0), 0);
    const price = priceChargingAuthorization(`Wallbox${recipient.wb}`, wallboxPlans[recipient.wb], now);
    return Math.min(recipient.vehicle.maximumPowerW, Math.max(0, hardW - otherW),
        Math.max(0, carPoolW + (price.allowed ? price.gridW : 0) - Math.max(otherW, otherFloorsW)));
}

// Before stopping a priority donor, check whether the ordinary allocator can
// admit the recipient without reclaiming any existing electrical reservation.
// Only a peer's still valid, already assigned tariff grant offsets its share
// of the soft pool. It never becomes transferable power or hard headroom.
function parallelCoexistenceBudgetW(recipient, candidates, commitments,
    carPoolW, hardW, voltage, wallboxPlans, now) {
    let otherReservedW = 0, otherSharedW = 0, otherFloorsW = 0;
    for (const [wb, commitment] of commitments.entries()) {
        if (wb === recipient.wb) continue;
        const peer = candidates.find(item => item.wb === wb);
        const floorW = peer?.vehicle.mustCharge
            ? Math.max(peer.vehicle.minCurrent1pA * voltage, peer.vehicle.departureW || 0) : 0;
        const reservedW = commitment.reservedW;
        const price = peer ? priceChargingAuthorization(`Wallbox${wb}`, wallboxPlans[wb], now) : null;
        const reservedPriceW = price?.allowed ? Math.min(reservedW, price.gridW,
            Math.max(0, readNumber(`${CFG.root}.Control.Wallbox${wb}PriceGridCharge_W`, 0))) : 0;
        otherReservedW += Math.max(reservedW, floorW);
        otherSharedW += reservedW - reservedPriceW;
        otherFloorsW += floorW;
    }
    const price = priceChargingAuthorization(`Wallbox${recipient.wb}`, wallboxPlans[recipient.wb], now);
    return Math.min(recipient.vehicle.maximumPowerW, Math.max(0, hardW - otherReservedW),
        Math.max(0, carPoolW + (price.allowed ? price.gridW : 0) - Math.max(otherSharedW, otherFloorsW)));
}

// A known cold 3P -> 1P request may overlap target completion. Preserve only
// the output driver's exact bounded wait; unrelated/busy/unknown topology
// cannot acquire a handoff shortcut. This never counts as a phase ACK.
function wallboxIdleOnePhasePreparationValid(wb, vehicle, now) {
    if (vehicle.phaseControlMode !== 'ems' || !wallboxPreStartPhaseReady(wb, now)) return false;
    const base = `${CFG.root}.Devices.Wallbox${wb}`;
    const good = state => state?.ack === true && !state.q && Number.isFinite(state.ts) && state.ts > 0
        && state.ts <= now + 1000;
    const target = getState(`${CFG.root}.Control.Targets.Wallbox${wb}_Phases`);
    const pending = getState(`${base}.PhaseSwitchPending`);
    const remaining = getState(`${base}.PhaseSwitchRemaining_s`);
    const timedOut = getState(`${base}.PhaseSwitchTimedOut`);
    const previous = getState(`${base}.ConfirmedPhases`);
    const transition = getState(`${base}.PhaseTransitionActive`);
    const timeoutMs = Math.max(30, Math.min(900,
        Number(nativeConfig.wallboxPhaseSwitchTimeoutS) || 180)) * 1000;
    const requestedAt = Number(target?.lc || target?.ts);
    const modeId = String(vehicleSetting(wb, 'PhaseModeId', '')).trim() || CFG.dp.wallboxPhaseModes?.[wb];
    const mode = modeId ? getState(modeId) : null;
    return [target, pending, remaining, timedOut, previous, transition].every(good)
        && target.val === 1 && timedOut.val === false
        && requestedAt > 0 && requestedAt <= now && now - requestedAt <= timeoutMs
        && mode && !mode.q && mode.ts > 0 && mode.ts <= now + 1000
        && (pending.val === true && previous.val === 3
                && remaining.val > 0 && remaining.val <= timeoutMs / 1000
                && (mode.ack === true && Number(mode.val) === 2
                    || wallboxPendingPhaseEcho(wb, vehicle, 1, now))
            || transition.val === true && mode.ack === true && Number(mode.val) === 1
                && mode.ts >= requestedAt && vehicle.phaseFeedbackValid);
}

// Observe real unplug -> plug edges in this process, independently of selection.
// Repeated publications, unknown/stale sources and a plugged startup snapshot
// cannot mint a new request. The request is consumed even if admission fails.
function observeWallboxReplugs(scope, now, validControl) {
    const edges = new Set();
    const maxAgeMs = Math.max(5, Number(nativeConfig.wallboxMeasurementMaxAgeS) || 30) * 1000;
    for (const wb of [0, 1, 2]) {
        const sample = getState(CFG.dp.wallboxCar[wb]);
        const car = numericValue(sample?.val), previous = wallboxReplugObservation[wb];
        const valid = validControl && scope.wallboxes.includes(wb)
            && sample?.ack === true && !sample.q && [1, 2, 3, 4].includes(car)
            && Number.isFinite(sample.ts) && sample.ts > 0
            && sample.ts <= now + 1000 && now - sample.ts <= maxAgeMs;
        if (!valid) {wallboxReplugObservation[wb] = null; continue;}
        const continuous = previous && now >= previous.observedAt
            && now - previous.observedAt <= wallboxHandoffMaximumGapMs();
        if (continuous && sample.ts < previous.ts) continue;
        if (continuous && previous.car === 1 && car !== 1 && sample.ts > previous.ts)
            edges.add(wb);
        wallboxReplugObservation[wb] = {car, ts: sample.ts, observedAt: now};
    }
    return edges;
}

// An explicit priority edge can replace an optional running car, while a
// witnessed target-SoC completion can transfer the same start qualification to
// the next waiting eligible car. Intent is bounded and session-local. Mandatory
// peer floors and real stop reservations remain binding throughout the transfer.
function prepareParallelPriorityHandoff(previousSelected, candidates, commitments, carPoolW,
    hardW, voltage, sourcesValid, scope, wallboxPlans, now, completedDonor = null, disconnectedDonor = null,
    responseFaultDonor = null) {
    const priority = wallboxPriorityRequest(now), selected = candidates[0];
    const validControl = scope.production && sourcesValid && wallboxHandoffShadowValid()
        && getState(`${CFG.root}.Control.Enabled`)?.val === true
        && getState(`${CFG.root}.System.DataValid`)?.val === true
        && realtimeAllocationAvailable();
    // Retain one bounded selection request while restart adoption or phase
    // preparation finishes. An unchanged priority never renews a failed or
    // expired transfer, and retained startup load supplies no start proof.
    const replugged = observeWallboxReplugs(scope, now, validControl);
    const requestIndex = priority.explicit ? priority.index : -1;
    if (!wallboxParallelPriorityRequest || wallboxParallelPriorityRequest.index !== requestIndex)
        wallboxParallelPriorityRequest = {index: requestIndex, pending: priority.explicit,
            validObserved: false, until: now + 5 * 60000, trigger: 'priority'};
    if (validControl && priority.explicit && selected?.wb === requestIndex && replugged.has(requestIndex))
        wallboxParallelPriorityRequest = {index: requestIndex, pending: true,
            validObserved: true, until: now + 5 * 60000, trigger: 'replug'};
    if ((!validControl && wallboxParallelPriorityRequest.validObserved)
        || now >= wallboxParallelPriorityRequest.until
        || (selected && commitments[selected.wb].owned && commitments[selected.wb].active))
        wallboxParallelPriorityRequest.pending = false;
    if (validControl) wallboxParallelPriorityRequest.validObserved = true;
    const target = candidates.find(item => item.wb === wallboxParallelPriorityHandoff?.to);
    const donor = candidates.find(item => item.wb === wallboxParallelPriorityHandoff?.from);
    const waitingTarget = candidates.find(item => !commitments[item.wb].active);
    const priceBasis = candidate => {
        const price = priceChargingAuthorization(`Wallbox${candidate.wb}`, wallboxPlans[candidate.wb], now);
        return `${price.allowed}:${getState(`${CFG.root}.Config.Wallbox${candidate.wb}PriceChargingEnabled`)?.val === true}:${
            candidate.vehicle.priceSessionId || ''}`;
    };
    const threshold = (candidate, intent = null) => {
        const minimumW = intent?.phaseBasis === 3 ? candidate.vehicle.minCurrent3pA * voltage * 3
            : candidate.vehicle.minCurrent1pA * voltage;
        const prepared = intent && wallboxVehicleHandoff?.qualified === true
            && wallboxVehicleHandoff.pending === false;
        return minimumW + (prepared || intent?.retainStartQualification ? 0 : Math.max(0,
            readNumber(`${CFG.root}.Config.WallboxStartReserve_W`, 300)));
    };
    const freeAfterDonor = (from, recipient) => parallelReplacementBudgetW(from, recipient,
        candidates, commitments, carPoolW, hardW, voltage, wallboxPlans, now);
    const hardAfterDonor = (from, recipient) => parallelReplacementBudgetW(from, recipient,
        candidates, commitments, Infinity, hardW, voltage, wallboxPlans, now);
    const cancel = reason => {
        const cancelledTarget = wallboxParallelPriorityHandoff?.to;
        if (wallboxVehicleHandoff) Object.assign(wallboxVehicleHandoff,
            {qualified: false, pending: false, reason});
        wallboxParallelPriorityHandoff = null;
        // A newer choice has its own bounded request. Cancelling the old
        // transfer must not consume that different pending selection.
        if (wallboxParallelPriorityRequest.index === cancelledTarget)
            wallboxParallelPriorityRequest.pending = false;
    };
    if (wallboxParallelPriorityHandoff) {
        const intent = wallboxParallelPriorityHandoff;
        const disconnected = intent.trigger === 'disconnected';
        const finished = intent.trigger === 'charger-finished';
        const responseFault = intent.trigger === 'response-fault';
        const automatic = disconnected || finished || responseFault || intent.trigger === 'target-soc';
        const donorSoc = automatic ? vehicleSocSample(intent.from, now) : null;
        const donorTarget = automatic ? vehicleState(intent.from).targetSocPct : null;
        let failure = '';
        if (!validControl) failure = 'parallel-handoff-control-invalid';
        else if (automatic ? !priority.valid || priority.index !== intent.priorityIndex
            || waitingTarget?.wb !== intent.to && !commitments[intent.to].active
            : !priority.explicit || priority.index !== intent.to || selected?.wb !== intent.to)
            failure = 'priority-selection-changed';
        else if (now >= intent.until) failure = 'handoff-expired';
        else if (now < intent.lastObservationAt
            || now - intent.lastObservationAt > wallboxHandoffMaximumGapMs()) failure = 'observation-gap';
        else if (!target || (automatic ? donor || !scope.wallboxes.includes(intent.from)
            || (disconnected ? numericValue(getState(CFG.dp.wallboxCar[intent.from])?.val) !== 1
                : finished ? !wallboxFinishedPause(intent.from, now)
                    : responseFault ? releasedWallboxResponseFaultAt(intent.from, now) !== intent.responseFaultAt
                    : !donorSoc.valid || !Number.isFinite(donorTarget) || donorSoc.value < donorTarget)
            : !donor || donor.vehicle.mustCharge)
            || target.vehicle.phaseControlValid === false || !target.vehicle.socValid
            || !wallboxHandoffSourceValid(intent.from, now, false, 0, disconnected, responseFault)
            || !wallboxHandoffSourceValid(intent.to, now)) failure = 'parallel-handoff-vehicle-ineligible';
        else if (priceBasis(target) !== intent.priceBasis)
            failure = 'phase-or-price-basis-changed';
        else if (hardAfterDonor(intent.from, target) < threshold(target, intent)
            || !intent.retainStartQualification && freeAfterDonor(intent.from, target) < threshold(target, intent))
            failure = 'budget-or-cap-below-handoff-threshold';
        if (failure) cancel(failure);
        else if (commitments[intent.to].owned && commitments[intent.to].active) {
            cancel('handoff-completed');
        } else intent.lastObservationAt = now;
    } else if (validControl && priority.valid
        && (disconnectedDonor !== null || completedDonor !== null || responseFaultDonor) && waitingTarget
        && !commitments[waitingTarget.wb].owned && !commitments[waitingTarget.wb].active) {
        const base = wb => `${CFG.root}.Devices.Wallbox${wb}`;
        const busy = wb => getState(`${base(wb)}.PhaseSwitchPending`)?.val === true
            || getState(`${base(wb)}.PhaseTransitionActive`)?.val === true;
        const from = disconnectedDonor ?? completedDonor ?? responseFaultDonor.wb;
        const responseFaultAt = from === responseFaultDonor?.wb ? responseFaultDonor.at : 0;
        // Capture the completion edge even during donor phase settling. The
        // recipient still waits for independently confirmed OFF and quiet.
        if ((!busy(waitingTarget.wb)
            || wallboxIdleOnePhasePreparationValid(waitingTarget.wb, waitingTarget.vehicle, now))
            && waitingTarget.vehicle.socValid && waitingTarget.vehicle.phaseControlValid !== false
            && freeAfterDonor(from, waitingTarget) >= threshold(waitingTarget)) {
            prepareWallboxVehicleHandoffSelection(from, waitingTarget, scope, now, responseFaultAt);
            if (responseFaultAt) wallboxVehicleHandoffObservation[from].responseFaultAt = responseFaultAt;
            wallboxParallelPriorityHandoff = {from, to: waitingTarget.wb,
                trigger: disconnectedDonor !== null ? 'disconnected'
                    : responseFaultAt ? 'response-fault'
                        : wallboxFinishedPause(from, now) ? 'charger-finished' : 'target-soc', priorityIndex: priority.index,
                until: wallboxVehicleHandoff.until, lastObservationAt: now,
                phaseBasis: null, priceBasis: priceBasis(waitingTarget), responseFaultAt};
        }
    } else if (validControl && priority.explicit && selected?.wb === priority.index
        && wallboxParallelPriorityRequest.pending) {
        const donorEligible = item => item.wb !== selected.wb && !item.vehicle.mustCharge
            && commitments[item.wb].owned && commitments[item.wb].active;
        const previous = candidates.find(item => item.wb === previousSelected && donorEligible(item))
            || [...candidates].reverse().find(donorEligible);
        const busy = wb => getState(`${CFG.root}.Devices.Wallbox${wb}.PhaseSwitchPending`)?.val === true
            || getState(`${CFG.root}.Devices.Wallbox${wb}.PhaseTransitionActive`)?.val === true;
        const from = previous?.wb, committed = commitments[from];
        const proof = wallboxVehicleHandoffObservation[from];
        const witnessedStart = proof?.qualified && proof.lastActiveAt > 0
            && now >= proof.lastActiveAt && now - proof.lastActiveAt <= wallboxHandoffMaximumGapMs();
        if (previous && !previous.vehicle.mustCharge && committed.owned && committed.active
            && !commitments[selected.wb].owned && !commitments[selected.wb].active
            && !busy(from) && (!busy(selected.wb)
                || wallboxIdleOnePhasePreparationValid(selected.wb, selected.vehicle, now))
            && selected.vehicle.socValid && selected.vehicle.phaseControlValid !== false
            && wallboxHandoffSourceValid(from, now, true)
            && (witnessedStart
                ? hardAfterDonor(from, selected) >= selected.vehicle.minCurrent1pA * voltage
                : freeAfterDonor(from, selected) >= threshold(selected))
            && freeAfterDonor(from, selected) - committed.reservedW < threshold(selected)
            && parallelCoexistenceBudgetW(selected, candidates, commitments, carPoolW, hardW,
                voltage, wallboxPlans, now) < (selected.vehicle.mustCharge
                ? selected.vehicle.minCurrent1pA * voltage : threshold(selected))) {
            prepareWallboxVehicleHandoffSelection(from, selected, scope, now);
            // Only a completed start witnessed in this process can survive a
            // soft-budget pause. Retained restart ownership cannot create it.
            wallboxVehicleHandoff.retainStartQualification = wallboxVehicleHandoff.qualified;
            wallboxParallelPriorityHandoff = {from, to: selected.wb,
                trigger: wallboxParallelPriorityRequest.trigger, priorityIndex: priority.index,
                until: wallboxVehicleHandoff.until, lastObservationAt: now,
                phaseBasis: null, priceBasis: priceBasis(selected),
                retainStartQualification: wallboxVehicleHandoff.retainStartQualification};
            wallboxParallelPriorityRequest.pending = false;
        }
    }
    return wallboxParallelPriorityHandoff;
}

function updateParallelSlowTargets(requiredControlledW, wallboxPlans, heatingPlan, consumptionBudgetW, coordination) {
    const r = CFG.root, now = Date.now(), scope = realtimeProductionScope();
    const voltage = Math.max(200, readNumber(`${r}.Config.WallboxNominalVoltage_V`, 230));
    const sourceDiagnostics = [];
    const sourcesValid = !scope.production
        || wallboxPhaseBudgetSourcesValid(scope, now, coordination, sourceDiagnostics);
    const previousSelected = lastSelectedRealtimeWallbox;
    observeDisconnectedWallboxDonor(previousSelected, scope, now);
    observeWallboxVehicleHandoff(previousSelected, scope, now);
    const allCandidates = selectRealtimeWallboxes(wallboxPlans, scope, coordination?.vehiclesUpdated !== true);
    let candidates = allCandidates.filter(candidate => !scope.production
        || sourcesValid && !wallboxIdleTelemetryIsolated(candidate.wb, now)
            && wallboxHandoffSourceValid(candidate.wb, now));
    const commitments = [0, 1, 2].map(wb => parallelWallboxCommitment(wb, voltage, scope.production));
    const disconnectedDonor = wallboxDisconnectedDonor?.from ?? null;
    const completedDonor = parallelTargetSocDonor(previousSelected, candidates, scope, now);
    const responseFaultDonor = scope.production && sourcesValid ? scope.wallboxes
        .filter(wb => !candidates.some(candidate => candidate.wb === wb))
        .map(wb => ({wb, at: releasedWallboxResponseFaultAt(wb, now)}))
        .find(({wb, at}) => at > wallboxVehicleHandoffObservation[wb].responseFaultAt) : null;
    const replacementDonor = disconnectedDonor ?? completedDonor
        ?? (['target-soc', 'charger-finished', 'disconnected'].includes(wallboxParallelPriorityHandoff?.trigger)
            ? wallboxParallelPriorityHandoff.from : null);
    const dhwReleased = scope.dhw && getState(`${r}.Devices.MyPV_DHW.Release`)?.val === true;
    const dhwCapW = wallboxPlans.some(p => p?.manualOnly) ? 0 : coordination ? Math.max(0, coordination.heaterCapW) : dhwReleased
        ? Math.max(0, Math.min(readNumber(`${r}.Devices.MyPV_DHW.TemperaturePowerLimit_W`, 0),
            scope.production ? readNumber(`${r}.Config.DHWCommissioningMaxPower_W`, 1000) : Infinity)) : 0;
    const heatingCapW = scope.production ? 0 : Math.max(0, Number(heatingPlan?.valueW) || 0);
    const layeringStatus = {
        valid: getState(`${r}.Devices.MyPV_DHW.TemperatureValid`)?.val === true,
        top: readNumber(`${r}.Devices.MyPV_DHW.TopTemperature_C`, 0),
        bottom: readNumber(`${r}.Devices.MyPV_DHW.BottomTemperature_C`, 0)
    };
    const qualifyHeaterShare = watts => coordination ? watts : dhwLayeringTarget(watts, layeringStatus);
    const heaterReservedW = scope.production ? ['MyPV_DHW', 'MyPV_Heating'].reduce((sum, name) => sum
        + Math.max(0, readNumber(`${r}.Devices.${name}.OutputReservedPower_W`, 0)), 0) : 0;
    // Validate the replacement budget before withdrawing the donor. Its own
    // reserve is excluded only for this hypothetical check, never from the
    // real allocation below. Heater reservations and other cars remain binding.
    const baseEligible = new Set(candidates.map(candidate => candidate.wb));
    const foreignReservedW = commitments.reduce((sum, item, wb) => sum
        + (scope.production && !baseEligible.has(wb) && wb !== replacementDonor ? item.reservedW : 0), 0);
    const baseMandatoryW = candidates.reduce((sum, candidate) => sum
        + (candidate.vehicle.mustCharge ? Math.max(candidate.vehicle.minCurrent1pA * voltage, candidate.vehicle.departureW || 0) : 0), 0);
    const baseSharing = readBooleanInput(CFG.dp.dhwParallelRelease) === true && dhwCapW > 0
        && getState(`${r}.Config.DHWParallelDistributionEnabled`)?.val === true;
    const priorityCharge = coordination?.batteryPriorityW > 0 ? candidates[0] : null;
    let batteryPriorityStart = null, batteryPriorityPhases = null;
    if (priorityCharge && scope.production && sourcesValid && baseMandatoryW === 0
        && getState(`${r}.Devices.MyPV_DHW.MustHeat`)?.val !== true
        && commitments.every((item, wb) => wb === priorityCharge.wb || item.reservedW <= 20)) {
        const {wb, vehicle} = priorityCharge, commitment = commitments[wb];
        const base = `${r}.Devices.Wallbox${wb}`;
        const phases = !vehicle.phaseSwitchEnabled ? 1
            : vehicle.phaseFeedbackValid ? vehicle.confirmedPhases : null;
        const minimumA = phases === 3 ? vehicle.minCurrent3pA : vehicle.minCurrent1pA;
        const minimumW = minimumA * voltage * phases;
        const starting = !commitment.active || commitment.measuredW <= 20;
        const reserveW = starting ? Math.max(0, readNumber(`${r}.Config.WallboxStartReserve_W`, 300)) : 0;
        const wallboxW = minimumW + reserveW;
        const sharedThresholdW = readNumber(`${r}.Config.DHWParallel${realtimeParallelActive ? 'Stop' : 'Start'}Power1P_W`,
            realtimeParallelActive ? 3000 : 4000);
        const measuredPv = batteryWallboxStartTransfer?.measuredPv === true
            && batteryWallboxStartTransfer.wb === wb && batteryWallboxStartTransfer.phases === phases
            || starting && coordination.measuredBatteryPvStart && wallboxPreStartPhaseReady(wb, now);
        const running = coordination.runningBatteryPv;
        const fundedMinimum = !starting && commitment.owned && commitment.commandA >= minimumA
            && running?.wb === wb && running.phases === phases && running.availableW >= minimumW;
        const split = wallboxAllocationPolicy.splitBatteryWallboxStart(requiredControlledW + coordination.batteryPriorityW,
            coordination.batteryPriorityW, minimumW, reserveW, coordination.requiredPvChargeW ?? 0, measuredPv || fundedMinimum);
        if ([1, 3].includes(phases) && vehicle.maximumPowerW >= wallboxW
            && split
            && (!baseSharing || Math.max(requiredControlledW, wallboxW) < sharedThresholdW)
            && getState(`${base}.PhaseSwitchPending`)?.val !== true
            && getState(`${base}.PhaseTransitionActive`)?.val !== true
            && priceChargingAuthorization(`Wallbox${wb}`, wallboxPlans[wb], now).gridW === 0) {
            batteryPriorityPhases = phases;
            batteryPriorityStart = {...split, wb, starting, minimumA, minimumW, measuredPv};
        }
    }
    const batteryPriorityYieldW = batteryPriorityStart?.yieldW ?? 0;
    if ((!batteryPriorityStart?.starting && !batteryPriorityStart?.measuredPv)
        || batteryPriorityStart.wb !== batteryWallboxStartTransfer?.wb
        || batteryPriorityPhases !== batteryWallboxStartTransfer?.phases) batteryWallboxStartTransfer = null;
    if (!batteryPriorityStart?.starting || batteryPriorityStart.wb !== batteryWallboxStartFailure?.wb
        || batteryPriorityPhases !== batteryWallboxStartFailure?.phases) batteryWallboxStartFailure = null;
    requiredControlledW += batteryPriorityYieldW;
    consumptionBudgetW += batteryPriorityYieldW;
    const baseAvailableW = Math.min(Math.max(0, consumptionBudgetW - foreignReservedW),
        Math.max(Math.max(0, Number(requiredControlledW) - foreignReservedW), baseMandatoryW));
    const baseHeatW = Math.min(heatingCapW, Math.max(0, baseAvailableW - baseMandatoryW));
    const basePairActive = baseSharing && (baseAvailableW >= readNumber(`${r}.Config.DHWParallelStartPower1P_W`, 4000)
        || realtimeParallelActive && baseAvailableW >= readNumber(`${r}.Config.DHWParallelStopPower1P_W`, 3000));
    const baseDhwRequestedW = getState(`${r}.Devices.MyPV_DHW.MustHeat`)?.val === true
        ? Math.min(dhwCapW, Math.max(0, baseAvailableW - baseMandatoryW - baseHeatW))
        : basePairActive ? splitRealtimePair(Math.max(0, baseAvailableW - baseMandatoryW - baseHeatW),
            dhwCapW, candidates.reduce((sum, item) => sum + item.vehicle.maximumPowerW, 0),
            readNumber(`${r}.Config.DHWParallelShare_pct`, 50)).dhwW : 0;
    const baseDhwW = qualifyHeaterShare(baseDhwRequestedW);
    const handoff = prepareParallelPriorityHandoff(previousSelected, candidates, commitments,
        Math.max(baseMandatoryW, baseAvailableW - baseHeatW - baseDhwW),
        Math.max(0, consumptionBudgetW - foreignReservedW - heaterReservedW - baseHeatW - baseDhwW),
        voltage, sourcesValid, scope, wallboxPlans, now, completedDonor, disconnectedDonor, responseFaultDonor);
    if (handoff) candidates = candidates.filter(candidate => candidate.wb !== handoff.from);
    const order = candidates.map(candidate => candidate.wb), eligible = new Set(order);
    const inactiveReservationW = commitments.reduce((sum, value, wb) => sum
        + (scope.production && !eligible.has(wb) ? value.reservedW : 0), 0);
    const hardW = Number.isFinite(consumptionBudgetW) ? Math.max(0, consumptionBudgetW
        - inactiveReservationW - heaterReservedW) : Infinity;
    const grossHardW = Number.isFinite(consumptionBudgetW) ? Math.max(0, consumptionBudgetW
        - inactiveReservationW) : Infinity;
    const pvPoolW = Math.max(0, Number(requiredControlledW) || 0);
    const minimumEntries = candidates.map(({wb, vehicle}) => {
        const phases = vehicle.departureW > 0 ? departurePhasesWithinBudget(vehicle, grossHardW, voltage) : 1;
        const stepW = voltage * phases;
        return {wb, minimumW: vehicle.mustCharge ? (phases === 3 ? vehicle.minCurrent3pA : vehicle.minCurrent1pA) * stepW : 0,
            departureW: vehicle.departureW, departureTimestamp: vehicle.departureTimestamp, minimumPhases: phases, stepW,
            capW: Math.min(vehicle.maximumPowerW, (phases === 3 ? vehicle.maxCurrent3pA : vehicle.maxCurrent1pA) * stepW)};
    });
    const floors = allocateParallelWallboxWatts(minimumEntries, 0, grossHardW);
    const mandatoryW = floors.minimumTotalW;
    const availableW = Math.min(grossHardW, Math.max(Math.max(0, pvPoolW - inactiveReservationW), mandatoryW));
    const afterFloorsW = Math.max(0, availableW - mandatoryW);
    const mustHeat = getState(`${r}.Devices.MyPV_DHW.MustHeat`)?.val === true;
    const parallelRelease = readBooleanInput(CFG.dp.dhwParallelRelease);
    const sharing = parallelRelease === true && dhwCapW > 0 && candidates.length > 0
        && getState(`${r}.Config.DHWParallelDistributionEnabled`)?.val === true;
    const startThresholdW = readNumber(`${r}.Config.DHWParallelStartPower1P_W`, 4000);
    const stopThresholdW = readNumber(`${r}.Config.DHWParallelStopPower1P_W`, 3000);
    if (!sharing || availableW < stopThresholdW) realtimeParallelActive = false;
    else if (availableW >= startThresholdW) realtimeParallelActive = true;
    const heatW = Math.min(heatingCapW, afterFloorsW);
    const vehicleMaximumW = candidates.reduce((sum, candidate) => sum + candidate.vehicle.maximumPowerW, 0);
    let requestedDhwW = mustHeat ? Math.min(dhwCapW, Math.max(0, afterFloorsW - heatW))
        : realtimeParallelActive ? splitRealtimePair(Math.max(0, afterFloorsW - heatW),
            dhwCapW, vehicleMaximumW, readNumber(`${r}.Config.DHWParallelShare_pct`, 50)).dhwW : 0;
    let thermalRunningMinimumW = 0;
    const preferredRunning = candidates[0];
    const dhwMinimumC = readNumber(`${r}.Config.DHWMinTemperature_C`, 48);
    const warmReserve = getState(`${r}.Devices.MyPV_DHW.TemperatureValid`)?.val === true
        && readNumber(`${r}.Devices.MyPV_DHW.MiddleUpperTemperature_C`, -Infinity) >= dhwMinimumC
        && readNumber(`${r}.Devices.MyPV_DHW.OutletTemperature_C`, -Infinity) >= dhwMinimumC;
    if (mustHeat && warmReserve && !sharing && scope.production && sourcesValid && preferredRunning
        && !preferredRunning.vehicle.mustCharge
        && getState(`${r}.Config.Wallbox${preferredRunning.wb}PriceChargingEnabled`)?.val !== true) {
        const wb = preferredRunning.wb, commitment = commitments[wb];
        const minimum = preferredRunning.vehicle.minCurrent1pA * voltage;
        const heatAfterMinimum = qualifyHeaterShare(Math.min(dhwCapW,
            Math.max(0, afterFloorsW - heatW - minimum)));
        if (commitment.active && commitment.owned && commitment.phases === 1
            && preferredRunning.vehicle.phaseControlValid !== false
            && (!preferredRunning.vehicle.phaseSwitchEnabled || preferredRunning.vehicle.phaseFeedbackValid
                && preferredRunning.vehicle.confirmedPhases === 1)
            && getState(`${r}.Devices.Wallbox${wb}.PhaseSwitchPending`)?.val !== true
            && getState(`${r}.Devices.Wallbox${wb}.PhaseTransitionActive`)?.val !== true
            && wallboxThermalResume[wb].qualified && !wallboxThermalResume[wb].blocked
            && wallboxHandoffSourceValid(wb, now, true) && heatAfterMinimum > 0) {
            requestedDhwW = Math.min(dhwCapW, Math.max(0, afterFloorsW - heatW - minimum));
            thermalRunningMinimumW = minimum;
        }
    }
    const heaterShareRequestedW = requestedDhwW;
    requestedDhwW = qualifyHeaterShare(requestedDhwW);
    const heaterShareUsableW = requestedDhwW;
    const carPoolW = Math.max(mandatoryW, availableW - heatW - requestedDhwW);
    const requests = candidates.map(candidate => ({...candidate,
        price: priceChargingAuthorization(`Wallbox${candidate.wb}`, wallboxPlans[candidate.wb], now)}));
    const uptakeLimits = new Map(requests.map(candidate => [candidate.wb,
        observedWallboxUptakeLimit(candidate, commitments[candidate.wb], scope, sourcesValid, now)]));
    for (const wb of [0, 1, 2]) {
        if (requests.some(candidate => candidate.wb === wb)) continue;
        wallboxUptakeObservation[wb] = null;
        wallboxMinimumPvRise[wb] = null;
    }
    const plannedCarHardW = Math.max(0, grossHardW - heatW - requestedDhwW);
    const initial = allocateParallelWallboxWatts(minimumEntries, carPoolW, plannedCarHardW);
    const phases = [0, 1, 2].map(wb => restartWallboxPhaseHold(wb)
        ?? (readNumber(`${r}.Control.Targets.Wallbox${wb}_Phases`, 1) >= 3 ? 3 : 1));
    const prospectiveDonor = requests[0];
    const prospectiveRecipient = requests.find(item => !commitments[item.wb].active);
    const phasePreparationA = [null, null, null], phasePreparationW = [0, 0, 0];
    const capacities = [];
    for (const candidate of requests) {
        const wb = candidate.wb, vehicle = candidate.vehicle, base = `${r}.Devices.Wallbox${wb}`;
        const otherFloorsW = Math.max(0, mandatoryW - (floors.watts[wb] || 0));
        const precedingCapacityW = capacities.reduce((sum, item) => sum + item.capW - item.minimumW, 0);
        const unboundedOwnBudgetW = Math.max(initial.watts[wb], carPoolW - otherFloorsW - precedingCapacityW,
            candidate.price.allowed ? candidate.price.gridW : 0);
        const uptake = uptakeLimits.get(wb);
        const uptakeW = uptake ? uptake.amps * voltage * uptake.phases : Infinity;
        const ownBudgetW = Math.min(uptakeW,
            typeof groupAccountingEnabledNow === 'function' && groupAccountingEnabledNow()
                ? Math.min(vehicle.maximumPowerW, unboundedOwnBudgetW) : unboundedOwnBudgetW);
        const pending = getState(`${base}.PhaseSwitchPending`)?.val === true
            || getState(`${base}.PhaseTransitionActive`)?.val === true
            || wallboxStartPhaseEcho(wb, vehicle, now);
        const previousPhaseState = {realChangedAt: lastRealPhaseChangeAt[wb],
            changedAt: lastPhaseChangeAt[wb], proof: {...wallboxRealPhaseCandidate[wb]}};
        let phaseBudgetW = ownBudgetW;
        let replacementPhaseBudgetW = null;
        const startReserveW = Math.max(0, readNumber(`${r}.Config.WallboxStartReserve_W`, 300));
        const stoppedReady = wallboxPreStartPhaseReady(wb, now);
        if (scope.production && sourcesValid && !handoff && prospectiveDonor
            && getState(`${r}.Control.Enabled`)?.val === true
            && getState(`${r}.System.DataValid`)?.val === true
            && realtimeAllocationAvailable()
            && prospectiveRecipient?.wb === wb && prospectiveDonor.wb !== wb
            && !prospectiveDonor.vehicle.mustCharge
            && commitments[prospectiveDonor.wb].owned && commitments[prospectiveDonor.wb].active
            && getState(`${r}.Devices.Wallbox${prospectiveDonor.wb}.PhaseSwitchPending`)?.val !== true
            && getState(`${r}.Devices.Wallbox${prospectiveDonor.wb}.PhaseTransitionActive`)?.val !== true
            && vehicle.phaseControlMode === 'ems' && vehicle.phaseFeedbackValid
            && vehicle.confirmedPhases === 3 && stoppedReady && !pending
            && wallboxHandoffSourceValid(prospectiveDonor.wb, now, true)
            && ownBudgetW < vehicle.minCurrent1pA * voltage + startReserveW) {
            const prospectiveW = parallelReplacementBudgetW(prospectiveDonor.wb, candidate,
                requests, commitments, carPoolW, Math.max(0, hardW - heatW - requestedDhwW),
                voltage, wallboxPlans, now);
            if (prospectiveW >= vehicle.minCurrent1pA * voltage + startReserveW
                && prospectiveW < vehicle.minCurrent3pA * voltage * 3 + startReserveW) {
                phaseBudgetW = prospectiveW;
                replacementPhaseBudgetW = prospectiveW;
            }
        }
        let desired = stabilizedPhaseTarget(wb, vehicle, vehicle.departureW > 0 ? vehicle.departurePhases
            : Number(wallboxPlans[wb]?.phases) >= 3 ? 3 : 1, now,
            scope.production ? {budgetW: phaseBudgetW, valid: sourcesValid
                && (!vehicle.phaseSwitchEnabled || vehicle.phaseFeedbackValid),
                active: true, pending, starting: !commitments[wb].active, authorizedGridW: candidate.price.gridW,
                bookedThreePhaseKey: candidate.price.bookedThreePhaseKey,
                // A running 3P minimum needs no new startup reserve. Reapplying
                // one here bypasses the ordinary phase hold despite sufficient
                // power for 6 A on all phases. A stopped car uses the configured
                // reserve, never a second hard-coded 300 W allowance.
                forceOnePhase: vehicle.mustCharge && ownBudgetW < vehicle.minCurrent3pA * voltage * 3
                    + (commitments[wb].active || vehicle.departureW > 0 || candidate.price.bookedThreePhaseKey
                        ? 0 : startReserveW),
                preStartReady: stoppedReady} : null);
        if (replacementPhaseBudgetW !== null && desired === 1)
            publishWallboxPhaseDecision(wb, {...wallboxPhaseDecision[wb],
                reason: 'idle-replacement-one-phase', preparationOnly: true,
                prospectiveDonor: prospectiveDonor.wb, allocatedBudgetW: ownBudgetW,
                replacementBudgetW: replacementPhaseBudgetW});
        // A follower can change topology before the next ampere write. Do not
        // request 3P until the current acknowledged ampere value fits along
        // with the other cars' outstanding physical/command reservations.
        const otherCommittedW = commitments.reduce((sum, value, index) => sum
            + (index !== wb ? value.reservedW : 0), 0);
        if (scope.production && desired === 3 && vehicle.confirmedPhases === 1) {
            let safeThreePhaseA = Math.min(vehicle.maxCurrent3pA,
                Math.floor(Math.max(0, Math.min(ownBudgetW,
                    consumptionBudgetW - otherCommittedW - heaterReservedW)) / (voltage * 3)));
            const workingA = readNumber(`${r}.Config.HouseConnectionWorkingLimit_A`, 46);
            const imports = CFG.dp.haPhaseImportW || [], exports = CFG.dp.haPhaseExportW || [];
            if (imports.length === 3 && exports.length === 3) {
                for (let phase = 0; phase < 3; phase++) {
                    const netA = wallboxHousePhaseCurrentA(phase, voltage, now, true);
                    if (netA === null) { safeThreePhaseA = 0; break; }
                    const ownA = readNumber(CFG.dp.wallboxPhaseCurrents?.[wb]?.[phase], 0);
                    safeThreePhaseA = Math.min(safeThreePhaseA, Math.floor(workingA - netA + ownA));
                }
            }
            const measuredA = Math.max(...(CFG.dp.wallboxPhaseCurrents?.[wb] || []).map(id => readNumber(id, 0)));
            if (safeThreePhaseA < vehicle.minCurrent3pA
                || commitments[wb].commandA > safeThreePhaseA || measuredA > safeThreePhaseA + 0.5) {
                if (safeThreePhaseA >= vehicle.minCurrent3pA) {
                    phasePreparationA[wb] = safeThreePhaseA;
                    phasePreparationW[wb] = safeThreePhaseA * voltage * 3;
                }
                desired = 1;
                stableWallboxPhases[wb] = 1;
                // No 3P request has left this allocator yet. Keep the qualified
                // intent while the car sheds current; starting the phase hold
                // here would cancel preparation and allow a new 1P ramp.
                lastRealPhaseChangeAt[wb] = previousPhaseState.realChangedAt;
                lastPhaseChangeAt[wb] = previousPhaseState.changedAt;
                // Retain the original qualification, but count this valid
                // preparation tick as an observation. Restoring its old clock
                // would turn two ordinary 6-s cycles into a false >7-s gap.
                Object.assign(wallboxRealPhaseCandidate[wb], previousPhaseState.proof,
                    {lastObservationAt: now});
                publishWallboxPhaseDecision(wb, {timestamp: now, valid: true, phase: 1,
                    basis: 'parallel-reservation', reason: 'shared-budget-before-phase-upshift',
                    preparationCurrentA: phasePreparationA[wb], remainingS: 0});
            }
        }
        phases[wb] = desired === 3 ? 3 : 1;
        if (handoff?.to === wb && !commitments[handoff.from].owned
            && !commitments[handoff.from].active && wallboxHandoffDonorStopReady(handoff.from, now,
                handoff.trigger === 'disconnected', handoff.responseFaultAt)) {
            // The stopped recipient may still acknowledge the topology chosen
            // before start. Lock the request, not its old physical phase mode.
            // A later change of that request invalidates the start shortcut.
            if (handoff.phaseBasis !== null && handoff.phaseBasis !== phases[wb]
                && wallboxVehicleHandoff) Object.assign(wallboxVehicleHandoff,
                {qualified: false, pending: false, reason: 'phase-or-price-basis-changed'});
            handoff.phaseBasis = phases[wb];
        }
        const grantedPhases = phases[wb];
        const stepW = voltage * grantedPhases;
        const departureW = vehicle.departureW > 0 ? departureMinimumPower(
            {...vehicle, socPct: vehicle.departureSocPct}, now, voltage, grantedPhases, liveDepartureGrants[wb]) : 0;
        const minimumW = vehicle.mustCharge ? (departureW > 0 && grantedPhases === 3
            ? vehicle.minCurrent3pA * stepW : vehicle.minCurrent1pA * voltage) : 0;
        capacities.push({wb, vehicle, minimumW, departureW, departureTimestamp: vehicle.departureTimestamp, stepW,
            capW: Math.min(vehicle.maximumPowerW, (phases[wb] === 3
                ? vehicle.maxCurrent3pA * 3 : vehicle.maxCurrent1pA) * voltage,
            uptake?.phases === phases[wb] ? uptakeW : Infinity)});
    }
    const allocation = allocateParallelWallboxWatts(capacities, carPoolW, plannedCarHardW);
    const incomingMinimum = requests.find(({wb, vehicle}) => vehicle.belowMinimum && vehicle.mustCharge
        && !commitments[wb].active && allocation.admitted.includes(wb));
    // Allow the WB0 SoC step only after peer minima have started. An
    // outstanding peer reservation still consumes its full nominal power.
    const peerMinimumsReady = allocation.admitted.includes(0) && allocation.waiting.length === 0
        && (!scope.production || allocation.admitted.every(wb => wb === 0
            || commitments[wb].owned && commitments[wb].active
                && commitments[wb].commandA * commitments[wb].phases * voltage >= floors.watts[wb]));
    let lowSocTargetW = 0;
    if (peerMinimumsReady && phases[0] === 1) {
        const peerTargetW = requests.reduce((sum, {wb}) => sum + (wb === 0 ? 0
            : Math.max(allocation.watts[wb], scope.production ? commitments[wb].reservedW : 0)), 0);
        const remainingW = Math.min(hardW, plannedCarHardW) - peerTargetW;
        lowSocTargetW = parallelLowSocTargetW(requests.find(candidate => candidate.wb === 0).vehicle,
            voltage, Math.min(remainingW, capacities.find(candidate => candidate.wb === 0).capW));
    }
    const lowSocExtraW = Math.max(0, lowSocTargetW - allocation.watts[0]);
    // Independently identify the PV-funded shares. The ordinary allocation
    // includes grid permissions that must not qualify continued PV charging.
    // This provenance does not change targets, reservations or hard ceilings.
    const pvCarPoolW = Math.min(plannedCarHardW,
        Math.max(0, pvPoolW - inactiveReservationW - heatW - requestedDhwW));
    const pvAllocation = allocateParallelWallboxWatts(capacities, pvCarPoolW, pvCarPoolW);
    const nextW = [0, 0, 0], nextA = [0, 0, 0], expectedW = [0, 0, 0];
    const records = [], waiting = [], reserved = commitments.map(value => scope.production ? value.reservedW : 0);
    const reservedPriceW = [0, 0, 0];
    for (const {wb, price} of requests) reservedPriceW[wb] = Math.min(reserved[wb], price.gridW,
        Math.max(0, readNumber(`${r}.Control.Wallbox${wb}PriceGridCharge_W`, 0)));
    let grantedNominalW = 0, startYieldW = 0;
    let startQualificationW = 0;
    let countdownStorageW = 0;
    let unavailableWallboxW = 0;
    let batteryPriorityStartCapW = null;
    const redistributed = requests.map(() => ({watts: 0, pvW: 0}));
    // One shared owner, never one tolerance per car. Nominal peer/heater
    // reservations remain fully charged to the common budgets.
    const configuredToleranceW = Number(nativeConfig.wallboxPVImportToleranceW ?? 50);
    const pvStepToleranceW = Number.isFinite(configuredToleranceW)
        && configuredToleranceW >= 0 && configuredToleranceW <= 200 ? configuredToleranceW : 0;
    const pvStepOwner = scope.production && pvStepToleranceW > 0 ? requests.find(item =>
        !(item.price.gridW > 0)
        && !(batteryPriorityYieldW > 0 && priorityCharge.wb === item.wb)
        && commitments[item.wb].owned && commitments[item.wb].active)?.wb ?? null : null;
    for (const [index, candidate] of requests.entries()) {
        const wb = candidate.wb, vehicle = candidate.vehicle, base = `${r}.Devices.Wallbox${wb}`;
        const commitment = commitments[wb], ownFloorW = floors.watts[wb] || 0;
        const storageCycle = coordination?.storageCycle?.wb === wb && wb === order[0] && phases[wb] === 1
            && sourcesValid && !mustHeat && !handoff && !candidate.price.allowed && !vehicle.mustCharge
            && phasePreparationA[wb] === null && commitments.every((peer, index) => index === wb || peer.reservedW <= 20)
            ? coordination.storageCycle : null;
        const uptake = uptakeLimits.get(wb);
        const uptakeW = uptake?.phases === phases[wb] ? uptake.amps * voltage * phases[wb] : Infinity;
        const futureFloorsW = requests.slice(index + 1)
            .reduce((sum, item) => sum + (floors.watts[item.wb] || 0), 0);
        const priceW = candidate.price.allowed ? Math.max(0, candidate.price.gridW) : 0;
        const eligibleOtherReservedW = reserved.reduce((sum, value, index) => sum
            + (index !== wb && eligible.has(index) ? value : 0), 0);
        const ownHardW = Number.isFinite(hardW) ? Math.max(0, hardW - eligibleOtherReservedW) : Infinity;
        // A peer's own tariff grant pays only for its reserved draw. The
        // entire electrical reservation still counts against the hard limit.
        const sharedOtherReservedW = eligibleOtherReservedW - reservedPriceW.reduce((sum, value, index) =>
            sum + (index !== wb ? value : 0), 0);
        // Awaiting an old car's reduction is not available power for the new
        // priority car. The floor reservation is also protected before its
        // asynchronous start has produced any measured watts.
        const otherFloorsW = Math.max(0, mandatoryW - ownFloorW);
        const normalSoftMaximumW = storageCycle ? storageCycle.availableW
            : Math.max(0, carPoolW + lowSocExtraW + priceW - Math.max(sharedOtherReservedW, otherFloorsW));
        // A peer reaching its minimum SoC can shrink the soft pool while its
        // stop delay still reserves the old draw. Retain only an already
        // confirmed, running 1P minimum; do not spend that reservation on a
        // new start, an increase or a phase transition. The hard ceilings
        // below continue to account for every peer and heater reservation.
        const runningMinimumW = scope.production && ownFloorW > 0
            && commitment.owned && commitment.active
            && commitment.commandA >= vehicle.minCurrent1pA
            && commitment.phases === 1 && phases[wb] === 1
            && parallelMinimumOnePhaseTopology(wb, vehicle, now)
            && getState(`${base}.PhaseSwitchPending`)?.val !== true
            && getState(`${base}.PhaseTransitionActive`)?.val !== true
            && wallboxHandoffSourceValid(wb, now, true) ? Math.min(ownFloorW, commitment.commandA * voltage) : 0;
        // Keep only this already authorized start's own minimum, not the
        // donor's watts. Peer/heater reservations and every hard ceiling below
        // remain binding; a new inactive car without a proof still waits.
        const pendingMinimumStartW = scope.production ? parallelPendingMinimumStartW(wb,
            vehicle, commitment, phases[wb], Math.min(ownFloorW, vehicle.minCurrent1pA * voltage), now) : 0;
        // A finishing peer can remove the mandatory shared pool seconds
        // before its electrical reservation is released. Do not spend the
        // other running car's separately authorized tariff minimum on that
        // peer's reservation or a soft PV start claim. This is a continuation
        // only: no new start, increase, topology change, or new grid purchase.
        const priceMinimumW = vehicle.minCurrent1pA * voltage;
        const runningPriceMinimumW = scope.production && sourcesValid && !handoff
            && sharedOtherReservedW > 0 && normalSoftMaximumW < priceMinimumW
            && priceW >= priceMinimumW && reservedPriceW[wb] >= priceMinimumW
            && commitment.owned && commitment.active && commitment.commandA >= vehicle.minCurrent1pA
            && commitment.reservedW >= priceMinimumW && commitment.phases === 1 && phases[wb] === 1
            && parallelMinimumOnePhaseTopology(wb, vehicle, now)
            && getState(`${base}.PhaseSwitchPending`)?.val !== true
            && getState(`${base}.PhaseTransitionActive`)?.val !== true
            && wallboxHandoffSourceValid(wb, now, true) ? priceMinimumW : 0;
        const softMaximumW = Math.max(normalSoftMaximumW, runningMinimumW, pendingMinimumStartW);
        const safetyW = Math.min(ownHardW, Math.max(0, softMaximumW - startQualificationW, runningPriceMinimumW),
            Math.max(0, hardW - grantedNominalW - startQualificationW - futureFloorsW));
        // An optional heater must yield before a mandatory 3P start, not
        // reclaim the unstarted car's watts on every waiting tick. This is a
        // desired heater reduction only; actual/outstanding heater reserves
        // remain fully charged to hardW until independently released.
        const startReserveW = Math.max(0, readNumber(`${r}.Config.WallboxStartReserve_W`, 300));
        const threePhaseStartW = vehicle.minCurrent3pA * voltage * 3;
        const preparingPriorityStart = scope.production && vehicle.mustCharge
            && !commitment.active && phases[wb] === 3 && !mustHeat && !sharing
            && carPoolW >= threePhaseStartW + startReserveW;
        // A priority share is not consumed until a car can use it. Pass
        // unused shares forward, retaining all physical/pending reservations.
        // Tariff-only permissions never become another car's PV allowance.
        const redistributedW = redistributed[index].watts;
        const boostExtraW = wb === 0 ? lowSocExtraW : 0;
        const allocatedW = allocation.watts[wb] + redistributedW + boostExtraW;
        const allocatedPvW = (pvAllocation.watts[wb] || 0) + redistributed[index].pvW;
        // Keep every waiting car's minimum claim against later cars, but let
        // an optional EHZ use it during the countdown, including a follower's
        // residual share. Only this heater can be reclaimed for qualification;
        // preceding cars and later minimum floors remain fully reserved.
        // The hypothetical budget never funds quantization, output or a phase
        // transition. After expiry the EHZ target yields first, and the actual
        // hard/output budgets still await independently measured reduction.
        const heaterCountdownEligible = scope.production && sourcesValid && scope.dhw
            && dhwCapW > 0 && !mustHeat && !sharing
            && !vehicle.mustCharge && priceW === 0 && !commitment.owned && !commitment.active
            && (!vehicle.phaseSwitchEnabled
                || vehicle.phaseFeedbackValid && vehicle.confirmedPhases === phases[wb])
            && getState(`${base}.PhaseSwitchPending`)?.val !== true
            && getState(`${base}.PhaseTransitionActive`)?.val !== true;
        const reclaimableHeaterW = heaterCountdownEligible ? Math.min(heaterReservedW,
            Math.max(0, readNumber(`${r}.Devices.MyPV_DHW.OutputReservedPower_W`, 0))) : 0;
        const qualificationSafetyW = Math.min(ownHardW + reclaimableHeaterW,
            Math.max(0, softMaximumW - startQualificationW, runningPriceMinimumW),
            Math.max(0, hardW + reclaimableHeaterW - grantedNominalW - startQualificationW - futureFloorsW));
        const cycleStartReserveW = storageCycle?.daytime ? 0 : startReserveW;
        let requestedW = Math.min(storageCycle ? storageCycle.minimumW + cycleStartReserveW : allocatedW + priceW,
            qualificationSafetyW);
        const previousA = scope.production ? commitment.active ? commitment.commandA : 0
            : slowTargets.wallboxA[wb] || 0;
        const uptakeTransfer = prepareUptakeBudgetStart(candidate, requestedW, qualificationSafetyW,
            phases[wb], requests, commitments, uptakeLimits, scope, sourcesValid, voltage, now);
        const batteryStart = batteryPriorityStart?.starting && batteryPriorityStart.wb === wb && wb === order[0]
            && !handoff && !mustHeat && priceW === 0 && phases[wb] === batteryPriorityPhases
            && phasePreparationA[wb] === null && !vehicle.mustCharge ? batteryPriorityStart : null;
        const batteryTransferBlocked = batteryStart && batteryWallboxStartFailure?.wb === wb
            && now < batteryWallboxStartFailure.retryAt;
        const batteryPvSince = batteryStart && coordination.batteryPvStartSince > 0
            && (batteryStart.measuredPv || coordination.batteryPvAvailableW + coordination.batteryPvStartToleranceW
                >= batteryStart.minimumW + coordination.batteryPriorityW / 2)
            && wallboxPreStartPhaseReady(wb, now) ? coordination.batteryPvStartSince : null;
        const batteryTransfer = batteryStart && batteryWallboxStartTransfer?.wb === wb ? batteryWallboxStartTransfer : null;
        const batteryTransferReady = batteryTransfer !== null && now < batteryTransfer.until;
        const ordinaryStartMinimumW = (phases[wb] === 3 ? vehicle.minCurrent3pA : vehicle.minCurrent1pA)
            * voltage * phases[wb];
        const softStartPause = scope.production && sourcesValid && coordination?.batteryStartPauseEligible === true
            && wb === order[0] && !commitment.owned && !commitment.active && !handoff && !mustHeat && !sharing
            && !storageCycle && !batteryStart && !batteryTransferBlocked && !uptakeTransfer?.eligible
            && !candidate.price.allowed && !vehicle.mustCharge && phasePreparationA[wb] === null
            && reclaimableHeaterW === 0 && heaterReservedW <= 20 && commitments.every(peer => peer.reservedW <= 20)
            && ownHardW >= ordinaryStartMinimumW
            && hardW - grantedNominalW - startQualificationW - futureFloorsW >= ordinaryStartMinimumW
            && (!vehicle.phaseSwitchEnabled || vehicle.phaseFeedbackValid && vehicle.confirmedPhases === phases[wb])
            && getState(`${base}.PhaseSwitchPending`)?.val !== true
            && getState(`${base}.PhaseTransitionActive`)?.val !== true && wallboxPreStartPhaseReady(wb, now);
        requestedW = stabilizedWallboxPower(wb, batteryTransferBlocked ? 0 : requestedW, vehicle, previousA, phases[wb], now,
            qualificationSafetyW, priceW > 0, {selected: true, valid: sourcesValid,
                uptakeTransfer, batteryTransferReady, batteryPvSince, softStartPause,
                ...(storageCycle?.daytime ? {startReserveW: 0} : {}),
                ...(storageCycle?.wb === 1 ? {maximumStartDelayMs: BATTERY_PV_START_STABLE_MS} : {}),
                preferred: wb === order[0], thermalPriority: mustHeat && dhwReleased,
                handoffWaiting: handoff?.to === wb && (commitments[handoff.from].owned
                    || commitments[handoff.from].active || !wallboxHandoffDonorStopReady(handoff.from, now,
                        handoff.trigger === 'disconnected', handoff.responseFaultAt))});
        const awaitingHeaterReduction = heaterCountdownEligible && requestedW > 0
            && safetyW < wallboxStartDiagnostics[wb].minimumW;
        if (reclaimableHeaterW > 0) Object.assign(wallboxStartDiagnostics[wb], {
            qualificationSafetyW, safetyMaximumW: Number.isFinite(safetyW) ? safetyW : null,
            reclaimableHeaterW});
        if (awaitingHeaterReduction) wallboxStartDiagnostics[wb].reason = 'await-heater-reduction';
        if (preparingPriorityStart && safetyW < threePhaseStartW + startReserveW) {
            requestedW = 0;
            wallboxStartDiagnostics[wb].reason = 'await-heater-yield-and-start-reserve';
        }
        // Fixed 1P devices have no psm feedback. Its absence is not a phase
        // transition and must not discard a qualified electrical response.
        // Actual topology changes and independently pending transitions still
        // reserve their complete old/new draw before using measured PV steps.
        const transitioning = scope.production && (vehicle.phaseSwitchEnabled
                && (!vehicle.phaseFeedbackValid || vehicle.confirmedPhases !== phases[wb])
            || commitment.owned && commitment.phases !== phases[wb]
            || getState(`${base}.PhaseSwitchPending`)?.val === true
            || getState(`${base}.PhaseTransitionActive`)?.val === true);
        const feedback = getState(nativeConfig[`wb${wb}AmpereFeedbackId`]);
        const commandAt = Math.max(readNumber(`${base}.OutputLastWrite`, 0),
            readNumber(`${base}.ResponseSentAt`, 0));
        const electricalIds = [CFG.dp.wallboxesKW[wb], ...(phases[wb] === 3
            ? CFG.dp.wallboxPhaseCurrents[wb] : CFG.dp.wallboxPhaseCurrents[wb].slice(0, 1))];
        const responseAt = readNumber(`${base}.ResponseSentAt`, 0);
        const responseAckAt = readNumber(`${base}.ResponseAcknowledgedAt`, 0);
        const responseCommandA = readNumber(`${base}.ResponseCommand_A`, 0);
        const responseConfirmedAt = readNumber(`${base}.ResponseConfirmedAt`, 0);
        const ackSeconds = Number(nativeConfig[`wb${wb}FeedbackTimeoutS`] ?? 20);
        const ackMs = (Number.isFinite(ackSeconds) ? Math.max(1, ackSeconds) : 20) * 1000;
        const maximumAgeMs = Math.max(5, Number(nativeConfig.wallboxMeasurementMaxAgeS) || 30) * 1000;
        const latestAckSamples = electricalIds.every(id => getState(id)?.ts >= feedback?.ts);
        // Repeating the same ACK does not revoke an already confirmed pair.
        // Only this process's confirmed command may retain its original ACK;
        // new commands and incomplete responses still need the latest ACK.
        const confirmedOriginalAck = getState(`${base}.ResponsePending`)?.val === false
            && getState(`${base}.ResponseState`)?.val === 'confirmed'
            && responseCommandA === previousA && responseAt <= commandAt
            && responseAt >= wallboxHandoffSessionStartedAt && responseAt > 0
            && responseAckAt > responseAt && responseAckAt <= responseAt + ackMs && responseAckAt <= now
            && Number.isFinite(commandAt) && commandAt <= now
            && responseConfirmedAt >= Math.max(responseAckAt, commandAt) && responseConfirmedAt <= now
            && feedback?.ack === true && !feedback.q && numericValue(feedback.val) === previousA
            && Number.isFinite(feedback.ts) && feedback.ts >= responseAckAt
            && feedback.ts <= now + 1000 && now - feedback.ts <= maximumAgeMs;
        const holdAckAt = confirmedOriginalAck ? responseAckAt : feedback?.ts;
        // A minimum-SoC obligation authorizes the floor, but does not invalidate
        // a confirmed PV-funded response above that floor. The shared PV
        // allowance also applies here; hard limits remain nominal.
        const settleSeconds = Number(nativeConfig.wallboxResponseSettleTimeoutS ?? 45);
        const settleMs = (Number.isFinite(settleSeconds) ? Math.max(5, Math.min(120, settleSeconds)) : 45) * 1000;
        const earlyProbe = wallboxAllocationPolicy.readEarlyResponseProbe(getState(`${base}.ResponseProbe_JSON`),
            {now, sessionStartedAt: wallboxHandoffSessionStartedAt, commandAt: responseAt,
                ackAt: responseAckAt, amps: previousA, phases: phases[wb], settleMs});
        const earlyResponseProbe = Boolean(earlyProbe)
            && getState(`${base}.ResponseState`)?.val === 'vehicle_response'
            && responseCommandA === previousA
            && electricalIds.every(id => getState(id)?.ts >= earlyProbe.qualifiedAt);
        // A timed-out but acknowledged partial response may nominate one
        // measured PV step. The output owns the private two-attempt counter,
        // validates the live budget again and retains the response deadline.
        const limitedResponseProbe = getState(`${base}.ResponseState`)?.val === 'limited'
            && responseCommandA === previousA && responseAt > 0
            && responseAckAt > responseAt && responseAckAt <= responseAt + ackMs
            && now >= responseAckAt + settleMs
            && electricalIds.every(id => getState(id)?.ts >= responseAckAt + settleMs);
        const holdMeasuredCurrent = scope.production && !transitioning && priceW === 0
            && commitment.owned && commitment.active && commitment.phases === phases[wb]
            && (getState(`${base}.ResponsePending`)?.val === false || earlyResponseProbe)
            && (getState(`${base}.ResponseState`)?.val === 'confirmed' || limitedResponseProbe || earlyResponseProbe)
            && numericValue(feedback?.val) === previousA && commandAt > 0
            && wallboxHandoffSourceValid(wb, now, true)
            && electricalIds.every(id => getState(id)?.ts > commandAt
                && getState(id)?.ts >= holdAckAt);
        // A retained pair can hold only the existing nominal reservation.
        // A same-value ACK alone cannot fund another ampere from old samples.
        const retainedMaximumW = holdMeasuredCurrent && !latestAckSamples
            ? previousA * phases[wb] * voltage : Infinity;
        const holdMaximumPowerW = Math.min(ownHardW,
            startQualificationW > 0 ? Math.max(0, softMaximumW - startQualificationW) : Infinity,
            Math.max(0, hardW - grantedNominalW - startQualificationW - futureFloorsW),
            vehicle.maximumPowerW, retainedMaximumW, uptakeW,
            phasePreparationA[wb] === null ? Infinity : phasePreparationA[wb] * voltage);
        // A source poll can fall between the write and its ACK. It cannot
        // confirm uptake or fund an increase, but an acknowledged one-amp
        // command may still be reduced relative to its existing reservation.
        const acknowledgedReduction = responseAt > 0 && responseAckAt > responseAt && responseAckAt <= now
            && responseAckAt <= responseAt + ackMs
            && now < responseAckAt + settleMs && responseCommandA === numericValue(feedback?.val)
            && (responseCommandA === previousA || responseCommandA === previousA + 1)
            && responseCommandA * phases[wb] * voltage <= commitment.reservedW;
        const reduceMeasuredCurrent = holdMeasuredCurrent || scope.production && !transitioning && priceW === 0
            && commitment.owned && commitment.active && commitment.phases === phases[wb]
            && getState(`${base}.ResponseState`)?.val === 'vehicle_response'
            && (numericValue(feedback?.val) === previousA || acknowledgedReduction) && commandAt > 0
            && wallboxHandoffSourceValid(wb, now, true)
            && electricalIds.every(id => getState(id)?.ts > commandAt
                && (getState(id)?.ts >= feedback.ts || acknowledgedReduction));
        const batteryStep = coordination?.batteryStep;
        const batteryStepSupportW = !storageCycle && batteryStep?.wb === wb && batteryStep.phases === phases[wb]
            && wb === order[0] && !transitioning && !mustHeat && !sharing && !handoff
            && startQualificationW === 0 && phasePreparationA[wb] === null
            && priceW === 0 && !vehicle.mustCharge && previousA > 0
            ? batteryStep.supportW : 0;
        // The meter can show the new current while the output still owns the
        // old command. Pair that sample with its ACK and prevent another
        // increase until the output has consumed it.
        const stagedBatteryPriority = priorityCharge?.wb === wb && batteryPriorityPhases === phases[wb]
            && !transitioning && !handoff;
        const backedAckAt = responseAckAt || feedback?.ts;
        const headroomStep = coordination?.headroomStep?.wb === wb && coordination.headroomStep.phases === phases[wb]
            && coordination.headroomStep.amps === responseCommandA && !transitioning && !handoff;
        const backedResponse = (batteryStepSupportW > 0 || stagedBatteryPriority || headroomStep) && commitment.owned && commitment.active
            && responseCommandA === previousA + 1 && responseCommandA * phases[wb] * voltage <= commitment.reservedW
            && feedback?.ack === true && !feedback.q && numericValue(feedback.val) === responseCommandA
            && responseAt > 0 && backedAckAt > responseAt && backedAckAt <= responseAt + ackMs
            && backedAckAt <= now && now < backedAckAt + settleMs
            && wallboxHandoffSourceValid(wb, now, true)
            && electricalIds.every(id => getState(id)?.ts >= backedAckAt)
            && electricalIds.slice(1).every(id => numericValue(getState(id)?.val) >= responseCommandA - 0.5);
        const lowSocTargetA = wb === 0 ? Math.round(lowSocTargetW / voltage) : 0;
        const startExpired = batteryTransfer !== null && now >= batteryTransfer.until;
        if (startExpired) {
            const retryDelayMs = Math.max(batteryTransfer.durationMs,
                readNumber(`${r}.Config.WallboxStartDelay_s`, 30) * 1000);
            resetWallboxStartCandidate(wb, 'battery-pv-transfer-timeout', now, requestedW);
            batteryWallboxStartFailure = {wb, phases: phases[wb], retryAt: now + retryDelayMs};
        }
        const batteryStartWithdrawn = startExpired || batteryTransferBlocked;
        if (batteryStartWithdrawn) wallboxStartDiagnostics[wb].reason = 'battery-pv-transfer-timeout';
        const qualifyRise = scope.production && sourcesValid && commitment.owned && commitment.active
            && commitment.commandA > 0 && commitment.phases === phases[wb] && !transitioning && !handoff
            && commitments.every((peer, index) => index === wb || peer.reservedW <= 20)
            && vehicle.mustCharge && vehicle.belowMinimum && ownFloorW > 0 && !candidate.price.allowed
            && !(vehicle.departureW > 0);
        const minimumA = Math.max(phases[wb] === 3 ? vehicle.minCurrent3pA : vehicle.minCurrent1pA,
            Math.ceil(ownFloorW / (voltage * phases[wb])), vehicle.manualMinimumCurrentA || 0, lowSocTargetA);
        const quantized = quantizeWallbox(batteryStartWithdrawn ? 0 : requestedW,
            vehicle, backedResponse ? responseCommandA : previousA, phases[wb],
            priceW > 0 || vehicle.departureW > 0 && requestedW <= ownFloorW || transitioning || thermalRunningMinimumW > 0 && wb === order[0]
                ? null : commitment.measuredW,
            {priceGrant: candidate.price, holdMeasuredCurrent: holdMeasuredCurrent || backedResponse,
            holdMaximumPowerW: Math.min(holdMaximumPowerW, backedResponse
                ? responseCommandA * phases[wb] * voltage : Infinity),
            batteryStepReversing: batteryStepSupportW > 0 && batteryStep.reversing,
            reduceMeasuredCurrent,
            reductionCommandA: acknowledgedReduction ? responseCommandA : previousA,
            pvStepToleranceW: wb === pvStepOwner ? pvStepToleranceW : 0,
            batteryStepSupportW,
            pvStepMaximumPowerW: allocatedPvW,
            lowSocTargetA,
            qualifyPvRise: qualifyRise ? (targetA, supportedA) => qualifyMinimumPvRise(wb,
                targetA, supportedA, minimumA, previousA, phases[wb], now, coordination?.gridSample) : undefined,
            maximumPowerW: Math.min(safetyW, retainedMaximumW, uptakeW,
                storageCycle ? storageCycle.minimumW : Infinity,
                batteryStart ? batteryStart.minimumW : Infinity,
                earlyResponseProbe ? (previousA + 1) * phases[wb] * voltage : Infinity,
                phasePreparationA[wb] === null ? Infinity
                : phasePreparationA[wb] * voltage), rampA: batteryStepSupportW > 0 ? 1 : realtimeParallelActive
                ? readNumber(`${r}.Config.WallboxCombinedMaxStep_A`, 1) : undefined,
            preserveMinimum: ownFloorW > 0});
        if (!qualifyRise || quantized.amps === 0) wallboxMinimumPvRise[wb] = null;
        nextW[wb] = quantized.powerW; nextA[wb] = quantized.amps;
        // Keep the same approved start while GS/GP and the heater are still
        // freeing real watts. The output waits for fresh NVP power before ON.
        if (batteryStart && !startExpired && requestedW >= batteryStart.minimumW
            && (quantized.amps >= batteryStart.minimumA || awaitingHeaterReduction)) {
            if (!batteryWallboxStartTransfer) {
                const durationMs = Math.max(15, Math.min(180,
                    Number(nativeConfig.wallboxResponseSettleTimeoutS) || 45)) * 1000;
                batteryWallboxStartTransfer = {wb, phases: phases[wb], durationMs, until: now + durationMs,
                    measuredPv: batteryStart.measuredPv};
            }
            batteryPriorityStartCapW = batteryStart.batteryStartCapW;
        } else if (batteryWallboxStartTransfer?.wb === wb
            && (batteryPriorityStart?.starting || !batteryPriorityStart?.measuredPv)) batteryWallboxStartTransfer = null;
        grantedNominalW += quantized.powerW;
        // A stopped handoff recipient can be preparing its independently
        // confirmed topology. Reserve only its already qualified minimum so
        // the EHZ cannot reclaim that preparation budget; no current/ON target
        // is emitted until phase confirmation. All real peer reservations and
        // the hard/safety caps above continue to apply.
        const phaseHandoffReservedW = wallboxStartDiagnostics[wb].vehicleHandoff?.qualified
            && wallboxStartDiagnostics[wb].vehicleHandoff?.waiting
            && wallboxStartDiagnostics[wb].vehicleHandoff.reason === 'target-phase-confirmation-pending'
            ? Math.min(safetyW, wallboxStartDiagnostics[wb].minimumW) : 0;
        expectedW[wb] = Math.max(quantized.expectedPowerW, scope.production ? commitment.reservedW : 0,
            quantized.powerW, phasePreparationW[wb], phaseHandoffReservedW);
        if (preparingPriorityStart)
            startYieldW += Math.max(0, threePhaseStartW + startReserveW - expectedW[wb]);
        reserved[wb] = expectedW[wb];
        const retainedW = expectedW[wb] + (preparingPriorityStart
            ? Math.max(0, threePhaseStartW + startReserveW - expectedW[wb]) : 0);
        // If the priority car needs a peer/heater reduction, retain its
        // claim so redistribution cannot keep that blocking load alive.
        const canYieldShare = wallboxStartDiagnostics[wb].reason === 'start-delay'
            || allocatedW + priceW < wallboxStartDiagnostics[wb].startThresholdW
                && !commitment.active;
        // A qualifying start must keep its minimum claim across cycles.
        // Lending that minimum to a follower resets the start on the next
        // physical response, alternately granting and withdrawing its budget.
        // This is a soft planning claim, never a fabricated physical reserve.
        // Reclaim the preferred car's share even before a start countdown can
        // arm: existing optional peer/heater reservations may be the blocker.
        // This only requests reductions; their physical reserves still prevent
        // any start until independently confirmed OFF/reduced and quiet.
        const preparedPriorityStart = scope.production && sourcesValid && wb === order[0]
            && !commitment.active && !mustHeat && !sharing
            && wallboxStartPreparation[wb]?.phase === phases[wb]
            && allocatedW >= (phases[wb] === 3 ? vehicle.minCurrent3pA * 3
                : vehicle.minCurrent1pA) * voltage + startReserveW;
        const reclaimPriorityStart = scope.production && sourcesValid && wb === order[0]
            && !commitment.active && !commitment.owned && !mustHeat && !sharing
            // Fixed 1P cars have no mode ACK. Their known topology can
            // reclaim a blocked preferred start just like a confirmed EMS
            // topology; a switchable car still needs actual phase feedback.
            && !transitioning && (!vehicle.phaseSwitchEnabled || vehicle.phaseFeedbackValid)
            && allocatedW >= wallboxStartDiagnostics[wb].startThresholdW
            && ['safety-cap-below-minimum', 'budget-below-start-threshold'].includes(
                wallboxStartDiagnostics[wb].reason);
        // Retain a genuine fixed-1P reclaim across subsequent budget recovery.
        // Otherwise the optional donor can be re-enabled before its requested
        // reduction has physically completed, recreating the 6-A/up cycle.
        // Ordinary cold starts without a reclaim keep lending excess as before.
        if (reclaimPriorityStart && !vehicle.phaseSwitchEnabled)
            wallboxStartPreparation[wb] = {phase: 1, since: now, lastObservationAt: now,
                requestedAt: now, previousPhase: 1, fixedReclaim: true};
        const qualificationClaimW = reclaimPriorityStart || preparedPriorityStart || awaitingHeaterReduction ? allocatedW
            : wallboxStartDiagnostics[wb].reason === 'start-delay'
                ? Math.min(allocatedW, wallboxStartDiagnostics[wb].startThresholdW) : 0;
        const qualificationYieldW = Math.max(0, qualificationClaimW - retainedW);
        const heaterCountdownUseW = heaterCountdownEligible && !batteryStart
            && wallboxStartDiagnostics[wb].reason === 'start-delay' ? qualificationYieldW : 0;
        // A cold PV start still reserves its share against peers and heaters.
        // Storage can return these watts before ON. Count only the PV share
        // that the heater hasn't already been given, while the car is physically off.
        if (qualificationYieldW > heaterCountdownUseW && coordination?.countdownStoragePvW > 0
            && !mustHeat && !batteryStart && !storageCycle
            && !vehicle.mustCharge && priceW === 0 && !transitioning && quantized.amps === 0
            && wallboxStartDiagnostics[wb].reason === 'start-delay' && wallboxPreStartPhaseReady(wb, now))
            countdownStorageW += Math.min(allocatedPvW, qualificationYieldW - heaterCountdownUseW);
        startQualificationW += qualificationYieldW;
        startYieldW += qualificationYieldW - heaterCountdownUseW;
        // A same-value ACK repoll can temporarily cap an established mandatory
        // charge at its existing current until the next electrical sample.
        // That cap masks the PV-rise qualification's diagnostic reason, but
        // does not qualify a higher ramp or require storage to yield its watts.
        const heldMinimumPvRise = qualifyRise && confirmedOriginalAck
            && retainedMaximumW !== Infinity && quantized.amps <= previousA;
        const rampDemandW = scope.production && sourcesValid && !mustHeat && !sharing
            && quantized.diagnostics.reason !== 'minimum-pv-rise-delay' && !heldMinimumPvRise
            && commitment.active && requestedW > 0 && !transitioning
            ? Math.min(allocatedW, Math.floor(requestedW / (phases[wb] * voltage)) * phases[wb] * voltage) : 0;
        const rampClaimW = Math.max(0, rampDemandW - expectedW[wb]);
        startYieldW += rampClaimW;
        if (scope.production && coordination) {
            const commissioningA = Math.max(0, Math.floor(Number(vehicleSetting(wb, 'CommissioningMaxA', 6)) || 0));
            const outputCapW = Math.max(commitment.reservedW, commissioningA * phases[wb] * voltage);
            unavailableWallboxW += Math.max(0, expectedW[wb] + rampClaimW - outputCapW);
        }
        if (canYieldShare) {
            // While a preferred PV start is qualifying it can still absorb its
            // full allocation. An existing charge can borrow those watts in the
            // meantime. A new flexible car qualifies only on genuine overflow.
            const qualifyingPv = wallboxStartDiagnostics[wb].reason === 'start-delay'
                && !vehicle.mustCharge && priceW === 0;
            const next = requests.findIndex((peer, i) => i > index && (!qualifyingPv
                || commitments[peer.wb].active || peer.vehicle.mustCharge || peer.price.allowed));
            if (next >= 0) {
                const unusedW = Math.max(0, allocatedW - boostExtraW - Math.max(retainedW, qualificationClaimW));
                redistributed[next].watts += unusedW;
                redistributed[next].pvW += Math.min(unusedW, Math.max(0, allocatedPvW - retainedW));
            }
        }
        if (allocation.waiting.includes(wb) || ownFloorW > 0 && quantized.amps === 0)
            waiting.push({wb, reason: 'Mindestladung wartet auf gemeinsames Budget oder bestaetigte Leistungsreduktion'});
        const pvBudgetW = Math.min(quantized.powerW, allocatedPvW);
        const lowSocGridTargetA = Math.min(quantized.amps, lowSocTargetA);
        // A lower-priority optional car must relinquish an unusable minimum
        // rather than spending its stop-delay floor on the preferred start.
        // No handoff shortcut or inherited start qualification is fabricated.
        const yieldToPriorityStart = scope.production && sourcesValid && wb !== order[0]
            && startQualificationW > 0 && !vehicle.mustCharge && commitment.owned
            && commitment.active && quantized.amps === 0;
        // A new mandatory floor bypasses the start countdown, so it never creates
        // the qualification claim above. Withdraw an unfunded optional donor.
        // Its real draw stays reserved; the output gate then requires OFF and
        // post-OFF electrical quiet before the recipient can close its contactor.
        const minimumSocHandoffTo = scope.production && sourcesValid && incomingMinimum
            && incomingMinimum.wb !== wb && !vehicle.mustCharge && priceW === 0
            && manualMinimumCurrent(wb) === 0 && commitment.owned && quantized.amps === 0
            ? incomingMinimum.wb : null;
        const baseFloorW = Math.min(ownFloorW, capacities.find(c => c.wb === wb).minimumW);
        const departureMinimumW = vehicle.departureW > 0 ? Math.min(ownFloorW, quantized.powerW) : 0;
        const morningGoal = vehicle.datedTrip?.morning?.target;
        const morningReached = vehicle.socValid && !vehicle.mustCharge && Number.isFinite(morningGoal)
            && Number.isFinite(vehicle.departureSocPct) && vehicle.departureSocPct >= morningGoal;
        const yieldToDeparture = quantized.amps === 0 && floors.waiting.includes(wb)
            && candidates.some(c => c.wb !== wb && c.vehicle.departureW > 0 && floors.watts[c.wb] > 0);
        records.push({wb, authorized: !yieldToPriorityStart && !batteryStartWithdrawn && !yieldToDeparture
                && minimumSocHandoffTo === null, targetA: quantized.amps, phases: phases[wb],
            ...(minimumSocHandoffTo !== null ? {minimumSocHandoffTo} : {}),
            ...(morningReached ? {completedMorningSocPct: morningGoal} : {}),
            ...(storageCycle && quantized.amps === 6 && !transitioning ? {storageCycle: true} : {}),
            ...(lowSocGridTargetA * voltage > baseFloorW ? {lowSocGridTargetA} : {}),
            ...(departureMinimumW > 0 ? {departureMinimumW} : {}),
            ...(phasePreparationA[wb] !== null ? {phasePreparationA: phasePreparationA[wb]} : {}),
            ...(uptake?.phases === phases[wb] ? {uptakeLimitA: uptake.amps} : {}),
            ...(batteryStepSupportW > 0 && quantized.amps > 0 ? {batteryStepSupportW} : {}),
            ...(thermalRunningMinimumW > 0 && wb === order[0]
                ? {thermalCurrentCapA: vehicle.minCurrent1pA} : {}),
            reservedW: expectedW[wb], minimumW: Math.min(baseFloorW, expectedW[wb] || baseFloorW), pendingMinimumStartW, pvBudgetW});
        publishWallboxAllocation(wb, {timestamp: now, valid: sourcesValid, selected: true,
            preferred: wb === order[0], order: order.indexOf(wb), targetA: quantized.amps,
            minimumW: baseFloorW, runningMinimumW, pendingMinimumStartW, runningPriceMinimumW, pvBudgetW,
            ...(lowSocGridTargetA * voltage > baseFloorW ? {lowSocGridTargetA} : {}),
            ...(departureMinimumW > 0 ? {departureMinimumW} : {}),
            ...(thermalRunningMinimumW > 0 && wb === order[0] ? {thermalRunningMinimumW} : {}),
            ...(qualificationClaimW > 0 ? {qualificationClaimW} : {}),
            ...(heaterCountdownUseW > 0 ? {heaterCountdownUseW} : {}),
            ...(rampClaimW > 0 ? {rampClaimW} : {}),
            ...(reclaimPriorityStart ? {reclaimPriorityStart: true} : {}),
            ...(yieldToPriorityStart ? {yieldToPriorityStart: true} : {}),
            ...(minimumSocHandoffTo !== null ? {minimumSocHandoffTo} : {}),
            safetyBudgetW: Number.isFinite(safetyW) ? safetyW : null,
            requestedW: allocatedW, ...(redistributedW > 0 ? {redistributedW} : {}), reservedW: expectedW[wb],
            measuredPowerAt: getState(CFG.dp.wallboxesKW[wb])?.ts ?? null,
            responseState: getState(`${base}.ResponseState`)?.val ?? null,
            ...(uptake ? {uptakeLimit: uptake} : {}),
            distributionReason: vehicle.belowMinimum ? 'parallel-minimum-soc' : 'parallel-priority-surplus',
            start: {...wallboxStartDiagnostics[wb],
                ...(coordination?.batteryPvQualificationUntil > now && wb === order[0] && sourcesValid
                    && !commitment.owned && !commitment.active && quantized.amps === 0 && !handoff
                    && !vehicle.mustCharge && priceW === 0 && !transitioning && wallboxPreStartPhaseReady(wb, now)
                    ? {batteryPvQualificationUntil: coordination.batteryPvQualificationUntil} : {})},
            ...quantized.diagnostics});
        reservedPriceW[wb] = Math.min(priceW, Math.max(0, expectedW[wb] - allocatedW));
        write(`${r}.Control.Wallbox${wb}PriceGridCharge_W`, Math.round(reservedPriceW[wb]));
    }
    for (const wb of [0, 1, 2]) {
        if (eligible.has(wb)) continue;
        resetWallboxStartCandidate(wb, 'parallel-ineligible');
        revokeWallboxThermalResume(wb, 'parallel-ineligible');
        resetWallboxRealPhaseCandidate(wb);
        expectedW[wb] = scope.production ? commitments[wb].reservedW : 0;
        const connection = getState(nativeConfig[`wb${wb}ConnectionId`]);
        const telemetryHold = scope.production && sourcesValid && handoff?.from !== wb
            && commitments[wb].owned && commitments[wb].active && baseEligible.has(wb) === false
            && allCandidates.some(candidate => candidate.wb === wb)
            && connection?.val === false && connection.ack === true && !connection.q
            && connection.ts > 0 && connection.ts <= now;
        records.push({wb, authorized: false, targetA: 0, phases: phases[wb],
            reservedW: expectedW[wb], minimumW: 0, pendingMinimumStartW: 0, pvBudgetW: 0,
            ...(telemetryHold ? {telemetryHold: true} : {})});
        write(`${r}.Control.Wallbox${wb}PriceGridCharge_W`, 0);
        publishWallboxAllocation(wb, {timestamp: now, valid: sourcesValid, selected: false, targetA: 0,
            reason: handoff?.from === wb ? 'parallel-priority-handoff'
                : sourcesValid ? 'not-eligible' : 'parallel-sources-invalid', reservedW: expectedW[wb]});
    }
    const assignedW = expectedW.reduce((sum, watts, wb) => sum + (eligible.has(wb) ? watts : 0), 0);
    const priceGridW = requests.reduce((sum, candidate) => sum
        + readNumber(`${r}.Control.Wallbox${candidate.wb}PriceGridCharge_W`, 0), 0);
    const scheduledWallboxPvW = Math.max(0, assignedW - priceGridW) + startYieldW;
    requestedDhwW = Math.min(dhwCapW, Math.max(0, availableW - heatW - Math.max(mandatoryW, scheduledWallboxPvW)));
    const batteryStep = records.find(entry => entry.batteryStepSupportW > 0);
    const storageCycleGranted = records.some(entry => entry.storageCycle === true);
    if (batteryStep && coordination.batteryStep.canCharge)
        requestedDhwW = Math.max(0, requestedDhwW - batteryStep.phases * voltage / 2);
    // Keep the live stop-delay draw in the joint output budget when PV and
    // the hard limit cover it alongside the new targets and start claims.
    const stopDelayReservedW = scope.production ? records.reduce((sum, entry) => {
        const commitment = commitments[entry.wb];
        const stopping = entry.authorized && entry.targetA === 0 && commitment.owned && commitment.active
            && getState(`${r}.Devices.Wallbox${entry.wb}.StopDelayActive`)?.val === true;
        return sum + (stopping ? commitment.reservedW : 0);
    }, 0) : 0;
    const wallboxStopDelayBudgetW = grantedNominalW > 0
        && grantedNominalW + stopDelayReservedW + startQualificationW <= Math.min(pvCarPoolW, hardW)
        ? stopDelayReservedW : 0;
    // A positive grid setpoint can be part of the planning pool. Only
    // the solar portion of the countdown claim may be lent to storage.
    const reusablePvW = countdownStorageW > 0 ? Math.min(coordination.countdownStoragePvW,
        Math.max(0, countdownStorageW - Math.max(0, coordination.targetGridW ?? 0))) : 0;
    slowTargets = {dhwW: coordination ? Math.round(requestedDhwW) : simulateDhwTarget(Math.round(requestedDhwW)),
        ...(coordination ? {wallboxPvReservedW: Math.max(mandatoryW, scheduledWallboxPvW - unavailableWallboxW - reusablePvW)} : {}),
        ...(storageCycleGranted ? {storageCycleAt: now} : {}),
        ...(batteryPriorityYieldW > 0 ? {batteryPriorityYieldW} : {}),
        ...(batteryPriorityStartCapW !== null ? {batteryPriorityStartCapW} : {}),
        ...(batteryStep ? {batteryStepSupportW: batteryStep.batteryStepSupportW} : {}),
        ...(wallboxStopDelayBudgetW > 0 ? {wallboxStopDelayBudgetW} : {}),
        heatingW: Math.round(heatW), wallboxW: nextW, wallboxA: nextA,
        wallboxExpectedW: expectedW, wallboxPhases: phases,
        wallboxRecommendedPhases: wallboxPlans.map(plan => Number(plan?.phases) >= 3 ? 3 : 1)};
    if (typeof groupAccountingEnabledNow === 'function' && groupAccountingEnabledNow())
        // Under coordination dhwW is still the combined heater pool, not an
        // actual DHW command. Split it before the final whole-device proof.
        gridGroupConstrainTargets(coordination ? {...slowTargets, dhwW: 0, heatingW: 0} : slowTargets,
            0, gridGroupAllocationOrder(order));
    [0, 1, 2].forEach(wb => publishWallboxTimingDiagnostics(wb, now, nextA[wb]));
    const sourceSummary = sourceDiagnostics.length ? `; ${sourceDiagnostics[0].id}: ${sourceDiagnostics[0].reason}` : '';
    const status = !sourcesValid ? `Parallelverteilung: Quellen ungueltig; keine neue Ladefreigabe${sourceSummary}`
        : `Parallelverteilung: Mindestladung ${Math.round(mandatoryW)} W; Mehrleistung nach ${order.join(', ') || 'keine'}; `
            + `geplante Ladung ${nextA.map((amps, wb) => amps > 0 ? `${wb}:${amps}A` : '').filter(Boolean).join(', ') || 'keine'}`;
    write(`${r}.Control.ParallelWallboxStatus`, status);
    write(`${r}.Control.ActiveWallboxes_JSON`, JSON.stringify(order.filter(wb => nextA[wb] > 0)));
    // The slow-device budget already excludes the coordinated battery. Output
    // validation combines all real consumers, so its hard ceiling must retain
    // the gross household limit rather than subtract the battery twice.
    const grossConsumptionBudgetW = coordination ? coordination.consumptionBudgetW : consumptionBudgetW;
    const publication = {schema: 1, timestamp: now,
        valid: sourcesValid, order, budgetW: grantedNominalW + wallboxStopDelayBudgetW, voltage,
        pvStepOwner, pvStepToleranceW,
        inputBudgetW: pvPoolW, heaterShareRequestedW, heaterShareUsableW, ...(startQualificationW > 0 ? {startQualificationW} : {}),
        heaterTargetW: slowTargets.dhwW,
        hardBudgetW: Number.isFinite(grossConsumptionBudgetW) ? Math.max(0, grossConsumptionBudgetW) : null,
        slowBudgetW: Number.isFinite(consumptionBudgetW) ? Math.max(0, consumptionBudgetW) : null,
        minimumTotalW: mandatoryW, mandatoryGridW: Math.max(0, mandatoryW - pvPoolW),
        allocations: records, waiting, priorityHandoff: handoff ? {...handoff,
            qualified: wallboxVehicleHandoff?.qualified === true,
            reason: wallboxVehicleHandoff?.reason} : null, sourceDiagnostics,
        ...(scope.production && scope.wallboxes.some(wb => wallboxIdleTelemetryIsolated(wb, now))
            ? {isolatedIdleWallboxes: scope.wallboxes.filter(wb => wallboxIdleTelemetryIsolated(wb, now))} : {})};
    if (typeof groupAccountingEnabledNow === 'function' && groupAccountingEnabledNow())
        gridGroupUpdateParallelPublication(slowTargets, publication);
    else write(`${r}.Control.ParallelWallboxAllocation_JSON`, JSON.stringify(publication));
    liveDepartureGrants.fill(null);
    for (const entry of records) {
        if (!sourcesValid || !entry.authorized || !(entry.departureMinimumW > 0)) continue;
        const wb = entry.wb;
        const capacity = capacities.find(c => c.wb === wb);
        const grantedW = Math.min(entry.departureMinimumW, entry.targetA * voltage * entry.phases);
        rememberLiveDepartureGrant(capacity.vehicle, capacity.departureW, grantedW, entry.phases, voltage, now);
    }
    write(`${r}.Control.ParallelDistributionActive`, realtimeParallelActive);
    write(`${r}.Control.ParallelDistributionReleased`, parallelRelease === true);
    write(`${r}.Control.SelectedWallbox`, order[0] ?? -1);
    write(`${r}.Control.SlowLastUpdate`, now);
}

function updateSlowTargets(requiredControlledW, wallboxPlans, heatingPlan, consumptionBudgetW = Infinity,
    coordination = null) {
    if (typeof parallelWallboxChargingEnabled === 'function' && parallelWallboxChargingEnabled())
        return updateParallelSlowTargets(requiredControlledW, wallboxPlans, heatingPlan, consumptionBudgetW, coordination);
    if (wallboxParallelPriorityHandoff) {
        wallboxParallelPriorityHandoff = null;
        if (wallboxVehicleHandoff) Object.assign(wallboxVehicleHandoff,
            {qualified: false, pending: false, reason: 'parallel-mode-ended'});
    }
    wallboxParallelPriorityRequest = null;
    wallboxReplugObservation.fill(null);
    wallboxMinimumPvRise.fill(null);
    const r = CFG.root;
    const scope = realtimeProductionScope();
    const previousSelected = lastSelectedRealtimeWallbox;
    const selectionAt = Date.now();
    observeDisconnectedWallboxDonor(previousSelected, scope, selectionAt);
    observeWallboxVehicleHandoff(previousSelected, scope, selectionAt);
    const candidates = selectRealtimeWallboxes(wallboxPlans, scope, coordination?.vehiclesUpdated !== true);
    const selected = candidates[0] || null;
    prepareWallboxVehicleHandoffSelection(previousSelected, selected, scope, selectionAt);
    const selectedWallbox = selected?.wb ?? null;
    const activeVehicle = selected?.vehicle || null;
    const priceAuthorization = selected
        ? priceChargingAuthorization(`Wallbox${selected.wb}`, wallboxPlans[selected.wb]) : {gridW: 0};
    const authorizedGridW = Math.min(priceAuthorization.gridW, Math.max(0, consumptionBudgetW));
    const candidateWallboxes = new Set(selected ? [selected.wb] : []);
    [0, 1, 2].forEach(wb => {
        if (candidateWallboxes.has(wb)) return;
        resetWallboxStartCandidate(wb, 'selection-lost');
        revokeWallboxSequenceResume(wb, 'selection-lost');
        revokeWallboxThermalResume(wb, 'selection-lost');
        wallboxSequenceResume[wb].wasActive = false;
        wallboxSequenceResume[wb].lastObservationAt = 0;
        resetWallboxRealPhaseCandidate(wb);
        publishWallboxAllocation(wb, {timestamp: Date.now(), valid: true,
            selected: false, targetA: 0, reason: 'not-selected',
            selectionReason: getState(`${r}.Control.WallboxSelectionReason`)?.val || '',
            startHistory: wallboxStartHistory[wb]});
        wallboxRunStartedAt[wb] = 0;
    });
    const dhwReleased = scope.dhw && Boolean(getState(`${r}.Devices.MyPV_DHW.Release`)?.val);
    const dhwCapW = wallboxPlans.some(p => p?.manualOnly) ? 0 : coordination ? Math.max(0, coordination.heaterCapW) : dhwReleased
        ? Math.max(0, Math.min(readNumber(`${r}.Devices.MyPV_DHW.TemperaturePowerLimit_W`, 0),
            scope.production ? readNumber(`${r}.Config.DHWCommissioningMaxPower_W`, 1000) : Infinity)) : 0;
    // The coordinated branch passes the two real heaters as one shared cap.
    // Observer-only consumers must never reserve productive watts.
    const heatingCapW = scope.production ? 0 : Math.max(0, Number(heatingPlan.valueW) || 0);
    const wallboxCapW = activeVehicle
        ? Math.min(activeVehicle.maximumPowerW, Math.max(0, consumptionBudgetW)) : 0;
    const wallboxCapacityTotalW = wallboxCapW;
    const recommendedWallboxPhases = wallboxPlans.map(item => Number(item?.phases) >= 3 ? 3 : 1);
    const now = Date.now();
    const mustHeat = Boolean(getState(`${r}.Devices.MyPV_DHW.MustHeat`)?.val);
    const phaseBudgetSourcesValid = !scope.production || wallboxPhaseBudgetSourcesValid(scope, now, coordination);
    const nextWallboxPhases = [0, 1, 2].map(wb => {
        const vehicle = typeof groupAccountingEnabledNow === 'function' && groupAccountingEnabledNow()
            ? gridGroupVehicle(wb, vehicleState(wb)) : vehicleState(wb);
        let realContext = null;
        if (scope.production) {
            const outputBase = `${r}.Devices.Wallbox${wb}`;
            const pending = getState(`${outputBase}.PhaseSwitchPending`)?.val === true
                || getState(`${outputBase}.PhaseTransitionActive`)?.val === true;
            // Reconstruct the controllable pool from fresh grid + existing
            // controlled load. Export alone omits the car's current draw.
            // Only the policy-authorized import belongs to this particular car;
            // mandatory heating has precedence over its discretionary PV pool.
            const pvPoolW = Math.max(0, requiredControlledW);
            const heaterPriorityW = mustHeat && !vehicle.belowMinimum
                ? Math.min(dhwCapW, pvPoolW) : 0;
            const budgetW = wb === selectedWallbox ? Math.max(0, Math.min(wallboxCapW,
                consumptionBudgetW, Math.max(pvPoolW - heaterPriorityW + authorizedGridW, activeVehicle?.departureW || 0))) : null;
            const valid = wb === selectedWallbox && vehicle.connected && vehicle.release
                && scope.wallboxes.includes(wb)
                && getState(`${r}.Control.Enabled`)?.val === true
                && getState(`${r}.System.DataValid`)?.val === true
                && realtimeAllocationAvailable()
                && vehicle.phaseFeedbackValid && wallboxHandoffShadowValid()
                && phaseBudgetSourcesValid
                && wallboxHandoffSourceValid(wb, now);
            realContext = {budgetW, valid, pending, authorizedGridW, bookedThreePhaseKey: priceAuthorization.bookedThreePhaseKey,
                preStartReady: valid && !pending && wallboxPreStartPhaseReady(wb, now),
                starting: getState(`${r}.Devices.Wallbox${wb}.OutputActive`)?.val === false,
                active: wb === selectedWallbox && vehicle.connected && vehicle.release && scope.wallboxes.includes(wb),
                reason: wb !== selectedWallbox ? 'not-selected'
                    : !phaseBudgetSourcesValid ? 'phase-budget-sources-invalid' : 'real-sources-invalid'};
        }
        return stabilizedPhaseTarget(wb, vehicle, recommendedWallboxPhases[wb], now, realContext);
    });
    const mandatoryPhases = selected ? nextWallboxPhases[selected.wb] : 1;
    const voltage = Math.max(200, readNumber(`${r}.Config.WallboxNominalVoltage_V`, 230));
    const personalDepartureW = activeVehicle?.departureW > 0 ? departureMinimumPower(
        {...activeVehicle, socPct: activeVehicle.departureSocPct}, now, voltage, mandatoryPhases,
        liveDepartureGrants[selectedWallbox]) : 0;
    const departureW = personalDepartureW > 0 && activeVehicle.simultaneousDeparture ? wallboxCapW : personalDepartureW;
    const mandatoryW = activeVehicle?.mustCharge ? Math.min(wallboxCapW, Math.max(departureW,
        (mandatoryPhases === 3 ? activeVehicle.minCurrent3pA : activeVehicle.minCurrent1pA)
            * voltage * mandatoryPhases)) : 0;
    const availableSlowW = clamp(Math.max(requiredControlledW, mandatoryW), 0,
        Math.min(dhwCapW + heatingCapW + wallboxCapacityTotalW,
            scope.production ? Math.max(0, consumptionBudgetW) : Infinity));
    const heatingTargetW = Math.min(heatingCapW, Math.max(0, availableSlowW - departureW));
    const pairAvailableW = Math.max(0, availableSlowW - heatingTargetW);
    const threePhase = mandatoryPhases === 3;
    const startThresholdW = threePhase
        ? readNumber(`${r}.Config.DHWParallelStartPower3P_W`, 9000)
        : readNumber(`${r}.Config.DHWParallelStartPower1P_W`, 4000);
    const stopThresholdW = threePhase
        ? readNumber(`${r}.Config.DHWParallelStopPower3P_W`, 8000)
        : readNumber(`${r}.Config.DHWParallelStopPower1P_W`, 3000);
    const parallelRelease = readBooleanInput(CFG.dp.dhwParallelRelease);
    const parallelEnabled = Boolean(getState(`${r}.Config.DHWParallelDistributionEnabled`)?.val)
        && parallelRelease === true && dhwCapW > 0 && wallboxCapW > 0;
    if (!parallelEnabled) realtimeParallelActive = false;
    else if (realtimeParallelActive && pairAvailableW < stopThresholdW) realtimeParallelActive = false;
    else if (!realtimeParallelActive && pairAvailableW >= startThresholdW) realtimeParallelActive = true;

    let requestedDhwW = 0;
    let requestedWallboxW = 0;
    if (activeVehicle?.belowMinimum) {
        requestedWallboxW = Math.min(wallboxCapW, pairAvailableW);
        requestedDhwW = Math.min(dhwCapW, Math.max(0, pairAvailableW - requestedWallboxW));
    } else if (mustHeat) {
        requestedDhwW = Math.min(dhwCapW, pairAvailableW);
        requestedWallboxW = Math.min(wallboxCapW, Math.max(0, pairAvailableW - requestedDhwW));
    } else if (activeVehicle?.mustCharge) {
        requestedWallboxW = Math.min(wallboxCapW, pairAvailableW);
        requestedDhwW = Math.min(dhwCapW, Math.max(0, pairAvailableW - requestedWallboxW));
    } else if (realtimeParallelActive) {
        const pair = splitRealtimePair(pairAvailableW, dhwCapW, wallboxCapW,
            readNumber(`${r}.Config.DHWParallelShare_pct`, 50));
        requestedDhwW = pair.dhwW;
        requestedWallboxW = pair.wallboxW;
    } else if (activeVehicle) {
        requestedWallboxW = Math.min(wallboxCapW, pairAvailableW);
        requestedDhwW = Math.min(dhwCapW, Math.max(0, pairAvailableW - requestedWallboxW));
    } else requestedDhwW = Math.min(dhwCapW, pairAvailableW);

    // Import belongs exclusively to this car. It must not enter the PV pool
    // or be handed to a heater while the charger waits/ramps.
    const wallboxPvBudgetW = departureW > 0 ? Math.min(requestedWallboxW, Math.max(0, requiredControlledW - heatingTargetW - requestedDhwW)) : requestedWallboxW;
    requestedWallboxW = Math.min(wallboxCapW, requestedWallboxW + authorizedGridW);

    const nextWallboxW = [0, 0, 0];
    const nextWallboxA = [0, 0, 0];
    const nextWallboxExpectedW = [0, 0, 0];
    let wallboxBudgetW = Math.min(Math.max(0, consumptionBudgetW),
        Math.max(0, pairAvailableW - requestedDhwW) + authorizedGridW);
    let remainingSafetyBudgetW = Math.max(0, consumptionBudgetW);
    if (selected) {
        const candidate = selected;
        const outputBase = `${r}.Devices.Wallbox${candidate.wb}`;
        const productiveOutputOwned = getState(`${outputBase}.OutputOwned`)?.val === true;
        const productiveOutputActive = getState(`${outputBase}.OutputActive`)?.val === true;
        const confirmedA = readNumber(`${outputBase}.OutputCommand_A`, 0);
        const previousA = scope.production
            ? productiveOutputOwned
                ? productiveOutputActive ? Math.max(0, confirmedA) : 0
                : 0
            : slowTargets.wallboxA[candidate.wb] || 0;
        let requestedW = Math.min(requestedWallboxW, wallboxBudgetW);
        const requestedBeforeStabilizationW = requestedW;
        requestedW = stabilizedWallboxPower(candidate.wb, requestedW, candidate.vehicle,
            previousA, nextWallboxPhases[candidate.wb], now,
            remainingSafetyBudgetW, authorizedGridW > 0, {selected: true,
                thermalPriority: mustHeat && dhwReleased, valid: scope.production && getState(`${r}.Control.Enabled`)?.val === true
                    && getState(`${r}.System.DataValid`)?.val === true
                    && realtimeAllocationAvailable()});
        const actualPowerKW = readNumber(CFG.dp.wallboxesKW[candidate.wb], Number.NaN);
        const actualPowerW = Number.isFinite(actualPowerKW) ? Math.max(0, actualPowerKW * 1000) : null;
        const physicalPhases = candidate.vehicle.phaseSwitchEnabled
            ? readNumber(`${outputBase}.OutputPhases`, 0) : 1;
        const phaseTransition = scope.production && (getState(`${outputBase}.PhaseSwitchPending`)?.val === true
            || getState(`${outputBase}.PhaseTransitionActive`)?.val === true
            || physicalPhases !== nextWallboxPhases[candidate.wb]
            || candidate.vehicle.phaseSwitchEnabled && (!candidate.vehicle.phaseFeedbackValid
                || candidate.vehicle.confirmedPhases !== nextWallboxPhases[candidate.wb]));
        const combinedRampA = realtimeParallelActive
            ? Math.max(1, readNumber(`${r}.Config.WallboxCombinedMaxStep_A`, 1)) : null;
        const quantized = quantizeWallbox(requestedW, candidate.vehicle,
            previousA, nextWallboxPhases[candidate.wb],
            authorizedGridW > 0 || departureW > 0 && requestedW <= departureW || phaseTransition ? null : actualPowerW,
            {priceGrant: priceAuthorization, rampA: combinedRampA, nearestAmp: realtimeParallelActive,
                maximumPowerW: remainingSafetyBudgetW});
        const measuredIncrease = scope.production && productiveOutputOwned && productiveOutputActive
            && !phaseTransition && authorizedGridW === 0 && !activeVehicle.mustCharge
            && actualPowerW !== null && quantized.amps > confirmedA;
        const nextOutputA = Math.min(quantized.amps, confirmedA + (measuredIncrease ? 1 : Math.max(1,
            readNumber(`${r}.Config.WallboxCombinedMaxStep_A`, 1))));
        const wallboxIncreaseReserveW = scope.production && productiveOutputOwned
            && productiveOutputActive && quantized.amps > confirmedA
            ? measuredIncrease
                ? actualPowerW + (nextOutputA - confirmedA) * voltage * quantized.phases
                : Math.max(nextOutputA * voltage * quantized.phases,
                    (actualPowerW || 0) + (nextOutputA - confirmedA) * voltage * quantized.phases) : 0;
        publishWallboxAllocation(candidate.wb, {timestamp: now, valid: true,
            selected: true, selectionReason: candidate.selectionReason,
            requiredControlledW, pairAvailableW, requestedBeforeStabilizationW,
            start: {...wallboxStartDiagnostics[candidate.wb]},
            distributionReason: activeVehicle?.belowMinimum ? 'vehicle-below-minimum'
                : mustHeat ? 'dhw-must-heat' : activeVehicle?.mustCharge ? 'vehicle-must-charge'
                    : realtimeParallelActive ? 'parallel-share' : 'wallbox-priority',
            pvBudgetW: wallboxPvBudgetW, dhwRequestedW: requestedDhwW,
            parallelActive: realtimeParallelActive, increaseReserveW: wallboxIncreaseReserveW,
            increaseBasis: measuredIncrease ? 'measured-one-amp-step' : 'nominal',
            increaseNextA: wallboxIncreaseReserveW > 0 ? nextOutputA : null,
            outputOwned: productiveOutputOwned,
            outputActive: productiveOutputActive,
            phaseTransition, physicalPhases: [1, 3].includes(physicalPhases) ? physicalPhases : null,
            priceGridW: authorizedGridW, priceStatus: priceAuthorization.reason,
            safetyBudgetW: Number.isFinite(remainingSafetyBudgetW) ? remainingSafetyBudgetW : null,
            ...quantized.diagnostics});
        // In combined operation the eHZ must fill the residual against the
        // *measured* wallbox power. A go-e current command can precede the
        // vehicle's real response by several seconds; reserving that expected
        // power caused avoidable export and destroyed the visible 50/50 split.
        let allocationWallboxW = realtimeParallelActive && productiveOutputActive
            && actualPowerW !== null ? actualPowerW : quantized.expectedPowerW;
        // Yield only the next allocated charge step before its output guard
        // can issue it. Measured-only residuals let the heater absorb all PV
        // and made both consumers wait forever for the other to release it.
        // Reductions still reserve real draw until the vehicle responds.
        allocationWallboxW = Math.max(allocationWallboxW, wallboxIncreaseReserveW);
        if (phaseTransition && productiveOutputOwned) {
            // Ampere reductions can still increase watts when changing 1P/3P.
            // Reserve the old electrical topology until the follower and car
            // confirm the new one, even outside the parallel/heater branch.
            allocationWallboxW = Math.max(allocationWallboxW, actualPowerW || 0,
                quantized.powerW, productiveOutputActive && [1, 3].includes(physicalPhases)
                    ? confirmedA * voltage * physicalPhases : 0);
        }
        if (scope.production && Number.isFinite(consumptionBudgetW)) {
            // Under a binding shared limit, reserve the larger of physical
            // draw and the next command before letting the EHZ use the rest.
            // Measured-only residuals are appropriate for soft PV balancing,
            // not for simultaneous commands constrained by a hard common cap.
            allocationWallboxW = Math.max(allocationWallboxW,
                actualPowerW || 0, quantized.powerW);
        }
        // Output stop delay intentionally holds physical charging even when
        // the requested target is zero. Preserve that real load in the EHZ
        // residual without raising the target (which would reset the timer).
        if (scope.production && productiveOutputOwned && quantized.amps === 0) {
            const outputPhases = readNumber(`${outputBase}.OutputPhases`, mandatoryPhases) >= 3 ? 3 : 1;
            allocationWallboxW = Math.max(allocationWallboxW, actualPowerW || 0,
                productiveOutputActive ? confirmedA * voltage * outputPhases : 0);
        }
        nextWallboxW[candidate.wb] = quantized.powerW;
        nextWallboxA[candidate.wb] = quantized.amps;
        nextWallboxExpectedW[candidate.wb] = allocationWallboxW;
        nextWallboxPhases[candidate.wb] = quantized.phases;
        wallboxBudgetW = Math.max(0, wallboxBudgetW - quantized.powerW);
        remainingSafetyBudgetW = Math.max(0, remainingSafetyBudgetW - quantized.powerW);
    }
    // Entzogene Freigaben sofort auf null, keine Rampe ueber Sicherheitsgrenzen.
    [0, 1, 2].forEach(wb => {
        if (wb === selectedWallbox) return;
        // A released/finished car may still draw current until allow=0 has
        // physically been acknowledged. Do not offer those watts to the EHZ
        // or another car during this stop handshake.
        if (scope.production && scope.wallboxes.includes(wb)
            && getState(`${r}.Devices.Wallbox${wb}.OutputOwned`)?.val === true) {
            const measuredW = Math.max(0, readNumber(CFG.dp.wallboxesKW[wb], 0) * 1000);
            const outputPhases = readNumber(`${r}.Devices.Wallbox${wb}.OutputPhases`, 1) >= 3 ? 3 : 1;
            const commandW = getState(`${r}.Devices.Wallbox${wb}.OutputActive`)?.val === true
                ? Math.max(0, readNumber(`${r}.Devices.Wallbox${wb}.OutputCommand_A`, 0))
                    * voltage * outputPhases : 0;
            nextWallboxExpectedW[wb] = Math.max(measuredW, commandW);
        }
    });
    const assignedWallboxW = nextWallboxExpectedW.reduce((sumW, valueW) => sumW + valueW, 0);
    const priceGridW = selected ? Math.min(authorizedGridW,
        Math.max(0, nextWallboxExpectedW[selected.wb] - wallboxPvBudgetW)) : 0;
    // The EHZ is the stepless residual controller. It must receive every watt
    // that the selected wallbox cannot use because of its whole-ampere minimum,
    // start delay or current ramp, even below the 50/50 threshold. The stable
    // start timer evaluates the total controllable surplus, so the EHZ can use
    // this energy during the countdown without wasting it as grid export.
    requestedDhwW = Math.min(dhwCapW, Math.max(0, pairAvailableW - Math.max(0, assignedWallboxW - priceGridW)));
    slowTargets = {
        dhwW: coordination ? Math.min(dhwCapW, Math.round(requestedDhwW))
            : simulateDhwTarget(Math.min(dhwCapW, Math.round(requestedDhwW))),
        heatingW: Math.round(heatingTargetW), wallboxW: nextWallboxW,
        wallboxA: nextWallboxA, wallboxExpectedW: nextWallboxExpectedW, wallboxPhases: nextWallboxPhases,
        wallboxRecommendedPhases: recommendedWallboxPhases
    };
    if (typeof groupAccountingEnabledNow === 'function' && groupAccountingEnabledNow())
        gridGroupConstrainTargets(coordination ? {...slowTargets, dhwW: 0, heatingW: 0} : slowTargets,
            0, gridGroupAllocationOrder(selectedWallbox === null ? [] : [selectedWallbox]));
    liveDepartureGrants.fill(null);
    if (personalDepartureW > 0) rememberLiveDepartureGrant(activeVehicle, personalDepartureW,
        slowTargets.wallboxA[selectedWallbox] * voltage * mandatoryPhases, mandatoryPhases, voltage, now);
    for (const wb of [0, 1, 2]) write(`${r}.Control.Wallbox${wb}PriceGridCharge_W`,
        wb === selectedWallbox ? Math.round(typeof groupAccountingEnabledNow === 'function' && groupAccountingEnabledNow()
            ? Math.min(priceGridW, slowTargets.wallboxW[wb]) : priceGridW) : 0);
    [0, 1, 2].forEach(wb => publishWallboxTimingDiagnostics(wb, now, nextWallboxA[wb]));
    write(`${r}.Control.ParallelDistributionActive`, realtimeParallelActive);
    write(`${r}.Control.ParallelDistributionReleased`, parallelRelease === true);
    write(`${r}.Control.ParallelDistributionReleaseStatus`, parallelRelease === null
        ? `Ungueltig/fehlt: ${CFG.dp.dhwParallelRelease}`
        : `${CFG.dp.dhwParallelRelease}: ${parallelRelease ? 'ein' : 'aus'}`);
    write(`${r}.Control.ParallelDistributionThresholds`,
        `${threePhase ? '3-phasig' : '1-phasig'}: EIN > ${startThresholdW} W, AUS < ${stopThresholdW} W`);
    write(`${r}.Control.SelectedWallbox`, selectedWallbox === null ? -1 : selectedWallbox);
    write(`${r}.Control.SlowLastUpdate`, Date.now());
}

// Process-local permission: only the current controller pass can select this
// mode. Persisted diagnostic states never grant allocation or price permissions.
let measurementFallbackActive = false;
function realtimeAllocationAvailable() {
    return measurementFallbackActive || getState(`${CFG.root}.Plan.Valid`)?.val === true;
}
function publishPlanFallback(active, reason = '') {
    if (active !== measurementFallbackActive) {
        lastSlowUpdate = 0;
        // Reconfirm a new process's live qualification even if the persisted
        // boolean already equals true. Restart adoption checks this timestamp.
        setState(`${CFG.root}.Control.PlanFallbackActive`, active, true);
    } else write(`${CFG.root}.Control.PlanFallbackActive`, active);
    measurementFallbackActive = active;
    write(`${CFG.root}.Control.PlanFallbackStatus`, active
        ? `Istwertverteilung ohne Fahrplan: ${reason}; keine Preisfahrplan-Freigaben` : reason);
}

function realtimeControl() {
    if (typeof phaseTestTick === 'function') phaseTestTick();
    const r = CFG.root;
    if (!Boolean(getState(`${r}.Control.Enabled`)?.val)) return zeroRealtimeTargets('Simulation deaktiviert');
    const consumptionLimit = currentConsumptionLimit();
    publishConsumptionLimit(consumptionLimit);
    if (!consumptionLimit.valid) return zeroRealtimeTargets(`${consumptionLimit.reason} – §14a-Verbraucher auf null`);
    const dataValid = Boolean(getState(`${r}.System.DataValid`)?.val);
    const emergencyConfigured = nativeConfig.dhwEmergencyEnabled === true || nativeConfig.heatingEmergencyEnabled === true;
    if (!dataValid && !emergencyConfigured) return zeroRealtimeTargets('Eingangsdaten ungueltig oder veraltet');
    if (CFG.dp.haCritical && Boolean(getState(CFG.dp.haCritical)?.val)) {
        return zeroRealtimeTargets('Hausanschluss-Schutz aktiv – Simulation auf null');
    }
    const now = Date.now();
    const gridMeasurement = realtimeGridMeasurement();
    if (!gridMeasurement.valid)
        return zeroRealtimeTargets(`Aktuelle Netzleistungsmessung ungueltig: ${gridMeasurement.invalid.join(', ')}`);
    const gridW = gridMeasurement.gridW;
    // The normal observer requires PV and house measurements for planning.
    // Emergency heating needs the fresh grid and device-specific safety proof.
    if (emergencyConfigured && !gridMeasurement.held && emergencyHeatingAllocation(now, gridW, consumptionLimit)) return;
    if (!dataValid) return zeroRealtimeTargets('Eingangsdaten ungueltig oder veraltet');
    if (typeof leaveEmergencyHeating === 'function') leaveEmergencyHeating();
    const targetGridW = readNumber(`${r}.Control.TargetGridPower_W`, -100);
    const deadbandW = Math.max(0, readNumber(`${r}.Control.Deadband_W`, 100));
    const errorW = gridW - targetGridW;
    const desiredChangeW = Math.abs(errorW) <= deadbandW ? 0 : -errorW;
    let batteryPlan = currentPlanItem('BatteryPower', now);
    let dhwPlan = currentPlanItem('MyPV_DHW', now);
    let heatingPlan = currentPlanItem('MyPV_Heating', now);
    let boostPlan = currentPlanItem('PVBoost', now);
    let wallboxPlans = [0, 1, 2].map(wb => currentPlanItem(`Wallbox${wb}`, now));
    const planUpdated = numericValue(getState(`${r}.Plan.LastUpdate`)?.val);
    const planValid = getState(`${r}.Plan.Valid`)?.val === true;
    const missingSlot = !batteryPlan || !dhwPlan || !heatingPlan || wallboxPlans.some(item => !item);
    const stalePlan = planUpdated === null || planUpdated <= 0 || planUpdated > now + 1000
        || now - planUpdated > 20 * 60000;
    publishPlanFallback(!planValid || missingSlot || stalePlan,
        !planValid ? 'Fahrplan ungueltig' : missingSlot ? 'aktueller Slot fehlt' : stalePlan ? 'Fahrplan veraltet' : 'Fahrplan aktuell');
    if (measurementFallbackActive) {
        batteryPlan = dhwPlan = heatingPlan = {valueW: 0, timestamp: 0};
        boostPlan = {release: false, timestamp: 0};
        wallboxPlans = [0, 1, 2].map(wb => ({valueW: 0, timestamp: 0,
            phases: readNumber(`${r}.Devices.Wallbox${wb}.ConfirmedPhases`, 1) >= 3 ? 3 : 1}));
    }

    if (typeof coordinatedEnergyEnabled === 'function' && coordinatedEnergyEnabled()) {
        return coordinatedRealtimeControl({now, gridW, gridSample: gridMeasurement, targetGridW, deadbandW, errorW,
            desiredChangeW, batteryPlan, dhwPlan, heatingPlan, boostPlan, wallboxPlans,
            consumptionLimit});
    }

    const scope = realtimeProductionScope();
    const batteryHeadMode = typeof batteryHeadsMode === 'function' && batteryHeadsMode();
    const batteryProfile = batteryHeadMode && typeof batteryPlanningProfile === 'function'
        ? batteryPlanningProfile() : null;
    if (!scope.production && batteryHeadMode && getState(`${r}.Devices.Battery.Present`)?.val === true
        && batteryProfile?.valid !== true)
        return zeroRealtimeTargets('Speicher-Kopfprofil fehlt, ist veraltet oder ungueltig');
    const actualBatteryW = batteryHeadMode ? batteryProfile?.actualW ?? 0 : readNumber(CFG.dp.batteryPower, 0);
    let actualDhwW = readNumber(`${r}.Actual.MyPV_DHW_W`, 0);
    if (scope.production && scope.dhw) {
        // The productive NVP and its reclaimable heater load must use current
        // source samples together. Combining a fresh grid value with the slow
        // observer mirror mistakes a recent EHZ ramp for uncontrolled house
        // consumption and can erase both heater and waiting wallbox budgets.
        const outputIds = CFG.dp.myPvDhwOutputW || [];
        const outputsW = outputIds.map(id => freshDhwNumber(id, CFG.dataMaxAgeMs));
        if (outputIds.length !== 3 || outputIds.some(id => !id)
            || outputsW.some(watts => watts === null || !Number.isFinite(watts) || watts < 0))
            return zeroRealtimeTargets('Aktuelle EHZ-Phasenleistung fehlt, ist veraltet oder ungueltig');
        actualDhwW = Math.round(outputsW.reduce((sumW, watts) => sumW + watts, 0));
    }
    const actualHeatingW = readNumber(`${r}.Actual.MyPV_Heating_W`, 0);
    const actualWallboxW = CFG.dp.wallboxesKW.map((id, wb) => scope.production
        && wallboxIdleTelemetryIsolated(wb, now) ? 0 : Math.max(0, readNumber(id, 0) * 1000));
    const actualControlledW = scope.production
        ? (scope.dhw ? actualDhwW : 0)
            + actualWallboxW.reduce((sumW, valueW, wb) => sumW
                + (scope.wallboxes.includes(wb) ? valueW : 0), 0)
        : actualBatteryW + actualDhwW + actualHeatingW
            + actualWallboxW.reduce((sumW, valueW) => sumW + valueW, 0);
    const uncontrolledGridW = gridW - actualControlledW;
    // A battery that is not under EMS control may discharge while only the
    // legacy WB/DHW outputs are armed. Its verified AC discharge is not PV
    // available to those optional loads. External charging stays in the house
    // baseline and cannot be reclaimed. Missing optional telemetry introduces
    // no new output dependency, and DC/observer mirrors are not AC proof.
    const measuredExternalBatteryW = scope.production && typeof batteryMeasuredPowerW === 'function'
        ? batteryMeasuredPowerW() : null;
    const externalBatteryDischargeW = Number.isFinite(measuredExternalBatteryW)
        ? Math.min(0, measuredExternalBatteryW) : 0;
    const allocationGridErrorW = gridW - externalBatteryDischargeW - targetGridW;
    const requiredControlledW = Math.abs(allocationGridErrorW) <= deadbandW ? actualControlledW
        : targetGridW - uncontrolledGridW + externalBatteryDischargeW;

    const slowCycleMs = Math.max(2, readNumber(`${r}.Config.SlowControlCycle_s`, 5)) * 1000;
    const consumptionBudgetW = consumptionLimit.budgetW === null ? Infinity : consumptionLimit.budgetW;
    const groupConsumptionKey = consumptionLimit.groupNet ? JSON.stringify([consumptionLimit.active,
        consumptionLimit.snapshot?.netBudgetW, consumptionLimit.snapshot?.grossBudgetW,
        consumptionLimit.snapshot?.committedGroupW, consumptionLimit.snapshot?.devices]) : '';
    write(`${r}.Control.SlowCycleSeconds`, slowCycleMs / 1000);
    if (lastSlowUpdate === 0 || now - lastSlowUpdate >= slowCycleMs
        || [0, 1, 2].some(wb => getState(`${r}.Config.Wallbox${wb}PriceChargingEnabled`)?.val === true)
        || consumptionBudgetW !== lastConsumptionBudgetW || groupConsumptionKey !== lastGroupConsumptionKey) {
        updateSlowTargets(requiredControlledW, wallboxPlans, heatingPlan, consumptionBudgetW);
        lastSlowUpdate = now;
        lastConsumptionBudgetW = consumptionBudgetW;
        lastGroupConsumptionKey = groupConsumptionKey;
    }
    let allocatedSlowW = slowTargets.dhwW + slowTargets.heatingW
        + slowTargets.wallboxExpectedW.reduce((sumW, valueW) => sumW + valueW, 0);
    const soc = batteryHeadMode ? batteryProfile?.soc ?? null
        : readNumber(CFG.dp.batterySoc, readNumber(`${r}.Config.BatteryManualSoC_pct`, 50));
    const policyMinSoc = typeof batteryEffectiveMinimumSoc === 'function'
        ? batteryEffectiveMinimumSoc(now) : readNumber(`${r}.Config.BatteryMinSoC_pct`, 0);
    const policyMaxSoc = batteryOperatingMaximum(readNumber(`${r}.Config.BatteryMaxSoC_pct`, 100), now);
    const minSoc = batteryHeadMode && batteryProfile?.valid && Number.isFinite(policyMinSoc)
        ? Math.max(policyMinSoc, batteryProfile.deviceMinSoc) : policyMinSoc;
    const maxSoc = batteryHeadMode && batteryProfile?.valid && Number.isFinite(policyMaxSoc)
        ? Math.min(policyMaxSoc, batteryProfile.deviceMaxSoc) : policyMaxSoc;
    const maxChargeW = batteryHeadMode ? batteryProfile?.maxChargeW ?? 0
        : Math.max(0, readNumber(`${r}.Config.BatteryMaxCharge_W`, 2400));
    const maxDischargeW = batteryHeadMode ? batteryProfile?.maxDischargeW ?? 0
        : Math.max(0, readNumber(`${r}.Config.BatteryMaxDischarge_W`, 2400));
    const batteryPresent = !scope.production && Boolean(getState(`${r}.Devices.Battery.Present`)?.val)
        && (!batteryHeadMode || batteryProfile?.valid && batteryProfile.capacityValid)
        && Number.isFinite(minSoc) && minSoc >= 0 && minSoc < maxSoc && maxSoc <= 100;
    const evImportW = [0, 1, 2].reduce((sum, wb) => sum
        + readNumber(`${r}.Control.Wallbox${wb}PriceGridCharge_W`, 0), 0);
    const batteryPriceW = batteryPresent ? priceChargingAuthorization('Battery', batteryPlan, now).gridW : 0;
    const residualBatteryW = requiredControlledW - allocatedSlowW + evImportW;
    let batteryTargetW = batteryPresent ? Math.round(clamp(batteryPriceW > 0
        ? batteryPriceW + Math.max(0, residualBatteryW) : residualBatteryW,
        minSoc > 0 && soc > Math.max(minSoc, batteryPriceDischargeFloor(now)) ? -maxDischargeW : 0,
        soc < maxSoc ? maxChargeW : 0)) : 0;
    if (consumptionLimit.groupNet) {
        const selected = readNumber(`${r}.Control.SelectedWallbox`, -1);
        const fitted = gridGroupConstrainTargets(slowTargets, batteryTargetW,
            gridGroupAllocationOrder([0, 1, 2].filter(wb => wb === selected)), consumptionLimit);
        if (!fitted.valid) return zeroRealtimeTargets(fitted.reason);
        batteryTargetW = fitted.batteryTargetW;
        allocatedSlowW = slowTargets.dhwW + slowTargets.heatingW
            + slowTargets.wallboxExpectedW.reduce((sumW, valueW) => sumW + valueW, 0);
        gridGroupUpdateParallelPublication(slowTargets);
    }
    const predictedGridW = Math.round(uncontrolledGridW + allocatedSlowW + batteryTargetW);
    const remainingErrorW = predictedGridW - targetGridW;

    write(`${r}.Control.ActualGridPower_W`, Math.round(gridW));
    write(`${r}.Control.PredictedGridPower_W`, predictedGridW);
    write(`${r}.Control.Error_W`, Math.round(errorW));
    write(`${r}.Control.RemainingError_W`, Math.round(remainingErrorW));
    write(`${r}.Control.ProtectedGridImport_W`, Math.round(evImportW + batteryPriceW));
    write(`${r}.Control.BatteryPriceGridCharge_W`, Math.round(Math.min(batteryPriceW, Math.max(0, batteryTargetW))));
    write(`${r}.Control.PlanSlotTimestamp`, Math.max(Number(batteryPlan.timestamp) || 0, Number(dhwPlan.timestamp) || 0));
    write(`${r}.Control.Targets.Battery_W`, batteryTargetW);
    write(`${r}.Control.Targets.MyPV_DHW_W`, slowTargets.dhwW);
    write(`${r}.Control.Targets.MyPV_Heating_W`, slowTargets.heatingW);
    [0, 1, 2].forEach(wb => {
        write(`${r}.Control.Targets.Wallbox${wb}_W`, slowTargets.wallboxW[wb]);
        write(`${r}.Control.Targets.Wallbox${wb}_A`, slowTargets.wallboxA[wb]);
        publishRealtimeWallboxPhaseTarget(wb, slowTargets.wallboxPhases[wb]);
        write(`${r}.Vehicles.Wallbox${wb}.RecommendedPhases`, slowTargets.wallboxRecommendedPhases[wb]);
    });
    write(`${r}.Control.Targets.PVBoostRelease`, Boolean(boostPlan?.release) && predictedGridW <= deadbandW);
    write(`${r}.Control.Valid`, true);
    const diagnosticMode = nativeConfig.globalWriteEnabled === true
        && getState(`${r}.System.RealOutputsEnabled`)?.val === true ? 'PRODUKTIVFREIGABE' : 'SIMULATION';
    // Output drivers publish ownership in Control.Mode. A separate NVP label
    // avoids a synthetic discrete edge on every alternating controller tick.
    write(`${r}.Control.RegulatorMode`, diagnosticMode);
    write(`${r}.Control.Status`, Math.abs(remainingErrorW) <= deadbandW
        ? `${diagnosticMode}: Batterie 1 s / langsame Verbraucher ${slowCycleMs / 1000} s; NVP-Ziel erreichbar`
        : `${diagnosticMode}: Stellgrenzen erreicht, Restabweichung ${Math.round(remainingErrorW)} W`);
    write(`${r}.Control.LastUpdate`, now);
    if (desiredChangeW === 0) write(`${r}.Control.Status`, `${diagnosticMode}: innerhalb Totband (${Math.round(gridW)} W)`);
}

