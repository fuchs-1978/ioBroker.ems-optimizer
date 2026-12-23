'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

function harness(time = '2026-10-01T00:00:00Z') {
    const now = Date.parse(time), states = new Map();
    class Clock extends Date { constructor(...args) { super(...(args.length ? args : [now])); } static now() { return now; } }
    const put = (suffix, val) => states.set(`ems.0.${suffix}`, {val, ack: true, ts: now});
    const context = vm.createContext({Date: Clock, nativeConfig: {},
        getState: id => states.get(id), existsState: id => states.has(id),
        createState: (id, val) => { if (!states.has(id)) states.set(id, {val, ack: true, ts: now}); },
        setState: (id, val) => states.set(id, {val, ack: true, ts: now}), log() {}});
    for (const name of ['core', 'vehicles', 'planner']) vm.runInContext(fs.readFileSync(path.join(__dirname, `../lib/engine/${name}.js`), 'utf8')
        .replaceAll('__ADAPTER_ROOT__', 'ems.0'), context);
    const run = source => vm.runInContext(source, context);
    run('createStates()');
    return {now, run, put, context};
}
function slots(h, prices) {
    const start = Math.floor(h.now / 900000) * 900000;
    return prices.map((price, i) => ({timestamp: start + i * 900000, price, priceValid: price !== null,
        pvW: 0, baseW: 0, residualPvW: 0, dhwW: 0, heatW: 0, wbW: [0, 0, 0]}));
}
function vehicle(h, index = 0, energy = 1.84) {
    h.put(`Config.Wallbox${index}PriceChargingEnabled`, true);
    return {index, eligible: true, belowMinimum: false, mustCharge: false, effectivePriorityScore: 1 - index / 10,
        latestStartTimestamp: 0, priority: 1, socValid: true, priceRemainingKWh: energy,
        priceDeadlineTimestamp: h.now + 6 * 3600000, priceSessionId: `session-${index}`, priceSessionValid: true,
        phaseSwitchEnabled: false, maximumPhases: 1, maximumPowerW: 3680,
        minCurrent1pA: 6, maxCurrent1pA: 16, minCurrent3pA: 6, maxCurrent3pA: 16};
}
function evPlan(h, data, vehicles) {
    h.context.input = {data, vehicles,
        plans: [0, 1, 2].map(wb => data.map(slot => ({timestamp: slot.timestamp, valueW: slot.wbW[wb]}))),
        allocations: data.map(() => ({}))};
    const reports = h.run('addPriceWallboxPlan(input.data,input.plans,input.allocations,input.vehicles,0.9,Date.now())');
    return {...h.context.input, reports};
}
function batteryPlan(h, data, overrides = {}) {
    h.context.input = {data, targets: data.map(() => ({targetPct: 70})), options: {
        capacity: 10, initialSoc: 20, minSoc: 20, maxSoc: 100, reservePct: 0,
        maxCharge: 3000, maxDischarge: 3000, efficiency: 0.9, safety: 0.8,
        selfConsumption: true, now: h.now, ...overrides}};
    return h.run('buildPriceBatteryPlan(input.data,input.targets,input.options)');
}

test('EV waits for the cheapest later contiguous price block and requests only needed AC energy', () => {
    const h = harness(), data = slots(h, [30, 30, 8, 8, 20, 20]);
    const result = evPlan(h, data, [vehicle(h)]);
    assert.deepEqual(Array.from(result.plans[0], p => p.gridChargeW || 0), [0, 0, 3680, 3680, 0, 0]);
    assert.ok(Math.abs(result.plans[0].reduce((sum, p) => sum + (p.plannedGridEnergyKWh || 0), 0) - 1.84) < 1e-9);
    assert.equal(result.plans[0][2].priceSessionId, 'session-0');
    assert.equal(result.plans[0][2].priceLimitCt, 8);
});

test('EV PV demand coverage, missing prices and invalid session never authorize extra import', () => {
    for (const mode of ['pv', 'missing', 'session']) {
        const h = harness(), data = slots(h, mode === 'missing' ? [null, null, null, null] : [10, 10, 30, 30]);
        const car = vehicle(h);
        if (mode === 'pv') { data[2].wbW[0] = 3680; data[3].wbW[0] = 3680; }
        if (mode === 'session') car.priceSessionValid = false;
        const result = evPlan(h, data, [car]);
        assert.ok(result.plans[0].every(p => !p.gridChargeW), mode);
    }
});

test('EV scheduling preserves mandatory occupancy and assigns only one vehicle per slot', () => {
    const h = harness(), data = slots(h, [5, 5, 10, 10, 15, 15]);
    data[0].wbW[2] = 1380; data[1].wbW[2] = 1380;
    const result = evPlan(h, data, [vehicle(h, 0), vehicle(h, 1)]);
    assert.equal(result.plans[0][2].gridChargeW, 3680);
    assert.equal(result.plans[1][4].gridChargeW, 3680);
    assert.ok(result.data.every(slot => slot.wbW.filter(w => w > 0).length === 1));
});

test('EV manual no-SoC budget gets a bounded final charge and negative price cap is respected', () => {
    const h = harness(), data = slots(h, [-1, -1, -3, -3]);
    const car = {...vehicle(h, 0, 0.4), socValid: false};
    h.put('Config.Wallbox0PriceMax_ct_kWh', -2);
    const result = evPlan(h, data, [car]);
    assert.ok(!result.plans[0][0].gridChargeW);
    const charged = result.plans[0].filter(p => p.gridChargeW > 0);
    assert.equal(charged.length, 2);
    assert.ok(charged.every(p => p.gridChargeW >= 1380));
    assert.equal(charged[0].chargingMinutes, 15);
    assert.ok(charged[1].chargingMinutes < 15);
    assert.equal(charged[0].priceChargeUntil, charged[1].timestamp);
    assert.ok(Math.abs(charged.reduce((sum, p) => sum + p.plannedGridEnergyKWh, 0) - 0.4) < 1e-8);
    assert.ok(charged.every(p => p.priceChargeUntil <= p.timestamp + 900000));
});

