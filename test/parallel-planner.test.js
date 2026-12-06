'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

function fixture(config = {}, minute = 0, start = Date.parse('2026-10-08T10:00:00Z')) {
    const now = start + minute * 60000;
    const states = new Map();
    const put = (id, val) => states.set(id, {val, ts: now, ack: true});
    class Clock extends Date {
        constructor(...args) { super(...(args.length ? args : [now])); }
        static now() { return now; }
    }
    const context = vm.createContext({vehicleSocEstimator: require('../lib/vehicle-soc-estimator'),
        normalizeWallboxPowerKW: require('../lib/wallbox-measurement').normalizeWallboxPowerKW,
        gridConstraints: require('../lib/grid-constraints'), batteryOperatingWindow: require('../lib/battery-operating-window'),
        wallboxAllocationPolicy: require('../lib/wallbox-allocation'), nativeConfig: {wallboxParallelChargingEnabled: true,
        wb0PhaseControlMode: 'ems', wb1PhaseControlMode: 'ems', wb2PhaseControlMode: 'ems', ...config},
    Date: Clock, getState: id => states.get(id), existsState: id => states.has(id),
    createState: (id, val) => { if (!states.has(id)) put(id, val); }, setState: put, log() {}});
    for (const name of ['core', 'prices', 'history', 'forecast', 'vehicles', 'energy-coordination', 'planner', 'config-mapping']) {
        vm.runInContext(fs.readFileSync(path.join(__dirname, `../lib/engine/${name}.js`), 'utf8')
            .replaceAll('__ADAPTER_ROOT__', 'ems.0').replace(/__([A-Z0-9_]+)__/g, (_, key) => key), context);
    }
    const run = source => vm.runInContext(source, context);
    run('createStates(); historyReady=true');
    // The old static protection sources are configured even in this sandbox.
    put('DP_PAR14A', false); put('DP_LPC_STATE', 'unlimitedControlled'); put('DP_LPC_LIMIT', 4200);
    const ids = run('[CFG.dp.par14a,CFG.dp.lpcState,CFG.dp.lpcLimit]');
    put(ids[0], false); put(ids[1], 'unlimitedControlled'); put(ids[2], 4200);
    for (const name of ['Battery', 'MyPV_DHW', 'MyPV_Heating', 'HeatPump']) put(`ems.0.Devices.${name}.Present`, false);
    for (const wb of [0, 1, 2]) put(`ems.0.Devices.Wallbox${wb}.Present`, false);
    put('ems.0.Config.DHWDailyDemand_kWh', 0); put('ems.0.Config.DHWStandingLoss_kWh_day', 0);
    put('ems.0.Config.DHWForecastReserve_kWh', 0);
    put('ems.0.Config.WallboxParallelChargingEnabled', config.wallboxParallelChargingEnabled !== false);
    const series = name => JSON.parse(states.get(`ems.0.Plan.${name}_48h_JSON`).val);
    const plan = ({pvW = 0, houseW = 0, slots = 4, price = 30} = {}) => {
        const start = Math.floor(now / 900000) * 900000;
        const pick = (value, i) => Array.isArray(value) ? value[i] : value;
        context.data = {pv: Array.from({length: slots}, (_, i) => ({timestamp: start + i * 900000, valueW: pick(pvW, i)})),
            house: Array.from({length: slots}, (_, i) => ({timestamp: start + i * 900000, valueW: pick(houseW, i)})),
            prices: {total: Array.from({length: slots}, (_, i) => ({value_ct_kWh: pick(price, i)}))}};
        run('buildDevicePlan(data)');
        return {cars: [0, 1, 2].map(wb => series(`Wallbox${wb}`)), allocation: series('Allocation'), grid: series('GridPower')};
    };
    return {now, put, run, states, plan, series};
}

function car(h, wb, {soc = 40, minimum = 70, target = 90, maxA = 32,
    capacity = 50, phases = 1, priority = false, manualA = 0, connected = true} = {}) {
    h.put(`ems.0.Devices.Wallbox${wb}.Present`, true);
    const ids = h.run(`[CFG.dp.wallboxCar[${wb}],CFG.dp.wallboxSoc[${wb}],CFG.dp.wallboxMinSoc[${wb}],
        CFG.dp.wallboxSocTarget[${wb}],CFG.dp.wallboxAllow[${wb}],CFG.dp.wallboxSocRelease[${wb}],
        CFG.dp.wallboxManualMinCurrent[${wb}]]`);
    [connected ? 2 : 1, soc, minimum, target, true, soc < minimum ? 2 : 1, manualA].forEach((value, i) => h.put(ids[i], value));
    h.put(`ems.0.Config.Wallbox${wb}VehicleCapacity_kWh`, capacity);
    h.put(`ems.0.Config.Wallbox${wb}MaxPower_W`, maxA * 230 * phases);
    for (const p of [1, 3]) {
        h.put(`ems.0.Vehicles.Wallbox${wb}.MinCurrent${p}P_A`, 6);
        h.put(`ems.0.Vehicles.Wallbox${wb}.MaxCurrent${p}P_A`, maxA);
    }
    h.put(`ems.0.Vehicles.Wallbox${wb}.MaximumPhases`, phases);
    h.put(`ems.0.Vehicles.Wallbox${wb}.PhaseSwitchEnabled`, phases === 3);
    if (priority) { h.put(h.run('CFG.dp.wallboxPriority'), wb); }
}

function balance(result, pvW, houseW = 0) {
    for (let i = 0; i < result.grid.length; i++) {
        const pv = Array.isArray(pvW) ? pvW[i] : pvW;
        const house = Array.isArray(houseW) ? houseW[i] : houseW;
        const a = result.allocation[i];
        assert.equal(result.grid[i].valueW, Math.round(house) + Math.round(a.dhwW) + Math.round(a.heatingW)
            + result.cars.reduce((sum, series) => sum + series[i].valueW, 0) + Math.round(a.batteryW) - Math.round(pv));
    }
}

function battery(h, soc, capacity = 5.02) {
    h.put('ems.0.Devices.Battery.Present', true);
    h.put(h.run('CFG.dp.batterySoc'), soc);
    h.put('ems.0.Config.BatteryCapacity_kWh', capacity);
    h.put('ems.0.Config.BatteryEfficiency_pct', 100);
    h.put('ems.0.Config.BatteryMinSoC_pct', 10);
    h.put('ems.0.Config.BatteryMaxCharge_W', 2400);
    h.put('ems.0.Config.WallboxStartReserve_W', 150);
}

const coordinatedBattery = {batteryPvPriorityEnabled: true, batteryWallboxHalfStepEnabled: true};

function headroomFixture(soc, config = {}, minute = 0, start) {
    const h = fixture({...coordinatedBattery, batteryPresent: true, batteryDispatchMode: 'sunenergy-heads',
        wb0ControlEnabled: true, wb0CommissioningMaxA: 32, ...config}, minute, start);
    battery(h, soc, 15.06);
    h.run(`function batteryHeadsMode() { return true; }
        function batteryPlanningProfile() { return {valid:true, capacityValid:true, capacityKWh:15.06,
            soc:${soc}, deviceMinSoc:20, deviceMaxSoc:100, maxChargeW:2400, maxDischargeW:2400}; }`);
    h.put('ems.0.Config.BatteryRoundTripEfficiency_pct', 0);
    for (const stage of ['Morning', 'Afternoon', 'Late']) h.put(`ems.0.Config.Battery${stage}TargetSoC_pct`, 100);
    car(h, 0, {soc: 54, minimum: 50, target: 90, capacity: 32});
    return h;
}

function morningEqvPlan({spill = true, minutesIntoGap = null, configure} = {}) {
    // Forecast from 24 November, 07:47 CET. The first interval starts at 10:00.
    const pvW = [3716, 3761, 3990, 3925, 4220, 4641, 4843, 4651, 4651, 4651, 4651, 3874, 3874];
    const houseW = [880, 809, 879, 777, 820, 813, 1423, 1084, 1219, 1499, 1294, 913, 860];
    if (!spill) {
        // Keep 13, 13, 14 and 16 A of car demand but use up the four export remainders.
        [121, 158, 180, 148].forEach((watts, i) => { houseW[i + 2] += watts; });
        // There is ample surplus at the *next* target. It cannot fund the morning minimum.
        pvW.push(...Array(10).fill(3874), ...Array(4).fill(1100));
        houseW.push(...Array(10).fill(809), ...Array(4).fill(850));
    }
    const efficiency = Math.sqrt(0.85);
    const gapChargeW = 1958.1858187433247;
    const whToTarget = minutesIntoGap === null ? (1456 + gapChargeW) / 4 : gapChargeW * (15 - minutesIntoGap) / 60;
    const startSoc = 70 - whToTarget * efficiency / 15060 * 100;
    const start = Date.parse('2026-11-24T10:00:00+01:00');
    if (minutesIntoGap !== null) { pvW.shift(); houseW.shift(); }
    const h = headroomFixture(startSoc, {wb1ControlEnabled: true, wb1CommissioningMaxA: 32,
        wb1DeadlineEnabled: true, wb1PhaseModeId: 'test.eqv.phaseMode'}, minutesIntoGap ?? 0,
        minutesIntoGap === null ? start : start + 900000);
    h.put('ems.0.Devices.Wallbox0.Present', false);
    car(h, 1, {soc: 53, minimum: 50, target: 90, capacity: 90, phases: 3});
    h.put('ems.0.Vehicles.Wallbox1.DepartureTime', '');
    h.put('test.eqv.phaseMode', 1);
    h.put('ems.0.Config.Wallbox1MaxPower_W', 11000);
    h.put('ems.0.Vehicles.Wallbox1.MaxCurrent3P_A', 16);
    h.put('ems.0.Config.BatteryMorningTargetSoC_pct', 70);
    h.put('ems.0.Config.BatteryAfternoonTargetSoC_pct', 90);
    h.put('ems.0.Config.BatteryRoundTripEfficiency_pct', 85);
    if (configure) configure(h);
    const result = h.plan({pvW, houseW, slots: pvW.length});
    balance(result, pvW, houseW);
    return {h, ...result};
}

test('the EQV keeps 6 A at 10:15 and repays the 70% stage from later same-morning export', () => {
    const {h, cars, allocation, grid} = morningEqvPlan();
    assert.deepEqual(cars[1].slice(0, 6).map(p => p.currentA), [7, 6, 13, 13, 14, 16]);
    assert.equal(cars[1][0].pvHeadroom.baseA, 6);
    assert.equal(cars[1][1].chargingMinutes, 15);
    assert.equal(allocation[1].wallboxW, 1380);
    assert.equal(allocation[1].wallboxPvAvailableW, 1380);
    assert.equal(allocation[1].batteryW, 1572);
    assert.ok(grid.slice(0, 6).every(p => p.valueW === 0));
    assert.deepEqual(allocation.slice(2, 6).map(p => p.pvHeadroomBatteryW), [121, 158, 180, 148]);
    const displacedWh = (allocation[0].pvHeadroomWallboxW + allocation[1].pvHeadroomWallboxW) / 4;
    assert.ok(Math.abs(displacedWh - 151.75) < 1e-6);
    assert.ok(h.series('BatterySoC')[1].value_pct < 70);
    assert.equal(h.series('BatterySoC')[5].value_pct, 70);
    assert.equal(h.series('BatteryStage')[5].target_pct, 70);
    assert.ok(h.series('BatteryStage')[6].target_pct > 70);
    assert.ok(allocation.slice(0, 6).every(p => p.batteryW >= 0 && p.batteryW <= 2400
        && p.batteryGridChargeW === 0 && p.wallboxGridW === 0 && p.rawGridW <= 1e-7));
});

