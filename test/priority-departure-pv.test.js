'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
process.env.TZ = 'Europe/Berlin';
const {plant} = require('./control-plant');

async function bookedPvPlant() {
    const h = await plant({mii: true, wallbox: false, battery: true, batteryHeadType: 2,
        batteryHeadMaxSoc: 100, batteryHeadPollMs: 2000,
        initialTime: new Date('2026-12-18T11:30').getTime(),
        initialSurplusW: 1934, startDelayS: 300, minimumRuntimeS: 0, split: false,
        nativeConfig: {batteryDispatchMode: 'sunenergy-heads', batteryPvPriorityEnabled: true,
            batteryWallboxHalfStepEnabled: true, wallboxParallelChargingEnabled: true,
            wallboxMinimumSchedule: 'morning', wb0DeadlineEnabled: true, wb0MinimumSocByDepartureEnabled: true, dhwControlEnabled: false}});
    h.own('Devices.MyPV_DHW.Present', false);
    h.own('Control.TargetGridPower_W', 0);
    h.own('Config.WallboxStartReserve_W', 150);
    h.own('Config.BatteryDeadband_W', 10);
    h.own('Config.BatteryMaxSoC_pct', 100);
    h.own('Config.Wallbox0VehicleCapacity_kWh', 32.3);
    h.own('Vehicles.Wallbox0.MobilityReserve_pct', 20);
    h.put('DP_WB_PRIORITY', 0);
    h.put('DP_WB0_MIN_SOC', 75);
    h.put('DP_WB0_TARGET', 90);
    h.put('DP_WB0_SOC', 72);
    h.put(h.mapping.DP_BATTERY_SOC, 40);
    const timestamp = h.now() - 1000;
    h.own('Plan.BatteryTargetSoC_48h_JSON', JSON.stringify([{timestamp, value_pct: 70}]));
    h.own('Plan.BatteryPower_48h_JSON', JSON.stringify([{timestamp, valueW: 1934, requiredPvChargeW: 1934, gridChargeW: 0}]));
    h.own('Plan.Wallbox0_48h_JSON', JSON.stringify([{timestamp, valueW: 0, phases: 1, gridChargeW: 0}]));
    return h;
}

test('a manually preferred PV-only booked departure takes the surplus before the soft storage target', async () => {
    const h = await bookedPvPlant();
    await h.advance(60);
    assert.equal(h.physical().miiAllow, 0, h.diagnostic());
    assert.ok(h.physical().batteryW > 1700, h.diagnostic());
    h.own('Vehicles.Wallbox0.DepartureTrip_JSON', JSON.stringify({date: '2026-12-18', time: '15:00', soc: 90, allowGrid: false}));
    await h.advance(100);
    assert.equal(h.value('Vehicles.Wallbox0.MustCharge'), false, h.diagnostic());
    assert.equal(h.value('Control.BatteryPVReserve_W'), 0, h.diagnostic());
    assert.equal(h.physical().miiAllow, 0, 'normal PV start delay remains');
    await h.advance(280);
    assert.equal(h.physical().miiAllow, 1, h.diagnostic());
    assert.ok(h.physical().miiPowerW >= 1380 && h.physical().miiPowerW <= 1934, h.diagnostic());
    assert.ok(h.physical().batteryW >= 0 && h.physical().batteryW <= 1934 - h.physical().miiPowerW + 10, h.diagnostic());
    assert.equal(h.value('Control.Wallbox0PriceGridCharge_W'), 0);
    h.setSurplus(3000);
    await h.advance(100);
    assert.ok(h.physical().miiPowerW >= 2760 && h.physical().miiPowerW <= 3000, h.diagnostic());
    h.put('DP_WB0_SOC', 90);
    await h.advance(100);
    assert.equal(h.physical().miiAllow, 0, h.diagnostic());
    assert.equal(h.value('Control.BatteryPVReserve_W'), 2400);
});

test('the booked trip forecast assigns PV to the preferred vehicle and then stores the remainder', async () => {
    const h = await bookedPvPlant();
    h.own('Vehicles.Wallbox0.DepartureTrip_JSON', JSON.stringify({date: '2026-12-18', time: '15:00', soc: 90, allowGrid: false}));
    await h.advance(10);
    const first = Math.floor(h.now() / 900000) * 900000;
    const slots = Array.from({length: 192}, (_, i) => ({timestamp: first + i * 900000}));
    h.engineContext.departureData = {
        pv: slots.map(s => ({...s, valueW: 2934})),
        house: slots.map(s => ({...s, valueW: 1000})),
        prices: {total: slots.map(s => ({...s, value_ct_kWh: 30}))}
    };
    h.run('historyReady = true; buildDevicePlan(departureData); updateVehicles()');
    const car = JSON.parse(h.value('Plan.Wallbox0_48h_JSON'))[0];
    const battery = JSON.parse(h.value('Plan.BatteryPower_48h_JSON'))[0];
    assert.ok(car.valueW >= 1380 && car.valueW <= 1934, JSON.stringify({car, battery}));
    assert.equal(car.gridChargeW || 0, 0);
    assert.ok(battery.valueW >= 0 && battery.valueW + car.valueW <= 1934 + 1, JSON.stringify({car, battery}));
});

test('a booking without explicit manual preference leaves the original battery priority intact', async () => {
    const h = await bookedPvPlant();
    h.put('DP_WB_PRIORITY', -1);
    h.own('Vehicles.Wallbox0.DepartureTrip_JSON', JSON.stringify({date: '2026-12-18', time: '15:00', soc: 90, allowGrid: false}));
    await h.advance(360);
    assert.equal(h.physical().miiAllow, 0, h.diagnostic());
    assert.ok(h.value('Control.BatteryPVReserve_W') >= 1900, h.diagnostic());
});

test('the priority booking cannot waive storage reserve or start on insufficient PV', async () => {
    const h = await bookedPvPlant();
    h.own('Vehicles.Wallbox0.DepartureTrip_JSON', JSON.stringify({date: '2026-12-18', time: '15:00', soc: 90, allowGrid: false}));
    h.put(h.mapping.DP_BATTERY_SOC, 20);
    await h.advance(350);
    assert.equal(h.physical().miiAllow, 0, h.diagnostic());
    assert.ok(h.value('Control.BatteryPVReserve_W') >= 1900, h.diagnostic());
    h.put(h.mapping.DP_BATTERY_SOC, 40);
    h.setSurplus(1200);
    await h.advance(350);
    assert.equal(h.physical().miiAllow, 0, h.diagnostic());
    assert.equal(h.value('Control.Wallbox0PriceGridCharge_W'), 0);
    assert.ok(h.physical().batteryW >= 0);
});