test('EV current-quarter capacity counts only remaining minute, never elapsed fourteen minutes', () => {
    const h = harness('2026-10-01T00:14:00Z'), data = slots(h, [1, 1, 1, 20]);
    const result = evPlan(h, data, [vehicle(h, 0, 0.4)]);
    assert.ok(result.plans[0][0].plannedGridEnergyKWh <= 3.68 / 60 + 1e-8);
    assert.ok(result.plans[0][0].chargingMinutes <= 1);
    assert.ok(Math.abs(result.plans[0].reduce((sum, p) => sum + (p.plannedGridEnergyKWh || 0), 0) - 0.4) < 1e-8);
});

test('battery buys only its future household shortage in cheaper later preceding blocks, including losses', () => {
    const h = harness(), data = slots(h, [12, 12, 5, 5, 40, 40]);
    data[4].baseW = data[5].baseW = 1000;
    const result = batteryPlan(h, data);
    assert.equal(result.slots[0].gridChargeW, 0);
    assert.equal(result.slots[1].gridChargeW, 0);
    assert.ok(result.slots[2].gridChargeW > 0 && result.slots[3].gridChargeW > 0);
    assert.ok(Math.abs(result.report.gridKWh - 0.5 / (0.9 * 0.9)) < 1e-6);
    assert.ok(result.slots[4].valueW < 0 && result.slots[5].valueW < 0);
    assert.ok(result.report.unmetHouseholdKWh < 1e-6);
});

test('battery PV sufficient for subsequent demand produces no grid purchases despite cheaper night', () => {
    const h = harness(), data = slots(h, [5, 5, 5, 5, 35, 35, 40, 40]);
    data[4].pvW = data[5].pvW = data[4].residualPvW = data[5].residualPvW = 3000;
    data[6].baseW = data[7].baseW = 1000;
    const result = batteryPlan(h, data);
    assert.equal(result.report.gridKWh, 0);
    assert.ok(result.report.unmetHouseholdKWh < 1e-8);
});

test('battery losses, absent prices, price cap and absence of useful load block speculative purchases', () => {
    for (const mode of ['loss', 'missing', 'cap', 'no-load']) {
        const h = harness(), data = slots(h, mode === 'missing' ? [null, null, 40, 40] : [20, 20, 25, 25]);
        if (mode !== 'no-load') data[2].baseW = data[3].baseW = 1000;
        if (mode === 'cap') h.put('Config.BatteryPriceMax_ct_kWh', -2);
        assert.equal(batteryPlan(h, data).report.gridKWh, 0, mode);
    }
});

test('battery retains bought energy through cheaper intervening household slots for the costly demand', () => {
    const h = harness(), data = slots(h, [5, 5, 3, 3, 40, 40]);
    data[2].baseW = data[3].baseW = data[4].baseW = data[5].baseW = 1000;
    const result = batteryPlan(h, data);
    // Cheapest eligible block is 2/3; household there is intentionally bought
    // directly while charging, and retained energy supplies the later demand.
    assert.equal(result.slots[0].gridChargeW, 0);
    assert.ok(result.slots[2].valueW > 0);
    assert.ok(result.slots[3].dischargeFloorPct > 20);
    assert.ok(result.slots[4].valueW < 0);
    assert.ok(result.slots[5].dischargeFloorPct <= 20 + 1e-8);
});

test('battery cannot buy future energy for an earlier deficit or exceed partial-current-slot charge capacity', () => {
    const h = harness('2026-10-01T00:14:00Z'), data = slots(h, [40, 5, 5, 40, 40]);
    data[0].baseW = data[3].baseW = data[4].baseW = 1000;
    const result = batteryPlan(h, data);
    assert.equal(result.slots[0].gridChargeW, 0);
    assert.ok(result.slots[0].unmetUsefulKWh > 0);
    assert.ok(result.slots.every(p => p.gridChargeW <= 3000 + 1e-8 && p.socPct <= 100));
});


test('tiny final EV demand is one contiguous shortened charge rather than split pulses', () => {
    const h = harness(), data = slots(h, [10, 10, 20, 20]);
    const result = evPlan(h, data, [vehicle(h, 0, 0.1)]);
    const charged = result.plans[0].filter(point => point.gridChargeW > 0);
    assert.equal(charged.length, 1);
    assert.ok(Math.abs(charged[0].chargingMinutes - 0.1 / 1.38 * 60) < 1e-8);
    assert.ok(Math.abs(charged[0].plannedGridEnergyKWh - 0.1) < 1e-8);
});

test('battery never buys an unfilled extra reserve at a loss to serve a tiny future demand', () => {
    const h = harness(), data = slots(h, [22.41, 22.41, 28.89]);
    data[2].baseW = 800;
    const result = batteryPlan(h, data, {initialSoc: 20, minSoc: 15, reservePct: 10, efficiency: 0.92, maxCharge: 2400});
    const purchaseCost = result.slots.reduce((sum, point, i) => sum + point.plannedGridEnergyKWh * data[i].price, 0);
    assert.ok(purchaseCost <= 0.2 * 28.89, `${purchaseCost} exceeds displaced household cost`);
    assert.ok(result.slots.every(point => point.dischargeFloorPct <= point.targetSoCPct + 1e-6));
    assert.ok(result.slots[2].socPct <= 20.001, 'does not purchase the missing reserve to 25%');
});

test('battery PV stage targets remain effective in price mode', () => {
    const h = harness(), data = slots(h, [10, 10, 10, 10]);
    for (const slot of data) slot.pvW = slot.residualPvW = 10000;
    h.context.input = {data, targets: data.map(() => ({targetPct: 30})), options: {
        capacity: 10, initialSoc: 20, minSoc: 15, maxSoc: 100, reservePct: 0,
        maxCharge: 5000, maxDischarge: 3000, efficiency: 0.9, safety: 1, selfConsumption: true, now: h.now}};
    const result = h.run('buildPriceBatteryPlan(input.data,input.targets,input.options)');
    assert.ok(Math.abs(result.slots[3].socPct - 30) < 1e-8);
    assert.equal(result.report.gridKWh, 0);
});

