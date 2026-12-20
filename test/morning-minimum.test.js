'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
// The plant and its Modul 3 tariff both use German local time.
process.env.TZ = 'Europe/Berlin';
const {plant} = require('./control-plant');

const date = text => new Date(text).getTime();
const root = 'Vehicles.Wallbox2.';
const tariff = Array.from({length: 4}, (_, i) => [
    {quarter: i + 1, from: '00:00', to: '02:00', level: 'low'},
    {quarter: i + 1, from: '02:00', to: '24:00', level: 'standard'}
]).flat();
const localMorning = date('2026-11-28T06:00');
const fridayEvening = date('2026-11-27T18:00');

async function morningPlant({soc = 40, reserve = 20, cheap = false, start = fridayEvening, trip = null, parallel = true} = {}) {
    const h = await plant({initialTime: start, startDelayS: 0, split: false, initialSurplusW: 0,
        wallboxIndex: 2, sourceQuality: 0,
        nativeConfig: {wallboxParallelChargingEnabled: parallel, dhwControlEnabled: false, wb2DeadlineEnabled: true,
            wb2MinimumSocByDepartureEnabled: true, wb2CommissioningMaxA: 20, wb2TaperEnabled: false,
            gridFeeSource: 'schedule', gridTariffYear: 2026, gridTariffBasis: 'gross',
            gridTariffLowCt: 1, gridTariffStandardCt: 12, gridTariffHighCt: 20, gridTariffRules: tariff}});
    h.own('Devices.MyPV_DHW.Present', false);
    h.own('Devices.Wallbox0.Present', false);
    h.own('Config.Wallbox2VehicleCapacity_kWh', 50);
    h.own('Config.Wallbox2PriceChargingEnabled', false);
    h.own('Config.Wallbox2MaxPower_W', 4600);
    h.own(root + 'MaxCurrent1P_A', 20);
    h.own(root + 'MobilityReserve_pct', reserve);
    h.own(root + 'DepartureTime', '20:00');
    if (trip) h.own(root + 'DepartureTrip_JSON', JSON.stringify(trip));
    h.put('DP_WB2_SOC', soc);
    h.put('DP_WB2_MIN_SOC', 50);
    h.put('DP_WB2_TARGET', 90);
    h.run("CFG.dp.dynamicEnergyPriceEnabled='';CFG.dp.dynamicGridFeeEnabled=''");
    h.own('Config.DynamicEnergyPriceEnabled', false);
    h.own('Config.DynamicGridFeeEnabled', cheap);
    await h.advance(12);
    return h;
}
const plan = h => JSON.parse(h.value(root + 'DeparturePlan_JSON'));

test('metered EQV morning current survives a 47.7 to 47 cloud update and stops on a confirmed 50 percent', async () => {
    const start = date('2026-12-04T03:39');
    const h = await morningPlant({start: start - 60000, cheap: true, soc: 46,
        trip: {date: '2026-12-03', time: '10:00', soc: 80, allowGrid: true}});
    h.config.gridTariffRules = nightTariff;
    h.config.wb2SocEstimationEnabled = true;
    h.config.wb2CapacityKWh = 90;
    h.config.wb2SocEfficiencyPct = 90;
    h.own('Config.Wallbox2VehicleCapacity_kWh', 90);
    h.run("CFG.dp.wallboxSocMeasuredAt[2]='DP_WB2_SOC_MEASURED_AT';CFG.dp.wallboxSocEnergy[2]='DP_WB2_SOC_ENERGY'");
    h.mapping.DP_WB2_SOC_ENERGY = 'DP_WB2_SOC_ENERGY';
    h.mapping.DP_WB2_SOC_MEASURED_AT = 'DP_WB2_SOC_MEASURED_AT';
    const report = (kWh, soc, at) => [['DP_WB2_SOC_ENERGY', kWh],
        ...(soc === undefined ? [] : [['DP_WB2_SOC', soc], ['DP_WB2_SOC_MEASURED_AT', at]])];
    await h.replayAt(start, report(10, 46, start));
    await h.advance(54);
    for (let i = 1; i < 17; i++) {
        await h.replayAt(start + i * 60000, report(10 + i / 10));
        await h.advance(54);
    }
    const roundedAt = start + 17 * 60000;
    await h.replayAt(roundedAt, report(11.7, 47, roundedAt));
    const active = plan(h).morning.windows.find(slot => slot.from <= roundedAt && roundedAt < slot.until);
    assert.equal(h.value(root + 'SoC_pct'), 47, 'the display still follows the qualified vehicle observation');
    assert.equal(active?.powerW, 10 * 230, '2.3 metered kWh fit before 05:00 at 10 A');
    await h.advance(40);
    assert.equal(h.physical().wbPowerW, 10 * 230, h.diagnostic());
    for (let i = 1; i <= 5; i++) {
        const at = roundedAt + i * 60000;
        await h.replayAt(at, report(11.7 + 0.06 * i, i === 5 ? 48 : undefined, at));
        await h.advance(54);
    }
    const after = plan(h).morning.windows.find(slot => slot.from <= h.now() && h.now() < slot.until);
    assert.equal(after?.powerW, 9 * 230, '2 kWh in the remaining 59 minutes fit at 9 A');
    // At 49.6% a new whole 50% is already a confirmed end, even though
    // the estimator retains 49.6% as its internally consistent display.
    for (let i = 1; i <= 16; i++) {
        const at = roundedAt + (5 + i) * 60000;
        await h.replayAt(at, report(12 + i / 10, i === 16 ? 50 : undefined, at));
        if (i < 16) await h.advance(54);
    }
    assert.equal(h.value(root + 'SoC_pct'), 49.6);
    assert.equal(h.value(root + 'MustCharge'), false);
    assert.equal(h.run('wallboxMeasuredReadinessSoc(2)'), 50);
    assert.deepEqual(plan(h).morning.windows, []);
    await h.advance(15);
    assert.equal(h.physical().allow, 0, 'the wallbox acknowledges the stop at the confirmed target');
});
async function at(h, when, soc, car = 2) {
    await h.replayAt(when, [['DP_WB2_CAR', car], ['DP_WB2_SOC', soc]]);
    await h.advance(15);
}

for (const parallel of [false, true]) test(`daily reserve, 06:00 minimum and flexible maximum through the physical output, parallel=${parallel}`, async () => {
    const h = await morningPlant({soc: 19, parallel});
    assert.equal(plan(h).morning.at, localMorning);
    assert.equal(h.value(root + 'DepartureTimestamp'), 0, 'a time without a trip SoC is no departure');
    assert.equal(plan(h).floor, 20);
    await h.advance(40);
    assert.ok(h.physical().wbPowerW >= 1380, h.diagnostic());
    await at(h, h.now() + 1000, 40);
    assert.equal(h.value(root + 'MustCharge'), false);
    assert.equal(h.physical().wbPowerW, 0, h.diagnostic());
    const latest = plan(h).morning.latestStart;
    assert.ok(latest >= date('2026-11-28T03:00') && latest < localMorning);
    await at(h, latest + 1000, 40);
    assert.equal(plan(h).floor, 50);
    assert.ok(h.physical().wbPowerW >= 1380, h.diagnostic());
    await at(h, h.now() + 1000, 50);
    assert.equal(h.value(root + 'MustCharge'), false);
    assert.equal(h.physical().wbPowerW, 0, h.diagnostic());
    assert.equal(h.value(root + 'TargetSoC_pct'), 90);
});

test('Modul 3 reserves low tariff quarters before 06:00 with optional vehicle price charging off', async () => {
    const h = await morningPlant({cheap: true});
    const m = plan(h).morning;
    assert.ok(m.windows.length > 0);
    assert.ok(m.windows.every(s => s.from >= date('2026-11-28T00:00') && s.until <= date('2026-11-28T02:00')));
    assert.equal(h.physical().wbPowerW, 0);
    await at(h, m.windows[0].from + 1000, 40);
    assert.ok(h.physical().wbPowerW >= 1380, h.diagnostic());
    await h.advance(150); // Each real current step waits for feedback.
    assert.equal(m.windows[0].powerW, 13 * 230);
    assert.equal(h.physical().wbPowerW, m.windows[0].powerW, h.diagnostic());
    await at(h, h.now() + 1000, 46);
    assert.equal(h.value(root + 'MustCharge'), true, 'a fresh SoC does not interrupt an equally cheap running window');
    await at(h, h.now() + 1000, 50);
    assert.equal(h.physical().wbPowerW, 0, h.diagnostic());
});

test('a later or expired booking cannot delay the morning minimum and only an explicit trip target has a departure clock', async () => {
    const entry = {date: '2026-11-30', time: '10:30', soc: 80, allowGrid: true};
    const h = await morningPlant({trip: entry});
    assert.equal(plan(h).morning.at, localMorning);
    assert.ok(plan(h).latestStart > localMorning);
    await at(h, plan(h).morning.latestStart + 1000, 40);
    assert.equal(plan(h).floor, 50);
    await at(h, localMorning + 60000, 47);
    assert.equal(plan(h).floor, 50, 'a continuously connected car catches up after 06:00');
    await at(h, h.now() + 60000, 47, 1);
    await at(h, h.now() + 60000, 40);
    assert.equal(plan(h).morning.at, date('2026-11-29T06:00'));
    assert.equal(plan(h).floor, 20);
    h.own(root + 'DepartureTrip_JSON', JSON.stringify({...entry, soc: null}));
    await h.advance(3);
    assert.equal(h.value(root + 'DepartureTimestamp'), 0);
    assert.equal(h.value(root + 'TargetSoC_pct'), 90);
});

test('an earlier one-off trip independently covers its explicit higher SoC only with grid permission', async () => {
    for (const allowGrid of [false, true]) {
        const trip = {date: '2026-11-28', time: '04:30', soc: 65, allowGrid};
        const h = await morningPlant({soc: 52, trip});
        assert.equal(plan(h).gridGoal, allowGrid ? 65 : 50);
        await at(h, date('2026-11-28T03:45'), 52);
        assert.equal(h.value(root + 'MustCharge'), allowGrid);
        assert.equal(h.value(root + 'TargetSoC_pct'), 65);
        await at(h, date('2026-11-28T04:31'), 65);
        assert.equal(h.value(root + 'TargetSoC_pct'), 90);
        assert.equal(h.value(root + 'DepartureTimestamp'), 0);
    }
});

test('the 48-hour forecast buys only the missing minimum in low-tariff quarters and uses subsequent PV up to max', async () => {
    const h = await morningPlant({cheap: true});
    const first = Math.floor(h.now() / 900000) * 900000;
    const sunrise = date('2026-11-28T10:00'), sunset = date('2026-11-28T17:00');
    const slots = Array.from({length: 192}, (_, i) => ({timestamp: first + i * 900000}));
    h.engineContext.nextDay = {pv: slots.map(s => ({...s, valueW: s.timestamp >= sunrise && s.timestamp < sunset ? 9500 : 0})),
        house: slots.map(s => ({...s, valueW: 900})), prices: {total: slots.map(s => ({...s, value_ct_kWh: 30}))}};
    h.run('historyReady=true; buildDevicePlan(nextDay); updateVehicles()');
    const points = JSON.parse(h.value('Plan.Wallbox2_48h_JSON'));
    const watts = (from, until) => points.filter(s => from <= s.timestamp && s.timestamp < until)
        .reduce((wh, slot) => wh + slot.valueW / 4, 0);
    const neededWh = (50 - 40) * 50 * 10 / 0.9;
    assert.ok(Math.abs(watts(first, sunrise) - neededWh) < 5, 'morning grid Wh: '+watts(first, sunrise));
    assert.ok(Math.abs(watts(date('2026-11-28T00:00'), date('2026-11-28T02:00')) - neededWh) < 5);
    assert.ok(watts(sunrise, sunset) > 10000, 'PV can charge above the morning minimum');
    assert.ok(watts(first, Infinity) <= (90 - 40) * 50 * 10 / 0.9 + 5);
    assert.equal(watts(sunset, Infinity), 0);
});

test('a booking below the daily minimum has its own earlier target and 06:00 remains independent', async () => {
    for (const allowGrid of [false, true]) {
        const trip = {date:'2026-11-27',time:'20:00',soc:45,allowGrid};
        const h = await morningPlant({soc:40,trip});
        await at(h, date('2026-11-27T19:45'), 40);
        assert.equal(plan(h).floor, allowGrid ? 45 : 20);
        assert.equal(h.value(root + 'MustCharge'), allowGrid);
        await at(h, date('2026-11-27T19:50'), 45);
        assert.equal(h.value(root + 'MustCharge'), false);
        assert.equal(plan(h).morning.at, localMorning);
    }
});

test('equal or zero reserves, a change while plugged in, and local clocks across DST', async () => {
    const h = await morningPlant({soc: 40, reserve: 50});
    assert.equal(h.value(root + 'MustCharge'), true);
    h.own(root + 'MobilityReserve_pct', 0);
    await h.advance(8);
    assert.equal(plan(h).reserve, 0);
    assert.equal(h.value(root + 'MustCharge'), false);
    for (const [evening, morning] of [['2026-03-28T20:00','2026-03-29T06:00'], ['2026-10-24T20:00','2026-10-25T06:00']])
        assert.equal(h.run(`nextDepartureTimestamp('06:00', ${date(evening)})`), date(morning));
});

test('the morning minimum uses the full duration of its tariff quarters', async () => {
    const h = await morningPlant({cheap: true});
    h.own('Config.WallboxStartDelay_s', 300);
    const windows = h.run(`selectMorningTariffWindows(morningTariffSlots(Date.now(), ${localMorning}, readPriceContext()),
        1.5 * 3600000, (from, until) => until - Math.max(Date.now(), from))`);
    assert.equal(windows.length, 1);
    assert.equal(windows[0].until - windows[0].from, 90 * 60000);
    assert.ok(windows[0].from >= date('2026-11-28T00:00') && windows[0].until <= date('2026-11-28T02:00'));
});

test('a missing tariff interval leaves only the latest start and a stale time does not restrict flexible price charging', async () => {
    const h = await morningPlant({cheap:true});
    h.config.gridTariffRules = tariff.filter(rule => rule.quarter !== 4 || rule.level !== 'low');
    h.own('Config.Wallbox2PriceChargingEnabled', true);
    h.own('Config.Wallbox2PriceMax_ct_kWh', 35);
    await h.advance(3);
    assert.deepEqual(plan(h).morning.windows, []);
    assert.equal(h.value(root + 'MustCharge'), false);
    assert.equal(h.value(root + 'PriceDeadlineMode'), 'flexible');
    assert.equal(h.value(root + 'DepartureTimestamp'), 0);
    assert.ok(h.value(root + 'PriceDeadlineTimestamp') > localMorning);
    await at(h, plan(h).morning.latestStart + 1000, 42);
    assert.equal(h.value(root + 'MustCharge'), true);
});

test('a short cheapest block keeps its full charging power before buying the missing morning energy at a higher price', async () => {
    const h = await morningPlant({cheap: true});
    h.config.gridTariffRules = [1, 2, 3, 4].flatMap(quarter => [
        {quarter, from: '00:00', to: '00:30', level: 'low'},
        {quarter, from: '00:30', to: '24:00', level: 'standard'}
    ]);
    await h.advance(3);
    const beginning = date('2026-11-28T00:00'), ending = date('2026-11-28T00:30');
    const pts = forecastTrip(h).filter(s => s.valueW > 0);
    const cheap = pts.filter(s => s.timestamp >= beginning && s.timestamp < ending);
    assert.deepEqual(cheap.map(s => s.currentA), [20, 20]);
    assert.ok(pts.every(s => s.timestamp < localMorning));
    assert.ok(Math.abs(pts.reduce((wh, s) => wh + s.valueW / 4, 0) - 5000 / 0.9) < 1);
    assert.ok(pts.some(s => s.timestamp >= ending));
});

test('without departure control, the daily minimum still runs and daytime surplus can reach max', async () => {
    const h = await morningPlant({soc:55, trip:{date:'2026-11-28',time:'05:00',soc:80,allowGrid:true}});
    h.config.wb2DeadlineEnabled = false;
    await h.advance(3);
    assert.equal(h.value(root + 'DepartureTimestamp'), 0);
    assert.equal(h.value(root + 'TargetSoC_pct'), 90);
    assert.equal(plan(h).morning.at, localMorning);
    h.setSurplus(6500);
    await h.advance(75);
    assert.ok(h.physical().wbPowerW >= 1380, h.diagnostic());
    await at(h, h.now() + 1000, 90);
    assert.equal(h.value(root + 'Release'), false);
    assert.equal(h.physical().wbPowerW, 0, h.diagnostic());
});

