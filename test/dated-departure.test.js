'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {plant} = require('./control-plant');

const day = (date, time = '12:00') => new Date(date + 'T' + time).getTime();
const monday = day('2026-11-30', '06:00');
const booking = (extra = {}) => JSON.stringify({date: '2026-11-30', time: '06:00', soc: 100, allowGrid: true, ...extra});
async function tripPlant(extra = {}) {
    const h = await plant({initialTime: day('2026-11-26'), initialSurplusW: 0, startDelayS: 0, split: false,
        nativeConfig: {wallboxParallelChargingEnabled: true, dhwControlEnabled: false, wb2DeadlineEnabled: true,
            wallboxMinimumSchedule: 'departure', wb2MinimumSocByDepartureEnabled: true, wb2CommissioningMaxA: 20, ...extra}});
    h.own('Devices.MyPV_DHW.Present', false);
    h.own('Devices.Wallbox0.Present', false);
    h.own('Config.Wallbox2VehicleCapacity_kWh', 90.6);
    h.own('Vehicles.Wallbox2.MobilityReserve_pct', 20);
    h.put('DP_WB2_MIN_SOC', 45); h.put('DP_WB2_TARGET', 90); h.put('DP_WB2_SOC', 41);
    h.own('Vehicles.Wallbox2.DepartureTime', '06:00');
    h.own('Vehicles.Wallbox2.DepartureTrip_JSON', booking());
    await h.advance(4);
    return h;
}
const plan = h => JSON.parse(h.value('Vehicles.Wallbox2.DeparturePlan_JSON'));

async function approachDeparture(h, soc = 95) {
    await h.replayAt(monday - 60000, [['DP_WB2_SOC', soc]]);
    await h.advance(50);
    assert.ok(h.physical().wbPowerW >= 1380, h.diagnostic());
}

for (const schedule of ['departure', 'morning']) {
    test(`an unfinished booked charge continues across departure until the confirmed goal (schedule: ${schedule})`, async () => {
        const h = await tripPlant({wallboxMinimumSchedule: schedule});
        await approachDeparture(h);
        const firstWrite = h.writes.length;
        await h.advance(30);
        assert.equal(plan(h).at, monday);
        assert.equal(plan(h).overdue, true);
        assert.equal(h.value('Vehicles.Wallbox2.TargetSoC_pct'), 100);
        assert.equal(h.value('Vehicles.Wallbox2.MustCharge'), true);
        assert.ok(h.trace.filter(t => t.at >= monday).every(t => t.wbW >= 1380), h.diagnostic());
        assert.ok(!h.writes.slice(firstWrite).some(w => w.id === 'goe.allow' && w.val === 0),
            'no stop followed by a restart at the booked time');
        h.put('DP_WB2_SOC', 100);
        await h.advance(12);
        assert.equal(h.physical().wbPowerW, 0, h.diagnostic());
        assert.equal(h.value('Vehicles.Wallbox2.TargetSoC_pct'), 90);
        h.put('DP_WB2_SOC', 98);
        await h.advance(25);
        assert.equal(h.physical().wbPowerW, 0, 'a lower report after completion cannot reopen this trip');
    });
}

async function restartPastDeparture(before, latestSamples = []) {
    const restarted = await plant({initialTime: monday + 10000, initialSurplusW: 0, split: false,
        startDelayS: 0, nativeConfig: before.config});
    for (const [id, state] of before.states) restarted.states.set(id, {...state});
    restarted.setWallboxPhysical(2, before.physical());
    await restarted.restartOutput();
    await restarted.replayAt(restarted.now(), latestSamples);
    await restarted.advance(45);
    return restarted;
}

test('a controller restarted across the departure time resumes the same unfinished plugged-in trip', async () => {
    const before = await tripPlant();
    await approachDeparture(before);
    // A new engine and output see only ioBroker's retained state and the
    // originally connected car. No timer or in-memory grant is copied.
    const restarted = await restartPastDeparture(before);
    assert.equal(plan(restarted).at, monday);
    assert.equal(plan(restarted).overdue, true);
    assert.ok(restarted.physical().wbPowerW >= 1380, restarted.diagnostic());
});