test('Modul 3 with fixed energy price reserves constrained NT purchases for HT before ST', () => {
    const h = harness(), data = slots(h, [23.56, 23.56, 30.04, 30.04, 32.86, 32.86]);
    for (let i = 2; i < data.length; i++) data[i].baseW = 2000;
    const result = batteryPlan(h, data, {capacity: 15, initialSoc: 10, minSoc: 10,
        maxCharge: 2400, maxDischarge: 2400, efficiency: Math.sqrt(0.85)});
    const served = (from, to) => result.slots.slice(from, to).reduce((s, p) => s + Math.max(0, -p.valueW) * 0.25 / 1000, 0);
    assert.ok(served(4, 6) > 0.99, 'limited NT energy covers HT first');
    assert.ok(served(2, 4) < 0.03, 'ST cannot consume capacity required for HT');
    assert.ok(result.report.gridKWh <= 1.2 + 1e-6, '30-minute NT power limit');
    assert.ok(Math.max(...result.slots.map(p => p.socPct)) < 25, 'no blanket charge to 100%');
});

test('round-trip setting is used once and zero preserves legacy per-direction losses', () => {
    const h = harness();
    h.put('Config.BatteryEfficiency_pct', 92);
    assert.ok(Math.abs(h.run('batteryPlanningEfficiency() ** 2') - 0.92 ** 2) < 1e-10);
    h.put('Config.BatteryRoundTripEfficiency_pct', 85);
    assert.ok(Math.abs(h.run('batteryPlanningEfficiency() ** 2') - 0.85) < 1e-10);
});

test('grid SoC ceiling limits purchases while PV can charge above it and report keeps honest economics', () => {
    const h = harness(), data = slots(h, [23.56, 23.56, 32.86, 32.86]);
    data.forEach((slot, i) => { slot.gridLevel = i < 2 ? 'low' : 'high'; if (i >= 2) slot.baseW = 2400; });
    const result = batteryPlan(h, data, {capacity: 15, initialSoc: 10, minSoc: 10,
        gridMaxSoc: 15, maxCharge: 2400, maxDischarge: 2400, efficiency: Math.sqrt(.85)});
    assert.ok(Math.max(...result.slots.map(p => p.targetSoCPct)) <= 15.001);
    assert.ok(result.report.expectedSavingsEUR > 0);
    assert.ok(result.report.chargeWindows.length > 0);
    assert.ok(result.slots.some(p => p.energyReason === 'NT-Netzladung'));
    assert.ok(result.slots.some(p => p.energyReason === 'HT-Vermeidung'));
    const pv = slots(h, [23.56, 23.56, 32.86, 32.86]);
    pv[0].pvW = pv[0].residualPvW = pv[1].pvW = pv[1].residualPvW = 8000;
    const solar = batteryPlan(h, pv, {initialSoc: 10, minSoc: 10, gridMaxSoc: 15});
    assert.equal(solar.report.gridKWh, 0);
    assert.ok(solar.slots.some(p => p.socPct > 15 && p.energyReason === 'PV'));
    assert.ok(solar.report.reservedPvCapacityKWh > 0);
});

test('flat grid fees and unprofitable round-trip losses do not authorize arbitrary NT charging', () => {
    for (const prices of [[30.04, 30.04, 30.04, 30.04], [23.56, 23.56, 32.86, 32.86]]) {
        const h = harness(), data = slots(h, prices);
        data[2].baseW = data[3].baseW = 2000;
        const result = batteryPlan(h, data, {efficiency: Math.sqrt(.65)});
        assert.equal(result.report.gridKWh, 0);
        assert.equal(result.report.expectedSavingsEUR, 0);
        assert.equal(result.report.chargeWindows.length, 0);
    }
});

test('equal-price later NT window covers later demand without filling the battery in this NT window', () => {
    const h = harness(), data = slots(h, [23.56, 23.56, 30.04, 30.04, 30.04, 30.04, 23.56, 23.56, 32.86, 32.86]);
    data[8].baseW = data[9].baseW = 1000;
    const result = batteryPlan(h, data, {efficiency: Math.sqrt(.85)});
    assert.equal(result.slots[0].gridChargeW + result.slots[1].gridChargeW, 0);
    assert.ok(result.slots[6].gridChargeW + result.slots[7].gridChargeW > 0);
    assert.ok(result.report.unmetHouseholdKWh < 1e-6);
});


function wholePlan(h, price, pv, ...cars) {
    for (const name of ['Battery', 'MyPV_DHW', 'MyPV_Heating']) h.put(`Devices.${name}.Present`, false);
    h.context.cars = [0, 1, 2].map(index => ({...vehicle(h, index, 1), connected: false,
        release: false, eligible: false, socValid: false, energyRequiredKWh: 0,
        minimumSocPct: 0, targetSocPct: 80, socPct: 40, capacityKWh: 50,
        baseMinCurrent1pA: 6, baseMaxCurrent1pA: 16, baseMinCurrent3pA: 6, baseMaxCurrent3pA: 16,
        legacyRelease: 1, deadlineEnabled: false,
        manualMinimumCurrentA: 0, status: 'unavailable', ...cars.find(car => car.index === index)}));
    h.run('historyReady=true; updateVehicles=()=>{}; vehicleState=wb=>cars[wb]; localDateKey=d=>d.toISOString().slice(0,10)');
    const start = Math.floor(h.now / 900000) * 900000;
    h.context.planInput = {pv: price.map((_, i) => ({timestamp: start + i * 900000, valueW: pv[i] || 0})),
        house: price.map(() => ({valueW: 0})), prices: {total: price.map((value_ct_kWh, i) => ({value_ct_kWh, timestamp: start + i * 900000}))}};
    h.run('buildDevicePlan(planInput)');
    return [0, 1, 2].map(wb => JSON.parse(h.run(`getState('ems.0.Plan.Wallbox${wb}_48h_JSON').val`)));
}