test('the EQV gap stays when the displaced charge cannot be repaid before the storage stage changes', () => {
    const {h, cars, allocation} = morningEqvPlan({spill: false});
    assert.equal(cars[1][1].currentA, 0);
    assert.ok(allocation[1].batteryW >= 1958);
    assert.equal(h.series('BatteryStage')[1].target_pct, 70);
    assert.equal(h.series('BatterySoC')[1].value_pct, 70.3);
    assert.ok(allocation[1].batteryStageSurplusPvW > 0, 'unused PV is still available to storage after the stage');
    const laterRecoveredWh = allocation.slice(6).reduce((sum, p) => sum + (p.pvHeadroomBatteryW || 0) / 4, 0);
    assert.ok(laterRecoveredWh > 97, 'sufficient export is available only after the morning deadline');
});

test('a mid-quarter rebuild only continues an owned, freshly metered EQV for the remaining minutes', () => {
    for (const feedback of ['fresh', 'stale', 'unowned']) {
        const {cars, allocation} = morningEqvPlan({minutesIntoGap: 5, configure: h => {
            h.run(fs.readFileSync(path.join(__dirname, '../lib/engine/dhw-controller.js'), 'utf8'));
            h.put('ems.0.Devices.Wallbox1.OutputOwned', feedback !== 'unowned');
            const meter = h.run('CFG.dp.wallboxesKW[1]');
            h.put(meter, 1.32);
            if (feedback === 'stale') h.states.get(meter).ts = h.now - 60000;
        }});
        const expectedMinutes = feedback === 'fresh' ? 10 : 0;
        assert.equal(cars[1][0].chargingMinutes, expectedMinutes, feedback);
        assert.equal(cars[1][0].currentA, expectedMinutes ? 6 : 0, feedback);
        if (expectedMinutes) {
            assert.equal(allocation[0].gridW, 0);
            const recoveredWh = allocation.slice(1, 5).reduce((sum, p) => sum + (p.pvHeadroomBatteryW || 0) / 4, 0);
            assert.ok(Math.abs(recoveredWh - allocation[0].pvHeadroomWallboxW * 10 / 60) < 1e-6);
        }
    }
});

test('full storage spill funds an earlier minimum-current EV start without battery discharge', () => {
    const pvW = [1871, 846, 758, 0];
    const initialSoc = 100 - 1522 * 0.25 / 15060 * 100;
    const h = headroomFixture(initialSoc);
    const r = h.plan({pvW, slots: pvW.length});
    assert.equal(r.cars[0][0].currentA, 6);
    assert.equal(r.cars[0][0].valueW, 1380);
    assert.equal(r.allocation[0].batteryW, 491);
    assert.equal(r.allocation[0].pvHeadroomStartW, 1380);
    assert.ok(r.allocation.every(a => a.batteryW >= 0 && a.batteryGridChargeW === 0 && a.wallboxGridW === 0));
    assert.ok(Math.abs(r.allocation.reduce((sum, a) => sum + (a.pvHeadroomBatteryW || 0), 0) - 1031) < 1e-6);
    assert.ok(Math.abs(r.allocation.reduce((sum, a) => sum + Math.max(0, -a.rawGridW) * 0.25, 0) - 143.25) < 1e-6);
    assert.equal(h.series('BatterySoC').at(-1).value_pct, 100);
    balance(r, pvW);
});

test('an idle EV stays idle without enough later spill or with an active hard limit', () => {
    for (const [pvW, config, limited] of [[[1871, 100, 0], {}], [[1871, 846, 758, 0], {wb0CommissioningMaxA: 5}],
        [[1871, 846, 758, 0], {}, true]]) {
        const h = headroomFixture(100 - 1522 * 0.25 / 15060 * 100, config);
        if (limited) h.put(h.run('CFG.dp.lpcState'), 'limited');
        const r = h.plan({pvW, slots: pvW.length});
        assert.equal(r.cars[0][0].valueW, 0);
        assert.equal(r.allocation[0].pvHeadroomStartW, undefined);
        balance(r, pvW);
    }
});

test('late full-battery spill repays an earlier running EV step exactly, including its short first increment', () => {
    const pvW = [...Array(10).fill(4000), 993, 1036.5, 1115, 0];
    const h = headroomFixture(100 - (2390 * 10 + 980) * 0.25 / 15060 * 100);
    const result = h.plan({pvW, slots: pvW.length});
    const carPlan = result.cars[0], allocations = result.allocation;
    const carWh = allocations.reduce((sum, a) => sum + (a.pvHeadroomWallboxW || 0) / 4, 0);
    const recoveredWh = allocations.reduce((sum, a) => sum + (a.pvHeadroomBatteryW || 0) / 4, 0);
    assert.ok(Math.abs(carWh - 541.125) < 1e-6);
    assert.ok(Math.abs(recoveredWh - carWh) < 1e-6);
    assert.ok(carPlan.slice(0, 10).every(p => p.currentA === 8 && p.pvHeadroom.baseA === 7 && p.chargingMinutes === 15));
    assert.ok(carPlan[0].pvHeadroom.from > carPlan[0].timestamp);
    assert.ok(carPlan.slice(1, 10).every(p => p.pvHeadroom.from === p.timestamp));
    assert.ok(carPlan.slice(10).every(p => p.currentA === 0));
    assert.ok(allocations.every(a => Math.abs(a.rawGridW) < 1e-6 && a.batteryW <= 2400));
    assert.equal(h.series('BatterySoC').at(-1).value_pct, 100);
    balance(result, pvW);
    h.run(fs.readFileSync(path.join(__dirname, '../lib/engine/realtime.js'), 'utf8'));
    const from = carPlan[0].pvHeadroom.from;
    assert.equal(h.run(`currentPlanItem('Wallbox0', ${from - 1}).valueW`), 1610);
    assert.equal(h.run(`currentPlanItem('Wallbox0', ${from}).valueW`), 1840);
});

test('the 15:30 spill left by fourteen 1 A increments funds a second step, including its partial quarter', () => {
    // Afternoon PV left after the house load. The original battery trajectory
    // could still accept 35.64 W in the first quarter before reaching 100%.
    const tail = [1054.5, 993, 1036.5, 1115], baselineTailW = 35.64;
    const pvW = [...Array(14).fill(4000), ...tail];
    const initialSoc = 100 - (14 * 2390 + baselineTailW) * 0.25 / 15060 * 100;
    const plan = maxA => {
        const h = headroomFixture(initialSoc, {wb0CommissioningMaxA: maxA});
        const result = h.plan({pvW, slots: pvW.length});
        balance(result, pvW);
        return {h, ...result};
    };
    const limited = plan(8);
    assert.ok(Math.abs(limited.allocation.at(-1).rawGridW + 943.36) < 1e-6);
    assert.ok(limited.cars[0].every(p => p.currentA <= 8));

    const {h, allocation, cars} = plan(32);
    const extraWh = allocation.reduce((sum, a) => sum + (a.pvHeadroomWallboxW || 0) * 0.25, 0);
    const storedWh = allocation.reduce((sum, a) => sum + (a.pvHeadroomBatteryW || 0) * 0.25, 0);
    assert.ok(Math.abs(extraWh - 805 - 943.36 * 0.25) < 1e-6);
    assert.ok(Math.abs(storedWh - extraWh) < 1e-6);
    assert.ok(allocation.every(a => Math.abs(a.rawGridW) < 1e-6));
    assert.ok(allocation.slice(0, 14).every(a => a.batteryW >= 1200));
    assert.equal(allocation.at(-1).batteryW, 1115);
    assert.equal(h.series('BatterySoC').at(-1).value_pct, 100);
    const raised = cars[0].filter(p => p.currentA === 9);
    assert.equal(raised.length, 5);
    assert.ok(raised.every(p => p.pvHeadroom.baseA === 7 && p.chargingMinutes === 15));
    assert.ok(raised.slice(1).every(p => p.pvHeadroom.from === p.timestamp));
    const from = raised[0].pvHeadroom.from;
    assert.ok(from > raised[0].timestamp && from < raised[0].timestamp + 900000);
    h.run(fs.readFileSync(path.join(__dirname, '../lib/engine/realtime.js'), 'utf8'));
    assert.equal(h.run(`currentPlanItem('Wallbox0', ${from - 1}).currentA`), 8);
    assert.equal(h.run(`currentPlanItem('Wallbox0', ${from}).currentA`), 9);
    assert.ok(cars[0].slice(14).every(p => p.currentA === 0));
});

test('additional ampere steps share one vehicle energy budget and preserve minimum battery charging power', () => {
    const pvW = [...Array(10).fill(3000), ...Array(6).fill(1100)];
    const run = capacity => {
        const h = headroomFixture(100 - 1620 * 2.5 / 15060 * 100);
        car(h, 0, {soc: 70, minimum: 50, target: 90, capacity});
        const result = h.plan({pvW, slots: pvW.length});
        balance(result, pvW);
        return result;
    };
    const ample = run(50);
    assert.ok(ample.cars[0].slice(0, 10).every(p => p.currentA === 7));
    assert.ok(ample.allocation.slice(0, 10).every(a => a.batteryW === 1390));
    assert.ok(ample.allocation.some(a => a.rawGridW < -1), 'a second step would breach the 1200 W floor');
    const limited = run(16);
    const kWh = limited.allocation.reduce((sum, a) => sum + a.wallboxW * 0.25 * 0.9 / 1000, 0);
    assert.ok(Math.abs(kWh - 3.2) < 1e-6, 'recoverable PV cannot expand the target SoC');
});

test('headroom requires recoverable future PV, ongoing flexible demand and current-limit clearance', () => {
    for (const condition of ['no spill', 'intervening deficit', 'commissioning cap', 'target reached', 'grid limit']) {
        const h = headroomFixture(condition === 'intervening deficit' ? 91 : 94,
            condition === 'commissioning cap' ? {wb0CommissioningMaxA: 7} : {});
        if (condition === 'target reached') car(h, 0, {soc: 89.5, target: 90, minimum: 50, capacity: 32});
        if (condition === 'grid limit') h.put(h.run('CFG.dp.lpcState'), 'limited');
        const pvW = condition === 'no spill' ? [4000, 0] : [4000, 4000, 0, 1100, 1100];
        if (condition !== 'intervening deficit' && pvW.length > 2) pvW[2] = 1100;
        const r = h.plan({pvW, houseW: condition === 'intervening deficit' ? [0, 0, 800, 0, 0] : 0, slots: pvW.length});
        assert.ok(r.cars[0].every(p => !p.pvHeadroom), condition);
        balance(r, pvW, condition === 'intervening deficit' ? [0, 0, 800, 0, 0] : 0);
    }
});