test('a native car-state change during an outage cannot inherit the prior plugged session after restart', async () => {
    const before = await tripPlant();
    await approachDeparture(before);
    // Both observed endpoints are connected. Only the wallbox has seen the
    // intervening disconnect and reconnect while the controller was down.
    const car = 'DP_WB2_CAR';
    await before.replayAt(before.now(), [[car, 2, {lc: monday - 60000}]]);
    const restarted = await restartPastDeparture(before, [[car, 2, {lc: monday + 5000}]]);
    assert.equal(plan(restarted).overdue === true, false);
    assert.equal(restarted.value('Vehicles.Wallbox2.TargetSoC_pct'), 90);
    assert.equal(restarted.physical().wbPowerW, 0, restarted.diagnostic());
});

for (const sessionRecorded of [true, false]) {
    test(`an alpha.360 grid booking survives the upgrade across departure only with session evidence: ${sessionRecorded}`, async () => {
        const before = await tripPlant({wallboxMinimumSchedule: 'morning'});
        await approachDeparture(before);
        const previous = plan(before);
        delete previous.pendingDeparture;
        if (!sessionRecorded) delete previous.morning.connectedSince;
        before.own('Vehicles.Wallbox2.DeparturePlan_JSON', JSON.stringify(previous));
        const restarted = await restartPastDeparture(before);
        assert.equal(plan(restarted).overdue === true, sessionRecorded);
        assert.equal(restarted.physical().wbPowerW > 0, sessionRecorded, restarted.diagnostic());
    });
}

test('Mii at 78.4% keeps charging past 15:00 toward 80% until unplugging and cannot restart the trip on reconnect', async () => {
    const departure = day('2026-12-04', '15:00');
    const h = await plant({initialTime: departure - 60000, mii: true, wallbox: false,
        initialSurplusW: 0, split: false, startDelayS: 0,
        nativeConfig: {wallboxParallelChargingEnabled: true, dhwControlEnabled: false,
            wb0DeadlineEnabled: true, wb0MinimumSocByDepartureEnabled: true}});
    h.own('Config.Wallbox0VehicleCapacity_kWh', 32.3);
    h.own('Vehicles.Wallbox0.DepartureTrip_JSON', booking({date: '2026-12-04', time: '15:00', soc: 80}));
    h.put('DP_WB0_MIN_SOC', 50);
    h.put('DP_WB0_TARGET', 75);
    h.put('DP_WB0_SOC', 78.4);
    await h.advance(50);
    assert.ok(h.physical().miiPowerW >= 1380, h.diagnostic());
    await h.advance(30);
    assert.ok(h.trace.filter(t => t.at >= departure).every(t => t.miiW >= 1380), h.diagnostic());
    h.put('DP_WB0_CAR', 1);
    await h.advance(10);
    assert.equal(h.physical().miiPowerW, 0, h.diagnostic());
    h.put('DP_WB0_CAR', 2);
    await h.advance(35);
    assert.equal(h.value('Vehicles.Wallbox0.TargetSoC_pct'), 75);
    assert.equal(h.value('Vehicles.Wallbox0.MustCharge'), false);
    assert.equal(h.physical().miiPowerW, 0, h.diagnostic());
});

test('first connection after the booked time cannot start a missed departure charge', async () => {
    const h = await tripPlant();
    h.put('DP_WB2_CAR', 1);
    h.own('Vehicles.Wallbox2.DepartureTrip_JSON', '');
    await h.advance(4);
    h.own('Vehicles.Wallbox2.DepartureTrip_JSON', booking());
    await h.advance(4);
    await h.replayAt(monday + 60000, [['DP_WB2_CAR', 2], ['DP_WB2_SOC', 95]]);
    await h.advance(35);
    assert.equal(h.value('Vehicles.Wallbox2.TargetSoC_pct'), 90);
    assert.equal(h.physical().wbPowerW, 0, h.diagnostic());
});