const hamburg = {date: '2026-11-30', time: '06:00', soc: 100, allowGrid: true};
const hamburgDeadline = date('2026-11-30T06:00');
const nightTariff = [1, 2, 3, 4].flatMap(quarter => [
    {quarter, from: '00:00', to: '05:00', level: 'low'},
    {quarter, from: '05:00', to: '23:00', level: 'standard'},
    {quarter, from: '23:00', to: '24:00', level: 'low'}
]);

test('two daily minima share the same cheap block without overlapping their scheduled grid load', async () => {
    const evening = date('2026-12-03T19:55'), start = date('2026-12-03T23:00');
    const second = date('2026-12-04T04:15'), end = date('2026-12-04T05:00');
    const h = await plant({initialTime: evening, startDelayS: 0, split: false, initialSurplusW: 0,
        wallboxIndex: 2, mii: true, sourceQuality: 0,
        nativeConfig: {wallboxParallelChargingEnabled: true, dhwControlEnabled: false,
            wb0DeadlineEnabled: true, wb2DeadlineEnabled: true, wb0MinimumSocByDepartureEnabled: true,
            wb2MinimumSocByDepartureEnabled: true, wb2CommissioningMaxA: 23, wb2TaperEnabled: false,
            gridFeeSource: 'schedule', gridTariffYear: 2026, gridTariffBasis: 'gross',
            gridTariffLowCt: 1, gridTariffStandardCt: 12, gridTariffHighCt: 20, gridTariffRules: nightTariff}});
    h.own('Devices.MyPV_DHW.Present', false);
    h.own('Config.VehicleChargingEfficiency_pct', 90);
    for (const [wb, capacity, soc] of [[0, 90.99, 49], [2, 90, 37]]) {
        h.own(`Config.Wallbox${wb}VehicleCapacity_kWh`, capacity);
        h.own(`Config.Wallbox${wb}PriceChargingEnabled`, false);
        h.own(`Config.Wallbox${wb}MaxPower_W`, 5290);
        h.own(`Vehicles.Wallbox${wb}.MobilityReserve_pct`, 20);
        h.put(`DP_WB${wb}_SOC`, soc); h.put(`DP_WB${wb}_MIN_SOC`, 50); h.put(`DP_WB${wb}_TARGET`, 90);
    }
    h.run("CFG.dp.dynamicEnergyPriceEnabled='';CFG.dp.dynamicGridFeeEnabled=''");
    h.own('Config.DynamicEnergyPriceEnabled', false);
    h.own('Config.DynamicGridFeeEnabled', true);
    await h.advance(12);
    const duty = wb => JSON.parse(h.value(`Vehicles.Wallbox${wb}.DeparturePlan_JSON`)).morning;
    assert.equal(duty(2).windows[0].from, start + 900000);
    assert.equal(duty(2).windows[0].powerW, 2300);
    assert.equal(duty(0).windows[0].from, second);
    const loads = [959,817,743,718,803,780,717,722,737,650,660,700,775,674,657,664,607,588,604,651,658,590,584,642];
    const revise = data => {
        data.house = data.house.map(s => ({...s, valueW: loads[(s.timestamp - start) / 900000] ?? 650}));
        h.own('Forecast.HouseLoad_48h_JSON', JSON.stringify(data.house));
        h.own('Forecast.PV_48h_JSON', JSON.stringify(data.pv));
        h.own('Forecast.LastUpdate', h.now());
    };
    const original = forecastTrip(h, undefined, data => {
        data.house = data.house.map(s => ({...s, valueW: loads[(s.timestamp - start) / 900000] ?? 650}));
    });
    const peak = () => Math.max(...JSON.parse(h.value('Plan.GridPower_48h_JSON'))
        .filter(p => start <= p.timestamp && p.timestamp < end).map(p => p.valueW));
    const before = peak();
    const after = forecastTrip(h, undefined, revise);
    const moved = duty(2).windows[0];
    assert.equal(moved.from, start);
    assert.equal(moved.until, second);
    assert.equal(moved.powerW, 2530);
    assert.equal(duty(0).windows[0].from, second);
    const sum = points => points.reduce((wh, p) => wh + p.valueW / 4, 0);
    assert.ok(Math.abs(sum(original) - 13000) < 5);
    assert.ok(Math.abs(sum(after) - 13000) < 5);
    assert.ok(Math.abs(sum(JSON.parse(h.value('Plan.Wallbox0_48h_JSON'))) - 1011) < 5);
    assert.equal(before, 4270);
    assert.equal(peak(), 3489);
    // At the earlier start the same published schedule drives the real
    // allocator and the simulated output, not merely the chart.
    await h.replayAt(start + 1000, [['ems.0.Forecast.LastUpdate', start + 1000], ['DP_WB2_SOC', 37], ['DP_WB0_SOC', 49]]);
    assert.equal(duty(2).windows[0].powerW, 2530, JSON.stringify([duty(2), duty(0)]));
    await h.advance(150);
    assert.equal(h.physical().wbPowerW, 2530, h.diagnostic());
    assert.equal(h.physical().miiPowerW, 0, h.diagnostic());
    assert.equal(duty(2).windows[0].powerW, 2530);
    const later = start + 3600000;
    await h.replayAt(later, [['ems.0.Forecast.LastUpdate', later], ['DP_WB2_SOC', 39.53], ['DP_WB0_SOC', 49]]);
    assert.equal(duty(2).windows[0].powerW, 2530, 'the accepted duty survives the next quarter and SoC update');
    assert.equal(duty(2).windows[0].until, second);
    h.own('Forecast.LastUpdate', 0);
    await h.advance(5);
    assert.equal(duty(2).windows[0].powerW, 2530, 'missing load forecast alone cannot change an active reservation');
    h.own('Forecast.LastUpdate', h.now());
    // Loss of the partner's permission must not create a new command for it.
    h.put('DP_WB0_ALLOW', false);
    await h.advance(5);
    assert.equal(h.physical().miiPowerW, 0);
    assert.ok(!duty(2).windows.some(s => s.peakShift));
    const finished = second - 5 * 60000;
    await h.replayAt(finished, [['ems.0.Forecast.LastUpdate', finished], ['DP_WB2_SOC', 50], ['DP_WB0_ALLOW', true], ['DP_WB0_SOC', 49]]);
    await h.advance(30);
    assert.equal(h.physical().wbPowerW, 0, h.diagnostic());
    await h.replayAt(second + 1000, [['ems.0.Forecast.LastUpdate', second + 1000], ['DP_WB2_SOC', 50], ['DP_WB0_SOC', 49]]);
    await h.advance(30);
    assert.equal(h.physical().miiPowerW, 1380, h.diagnostic());
    assert.equal(h.physical().wbPowerW, 0);
});

async function sundayNightPair(rules = nightTariff, capA = 23, plantOptions = {}) {
    const h = await plant({initialTime: date('2026-12-06T14:00'), startDelayS: 0, split: false,
        initialSurplusW: 0, wallboxIndex: 1, mii: true, sourceQuality: 0, ...plantOptions,
        nativeConfig: {wallboxParallelChargingEnabled: true, dhwControlEnabled: false,
            wb0DeadlineEnabled: true, wb1DeadlineEnabled: true, wb0MinimumSocByDepartureEnabled: true,
            wb1MinimumSocByDepartureEnabled: true, wb0CommissioningMaxA: capA, wb1CommissioningMaxA: capA,
            wb0TaperEnabled: false, wb1TaperEnabled: false, gridFeeSource: 'schedule', gridTariffYear: 2026,
            gridTariffBasis: 'gross', gridTariffLowCt: 0.71, gridTariffStandardCt: 7.19, gridTariffHighCt: 10.01, gridTariffRules: rules}});
    h.own('Devices.MyPV_DHW.Present', false);
    h.own('Config.VehicleChargingEfficiency_pct', 90);
    h.put('DP_WB_PRIORITY', 0);
    for (const [wb, capacity, soc, min, target] of [[0, 32.3, 72, 75, 80], [1, 90, 48, 50, 90]]) {
        h.own(`Config.Wallbox${wb}VehicleCapacity_kWh`, capacity);
        h.own(`Config.Wallbox${wb}MaxPower_W`, capA * 230);
        h.own(`Vehicles.Wallbox${wb}.MaxCurrent1P_A`, capA);
        h.own(`Vehicles.Wallbox${wb}.MobilityReserve_pct`, 20);
        h.own(`Config.Wallbox${wb}PriceChargingEnabled`, false);
        h.put(`DP_WB${wb}_SOC`, soc);
        h.put(`DP_WB${wb}_MIN_SOC`, min);
        h.put(`DP_WB${wb}_TARGET`, target);
    }
    h.own('Vehicles.Wallbox0.DepartureTrip_JSON', JSON.stringify({date: '2026-12-04', time: '15:00', soc: 80, allowGrid: true}));
    h.run("CFG.dp.dynamicEnergyPriceEnabled='';CFG.dp.dynamicGridFeeEnabled=''");
    h.own('Config.DynamicEnergyPriceEnabled', false);
    h.own('Config.DynamicGridFeeEnabled', true);
    h.own('Config.FixedEnergyComponent_ct_kWh', 21.70);
    await h.advance(12);
    refreshSundayForecast(h);
    return h;
}

function refreshSundayForecast(h, houseW = 700) {
    forecastTrip(h, undefined, data => {
        data.house.forEach(slot => { slot.valueW = houseW; });
        h.own('Forecast.HouseLoad_48h_JSON', JSON.stringify(data.house));
        h.own('Forecast.PV_48h_JSON', JSON.stringify(data.pv));
        h.own('Forecast.LastUpdate', h.now());
    }, 0);
}

const morningWindows = (h, wb) => JSON.parse(h.value(`Vehicles.Wallbox${wb}.DeparturePlan_JSON`)).morning.windows;
const chargeBeforeMorning = (h, wb) => JSON.parse(h.value(`Plan.Wallbox${wb}_48h_JSON`))
    .filter(p => p.timestamp < date('2026-12-07T06:00') && p.valueW > 0);

function checkMorningEnergy(points, neededWh) {
    const wh = points.reduce((total, point) => total + point.valueW / 4, 0);
    assert.ok(Math.abs(wh - neededWh) < 5, `expected ${neededWh} Wh, planned ${wh} Wh`);
}

test('December 6: the preferred Mii hands the low tariff to the EQV with fifteen minutes to spare', async () => {
    const h = await sundayNightPair();
    const lowStart = date('2026-12-06T23:00'), lowEnd = date('2026-12-07T05:00');
    const [mii, eqv] = [0, 1].map(wb => {
        const windows = morningWindows(h, wb);
        assert.equal(windows.length, 1, 'one continuous reservation per car');
        return windows[0];
    });
    assert.ok(lowStart <= mii.from && mii.until <= eqv.from, JSON.stringify({mii, eqv}));
    assert.ok(eqv.until <= lowEnd - 15 * 60000, 'leave a quarter-hour for delayed load pickup');
    const [first, second] = [0, 1].map(wb => chargeBeforeMorning(h, wb));
    assert.ok([...first, ...second].every(s => s.currentA === 6 && s.phases === 1));
    checkMorningEnergy(first, (75 - 72) * 32.3 * 10 / 0.9);
    checkMorningEnergy(second, (50 - 48) * 90 * 10 / 0.9);
    assert.ok(first.at(-1).timestamp < second[0].timestamp);
    const frame = async (when, miiSoc, eqvSoc) => {
        await h.replayAt(when, [['ems.0.Forecast.LastUpdate', when], ['DP_WB0_SOC', miiSoc], ['DP_WB1_SOC', eqvSoc]]);
        await h.advance(20);
    };
    await frame(mii.from + 1000, 72, 48);
    assert.equal(h.physical().miiPowerW, 1380, h.diagnostic());
    assert.equal(h.physical().wbPowerW, 0);
    await frame(mii.from + 30 * 60000, 74, 48);
    assert.equal(h.physical().miiPowerW, 1380);
    assert.equal(morningWindows(h, 1)[0].from, eqv.from, 'meter and forecast updates keep the second slot');
    await frame(mii.until - 60000, 75, 48);
    assert.equal(h.physical().miiPowerW, 0);
    await frame(eqv.from + 1000, 75, 48);
    assert.equal(h.physical().wbPowerW, 1380, JSON.stringify({windows: morningWindows(h, 1),
        mustCharge: h.value('Vehicles.Wallbox1.MustCharge')}));
    assert.equal(h.physical().miiPowerW, 0);
});

const shortNightTariff = [1, 2, 3, 4].flatMap(quarter => [
    {quarter, from: '00:00', to: '03:00', level: 'standard'},
    {quarter, from: '03:00', to: '05:00', level: 'low'},
    {quarter, from: '05:00', to: '24:00', level: 'standard'}
]);

test('a short low-price window keeps parallel morning charging when sequential energy would spill into standard price', async () => {
    const h = await sundayNightPair(shortNightTariff, 6);
    const [mii, eqv] = [0, 1].map(wb => chargeBeforeMorning(h, wb));
    const start = date('2026-12-07T03:00'), end = date('2026-12-07T05:00');
    assert.ok([...mii, ...eqv].every(p => p.timestamp >= start && p.timestamp < end));
    assert.ok(mii.some(p => eqv.some(q => q.timestamp === p.timestamp)), 'both are needed during the same cheap quarters');
    checkMorningEnergy(mii, (75 - 72) * 32.3 * 10 / 0.9);
    checkMorningEnergy(eqv, (50 - 48) * 90 * 10 / 0.9);
});

const sundayLowStart = date('2026-12-06T23:00'), mondayLowEnd = date('2026-12-07T05:00');

// Simulate the EQE's output driver and phase acknowledgements. The Mii and EQV
// keep their real deficits in the forecast when the EQE returns at 18:32.
async function sundayNightWithEqe({max1pA = 20, switchable = true, phaseBiasW = [0, 0, 0], lpcLimitW = null,
    day = '2026-12-06'} = {}) {
    const h = await sundayNightPair(nightTariff, 32, {initialTime: date(day + 'T14:00'),
        wallboxIndex: 2, directionalHouseMeter: true,
        initialWallboxPhaseMode: switchable ? 1 : null, phaseResponseDelayMs: switchable ? 20000 : null, phaseBiasW, lpcLimitW});
    await h.replayAt(date(day + 'T18:32'));
    Object.assign(h.config, {wb0SinglePhaseGridPhase: 1, wb1SinglePhaseGridPhase: 2, wb2SinglePhaseGridPhase: 3,
        wb1Present: true, wb2DeadlineEnabled: true, wb2MinimumSocByDepartureEnabled: true, wb2CommissioningMaxA: 32,
        wb2TaperEnabled: false, wb2MaxCurrent1pA: max1pA, wb2MaxCurrent3pA: 32, wb2MaxPowerW: 22000});
    h.own('Config.HouseConnectionWorkingLimit_A', 46);
    h.own('Config.HouseConnectionFuse_A', 50);
    h.own('Devices.Wallbox1.Present', true);
    h.put('DP_WB1_CAR', 2);
    h.put('DP_WB2_CAR', 2); h.put('DP_WB2_SOC', 28);
    h.put('DP_WB2_MIN_SOC', 50); h.put('DP_WB2_TARGET', 90);
    h.own('Config.Wallbox2VehicleCapacity_kWh', 90.6);
    h.own('Config.Wallbox2MaxPower_W', 22000);
    h.own('Vehicles.Wallbox2.MobilityReserve_pct', 20);
    h.own('Vehicles.Wallbox2.MaxCurrent1P_A', max1pA);
    h.own('Vehicles.Wallbox2.MaxCurrent3P_A', 32);
    h.own('Config.Wallbox2PriceChargingEnabled', false);
    await h.advance(12);
    refreshSundayForecast(h);
    return h;
}

function checkSundayNightGoals(h) {
    for (const [wb, wh] of [[0, 3 * 32.3 * 10 / 0.9], [1, 2 * 90 * 10 / 0.9], [2, 22 * 90.6 * 10 / 0.9]]) {
        const points = chargeBeforeMorning(h, wb);
        checkMorningEnergy(points, wh);
        const outside = points.filter(p => p.timestamp < sundayLowStart || p.timestamp >= mondayLowEnd);
        assert.deepEqual(outside.map(p => [p.timestamp, p.valueW]), [], `wallbox ${wb} uses a more expensive quarter`);
    }
}