test('running hot water takes only residual PV at the storage AC ceiling and respects heat and connection caps', () => {
    for (const [rest, limit, expected] of [[94, 9000, 94], [122, 9000, 122], [47, 9000, 47], [122, 1180, 55], [0, 9000, 0]]) {
        const h = headroomFixture(45);
        h.put('ems.0.Devices.MyPV_DHW.Present', true);
        h.put('ems.0.Config.DHWMinTemperature_C', 48);
        h.put('ems.0.Config.DHWTargetTemperature_C', 76);
        h.put('ems.0.Config.DHWDailyDemand_kWh', 25);
        h.put('ems.0.Config.DHWStandingLoss_kWh_day', 2);
        h.put('ems.0.Config.DHWCommissioningMaxPower_W', limit);
        for (const id of h.run('CFG.dp.dhwTemps')) h.put(id, 48);
        const pvW = 1125 + 2400 + rest;
        const result = h.plan({pvW, slots: 1}), a = result.allocation[0];
        assert.equal(a.mandatoryThermalW, 1125);
        assert.equal(a.dhwPvTrimW || 0, expected);
        assert.equal(a.batteryPvW, 2400);
        assert.equal(a.dhwW, 1125 + expected);
        assert.equal(result.grid[0].valueW, expected - rest);
        assert.equal(h.series('MyPV_DHW')[0].valueW, a.dhwW);
        balance(result, pvW);
        h.put(h.run('CFG.dp.lpcState'), 'limited');
        assert.equal(h.plan({pvW, slots: 1}).allocation[0].dhwPvTrimW, undefined);
        h.put(h.run('CFG.dp.lpcState'), 'unlimitedControlled');
        for (const id of h.run('CFG.dp.dhwTemps')) h.put(id, 76);
        assert.equal(h.plan({pvW, slots: 1}).allocation[0].dhwW, 0);
    }
});

test('26 November: the battery takes the midday PV left below EV minimum after reaching the 90% stage', () => {
    const h = headroomFixture(85.6, {wb2ControlEnabled: true}, 0, Date.parse('2026-11-26T12:30:00+01:00'));
    car(h, 0, {connected: false});
    car(h, 2, {soc: 40, minimum: 30, target: 90, phases: 1});
    h.put('ems.0.Config.BatteryMorningTargetSoC_pct', 70);
    h.put('ems.0.Config.BatteryAfternoonTargetSoC_pct', 90);
    h.put('ems.0.Config.BatteryEfficiency_pct', 92);
    h.put('ems.0.Devices.MyPV_DHW.Present', true);
    h.put('ems.0.Config.DHWMinTemperature_C', 20);
    h.put('ems.0.Config.DHWTargetTemperature_C', 76);
    h.put('ems.0.Config.DHWDailyDemand_kWh', 25);
    h.put('ems.0.Config.DHWStandingLoss_kWh_day', 2);
    h.put('ems.0.Config.DHWForecastReserve_kWh', 0.5);
    for (const id of h.run('CFG.dp.dhwTemps')) h.put(id, 20 + 0.5 / 0.5815);
    const pvW = [4888, ...Array(4).fill(3810), ...Array(4).fill(2863), ...Array(6).fill(2117), 958, 0];
    const houseW = [1370, 1086, 1316, 1501, 1462, 1126, 1093, 1149, 948, ...Array(6).fill(850), 862, 1000];
    const run = () => h.plan({pvW, houseW, slots: pvW.length});
    const result = run();
    balance(result, pvW, houseW);
    assert.equal(h.series('BatteryStage')[1].target_pct, 90);
    assert.ok(h.series('BatterySoC')[1].value_pct > 90);
    assert.ok(result.allocation.slice(1, 5).every(s => s.batteryStageSurplusPvW > 0 && s.dhwGridW === 0));
    assert.deepEqual(h.series('BatteryPower').slice(0, 5).map(s => s.valueW), [2393, 1599, 1369, 1184, 1223]);
    assert.ok(result.grid.slice(0, 5).every(s => s.valueW === 0));
    assert.ok(result.cars.every(c => c.slice(0, 5).every(p => p.valueW === 0)));
    assert.ok(h.series('BatterySoC').every(s => s.value_pct <= 100));
    h.put('ems.0.Config.BatteryMaxSoC_pct', 90);
    h.put('ems.0.Config.DHWControllerMaxPower_W', 1125);
    const capped = run();
    balance(capped, pvW, houseW);
    assert.ok(h.series('BatterySoC').every(s => s.value_pct <= 90));
    assert.ok(capped.grid[2].valueW < 0, 'genuine export remains visible at the configured maximum');
    h.put('ems.0.Config.BatteryMaxSoC_pct', 100);
    h.put(h.run('CFG.dp.lpcState'), 'limited');
    assert.ok(run().allocation.every(s => !s.batteryStageSurplusPvW));
});

test('27 November: the EQV keeps its PV slots and storage takes the remainder below the already reached morning target', () => {
    const start = Date.parse('2026-11-27T09:45:00+01:00');
    const h = headroomFixture(42.7, {wb1ControlEnabled: true, wb1DeadlineEnabled: true, wb1CommissioningMaxA: 32,
        bhkwWallboxCycleEnabled: true}, 0, start);
    car(h, 0, {connected: false});
    car(h, 1, {soc: 70, minimum: 50, target: 90, capacity: 90});
    h.put('ems.0.Vehicles.Wallbox1.DepartureTrip_JSON', JSON.stringify({date: '2026-11-30', time: '06:00', soc: 100, allowGrid: true}));
    h.put('ems.0.Config.BatteryMorningTargetSoC_pct', 70);
    h.put('ems.0.Config.BatteryAfternoonTargetSoC_pct', 90);
    h.put('ems.0.Config.BatteryRoundTripEfficiency_pct', 85);
    const mark = JSON.stringify({day: h.run('localDateKey(new Date())'), target: 70});
    h.put('ems.0.Control.BatteryPVReachedTarget_JSON', mark);
    const pvW = [1978, 2364, 2625, 2968, 2960, 2678, 3028, 2782, 2951, 2951, 2951, 2951,
        3211, 3211, 3211, 3211, 2364, 2364, 2364, 2364, 1724, 1724, 1724, 1724, 672];
    const houseW = [986, 828, 1028, 865, 902, 923, 876, 1045, 959, 1117, 1620, 1114,
        1163, 1136, 1551, 2308, 1574, 1523, 988, 914, 966, 847, 818, 1075, 1023];
    h.put('ems.0.Config.BatterySelfConsumptionEnabled', true);
    const r = h.plan({pvW, houseW, slots: pvW.length});
    balance(r, pvW, houseW);
    assert.deepEqual(r.cars[1].slice(0, 13).map(point => point.currentA), [0, 6, 6, 9, 8, 7, 9, 7, 8, 7, 6, 7, 0]);
    const power = h.series('BatteryPower');
    assert.equal(power[10].valueW, -49);
    assert.equal(r.allocation[10].wallboxBatteryW, 49);
    assert.equal(r.allocation[10].wallboxPvW, 1331);
    assert.equal(r.allocation[10].wallboxGridW, 0);
    assert.equal(r.cars[1][10].chargingMinutes, 15);
    for (const [i, watts] of [[0, 992], [1, 156], [11, 227]]) {
        assert.equal(power[i].valueW, watts);
        assert.equal(power[i].requiredPvChargeW, 0, 'leftover PV does not reserve priority over the EV');
        assert.equal(r.allocation[i].batteryStageSurplusPvW, watts);
    }
    assert.ok(r.grid.slice(0, 24).every(point => point.valueW === 0));
    assert.equal(h.series('BatteryStage')[12].target_pct, 90);
    assert.equal(power[12].valueW, 2048);
    assert.ok(h.series('BatterySoC')[11].value_pct < 70);
    assert.equal(h.states.get('ems.0.Control.BatteryPVReachedTarget_JSON').val, mark);

    // The 08:00 rebuild moved the PV peak to 11:45 and brought the next storage stage forward.
    pvW[8] = 3238;
    const updated = h.plan({pvW, houseW, slots: pvW.length});
    balance(updated, pvW, houseW);
    assert.ok(updated.cars[1].slice(1, 8).every(point => point.currentA >= 6));
    assert.ok(updated.cars[1].slice(8).every(point => point.currentA === 0));
    assert.equal(h.series('BatteryStage')[8].target_pct, 90);
    assert.equal(h.series('BatteryPower')[8].valueW, 2279);
});

test('EQV bridges only a funded PV gap before solar charging resumes, with a shared 500 Wh AC budget', () => {
    function run(deficits, {soc = 50, starts = true, resumes = true, limited = false} = {}) {
        const h = headroomFixture(soc, {bhkwWallboxCycleEnabled: true, wb1ControlEnabled: true, wb1CommissioningMaxA: 32});
        car(h, 0, {connected: false});
        car(h, 1, {soc: 50, minimum: 20, capacity: 90});
        h.put('ems.0.Config.BatterySelfConsumptionEnabled', true);
        h.put('ems.0.Control.BatteryPVReachedTarget_JSON', JSON.stringify({day: h.run('localDateKey(new Date())'), target: 100}));
        if (limited) h.put(h.run('CFG.dp.lpcState'), 'limited');
        const surplus = [starts ? 1610 : 700, ...deficits.map(w => 1380 - w), resumes ? 1610 : 700, 700];
        const pvW = surplus.map((w, i) => i === surplus.length - 1 ? 3500 : 2500);
        const houseW = pvW.map((v, i) => v - surplus[i]);
        const result = h.plan({pvW, houseW, slots: pvW.length});
        balance(result, pvW, houseW);
        return result;
    }
    const exact = run([500, 500, 500, 500]);
    assert.deepEqual(exact.cars[1].slice(1, 5).map(p => p.currentA), [6, 6, 6, 6]);
    assert.deepEqual(exact.cars[1][1].pvGap.capsW, [500, 500, 500, 500]);
    assert.equal(exact.allocation.reduce((wh, p) => wh + (p.wallboxBatteryW || 0) / 4, 0), 500);
    assert.ok(exact.grid.every(p => p.valueW === 0));
    for (const result of [run([501, 500, 500, 500]), run([601]), run([49], {starts: false}),
        run([49], {resumes: false}), run([500], {soc: 20.1}), run([49], {limited: true})])
        assert.ok(result.cars[1].every(p => !p.pvGap));
});

test('a rolling EQV forecast uses only remaining minutes and the originally admitted power', () => {
    const from = Date.parse('2026-11-27T12:15:00+01:00');
    const h = headroomFixture(50, {bhkwWallboxCycleEnabled: true, wb1ControlEnabled: true,
        wb1CommissioningMaxA: 32}, 5, from);
    car(h, 0, {connected: false}); car(h, 1, {soc: 70, minimum: 20, capacity: 90});
    h.put('ems.0.Config.BatterySelfConsumptionEnabled', true);
    h.put('ems.0.Control.BatteryPVReachedTarget_JSON', JSON.stringify({day: '2026-11-27', target: 100}));
    h.put('ems.0.Devices.Wallbox1.OutputOwned', true);
    h.run(fs.readFileSync(path.join(__dirname, '../lib/engine/dhw-controller.js'), 'utf8'));
    h.put(h.run('CFG.dp.wallboxesKW[1]'), 1.38);
    const pvW = [2951, 2951, 3211];
    const run = capW => {
        h.put('ems.0.Control.EqvPvGap_JSON', JSON.stringify({from: from - 900000, capsW: [500, capW]}));
        return h.plan({pvW, houseW: [1620, 1114, 1163], slots: 3});
    };
    const accepted = run(50);
    assert.equal(accepted.cars[1][0].chargingMinutes, 10);
    assert.equal(accepted.cars[1][0].pvGap.capsW[0], 50);
    assert.equal(accepted.allocation[0].wallboxBatteryW, 49);
    assert.equal(accepted.grid[0].valueW, 0);
    assert.equal(run(48).cars[1][0].valueW, 0);
    h.put('ems.0.Devices.Wallbox1.OutputOwned', false);
    assert.equal(run(600).cars[1][0].valueW, 0);
});