async function missedRecurringDeparture() {
    const h = await tripPlant({wb2DeadlineTargetSocEnabled: true});
    h.own('Vehicles.Wallbox2.DepartureTrip_JSON', '');
    await approachDeparture(h, 85);
    await h.advance(160);
    assert.equal(h.value('Vehicles.Wallbox2.MustCharge'), true);
    assert.ok(h.trace.filter(t => t.at >= monday).every(t => t.wbW >= 1380), h.diagnostic());
    return h;
}

test('a repeating departure clock finishes its currently due target before switching to the following day', async () => {
    const h = await missedRecurringDeparture();
    h.put('DP_WB2_SOC', 90);
    await h.advance(12);
    assert.equal(h.physical().wbPowerW, 0, h.diagnostic());
    assert.equal(h.value('Vehicles.Wallbox2.DepartureTimestamp'), day('2026-12-01', '06:00'));
    h.put('DP_WB2_SOC', 85);
    await h.advance(20);
    assert.equal(h.physical().wbPowerW, 0, 'tomorrow’s deadline does not require immediate grid charging');
});

for (const edit of ['withdraw grid-to-target permission', 'lower target']) {
    test(`an overdue recurring departure responds to an operator edit: ${edit}`, async () => {
        const h = await missedRecurringDeparture();
        if (edit === 'lower target') h.put('DP_WB2_TARGET', 83);
        else h.config.wb2DeadlineTargetSocEnabled = false;
        await h.advance(20);
        assert.equal(h.value('Vehicles.Wallbox2.MustCharge'), false);
        assert.equal(h.physical().wbPowerW, 0, h.diagnostic());
    });
}

test('a PV-only missed departure can still use surplus above the everyday target, and respects cancellation', async () => {
    const h = await tripPlant();
    h.own('Vehicles.Wallbox2.DepartureTrip_JSON', booking({allowGrid: false}));
    h.setSurplus(4000);
    await approachDeparture(h);
    await h.advance(30);
    assert.equal(plan(h).overdue, true);
    assert.equal(h.value('Vehicles.Wallbox2.MustCharge'), false);
    assert.ok(h.physical().wbPowerW >= 1380, h.diagnostic());
    h.setSurplus(0);
    await h.advance(150);
    assert.equal(h.physical().wbPowerW, 0, 'a missed PV-only target cannot buy the remaining energy');
    h.setSurplus(4000);
    await h.advance(45);
    assert.ok(h.physical().wbPowerW >= 1380, h.diagnostic());
    h.own('Vehicles.Wallbox2.DepartureTrip_JSON', '');
    await h.advance(12);
    assert.equal(h.value('Vehicles.Wallbox2.TargetSoC_pct'), 90);
    assert.equal(h.physical().wbPowerW, 0, 'clearing the booking restores the lower everyday target');
});

test('Thursday to Monday at 06:00 uses PV now, reaches the one-off 100% with grid permission and expires', async () => {
    const h = await tripPlant();
    const first = plan(h);
    assert.equal(h.value('Vehicles.Wallbox2.DepartureTimestamp'), monday);
    assert.equal(first.clock, '2026-11-30T06:00');
    assert.equal(first.gridGoal, 100);
    assert.ok(first.latestStart > h.now() + 48 * 3600000 && first.latestStart < monday - 15 * 60000);
    assert.equal(h.value('Vehicles.Wallbox2.MinimumSoC_pct'), 45);
    assert.equal(h.value('Vehicles.Wallbox2.TargetSoC_pct'), 100);
    await h.advance(25);
    assert.equal(h.physical().wbPowerW, 0, 'no premature grid charge on Thursday');
    h.setSurplus(3700);
    await h.advance(30);
    assert.ok(h.physical().wbPowerW >= 1380, h.diagnostic());
    h.setSurplus(0);
    h.put('DP_WB2_SOC', 91);
    await h.advance(12);
    const later = plan(h).latestStart;
    assert.ok(later > first.latestStart, 'PV energy already received moves the required grid window later');
    await h.replayAt(later + 1000, [['DP_WB2_SOC',91]]);
    await h.advance(35);
    assert.equal(h.value('Vehicles.Wallbox2.MustCharge'), true);
    assert.ok(h.physical().wbPowerW >= 1380, h.diagnostic());
    h.put('DP_WB2_SOC', 96);
    await h.advance(6);
    assert.equal(plan(h).latestStart, later);
    h.put('DP_WB2_SOC', 100);
    await h.advance(10);
    assert.equal(h.physical().wbPowerW, 0);
    assert.equal(h.run('wallboxChargeTarget(2, ' + monday + ')'), 90, 'output restores the normal target at the exact deadline');
    await h.replayAt(monday + 1000, [['DP_WB2_SOC',95]]);
    assert.equal(h.value('Vehicles.Wallbox2.DepartureTimestamp'), 0);
    assert.equal(h.value('Vehicles.Wallbox2.TargetSoC_pct'), 90);
    assert.equal(h.value('Vehicles.Wallbox2.MinimumSoC_pct'), 45);
});