test('returning EQE buys all 22 kWh in the low tariff alongside the two smaller morning duties', async () => {
    const h = await sundayNightWithEqe();
    checkSundayNightGoals(h);
    const eqe = chargeBeforeMorning(h, 2);
    assert.ok(eqe.every(p => p.phases === 1 && p.currentA <= 20), 'the single phase is sufficient');
    assert.ok(eqe.some(p => p.currentA >= 17), '15 A on one phase cannot deliver the required energy');
    const mii = chargeBeforeMorning(h, 0), eqv = chargeBeforeMorning(h, 1);
    assert.ok(mii.at(-1).timestamp < eqv[0].timestamp,
        'small requirements can keep the preferred Mii first and avoid three simultaneous starts');
    assert.ok([0, 1].some(wb => chargeBeforeMorning(h, wb).some(p => eqe.some(q => q.timestamp === p.timestamp))),
        'use separate phases in parallel before buying an expensive quarter');
    await h.replayAt(date('2026-12-06T21:30'));
    refreshSundayForecast(h);
    await h.advance(60);
    assert.equal(h.physical().wbPowerW, 0, 'no standard-price EQE output at the previous false latest start');
    const start = chargeBeforeMorning(h, 2)[0].timestamp;
    await h.replayAt(start - 10000);
    refreshSundayForecast(h);
    await h.advance(180);
    assert.ok(h.physical().amps >= 17 && h.physical().amps <= 20 && h.physical().wbPowerW > 0, h.diagnostic());
    assert.deepEqual(h.trace.at(-1).phaseImportW, [0, 0, h.physical().wbPowerW], 'EQE power is measured on L3');
});

test('upgrading during a legacy standard-price charge releases it until the low tariff starts', async () => {
    const h = await sundayNightWithEqe();
    const oldStart = date('2026-12-06T21:30');
    await h.replayAt(oldStart + 10 * 60000, [], {allocate: false, output: false});
    const key = 'Vehicles.Wallbox2.DeparturePlan_JSON';
    const plan = JSON.parse(h.value(key));
    Object.assign(plan.morning, {latestStart: oldStart, powerW: 46 * 230 / 3, windows: [
        {from: oldStart, until: sundayLowStart, ct: 28.89},
        {from: sundayLowStart, until: mondayLowEnd, ct: 22.41}
    ]});
    h.own(key, JSON.stringify(plan));
    h.setWallboxPhysical(2, {allow: 1, amps: 15});
    refreshSundayForecast(h);
    await h.advance(60);
    assert.equal(h.physical().wbPowerW, 0);
    assert.equal(morningWindows(h, 2)[0].from, sundayLowStart);
    checkSundayNightGoals(h);
});

test('a single-phase shortfall can be covered in the low tariff after the three-phase ACK', async () => {
    const h = await sundayNightWithEqe({max1pA: 14});
    checkSundayNightGoals(h);
    const eqe = chargeBeforeMorning(h, 2);
    assert.ok(eqe.some(p => p.phases === 3));
    const firstThree = eqe.find(p => p.phases === 3).timestamp;
    await h.replayAt(firstThree - 10000);
    refreshSundayForecast(h);
    await h.advance(90);
    const request = h.trace.find(p => p.requestedPhases === 3 && p.at >= firstThree - 10000);
    const started = h.trace.find(p => p.wbW > 0 && p.at >= firstThree - 10000);
    assert.ok(request && started, h.diagnostic());
    assert.ok(started.at >= request.at + 20000, 'wait for the actual three-phase acknowledgement');
    assert.equal(started.physicalPhases, 3);
    assert.ok(h.trace.every(p => !p.physicalAllow || p.physicalPhases === 3));
});

test('a morning tariff window cannot energize three phases if another phase loses its headroom', async () => {
    const phaseBiasW = [0, 0, 0];
    const h = await sundayNightWithEqe({max1pA: 14, phaseBiasW});
    const first = chargeBeforeMorning(h, 2).find(p => p.phases === 3);
    assert.ok(first, 'the unrestricted forecast can use three phases');
    phaseBiasW[1] = 43 * 230; // Only 3 A of the 46 A working limit remain on L2.
    await h.replayAt(first.timestamp - 10000);
    refreshSundayForecast(h);
    await h.advance(90);
    assert.ok(h.trace.every(p => p.wbW === 0 || p.physicalPhases === 1), h.diagnostic());
});

test('an EQE without a usable phase switch can still use the deadline fallback when the low tariff is too short', async () => {
    const h = await sundayNightWithEqe({max1pA: 14, switchable: false});
    const eqe = chargeBeforeMorning(h, 2);
    checkMorningEnergy(eqe, 22 * 90.6 * 10 / 0.9);
    assert.ok(eqe.every(p => p.phases === 1 && p.currentA <= 14));
    assert.ok(eqe.some(p => p.timestamp < sundayLowStart || p.timestamp >= mondayLowEnd));
});

test('distinct house phases do not multiply a common operator power limit for morning charging', async () => {
    const h = await sundayNightWithEqe({lpcLimitW: 4200});
    const rows = JSON.parse(h.value('Plan.Allocation_48h_JSON'))
        .filter(p => p.timestamp < date('2026-12-07T06:00') && p.wallboxW > 0);
    assert.ok(rows.length > 0);
    for (const row of rows) {
        assert.equal(row.wallboxForecastLimits.consumptionW, 4200);
        assert.ok(row.wallboxCommandW.reduce((sum, w) => sum + w, 0) <= 4200);
    }
});

async function sundayNightWithGridLimit(houseW, lpcLimitW = null) {
    const h = await sundayNightWithEqe({lpcLimitW});
    for (const delay of [0, 8, 3]) {
        if (delay) await h.advance(delay);
        if (lpcLimitW !== null) {
            h.put('DP_LPC_STATE', 'limited');
            h.put('DP_LPC_LIMIT', lpcLimitW);
        }
        refreshSundayForecast(h, houseW);
    }
    return h;
}

test('a 7.36 kW house forecast leaves 14 A per phase and all three goals fit in the low tariff', async () => {
    const h = await sundayNightWithGridLimit(7360);
    checkSundayNightGoals(h);
    const plans = [0, 1, 2].map(wb => new Map(chargeBeforeMorning(h, wb).map(p => [p.timestamp, p])));
    assert.ok([...plans[2].values()].some(p => p.phases === 3 && p.currentA >= 6), 'the EQE needs three phases');
    const rows = JSON.parse(h.value('Plan.Allocation_48h_JSON')).filter(p =>
        p.timestamp >= sundayLowStart && p.timestamp < mondayLowEnd);
    for (const row of rows) {
        const perPhaseW = [0, 0, 0];
        row.wallboxCommandW.forEach((powerW, wb) => {
            if (plans[wb].get(row.timestamp)?.phases === 3) {
                for (let phase = 0; phase < 3; phase++) perPhaseW[phase] += powerW / 3;
            } else {
                perPhaseW[wb] += powerW; // Mii on L1, EQV on L2, EQE on L3.
            }
        });
        assert.deepEqual(row.wallboxForecastLimits.phaseW, [3220, 3220, 3220]);
        assert.ok(perPhaseW.every(w => w <= 14 * 230), JSON.stringify({timestamp: row.timestamp, perPhaseW}));
    }
});

for (const limitW of [6000, 7000]) {
    test(`a shared ${limitW / 1000} kW operator limit can serve all three morning goals inside the low tariff`, async () => {
        const h = await sundayNightWithGridLimit(700, limitW);
        checkSundayNightGoals(h);
        const rows = JSON.parse(h.value('Plan.Allocation_48h_JSON')).filter(p =>
            p.timestamp >= sundayLowStart && p.timestamp < mondayLowEnd);
        assert.ok(rows.some(p => p.wallboxCommandW.filter(w => w > 0).length >= 2), 'parallel charging is necessary');
        for (const row of rows) {
            assert.equal(row.wallboxForecastLimits.consumptionW, limitW);
            assert.ok(row.wallboxCommandW.reduce((sum, w) => sum + w, 0) <= limitW, JSON.stringify(row.wallboxCommandW));
        }
    });
}

test('a 02:16 SoC refresh while the Mii charges keeps the remaining EQE energy inside the 6 kW low tariff', async () => {
    const h = await sundayNightWithGridLimit(700, 6000);
    const now = date('2026-12-07T02:16');
    const soc = [[72, 32.3], [48, 90], [28, 90.6]].map(([initial, capacity], wb) => {
        const deliveredWh = chargeBeforeMorning(h, wb).reduce((sum, p) => {
            const elapsed = Math.min(900000, Math.max(0, now - p.timestamp));
            return sum + p.valueW * elapsed / 3600000;
        }, 0);
        return initial + deliveredWh * 0.9 / (capacity * 10);
    });
    assert.ok(soc[0] > 72 && soc[0] < 75, 'the Mii is partway through its reservation');
    await h.replayAt(now, [['DP_LPC_STATE', 'limited'], ['DP_LPC_LIMIT', 6000],
        ...soc.map((value, wb) => [`DP_WB${wb}_SOC`, value])]);
    refreshSundayForecast(h);
    await h.advance(60);
    refreshSundayForecast(h);
    const points = chargeBeforeMorning(h, 2);
    assert.ok(points.length && points.every(p => p.timestamp < mondayLowEnd), 'no EQE energy spills beyond 05:00');
    assert.ok(points.some(p => p.phases === 1 && p.currentA > 14), 'a single other wallbox can leave more than 14 A');
    const remainingWh = (50 - soc[2]) * 90.6 * 10 / 0.9;
    const plannedWh = points.reduce((sum, p) => sum + p.valueW *
        (p.timestamp + 900000 - Math.max(p.timestamp, h.now())) / 3600000, 0);
    assert.ok(Math.abs(plannedWh - remainingWh) < 5, `expected ${remainingWh} Wh, planned ${plannedWh} Wh`);
    h.put('DP_LPC_STATE', 'limited');
    h.put('DP_LPC_LIMIT', 6000);
    await h.advance(60);
    const outputs = h.physical();
    assert.ok(outputs.miiPowerW > 0 && outputs.wbPowerW > 14 * 230, h.diagnostic());
    assert.ok(outputs.miiPowerW + outputs.wbPowerW <= 6000);
});

test('a third car joining a staged night is included and an updated preference goes first', async () => {
    const h = await sundayNightPair();
    // The EQE arrives while the existing Mii/EQV reservations are still in the future.
    Object.assign(h.config, {wb2Present: true, wb2MinimumSocByDepartureEnabled: true, wb2CommissioningMaxA: 20});
    h.own('Devices.Wallbox2.Present', true);
    h.own('Vehicles.Wallbox2.MobilityReserve_pct', 20);
    h.own('Config.Wallbox2VehicleCapacity_kWh', 90.6);
    h.put('DP_WB2_CAR', 2);
    h.put('DP_WB2_SOC', 49);
    h.put('DP_WB2_MIN_SOC', 50);
    h.put('DP_WB_PRIORITY', 2);
    await h.advance(10);
    const slots = [0, 1, 2].map(wb => ({wb, ...morningWindows(h, wb)[0]})).sort((a, b) => a.from - b.from);
    assert.equal(slots[0].wb, 2, JSON.stringify(slots));
    assert.ok(slots[0].until <= slots[1].from && slots[1].until <= slots[2].from, JSON.stringify(slots));
    assert.ok(slots[2].until <= date('2026-12-07T04:45'));
});

test('a tariff revision releases an early reservation that would now buy at the standard price', async () => {
    const h = await sundayNightPair();
    const start = date('2026-12-07T03:00'), end = date('2026-12-07T05:00');
    assert.ok(morningWindows(h, 0)[0].from < start);
    h.config.gridTariffRules = shortNightTariff;
    await h.advance(5);
    for (const wb of [0, 1]) {
        const slots = morningWindows(h, wb);
        assert.ok(slots.length && slots.every(s => s.from >= start && s.until <= end), JSON.stringify(slots));
    }
});

test('a newly booked EQV keeps charging across its deadline even during the Mii night reservation', async () => {
    const h = await sundayNightPair();
    const start = morningWindows(h, 0)[0].from;
    const departure = start + 10 * 60000;
    await h.replayAt(start + 1000, [['ems.0.Forecast.LastUpdate', start], ['DP_WB0_SOC', 72], ['DP_WB1_SOC', 48]]);
    await h.advance(20);
    assert.equal(h.physical().miiPowerW, 1380);
    const clock = new Date(departure).toTimeString().slice(0, 5);
    h.own('Vehicles.Wallbox1.DepartureTrip_JSON', JSON.stringify({date: '2026-12-07', time: clock, soc: 60, allowGrid: true}));
    await h.advance(50);
    assert.ok(h.physical().wbPowerW >= 1380, 'a new mandatory trip can start before its previous place in the queue');
    await h.replayAt(departure - 1000, [['DP_WB1_SOC', 49]]);
    await h.advance(21);
    assert.equal(JSON.parse(h.value('Vehicles.Wallbox1.DeparturePlan_JSON')).overdue, true);
    assert.ok(h.physical().wbPowerW >= 1380);
    h.put('DP_WB1_SOC', 60);
    await h.advance(20);
    assert.equal(h.physical().wbPowerW, 0);
});

test('a morning peak trial cannot exceed the available current, cross tariffs or displace a running duty', async () => {
    const h = await morningPlant();
    const choose = h.engineContext.morningPeakChoice;
    const start = date('2026-11-28T00:00'), end = start + 6 * 3600000, now = start - 3600000;
    const ct = 20, stepW = 230, block = {from: start, until: end, ct};
    const house = Array.from({length: 24}, (_, i) => ({timestamp: start + i * 900000, valueW: 600}));
    const duty = (index, wh, from, powerW, cap = 5290) => ({index, due: end - 900000,
        slot: {from, until: end, powerW, ct}, window: {hours: wh / cap / 0.8, hoursAt: w => wh / w,
            minA: 6, stepW, powerW: cap}});
    const long = duty(0, 13000, start + 900000, 2300), short = duty(2, 1011, end - 2700000, 1380);
    assert.equal(choose(now, long, short, block, house).slot.powerW, 2530);
    const capped = {...long, window: {...long.window, powerW: 2300}};
    assert.equal(choose(now, capped, short, block, house), null);
    assert.equal(choose(now, long, {...short, slot: {...short.slot, ct: 21}}, block, house), null);
    assert.equal(choose(now, {...long, running: true}, short, block, house), null);
    const taper = {...long, window: {...long.window, hoursAt: w => 12000 / w + 1000 / Math.min(w, 1380)}};
    assert.equal(choose(now, taper, short, block, house), null);
});

test('December 7: smooth the two overlapping cheap morning duties without changing their energy', async () => {
    const h = await sundayNightWithEqe();
    h.put('DP_WB0_SOC', 65);
    h.put('DP_WB1_SOC', 50);
    h.put('DP_WB2_SOC', 37);
    await h.advance(10);
    refreshSundayForecast(h);
    await h.advance(10);
    refreshSundayForecast(h);
    const points = [0, 2].map(wb => chargeBeforeMorning(h, wb));
    checkMorningEnergy(points[0], 3594.5); // the forecast rounds the modeled capacity to 32.35 kWh
    checkMorningEnergy(points[1], 13 * 90.6 * 10 / 0.9);
    assert.ok(points.flat().every(p => p.timestamp >= sundayLowStart && p.timestamp < mondayLowEnd && p.phases === 1));
    const windows = [0, 2].map(wb => morningWindows(h, wb));
    assert.ok(windows[1].length > 1 && windows[1].every(s => s.smoothPeer === 0), JSON.stringify(windows));
    assert.ok(windows[1].length <= 3, 'bound current changes');
    const peak = Math.max(...Array.from({length: 24}, (_, i) => sundayLowStart + i * 900000)
        .map(t => 700 + points.reduce((w, list) => w + (list.find(p => p.timestamp === t)?.valueW ?? 0), 0)));
    assert.ok(peak <= 3690, `forecast peak ${peak} W: ${JSON.stringify(windows)}`);
    // The actual power command follows the staged window. Simulate progress
    // to the overlap using the same energy as the frozen forecast, then check
    // that rolling SoC/forecast updates retain the lower stage.
    const start = windows[1][0].from;
    const overlap = windows[0][0].from;
    await h.replayAt(start + 1000, [['ems.0.Forecast.LastUpdate', start + 1000], ['DP_WB0_SOC', 65], ['DP_WB1_SOC', 50], ['DP_WB2_SOC', 37]]);
    await h.advance(150);
    assert.equal(h.physical().wbPowerW, windows[1][0].powerW, JSON.stringify({original: windows, rolling: [morningWindows(h, 0), morningWindows(h, 2)]}));
    const deliveredWh = points[1].filter(p => p.timestamp < overlap).reduce((sum, p) => sum + p.valueW / 4, 0);
    await h.replayAt(overlap + 1000, [['ems.0.Forecast.LastUpdate', overlap + 1000],
        ['DP_WB0_SOC', 65], ['DP_WB1_SOC', 50], ['DP_WB2_SOC', 37 + deliveredWh * 0.9 / (90.6 * 10)]]);
    refreshSundayForecast(h);
    await h.advance(150);
    const active = morningWindows(h, 2).find(s => s.from <= h.now() && h.now() < s.until);
    assert.equal(active?.powerW, windows[1].at(-1).powerW, JSON.stringify(morningWindows(h, 2)));
    assert.equal(h.physical().wbPowerW, windows[1].at(-1).powerW, h.diagnostic());
    assert.equal(h.physical().miiPowerW, 1380, h.diagnostic());
});