test('a stage reached within the simulation permits residual charge after discharge and resets at local midnight', () => {
    const start = new Date(2026, 10, 26, 23, 0).getTime();
    const h = headroomFixture(70, {}, 0, start);
    for (const stage of ['Morning', 'Afternoon', 'Late']) h.put(`ems.0.Config.Battery${stage}TargetSoC_pct`, 70);
    h.put('ems.0.Config.BatterySelfConsumptionEnabled', true);
    const pvW = [0, 0, 1837, 1331, 1837], houseW = [2000, 2000, 0, 0, 0];
    const r = h.plan({pvW, houseW, slots: pvW.length});
    balance(r, pvW, houseW);
    assert.deepEqual(r.cars[0].map(s => s.valueW), [0, 0, 1610, 0, 0]);
    assert.deepEqual(h.series('BatteryPower').map(s => s.valueW), [-2000, -2000, 227, 1331, 1837]);
    assert.ok(r.grid.every(s => s.valueW === 0));
    assert.equal(r.allocation[4].batteryStageSurplusPvW, undefined, 'the new day reserves its own stage first');
    assert.equal(h.states.get('ems.0.Control.BatteryPVReachedTarget_JSON')?.val ?? '{}', '{}');
});

test('with every car unplugged the forecast heats idle water only from usable overflow at full AC charge', () => {
    const h = headroomFixture(59);
    h.run(fs.readFileSync(path.join(__dirname, '../lib/engine/dhw-controller.js'), 'utf8'));
    for (const wb of [0, 1, 2]) car(h, wb, {connected: false});
    h.put('ems.0.Devices.MyPV_DHW.Present', true);
    h.put('ems.0.Config.DHWTargetTemperature_C', 76);
    h.put('ems.0.Config.DHWCommissioningMaxPower_W', 9000);
    const temps = h.run('CFG.dp.dhwTemps');
    [36.8, 50, 60, 64.5].forEach((temp, i) => h.put(temps[i], temp));
    const pvW = [4540, 5047, 3400, 3299, 2200];
    const r = h.plan({pvW, slots: pvW.length});
    balance(r, pvW);
    assert.deepEqual(r.allocation.map(a => a.batteryW), [2400, 2400, 2400, 2400, 2200]);
    assert.deepEqual(r.allocation.map(a => a.mandatoryThermalW), [0, 0, 0, 0, 0]);
    assert.deepEqual(h.series('MyPV_DHW').map(a => a.valueW), [2100, 2600, 1000, 0, 0]);
    assert.equal(r.allocation[0].dhwReason, 'pv-storage-overflow');
    assert.equal(h.series('MyPV_DHW')[0].pvTrimW, undefined, 'this forecast cannot authorize a running trim after a car plugs in');
    assert.deepEqual(r.grid.map(a => a.valueW), [-40, -47, 0, -899, 0]);
    h.put('ems.0.Config.WallboxParallelChargingEnabled', false);
    assert.equal(h.plan({pvW: 4540, slots: 1}).allocation[0].dhwW, 2100);
    h.put('ems.0.Config.WallboxParallelChargingEnabled', true);
    h.put('ems.0.Config.DHWCommissioningMaxPower_W', 1650);
    assert.equal(h.plan({pvW: 4540, slots: 1}).allocation[0].dhwW, 1600);
    h.put(h.run('CFG.dp.lpcState'), 'limited');
    assert.equal(h.plan({pvW: 4540, slots: 1}).allocation[0].dhwW, 0);
    h.put(h.run('CFG.dp.lpcState'), 'unlimitedControlled');
    const carId = h.run('CFG.dp.wallboxCar[1]');
    h.put(carId, 4);
    assert.equal(h.plan({pvW: 4540, slots: 1}).allocation[0].dhwW, 0);
    h.put(carId, 1);
    h.states.get(carId).ts -= 60000;
    assert.equal(h.plan({pvW: 4540, slots: 1}).allocation[0].dhwW, 0);
    h.put(carId, 1);
    for (const id of temps) h.put(id, 76);
    assert.equal(h.plan({pvW: 4540, slots: 1}).allocation[0].dhwW, 0);
});

for (const phases of [1, 3]) {
    test(`forecast shares PV with a ${phases}P wallbox at minimum without missing the storage target`, () => {
        const h = fixture({...coordinatedBattery, wb2PhaseControlMode: 'script'});
        battery(h, 18);
        car(h, 0, {soc: 70, minimum: 60, connected: phases === 1});
        car(h, 2, {soc: 75, minimum: 30, phases, connected: phases === 3});
        h.put(h.run('CFG.dp.wallboxPhaseModes[2]'), 2);
        const wb = phases === 1 ? 0 : 2;
        const minimumW = 1380 * phases;
        const pvW = [minimumW + 1170, minimumW + 1220, ...Array(6).fill(6000), 6500, 6000, 4500, 3000];
        const r = h.plan({pvW, slots: pvW.length});
        assert.equal(r.cars[wb][0].valueW, 0);
        assert.equal(r.allocation[0].batteryW, 2400);
        assert.equal(r.cars[wb][1].currentA, 6);
        assert.equal(r.cars[wb][1].phases, phases);
        assert.equal(r.cars[wb][1].valueW, minimumW);
        assert.equal(r.allocation[1].batteryW, 1220);
        assert.equal(r.grid[1].valueW, 0);
        balance(r, pvW);
    });
}

test('forecast protects the storage deadline and the minimum SoC from an early wallbox start', () => {
    const h = fixture(coordinatedBattery);
    car(h, 0, {soc: 75, minimum: 60});
    battery(h, 18, 15);
    const urgent = h.plan({pvW: [2600, 5000, 0], slots: 3});
    assert.equal(urgent.cars[0][0].valueW, 0);
    assert.equal(urgent.allocation[0].batteryW, 2400);
    assert.equal(h.series('BatteryPower')[0].requiredPvChargeW, 2400);

    battery(h, 10);
    const enoughLater = [2600, ...Array(8).fill(6000), 6500, 6000, 4500, 3000];
    const atMinimum = h.plan({pvW: enoughLater, slots: enoughLater.length});
    assert.equal(atMinimum.cars[0][0].valueW, 0);
    assert.equal(atMinimum.allocation[0].batteryW, 2400);
    assert.equal(h.series('BatteryPower')[0].requiredPvChargeW, 0);
});

test('SunEnergy forecast shares a saturated battery with one-phase whole-amp vehicle steps', () => {
    const h = fixture({...coordinatedBattery, batteryDispatchMode: 'sunenergy-heads', batteryPresent: true,
        wb0ControlEnabled: true});
    battery(h, 24, 15);
    car(h, 0, {soc: 54, minimum: 50, target: 90, capacity: 32});
    h.run(`function batteryHeadsMode() { return true; }
        function batteryPlanningProfile() { return {valid:true, capacityValid:true, capacityKWh:15,
            soc:24, deviceMinSoc:20, deviceMaxSoc:100, maxChargeW:2400, maxDischargeW:2400}; }`);
    // Four morning slots from the 23 November forecast, then two
    // increasing PV slots and a falling edge. House load already deducted.
    const pvW = [3272.5, 3240.5, 3240.5, 3162, 3850, 4100, 2400];
    const r = h.plan({pvW, slots: pvW.length});
    assert.deepEqual(r.cars[0].map(s => s.currentA), [6, 6, 6, 6, 7, 8, 0]);
    assert.deepEqual(r.allocation.map(s => s.batteryW), [1892.5, 1860.5, 1860.5, 1782, 2240, 2260, 2400]);
    assert.ok(r.grid.every(s => Math.abs(s.valueW) <= 1), 'no modeled import or export');
    assert.ok(h.series('BatterySoC').every(s => s.value_pct >= 20), 'device reserve remains binding');
    balance(r, pvW);

    // The hard floor (not the soft target) still blocks sharing.
    h.run('batteryPlanningProfile = () => ({valid:true,capacityValid:true,capacityKWh:15,soc:20,deviceMinSoc:20,deviceMaxSoc:100,maxChargeW:2400,maxDischargeW:2400})');
    const floor = h.plan({pvW: 3272.5, slots: 1});
    assert.equal(floor.cars[0][0].currentA, 0);
    assert.equal(floor.allocation[0].batteryW, 2400);
    h.run('batteryPlanningProfile = () => ({valid:true,capacityValid:true,capacityKWh:15,soc:24,deviceMinSoc:20,deviceMaxSoc:100,maxChargeW:2400,maxDischargeW:2400})');
    h.put(h.run('CFG.dp.lpcState'), 'limited');
    const constrained = h.plan({pvW: 3272.5, slots: 1});
    assert.equal(constrained.cars[0][0].currentA, 0, 'no special sharing under a group limit');
    h.put(h.run('CFG.dp.lpcState'), 'unlimitedControlled');
    h.put('ems.0.Devices.MyPV_DHW.Present', true);
    h.put('ems.0.Config.DHWMinTemperature_C', 40);
    h.put('ems.0.Config.DHWTargetTemperature_C', 70);
    h.put('ems.0.Config.DHWParallelDistributionEnabled', true);
    h.put(h.run('CFG.dp.dhwParallelRelease'), true);
    for (const id of h.run('CFG.dp.dhwTemps')) h.put(id, 55);
    const warm = h.plan({pvW: 3272.5, slots: 1});
    assert.equal(warm.cars[0][0].currentA, 6);
    assert.equal(warm.allocation[0].dhwW, 0, 'optional heat stays behind battery and vehicle');
    for (const id of h.run('CFG.dp.dhwTemps')) h.put(id, 35);
    const cold = h.plan({pvW: 3272.5, slots: 1});
    assert.ok(cold.allocation[0].mandatoryThermalW > 0, 'cold service request preserved');
    assert.ok(cold.allocation[0].dhwW >= Math.min(3272.5, cold.allocation[0].mandatoryThermalW));
    balance(cold, 3272.5);
});

test('forecast fills the configured stages and starts the final charge earlier for a weak PV tail', () => {
    const h = fixture(coordinatedBattery);
    battery(h, 60, 10);
    car(h, 0, {soc: 75, minimum: 60});
    const pvW = [3500, 5000, 6000, 5100, 4200, 4000, 3100, 2000, 900, 700, 500, 0];
    const r = h.plan({pvW, slots: pvW.length});
    assert.deepEqual(h.series('BatteryTargetSoC').slice(0, 9).map(slot => slot.value_pct), [70, 70, 90, 90, 90, 90, 100, 100, 100]);
    assert.equal(h.series('BatterySoC')[1].value_pct, 70);
    assert.equal(h.series('BatterySoC')[5].value_pct, 90);
    assert.equal(h.series('BatterySoC')[7].value_pct, 100);
    assert.equal(h.series('BatteryPower')[8].valueW, 0);
    assert.ok(r.cars[0][1].valueW > 0, 'only the watts needed to reach 70% are reserved in that slot');
    balance(r, pvW);
});