test('one-off PV-only goal, mobility reserve and edits respect the configured minimum and original limits', async () => {
    const h = await tripPlant();
    h.own('Vehicles.Wallbox2.DepartureTrip_JSON', booking({allowGrid:false}));
    h.put('DP_WB2_SOC', 15);
    await h.advance(30);
    assert.equal(plan(h).gridGoal,45);
    assert.ok(h.physical().wbPowerW >= 1380);
    h.put('DP_WB2_SOC', 91);
    await h.replayAt(monday - 240000, [['DP_WB2_SOC',91]]);
    await h.advance(20);
    assert.equal(h.physical().wbPowerW,0);
    assert.equal(h.value('Vehicles.Wallbox2.TargetSoC_pct'),100);
    h.own('Vehicles.Wallbox2.DepartureTrip_JSON', booking());
    await h.advance(25);
    assert.ok(h.physical().wbPowerW >= 1380);
    h.own('Vehicles.Wallbox2.DepartureTrip_JSON', booking({allowGrid:false}));
    assert.equal(h.run('liveDepartureMinimumW(2,91,100,1,230,Date.now(),4000)'),0);
    await h.advance(12);
    assert.equal(h.value('Vehicles.Wallbox2.MustCharge'),false);
    h.own('Vehicles.Wallbox2.DepartureTrip_JSON', booking({soc:null,allowGrid:null}));
    await h.advance(2);
    assert.equal(plan(h).target,90);
    assert.equal(plan(h).gridGoal,45);
    h.own('Vehicles.Wallbox2.DepartureTrip_JSON','');
    await h.advance(2);
    assert.equal(h.value('Vehicles.Wallbox2.DepartureTimestamp'),monday);
});

test('invalid calendar entries never fall through to the daily clock and a same-clock date edit moves the price session', async () => {
    const h = await tripPlant({wb2PriceChargingEnabled:true});
    h.own('Config.Wallbox2PriceChargingEnabled',true);
    await h.advance(6);
    const session=h.value('Vehicles.Wallbox2.PriceSessionId');
    assert.ok(session);
    assert.equal(h.value('Vehicles.Wallbox2.PriceDeadlineTimestamp'),monday);
    h.own('Vehicles.Wallbox2.DepartureTrip_JSON',booking({date:'2026-12-01'}));
    await h.advance(2);
    assert.equal(h.value('Vehicles.Wallbox2.PriceDeadlineTimestamp'),day('2026-12-01','06:00'));
    assert.equal(h.value('Vehicles.Wallbox2.PriceSessionId'),session);
    for (const invalid of [booking({date:'2026-11-31'}),booking({time:'24:00'}),booking({soc:125}),'{']) {
        h.own('Vehicles.Wallbox2.DepartureTrip_JSON',invalid);
        await h.advance(2);
        assert.equal(h.value('Vehicles.Wallbox2.DepartureTimestamp'),0);
        assert.equal(h.value('Vehicles.Wallbox2.TargetSoC_pct'),90);
    }
});