const decemberLowStart = date('2026-12-08T23:00'), decemberLowEnd = date('2026-12-09T05:00');
const decemberSoC = [55, 35, 38], decemberCapacity = [32.3, 90, 90.6];
const decemberHouseW = [756, 754, 723, 701, 767, 732, 654, 670, 646, 701, 691, 648,
    635, 648, 668, 699, 654, 618, 634, 650, 762, 656, 595, 604];

const december9 = {day: '2026-12-09', socValues: [38, 45, 34],
    house: [1000, 770, 829, 827, 745, 681, 756, 776, 675, 677, 693, 667,
        704, 639, 651, 637, 639, 633, 620, 649, 701, 590, 669, 668]};

function refreshDecemberForecast(h, {day = '2026-12-08', house = decemberHouseW} = {}) {
    const start = date(day + 'T23:00');
    forecastTrip(h, undefined, data => {
        for (const point of data.house) point.valueW = house[(point.timestamp - start) / 900000] ?? 700;
        h.own('Forecast.HouseLoad_48h_JSON', JSON.stringify(data.house));
        h.own('Forecast.PV_48h_JSON', JSON.stringify(data.pv));
        h.own('Forecast.LastUpdate', h.now());
    });
}

async function decemberNightTrio({duplicateLeg = false, day = '2026-12-08', socValues = decemberSoC, house} = {}) {
    const h = await sundayNightWithEqe({day});
    Object.assign(h.config, {wb0TaperEnabled: true, wallboxStartDelayS: 300, wallboxMinimumRunTimeS: 600});
    h.own('Config.WallboxStartDelay_s', 300);
    h.own('Config.WallboxMinimumRunTime_s', 600);
    if (duplicateLeg) h.config.wb2SinglePhaseGridPhase = 2;
    for (const [wb, soc] of socValues.entries()) h.put(`DP_WB${wb}_SOC`, soc);
    await h.advance(10);
    refreshDecemberForecast(h, {day, house});
    return h;
}

test('December 8: three morning minimums share a steady current and leave the last cheap quarter free', async () => {
    const h = await decemberNightTrio();
    const plans = [0, 1, 2].map(wb => JSON.parse(h.value(`Plan.Wallbox${wb}_48h_JSON`))
        .filter(p => p.timestamp < decemberLowEnd + 3600000 && p.valueW > 0));
    const reserveAt = decemberLowEnd - 900000;
    const windows = [0, 1, 2].map(wb => morningWindows(h, wb));
    const totals = [7172.25, 15000, 12077.75];
    for (const [wb, points] of plans.entries()) {
        checkMorningEnergy(points, totals[wb]);
        assert.ok(points.every(p => p.phases === 1 && p.timestamp >= decemberLowStart && p.timestamp < reserveAt),
            `wallbox ${wb} must finish in the cheap tariff with 15 minutes to spare: ${JSON.stringify(windows[wb])}`);
        assert.ok(windows[wb].length <= 2, 'at most one scheduled change per vehicle');
    }
    const grid = JSON.parse(h.value('Plan.GridPower_48h_JSON')).filter(p =>
        p.timestamp >= decemberLowStart && p.timestamp < decemberLowEnd);
    assert.equal(grid.length, 24);
    assert.ok(Math.max(...grid.map(p => p.valueW)) <= 6747, 'keep the previous peak including house load');
    // Compare every full quarter up to the earliest finish. The two final
    // quarters can include partial charges and the free recovery margin.
    for (const [i, point] of grid.slice(0, -2).entries())
        assert.equal(point.valueW - decemberHouseW[i], 26 * 230, `total vehicle power at quarter ${i}`);

    // Replay both sides of the common step with the original meter-based
    // progress. The plant simulates real go-e outputs for the Mii and EQE.
    const transition = windows[0][0].from;
    assert.ok(transition > decemberLowStart && transition < reserveAt, 'the Mii joins the other two');
    for (const moment of [decemberLowStart, transition]) {
        const readings = plans.map((points, wb) => {
            const deliveredWh = points.filter(p => p.timestamp < moment).reduce((sum, p) => sum + p.valueW / 4, 0);
            return [`DP_WB${wb}_SOC`, decemberSoC[wb] + deliveredWh * 0.9 / (decemberCapacity[wb] * 10)];
        });
        await h.replayAt(moment + 1000, [['ems.0.Forecast.LastUpdate', moment], ...readings]);
        refreshDecemberForecast(h);
        await h.advance(150);
        for (const [wb, slots] of windows.entries()) {
            const expected = slots.find(s => s.from <= moment && moment < s.until)?.powerW || 0;
            assert.equal(h.engineContext.vehicleState(wb).departureW, expected, `live request for wallbox ${wb}`);
            if (wb === 0) assert.equal(h.physical().miiPowerW, expected, h.diagnostic());
            if (wb === 2) assert.equal(h.physical().wbPowerW, expected, h.diagnostic());
        }
    }
});

test('December 9: use low-load quarters when 26 A just misses the three-car reserve', async () => {
    const h = await decemberNightTrio(december9);
    const start = date('2026-12-09T23:00'), end = start + 6 * 3600000;
    const plans = [0, 1, 2].map(wb => JSON.parse(h.value(`Plan.Wallbox${wb}_48h_JSON`))
        .filter(p => p.timestamp < end + 3600000 && p.valueW > 0));
    const windows = [0, 1, 2].map(wb => morningWindows(h, wb));
    for (const [wb, points] of plans.entries()) {
        checkMorningEnergy(points, [13283, 5000, 16111][wb]);
        assert.ok(points.every(p => p.phases === 1 && p.timestamp >= start && p.timestamp < end - 900000),
            JSON.stringify(windows));
    }
    const grid = JSON.parse(h.value('Plan.GridPower_48h_JSON')).filter(p =>
        p.timestamp >= start && p.timestamp < end);
    assert.equal(grid.length, 24);
    assert.ok(Math.max(...grid.map(p => p.valueW)) <= 6849, JSON.stringify(grid.map(p => p.valueW)));
    for (let i = 0; i < 23; i++) {
        const t = start + i * 900000;
        const expected = i === 0 ? [10, 0, 15] : i < 9 ? [12, 0, 14]
            : i >= 16 && i < 19 ? [9, 7, 11] : [9, 6, 11];
        const amps = windows.map(slots => (slots.find(s => s.from <= t && t < s.until)?.powerW ?? 0) / 230);
        assert.deepEqual(amps, expected, 'reserved currents at quarter ' + i);
        if (i < 22) assert.equal(grid[i].valueW, december9.house[i] + 230 * amps.reduce((a, b) => a + b));
    }
    // Exercise both sides of the actual handover with metered progress.
    for (const i of [0, 9, 16, 19]) {
        const t = start + i * 900000;
        const readings = plans.map((points, wb) => {
            const wh = points.filter(p => p.timestamp < t).reduce((sum, p) => sum + p.valueW / 4, 0);
            return [`DP_WB${wb}_SOC`, december9.socValues[wb] + wh * 0.9 / (decemberCapacity[wb] * 10)];
        });
        await h.replayAt(t + 1000, [['ems.0.Forecast.LastUpdate', t], ...readings]);
        refreshDecemberForecast(h, december9);
        await h.advance(30);
        for (const [wb, slots] of windows.entries()) {
            const expected = slots.find(s => s.from <= t && t < s.until)?.powerW ?? 0;
            assert.equal(h.engineContext.vehicleState(wb).departureW, expected, 'live wallbox ' + wb + ' at quarter ' + i);
        }
    }
});

test('December 8: a corrected SoC redistributes all three remaining charges at the next quarter', async () => {
    const h = await decemberNightTrio();
    const t = date('2026-12-09T02:05'), next = date('2026-12-09T02:15');
    const soc = [64.45, 44.28, 44.43];
    const read = () => [0, 1, 2].map(wb => morningWindows(h, wb));
    const original = read();
    await h.replayAt(t, [['ems.0.Forecast.LastUpdate', t], ...soc.map((v, wb) => [`DP_WB${wb}_SOC`, v])]);
    refreshDecemberForecast(h);
    const revised = read();
    assert.ok(revised[0][0].smoothGroup, JSON.stringify(revised));
    assert.notEqual(revised[0][0].smoothGroup, original[0][0].smoothGroup);
    assert.equal(new Set(revised.flat().map(s => s.smoothGroup)).size, 1, 'one shared reservation');
    for (const [wb, slots] of revised.entries()) {
        assert.equal(slots[0].powerW, original[wb].at(-1).powerW, 'keep the present quarter');
        assert.equal(slots.at(-1).until, decemberLowEnd - 900000);
        const wh = slots.reduce((sum, s) => sum + s.powerW * (s.until - Math.max(t, s.from)) / 3600000, 0);
        const needWh = ([75, 50, 50][wb] - soc[wb]) * decemberCapacity[wb] * 10 / 0.9;
        assert.ok(wh >= needWh && wh < needWh + 65, JSON.stringify({wb, wh, needWh, slots}));
    }
    for (let at = next; at < decemberLowEnd - 900000; at += 900000) {
        const power = revised.reduce((sum, slots) => sum + slots.find(s => s.from <= at && at < s.until).powerW, 0);
        assert.ok(power <= 26 * 230 && power >= 24 * 230, String(power));
    }
    h.run('updateVehicles()');
    assert.deepEqual(read(), revised, 'identical readings keep the new group stable');
});

test('December 8: recover an EQE shortfall jointly within the cheap tariff', async () => {
    const h = await decemberNightTrio();
    const t = date('2026-12-09T03:30') + 1000;
    const soc = [69.7, 47.4, 46.4];
    await h.replayAt(t, [['ems.0.Forecast.LastUpdate', t], ...soc.map((v, wb) => [`DP_WB${wb}_SOC`, v])]);
    refreshDecemberForecast(h);
    const revised = [0, 1, 2].map(wb => morningWindows(h, wb));
    assert.ok(revised[0][0].smoothGroup, JSON.stringify(revised));
    assert.equal(new Set(revised.flat().map(s => s.smoothGroup)).size, 1);
    for (const [wb, slots] of revised.entries()) {
        assert.equal(slots.at(-1).until, decemberLowEnd, 'use the reserve for a shortfall only');
        const wh = slots.reduce((sum, s) => sum + s.powerW * (s.until - Math.max(t, s.from)) / 3600000, 0);
        assert.ok(wh >= ([75, 50, 50][wb] - soc[wb]) * decemberCapacity[wb] * 10 / 0.9);
    }
    for (let at = t; at < decemberLowEnd; at += 900000) {
        const amps = revised.map(slots => slots.find(s => s.from <= at && at < s.until).powerW / 230);
        assert.ok(amps.every(a => a >= 6 && a <= 20) && amps.reduce((a, b) => a + b) <= 26, String(amps));
    }
    h.run('updateVehicles()');
    assert.deepEqual([0, 1, 2].map(wb => morningWindows(h, wb)), revised);

    // At 04:00 the updated deficits no longer fit if the first quarter is
    // frozen. Reallocate now, counting only the unelapsed part of that slot.
    const urgentAt = date('2026-12-09T04:00') + 1000;
    const corrected = [71.5, 47.2, 47.3];
    await h.replayAt(urgentAt, [['ems.0.Forecast.LastUpdate', urgentAt],
        ...corrected.map((v, wb) => [`DP_WB${wb}_SOC`, v])]);
    refreshDecemberForecast(h);
    const urgent = [0, 1, 2].map(wb => morningWindows(h, wb));
    assert.ok(urgent[0][0].smoothGroup, JSON.stringify(urgent));
    assert.equal(new Set(urgent.flat().map(s => s.smoothGroup)).size, 1);
    for (const [wb, slots] of urgent.entries()) {
        assert.equal(slots.at(-1).until, decemberLowEnd);
        const wh = slots.reduce((sum, s) => sum + s.powerW * (s.until - Math.max(urgentAt, s.from)) / 3600000, 0);
        assert.ok(wh >= ([75, 50, 50][wb] - corrected[wb]) * decemberCapacity[wb] * 10 / 0.9);
    }
    assert.equal(urgent.reduce((sum, slots) => sum + slots[0].powerW, 0), 30 * 230);
});

test('a scheduled load moves the flexible three-car boost away from the busy quarter', async () => {
    const h = await decemberNightTrio(december9);
    const at = date('2026-12-10T03:15');
    const total = () => december9.socValues.reduce((sum, soc, wb) => {
        const slots = h.engineContext.datedWallboxChargePlan(wb, h.now(), soc).morning.windows;
        const active = slots.find(s => s.from <= at && at < s.until);
        assert.ok(active?.smoothGroup);
        return sum + active.powerW / 230;
    }, 0);
    assert.equal(total(), 27);
    const grid = JSON.parse(h.value('Plan.GridPower_48h_JSON'));
    grid.find(p => p.timestamp === at).valueW += 600;
    h.own('Plan.GridPower_48h_JSON', JSON.stringify(grid));
    assert.equal(total(), 25);
    h.own('Control.GridOperatorLimitActive', true);
    assert.ok(h.engineContext.datedWallboxChargePlan(0, h.now(), 38).morning.windows.every(s => !s.smoothGroup));
});

test('a newly planned non-vehicle load can revoke a future three-car handover', async () => {
    const h = await decemberNightTrio();
    const planned = () => h.engineContext.datedWallboxChargePlan(1, h.now(), 35).morning.windows;
    assert.ok(planned().some(s => s.smoothGroup), 'the original evening plan contains the group reservation');
    const grid = JSON.parse(h.value('Plan.GridPower_48h_JSON'));
    // A later appliance or storage plan adds 2 kW at 23:15; the independent
    // charges use less grid capacity then than the proposed joint start.
    const extra = grid.find(p => p.timestamp === decemberLowStart + 900000);
    extra.valueW += 2000;
    h.own('Plan.GridPower_48h_JSON', JSON.stringify(grid));
    assert.ok(planned().every(s => !s.smoothGroup), 'retain the lower independent peak on the revised grid profile');
    extra.valueW -= 2000;
    h.own('Plan.GridPower_48h_JSON', JSON.stringify(grid));
    assert.ok(planned().some(s => s.smoothGroup), 'the same reservation fits again once the extra load is removed');
});

test('a three-car start respects the phase watt ceiling at a nonstandard nominal voltage', async () => {
    const h = await decemberNightTrio();
    h.own('Plan.Valid', false);
    const from = decemberLowStart, until = decemberLowEnd, stepW = 240;
    const block = {from, until, ct: 20};
    const house = Array.from({length: 24}, (_, i) => ({timestamp: from + i * 900000, valueW: 720}));
    function schedule(limitA) {
        const duties = [31, 59, 59].map((ah, index) => ({index, due: until,
            slot: {from: index === 0 ? from + 3 * 900000 : from, until, ct: block.ct, powerW: (index === 0 ? 6 : 10) * stepW},
            window: {phases: 1, stepW, minA: 6, powerW: 32 * stepW, limitA, operatorW: Infinity,
                hoursAt: w => ah * stepW / w, hours: ah / 32 / 0.8}}));
        return h.engineContext.smoothMorningTrio(h.now(), duties, block, house);
    }
    assert.ok(schedule(17), 'two 13 A starts fit below the forecast phase ceiling');
    assert.equal(schedule(16), null, '720 W of house load plus 13 A at 240 V exceeds 16 × 230 W on one leg');
});

test('three morning minimums on two house phases keep their independently limited schedules', async () => {
    const h = await decemberNightTrio({duplicateLeg: true});
    const windows = [0, 1, 2].map(wb => morningWindows(h, wb));
    assert.ok(windows.every(slots => slots.length && slots.every(s => s.smoothGroup === undefined)));
    // The original independent window still reaches the tariff boundary.
    assert.ok(windows.some(slots => slots.at(-1).until === decemberLowEnd));
});