test('forecast keeps a completed PV stage closed after household discharge', () => {
    const h = fixture(coordinatedBattery);
    battery(h, 90, 10);
    h.put('ems.0.Config.BatterySelfConsumptionEnabled', true);
    car(h, 0, {soc: 75, minimum: 60, target: 100});
    const pvW = [5000, 0, 3000, 3000, 3000, 3000, 3000, 3000, 0];
    const houseW = Array(pvW.length).fill(300);
    const result = h.plan({pvW, houseW, slots: pvW.length});
    const target = h.series('BatteryTargetSoC'), power = h.series('BatteryPower');
    assert.equal(target[0].value_pct, 90);
    assert.equal(power[1].valueW, -300);
    assert.equal(target[2].value_pct, 90);
    assert.equal(power[2].valueW, 0);
    assert.equal(result.cars[0][2].valueW, 2530);
    const finalStart = target.findIndex(slot => slot.value_pct === 100);
    assert.ok(finalStart > 2 && power[finalStart].valueW > 0);
    balance(result, pvW, houseW);

    battery(h, 89, 10);
    const day = h.run('localDateKey(new Date())');
    h.put('ems.0.Control.BatteryPVReachedTarget_JSON', JSON.stringify({day, target: 90}));
    h.plan({pvW, houseW, slots: pvW.length});
    assert.equal(h.series('BatteryPower')[0].valueW, 0, 'a new forecast retains the measured pause');
});

test('storage priority preserves mandatory vehicle service and rejects an invalid joint power budget', () => {
    const h = fixture({...coordinatedBattery, par14aLimitW: 2700});
    battery(h, 18);
    car(h, 2, {soc: 20, minimum: 40});
    h.put(h.run('CFG.dp.par14a'), true);
    const r = h.plan({pvW: 3000, slots: 1});
    assert.equal(r.cars[2][0].valueW, 1380);
    assert.equal(r.allocation[0].batteryW, 1320);
    assert.equal(r.grid[0].valueW, -300);

    h.put('ems.0.Config.HouseConnectionWorkingLimit_A', null);
    const invalid = h.plan({pvW: 3000, slots: 1});
    assert.equal(invalid.cars[2][0].valueW, 0);
    assert.equal(invalid.allocation[0].batteryW, 0);
});

test('parallel forecast plans the Mii SoC step alongside both peer minimums without PV', () => {
    const h = fixture();
    for (const wb of [0, 1, 2]) car(h, wb, {soc: 5, priority: wb === 0});
    const r = h.plan();
    assert.deepEqual(r.cars.map(points => points[0].valueW), [3680, 1380, 1380]);
    assert.ok(r.cars.every(points => points[0].phases === 1));
    assert.deepEqual(r.cars.map(points => points[0].currentA), [16, 6, 6]);
    assert.equal(r.grid[0].valueW, 6440);
    balance(r, 0);
    h.put(h.run('CFG.dp.lpcState'), 'limited');
    const constrained = h.plan();
    assert.deepEqual(constrained.cars.map(points => points[0].currentA), [6, 6, 6]);
    balance(constrained, 0);
});

test('preferred Mii gets 32 A and remaining PV starts another vehicle above minimum with no heater need', () => {
    const h = fixture();
    car(h, 0, {soc: 70, minimum: 20, priority: true});
    car(h, 1, {soc: 70, minimum: 20});
    const r = h.plan({pvW: 10000, slots: 1});
    assert.deepEqual(r.cars.map(points => points[0].valueW), [7360, 2530, 0]);
    assert.equal(r.cars[0][0].currentA, 32);
    balance(r, 10000);
});

test('PV forecast starts an optional peer only when the preferred car leaves the peer minimum', () => {
    const h = fixture();
    car(h, 0, {soc: 70, minimum: 20, priority: true, maxA: 16});
    car(h, 1, {soc: 70, minimum: 20});
    const pv = [2760, 4830, 5060];
    const r = h.plan({pvW: pv, slots: pv.length});
    assert.deepEqual(r.cars[0].map(point => point.currentA), [12, 16, 16]);
    assert.deepEqual(r.cars[1].map(point => point.currentA), [0, 0, 6]);
    balance(r, pv);
});

test('nonpreferred mandatory vehicle retains 6 A before the preferred vehicle receives extra PV', () => {
    const h = fixture();
    car(h, 0, {soc: 70, minimum: 20, priority: true}); car(h, 1);
    const r = h.plan({pvW: 6000, slots: 1});
    assert.equal(r.cars[0][0].valueW, 4600);
    assert.equal(r.cars[1][0].valueW, 1380);
    assert.equal(r.grid[0].valueW, -20);
});

test('hard phase capacity admits mandatory cars in preference order rather than exceeding L1', () => {
    const h = fixture();
    h.put('ems.0.Config.HouseConnectionWorkingLimit_A', 11);
    car(h, 0); car(h, 1, {priority: true}); car(h, 2);
    const r = h.plan({slots: 1});
    assert.equal(r.cars[1][0].valueW, 1380);
    assert.equal(r.cars[0][0].valueW + r.cars[2][0].valueW, 0);
    assert.ok(r.allocation[0].waitingWallboxes.length === 2);
    assert.ok(r.allocation[0].wallboxW <= 2530);
});

test('parallel minimum charges use their mapped grid phases and share phase and operator limits', () => {
    const run = (lanes, limit) => {
        const h = fixture({wb0SinglePhaseGridPhase: lanes[0], wb1SinglePhaseGridPhase: lanes[1], wb2SinglePhaseGridPhase: lanes[2]});
        h.put('ems.0.Config.HouseConnectionWorkingLimit_A', 10);
        if (limit) {
            h.put(h.run('CFG.dp.lpcState'), 'limited');
            h.put(h.run('CFG.dp.lpcLimit'), limit);
        }
        for (const wb of [0, 1, 2]) car(h, wb);
        return h.plan({slots: 1}).cars.map(points => points[0].currentA);
    };
    assert.deepEqual(run([1, 2, 3]), [6, 6, 6]);
    assert.deepEqual(run([2, 2, 3]), [6, 0, 6]);
    assert.deepEqual(run([1, 2, 0]), [6, 6, 0], 'an invalid phase mapping cannot supply a one-phase minimum');
    assert.deepEqual(run([1, 2, 3], 3000).sort(), [0, 6, 6]);
});

test('active §14a shared cap binds minimum service and surplus', () => {
    const h = fixture({par14aLimitW: 3000});
    h.put(h.run('CFG.dp.par14a'), true);
    car(h, 0, {priority: true}); car(h, 1); car(h, 2);
    const r = h.plan({pvW: 20000, slots: 1});
    assert.ok(r.allocation[0].wallboxW <= 3000);
    assert.equal(r.cars[1][0].valueW, 0);
    assert.equal(r.cars.filter(points => points[0].valueW > 0).length, 2);
});

test('target completion uses shortened whole-amp command, then drops demand without recreating energy', () => {
    const h = fixture();
    car(h, 0, {soc: 79.9, minimum: 80, target: 80, capacity: 10, priority: true}); car(h, 1);
    const r = h.plan();
    assert.equal(r.cars[0][0].currentA, 6);
    assert.ok(r.cars[0][0].chargingMinutes > 0 && r.cars[0][0].chargingMinutes < 1);
    assert.ok(r.cars[0].slice(1).every(point => point.valueW === 0));
    const energy = r.cars[0].reduce((sum, point) => sum + point.valueW * .25 / 1000 * .9, 0);
    assert.ok(Math.abs(energy - .01) < .001);
    assert.equal(r.cars[1][0].valueW, 1380);
    balance(r, 0);
});

test('partial current forecast slot counts only remaining time toward every vehicle target', () => {
    const h = fixture({}, 14);
    car(h, 0, {soc: 79, minimum: 80, target: 80, capacity: 10, priority: true}); car(h, 1, {soc: 79, minimum: 80, target: 80, capacity: 10});
    const r = h.plan({slots: 3});
    for (const points of r.cars.slice(0, 2)) {
        const energy = points.reduce((sum, point, i) => sum + point.valueW * (i ? .25 : 1 / 60) / 1000 * .9, 0);
        assert.ok(Math.abs(energy - .1) < .001);
    }
});

test('disconnected and target-complete vehicles are not given a protected minimum', () => {
    const h = fixture();
    car(h, 0, {soc: 90, target: 90, priority: true}); car(h, 1, {connected: false}); car(h, 2);
    const r = h.plan({slots: 1});
    assert.deepEqual(r.cars.map(points => points[0].valueW), [0, 0, 1380]);
});

test('parallel feature disabled preserves sequential legacy forecast', () => {
    const h = fixture({wallboxParallelChargingEnabled: false});
    car(h, 0, {priority: true}); car(h, 1);
    const r = h.plan({pvW: 20000, slots: 1});
    assert.equal(r.cars.filter(points => points[0].valueW > 0).length, 1);
    assert.equal(r.allocation[0].parallelWallboxCharging, undefined);
});

test('parallel price plans share a slot without replacing previous vehicle allocation or exceeding shared cap', () => {
    const h = fixture({par14aLimitW: 4200});
    h.put(h.run('CFG.dp.par14a'), true);
    h.run(`cars=[0,1].map(index=>({index,eligible:true,belowMinimum:false,mustCharge:false,
      effectivePriorityScore:1-index/10,latestStartTimestamp:0,priority:1,socValid:true,
      priceRemainingKWh:.69,priceDeadlineTimestamp:Date.now()+3600000,priceSessionValid:true,
      priceSessionId:'s'+index,phaseSwitchEnabled:false,maximumPhases:1,maximumPowerW:3680,
      minCurrent1pA:6,maxCurrent1pA:16,minCurrent3pA:6,maxCurrent3pA:16,
      baseMinCurrent1pA:6,baseMinCurrent3pA:6,manualMinimumCurrentA:0}));
      slots=[0,1,2,3].map(i=>({timestamp:Date.now()+i*900000,price:5,priceValid:true,pvW:0,
      baseW:0,residualPvW:0,dhwW:0,heatW:0,wbW:[0,0,0]}));
      points=[0,1,2].map(wb=>slots.map(slot=>({timestamp:slot.timestamp,valueW:0})));
      allocations=slots.map(()=>({wallboxW:0,wallboxRequestedW:0,wallboxPvW:0,wallboxGridW:0}));`);
    h.put('ems.0.Config.Wallbox0PriceChargingEnabled', true); h.put('ems.0.Config.Wallbox1PriceChargingEnabled', true);
    h.run('addPriceWallboxPlan(slots,points,allocations,cars,.9,Date.now())');
    const slots = h.run('slots');
    assert.ok(slots.some(slot => slot.wbW[0] > 0 && slot.wbW[1] > 0));
    for (let i = 0; i < slots.length; i++) {
        const allocation = h.run(`allocations[${i}]`);
        assert.ok(allocation.wallboxW <= 4200 + 1e-6);
        assert.ok(Math.abs(allocation.wallboxW - slots[i].wbW.reduce((sum, power) => sum + power, 0)) < 1e-6);
    }
});