test('whole planner caps no-SoC PV baseline to remaining per-session AC demand', () => {
    const h = harness();
    const car = {...vehicle(h, 0, 1), socValid: false, priceChargingEnabled: true,
        release: true, connected: true, energyRequiredKWh: 0};
    const plans = wholePlan(h, [10, 10, 10, 10], [5000, 5000, 5000, 5000], car);
    const totalAC = plans[0].reduce((sum, p) => sum + p.valueW * 0.25 / 1000, 0);
    assert.ok(Math.abs(totalAC - 1) < 0.001);
    assert.ok(plans[0].every(point => point.gridChargeW === 0));
});

test('whole planner does not count PV after the fixed session deadline then duplicate its energy with grid', () => {
    const h = harness();
    const car = {...vehicle(h, 0, 1.84), socValid: true, priceChargingEnabled: true,
        priceDeadlineTimestamp: h.now + 3600000, release: true, connected: true,
        energyRequiredKWh: 1.84 * 0.9};
    const plans = wholePlan(h, [10, 10, 20, 20, 40, 40, 40, 40], [0, 0, 0, 0, 5000, 5000, 5000, 5000], car);
    const totalAC = plans[0].reduce((sum, p) => sum + p.valueW * 0.25 / 1000, 0);
    assert.ok(Math.abs(totalAC - 1.84) < 0.001);
    assert.ok(plans[0].slice(4).every(point => point.valueW === 0));
});

function twoDayVehiclePlan({tomorrowSlots = 8, departure = false, minimum = false, measuredDemand} = {}) {
    const h = harness('2026-10-01T04:00:00Z'); // 06:00 in Germany, cheap upcoming night before tomorrow's sun.
    h.put('Config.PriceChargingHorizon_h', 24);
    const prices = Array(192).fill(30), pv = Array(192).fill(0);
    for (let i = 68; i < 80; i++) prices[i] = 5;
    pv[24] = 5000;
    for (let i = 112; i < 112 + tomorrowSlots; i++) pv[i] = 5000;
    const acDemand = minimum ? 7 / 0.9 : 4.6;
    const car = {...vehicle(h, 0, measuredDemand ?? acDemand), priceChargingEnabled: true,
        release: true, connected: true, energyRequiredKWh: acDemand * 0.9,
        priceDeadlineTimestamp: h.now + (departure ? 24 : 48) * 3600000,
        priceDeadlineMode: departure ? 'departure' : 'flexible',
        deadlineEnabled: departure, departureTimestamp: h.now + 24 * 3600000,
        ...(minimum ? {minimumSocPct: 20, targetSocPct: 80, socPct: 10, capacityKWh: 10,
            mustCharge: true, belowMinimum: true, legacyRelease: 2} : {})};
    const plans = wholePlan(h, prices, pv, car);
    const diagnostics = JSON.parse(h.run("getState('ems.0.Plan.PriceChargingDiagnostics_JSON').val"));
    const allocations = JSON.parse(h.run("getState('ems.0.Plan.Allocation_48h_JSON').val"));
    return {h, plans, diagnostics, allocations, acDemand};
}

test('flexible EV waits for tomorrow PV beyond the 24h purchase window and ignores an inactive departure', () => {
    const {h, plans, diagnostics, acDemand} = twoDayVehiclePlan();
    assert.ok(plans[0].slice(112).some(point => point.valueW > 0), 'tomorrow PV remains usable');
    assert.ok(plans[0].every(point => !point.gridChargeW), 'cheap night must not replace available PV');
    const totalAC = plans[0].reduce((sum, point) => sum + point.valueW / 4000, 0);
    assert.ok(Math.abs(totalAC - acDemand) < 0.001);
    const report = diagnostics.wallboxes[0];
    assert.equal(report.deadlineMode, 'flexible');
    assert.equal(report.pvDemandUntil, h.now + 48 * 3600000);
    assert.equal(report.gridPurchaseUntil, h.now + 24 * 3600000);
    assert.equal(report.reason, 'covered-by-pv-or-mandatory-plan');
});

test('flexible EV buys only the remainder after PV today and tomorrow without duplicating target energy', () => {
    const {plans, diagnostics, acDemand} = twoDayVehiclePlan({tomorrowSlots: 1});
    const report = diagnostics.wallboxes[0];
    assert.ok(Math.abs(report.baselineKWh - 1.84) < 1e-8);
    assert.ok(Math.abs(report.gridKWh - (acDemand - 1.84)) < 1e-8);
    assert.ok(plans[0].filter(point => point.gridChargeW > 0).every(point => point.priceLimitCt === 5));
    const totalAC = plans[0].reduce((sum, point) => sum + point.valueW / 4000, 0);
    assert.ok(Math.abs(totalAC - acDemand) < 0.001);
});

test('a real departure before tomorrow PV still requires the missing energy during the cheap night', () => {
    const {h, plans, diagnostics, acDemand} = twoDayVehiclePlan({departure: true});
    assert.ok(plans[0].slice(96).every(point => point.valueW === 0));
    assert.ok(plans[0].slice(68, 80).some(point => point.gridChargeW > 0));
    const report = diagnostics.wallboxes[0];
    assert.equal(report.deadlineMode, 'departure');
    assert.equal(report.pvDemandUntil, h.now + 24 * 3600000);
    assert.ok(Math.abs(report.gridKWh - (acDemand - 0.92)) < 1e-8);
    assert.ok(Math.abs(plans[0].reduce((sum, point) => sum + point.valueW / 4000, 0) - acDemand) < 0.001);
});