test('smooth two morning duties only with fresh house data, distinct phases and no active operator cap', async () => {
    const h = await morningPlant();
    h.config.wb0SinglePhaseGridPhase = 1;
    h.config.wb2SinglePhaseGridPhase = 3;
    const start = date('2026-11-28T00:00'), end = start + 6 * 3600000, now = start - 3600000;
    const block = {from: start, until: end, ct: 20};
    const house = Array.from({length: 24}, (_, i) => ({timestamp: start + i * 900000, valueW: 700}));
    const make = (index, wh, from, powerW) => ({index, due: end - 900000,
        slot: {from, until: end, powerW, ct: block.ct}, window: {hours: wh / 4600 / 0.8, hoursAt: w => wh / w,
            minA: 6, stepW: 230, powerW: 4600, limitA: 46, phases: 1, operatorW: Infinity}});
    const long = make(2, 13089, start + 900000, 2300), short = make(0, 3594.5, start + 13 * 900000, 1380);
    const select = h.engineContext.smoothMorningPair;
    const result = select(now, [long, short], block, house);
    assert.ok(result && result[2].length > 1);
    assert.equal(select(now, [long, short], block, null), null);
    assert.equal(select(now, [{...long, running: true}, short], block, house), null);
    assert.equal(select(now, [{...long, window: {...long.window, operatorW: 4200}}, short], block, house), null);
    assert.equal(select(now, [long, {...short, slot: {...short.slot, ct: 21}}], block, house), null);
    h.config.wb2SinglePhaseGridPhase = 1;
    assert.equal(select(now, [long, short], block, house), null);
});

test('only an existing grant in the same cheap block needs a minute of slack to step down', async () => {
    const now = date('2026-12-02T04:50'), end = date('2026-12-02T05:00');
    const h = await morningPlant({start: now - 60000, cheap: true});
    h.config.gridTariffRules = nightTariff;
    const prices = h.engineContext.readPriceContext(now);
    const ct = h.engineContext.evaluatePriceAt(now, prices).totalCt;
    const running = {from: now - 300000, until: end, ct, powerW: 2300};
    function current(energyWh, grantW = 2300, previous = running, maxA = 23) {
        const powerW = maxA * 230, window = {minA: 6, stepW: 230, powerW,
            hours: energyWh / powerW / 0.8, hoursAt: watts => energyWh / watts};
        const slots = h.engineContext.morningTariffWindows(now, date('2026-12-02T06:00'), window, prices, previous, grantW);
        const active = slots.find(s => s.from <= now && now < s.until);
        return (active.powerW ?? powerW) / 230;
    }
    const nearlyFull = 9 * 230 * 570 / 3600;
    assert.equal(current(nearlyFull), 10);
    assert.equal(current(nearlyFull, 0), 9);
    assert.equal(current(nearlyFull, 2300, {...running, ct: ct + 1}), 9);
    assert.equal(current(nearlyFull, 2300, running, 9), 9);
    assert.equal(current(9 * 230 * 540 / 3600), 9, 'the lower stage leaves one full minute');
    assert.equal(current(10.5 * 230 / 6), 11, 'additional energy is funded immediately');
});

test('the EQE keeps its metered 11 A near the end of the cheap quarter and raises current when more energy is due', async () => {
    const start = date('2026-12-08T04:50'), end = date('2026-12-08T05:00');
    const h = await morningPlant({start, cheap: true, soc: 49.4});
    h.config.gridTariffRules = nightTariff;
    h.config.wb2PhaseControlMode = 'ems';
    h.config.wb2PhaseModeId = 'goe.phase';
    h.own(root + 'PhaseSwitchEnabled', true);
    h.own(root + 'MaximumPhases', 3);
    h.put('goe.phase', 1);
    h.own('Config.Wallbox2MaxPower_W', 22000);
    h.own('Config.Wallbox2VehicleCapacity_kWh', 90.6);
    h.own('Config.VehicleChargingEfficiency_pct', 90);
    const prices = h.engineContext.readPriceContext(start);
    const ct = h.engineContext.evaluatePriceAt(start, prices).totalCt;
    const connectedSince = h.engineContext.wallboxConnectionSince(2);
    const running = {from: date('2026-12-08T04:45'), until: end, ct, powerW: 11 * 230};
    h.own(root + 'DeparturePlan_JSON', JSON.stringify({morning: {
        target: 50, at: date('2026-12-08T06:00'), latestStart: running.from, connectedSince, windows: [running]}}));
    function schedule(at, meterKWh) {
        // Reconstruct both SoC inputs from the EQE's session ledger and AC meter.
        const soc = 49.68927152317881 + (meterKWh - 13.072463888888889) * 0.90 / 90.6 * 100;
        const sample = {valid: true, value: soc, timestamp: at, morningPacingSoc: soc + 0.29661975717436206};
        const plan = h.engineContext.datedWallboxChargePlan(2, at, soc, null, true, sample);
        h.own(root + 'DeparturePlan_JSON', JSON.stringify(plan));
        const morning = plan.morning;
        const active = morning.windows.find(slot => slot.from <= at && at < slot.until);
        assert.ok(active || morning.latestStart <= at, 'the morning charge is due');
        return {watts: active?.powerW ?? morning.powerW, phases: morning.phases ?? 1, windows: morning.windows};
    }
    // At each of the three recorded seconds, consecutive planner calls can
    // straddle the binary rounding boundary with identical meter readings.
    const pulses = [['04:51:18', 12.777633333333334], ['04:51:42', 12.794516666666667], ['04:52:06', 12.812016666666667]];
    for (const [clock, meterKWh] of pulses) {
        const at = date('2026-12-08T' + clock);
        h.engineContext.rememberLiveDepartureGrant({index: 2, minimumSocPct: 50}, 2530, 2530, 1, 230, at);
        const stages = Array.from({length: 16}, (_, ms) => schedule(at + ms, meterKWh));
        assert.deepEqual([...new Set(stages.map(s => s.watts))], [11 * 230], clock);
        assert.ok(stages.every(s => s.phases === 1), clock);
        assert.ok(stages.every(s => s.windows.length === 1 && s.windows[0].until === end), clock);
    }
    // At 49.46%, the independently qualified deficit no longer fits at
    // 20 A on one phase. The lowest three-phase stage reserves 4140 W.
    const catchUp = [['04:52:59.042', 12.846277777777777], ['04:53:00.149', 12.849675], ['04:53:06.171', 12.853458333333334]];
    for (const [clock, meterKWh] of catchUp) {
        const raised = schedule(date('2026-12-08T' + clock), meterKWh);
        assert.equal(raised.phases, 3);
        assert.equal(raised.watts, 3 * 6 * 230);
    }
    h.own(root + 'PhaseSwitchEnabled', false);
    h.config.wb2CommissioningMaxA = 9;
    const limited = schedule(date('2026-12-08T04:53:07'), catchUp.at(-1)[1]);
    assert.equal(limited.phases, 1);
    assert.equal(limited.watts, 9 * 230);
});

test('a rounded morning report cannot move a later reservation across a tariff gap', async () => {
    const now = date('2026-12-04T03:00'), end = date('2026-12-04T06:00');
    const h = await morningPlant({start: now - 60000, cheap: true});
    h.config.gridTariffRules = [1, 2, 3, 4].flatMap(quarter => [
        {quarter, from: '00:00', to: '03:30', level: 'low'},
        {quarter, from: '03:30', to: '04:00', level: 'standard'},
        {quarter, from: '04:00', to: '05:00', level: 'low'},
        {quarter, from: '05:00', to: '24:00', level: 'standard'}]);
    const prices = h.engineContext.readPriceContext(now);
    const ct = h.engineContext.evaluatePriceAt(now, prices).totalCt;
    const running = {from: now - 60000, until: now + 1800000, ct, powerW: 1380};
    const window = {minA: 6, stepW: 230, powerW: 4600, hours: 1850 / 4600 / 0.8, hoursAt: watts => 1850 / watts};
    const select = h.engineContext.morningTariffWindows;
    const regular = select(now, end, window, prices, running, 1380);
    assert.equal(regular.length, 2);
    assert.deepEqual(select(now, end, window, prices, running, 1380, watts => 1150 / watts), regular);
});

test('a running morning duty ignores brief one-amp deficits and uses the next sufficient amp across the tariff reserve boundary', async () => {
    const start = date('2026-12-04T00:27:24'), end = date('2026-12-04T05:00'), due = date('2026-12-04T06:00');
    const h = await morningPlant({start: start - 60000, cheap: true});
    h.config.gridTariffRules = nightTariff;
    const prices = h.engineContext.readPriceContext(start);
    const ct = h.engineContext.evaluatePriceAt(start, prices).totalCt;
    const base = {from: start - 900000, until: end, ct, powerW: 12 * 230};
    // Three morning duties share 46 A. Full feasible current is 15 A.
    // Needing just over 12 A puts the 20% full-power reserve into the dearer tier.
    function assess(seconds, secondsOverAt12A, running, grantW = 12 * 230, maxA = 46 / 3) {
        const now = start + seconds * 1000, cap = maxA * 230;
        const wh = ((end - now) / 1000 + secondsOverAt12A) * 12 * 230 / 3600;
        const hoursAt = watts => wh / Math.min(watts, Math.floor(maxA) * 230);
        const window = {minA: 6, stepW: 230, powerW: cap, hours: hoursAt(cap) / 0.8, hoursAt};
        const slots = h.engineContext.morningTariffWindows(now, due, window, prices, running, grantW);
        return {slots, active: slots.find(w => w.from <= now && now < w.until)};
    }
    const first = assess(0, 2, base);
    assert.ok(first.slots.some(w => w.ct > ct), 'the dearer contingency remains reserved');
    assert.equal(first.active.powerW, 12 * 230);
    const recovered = assess(2, -1, first.active);
    assert.equal(recovered.active.powerW, 12 * 230);
    assert.equal(recovered.active.raiseSince, undefined);
    const fromMaximum = assess(2, -1, {...base, powerW: 15 * 230}, 15 * 230);
    assert.equal(fromMaximum.active.powerW, 13 * 230, 'reduce a high grant once 13 A actually leaves a minute, even near the reserved tariff boundary');
    const next = assess(10, 4, recovered.active);
    assert.equal(assess(16, 5, next.active).active.powerW, 12 * 230);
    const stable = assess(40, 4, next.active);
    assert.equal(stable.active.powerW, 13 * 230);
    assert.equal(assess(41, 5, stable.active).active.powerW, 13 * 230, 'do not restart the wait while feedback catches up');
    assert.equal(assess(2, 120, first.active).active.powerW, 13 * 230, 'a real increase acts immediately');
    assert.equal(assess(2, 4, {...base, ct: ct + 1}).active.powerW, undefined, 'a revised tariff uses its normal full-power reservation');
    assert.equal(assess(2, 4, null, 0).active.powerW, undefined, 'a new mixed-price reservation starts at its feasible maximum');
    assert.equal(assess(2, 4, first.active, 0).active.powerW, 13 * 230, 'no previous usable grant');
    const lastHour = (end - start) / 1000 - 3600;
    const capped = assess(lastHour, 4, first.active, base.powerW, 10);
    assert.equal(capped.active.powerW ?? 10 * 230, 10 * 230, 'the current cap takes effect immediately');
    const urgent = assess(lastHour, 3600 / 4 - 15, first.active);
    assert.equal(urgent.active.powerW ?? 15 * 230, 15 * 230, 'a cheap block that barely fits at full current needs that current now');
});

for (const [name, capacity, target, averageA] of [['Mii', 32.3, 70, 9.25], ['EQV', 90, 50, 18.1]]) {
    test(name + ' holds its morning current across displayed SoC steps near the end of the cheap window', async () => {
        const from = date('2026-12-02T04:50'), end = date('2026-12-02T05:00');
        const h = await morningPlant({start: from - 60000, cheap: true, soc: target});
        h.config.gridTariffRules = nightTariff;
        h.config.wb2CommissioningMaxA = 23;
        h.own(root + 'MaxCurrent1P_A', 32);
        h.own('Config.Wallbox2MaxPower_W', 23 * 230);
        h.own('Config.Wallbox2VehicleCapacity_kWh', capacity);
        h.put('DP_WB2_MIN_SOC', target);
        // The meter advances in Wh. The dashboard crosses a 0.1% boundary
        // roughly once a minute, although the delivered energy is continuous.
        let remainingWh = (end - from) / 3600000 * averageA * 230;
        const soc = () => target - Math.round(remainingWh) * 0.9 / (capacity * 10);
        await h.replayAt(from, [['DP_WB2_SOC', soc()]]);
        const commands = [];
        let roundedBeforeGoal = false;
        for (let t = from; t < end && soc() < target; t += 2000) {
            h.put('DP_WB2_SOC', soc());
            await h.advance(2);
            if (h.value(root + 'SoC_pct') === target) {
                assert.ok(h.run('vehicleState(2).departureSocPct') < target);
                roundedBeforeGoal = true;
            }
            if (t >= from + 90000) commands.push(h.physical().wbPowerW / 230);
            // Start the replay inside the existing charge, then let metered
            // energy follow the actual physical output of the controller.
            const deliveredW = t < from + 90000 ? averageA * 230 : h.physical().wbPowerW * 0.97;
            remainingWh -= deliveredW * 2 / 3600;
        }
        assert.equal(commands[0], Math.ceil(averageA));
        assert.ok(commands.every((amps, i) => amps >= 6 && (i === 0 || amps <= commands[i - 1])),
            'no repeated up/down commands while the measured rate covers the remaining energy: ' + [...new Set(commands)]);
        assert.ok(roundedBeforeGoal);
        assert.ok(soc() >= target, 'the measured charge reaches the goal within the cheap window');
        await h.replayAt(end, [['DP_WB2_SOC', target]]);
        await h.advance(12);
        assert.equal(h.physical().allow, 0);
    });
}

async function hamburgPlant(start, soc = 74, parallel = true) {
    const h = await morningPlant({start, soc, trip: hamburg, cheap: true, parallel});
    h.config.gridTariffRules = nightTariff;
    h.own('Config.Wallbox2VehicleCapacity_kWh', 90);
    h.own('Config.VehicleChargingEfficiency_pct', 90);
    await h.advance(3);
    return h;
}

function forecastTrip(h, solar = () => 0, revise = () => {}, wb = 2) {
    const first = Math.floor(h.now() / 900000) * 900000;
    const slots = Array.from({length: 192}, (_, i) => ({timestamp: first + i * 900000}));
    const data = {pv: slots.map(s => ({...s, valueW: solar(s.timestamp)})),
        house: slots.map(s => ({...s, valueW: 0})),
        prices: {total: slots.map(s => ({...s, value_ct_kWh: h.run(`evaluatePriceAt(${s.timestamp}).totalCt`)}))}};
    revise(data);
    h.engineContext.tripForecast = data;
    h.run('historyReady = true; buildDevicePlan(tripForecast); updateVehicles()');
    return JSON.parse(h.value(`Plan.Wallbox${wb}_48h_JSON`));
}

test('the EQE can finish its 50% reserve at 6 A past the original latest start and catches up after lost charging time', async () => {
    const h = await morningPlant({start: date('2026-11-29T18:24'), soc: 38.3, reserve: 50, cheap: true});
    h.own('Config.Wallbox2VehicleCapacity_kWh', 90.6);
    h.own('Config.VehicleChargingEfficiency_pct', 90);
    h.own('Config.WallboxStartDelay_s', 300);
    // The three connected cars on 29 November left 15 whole amps for the EQE.
    h.config.wb2CommissioningMaxA = 15;
    await h.advance(3);
    const latest = plan(h).morning.latestStart;
    assert.equal(latest, date('2026-11-30T01:15'));
    assert.deepEqual(plan(h).morning.windows, []);

    const charging = forecastTrip(h).filter(p => p.valueW > 0);
    assert.ok(charging.some(p => p.timestamp >= latest));
    assert.ok(charging.every(p => p.phases === 1 && p.currentA === 6), 'reserve charging stays at 6 A across the fallback');
    const energy = charging.reduce((kWh, p) => kWh + p.chargingMinutes / 60 * p.currentA * 0.230, 0);
    assert.ok(Math.abs(energy - (50 - 38.3) / 100 * 90.6 / 0.9) < 0.002, String(energy));
    const last = charging.at(-1);
    const finish = last.timestamp + last.chargingMinutes * 60000;
    assert.ok(finish >= date('2026-11-30T02:55') && finish <= date('2026-11-30T03:00'));

    await at(h, latest + 1000, 47.7);
    await h.advance(90);
    assert.equal(h.physical().wbPowerW, 1380, h.diagnostic());
    await at(h, date('2026-11-30T04:50'), 47.9);
    await h.advance(100);
    assert.ok(h.physical().wbPowerW > 1380 && h.physical().wbPowerW < 3450, h.diagnostic());
    await at(h, date('2026-11-30T05:35'), 47.9);
    await h.advance(90);
    assert.equal(h.physical().wbPowerW, 3450, h.diagnostic());
    await at(h, h.now() + 1000, 50);
    assert.equal(h.physical().wbPowerW, 0, h.diagnostic());
});