test('optional DHW share remains available while every mandatory vehicle keeps its minimum', () => {
    const h = fixture();
    car(h, 0, {priority: true}); car(h, 1);
    h.put('ems.0.Devices.MyPV_DHW.Present', true);
    h.put('ems.0.Config.DHWMinTemperature_C', 40); h.put('ems.0.Config.DHWTargetTemperature_C', 70);
    for (const id of h.run('CFG.dp.dhwTemps')) h.put(id, 55);
    h.put('ems.0.Config.DHWParallelDistributionEnabled', true);
    h.put(h.run('CFG.dp.dhwParallelRelease'), true);
    const r = h.plan({pvW: 10000, slots: 1});
    assert.ok(r.allocation[0].dhwW > 0);
    assert.ok(r.cars[0][0].valueW >= 1380 && r.cars[1][0].valueW >= 1380);
    assert.equal(r.allocation[0].wallboxGridW, 0);
    balance(r, 10000);
});

test('three-phase forecast wish depends on own budget after peer minimum reservations', () => {
    const h = fixture();
    car(h, 0); car(h, 2, {priority: true, phases: 3});
    const constrained = h.plan({pvW: 10000, slots: 1});
    assert.equal(constrained.cars[2][0].phases, 1);
    assert.ok(constrained.cars[0][0].valueW >= 1380);
    const ample = h.plan({pvW: 14000, slots: 1});
    assert.equal(ample.cars[2][0].phases, 3);
    assert.equal(ample.cars[0][0].valueW, 1380);
    balance(ample, 14000);
});

test('manual minimum is retained rather than replaced by automatic six-amp minimum service', () => {
    const h = fixture();
    car(h, 0, {manualA: 12, priority: true}); car(h, 1);
    const r = h.plan({slots: 1});
    assert.equal(r.cars[0][0].currentA, 12);
    assert.equal(r.cars[1][0].currentA, 6);
});

test('unknown configured safety limit blocks requested minimums and reports waiters', () => {
    const h = fixture();
    car(h, 0, {priority: true}); car(h, 1);
    h.put('ems.0.Config.HouseConnectionWorkingLimit_A', null);
    const r = h.plan({pvW: 10000, slots: 1});
    assert.ok(r.cars.every(points => points[0].valueW === 0));
    assert.equal(r.allocation[0].wallboxForecastLimits.valid, false);
});


test('script-confirmed three-phase minimum cannot be invented as one-phase charging', () => {
    const h = fixture({wb1PhaseControlMode: 'script'});
    car(h, 0, {priority: true}); car(h, 1, {phases: 3});
    h.put(h.run('CFG.dp.wallboxPhaseModes[1]'), 2);
    const r = h.plan({slots: 1});
    assert.equal(r.cars[0][0].valueW, 1380);
    assert.equal(r.cars[1][0].phases, 3);
    assert.equal(r.cars[1][0].currentA, 6);
    assert.equal(r.cars[1][0].valueW, 4140);
});

test('device maximum clips manual request without admitting less than the hardware floor', () => {
    const h = fixture();
    car(h, 0, {manualA: 12, maxA: 8, priority: true}); car(h, 1);
    const r = h.plan({slots: 1});
    assert.equal(r.cars[0][0].currentA, 8);
    assert.equal(r.cars[1][0].currentA, 6);
});

for (const parallel of [false, true]) test(`07:00 Mii departure buys only the missing minimum, parallel=${parallel}`, () => {
    const start = new Date(2026, 10, 25, 6, 30).getTime();
    const h = fixture({wb0DeadlineEnabled: true, wallboxParallelChargingEnabled: parallel}, 7, start);
    h.put('ems.0.Vehicles.Wallbox0.DepartureTime', '07:00');
    for (const soc of [81.4, 75, 74.9]) {
        car(h, 0, {soc, minimum: 75, target: 100, capacity: 32.3});
        const r = h.plan({pvW: 0, price: 30.04, slots: 3});
        assert.equal(h.run('vehicleState(0).mustCharge'), soc < 75, `SoC ${soc}`);
        const expectedKWh = Math.max(0, 75 - soc) * 32.3 / 100 / 0.9;
        const acKWh = require('../lib/planning-explanation').plannedEnergy(r.cars[0], h.now, start + 1800000);
        assert.ok(Math.abs(acKWh - expectedKWh) < 0.0002, `${soc}%: ${acKWh} kWh for ${expectedKWh} kWh needed`);
        assert.ok(r.cars[0].slice(1).every(point => point.valueW === 0));
        if (soc >= 75) assert.equal(h.run('vehicleState(0).latestStartTimestamp'), 0);
        balance(r, 0);
    }
    car(h, 0, {soc: 81.4, minimum: 75, target: 100, capacity: 32.3});
    const solar = h.plan({pvW: 3000, slots: 3});
    assert.ok(solar.cars[0][0].valueW >= 1380);
    assert.equal(solar.cars[0][2].valueW, 0, 'vehicle availability still ends at 07:00');
    assert.ok(solar.allocation.every(slot => slot.wallboxGridW === 0));

    h.run('nativeConfig.wb0DeadlineTargetSocEnabled = true');
    const target = h.plan({pvW: 0, slots: 3});
    assert.equal(h.run('vehicleState(0).mustCharge'), true);
    assert.ok(target.allocation[0].wallboxGridW >= 1380);
    assert.equal(target.cars[0][2].valueW, 0);
    h.run('nativeConfig.wb0DeadlineEnabled = false');
    assert.ok(h.plan({pvW: 0}).cars[0].every(slot => slot.valueW === 0),
        'retaining the target checkbox cannot authorize grid charging with departure disabled');
});

test('paced Mii departure reaches minimum with no PV alongside the preferred EQE', () => {
    const h = fixture({wb0DeadlineEnabled: true, wb0TaperEnabled: true}, 10);
    car(h, 0, {soc: 56.3, minimum: 100, target: 100, capacity: 32.3});
    car(h, 2, {soc: 50, minimum: 90, capacity: 80, priority: true});
    // The first and last slots both have a partial charging interval.
    const departure = new Date(h.now + (8 * 60 + 7) * 60000);
    h.put('ems.0.Vehicles.Wallbox0.DepartureTime', departure.toTimeString().slice(0, 5));
    const r = h.plan({slots: 35});
    assert.equal(r.cars[0][0].currentA, 9);
    assert.equal(r.cars[2][0].currentA, 6);
    const requiredKWh = 0.437 * 32.3 / 0.9;
    const {plannedEnergy} = require('../lib/planning-explanation');
    const planned = plannedEnergy(r.cars[0], h.now, +departure);
    assert.ok(planned >= requiredKWh - 0.01, `${planned} kWh planned for ${requiredKWh} kWh required: ${r.cars[0].map(s => s.valueW)}`);
    assert.ok(r.cars[0].every(s => s.timestamp < +departure || s.valueW === 0));
    balance(r, 0);
});

test('phase and group protection limit a departure before discretionary priority', () => {
    const h = fixture({wb0DeadlineEnabled: true});
    car(h, 0, {soc: 50, minimum: 70, target: 100, capacity: 50});
    car(h, 2, {minimum: 70, priority: true});
    const departure = new Date(h.now + 2 * 3600000);
    h.put('ems.0.Vehicles.Wallbox0.DepartureTime', departure.toTimeString().slice(0, 5));
    h.put(h.run('CFG.dp.lpcState'), 'limited');
    h.put(h.run('CFG.dp.lpcLimit'), 1840);
    const r = h.plan({slots: 8});
    assert.deepEqual(r.cars.map(series => series[0].currentA), [8, 0, 0]);
    assert.ok(r.cars[0].every(s => s.valueW <= 1840));
    assert.ok(require('../lib/planning-explanation').plannedEnergy(r.cars[0], h.now, +departure) < 10 / 0.9);
    balance(r, 0);
});

test('confirmed three-phase departure uses three phase budgets and only the time before departure', () => {
    const h = fixture({wb1DeadlineEnabled: true, wb1PhaseControlMode: 'script', wb1PhaseModeId: 'mode1'}, 2);
    car(h, 1, {soc: 50, minimum: 90, target: 95, capacity: 60, phases: 3, maxA: 16});
    h.put('mode1', 2);
    const departure = new Date(h.now + 5 * 60000);
    h.put('ems.0.Vehicles.Wallbox1.DepartureTime', departure.toTimeString().slice(0, 5));
    const r = h.plan({slots: 2});
    const slot = r.cars[1][0];
    assert.equal(slot.currentA, 16);
    assert.equal(slot.phases, 3);
    assert.equal(slot.chargingUntil, +departure);
    assert.ok(Math.abs(slot.chargingMinutes - 5) < 0.001);
    assert.ok(Math.abs(require('../lib/planning-explanation').plannedEnergy(r.cars[1], h.now, +departure) - 0.92) < 0.001);
    balance(r, 0);
});

for (const parallel of [false, true]) test(`two departures share time when protection allows only one running car, parallel=${parallel}`, () => {
    const h = fixture({wb0DeadlineEnabled: true, wb2DeadlineEnabled: true, wallboxParallelChargingEnabled: parallel});
    for (const wb of [0, 2]) {
        car(h, wb, {soc: 50, minimum: 60, target: 60, capacity: 15, priority: wb === 2});
        const departure = new Date(h.now + (wb === 0 ? 90 : 120) * 60000);
        h.put(`ems.0.Vehicles.Wallbox${wb}.DepartureTime`, departure.toTimeString().slice(0, 5));
    }
    h.put(h.run('CFG.dp.lpcState'), 'limited');
    h.put(h.run('CFG.dp.lpcLimit'), 2300);
    const r = h.plan({slots: 8});
    assert.deepEqual(r.cars.map(series => series[0].currentA), [10, 0, 0]);
    for (const wb of [0, 2])
        assert.ok(require('../lib/planning-explanation').plannedEnergy(r.cars[wb], h.now, h.now + (wb ? 120 : 90) * 60000) >= 1.5 / 0.9 - 0.002);
    assert.ok(r.grid.every(slot => slot.valueW <= 2300));
    balance(r, 0);
});

test('a new forecast starts from the personal live step and keeps later simulated grants private', () => {
    const h = fixture({wb0DeadlineEnabled: true, wb0TaperEnabled: true});
    car(h, 0, {soc: 93.9, minimum: 100, target: 100, capacity: 32.3});
    const departure = new Date(h.now + 82 * 60000);
    h.put('ems.0.Vehicles.Wallbox0.DepartureTime', departure.toTimeString().slice(0, 5));
    assert.equal(h.plan({slots: 6}).cars[0][0].currentA, 9);
    assert.equal(h.run('liveDepartureGrants[0]'), null);
    h.run('liveDepartureGrants[0] = departureGrant(vehicleState(0), 2300, 2300, 1, 230, Date.now(), Date.now() + 10000)');
    const before = h.run('JSON.stringify(liveDepartureGrants)');
    const plan = h.plan({slots: 6});
    assert.equal(plan.cars[0][0].currentA, 10);
    assert.equal(h.run('JSON.stringify(liveDepartureGrants)'), before);
    balance(plan, 0);
});

const eveningStart = new Date(2026, 10, 21, 19, 30).getTime();
const nextDeparture = eveningStart + 16.5 * 3600000;
const solarStart = eveningStart + 57 * 900000;
const morningSurplus = [701.5, 646.5, 575, 851.5, 1978, 1992, 1885, 1928.5, 1857.5, 1921.5, 1865, 1823, 1626.5];
const overnightPv = [...Array(53).fill(0), ...morningSurplus.map(w => w + 1000), 3000, 3000];