test('minimum SoC remains immediate mandatory charging although next-day PV covers the rest', () => {
    const {plans, allocations} = twoDayVehiclePlan({minimum: true, tomorrowSlots: 12});
    assert.ok(plans[0][0].valueW > 0, 'minimum SoC is restored immediately');
    const gridKWh = allocations.reduce((sum, slot) => sum + slot.wallboxGridW / 4000, 0);
    assert.ok(Math.abs(gridKWh - 1 / 0.9) < 1e-8, 'mandatory import ends at minimum SoC');
    assert.ok(plans[0].slice(112).some(point => point.valueW > 0));
    assert.ok(plans[0].every(point => !point.gridChargeW), 'no discretionary import in addition to minimum');
});

test('future PV baseline honors measured session demand when the latest raw SoC has not moved yet', () => {
    const {plans, h} = twoDayVehiclePlan({measuredDemand: 1.84});
    assert.ok(Math.abs(plans[0].reduce((sum, point) => sum + point.valueW / 4000, 0) - 1.84) < 0.001);
    assert.ok(plans[0].every(point => !point.gridChargeW));
    const status = JSON.parse(h.run("getState('ems.0.Plan.WallboxStatus_JSON').val"))[0];
    assert.equal(status.planningStatus, 'complete');
    assert.equal(status.remainingEnergyKWh, 0);
});


test('replanning retains existing energy for expensive unmet demand instead of cheap discharge and repurchase', () => {
    const h = harness(), data = slots(h, [5, 5, 5, 5, 40, 40]);
    for (const point of data) point.baseW = 1000;
    const result = batteryPlan(h, data, {initialSoc: 20 + 0.5 / 0.9 / 10 * 100, minSoc: 20, reservePct: 0});
    assert.ok(result.slots[0].dischargeFloorPct > 20);
    assert.ok(Math.abs(result.slots[0].valueW) < 1e-6, 'initial stored energy is retained for future expensive demand');
    assert.equal(result.slots[4].gridChargeW, 0);
    assert.ok(result.slots[4].valueW < 0 && result.slots[5].valueW < 0);
    assert.equal(result.report.gridKWh, 0, 'all expensive demand already covered by available initial storage');
});

test('readiness uses the cheap quarter first and buys only the missing energy in a dearer quarter', () => {
    const h = harness();
    h.context.nativeConfig.wb0CommissioningMaxA = 16;
    h.run("CFG.dp.par14a=''; CFG.dp.lpcState=''; CFG.dp.lpcLimit=''");
    h.put('Config.Wallbox0PriceMax_ct_kWh', 12);
    const data = slots(h, [38, 10, 24, 40, 1, 1]);
    const car = {...vehicle(h, 0, 9), socPct: 49, capacityKWh: 32.3, minimumSocPct: 53,
        deadlineEnabled: true, departureTimestamp: h.now + 3600000, priceDeadlineTimestamp: h.now + 3600000,
        readyBy: {reservePct: 30, minimumSocPct: 53, departureAt: h.now + 3600000, sessionId: 'session-0'}};
    const result = evPlan(h, data, [car]);
    const plan = result.plans[0];
    assert.equal(plan[0].gridChargeW ?? 0, 0);
    assert.equal(plan[1].priceLimitCt, 10);
    assert.equal(plan[1].plannedGridEnergyKWh, 0.92);
    assert.equal(plan[2].priceLimitCt, 24);
    assert.equal(plan[2].readinessPurchase, true);
    assert.ok(Math.abs(plan[2].plannedGridEnergyKWh - (32.3 * 0.04 / 0.9 - 0.92)) < 1e-8);
    assert.ok(plan.slice(4).every(point => !point.readyBy && !point.gridChargeW));
});

test('whole planner preserves immediate minimum with opt-in off, invalid prices, or impossible readiness', () => {
    for (const mode of ['off', 'missing', 'short', 'ready']) {
        const h = harness();
        h.run("CFG.dp.par14a=''; CFG.dp.lpcState=''; CFG.dp.lpcLimit=''");
        h.context.nativeConfig.wallboxMinimumSchedule = 'departure';
        h.context.nativeConfig.wb0MinimumSocByDepartureEnabled = mode !== 'off';
        h.context.nativeConfig.wb0DeadlineEnabled = true;
        h.context.nativeConfig.wb0CommissioningMaxA = mode === 'short' ? 6 : 16;
        h.put('Vehicles.Wallbox0.MobilityReserve_pct', 30);
        const departure = h.now + (mode === 'short' ? 900000 : 3600000);
        const car = {...vehicle(h, 0, 10), socValid: true, priceChargingEnabled: true,
            socPct: 49, capacityKWh: 32.3, minimumSocPct: 53, targetSocPct: 80, energyRequiredKWh: 10,
            deadlineEnabled: true, departureTimestamp: departure, priceDeadlineTimestamp: departure,
            release: true, connected: true, belowMinimum: true, mustCharge: true};
        const plan = wholePlan(h, [38, 10, mode === 'missing' ? null : 24, 40], [], car)[0];
        assert.equal(Boolean(plan[0].readyBy), mode === 'ready', mode);
        if (mode === 'ready') {
            assert.equal(plan[0].valueW, 0);
            assert.equal(plan[1].readinessPurchase, true);
        } else assert.ok(plan[0].valueW > 0 && !plan[0].priceOptimized, mode);
    }
});