function darkForecast(h) {
    const first = Math.floor(h.now() / 900000) * 900000;
    const slots = Array.from({length: 192}, (_, i) => ({timestamp: first + i * 900000}));
    h.engineContext.weekend = {pv: slots.map(s => ({...s, valueW: 0})), house: slots.map(s => ({...s, valueW: 900})),
        prices: {total: slots.map(s => ({...s, value_ct_kWh: 30}))}};
    h.run('historyReady = true; buildDevicePlan(weekend); updateVehicles()');
    return JSON.parse(h.value('Plan.Wallbox2_48h_JSON'));
}

for (const parallel of [true, false]) test(`an overdue booking appears in the 48-hour plan up to its remaining energy, parallel=${parallel}`, async () => {
    const h = await tripPlant({wallboxParallelChargingEnabled: parallel});
    await approachDeparture(h);
    await h.replayAt(monday + 5 * 60000, [['DP_WB2_SOC', 95]]);
    const series = darkForecast(h);
    assert.ok(series[0].valueW > 0, 'use the ten remaining minutes of the current quarter');
    assert.ok(series.some((slot, i) => i > 0 && slot.valueW > 0));
    const acKWh = require('../lib/planning-explanation').plannedEnergy(series, h.now(), Infinity);
    assert.ok(Math.abs(acKWh - 0.05 * 90.6 / 0.9) < 0.005, 'energy reserved after the missed deadline: ' + acKWh);
    assert.ok(series.every(slot => !slot.bookedPurchase));
    assert.equal(series.at(-1).valueW, 0);
});

test('rolling 48-hour plan only purchases the missing trip energy when the backup enters the forecast', async () => {
    const h = await tripPlant();
    assert.ok(darkForecast(h).every(slot => slot.valueW === 0), 'dark Thursday/Friday are available for higher-priority cars');
    await h.replayAt(monday-30*3600000,[['DP_WB2_SOC',75]]);
    const slots = darkForecast(h), bound = plan(h).latestStart;
    assert.ok(slots.some(slot=>slot.valueW>0 && slot.timestamp>=bound && slot.timestamp<monday));
    assert.ok(slots.every(slot=>slot.valueW===0 || slot.timestamp>=bound && slot.timestamp<monday));
    const kWh = slots.reduce((sum,slot)=>sum+slot.valueW*0.25/1000,0);
    assert.ok(kWh >= 0.25*90.6/0.9-0.02 && kWh < 0.25*90.6/0.9+0.1, 'grid energy to 100 percent: '+kWh);
});

test('a cheap grid slot cannot charge beyond the configured minimum without the one-off permission', async () => {
    const h = await tripPlant({wb2PriceChargingEnabled: true});
    h.own('Config.Wallbox2PriceChargingEnabled', true);
    h.own('Config.Wallbox2PriceMax_ct_kWh', 40);
    h.own('Vehicles.Wallbox2.DepartureTrip_JSON', booking({allowGrid: false}));
    h.put('DP_WB2_SOC', 79);
    await h.advance(6);
    const first = Math.floor(h.now() / 900000) * 900000;
    const slots = Array.from({length: 192}, (_, i) => ({timestamp: first + i * 900000}));
    h.engineContext.cheapTrip = {
        pv: slots.map(s => ({...s, valueW: 0})),
        house: slots.map(s => ({...s, valueW: 900})),
        prices: {total: slots.map(s => ({...s, value_ct_kWh: 5}))}
    };
    const forecast = () => {
        h.run('historyReady = true; buildDevicePlan(cheapTrip); updateVehicles()');
        return JSON.parse(h.value('Plan.Wallbox2_48h_JSON'));
    };
    assert.ok(forecast().every(s => s.valueW === 0), 'no purchase above 45% for the PV-only trip');
    h.own('Vehicles.Wallbox2.DepartureTrip_JSON', booking());
    await h.advance(2);
    assert.ok(forecast().some(s => s.valueW > 0 && s.priceDepartureAt === monday && s.gridChargeW > 0),
        'a permitted purchase is bound to the Monday departure');
});