function twoCarsWithOneDeparture({soc = 60.3, reserve = 20, time = '07:00', enabled = true, config = {}} = {}) {
    const h = fixture({wallboxMinimumSchedule: 'departure', wb1DeadlineEnabled: true, wb1MinimumSocByDepartureEnabled: enabled,
        wb1CommissioningMaxA: 32, wb2DeadlineEnabled: true, wb2MinimumSocByDepartureEnabled: true,
        ...config}, 2, new Date(2026, 10, 26, 9, 15).getTime());
    car(h, 1, {soc, minimum: 70, target: 90, capacity: 90, phases: 3, priority: true});
    car(h, 2, {soc: 38, minimum: 50, target: 90, capacity: 90.6, phases: 3});
    h.put('ems.0.Vehicles.Wallbox1.DepartureTime', time);
    h.put('ems.0.Vehicles.Wallbox2.DepartureTime', '');
    for (const wb of [1, 2]) {
        h.put(`ems.0.Vehicles.Wallbox${wb}.MobilityReserve_pct`, reserve);
        h.put(`ems.0.Config.Wallbox${wb}PriceChargingEnabled`, false);
    }
    h.run(fs.readFileSync(path.join(__dirname, '../lib/engine/realtime.js'), 'utf8'));
    return h;
}

test('EQE without a time charges first and the EQV reaches 70% by 07:00 even with no PV or price charging', () => {
    const h = twoCarsWithOneDeparture();
    const r = h.plan({houseW: 900, slots: 92});
    const [eqv, eqe] = r.cars.slice(1);
    const hold = eqv[0].departurePv;
    assert.equal(hold?.minimumByDeparture, true);
    const finish = new Date(2026, 10, 27, 6, 45).getTime();
    const need = (70 - 60.3) * 90 / 90;
    assert.equal(hold.backupUntil, finish);
    assert.ok(hold.releaseAt > h.now && hold.backupAcKWh >= need);
    assert.ok(eqe[0].currentA >= 6 && eqe.every(p => !p.departurePv));
    assert.ok(eqv.filter(p => p.timestamp < hold.releaseAt).every(p => p.valueW === 0));
    const energy = require('../lib/planning-explanation').plannedEnergy;
    assert.ok(Math.abs(energy(eqv, h.now, finish) - need) < 0.003);
    assert.ok(eqv.every(p => !p.priceOptimized && p.gridChargeW === 0));
    assert.ok(eqv.filter(p => p.timestamp >= finish).every(p => p.valueW === 0));
    h.run('updateVehicles()');
    assert.equal(h.states.get('ems.0.Vehicles.Wallbox1.MustCharge').val, false);
    assert.equal(h.states.get('ems.0.Vehicles.Wallbox2.MustCharge').val, true);
    assert.match(h.states.get('ems.0.Vehicles.Wallbox1.Status').val, /Nachladung ab/);
    balance(r, 0, 900);
});

test('exclusive charging serves the untimed EQE first despite a manual preference for the booked EQV', () => {
    const h = twoCarsWithOneDeparture({config: {wallboxParallelChargingEnabled: false}});
    const r = h.plan({houseW: 900, slots: 92});
    assert.ok(r.cars[1][0].departurePv?.minimumByDeparture);
    assert.equal(r.cars[1][0].valueW, 0);
    assert.ok(r.cars[2][0].currentA >= 6);
    assert.ok(r.cars[1].every((p, i) => !p.valueW || !r.cars[2][i].valueW));
});

test('spare PV can charge the booked EQV alongside the untimed EQE before the grid start', () => {
    const h = twoCarsWithOneDeparture();
    h.put('ems.0.Config.Wallbox2MaxPower_W', 3680);
    const pv = Array.from({length: 92}, (_, i) => i === 4 ? 3900 : i >= 5 && i < 9 ? 11600 : 0);
    const r = h.plan({houseW: 900, pvW: pv, slots: pv.length});
    const [eqv, eqe] = r.cars.slice(1);
    const hold = eqv[0].departurePv;
    assert.ok(hold?.minimumByDeparture);
    assert.equal(eqv[0].valueW, 0);
    assert.equal(eqv[4].valueW, 0, 'the manually preferred EQV waits while the untimed EQE can use all 3 kW');
    assert.ok(eqe[4].valueW > 2760);
    assert.ok(eqv.some((p, i) => p.timestamp < hold.releaseAt && p.currentA >= 6 && eqe[i].currentA >= 6
        && r.allocation[i].wallboxGridW === 0));
    assert.ok(eqv.every((p, i) => p.timestamp >= hold.releaseAt || p.valueW === 0 || r.allocation[i].wallboxGridW === 0));
    balance(r, pv, 900);
});

test('the minimum stays immediate for an empty or tight departure, inactive reserve, invalid inputs and overrides', () => {
    for (const [reason, settings] of Object.entries({untimed: {time: ''}, urgent: {time: '10:00'},
        unchecked: {enabled: false}, disabled: {reserve: 0}, below: {soc: 19, config: {wb1LowSocStepsEnabled: false}},
        upperTarget: {config: {wb1DeadlineTargetSocEnabled: true}}, lowSocBoost: {soc: 49},
        manual: {}, invalidReserve: {}, gridLimit: {}})) {
        const h = twoCarsWithOneDeparture(settings);
        if (reason === 'manual') h.put(h.run('CFG.dp.wallboxManualMinCurrent[1]'), 10);
        if (reason === 'invalidReserve') h.states.get('ems.0.Vehicles.Wallbox1.MobilityReserve_pct').q = 1;
        if (reason === 'gridLimit') h.put('ems.0.Config.HouseConnectionWorkingLimit_A', 8);
        const r = h.plan({houseW: 900, slots: 92});
        assert.ok(r.cars[1].every(p => !p.departurePv), reason);
        h.run('updateVehicles()');
        assert.equal(h.states.get('ems.0.Vehicles.Wallbox1.MustCharge').val, true, reason);
        if (reason !== 'gridLimit') assert.ok(r.cars[1][0].currentA >= 6 && r.cars[2][0].currentA >= 6, reason);
    }
});

test('a booked minimum rechecks the reserve, departure, connection and permission at the output', () => {
    const h = twoCarsWithOneDeparture();
    h.plan({houseW: 900, slots: 92});
    const policy = () => h.run('wallboxReadinessPolicy(1,70,Date.now(),null,null,60.3)');
    assert.equal(policy()?.reservePct, 20);
    h.put('ems.0.Vehicles.Wallbox1.MobilityReserve_pct', 15);
    assert.equal(policy(), null);
    h.put('ems.0.Vehicles.Wallbox1.MobilityReserve_pct', 20);
    h.put('ems.0.Vehicles.Wallbox1.DepartureTime', '10:00');
    assert.equal(policy(), null);
    h.put('ems.0.Vehicles.Wallbox1.DepartureTime', '07:00');
    h.run('nativeConfig.wb1MinimumSocByDepartureEnabled = false');
    assert.equal(policy(), null);
    h.run('buildDevicePlan(data)');
    assert.ok(h.series('Wallbox1').every(p => !p.departurePv));
    h.run('nativeConfig.wb1MinimumSocByDepartureEnabled = true; buildDevicePlan(data)');
    assert.equal(policy()?.reservePct, 20);
    h.states.get('ems.0.Vehicles.Wallbox1.Connected').lc = h.now - 1000;
    assert.equal(policy(), null);
});

function departureFixture(start = eveningStart, minute = 5, soc = 81.1, config = {}) {
    const h = fixture({...coordinatedBattery, wb2DeadlineEnabled: true, wb2CommissioningMaxA: 32, ...config}, minute, start);
    car(h, 2, {soc, minimum: 90, target: 90, capacity: 90.6, maxA: 20, phases: 3, priority: true});
    h.put('ems.0.Vehicles.Wallbox2.DepartureTime', new Date(nextDeparture).toTimeString().slice(0, 5));
    h.put('ems.0.Config.WallboxStartDelay_s', 300);
    return h;
}

test('EQE keeps PV headroom overnight and reaches the departure minimum from quantized morning PV', () => {
    const h = departureFixture();
    battery(h, 62, 15.06);
    h.put('ems.0.Config.BatteryEfficiency_pct', 92);
    car(h, 0, {soc: 27.7, minimum: 50, target: 90, capacity: 32.3});
    car(h, 1, {soc: 50, minimum: 50, target: 90, capacity: 90});
    const r = h.plan({houseW: 1000, pvW: overnightPv, slots: overnightPv.length});
    const eqe = r.cars[2], proof = eqe[0].departurePv;
    assert.ok(proof, 'a usable PV window should replace part of the overnight charge');
    assert.equal(proof.releaseAt, solarStart);
    assert.equal(proof.reservePct, 87.2);
    assert.equal(proof.minimumSocPct, 90);
    const energies = h.run('departurePvEnergy(' + JSON.stringify(eqe) + ','
        + JSON.stringify(r.allocation) + ',' + h.now + ',' + solarStart + ',' + (nextDeparture - 900000) + ')');
    assert.ok(Math.abs(energies.earlyGrid - (87.2 - 81.1) * 0.906 / 0.9) < 0.003);
    assert.ok(energies.solar > 2.80);
    assert.ok(Math.abs(energies.delivered * 0.9 / 0.906 + 81.1 - 90) < 0.003);
    assert.ok(eqe.slice(0, 57).some((p, i) => i > 10 && p.valueW === 0));
    assert.ok(eqe.slice(57, 65).some(p => p.valueW >= 1610));
    assert.ok(eqe.slice(65).every(p => p.valueW === 0));
    assert.ok(r.cars[0].every(p => !p.departurePv));
    balance(r, overnightPv, 1000);

    // Exercise the fresh-plan reader also used directly by the wallbox output.
    h.run(fs.readFileSync(path.join(__dirname, '../lib/engine/realtime.js'), 'utf8'));
    const policy = () => h.run('wallboxReadinessPolicy(2,90,Date.now(),null,null,87.2)');
    assert.equal(policy()?.reservePct, 87.2);
    h.run('updateVehicles()');
    assert.match(h.states.get('ems.0.Vehicles.Wallbox2.Status').val, /PV-Fenster/);
    h.put('ems.0.Vehicles.Wallbox2.DepartureTime', new Date(nextDeparture - 3600000).toTimeString().slice(0, 5));
    assert.equal(policy(), null);
    h.put('ems.0.Vehicles.Wallbox2.DepartureTime', new Date(nextDeparture).toTimeString().slice(0, 5));
    h.put('ems.0.Plan.LastUpdate', h.now - 21 * 60000);
    assert.equal(policy(), null);
});

test('the EQE completes with zero PV from the reserved overnight SoC, including the 15 minute finish margin', () => {
    const h = departureFixture(solarStart, 0, 87.2);
    const r = h.plan({houseW: 1000, pvW: 0, slots: 12});
    const eqe = r.cars[2];
    assert.ok(eqe.every(p => !p.departurePv));
    assert.ok(eqe[0].valueW >= 1380);
    const energy = require('../lib/planning-explanation').plannedEnergy(eqe, h.now, nextDeparture - 900000);
    assert.ok(Math.abs(87.2 + energy * 0.9 / 0.906 - 90) < 0.01);
});