test('a nearby departure does not turn the immediate reserve into a full-target charge', () => {
    const h = harness();
    h.run("CFG.dp.par14a=''; CFG.dp.lpcState=''; CFG.dp.lpcLimit=''");
    Object.assign(h.context.nativeConfig, {wallboxMinimumSchedule: 'departure', wb0MinimumSocByDepartureEnabled: true,
        wb0DeadlineEnabled: true, wb0CommissioningMaxA: 16});
    h.put('Config.Wallbox0PriceMax_ct_kWh', 5);
    h.put('Vehicles.Wallbox0.MobilityReserve_pct', 30);
    const departure = h.now + 3600000;
    const energyRequiredKWh = 32.3 * (80 - 29.5) / 100;
    const car = {...vehicle(h, 0, energyRequiredKWh / 0.9), socValid: true, priceChargingEnabled: true,
        socPct: 29.5, capacityKWh: 32.3, minimumSocPct: 31, targetSocPct: 80, energyRequiredKWh,
        deadlineEnabled: true, departureTimestamp: departure, priceDeadlineTimestamp: departure,
        latestStartTimestamp: h.now - 3600000,
        release: true, connected: true, belowMinimum: true, mustCharge: true};
    const plan = wholePlan(h, [38, 10, 24, 40], [], car)[0];
    const reserveKWh = 32.3 * 0.005 / 0.9;
    assert.ok(Math.abs(plan[0].valueW / 4000 - reserveKWh) < 0.001);
    assert.equal(plan[0].priceOptimized, false);
    assert.equal(plan[1].readinessPurchase, true);
    assert.ok(Math.abs(plan[1].plannedGridEnergyKWh - 32.3 * 0.01 / 0.9) < 1e-8);
    assert.ok(plan.slice(2).every(point => point.valueW === 0));
});

test('readiness buys only the minimum energy still missing after metered charging', () => {
    for (const [readinessSocPct, expectedGapPct] of [[51, 2], [53.01, 0]]) {
        const h = harness();
        h.run("CFG.dp.par14a=''; CFG.dp.lpcState=''; CFG.dp.lpcLimit=''");
        Object.assign(h.context.nativeConfig, {wallboxMinimumSchedule: 'departure', wb0MinimumSocByDepartureEnabled: true,
            wb0DeadlineEnabled: true, wb0CommissioningMaxA: 16});
        h.put('Config.Wallbox0PriceMax_ct_kWh', 5);
        h.put('Vehicles.Wallbox0.MobilityReserve_pct', 30);
        const departure = h.now + 3600000;
        const capacityKWh = 32.3;
        const meteredRemainingKWh = (80 - readinessSocPct) / 100 * capacityKWh / 0.9;
        const car = {...vehicle(h, 0, meteredRemainingKWh), socPct: 49, readinessSocPct,
            capacityKWh, minimumSocPct: 53, targetSocPct: 80, energyRequiredKWh: 0.31 * capacityKWh,
            priceChargingEnabled: true, deadlineEnabled: true,
            departureTimestamp: departure, priceDeadlineTimestamp: departure, release: true, connected: true};
        const plan = wholePlan(h, [38, 10, 24, 40], [], car)[0];
        const planned = plan.reduce((sum, point) => sum + point.plannedGridEnergyKWh, 0);
        assert.ok(plan[0].readyBy);
        assert.ok(Math.abs(planned - expectedGapPct / 100 * capacityKWh / 0.9) < 1e-8);
        assert.ok(plan.every((point, index) => point.gridChargeW === 0
            || index === 1 && point.readinessPurchase && point.priceDepartureAt === departure));
    }
});

test('earlier departure gets the shared price windows before the more flexible car', () => {
    for (const {prices, earlySlots, expectedEarly, expectedLate} of [
        {prices: [35, 10, 15, 20], earlySlots: 2, expectedEarly: 1, expectedLate: 2},
        {prices: [10, 20, 30, 40], earlySlots: 1, expectedEarly: 0, expectedLate: 1}
    ]) {
        const h = harness();
        h.run("CFG.dp.par14a=''; CFG.dp.lpcState=''; CFG.dp.lpcLimit=''");
        const cars = [0, 1].map(index => {
            Object.assign(h.context.nativeConfig, {
                [`wb${index}CommissioningMaxA`]: 16,
                wallboxMinimumSchedule: 'departure',
                [`wb${index}MinimumSocByDepartureEnabled`]: true,
                [`wb${index}DeadlineEnabled`]: true
            });
            h.put(`Vehicles.Wallbox${index}.MobilityReserve_pct`, 30);
            const departure = h.now + (index === 0 ? prices.length : earlySlots) * 900000;
            return {...vehicle(h, index, 0.92), release: true, connected: true,
                belowMinimum: true, mustCharge: true, priceChargingEnabled: true,
                socPct: 49, capacityKWh: 20.7, minimumSocPct: 53, targetSocPct: 53, energyRequiredKWh: 0.828,
                deadlineEnabled: true, departureTimestamp: departure, priceDeadlineTimestamp: departure};
        });
        const plans = wholePlan(h, prices, [], ...cars);
        for (const [wb, expected] of [[0, expectedLate], [1, expectedEarly]]) {
            assert.ok(plans[wb][0].readyBy, 'a feasible earlier departure must not fall back to immediate charging');
            const purchases = plans[wb].filter(point => point.gridChargeW > 0);
            assert.equal(purchases.length, 1);
            assert.equal(purchases[0], plans[wb][expected]);
            assert.equal(purchases[0].readinessPurchase, true);
            assert.ok(Math.abs(purchases[0].plannedGridEnergyKWh - 0.92) < 1e-8);
        }
    }
});

test('Modul 3 supplies shifted household load directly and buys only the shortage after forecast PV', () => {
    const h = harness();
    function night({solar = 0, initialSoc = 20, capW = 750, gridMaxSoc = 100, highLoad = 1500} = {}) {
        const data = slots(h, [5, 5, 5, 5, 45, 45, 45, 45]);
        for (const slot of data.slice(0, 4)) Object.assign(slot, {
            lowTariffDischargeBlocked: true, lowTariffChargeCapW: capW, pauseBattery: true, baseW: 6000});
        for (const slot of data.slice(4, 6)) slot.pvW = slot.residualPvW = solar;
        for (const slot of data.slice(6)) slot.baseW = highLoad;
        return batteryPlan(h, data, {initialSoc, gridMaxSoc});
    }
    const dark = night();
    assert.ok(dark.slots.slice(0, 4).every(p => p.dischargeW === 0 && p.gridChargeW <= 750));
    assert.ok(dark.report.gridKWh > 0.74 && dark.report.gridKWh <= 0.75, `bounded by the EV budget: ${dark.report.gridKWh} kWh`);
    assert.ok(dark.slots.slice(6).some(p => p.dischargeW > 0));
    assert.equal(night({solar: 3000}).report.gridKWh, 0, 'solar energy covers the later demand');
    assert.equal(night({capW: 0}).report.gridKWh, 0);
    assert.equal(night({initialSoc: 100}).report.gridKWh, 0);
    assert.ok(night({initialSoc: 100}).slots.slice(0, 4).every(p => p.socPct === 100 && p.dischargeW === 0));
    assert.equal(night({gridMaxSoc: 20}).report.gridKWh, 0);
    assert.equal(night({highLoad: 0}).report.gridKWh, 0, 'shifted night consumption is not later demand');
});