test('the morning reserve allows for sequential peers and the slower final charging stage', async () => {
    const h = await morningPlant({soc: 47, reserve: 50, parallel: false});
    h.config.wb0MinimumSocByDepartureEnabled = true;
    h.config.wb2TaperEnabled = true;
    h.config.wb2Taper1DeltaPct = 1;
    h.config.wb2Taper1MaxA = 6;
    h.config.wb2Taper2DeltaPct = 0;
    h.put('DP_WB2_TARGET', 50);
    h.put('DP_WB0_MIN_SOC', 50);
    h.own('Vehicles.Wallbox0.Connected', true);
    h.own('Vehicles.Wallbox0.SoCValid', true);
    h.own('Vehicles.Wallbox0.SoC_pct', 40);
    const now = localMorning - 75 * 60000; // An hour of charging time before the finish reserve.
    const v = h.run('vehicleState(2)');
    const {datedWallboxChargePlan, departureMinimumPower} = h.engineContext;
    v.datedTrip = datedWallboxChargePlan(2, now, 47);
    assert.equal(v.datedTrip.morning.sequentialVehicles, 2);
    assert.ok(v.datedTrip.morning.latestStart <= now);
    // The final 1% needs 24 minutes at 6 A. Half the hour is shared with the other car.
    assert.equal(departureMinimumPower(v, now, 230), 20 * 230);
    h.own(root + 'DeparturePlan_JSON', JSON.stringify(v.datedTrip));
    h.own('Config.WallboxParallelChargingEnabled', true);
    v.datedTrip = datedWallboxChargePlan(2, now, 47);
    assert.ok(v.datedTrip.morning.latestStart <= now);
    assert.equal(departureMinimumPower(v, now, 230), 9 * 230);
});

test('the 29 November Mii morning minimum uses 6 A alongside the booked EQV and catches up after a missed start', async () => {
    const h = await plant({initialTime: date('2026-11-29T17:12'), startDelayS: 300, initialSurplusW: 0,
        split: false, wallboxIndex: 1, mii: true, sourceQuality: 0, lpcLimitW: 22000,
        initialWallboxPhaseMode: 2, phaseResponseDelayMs: 4000,
        nativeConfig: {wallboxParallelChargingEnabled: true, dhwControlEnabled: false, wb0MinimumSocByDepartureEnabled: true,
            wb0CommissioningMaxA: 32, wb0DeadlineEnabled: true, wb1DeadlineEnabled: true, wb1MinimumSocByDepartureEnabled: true,
            gridFeeSource: 'schedule', gridTariffYear: 2026, gridTariffBasis: 'gross', gridTariffRules: nightTariff,
            gridTariffLowCt: 1, gridTariffStandardCt: 12, gridTariffHighCt: 20}});
    h.own('Devices.MyPV_DHW.Present', false);
    h.own('Config.VehicleChargingEfficiency_pct', 90);
    for (const [wb, capacity, soc] of [[0, 32.3, 40], [1, 90, 77]]) {
        h.own(`Config.Wallbox${wb}VehicleCapacity_kWh`, capacity);
        h.own(`Config.Wallbox${wb}MaxPower_W`, wb === 0 ? 7360 : 11000);
        h.own(`Vehicles.Wallbox${wb}.MaxCurrent1P_A`, 32);
        h.own(`Config.Wallbox${wb}PriceChargingEnabled`, false);
        h.put(`DP_WB${wb}_SOC`, soc); h.put(`DP_WB${wb}_MIN_SOC`, 50); h.put(`DP_WB${wb}_TARGET`, 100);
    }
    h.own('Vehicles.Wallbox0.MobilityReserve_pct', 40);
    h.own('Vehicles.Wallbox1.DepartureTrip_JSON', JSON.stringify(hamburg));
    h.run("CFG.dp.dynamicEnergyPriceEnabled=''; CFG.dp.dynamicGridFeeEnabled=''");
    h.own('Config.DynamicEnergyPriceEnabled', false);
    h.own('Config.DynamicGridFeeEnabled', true);
    await h.advance(12);
    const points = forecastTrip(h, undefined, undefined, 0).filter(p => p.valueW);
    const eqv = JSON.parse(h.value('Plan.Wallbox1_48h_JSON')).filter(p => p.bookedPurchase);
    const start = date('2026-11-30T02:15'), end = date('2026-11-30T05:00');
    assert.equal(points[0].timestamp, start);
    assert.ok(points.every(p => p.timestamp < end && p.currentA === 6 && p.phases === 1));
    assert.ok(points.some(p => eqv.some(other => other.timestamp === p.timestamp)));
    const wh = points.reduce((sum, p) => sum + p.valueW / 4, 0);
    assert.ok(Math.abs(wh - 3230 / 0.9) < 1, String(wh));
    await h.replayAt(start + 1000, [['DP_WB0_SOC', 40]]);
    await h.advance(90);
    assert.equal(h.physical().miiPowerW, 1380, h.diagnostic());
    assert.equal(h.physical().wbPowerW, 4140, 'the booked EQV and the Mii minimum can run together');
    h.put('lpc.limit', 4200);
    await h.advance(25);
    assert.ok(h.physical().miiPowerW + h.physical().wbPowerW <= 4200, h.diagnostic());
    h.put('lpc.limit', 22000);
    await h.replayAt(date('2026-11-30T04:00'), [['DP_WB0_SOC', 40]]);
    await h.advance(120);
    assert.ok(h.physical().miiPowerW > 1380, h.diagnostic());
    await h.replayAt(h.now() + 1000, [['DP_WB0_SOC', 50]]);
    await h.advance(45);
    assert.equal(h.physical().miiPowerW, 0, h.diagnostic());
});

async function bookedEqvStart(parallel, phaseBiasW = [0, 0, 0], phaseResponseDelayMs = 12000, startDelayS = 300, soc = 76.8) {
    const h = await plant({initialTime: date('2026-11-29T22:59'), startDelayS, initialSurplusW: 0,
        split: false, wallboxIndex: 1, sourceQuality: 0, initialWallboxPhaseMode: 1,
        phaseBiasW, phaseResponseDelayMs, directionalHouseMeter: parallel,
        nativeConfig: {wallboxParallelChargingEnabled: parallel, dhwControlEnabled: false,
            wb1DeadlineEnabled: true, wb1MinimumSocByDepartureEnabled: true, wb1MaxCurrent3pA: 16,
            gridFeeSource: 'schedule', gridTariffYear: 2026, gridTariffBasis: 'gross', gridTariffRules: nightTariff,
            gridTariffLowCt: 1, gridTariffStandardCt: 12, gridTariffHighCt: 20}});
    h.own('Devices.MyPV_DHW.Present', false);
    h.own('Devices.Wallbox0.Present', false);
    h.own('Config.WallboxStartReserve_W', 150);
    h.own('Config.Wallbox1VehicleCapacity_kWh', 90);
    h.own('Config.Wallbox1MaxPower_W', 11000);
    h.own('Config.VehicleChargingEfficiency_pct', 90);
    h.own('Vehicles.Wallbox1.MaxCurrent3P_A', 16);
    h.own('Vehicles.Wallbox1.DepartureTrip_JSON', JSON.stringify(hamburg));
    h.put('DP_WB1_SOC', soc); h.put('DP_WB1_MIN_SOC', 50); h.put('DP_WB1_TARGET', 100);
    h.run("CFG.dp.dynamicEnergyPriceEnabled=''; CFG.dp.dynamicGridFeeEnabled=''");
    h.own('Config.DynamicEnergyPriceEnabled', false);
    h.own('Config.DynamicGridFeeEnabled', true);
    await h.advance(12);
    const booked = forecastTrip(h, undefined, undefined, 1).find(p => p.bookedPurchase);
    assert.equal(booked.phases, 3);
    await h.replayAt(booked.timestamp - 10000);
    await h.advance(9);
    assert.equal(h.value('Control.Targets.Wallbox1_Phases'), 1);
    assert.equal(h.physical().wbPowerW, 0);
    return {h, start: booked.timestamp, booked};
}

for (const mode of ['single-head', 'sunenergy-heads']) test('booked EQV uses local generation before storage, ' + mode, async () => {
    const h = await plant({initialTime: date('2026-11-30T23:00'), initialSurplusW: 208, startDelayS: 0,
        battery: true, split: false, wallboxIndex: 1, sourceQuality: 0, initialWallboxPhaseMode: 2,
        phaseResponseDelayMs: 12000, nativeConfig: {batteryDispatchMode: mode, batteryPvPriorityEnabled: true,
            dhwControlEnabled: false, wallboxParallelChargingEnabled: true, wb1DeadlineEnabled: true,
            wb1MinimumSocByDepartureEnabled: true, wb1CommissioningMaxA: 6, wb1MaxCurrent3pA: 16,
            gridFeeSource: 'schedule', gridTariffYear: 2026, gridTariffBasis: 'gross', gridTariffRules: nightTariff,
            gridTariffLowCt: 1, gridTariffStandardCt: 12, gridTariffHighCt: 20}});
    h.own('Control.TargetGridPower_W', 0);
    h.own('Config.BatteryPriceChargingEnabled', false);
    h.own('Config.BatteryFineStep_W', 1000);
    h.own('Config.Wallbox1PriceChargingEnabled', false);
    h.own('Config.Wallbox1VehicleCapacity_kWh', 90);
    h.own('Config.Wallbox1MaxPower_W', 11000);
    h.own('Vehicles.Wallbox1.MaxCurrent3P_A', 16);
    h.own('Vehicles.Wallbox1.MobilityReserve_pct', 20);
    h.own('Vehicles.Wallbox1.DepartureTrip_JSON', JSON.stringify({date: '2026-12-01', time: '14:00', soc: 50, allowGrid: true}));
    h.put('DP_WB1_SOC', 24.1);
    h.put('DP_WB1_MIN_SOC', 30);
    h.put(h.mapping.DP_BATTERY_SOC, 35);
    h.run("CFG.dp.dynamicEnergyPriceEnabled=''; CFG.dp.dynamicGridFeeEnabled=''");
    h.own('Config.DynamicEnergyPriceEnabled', false);
    h.own('Config.DynamicGridFeeEnabled', true);
    const purchase = forecastTrip(h, undefined, undefined, 1).find(p => p.bookedPurchase);
    assert.ok(purchase);
    await h.replayAt(purchase.timestamp);
    await h.advance(75);
    assert.equal(h.value('Vehicles.Wallbox1.MustCharge'), false);
    assert.equal(h.physical().wbPowerW, 4140, h.diagnostic());
    assert.ok(h.value('Control.Wallbox1PriceGridCharge_W') > 0);
    assert.equal(h.value('Control.Targets.Battery_W'), 0, h.diagnostic());
    assert.equal(h.physical().batteryW, 0);
    assert.equal(h.trace.at(-1).gridW, 3932);

    h.setSurplus(4540);
    await h.advance(70);
    assert.equal(h.physical().wbPowerW, 4140);
    assert.equal(h.physical().batteryW, 400, h.diagnostic());
    assert.equal(h.trace.at(-1).gridW, 0);
    h.setSurplus(208);
    await h.replayAt(h.now() + 1, [], {allocate: false, output: false});
    assert.equal(h.value('Control.Targets.Battery_W'), 400);
    assert.equal(h.run('checkQueuedElectricalOutput("Battery", -400).allowed'), false);
    if (mode === 'sunenergy-heads') {
        assert.equal(h.run('batteryHeadsBudget(batteryHeadsRegulationState()).targetW'), 0);
        h.own('Control.Targets.Battery_W', -100);
        assert.equal(h.run('batteryHeadsBudget(batteryHeadsRegulationState(), 400).code'), 'BATTERY_LIVE_REPLAN');
    }
    await h.advance(25);
    assert.equal(h.physical().batteryW, 0);
    assert.equal(h.physical().wbPowerW, 4140);
    h.put('DP_WB1_CAR', 1);
    h.setWallboxPowerAcceptance(false);
    await h.advance(45);
    assert.equal(h.physical().wbPowerW, 0);
    assert.equal(h.run('priceChargingAuthorization("Wallbox1").allowed'), false);
    assert.equal(h.physical().batteryW, 208, 'storage can take the available generation after the car unplugs');
});

for (const parallel of [false, true]) test('booked EQV starts at 3 x 6 A as soon as its phase is acknowledged, parallel=' + parallel, async () => {
    const {h, start, booked} = await bookedEqvStart(parallel);
    assert.equal(start, date('2026-11-29T23:15'));
    assert.equal(booked.gridChargeW, 4140);
    await h.advance(45);
    const request = h.trace.find(p => p.requestedPhases === 3);
    const first = h.trace.find(p => p.wbW > 0);
    assert.ok(request && request.at >= start, 'request the booked topology in its quarter');
    assert.ok(first && first.at >= request.at + 12000 && first.at < start + 45000);
    assert.equal(h.value('Vehicles.Wallbox1.StartDelayActive'), false);
    assert.equal(first.physicalPhases, 3);
    assert.equal(first.wbW, 4140);
    assert.ok(h.trace.every(p => !p.physicalAllow || p.physicalPhases === 3));
    assert.deepEqual(h.trace.at(-1).phaseImportW, [1380, 1380, 1380]);
    await h.advance(169); // Replan at 23:18:33, when alpha 349 withdrew the booked quarter.
    const purchases = forecastTrip(h, undefined, undefined, 1).filter(p => p.bookedPurchase);
    assert.equal(purchases[0].timestamp, start);
    assert.ok(purchases.every(p => p.phases === 3 && p.currentA === 6));
    await h.advance(8);
    assert.equal(h.physical().wbPowerW, 4140);
});

for (const parallel of [false, true]) test('a 36 kWh EQV booking physically starts at the planned 3 x 8 A, parallel=' + parallel, async () => {
    const {h, start, booked} = await bookedEqvStart(parallel, [0, 0, 0], 12000, 300, 64);
    assert.equal(start, date('2026-11-29T23:00'));
    assert.equal(booked.currentA, 8);
    await h.advance(50);
    const first = h.trace.find(p => p.wbW > 0);
    assert.ok(first && first.at < start + 50000);
    assert.equal(first.physicalPhases, 3);
    assert.equal(first.wbW, 5520);
});

test('a pending 8 A booking rechecks the house phases before ON and can start at 6 A', async () => {
    const phaseBiasW = [0, 0, 0];
    const {h, start} = await bookedEqvStart(true, phaseBiasW, 12000, 300, 64);
    const commanded = () => h.writes.some(w => w.id === 'goe.cmd' && w.val === 8 && w.at >= start);
    for (let seconds = 0; seconds < 45 && !commanded(); seconds++) await h.advance(1);
    assert.ok(commanded());
    assert.equal(h.physical().allow, 0);
    phaseBiasW[1] = 40 * 230;
    await h.advance(30);
    const first = h.trace.find(p => p.wbW > 0);
    assert.ok(first);
    assert.equal(first.wbW, 4140);
    assert.equal(first.phaseImportW[1], 46 * 230);
});

test('a missed EQV start uses the remaining cheap window at 6 A and adds the necessary 7 A quarters at the end', async () => {
    const {h} = await bookedEqvStart(true);
    const now = date('2026-11-29T23:30');
    await h.replayAt(now, [], {allocate: false, output: false});
    const purchases = forecastTrip(h, undefined, undefined, 1).filter(p => p.bookedPurchase);
    assert.equal(purchases.length, 22);
    assert.equal(purchases[0].timestamp, now);
    assert.ok(purchases.every((p, i) => p.timestamp === now + i * 900000 && p.phases === 3
        && p.currentA === (i < 19 ? 6 : 7)));
    assert.ok(Math.abs(purchases.reduce((sum, p) => sum + p.plannedGridEnergyKWh, 0) - 23.2) < 0.001);
    assert.ok(purchases.at(-1).priceChargeUntil <= date('2026-11-30T05:00'));
    await h.advance(45);
    assert.equal(h.physical().wbPowerW, 4140);
    await h.replayAt(purchases[19].timestamp, [['DP_WB1_SOC', purchases[19].bookedTariff.startSoc]]);
    forecastTrip(h, undefined, undefined, 1);
    await h.advance(60);
    assert.equal(h.physical().wbPowerW, 4830);
});