function rollingDeparture() {
    const now = new Date(2026, 10, 22, 3, 4).getTime();
    const h = departureFixture(now, 0, 88.1);
    h.run(fs.readFileSync(path.join(__dirname, '../lib/engine/realtime.js'), 'utf8'));
    const pv = Array.from({length: 40}, (_, i) => i >= 27 && i < 35 ? 3600 : 0);
    const plan = h.plan({pvW: pv, houseW: 1000, slots: pv.length});
    const initial = plan.cars[2][0].departurePv;
    assert.ok(initial && initial.reservePct <= 88.1 && initial.releaseAt === solarStart);
    const rebuild = () => { h.run('buildDevicePlan(data); updateVehicles()'); return h.series('Wallbox2'); };
    return {h, initial, rebuild};
}

test('03:04 EQE rebuild gives a missing dark PV sample zero watts and keeps the 09:45 window', () => {
    const {h, initial, rebuild} = rollingDeparture();
    h.run("data.pv[1].source = 'unavailable'; data.pv[1].valueW = 6000");
    const result = rebuild();
    assert.equal(result[0].departurePv.releaseAt, initial.releaseAt);
    assert.equal(result[0].departurePv.backupUntil, undefined);
    assert.equal(h.series('Allocation')[1].pvW, 0);
    assert.ok(result.slice(0, 27).every(slot => slot.valueW === 0));
    assert.equal(h.states.get('ems.0.Vehicles.Wallbox2.MustCharge').val, false);
});

test('a zero-PV fallback covers the measured night deficit at minimum current before 11:45', () => {
    const {h, rebuild} = rollingDeparture();
    h.run('data.pv.forEach(p => { p.valueW = 0; })');
    const eqe = rebuild(), hold = eqe[0].departurePv;
    const finish = nextDeparture - 15 * 60000;
    const need = (90 - 88.1) * 90.6 / 90;
    assert.equal(hold.releaseAt, solarStart + 900000);
    assert.equal(hold.backupUntil, finish);
    assert.equal(hold.backupMinimumW, 1380);
    assert.equal(hold.backupAcKWh, (finish - hold.releaseAt) * 1380 * 0.8 / 3600000000);
    assert.ok(hold.backupAcKWh >= need && hold.backupAcKWh - 0.25 * 1.38 * 0.8 < need);
    assert.ok(eqe.filter(s => s.timestamp < hold.releaseAt).every(s => s.valueW === 0));
    const energy = require('../lib/planning-explanation').plannedEnergy(eqe, h.now, finish);
    assert.ok(Math.abs(energy - need) < 0.003);
    assert.equal(rebuild()[0].departurePv.releaseAt, hold.releaseAt);
    assert.match(h.states.get('ems.0.Vehicles.Wallbox2.Status').val, /Nachladung ab 10:00/);
});

test('a previous solar plan cannot defer an unearned pause, a new session, a competing departure or unsafe recovery', () => {
    for (const reason of ['below reserve', 'replug', 'departure edit', 'mobile reserve', 'manual', 'grid limit', 'house gap', 'competing']) {
        const {h, initial, rebuild} = rollingDeparture();
        h.run('data.pv.forEach(p => { p.valueW = 0; })');
        if (reason === 'below reserve') h.put(h.run('CFG.dp.wallboxSoc[2]'), initial.reservePct - 0.1);
        if (reason === 'replug') h.states.get('ems.0.Vehicles.Wallbox2.Connected').lc = h.now - 1;
        if (reason === 'departure edit') h.put('ems.0.Vehicles.Wallbox2.DepartureTime', '11:45');
        if (reason === 'mobile reserve') h.put('ems.0.Vehicles.Wallbox2.MobilityReserve_pct', 89);
        if (reason === 'manual') h.put(h.run('CFG.dp.wallboxManualMinCurrent[2]'), 10);
        if (reason === 'grid limit') h.put('ems.0.Config.HouseConnectionWorkingLimit_A', 8);
        if (reason === 'house gap') h.run('data.house[8].valueW = null');
        if (reason === 'competing') {
            h.run('nativeConfig.wb0DeadlineEnabled = true');
            car(h, 0, {soc: 40, minimum: 60});
            h.put('ems.0.Vehicles.Wallbox0.DepartureTime', '11:00');
        }
        assert.ok(rebuild().every(slot => !slot.departurePv), reason);
    }
});

test('weak PV, local limits, manual minimum current and competing departures retain the immediate minimum', () => {
    for (const mode of ['weak', 'limited', 'manual', 'competing', 'lowSoc']) {
        const h = departureFixture(eveningStart, 5, mode === 'lowSoc' ? 29 : 81.1,
            {wb0DeadlineEnabled: mode === 'competing'});
        if (mode === 'limited') h.put('ems.0.Config.HouseConnectionWorkingLimit_A', 7);
        if (mode === 'manual') h.put(h.run('CFG.dp.wallboxManualMinCurrent[2]'), 10);
        if (mode === 'competing') {
            car(h, 0, {soc: 35, minimum: 75, target: 90});
            h.put('ems.0.Vehicles.Wallbox0.DepartureTime', new Date(nextDeparture).toTimeString().slice(0, 5));
        }
        const r = h.plan({houseW: 1000, pvW: mode === 'weak' ? 2300 : overnightPv, slots: overnightPv.length});
        assert.ok(r.cars[2].every(p => !p.departurePv), mode);
    }
});

function summerWindow({nightW = 500, lastFullDays = 2, disable = false, hardMax = 100, cloudy = false, startSoc = 57} = {}) {
    const h = fixture({...coordinatedBattery, batteryAdaptiveTargetsEnabled: !disable}, 0, Date.parse('2026-07-20T04:00:00Z'));
    battery(h, startSoc, 15);
    h.put('ems.0.Config.BatteryMaxSoC_pct', hardMax);
    h.put('ems.0.Config.BatterySelfConsumptionEnabled', true);
    h.put('ems.0.Config.BatteryForecastSafetyFactor_pct', 80);
    h.put('ems.0.Devices.Battery.LastFullChargeAt', lastFullDays ? h.now - lastFullDays * 86400000 : 0);
    const pvW = Array.from({length: 192}, (_, i) => {
        const hour = i % 96 / 4;
        return hour < 14 && !(cloudy && i >= 96) ? Math.round(9000 * Math.sin((hour + 0.5) / 15 * Math.PI)) : 0;
    });
    const houseW = pvW.map(w => w > 0 ? 550 : nightW);
    const plan = h.plan({pvW, houseW, slots: 192});
    return {h, plan, info: JSON.parse(h.states.get('ems.0.Plan.BatteryOperatingWindow_JSON').val)};
}

test('two sunny days lower all three targets and still supply the same household energy', () => {
    const {h, info} = summerWindow();
    assert.deepEqual(info.targets, {morning: 50, afternoon: 70, late: 80});
    assert.equal(info.offsetPct, 20);
    assert.ok(info.lowestForecastPct >= 15);
    assert.ok(h.series('BatterySoC').every(p => p.value_pct <= 80.01));
    assert.equal(info.calibration, null);
    const full = summerWindow({disable: true});
    assert.ok(h.states.get('ems.0.Plan.ExpectedImport_kWh').val <= full.h.states.get('ems.0.Plan.ExpectedImport_kWh').val + 0.01);
    const highStart = summerWindow({startSoc: 95});
    assert.ok(highStart.h.series('BatterySoC')[0].value_pct > 90, 'a lower ceiling cannot discard stored energy');
});

test('larger night demand selects 90 or 100 and the 48-hour proof reacts to a cloudy following day', () => {
    assert.equal(summerWindow({nightW: 1050}).info.offsetPct, 10);
    assert.equal(summerWindow({nightW: 1340}).info.offsetPct, 0);
    assert.equal(summerWindow({cloudy: true}).info.offsetPct, 0);
    assert.equal(summerWindow({disable: true}).info.offsetPct, 0);
});

test('a due full charge uses the late solar tail once and returns to the lower ceiling the next day', () => {
    const {h, info, plan} = summerWindow({lastFullDays: 32});
    assert.equal(info.offsetPct, 20);
    assert.ok(info.calibration, JSON.stringify(info));
    const {start, end} = info.calibration;
    assert.ok(start >= h.now + 8 * 3600000 && end <= h.now + 15 * 3600000);
    const stages = h.series('BatteryStage'), soc = h.series('BatterySoC');
    assert.ok(stages.filter(p => p.target_pct === 100).every(p => p.timestamp >= start && p.timestamp < end));
    assert.ok(soc.some(p => p.timestamp >= start && p.timestamp < end && p.value_pct >= 99.9));
    assert.ok(plan.allocation.filter(p => p.timestamp >= start && p.timestamp < end)
        .every(p => p.batteryGridChargeW <= 1 && p.gridW <= 0));
    assert.equal(Math.max(...stages.slice(96).map(p => p.target_pct)), 80);
    assert.equal(h.states.get('ems.0.Devices.Battery.LastFullChargeAt').val, h.now - 32 * 86400000);
    assert.equal(summerWindow({lastFullDays: 32, hardMax: 90}).info.calibration, null);
    assert.ok(summerWindow({lastFullDays: 0}).info.calibration);
});

test('Mii, EQV and EQE each reach their own 100% target for the same Monday departure', () => {
    const departure = new Date('2026-11-30T06:00').getTime();
    const booking = {date: '2026-11-30', time: '06:00', soc: 100, allowGrid: true};
    const profiles = [
        {soc: 74, minimum: 70, target: 100, capacity: 32.3, maxA: 32},
        {soc: 73, minimum: 69, target: 90, capacity: 90, maxA: 32},
        {soc: 76, minimum: 45, target: 90, capacity: 90.6, maxA: 20}
    ];
    const config = {};
    for (const [wb, profile] of profiles.entries()) {
        config[`wb${wb}DeadlineEnabled`] = true;
        config[`wb${wb}MinimumSocByDepartureEnabled`] = true;
        config[`wb${wb}CommissioningMaxA`] = profile.maxA;
        config[`wb${wb}SinglePhaseGridPhase`] = 1;
    }
    const h = fixture(config, 0, departure - 36 * 3600000);
    h.put('ems.0.Config.HouseConnectionWorkingLimit_A', 30);
    h.put('ems.0.Config.VehicleChargingEfficiency_pct', 90);
    for (const [wb, profile] of profiles.entries()) {
        car(h, wb, profile);
        h.put(`ems.0.Vehicles.Wallbox${wb}.MobilityReserve_pct`, 20);
        h.put(`ems.0.Vehicles.Wallbox${wb}.DepartureTrip_JSON`, JSON.stringify(booking));
    }
    const forecast = () => h.plan({pvW: 0, houseW: 600, slots: 192});
    const all = forecast();
    balance(all, 0, 600);
    for (const [wb, profile] of profiles.entries()) {
        const points = all.cars[wb];
        assert.ok(points.every(p => !p.valueW || p.timestamp < departure));
        const kWh = points.reduce((total, p) => total + p.valueW / 4000, 0);
        const need = (100 - profile.soc) * profile.capacity / 90;
        assert.ok(Math.abs(kWh - need) < 0.05, `WB${wb}: ${kWh} kWh planned, ${need} kWh needed`);
    }
    h.put('ems.0.Vehicles.Wallbox1.DepartureTrip_JSON', JSON.stringify({...booking, allowGrid: false}));
    const changed = forecast();
    assert.ok(changed.cars[1].every(p => p.valueW === 0), 'EQV above its minimum waits for PV');
    for (const wb of [0, 2]) assert.ok(changed.cars[wb].some(p => p.valueW > 0), 'other bookings retain grid permission');
});