test('Monday EQV uses the later identical tariff evenly and starts higher when its energy requires it', () => {
    const h = harness('2026-11-28T10:45:00+01:00'), firstNight = Date.parse('2026-11-28T23:00:00+01:00');
    const sundayNight = firstNight + 24 * 3600000, monday = Date.parse('2026-11-30T06:00:00+01:00');
    const data = slots(h, Array(192).fill(30.04));
    for (const s of data) if ([firstNight, sundayNight].some(start => s.timestamp >= start && s.timestamp < start + 6 * 3600000))
        s.price = 23.56;
    h.put('Config.WallboxStartDelay_s', 300);
    h.context.nativeConfig.wb1CommissioningMaxA = 32;
    function calculate(prices, solarKWh = 0, socPct = 74) {
        const series = [0, 1, 2].map(() => prices.map(s => ({timestamp: s.timestamp, currentA: 0, phases: 1, valueW: 0})));
        const fresh = prices.map(slot => ({...slot, wbW: [0, 0, 0], baseW: 750}));
        if (solarKWh) {
            const i = fresh.findIndex(s => s.timestamp === sundayNight - 10 * 3600000);
            Object.assign(fresh[i], {pvW: 750 + 1380, wbW: [0, 1380, 0]});
            Object.assign(series[1][i], {valueW: 1380, phases: 1, currentA: 6});
        }
        const allocation = fresh.map(() => ({wallboxRequestedW: 0, wallboxW: 0, wallboxPvW: 0, wallboxGridW: 0}));
        const v = {index: 1, capacityKWh: 90, efficiency: 0.9, socPct, targetSocPct: 100, nominalVoltage: 230,
            minimumSocPct: 50, baseMaxCurrent1pA: 32, baseMaxCurrent3pA: 16, minCurrent1pA: 6, minCurrent3pA: 6,
            phaseSwitchEnabled: true, phaseControlMode: 'ems', maximumPhases: 3, maximumPowerW: 11000,
            bookedConnection: h.now - 3600000, datedTrip: {gridGoal: 100, at: monday, key: 'Monday'}};
        const result = h.context.addBookedTariffPlan(fresh, series, allocation, v, h.now, {valid: true, budgetW: null});
        assert.ok(result && Math.abs(result.gridKWh + solarKWh - (100 - socPct)) < 1e-5);
        return series[1].filter(p => p.bookedPurchase);
    }
    const normal = calculate(data);
    assert.equal(normal.length, 24);
    assert.ok(normal.every(p => p.timestamp >= sundayNight && p.priceChargeUntil <= sundayNight + 6 * 3600000));
    assert.ok(normal.every((p, i) => p.timestamp === sundayNight + i * 900000 && p.phases === 3
        && p.currentA === (i < 17 ? 6 : 7)));
    assert.ok(Math.abs(normal[0].chargingMinutes - 15) < 1e-8);
    assert.ok(normal.at(-1).priceChargeUntil > sundayNight + (6 * 60 - 3) * 60000);
    // At this capacity and efficiency 1 AC kWh adds one percentage point.
    const penultimate = normal.at(-2), final = normal.at(-1);
    assert.ok(Math.abs(penultimate.bookedTariff.gridCeilingSoc - penultimate.bookedTariff.ceilingSoc
        - final.plannedGridEnergyKWh) < 1e-7);
    assert.equal(final.bookedTariff.gridCeilingSoc, undefined);
    const higher = calculate(data, 0, 64);
    assert.equal(higher.length, 24);
    assert.ok(higher.every((p, i) => p.timestamp === sundayNight + i * 900000 && p.phases === 3
        && p.currentA === (i < 7 ? 8 : 9)));
    const small = calculate(data, 0, 97);
    assert.equal(small[0].timestamp, sundayNight + (5 * 60 + 15) * 60000);
    assert.ok(small.every(p => p.currentA === 6 && p.phases === 3));
    assert.ok(calculate(data, 0.345).every(p => p.timestamp >= sundayNight));
    const short = data.map(s => ({...s, price: s.timestamp >= sundayNight + 3600000 ? 30.04 : s.price}));
    const twoNights = calculate(short);
    assert.ok(twoNights.some(p => p.timestamp < sundayNight) && twoNights.some(p => p.timestamp >= sundayNight));
    assert.ok(twoNights.every(p => p.priceLimitCt === 23.56));
    const cheaperFirst = data.map(s => ({...s, price: s.timestamp >= sundayNight && s.price === 23.56 ? 24 : s.price}));
    assert.ok(calculate(cheaperFirst).every(p => p.timestamp < sundayNight));
    const end = monday - 900000;
    for (const gap of [0, 900000]) {
        const first = end - 1800000 - gap, second = end - 900000;
        const limited = data.map(s => ({...s, price: s.timestamp === first ? 20
            : s.timestamp === second ? (gap ? 20 : 23) : 35}));
        const pair = calculate(limited, 0, 97);
        assert.deepEqual(pair.map(p => p.timestamp), [first, second]);
        assert.equal(pair[0].bookedTariff.gridCeilingSoc, undefined, 'respect a tariff change or idle quarter');
    }
    Object.assign(h.context.nativeConfig, {wb1TaperEnabled: true, wb1Taper1DeltaPct: 5, wb1Taper1MaxA: 6,
        wb1Taper2DeltaPct: 2, wb1Taper2MaxA: 6});
    const tapered = calculate(data);
    assert.ok(tapered.some(p => p.currentA === 7));
    assert.ok(tapered.filter(p => p.currentA > 6).every(p =>
        (p.bookedTariff.gridCeilingSoc ?? p.bookedTariff.ceilingSoc) <= 95.000001));
    assert.equal(tapered.at(-1).currentA, 6);
});