test('booked EQV keeps one phase when a different house phase has less than 6 A free', async () => {
    const {h} = await bookedEqvStart(true, [0, 0, 41 * 230]);
    await h.advance(350);
    assert.ok(h.trace.every(p => p.requestedPhases !== 3));
    assert.ok(h.physical().wbPowerW >= 1380 && h.physical().wbPowerW <= 4140);
    assert.equal(h.trace.at(-1).physicalPhases, 1);
});

for (const parallel of [false, true]) test('an EQV reaching its quarter energy early keeps charging across 01:30, parallel=' + parallel, async () => {
    const {h} = await bookedEqvStart(parallel);
    await h.advance(45);
    const start = date('2026-11-30T01:15'), boundary = start + 900000;
    h.run("CFG.dp.wallboxSocEnergy[1] = 'eqv.kWh'");
    const samples = seconds => {
        const kWh = 4.18 * seconds / 3600;
        return [['DP_WB1_SOC', Math.round(84 + kWh)], ['eqv.kWh', 42.68 + kWh]];
    };
    await h.replayAt(start, samples(0), {allocate: false, output: false});
    const [quarter, following] = forecastTrip(h, undefined, undefined, 1);
    assert.equal(quarter.priceChargeUntil, boundary);
    assert.ok(following.bookedPurchase && following.timestamp === boundary);
    assert.equal(h.physical().wbPowerW, 4140);
    // The car reports whole percentages; the meter records 4.18 kW against
    // a nominal 4.14 kW. Its reading at 01:29:56 crosses the slot milestone.
    for (let seconds = 50; seconds < 890; seconds += 50)
        await h.replayAt(start + seconds * 1000, samples(seconds));
    await h.replayAt(boundary - 9000, samples(891));
    await h.replayAt(boundary - 4000, samples(896));
    assert.ok(JSON.parse(h.value('Vehicles.Wallbox1.DepartureMeter_JSON')).soc > quarter.bookedTariff.ceilingSoc);
    assert.equal(h.run("priceChargingAuthorization('Wallbox1').allowed"), true);
    h.config.gridTariffLowCt += 10;
    assert.equal(h.run("priceChargingAuthorization('Wallbox1').allowed"), false);
    h.config.gridTariffLowCt -= 10;
    await h.advance(16);
    assert.equal(h.physical().wbPowerW, 4140);
    assert.ok(!h.writes.some(w => w.at >= boundary - 4000 && w.id === 'goe.allow' && w.val === 0));
    // The next quarter still stops when the whole trip goal is reported.
    await h.replayAt(h.now() + 1000, [['DP_WB1_SOC', 100]]);
    await h.advance(12);
    assert.equal(h.physical().allow, 0);
});

test('rolling EQV plans keep the running 7 A at 04:41 and 04:45 when the rest of the window still needs 7 A', async () => {
    const {h} = await bookedEqvStart(true);
    const start = date('2026-11-30T04:30');
    await h.replayAt(start, [['DP_WB1_SOC', 97.59]], {allocate: false, output: false});
    assert.equal(forecastTrip(h, undefined, undefined, 1)[0].currentA, 7);
    await h.advance(45);
    assert.equal(h.physical().wbPowerW, 4830);
    for (const [clock, soc] of [['04:41:34', 98.56], ['04:44:56', 98.82], ['04:45:00', 98.84]]) {
        await h.replayAt(date('2026-11-30T' + clock), [['DP_WB1_SOC', soc]], {allocate: false, output: false});
        const plan = forecastTrip(h, undefined, undefined, 1);
        assert.equal(plan[0].currentA, 7, clock);
        assert.ok(plan.filter(p => p.bookedPurchase).every(p => p.priceChargeUntil <= date('2026-11-30T05:00')));
        await h.advance(2);
        assert.equal(h.physical().wbPowerW, 4830);
    }
    assert.ok(!h.writes.some(w => w.at >= start + 45000 && w.id === 'goe.cmd' && w.val < 7));
    // A genuine reduction in remaining demand can finish on 6 A. The
    // abbreviated last quarter expires even if no new car SoC has arrived.
    await h.replayAt(date('2026-11-30T04:50'), [['DP_WB1_SOC', 99.55]], {allocate: false, output: false});
    const last = forecastTrip(h, undefined, undefined, 1)[0];
    assert.equal(last.currentA, 6);
    assert.ok(last.priceChargeUntil < date('2026-11-30T05:00'));
    await h.advance(15);
    assert.equal(h.physical().wbPowerW, 4140);
    await h.replayAt(last.priceChargeUntil);
    assert.equal(h.run("priceChargingAuthorization('Wallbox1').allowed"), false);
    await h.advance(12);
    assert.equal(h.physical().allow, 0);
});

test('booked EQV checks the phase working limit including outstanding loads and requires fresh SMA data', async () => {
    const {h} = await bookedEqvStart(true, [0, 40 * 230, 0]);
    const fits = () => h.run('bookedThreePhaseStartFits(1, 6, 230, Date.now())');
    assert.equal(fits(), true, 'exactly 6 A remain on L2');
    h.own('Devices.MyPV_DHW.OutputReservedPhase2_W', 230);
    assert.equal(fits(), false, '1 A reserved on L2 has yet to reach the meter');
    h.own('Devices.MyPV_DHW.OutputReservedPhase2_W', 0);
    for (const extra of [{ack: false}, {q: 64}, {ts: h.now() - 60000}]) {
        h.put('DP_HA_L3_EXPORT_W', 0, extra);
        assert.equal(fits(), false, JSON.stringify(extra));
    }
});

test('booked EQV keeps the output off throughout a delayed three-phase acknowledgement', async () => {
    const {h, start} = await bookedEqvStart(true, [0, 0, 0], 75000, 30);
    await h.advance(65);
    assert.equal(h.states.get('goe.phase').ack, false);
    assert.ok(h.trace.every(p => !p.physicalAllow));
    await h.advance(40);
    const first = h.trace.find(p => p.wbW > 0);
    assert.ok(first && first.at >= start + 75000);
    assert.equal(first.physicalPhases, 3);
    assert.equal(first.wbW, 4140);
});

test('revoking the booked trip while the EQV waits for phase confirmation cannot release the output', async () => {
    const {h} = await bookedEqvStart(true, [0, 0, 0], 45000);
    await h.advance(12);
    assert.equal(h.value('Control.Targets.Wallbox1_Phases'), 3);
    assert.equal(h.states.get('goe.phase').ack, false);
    h.own('Vehicles.Wallbox1.DepartureTrip_JSON', JSON.stringify({...hamburg, allowGrid: false}));
    await h.advance(330);
    assert.ok(h.trace.every(p => !p.physicalAllow && !p.wbW));
});

for (const parallel of [false, true]) test('Hamburg departure uses Modul 3 with the optional switch off, parallel=' + parallel, async () => {
    const start = date('2026-11-29T22:40');
    const h = await hamburgPlant(start, 74, parallel);
    const cheapStart = date('2026-11-29T23:00'), cheapEnd = date('2026-11-30T05:00');
    const series = forecastTrip(h), purchases = series.filter(p => p.bookedPurchase);
    assert.ok(purchases.length > 0);
    assert.ok(purchases.every(p => p.timestamp >= cheapStart && p.priceChargeUntil <= cheapEnd));
    const energy = purchases.reduce((sum, p) => sum + p.plannedGridEnergyKWh, 0);
    assert.ok(Math.abs(energy - 26) < 0.001, 'expected 26 AC kWh, got ' + energy);
    assert.ok(series.every(p => !p.valueW || p.bookedPurchase));
    assert.ok(purchases.every(p => p.currentA <= 20 && p.priceDepartureAt === hamburgDeadline));
    assert.equal(h.value('Config.Wallbox2PriceChargingEnabled'), false);
    await h.advance(90); // Complete outstanding go-e acknowledgements before advancing the clock.
    assert.equal(h.physical().wbPowerW, 0);
    await h.replayAt(cheapStart + 1000, [['DP_WB2_SOC', 74]], {allocate: false, output: false});
    forecastTrip(h);
    assert.equal(h.run("priceChargingAuthorization('Wallbox2').allowed"), true);
    await h.advance(45);
    assert.ok(h.physical().wbPowerW >= 1380, h.diagnostic());
    h.own(root + 'DepartureTrip_JSON', JSON.stringify({...hamburg, allowGrid: false}));
    assert.equal(h.run("priceChargingAuthorization('Wallbox2').allowed"), false);
    await h.advance(25);
    assert.equal(h.physical().wbPowerW, 0, h.diagnostic());
});

test('a five-minute PV delay leaves the full first cheap quarter available for a booked charge', async () => {
    const h = await hamburgPlant(date('2026-11-29T22:59'));
    h.own('Config.WallboxStartDelay_s', 300);
    const purchases = forecastTrip(h).filter(p => p.bookedPurchase);
    assert.equal(purchases[0].timestamp, date('2026-11-29T23:00'));
    assert.ok(Math.abs(purchases[0].chargingMinutes - 15) < 1e-8);
    assert.ok(purchases.every(p => p.priceChargeUntil <= date('2026-11-30T05:00')));
    assert.ok(Math.abs(purchases.reduce((sum, p) => sum + p.plannedGridEnergyKWh, 0) - 26) < 0.001);
});

test('only the residual after usable PV before a booking is bought, and dearer slots cover a short cheap window', async () => {
    const start = date('2026-11-29T12:00');
    const h = await hamburgPlant(start);
    const noon = date('2026-11-29T12:15'), until = date('2026-11-29T14:15');
    const sunlight = t => (t >= noon && t < until || t >= hamburgDeadline) ? 11000 : 0;
    const series = forecastTrip(h, sunlight);
    const total = series.reduce((n, p) => n + p.valueW / 4000, 0);
    const grid = series.reduce((n, p) => n + p.plannedGridEnergyKWh, 0);
    assert.ok(grid > 0 && grid < 26 && Math.abs(total - 26) < 0.005, JSON.stringify({grid, total}));
    assert.ok(series.every(p => p.timestamp < hamburgDeadline || !p.valueW));
    const solarOnly = forecastTrip(h, t => t >= noon && t < date('2026-11-29T21:00') ? 11000 : 0);
    assert.ok(solarOnly.some(p => p.valueW > 0));
    assert.ok(solarOnly.every(p => !p.bookedPurchase && !p.gridChargeW));

    const short = await hamburgPlant(date('2026-11-30T03:00'), 88);
    const rest = forecastTrip(short);
    const byPrice = rest.filter(p => p.bookedPurchase);
    assert.ok(byPrice.some(p => p.timestamp >= date('2026-11-30T05:00')));
    assert.ok(Math.abs(byPrice.reduce((n, p) => n + p.plannedGridEnergyKWh, 0) - 12) < 0.001);
    assert.ok(byPrice.every(p => p.priceChargeUntil <= hamburgDeadline - 900000));
    const lostPrice = forecastTrip(short, undefined, data => {data.prices.total[1].valid = false;});
    assert.ok(lostPrice.every(p => !p.bookedPurchase));
    assert.ok(lostPrice.some(p => p.valueW > 0), 'latest-start fallback');
});

test('a cheaper night leaves room for the following afternoon PV and ignores energy after departure', async () => {
    const h = await hamburgPlant(date('2026-11-28T22:45'));
    const departure = {date: '2026-11-29', time: '16:07', soc: 95, allowGrid: true};
    h.own(root + 'DepartureTrip_JSON', JSON.stringify(departure));
    const noon = date('2026-11-29T11:45'), endSolar = date('2026-11-29T13:45');
    const end = date('2026-11-29T16:07');
    const series = forecastTrip(h, t => (t >= noon && t < endSolar || t >= end) ? 10000 : 0);
    const solar = series.filter(p => p.timestamp >= noon && p.timestamp < endSolar)
        .reduce((sum, p) => sum + p.valueW / 4000, 0);
    const bought = series.filter(p => p.bookedPurchase);
    const importKWh = bought.reduce((sum, p) => sum + p.plannedGridEnergyKWh, 0);
    assert.ok(solar > 1 && bought.length);
    assert.ok(bought.every(p => p.timestamp < noon &&
        (p.bookedTariff.gridCeilingSoc ?? p.bookedTariff.ceilingSoc) <= 95 - solar + 0.01));
    assert.ok(Math.abs(importKWh + solar - 21) < 0.01);
    assert.ok(series.every(p => p.timestamp < end || p.valueW === 0));

    h.own(root + 'DepartureTrip_JSON', '');
    const normal = forecastTrip(h);
    assert.ok(normal.every(p => !p.bookedTariff && !p.bookedPurchase && !p.gridChargeW));
});

test('tariff revision revokes an active trip purchase and stale plans retain the deadline fallback', async () => {
    const h = await hamburgPlant(date('2026-11-30T00:00'), 85);
    const first = forecastTrip(h).find(p => p.bookedPurchase);
    assert.ok(first.timestamp + 900000 > h.now());
    await h.replayAt(Math.max(h.now(), first.timestamp) + 1000, [['DP_WB2_SOC', 85]]);
    forecastTrip(h);
    assert.equal(h.run("priceChargingAuthorization('Wallbox2').allowed"), true);
    h.config.gridTariffLowCt += 10;
    assert.equal(h.run("priceChargingAuthorization('Wallbox2').allowed"), false);
    h.config.gridTariffLowCt -= 10;
    h.own('Plan.Valid', false);
    assert.equal(h.run("priceChargingAuthorization('Wallbox2').allowed"), false);
    const due = plan(h).latestStart;
    await at(h, due + 1000, 85);
    assert.equal(h.value(root + 'MustCharge'), true);
});

const miiTargetAt = date('2026-12-08T04:59:49');

async function miiAtMorningTarget(surplusW) {
    const start = date('2026-12-07T23:49:46');
    const h = await plant({initialTime: start, mii: true, wallbox: false, initialSurplusW: 0,
        startDelayS: 0, minimumRuntimeS: 600, split: false, sourceQuality: 0,
        nativeConfig: {wallboxStopDelayS: 600, wallboxParallelChargingEnabled: true, dhwControlEnabled: false,
            wb0DeadlineEnabled: true, wb0MinimumSocByDepartureEnabled: true, wb0CommissioningMaxA: 12,
            wb0SocEstimationEnabled: true, wb0CapacityKWh: 32.3, wb0SocEfficiencyPct: 90, wb0TaperEnabled: false,
            gridFeeSource: 'schedule', gridTariffYear: 2026, gridTariffBasis: 'gross',
            gridTariffRules: nightTariff, gridTariffLowCt: 1, gridTariffStandardCt: 12, gridTariffHighCt: 20}});
    h.own('Config.WallboxStopDelay_s', 600);
    h.own('Devices.MyPV_DHW.Present', false);
    h.own('Devices.Wallbox2.Present', false);
    h.put('DP_WB2_CAR', 1);
    h.own('Config.Wallbox0VehicleCapacity_kWh', 32.3);
    h.own('Vehicles.Wallbox0.MobilityReserve_pct', 30);
    h.own('Vehicles.Wallbox0.DepartureTrip_JSON',
        JSON.stringify({date: '2026-12-04', time: '15:00', soc: 80, allowGrid: true}));
    h.own('Config.Wallbox0PriceChargingEnabled', false);
    h.run("CFG.dp.dynamicEnergyPriceEnabled='';CFG.dp.dynamicGridFeeEnabled=''");
    h.own('Config.DynamicEnergyPriceEnabled', false);
    h.own('Config.DynamicGridFeeEnabled', true);
    h.run("CFG.dp.wallboxSocMeasuredAt[0]='DP_WB0_SOC_MEASURED_AT';CFG.dp.wallboxSocEnergy[0]='DP_WB0_SOC_ENERGY'");
    h.mapping.DP_WB0_SOC_MEASURED_AT = 'DP_WB0_SOC_MEASURED_AT';
    h.mapping.DP_WB0_SOC_ENERGY = 'DP_WB0_SOC_ENERGY';
    h.put('DP_WB0_SOC', 65);
    h.put('DP_WB0_SOC_MEASURED_AT', start - 3600000);
    h.put('DP_WB0_SOC_ENERGY', 0);
    h.put('DP_WB0_MIN_SOC', 75);
    h.put('DP_WB0_TARGET', 80);
    // Forecast scheduling uses a host timer outside this simulated control loop.
    h.run('engineTimers.setTimeout = () => 1');
    h.run('applyVehicleSocCorrection(0,{val:40,ack:false,ts:Date.now(),q:0})');
    await h.advance(60);
    const counter = (energy, ts) => ['DP_WB0_SOC_ENERGY', energy, {ts}];
    for (const [secondsBefore, energy, settleS] of [[949, 12.20, 60], [600, 12.28, 45], [60, 12.52, 54], [2, 12.55, 0]]) {
        const at = miiTargetAt - secondsBefore * 1000;
        await h.replayAt(at, [counter(energy, at)]);
        await h.advance(settleS);
    }
    assert.equal(h.value('Vehicles.Wallbox0.SoC_pct'), 75, 'the display already rounds up to 75%');
    assert.equal(h.value('Vehicles.Wallbox0.MustCharge'), true);
    assert.equal(h.physical().miiPowerW, 12 * 230);
    assert.equal(h.value('Vehicles.Wallbox0.SoCCorrectionActive'), true);
    const metGoal = counter(12.57, miiTargetAt);
    await h.replayAt(miiTargetAt, [metGoal], {allocate: false, output: false});
    h.run('updateVehicles()');
    assert.equal(h.value('Vehicles.Wallbox0.MustCharge'), false);
    h.setSurplus(surplusW);
    // The allocator observes the completed duty 41 ms before the next driver tick.
    await h.replayAt(miiTargetAt + 1011, [metGoal], {output: false});
    await h.replayAt(miiTargetAt + 1052, [metGoal], {allocate: false});
    return {h, metGoal};
}