test('NT storage spreads previously authorized energy below the total site peak without changing price or later service', () => {
    const h = harness();
    const data = slots(h, [20, 20, 20, 20, 20, 20, 20, 20, 50, 50]);
    for (const [i, s] of data.entries()) {
        s.baseW = 800;
        if (i < 8) Object.assign(s, {gridLevel: 'low', lowTariffDischargeBlocked: true, lowTariffChargeCapW: 2400});
        if (i === 5 || i === 6) s.wbW[1] = 3000;
        if (i === 4) s.dhwW = 1500;
        if (i >= 8) s.baseW = 2000;
    }
    const options = {capacity: 10, initialSoc: 30, minSoc: 20, maxSoc: 100, gridMaxSoc: 100,
        reservePct: 0, maxCharge: 2400, maxDischarge: 2400, efficiency: 0.9, safety: 0.8,
        selfConsumption: true, now: h.now};
    const targets = data.map(() => ({targetPct: 70}));
    const orders = [{index: 5, releaseIndex: 8, powerW: 2400}, {index: 6, releaseIndex: 8, powerW: 2400}];
    const before = h.context.priceBatterySimulation(data, targets, options, orders);
    const plan = h.context.smoothNightBatteryPurchases(data, targets, options, orders, before, 0.5, Infinity);
    assert.equal(plan.windows.length, 1);
    assert.ok(plan.windows[0].beforePeakW > plan.windows[0].afterPeakW + 1000, JSON.stringify(plan.windows));
    assert.equal(plan.simulation[0].gridChargeW, before[0].gridChargeW, 'current quarter is not rewritten');
    assert.ok(plan.simulation.slice(1, 8).every(p => p.gridChargeW <= 2400));
    const sum = result => result.reduce((a, x) => a + x.plannedGridEnergyKWh, 0);
    assert.ok(Math.abs(sum(before) - sum(plan.simulation)) < 1e-6);
    assert.ok(Math.abs(plan.simulation[7].energy - before[7].energy) < 1e-6);
    assert.ok(plan.simulation.slice(8).every((p, i) => Math.abs(p.unmetUsefulKWh - before[8 + i].unmetUsefulKWh) < 1e-6));
    assert.ok(plan.purchases.every(o => o.releaseIndex === 8 && o.index > 0 && o.index < 8));
    // With no same-price opportunity, no battery purchase is moved.
    const unavailable = data.map((s, i) => ({...s, price: i === 5 || i === 6 ? s.price : s.price + i + 1}));
    const original = h.context.priceBatterySimulation(unavailable, targets, options, orders);
    assert.equal(h.context.smoothNightBatteryPurchases(unavailable, targets, options, orders, original, 0.5, Infinity).windows.length, 0);
});

test('live NT storage reduction has a bounded replay proof and never borrows future energy or reserve', () => {
    const h = harness();
    const data = slots(h, [20, 20, 20, 20, 50, 50]);
    for (const [i, s] of data.entries()) {
        s.baseW = i < 4 ? 1000 : 2000;
        if (i < 4) Object.assign(s, {gridLevel: 'low', lowTariffDischargeBlocked: true, lowTariffChargeCapW: 2400});
    }
    const options = {capacity: 10, initialSoc: 30, minSoc: 20, maxSoc: 100, gridMaxSoc: 100,
        reservePct: 0, maxCharge: 2400, maxDischarge: 2400, efficiency: 0.9, safety: 0.8,
        selfConsumption: true, now: h.now};
    const targets = data.map(() => ({targetPct: 70}));
    const orders = [1500, 1000, 1000, 1000].map((powerW, index) => ({index, powerW, releaseIndex: 4}));
    const before = h.context.priceBatterySimulation(data, targets, options, orders);
    const proof = h.context.nightBatteryLiveFlex(data, targets, options, orders, before);
    assert.ok(proof, JSON.stringify(proof));
    assert.equal(proof.targetW, 2500);
    assert.ok(proof.maxReductionW > 0 && proof.maxReductionW <= 1300);
    assert.equal(proof.until, h.now + 900000);
    const saturated = data.map(s => ({...s, lowTariffChargeCapW: 1000}));
    assert.equal(h.context.nightBatteryLiveFlex(saturated, targets, options, orders,
        h.context.priceBatterySimulation(saturated, targets, options, orders)), null);
    const earlier = orders.map(o => ({...o, releaseIndex: 2}));
    assert.equal(h.context.nightBatteryLiveFlex(data, targets, options, earlier,
        h.context.priceBatterySimulation(data, targets, options, earlier)), null);
});

test('NT diagnostic weights remaining quarters and keeps unlike tariff windows separate', () => {
    const h = harness();
    assert.equal(h.context.getState('ems.0.Plan.NightPeakDiagnostics_JSON').val, '{}',
        'startup publishes only the empty diagnostic before a plan is calculated');
    const data = slots(h, [20, 20, 40, 20]);
    data.forEach((s, i) => s.gridLevel = i === 2 ? 'standard' : 'low');
    const grid = data.map((s, i) => ({timestamp: s.timestamp, valueW: [4000, 3000, 2000, 1000][i]}));
    const windows = h.context.nightPeakDiagnostics(data, grid, h.now + 450000);
    assert.equal(windows.length, 2);
    assert.equal(windows[0].hours, 0.375);
    assert.equal(windows[0].meanW, 3333);
    assert.equal(windows[0].excessPct, 20);
    assert.equal(windows[0].withinSoftTarget, false);
    assert.equal(windows[1].withinSoftTarget, true);
});