test('Mii stops on the first zero budget after its metered morning goal despite skewed SMA and go-e samples', async () => {
    const {h, metGoal} = await miiAtMorningTarget(0);
    assert.equal(h.value('Control.Targets.Wallbox0_W'), 0);
    const offAt = h.writes.find(w => w.id === 'goe0.allow' && w.val === 0 && w.at >= miiTargetAt)?.at;
    // The site meter already sees less import while the go-e still reports its old load.
    await h.replayAt(miiTargetAt + 3050, [metGoal, ['DP_GRID_IMPORT', 1051]]);
    await h.replayAt(miiTargetAt + 5050, [metGoal]);
    await h.replayAt(date('2026-12-08T05:00'), [metGoal]);
    await h.advance(4);
    assert.deepEqual({offAt, watts: h.physical().miiPowerW, delay: h.value('Devices.Wallbox0.StopDelayActive')},
        {offAt: miiTargetAt + 1052, watts: 0, delay: false});
});

test('Mii continues on genuine PV at its metered morning goal and bridges a later PV dip', async () => {
    const {h, metGoal} = await miiAtMorningTarget(2000);
    await h.replayAt(miiTargetAt + 2000, [metGoal]);
    await h.advance(36);
    assert.equal(h.physical().miiPowerW, 8 * 230, 'ordinary PV still charges after 05:00');
    assert.ok(!h.writes.some(w => w.id === 'goe0.allow' && w.val === 0 && w.at >= miiTargetAt));
    h.setSurplus(0);
    await h.advance(15);
    assert.equal(h.value('Devices.Wallbox0.StopDelayActive'), true);
    assert.equal(h.physical().miiPowerW, 6 * 230);
});

test('a later non-EV load invalidates a future two-car peak shift rather than raising the site peak', async () => {
    const h = await morningPlant();
    h.config.wb0SinglePhaseGridPhase = 1;
    h.config.wb2SinglePhaseGridPhase = 3;
    const start = date('2026-11-28T00:00'), end = start + 6 * 3600000;
    // The test clock may sit earlier than the block; use its own acknowledged
    // publication time for the last-plan freshness check.
    const block = {from: start, until: end, ct: 20};
    const house = Array.from({length: 24}, (_, i) => ({timestamp: start + i * 900000, valueW: 700}));
    const make = (index, wh, from, powerW) => ({index, due: end - 900000,
        slot: {from, until: end, powerW, ct: block.ct}, window: {hours: wh / 4600 / 0.8, hoursAt: w => wh / w,
            minA: 6, stepW: 230, powerW: 4600, limitA: 46, phases: 1, operatorW: Infinity}});
    const long = make(2, 13089, start + 900000, 2300), short = make(0, 3594.5, start + 13 * 900000, 1380);
    const at = start - 3600000;
    h.own('Plan.LastUpdate', at);
    h.own('Plan.Valid', true);
    for (let wb = 0; wb < 3; wb++) h.own(`Plan.Wallbox${wb}_48h_JSON`, JSON.stringify(house.map(p => ({...p, valueW: 0}))));
    h.own('Plan.GridPower_48h_JSON', JSON.stringify(house));
    const select = h.engineContext.smoothMorningPair;
    const original = select(at, [long, short], block, house);
    assert.ok(original);
    // At the first quarter the independent schedule does not charge either
    // EV. A planned 5 kW heater makes advancing the long car unsafe for peak.
    const busy = house.map((p, i) => ({...p, valueW: i === 0 ? 5700 : p.valueW}));
    h.own('Plan.GridPower_48h_JSON', JSON.stringify(busy));
    assert.equal(select(at, [long, short], block, house), null);
    const heldLong = {...long, smoothHeld: original[2]}, heldShort = {...short, smoothHeld: original[0]};
    assert.equal(select(at, [heldLong, heldShort], block, house), null, 'future held reservation is checked again');
});

const december19 = {day: '2026-12-19', socValues: [68, 34, 49],
    house: [857, 918, 886, 966, 925, 743, 747, 771, 714, 779, 893, 773,
        693, 729, 725, 684, 695, 646, 668, 659, 683, 649, 677, 651]};

test('December 19: staggered Mii and EQE leave a dynamically levelled EQV duty', async () => {
    const h = await decemberNightTrio(december19);
    const start = date('2026-12-19T23:00'), end = start + 24 * 900000;
    const windows = () => [0, 1, 2].map(wb => morningWindows(h, wb));
    const original = windows();
    const points = [0, 1, 2].map(wb => JSON.parse(h.value(`Plan.Wallbox${wb}_48h_JSON`))
        .filter(p => p.timestamp < end + 3600000 && p.valueW > 0));
    const grid = JSON.parse(h.value('Plan.GridPower_48h_JSON')).filter(p => p.timestamp >= start && p.timestamp < end);
    assert.ok(original[1].length > 1 && original[1].every(s => s.smoothCompanion), JSON.stringify(original));
    assert.ok(original[0][0].until <= original[2][0].from || original[2][0].until <= original[0][0].from);
    for (const [wb, list] of points.entries()) {
        checkMorningEnergy(list, [2516.75, 16000, 1011][wb]);
        assert.ok(list.every(p => p.timestamp >= start && p.timestamp < end && p.phases === 1));
    }
    const peak = Math.max(...grid.map(p => p.valueW));
    const mean = grid.reduce((sum, p) => sum + p.valueW, 0) / grid.length;
    assert.ok(peak <= 4211 && peak / mean < 1.05, JSON.stringify({mean, peak, grid, original}));
    h.run('updateVehicles()');
    assert.deepEqual(windows(), original, 'same evening inputs produce the same reservations');
    for (const moment of [start, original[0][0].from, original[2][0].from].sort((a, b) => a - b)) {
        const readings = points.map((list, wb) => {
            const wh = list.filter(p => p.timestamp < moment).reduce((sum, p) => sum + p.valueW / 4, 0);
            return [`DP_WB${wb}_SOC`, Math.min([75, 50, 50][wb], december19.socValues[wb] + wh * 0.9 / (decemberCapacity[wb] * 10))];
        });
        await h.replayAt(moment + 1000, [['ems.0.Forecast.LastUpdate', moment], ...readings]);
        refreshDecemberForecast(h, december19);
        await h.advance(5);
        const live = windows();
        const active = live[1].find(s => s.from <= h.now() && h.now() < s.until);
        assert.ok(active?.smoothCompanion, JSON.stringify({moment, original, live}));
        const remaining = live[1].reduce((wh, s) => wh + s.powerW * Math.max(0, s.until - Math.max(h.now(), s.from)) / 3600000, 0);
        const need = (50 - readings[1][1]) * 1000;
        assert.ok(remaining >= need - 10, JSON.stringify({moment, remaining, need, live}));
        assert.equal(h.engineContext.vehicleState(1).departureW, active.powerW);
    }
});

test('companion levelling uses non-EV load and rejects uncertain or constrained phase/tariff reservations', async () => {
    const h = await morningPlant();
    Object.assign(h.config, {wb0SinglePhaseGridPhase: 1, wb1SinglePhaseGridPhase: 2, wb2SinglePhaseGridPhase: 3});
    const from = date('2026-12-19T23:00'), end = from + 24 * 900000, now = from - 3600000;
    const block = {from, until: end, ct: 22.41};
    const house = december19.house.map((valueW, i) => ({timestamp: from + i * 900000, valueW}));
    const duty = (index, wh, start, powerW) => ({index, due: end, slot: {from: start, until: end, ct: block.ct, powerW},
        window: {phases: 1, stepW: 230, minA: 6, limitA: 46, powerW: 4600, operatorW: Infinity,
            hours: wh / 4600 / 0.8, hoursAt: w => wh / w}});
    const main = duty(1, 16000, from, 2760), pair = [duty(0, 2516.75, from + 16 * 900000, 1380),
        duty(2, 1011, from + 21 * 900000, 1380)];
    const short = [{...pair[0].slot, from: from + 12 * 900000, until: from + 20 * 900000},
        {...pair[1].slot, from: from + 20 * 900000, until: from + 23 * 900000}];
    const select = (...args) => h.engineContext.smoothMorningCompanion(now, ...args, [0, 2]);
    h.own('Plan.LastUpdate', now);
    h.own('Plan.Valid', true);
    for (let wb = 0; wb < 3; wb++) h.own(`Plan.Wallbox${wb}_48h_JSON`, JSON.stringify(house.map(p => ({...p, valueW: 0}))));
    h.own('Plan.GridPower_48h_JSON', JSON.stringify(house));
    const first = select(main, pair, short, block, house);
    assert.ok(first?.length > 1);
    const busy = house.map((p, i) => ({...p, valueW: p.valueW + (i === 0 ? 1500 : 0)}));
    h.own('Plan.GridPower_48h_JSON', JSON.stringify(busy));
    const revised = select(main, pair, short, block, house);
    assert.ok(revised && revised[0].powerW < first[0].powerW, JSON.stringify({first, revised}));
    assert.equal(select(main, pair, short, block, null), null);
    assert.equal(select({...main, window: {...main.window, operatorW: 4200}}, pair, short, block, house), null);
    assert.equal(select(main, pair, [{...short[0], ct: 30}, short[1]], block, house), null);
    assert.equal(select({...main, window: {...main.window, hoursAt: w => 15000 / w + 1000 / Math.min(w, 1380)}}, pair, short, block, house), null);
    h.config.wb2SinglePhaseGridPhase = 2;
    assert.equal(select(main, pair, short, block, house), null);
});

test('December 20: early EQV SoC corrections keep the accepted low-tariff charge alive', async () => {
    const h = await decemberNightTrio(december19);
    const start = date('2026-12-19T23:00');
    const duty = () => h.engineContext.vehicleState(1);
    const read = () => morningWindows(h, 1);
    assert.ok(read().some(s => s.smoothCompanion), JSON.stringify(read()));
    const frames = [[0, 34], [80, 36], [380, 37], [893, 37.4], [900, 37.4], [907, 37.4], [980, 38]];
    for (const [seconds, soc] of frames) {
        const moment = start + seconds * 1000;
        await h.replayAt(moment + 1, [['ems.0.Forecast.LastUpdate', moment], ['DP_WB1_SOC', soc]]);
        refreshDecemberForecast(h, december19);
        await h.advance(2);
        // This is the schedule and live reservation, not the lagging meter.
        assert.ok(duty().departureW >= 1380 && h.value('Vehicles.Wallbox1.MustCharge'),
            JSON.stringify({seconds, soc, windows: read(), power: duty().departureW}));
    }
});

test('December 20: an expired companion stage recovers at the same cheap price when coordination drops out', async () => {
    const boundary = date('2026-12-19T23:15');
    const h = await morningPlant({start: boundary - 900000, cheap: true, soc: 37.4});
    await h.replayAt(boundary);
    h.config.gridTariffRules = nightTariff;
    h.config.wb2PhaseControlMode = 'ems';
    h.config.wb2PhaseModeId = 'goe.phase';
    h.put('goe.phase', 1);
    h.own(root + 'PhaseSwitchEnabled', true);
    h.own(root + 'MaximumPhases', 3);
    h.own('Devices.Wallbox2.OutputActive', true);
    h.own('Config.Wallbox2VehicleCapacity_kWh', 90);
    const now = h.now(), at = date('2026-12-20T06:00');
    const ct = h.engineContext.evaluatePriceAt(now, h.engineContext.readPriceContext(now)).totalCt;
    const seed = marker => h.own(root + 'DeparturePlan_JSON', JSON.stringify({morning: {
        at, target: 50, connectedSince: h.engineContext.wallboxConnectionSince(2), latestStart: boundary,
        windows: [{from: boundary - 900000, until: boundary, ct, powerW: 2760, ...marker}]
    }}));
    const schedule = () => h.engineContext.datedWallboxChargePlan(2, now, 37.4, null).morning;
    seed({smoothCompanion: '0,1'});
    const recovered = schedule();
    assert.ok(recovered.windows[0].ntContinuity && recovered.windows[0].from <= now,
        JSON.stringify(recovered));
    assert.equal(recovered.windows[0].until, date('2026-12-20T05:00'));
    assert.equal(recovered.windows[0].ct, ct);
    assert.ok(recovered.windows[0].powerW >= 1380 && recovered.windows[0].powerW < 4600);
    seed({peakShift: true, nightOrder: [2, 0]});
    const independent = schedule();
    assert.ok(independent.windows[0].from > now, JSON.stringify(independent));
    assert.ok(!independent.windows.some(s => s.ntContinuity), 'a short duty cannot reclaim a completed handover');
    seed({smoothCompanion: '0,1'});
    h.own('Control.GridOperatorLimitActive', true);
    h.own('Control.GridOperatorBudget_W', 1380);
    assert.ok(!schedule().windows.some(s => s.ntContinuity), 'operator limit retains the normal independent path');
});

test('December 20: a small late remainder keeps the confirmed one-phase charge instead of switching', async () => {
    const h = await morningPlant({start: date('2026-12-20T04:53:48'), cheap: true, soc: 49.35});
    h.config.gridTariffRules = nightTariff;
    h.config.wb2PhaseControlMode = 'ems';
    h.config.wb2PhaseModeId = 'goe.phase';
    h.put('goe.phase', 1);
    h.own(root + 'PhaseSwitchEnabled', true);
    h.own(root + 'MaximumPhases', 3);
    h.own('Devices.Wallbox2.OutputActive', true);
    h.own('Config.Wallbox2VehicleCapacity_kWh', 90.6);
    h.own('Config.Wallbox2MaxPower_W', 22000);
    const now = h.now(), at = date('2026-12-20T06:00'), end = date('2026-12-20T05:00');
    const ct = h.engineContext.evaluatePriceAt(now, h.engineContext.readPriceContext(now)).totalCt;
    const seed = marker => h.own(root + 'DeparturePlan_JSON', JSON.stringify({morning: {at, target: 50,
        connectedSince: h.engineContext.wallboxConnectionSince(2), latestStart: now - 900000,
        windows: [{from: end - 900000, until: end, ct, powerW: 2530, ...marker}]}}));
    const schedule = soc => h.engineContext.datedWallboxChargePlan(2, now, soc, null).morning;
    seed({smoothCompanion: '0,1'});
    const small = schedule(49.35);
    assert.equal(small.phases ?? 1, 1, JSON.stringify(small));
    assert.equal(small.windows[0].until, end);
    assert.ok(small.windows[0].ntContinuity && small.windows[1].from === end
        && small.windows[1].ct > ct && small.windows[1].until === end + 900000, JSON.stringify(small));
    assert.equal(schedule(48.5).phases, 3, 'a greater deficit still allows phase escalation');
    seed({});
    assert.equal(schedule(49.35).phases, 3, 'no exception for an unrelated independent duty');
    seed({smoothCompanion: '0,1'});
    assert.equal(schedule(50).windows.length, 0, 'a reached minimum never latches');
});
