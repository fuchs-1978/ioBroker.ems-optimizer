'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {plant} = require('./control-plant');

test('EQE minimum charging rejects brief surplus pulses and uses sustained PV steps', async () => {
    const h = await plant({initialSurplusW: 500, startDelayS: 0, split: false,
        nativeConfig: {wallboxParallelChargingEnabled: true, dhwControlEnabled: false}});
    h.own('Devices.MyPV_DHW.Present', false);
    h.own('Devices.Wallbox0.Present', false);
    h.own('Config.Wallbox2PriceChargingEnabled', false);
    h.put('DP_WB2_MIN_SOC', 50);
    h.put('DP_WB2_SOC', 37);
    await h.advance(30);
    assert.equal(h.physical().wbPowerW, 6 * 230);
    const start = h.trace.length;
    for (const duration of [4, 8, 32, 40, 6]) {
        h.setSurplus(2900);
        await h.advance(duration);
        h.setSurplus(500);
        await h.advance(8);
    }
    assert.deepEqual([...new Set(h.trace.slice(start).map(t => t.wbW))], [6 * 230]);

    // The first eight amps are supported throughout. Higher steps each need
    // their own uninterrupted surplus, even if one brief peak reaches 12 A.
    h.setSurplus(2000);
    await h.advance(28);
    h.setSurplus(2900);
    await h.advance(12);
    assert.equal(h.physical().amps, 6);
    h.setSurplus(2000);
    await h.advance(20);
    assert.equal(h.physical().amps, 8);
    h.setSurplus(2900);
    await h.advance(85);
    assert.equal(h.physical().amps, 12);
    h.setSurplus(500);
    await h.advance(6);
    assert.equal(h.physical().wbPowerW, 6 * 230);
    assert.ok(h.trace.slice(start).every(t => t.physicalAllow === 1));

    h.put('DP_WB2_AMIN', 10);
    await h.advance(12);
    assert.equal(h.value('Control.Targets.Wallbox2_W'), 10 * 230, 'manual minimum applies within the qualification window');
    h.put('DP_HA_CRITICAL', true);
    await h.advance(1);
    assert.equal(h.value('Control.Targets.Wallbox2_W'), 0, 'house connection protection acts on the next tick');
});

test('NVP diagnostic mode cannot oscillate the output-owner mode during a quiet plant', async () => {
    const h = await plant({wallbox: false, mii: true, initialSurplusW: 0});
    h.run('dhwOutputStatus(false, 0, "idle")');
    const ownerMode = h.value('Control.Mode');
    for (let n = 0; n < 10; n++) {
        h.run('realtimeControl()');
        assert.equal(h.value('Control.Mode'), ownerMode,
            'NVP tick must not create a false ownership-mode edge');
        assert.equal(h.value('Control.RegulatorMode'), 'PRODUKTIVFREIGABE');
        h.run('dhwOutputStatus(false, 0, "idle")');
        assert.equal(h.value('Control.Mode'), ownerMode);
    }
    h.own('System.RealOutputsEnabled', false);
    h.run('realtimeControl()');
    assert.equal(h.value('Control.RegulatorMode'), 'SIMULATION', 'real master change remains visible');
});

test('idle retained heater ownership cannot oscillate mode between the two output drivers', async () => {
    for (const alpha of [false, true]) {
        const h = await plant({wallbox: false, initialSurplusW: 0});
        h.config.multiWallboxAlphaArmed = alpha;
        h.run('dhwOutputWasActive=false; dhwStopPending=true');
        h.run('dhwOutputStatus(false, 0, "awaiting independent stop proof")');
        const expected = alpha ? 'ALPHA_DHW' : 'DHW_PRODUCTION';
        assert.equal(h.value('Devices.MyPV_DHW.OutputActive'), false);
        assert.equal(h.value('Devices.MyPV_DHW.OutputOwned'), true);
        const before = h.writes.length;
        for (let n = 0; n < 20; n++) {
            assert.equal(h.value('Control.Mode'), expected, 'idle ownership is distinct from electrical activity');
            await h.output.tick();
            assert.equal(h.value('Control.Mode'), expected, 'wallbox driver uses the same ownership contract');
            h.run('dhwOutputStatus(false, 0, "awaiting independent stop proof")');
        }
        assert.equal(h.writes.length, before, 'diagnostic ownership reporting sends no new device commands');
        h.run('dhwStopPending=false; dhwOutputWasActive=false');
        h.run('heaterReservationRecords.clear()');
        h.own('Devices.MyPV_DHW.OutputReservationState_JSON', '');
        h.run('dhwOutputStatus(false, 0, "released")');
        assert.equal(h.value('Devices.MyPV_DHW.OutputOwned'), false);
        assert.equal(h.value('Control.Mode'), alpha ? 'ALPHA_READY' : 'SIMULATION');
        await h.output.tick();
        assert.equal(h.value('Control.Mode'), alpha ? 'ALPHA_READY' : 'SIMULATION');
    }
});

function armPricePlans(h, {batteryW = 1200, wallboxW = 2300, price = 15, limit = 15,
    until = h.now() + 15 * 60000, floor = 60} = {}) {
    h.run("CFG.dp.dynamicEnergyPriceEnabled='';CFG.dp.dynamicGridFeeEnabled=''");
    h.own('Config.DynamicEnergyPriceEnabled', false);
    h.own('Config.DynamicGridFeeEnabled', false);
    h.own('Config.FixedEnergyComponent_ct_kWh', price);
    h.own('Config.FixedGridFee_ct_kWh', 0);
    h.own('Config.BatteryPriceChargingEnabled', batteryW > 0);
    h.own('Config.BatteryPriceMax_ct_kWh', 0);
    h.own('Config.Wallbox2PriceChargingEnabled', wallboxW > 0);
    h.own('Config.Wallbox2PriceMax_ct_kWh', 0);
    h.own('Config.PriceChargingHorizon_h', 24);
    h.run('updateVehicles()');
    const sessionId = h.value('Vehicles.Wallbox2.PriceSessionId');
    const common = {timestamp: h.now(), priceOptimized: true, priceLimitCt: limit,
        priceChargeUntil: until};
    h.own('Plan.BatteryPower_48h_JSON', JSON.stringify([{...common, valueW: batteryW,
        gridChargeW: batteryW, targetSoCPct: 70, dischargeFloorPct: floor}]));
    h.own('Plan.Wallbox2_48h_JSON', JSON.stringify([{...common, valueW: wallboxW,
        gridChargeW: wallboxW, phases: 1, priceSessionId: sessionId}]));
    return {sessionId, until};
}

test('prepared same-car continuation passes the real allocator but waits for OFF ACK and physical zero', async () => {
    const h = await plant({startDelayS: 120, split: false});
    await h.advance(160);
    assert.equal(h.physical().allow, 1, h.diagnostic());
    assert.equal(h.value('Control.SelectedWallbox'), 2);
    assert.equal(h.run('wallboxSequenceResume[2].qualified'), true,
        'a real owned active edge was observed by this engine session');
    const stoppedAt = h.now();
    // Inject the known peer interlock at the output-state-machine boundary.
    // The same real output then handles its delayed allow ACK and physical
    // stop; the test does not replace either handshake with the resume token.
    await h.output.stop(h.output.devices[2], 'Sequenzbetrieb: Ladefreigabe Wallbox 0 noch aktiv');
    assert.equal(h.value('Devices.Wallbox2.SequenceResumePending'), true);
    assert.equal(h.value('Devices.Wallbox2.OutputActive'), false);
    assert.equal(h.physical().allow, 1, 'the stop command has not yet reached the car');
    await h.advance(2);
    const allocation = JSON.parse(h.value('Control.Wallbox2.AllocationDiagnostics_JSON'));
    assert.equal(allocation.start.reason, 'prepared-sequence-resume', h.diagnostic());
    assert.ok(allocation.targetA >= 6);
    assert.equal(h.value('Devices.Wallbox2.OutputOwned'), true);
    assert.equal(h.value('Devices.Wallbox2.StopConfirmedAt'), 0, 'OFF has not yet been acknowledged');
    assert.equal(h.writes.filter(row => row.id === 'goe.allow' && row.val === 1
        && row.at >= stoppedAt).length, 0, 'positive target cannot bypass pending OFF');
    await h.advance(30);
    const restart = h.writes.find(row => row.id === 'goe.allow' && row.val === 1 && row.at > stoppedAt);
    assert.ok(restart, h.diagnostic());
    assert.ok(restart.at >= stoppedAt + 4000, 'wait for the delayed OFF ACK and physical zero');
    assert.ok(restart.at < stoppedAt + 120000, 'no duplicate two-minute start countdown');
    assert.equal(h.physical().allow, 1, h.diagnostic());
    assert.equal(h.value('Devices.Wallbox2.SequenceResumePending'), false);
});

test('qualified manual EQE to Mii handoff skips repeated start delay but waits for confirmed OFF and electrical zero', async () => {
    const h = await plant({mii: true, startDelayS: 120, minimumRuntimeS: 600,
        split: false, wallboxStopResponseDelayMs: 10000, lpcLimitW: 4200});
    h.setWallboxPhysical(0, {allow: 0, amps: 8});
    const coldAt = h.now();
    await h.advance(120);
    assert.ok(!h.writes.some(row => row.id === 'goe.allow' && row.val === 1),
        'an initial cold start still requires the configured continuous 120 seconds');
    await h.advance(40);
    const coldOn = h.writes.find(row => row.id === 'goe.allow' && row.val === 1);
    assert.ok(coldOn && coldOn.at >= coldAt + 120000, h.diagnostic());
    await h.advance(60); // unchanged ownership is retained while the active-output heartbeat remains fresh
    assert.equal(h.physical().allow, 1, h.diagnostic());
    assert.equal(h.physical().miiAllow, 0, h.diagnostic());
    assert.equal(h.value('Control.SelectedWallbox'), 2);
    assert.equal(h.value('Devices.Wallbox2.OutputOwned'), true);
    assert.ok(h.value('Vehicles.Wallbox2.MinimumRunTimeRemaining_s') > 500);
    const requestedAt = h.now();
    h.put('DP_WB_PRIORITY', 0);
    await h.advance(2);
    assert.equal(h.value('Control.SelectedWallbox'), 0, 'explicit priority requests the other eligible car');
    const off = h.writes.find(row => row.id === 'goe.allow' && row.val === 0 && row.at > requestedAt);
    assert.ok(off, h.diagnostic());
    await h.advance(4);
    assert.equal(h.physical().allow, 0, 'old permission is now acknowledged OFF');
    assert.ok(h.physical().wbPowerW > 0,
        `the old vehicle still has delayed electrical uptake\n${h.diagnostic()}\n${JSON.stringify(h.writes.slice(-12))}`);
    assert.equal(h.physical().miiAllow, 0);
    assert.equal(h.value('Devices.Wallbox2.OutputOwned'), true, 'residual load keeps the interlock');
    assert.equal(h.value('Devices.Wallbox2.StopPowerPending'), true);
    assert.ok(!h.writes.some(row => row.id === 'goe0.allow' && row.val === 1 && row.at > requestedAt));
    await h.advance(40);
    const on = h.writes.find(row => row.id === 'goe0.allow' && row.val === 1 && row.at > requestedAt);
    assert.ok(on, h.diagnostic());
    assert.ok(on.at < requestedAt + 120000, 'a qualified vehicle handoff does not wait another 120 seconds');
    const zero = h.trace.find(row => row.at >= off.at + 4000 && row.physicalAllow === 0 && row.wbW === 0);
    assert.ok(zero, h.diagnostic());
    assert.ok(on.at >= zero.at, 'Mii ON cannot precede fresh physical EQE zero');
    assert.ok(on.at >= off.at + 14000, 'the delayed vehicle response is separate from its earlier OFF ACK');
    const command = h.writes.find(row => row.id === 'goe0.cmd' && row.at > requestedAt);
    assert.equal(command?.val, 6, 'the new vehicle starts at its physical 6 A minimum');
    assert.ok(on.at >= command.at + 4000, 'new 6 A command ACK still precedes the charging permission');
    assert.equal(h.physical().allow, 0);
    assert.equal(h.physical().miiAllow, 1, h.diagnostic());
    assert.equal(h.value('Devices.Wallbox0.OutputOwned'), true);
    assert.equal(h.value('Devices.Wallbox2.OutputOwned'), false);
    armPricePlans(h, {batteryW: 0});
    assert.equal(h.run("priceChargingAuthorization('Wallbox2', currentPlanItem('Wallbox2', Date.now())).allowed"), true,
        'the old EQE has a valid competing cheap-charge plan');
    await h.advance(120);
    assert.equal(h.value('Control.SelectedWallbox'), 0, 'persistent explicit priority cannot bounce back to the EQE');
    assert.equal(h.physical().miiAllow, 1, h.diagnostic());
    assert.ok(h.trace.every(row => !(row.wbW > 20 && row.miiW > 20)), 'no overlap of electrical vehicle loads');
    assert.ok(h.trace.every(row => !(row.physicalAllow === 1 && row.miiAllow === 1)), 'no overlap of acknowledged permissions');
    assert.ok(h.trace.every(row => row.wbW + row.miiW + row.heaterW <= 4200),
        'the shared LPC limit cannot be reused by the new car or heater during handoff');
    assert.ok(!h.writes.some(row => row.id === 'goe.allow' && row.val === 1 && row.at > requestedAt),
        'old still-released vehicle cannot automatically regain ownership');
    assert.ok(h.trace.every(row => row.phaseImportW.every(watts => watts <= 63 * 230)), 'phase fuse limits remain binding');
});

test('qualified Mii target end hands over to EQE without a second cold delay or electrical overlap', async () => {
    const h = await plant({mii: true, startDelayS: 120, minimumRuntimeS: 600,
        split: false, wallboxStopResponseDelayMs: 10000, lpcLimitW: 4200});
    h.setWallboxPhysical(2, {allow: 0, amps: 8});
    h.put('DP_WB_PRIORITY', 0);
    const coldAt = h.now();
    await h.advance(120);
    assert.ok(!h.writes.some(row => row.id === 'goe0.allow' && row.val === 1));
    await h.advance(40);
    assert.equal(h.physical().miiAllow, 1, h.diagnostic());
    assert.equal(h.physical().allow, 0);
    assert.ok(h.writes.find(row => row.id === 'goe0.allow' && row.val === 1)?.at >= coldAt + 120000);
    await h.advance(60);
    assert.ok(h.value('Vehicles.Wallbox0.MinimumRunTimeRemaining_s') > 500);
    const requestedAt = h.now();
    h.put('DP_WB0_TARGET', 50);
    await h.advance(2);
    assert.equal(h.states.get('DP_WB_PRIORITY').val, 0, 'the target end, not a priority change, selects the next car');
    assert.equal(h.value('Vehicles.Wallbox0.Release'), false);
    assert.equal(h.value('Control.SelectedWallbox'), 2,
        `${h.diagnostic()}\n${JSON.stringify(h.run('wallboxVehicleHandoffObservation'))}`);
    const off = h.writes.find(row => row.id === 'goe0.allow' && row.val === 0 && row.at > requestedAt);
    assert.ok(off, h.diagnostic());
    await h.advance(4);
    assert.equal(h.physical().miiAllow, 0);
    assert.ok(h.physical().miiPowerW > 0, 'acknowledged OFF does not yet mean vehicle electrical zero');
    assert.equal(h.value('Devices.Wallbox0.OutputOwned'), true);
    assert.equal(h.value('Devices.Wallbox0.StopPowerPending'), true);
    assert.ok(!h.writes.some(row => row.id === 'goe.allow' && row.val === 1 && row.at > requestedAt));
    await h.advance(40);
    const on = h.writes.find(row => row.id === 'goe.allow' && row.val === 1 && row.at > requestedAt);
    const zero = h.trace.find(row => row.at >= off.at + 4000 && row.miiAllow === 0 && row.miiW === 0);
    const command = h.writes.find(row => row.id === 'goe.cmd' && row.at > requestedAt);
    assert.ok(on && zero, `${h.diagnostic()}\n${h.value('Control.Wallbox2.AllocationDiagnostics_JSON')}`
        + `\n${JSON.stringify(h.run('wallboxVehicleHandoff'))}`);
    assert.ok(on.at < requestedAt + 120000, 'a qualified target-end handoff avoids another full start delay');
    assert.ok(on.at >= zero.at && on.at >= off.at + 14000);
    assert.equal(command?.val, 6);
    assert.ok(on.at >= command.at + 4000, 'fresh 6 A ACK remains required');
    assert.equal(h.physical().allow, 1);
    assert.equal(h.physical().miiAllow, 0);
    assert.ok(h.trace.every(row => !(row.wbW > 20 && row.miiW > 20)));
    assert.ok(h.trace.every(row => !(row.physicalAllow === 1 && row.miiAllow === 1)));
    assert.ok(h.trace.every(row => row.wbW + row.miiW + row.heaterW <= 4200));
    assert.ok(h.trace.every(row => row.phaseImportW.every(watts => watts <= 63 * 230)));
});

test('parallel priority handoff replaces above-minimum Mii before 600s hold and avoids a repeated 300s start', async () => {
    const h = await plant({mii: true, startDelayS: 300, minimumRuntimeS: 600,
        split: false, initialSurplusW: 3000, wallboxStopResponseDelayMs: 10000});
    h.config.wallboxParallelChargingEnabled = true;
    h.config.wallboxStopDelayS = 600;
    h.own('Config.WallboxParallelChargingEnabled', true);
    h.own('Config.WallboxStopDelay_s', 600);
    h.setWallboxPhysical(2, {allow: 0, amps: 8});
    h.put('DP_WB_PRIORITY', 0);
    const coldAt = h.now();
    await h.advance(350);
    assert.equal(h.physical().miiAllow, 1, h.diagnostic());
    assert.equal(h.physical().allow, 0, h.diagnostic());
    assert.ok(h.writes.find(row => row.id === 'goe0.allow' && row.val === 1)?.at >= coldAt + 300000,
        'parallel mode retains the configured cold start qualification');
    assert.ok(h.value('Vehicles.Wallbox0.MinimumRunTimeRemaining_s') > 500);
    const requestedAt = h.now();
    h.put('DP_WB_PRIORITY', 2);
    await h.advance(6);
    const off = h.writes.find(row => row.id === 'goe0.allow' && row.val === 0 && row.at > requestedAt);
    assert.ok(off, 'explicit above-minimum priority handoff must not be held by the donor timers: '
        + h.diagnostic() + '\n' + h.value('Control.ParallelWallboxAllocation_JSON'));
    assert.equal(h.physical().miiAllow, 0, 'fresh donor OFF ACK has arrived');
    assert.ok(h.physical().miiPowerW > 0, 'vehicle uptake persists beyond the Modbus OFF ACK');
    assert.equal(h.physical().allow, 0, 'recipient waits for electrical rest');
    assert.equal(h.value('Devices.Wallbox0.OutputOwned'), true);
    assert.equal(h.value('Devices.Wallbox0.StopPowerPending'), true);
    assert.ok(h.value('Devices.Wallbox0.OutputReservedPower_W') >= h.physical().miiPowerW,
        'pending donor current remains reserved');
    await h.advance(50);
    const on = h.writes.find(row => row.id === 'goe.allow' && row.val === 1 && row.at > requestedAt);
    const zero = h.trace.find(row => row.at >= off.at + 4000 && row.miiAllow === 0 && row.miiW === 0);
    const current = h.writes.find(row => row.id === 'goe.cmd' && row.at > requestedAt);
    assert.ok(on && zero, h.diagnostic() + '\n' + h.value('Control.ParallelWallboxAllocation_JSON'));
    assert.ok(on.at < requestedAt + 300000, 'qualified priority handoff has no second cold-start countdown');
    assert.ok(on.at >= off.at + 14000 && on.at >= zero.at,
        'fresh physical zero is distinct from the earlier OFF acknowledgement');
    assert.equal(current?.val, 6, 'recipient starts at the physical six ampere minimum');
    assert.ok(on.at >= current.at + 4000, 'fresh recipient current ACK remains mandatory: '
        + JSON.stringify(h.writes.filter(row => row.id.startsWith('goe') && row.at > requestedAt)));
    assert.equal(h.physical().miiAllow, 0);
    assert.equal(h.physical().allow, 1);
    assert.ok(h.trace.filter(row => row.at > requestedAt)
        .every(row => !(row.wbW > 20 && row.miiW > 20)), 'single-car budget is not spent twice');
    assert.ok(h.trace.filter(row => row.at > requestedAt)
        .every(row => !(row.physicalAllow === 1 && row.miiAllow === 1)), 'no permission overlap during transfer');
});

for (const scenario of ['confirmed stop', 'missing OFF', 'two funded cars']) {
    test(`parallel minimum-SoC handoff from running EQV to returning Mii: ${scenario}`, async () => {
        const h = await plant({wallboxIndex: 1, mii: true, split: false, startDelayS: 300, minimumRuntimeS: 600,
            initialSurplusW: 1750, wallboxStopResponseDelayMs: 10000,
            nativeConfig: {wallboxParallelChargingEnabled: true, wallboxStopDelayS: 600}});
        h.own('Config.WallboxParallelChargingEnabled', true);
        h.own('Config.WallboxStopDelay_s', 600);
        h.own('Config.WallboxStartReserve_W', 150);
        h.put('DP_WB_PRIORITY', 0); // same preference before and after the Mii returns
        h.put('DP_WB0_CAR', 1);
        h.put('DP_WB0_MIN_SOC', 50);
        h.put('DP_WB1_MIN_SOC', 50);
        h.put('DP_WB1_SOC', 55);
        await h.advance(348);
        assert.equal(h.physical().allow, 1, 'the optional EQV is charging');
        assert.equal(h.physical().miiAllow, 0);
        const at = h.now();
        h.setSurplus(scenario === 'two funded cars' ? 7500 : 3300);
        if (scenario === 'missing OFF') h.setWallboxStopAck(1, false);
        h.put('DP_WB0_SOC', 48);
        h.put('DP_WB0_CAR', 2);
        await h.advance(scenario === 'missing OFF' ? 625 : 55);
        const off = h.writes.find(w => w.at > at && w.id === 'goe.allow' && w.val === 0);
        const on = h.writes.find(w => w.at > at && w.id === 'goe0.allow' && w.val === 1);
        if (scenario === 'two funded cars') {
            assert.ok(on && !off, 'independently funded parallel charging remains possible');
            assert.ok(h.physical().wbPowerW > 20 && h.physical().miiPowerW > 20);
            h.setSurplus(1650);
            await h.advance(8);
            const allocation = JSON.parse(h.value('Control.ParallelWallboxAllocation_JSON'));
            const eqv = allocation.allocations.find(entry => entry.wb === 1);
            assert.equal(eqv.targetA, 0);
            assert.equal(eqv.authorized, true, 'an ordinary dip during established parallel charging keeps its timer');
            return;
        }
        assert.ok(off && off.at <= at + 6000, 'an exclusive allocation must withdraw the donor at once');
        assert.ok(h.trace.filter(t => t.at > at).every(t =>
            !(t.wbW > 20 && t.miiW > 20) && !(t.physicalAllow === 1 && t.miiAllow === 1)));
        if (scenario === 'missing OFF') {
            assert.equal(on, undefined, 'the recipient cannot start with unconfirmed donor OFF');
            return;
        }
        const quiet = h.trace.find(t => t.at >= off.at && t.physicalAllow === 0 && t.wbW === 0);
        assert.ok(quiet && on && on.at >= quiet.at && on.at < at + 55000,
            'physical quiet must precede prompt recipient release');
        assert.ok(h.trace.some(t => t.at > off.at && t.physicalAllow === 0 && t.wbW > 20),
            'the vehicle still draws power after the OFF acknowledgement');
    });
}

test('parallel priority handoff cannot release recipient while donor OFF acknowledgement is missing', async () => {
    const h = await plant({mii: true, startDelayS: 300, minimumRuntimeS: 600,
        split: false, initialSurplusW: 3000});
    h.config.wallboxParallelChargingEnabled = true;
    h.own('Config.WallboxParallelChargingEnabled', true);
    h.put('DP_WB_PRIORITY', 0);
    await h.advance(350);
    assert.equal(h.physical().miiAllow, 1, h.diagnostic());
    h.setWallboxStopAck(0, false);
    const requestedAt = h.now();
    h.put('DP_WB_PRIORITY', 2);
    await h.advance(18);
    assert.ok(h.writes.some(row => row.id === 'goe0.allow' && row.val === 0 && row.at > requestedAt),
        'priority handoff begins stopping the donor');
    assert.equal(h.states.get('goe0.allow').ack, false, 'OFF is still unacknowledged');
    assert.equal(h.physical().miiAllow, 1);
    assert.equal(h.physical().allow, 0);
    assert.ok(!h.writes.some(row => row.id === 'goe.allow' && row.val === 1 && row.at > requestedAt),
        'allocation intent cannot replace the donor OFF acknowledgement');
    assert.ok(h.value('Devices.Wallbox0.OutputReservedPower_W') >= h.physical().miiPowerW);
});

test('parallel below-minimum cars keep both physical floors when manual priority changes', async () => {
    const h = await plant({mii: true, startDelayS: 0, minimumRuntimeS: 600,
        split: false, initialSurplusW: 6000});
    h.config.wallboxParallelChargingEnabled = true;
    h.own('Config.WallboxParallelChargingEnabled', true);
    h.put('DP_WB0_MIN_SOC', 60); h.put('DP_WB2_MIN_SOC', 60);
    h.put('DP_WB_PRIORITY', 0);
    await h.advance(100);
    assert.equal(h.physical().miiAllow, 1, h.diagnostic());
    assert.equal(h.physical().allow, 1, h.diagnostic());
    assert.ok(h.physical().miiAmps >= 6 && h.physical().amps >= 6);
    const requestedAt = h.now();
    h.put('DP_WB_PRIORITY', 2);
    await h.advance(60);
    assert.equal(h.value('Control.SelectedWallbox'), 2);
    assert.equal(h.physical().miiAllow, 1, h.diagnostic());
    assert.equal(h.physical().allow, 1, h.diagnostic());
    assert.ok(!h.writes.some(row => ['goe.allow', 'goe0.allow'].includes(row.id)
        && row.val === 0 && row.at > requestedAt), 'mandatory peers are not priority-handoff donors');
    const allocation = JSON.parse(h.value('Control.ParallelWallboxAllocation_JSON'));
    assert.equal(allocation.minimumTotalW, 2760);
    assert.ok(allocation.allocations.filter(item => item.wb === 0 || item.wb === 2)
        .every(item => item.minimumW === 1380 && item.targetA >= 6));
});

test('parallel priority handoff cannot mistake invalid donor phase-current zeros for confirmed electrical rest', async () => {
    const h = await plant({mii: true, startDelayS: 300, minimumRuntimeS: 600,
        split: false, initialSurplusW: 3000, wallboxStopResponseDelayMs: 10000});
    h.config.wallboxParallelChargingEnabled = true;
    h.own('Config.WallboxParallelChargingEnabled', true);
    h.put('DP_WB_PRIORITY', 0);
    await h.advance(350);
    const requestedAt = h.now();
    h.put('DP_WB_PRIORITY', 2);
    await h.advance(6);
    assert.equal(h.physical().miiAllow, 0, 'the donor OFF ACK is valid');
    h.setWallboxCurrentQuality(0, 64);
    await h.advance(12);
    assert.equal(h.physical().miiPowerW, 0, 'physical uptake has settled');
    assert.equal(h.states.get('DP_WB0_L1_A').val, 0);
    assert.equal(h.states.get('DP_WB0_L1_A').q, 64);
    assert.equal(h.physical().allow, 0);
    assert.ok(!h.writes.some(row => row.id === 'goe.allow' && row.val === 1 && row.at > requestedAt),
        'bad quality zero currents cannot release the waiting recipient');
    assert.equal(h.value('Devices.Wallbox0.OutputOwned'), true);
    assert.ok(h.value('Devices.Wallbox0.OutputReservedPower_W') > 0,
        'the unresolved electrical stop retains its reservation despite power=0');
});

function priorityTransferOptions(groupNet) {
    return groupNet ? {sourceQuality: 0, nativeConfig: {
        par14aAccountingMode: 'groupNet', par14aGroupId: 'group',
        par14aBoundaryId: 'site', par14aSiteScope: 'whole-site-ac',
        par14aId: 'group.contact', par14aAccountingMaxAgeS: 30,
        par14aAccountingMaxSkewMs: 0, par14aStorageCoverage: 'none', par14aStorageMeters: [],
        par14aParticipants: [0, 2].map(wb => ({name: `ev${wb}`, kind: 'wallbox',
            connectionPowerW: 7360, deviceId: `Wallbox${wb}`, powerId: `DP_WB${wb}_POWER`,
            powerUnit: 'kW', powerScope: 'total-ac'}))
    }} : {};
}

for (const groupNet of [false, true])
test(`parallel priority handoff retains its witnessed start through a short PV dip, groupNet=${groupNet}`, async () => {
    const h = await plant({mii: true, startDelayS: 300, minimumRuntimeS: 600,
        split: false, initialSurplusW: 3000, wallboxStopResponseDelayMs: 10000,
        ...priorityTransferOptions(groupNet)});
    if (groupNet) h.put('group.contact', false);
    h.config.wallboxParallelChargingEnabled = true;
    h.own('Config.WallboxParallelChargingEnabled', true);
    h.put('DP_WB_PRIORITY', 0);
    await h.advance(350);
    assert.equal(h.physical().miiAllow, 1, h.diagnostic());
    const requestedAt = h.now();
    h.put('DP_WB_PRIORITY', 2);
    await h.advance(2);
    assert.ok(h.writes.some(row => row.id === 'goe0.allow' && row.val === 0 && row.at > requestedAt));
    h.setSurplus(500);
    await h.advance(20);
    assert.equal(h.physical().allow, 0);
    assert.equal(h.run('wallboxVehicleHandoff?.qualified'), true);
    assert.equal(h.run('wallboxVehicleHandoff?.retainStartQualification'), true);
    const deadline = h.run('wallboxVehicleHandoff.until');
    assert.equal(JSON.parse(h.value('Control.Wallbox2.AllocationDiagnostics_JSON')).start.reason,
        'handoff-budget-pending');
    const restoredAt = h.now();
    h.setSurplus(1500);
    await h.advance(60);
    const on = h.writes.find(row => row.id === 'goe.allow' && row.val === 1 && row.at > requestedAt);
    assert.ok(on && on.at < restoredAt + 60000,
        'restored minimum power resumes the same bounded transfer without another 300 seconds: ' + h.diagnostic());
    assert.ok(on.at >= restoredAt, 'no recipient permission during the deficit');
    assert.equal(h.run('wallboxVehicleHandoff.until'), deadline, 'budget recovery never extends the deadline');
    assert.ok(h.trace.every(row => !(row.wbW > 20 && row.miiW > 20)));
});

for (const groupNet of [false, true])
test(`witnessed manual priority stops donor during shortfall and resumes below cold reserve, groupNet=${groupNet}`, async () => {
    const h = await plant({mii: true, startDelayS: 300, minimumRuntimeS: 600,
        split: false, initialSurplusW: 3000, wallboxStopResponseDelayMs: 10000,
        ...priorityTransferOptions(groupNet)});
    if (groupNet) h.put('group.contact', false);
    h.config.wallboxParallelChargingEnabled = true;
    h.own('Config.WallboxParallelChargingEnabled', true);
    h.own('Config.WallboxStartReserve_W', 150);
    h.own('Config.WallboxStopDelay_s', 600);
    h.put('DP_WB_PRIORITY', 0);
    await h.advance(350);
    assert.equal(h.physical().miiAllow, 1, h.diagnostic());
    const requestedAt = h.now();
    h.setSurplus(1270);
    h.put('DP_WB_PRIORITY', 2);
    await h.advance(22);
    const off = h.writes.find(row => row.id === 'goe0.allow' && row.val === 0 && row.at > requestedAt);
    assert.ok(off && off.at < requestedAt + 10000, 'priority, not the 600-second stop delay, withdraws the donor');
    assert.equal(h.physical().miiPowerW, 0);
    assert.equal(h.physical().allow, 0, 'the nominal 1380 W minimum still cannot be funded by 1270 W');
    const restoredAt = h.now();
    h.setSurplus(1500);
    await h.advance(60);
    const on = h.writes.find(row => row.id === 'goe.allow' && row.val === 1 && row.at > requestedAt);
    assert.ok(on && on.at >= restoredAt && on.at < restoredAt + 60000,
        h.diagnostic() + '\n' + h.value('Control.Wallbox2.AllocationDiagnostics_JSON')
            + '\n' + JSON.stringify(h.run('wallboxVehicleHandoff')));
    assert.equal(h.physical().amps, 6, 'inherit the start qualification, not the donor current');
    assert.ok(h.trace.filter(row => row.at > requestedAt)
        .every(row => !(row.wbW > 20 && row.miiW > 20) && !(row.physicalAllow && row.miiAllow)));
});

test('a manual handoff budget pause expires once and cannot waive a later cold start', async () => {
    const h = await plant({mii: true, startDelayS: 300, minimumRuntimeS: 600,
        split: false, initialSurplusW: 3000});
    h.config.wallboxParallelChargingEnabled = true;
    h.own('Config.WallboxParallelChargingEnabled', true);
    h.put('DP_WB_PRIORITY', 0);
    await h.advance(350);
    h.setSurplus(500);
    h.put('DP_WB_PRIORITY', 2);
    await h.advance(20);
    const deadline = h.run('wallboxVehicleHandoff.until');
    await h.advance(Math.ceil((deadline - h.now()) / 1000) + 5);
    assert.equal(h.run('wallboxVehicleHandoff.qualified'), false);
    assert.equal(h.run('wallboxVehicleHandoff.until'), deadline);
    const restoredAt = h.now();
    h.setSurplus(3000);
    for (const name of ['BatteryPower', 'Wallbox0', 'Wallbox1', 'Wallbox2', 'MyPV_DHW', 'MyPV_Heating'])
        h.own(`Plan.${name}_48h_JSON`, JSON.stringify([{timestamp: restoredAt, valueW: 6000, phases: 1}]));
    await h.advance(100);
    assert.equal(h.physical().allow, 0, 'expired transfer returns to ordinary qualification');
    await h.advance(250);
    const on = h.writes.find(row => row.id === 'goe.allow' && row.val === 1 && row.at > restoredAt);
    assert.ok(on && on.at >= restoredAt + 300000, h.diagnostic());
});

for (const cause of ['hard limit', 'donor quality', 'recipient release', 'control reset', 'price basis'])
test(`paused manual handoff cannot retain a start after ${cause}`, async () => {
    const h = await plant({mii: true, startDelayS: 300, minimumRuntimeS: 600,
        split: false, initialSurplusW: 3000, lpcLimitW: 4200});
    h.config.wallboxParallelChargingEnabled = true;
    h.own('Config.WallboxParallelChargingEnabled', true);
    h.put('DP_WB_PRIORITY', 0);
    await h.advance(350);
    const requestedAt = h.now();
    h.setSurplus(500);
    h.put('DP_WB_PRIORITY', 2);
    await h.advance(22);
    assert.equal(h.run('wallboxVehicleHandoff?.qualified'), true);
    if (cause === 'hard limit') h.put('lpc.limit', 1000);
    if (cause === 'donor quality') h.setWallboxCurrentQuality(0, 64);
    if (cause === 'recipient release') h.put('DP_WB2_ALLOW', false);
    if (cause === 'control reset') h.run('resetSlowTargets()');
    if (cause === 'price basis') h.own('Config.Wallbox2PriceChargingEnabled', true);
    await h.advance(6);
    assert.notEqual(h.run('wallboxVehicleHandoff?.qualified'), true, cause);
    h.put('lpc.limit', 4200);
    h.setWallboxCurrentQuality(0, 0);
    h.put('DP_WB2_ALLOW', true);
    h.own('Config.Wallbox2PriceChargingEnabled', false);
    h.setSurplus(3000);
    await h.advance(80);
    assert.ok(!h.writes.some(row => row.id === 'goe.allow' && row.val === 1 && row.at > requestedAt),
        cause + ' permanently revokes this transfer, including after recovery: ' + h.diagnostic());
});

test('parallel priority handoff cancels the old recipient when the manual choice changes during donor shutdown', async () => {
    const h = await plant({mii: true, startDelayS: 300, minimumRuntimeS: 600,
        split: false, initialSurplusW: 3000, wallboxStopResponseDelayMs: 10000});
    h.config.wallboxParallelChargingEnabled = true;
    h.own('Config.WallboxParallelChargingEnabled', true);
    h.put('DP_WB_PRIORITY', 0);
    await h.advance(350);
    const requestedAt = h.now();
    h.put('DP_WB_PRIORITY', 2);
    await h.advance(2);
    assert.ok(h.writes.some(row => row.id === 'goe0.allow' && row.val === 0 && row.at > requestedAt));
    h.put('DP_WB_PRIORITY', 0);
    await h.advance(1);
    assert.equal(h.run('wallboxParallelPriorityRequest.index'), 0);
    assert.equal(h.run('wallboxParallelPriorityRequest.pending'), true,
        'canceling the superseded receiver must not consume the newer bounded priority request');
    await h.advance(99);
    assert.equal(h.value('Control.SelectedWallbox'), 0);
    assert.ok(!h.writes.some(row => row.id === 'goe.allow' && row.val === 1 && row.at > requestedAt),
        'a superseded request cannot release its previously prepared recipient');
    assert.ok(h.trace.every(row => !(row.wbW > 20 && row.miiW > 20)));
});

test('parallel priority with genuinely free budget starts a second car without stopping the running donor', async () => {
    const h = await plant({mii: true, startDelayS: 300, minimumRuntimeS: 600,
        split: false, initialSurplusW: 10000});
    h.config.wallboxParallelChargingEnabled = true;
    h.own('Config.WallboxParallelChargingEnabled', true);
    h.put('DP_WB_PRIORITY', 0);
    h.put('DP_WB2_ALLOW', false);
    for (const id of h.run('CFG.dp.dhwTemps')) h.put(id, 80);
    await h.advance(350);
    assert.equal(h.physical().miiAllow, 1, h.diagnostic());
    assert.equal(h.physical().allow, 0);
    assert.ok(10000 - h.physical().miiPowerW - h.physical().heaterW >= 1680,
        'the second physical minimum has measured free PV, without borrowing donor reservation');
    const requestedAt = h.now();
    h.put('DP_WB2_ALLOW', true);
    h.put('DP_WB_PRIORITY', 2);
    await h.advance(350);
    assert.ok(!h.writes.some(row => row.id === 'goe0.allow' && row.val === 0 && row.at > requestedAt),
        'a supported second load needs no artificial first-car shutdown');
    assert.equal(h.physical().miiAllow, 1, h.diagnostic());
    assert.equal(h.physical().allow, 1, h.diagnostic());
    const on = h.writes.find(row => row.id === 'goe.allow' && row.val === 1 && row.at > requestedAt);
    assert.ok(on && on.at >= requestedAt + 300000, 'a new parallel start retains its normal qualification');
});

test('parallel priority cannot borrow an unobserved restart-owned charge as a completed start qualification', async () => {
    const h = await plant({mii: true, startDelayS: 300, minimumRuntimeS: 600,
        split: false, initialSurplusW: 3000});
    h.config.wallboxParallelChargingEnabled = true;
    h.own('Config.WallboxParallelChargingEnabled', true);
    h.put('DP_WB_PRIORITY', 0);
    h.setWallboxPhysical(0, {allow: 1, amps: 6});
    h.output.devices[0].owned = true;
    h.output.devices[0].lastA = 6;
    h.own('Devices.Wallbox0.OutputOwned', true);
    h.own('Devices.Wallbox0.OutputActive', true);
    await h.advance(4);
    const requestedAt = h.now();
    h.put('DP_WB_PRIORITY', 2);
    await h.advance(100);
    assert.ok(!h.writes.some(row => row.id === 'goe.allow' && row.val === 1 && row.at > requestedAt),
        'retained current after a restart is not this session\'s witnessed cold qualification');
});

test('automatic parallel target completion can reuse only an independently adopted current-process running charge', async () => {
    for (const initialPhase of [null, 2]) {
        const h = await plant({mii: true, adoptRunningMii: true,
            startDelayS: 300, minimumRuntimeS: 600, split: false,
            initialSurplusW: 3000, wallboxStopResponseDelayMs: 10000, lpcLimitW: 4200,
            wb2InitialPhaseMode: initialPhase});
        h.setWallboxPhysical(2, {allow: 0, amps: 8});
        await h.advance(24);
        const proof = JSON.parse(h.value('Devices.Wallbox0.OutputAdoptionProof_JSON'));
        assert.equal(proof.valid, true, 'the real output driver completed fresh restart adoption');
        assert.equal(proof.generation, h.value('Control.RestartHandoffSince'));
        assert.equal(proof.wb, 0);
        assert.ok(proof.adoptedAt > proof.generation);
        assert.equal(h.value('Control.RestartHandoffActive'), false);
        assert.ok(!h.writes.some(row => row.id === 'goe0.allow' && row.val === 1),
            'adoption does not issue another ON to a genuinely running vehicle');
        const endedAt = h.now();
        h.put('DP_WB0_SOC', 80);
        await h.advance(6);
        const off = h.writes.find(row => row.id === 'goe0.allow' && row.val === 0 && row.at > endedAt);
        assert.ok(off, 'target-SoC completion stops the adopted donor');
        assert.equal(h.physical().miiAllow, 0, 'independent OFF ACK has arrived');
        assert.ok(h.physical().miiPowerW > 0, 'vehicle response is still pending after the register ACK');
        assert.equal(h.physical().allow, 0, 'the waiting EQE has no early release');
        assert.equal(h.value('Devices.Wallbox0.OutputOwned'), true, 'pending physical draw keeps donor ownership');
        await h.advance(55);
        if (initialPhase === 2) {
            assert.equal(h.value('Control.Targets.Wallbox2_Phases'), 1,
                'the currently available 3000 W select 1P for the stopped receiver');
            assert.equal(h.physical().allow, 0, 'retained 3P cannot authorize a new 1P charge');
            assert.ok(!h.writes.some(row => row.id === 'goe.allow' && row.val === 1 && row.at > endedAt));
            h.put('goe.phase', 1, {ack: false});
            await h.advance(2);
            assert.equal(h.physical().allow, 0, 'phase write echo is not independent phase confirmation');
            const phaseConfirmedAt = h.now();
            h.put('goe.phase', 1);
            await h.advance(45);
            const release = h.writes.find(row => row.id === 'goe.allow' && row.val === 1 && row.at > endedAt);
            assert.ok(release && release.at >= phaseConfirmedAt,
                'the phase ACK completes bounded prestart preparation before actual charging');
        }
        const on = h.writes.find(row => row.id === 'goe.allow' && row.val === 1 && row.at > endedAt);
        const quiet = h.trace.find(row => row.at > endedAt && row.miiAllow === 0 && row.miiW === 0);
        const current = h.writes.find(row => row.id === 'goe.cmd' && row.at > endedAt);
        assert.ok(on && quiet && current, h.diagnostic() + '\n' + h.value('Control.ParallelWallboxAllocation_JSON'));
        assert.ok(on.at < endedAt + 300000, 'confirmed current-process adoption permits a handoff, not a cold timer');
        assert.ok(on.at >= quiet.at && on.at >= off.at + 14000, 'post-ACK electrical rest remains binding');
        assert.equal(current.val, 6);
        assert.ok(on.at >= current.at + 4000, 'the recipient current ACK remains independent');
        assert.ok(h.trace.filter(row => row.at > endedAt).every(row => !(row.wbW > 20 && row.miiW > 20)));
        assert.ok(h.trace.every(row => row.wbW + row.miiW + row.heaterW <= 4200));
        assert.equal(JSON.parse(h.value('Devices.Wallbox0.OutputAdoptionProof_JSON')).valid, false,
            'stopping the donor invalidates the driver proof rather than persisting future permission');
    }
});

for (const timing of ['before target', 'during target stop', 'same tick as target'])
    test(`idle 1P preparation overlaps live donor charging and completes handoff with phase ACK ${timing}`, async () => {
        const h = await plant({mii: true, adoptRunningMii: true,
            startDelayS: 300, minimumRuntimeS: 600, split: false,
            initialSurplusW: 2608, wallboxStopResponseDelayMs: 10000,
            wb2InitialPhaseMode: 2});
        h.setWallboxPhysical(2, {allow: 0, amps: 8});
        await h.advance(24);
        assert.equal(h.value('Control.Targets.Wallbox2_Phases'), 1,
            'stopped recipient already requests 1P before donor target completion');
        const requestedAt = h.states.get('ems.0.Control.Targets.Wallbox2_Phases').ts;
        assert.equal(h.physical().miiAllow, 1, 'preparation never stops the running owner');
        assert.equal(h.physical().allow, 0, 'preparation supplies no recipient ON');
        assert.equal(h.run('wallboxVehicleHandoff'), null, 'no early start-delay qualification');
        if (timing === 'before target') {
            h.put('goe.phase', 1);
            await h.advance(4);
            assert.equal(h.value('Devices.Wallbox2.PhaseTransitionActive'), false,
                'independent post-ACK OFF/zero completes cold preparation without loaded grace');
        } else if (timing === 'during target stop') {
            h.put('goe.phase', 1, {ack: false});
            await h.advance(2);
        }
        const endedAt = h.now();
        h.put('DP_WB0_SOC', 80);
        if (timing === 'same tick as target') h.put('goe.phase', 1);
        await h.advance(6);
        assert.equal(h.physical().allow, 0, 'donor ACK alone cannot release recipient');
        if (timing === 'during target stop') h.put('goe.phase', 1);
        await h.advance(50);
        const on = h.writes.find(row => row.id === 'goe.allow' && row.val === 1 && row.at > endedAt);
        const quiet = h.trace.find(row => row.at > endedAt && row.miiAllow === 0 && row.miiW === 0);
        assert.ok(requestedAt < endedAt);
        assert.ok(on && quiet && on.at >= quiet.at && on.at < endedAt + 300000,
            'independent OFF/quiet/phase/current ACKs permit bounded handoff: ' + h.diagnostic());
        assert.ok(h.trace.filter(row => row.at > endedAt).every(row => !(row.wbW > 20 && row.miiW > 20)));
        assert.equal(h.value('Config.WallboxStartDelay_s'), 300);
    });

test('automatic prestart phase preparation cannot reuse invalid echoes or an unknown former mode', async () => {
    for (const cause of ['wrong-mode', 'quality', 'future', 'before-request', 'expired', 'unknown-former-mode']) {
        const h = await plant({mii: true, adoptRunningMii: true,
            startDelayS: 300, minimumRuntimeS: 600, split: false,
            initialSurplusW: 3000, wallboxStopResponseDelayMs: 10000,
            wb2InitialPhaseMode: cause === 'unknown-former-mode' ? 0 : 2});
        h.setWallboxPhysical(2, {allow: 0, amps: 8});
        await h.advance(24);
        assert.equal(JSON.parse(h.value('Devices.Wallbox0.OutputAdoptionProof_JSON')).valid, true);
        const endedAt = h.now();
        h.put('DP_WB0_SOC', 80);
        await h.advance(61);
        assert.equal(h.physical().miiPowerW, 0, 'the actual donor completed its OFF/response sequence');
        assert.equal(h.physical().allow, 0, cause);
        const requestedAt = h.run('wallboxVehicleHandoff?.phaseRequestedAt');
        if (cause !== 'unknown-former-mode') {
            assert.ok(requestedAt > 0 && requestedAt <= h.now(),
                'the exact cold phase request may already precede target completion');
            const targetState = h.states.get('ems.0.Control.Targets.Wallbox2_Phases');
            assert.equal(requestedAt, targetState.lc || targetState.ts,
                'preparation keeps the original phase request time, never a new timeout');
            const extra = {ack: false};
            if (cause === 'quality') extra.q = 64;
            if (cause === 'future') extra.ts = h.now() + 10000;
            if (cause === 'before-request') extra.ts = requestedAt - 1;
            h.put('goe.phase', cause === 'wrong-mode' ? 2 : 1, extra);
            await h.advance(cause === 'expired' ? 181 : 2);
            assert.equal(h.physical().allow, 0, `${cause}: a write echo cannot confirm electrical topology`);
        }
        const confirmedAt = h.now();
        h.put('goe.phase', 1);
        await h.advance(45);
        assert.ok(!h.writes.some(row => row.id === 'goe.allow' && row.val === 1 && row.at > endedAt),
            `${cause}: a later valid phase ACK cannot recreate a rejected transfer: ${h.diagnostic()}`);
        assert.equal(h.physical().allow, 0, cause);
        assert.ok(h.value('Vehicles.Wallbox2.StartDelayRemaining_s') > 0,
            `${cause}: a new start still has its configured 300 second delay after ${confirmedAt}`);
        assert.ok(h.trace.filter(row => row.at > endedAt).every(row => !(row.wbW > 20 && row.miiW > 20)));
    }
});

test('automatic target-end handoff rejects old, mismatched or unconfirmed adoption markers', async () => {
    for (const cause of ['missing', 'invalid', 'old-generation', 'wrong-wallbox', 'wrong-current',
        'wrong-phases', 'future-adoption', 'unconfirmed', 'quality']) {
        const h = await plant({mii: true, adoptRunningMii: true,
            startDelayS: 300, minimumRuntimeS: 600, split: false, initialSurplusW: 3000});
        // Stop at the first actual driver publication, before a subsequent
        // engine cycle can accept it as session-local adoption evidence.
        for (let seconds = 0; seconds < 30
            && JSON.parse(h.value('Devices.Wallbox0.OutputAdoptionProof_JSON')).valid !== true; seconds++)
            await h.advance(1);
        const id = 'ems.0.Devices.Wallbox0.OutputAdoptionProof_JSON';
        const proof = JSON.parse(h.states.get(id).val);
        assert.equal(proof.valid, true, cause);
        let corrupted = {...proof};
        if (cause === 'invalid') corrupted.valid = false;
        if (cause === 'old-generation') corrupted.generation -= 1000;
        if (cause === 'wrong-wallbox') corrupted.wb = 2;
        if (cause === 'wrong-current') corrupted.amps = 33;
        if (cause === 'wrong-phases') corrupted.phases = 2;
        if (cause === 'future-adoption') corrupted.adoptedAt = h.now() + 2000;
        if (cause === 'missing') h.states.delete(id);
        else h.put(id, JSON.stringify(corrupted),
            cause === 'unconfirmed' ? {ack: false} : cause === 'quality' ? {q: 64} : {});
        const endedAt = h.now();
        h.put('DP_WB0_SOC', 80);
        await h.advance(70);
        assert.ok(!h.writes.some(row => row.id === 'goe.allow' && row.val === 1 && row.at > endedAt),
            `${cause}: a marker cannot replace independently verified current-process adoption`);
        assert.ok(h.trace.filter(row => row.at > endedAt).every(row => !(row.wbW > 20 && row.miiW > 20)), cause);
    }
});

test('same-millisecond control reset cannot replay a real completed adoption marker', async () => {
    const h = await plant({mii: true, adoptRunningMii: true,
        startDelayS: 300, minimumRuntimeS: 600, split: false, initialSurplusW: 3000});
    for (let seconds = 0; seconds < 30
        && JSON.parse(h.value('Devices.Wallbox0.OutputAdoptionProof_JSON')).valid !== true; seconds++)
        await h.advance(1);
    const proof = JSON.parse(h.value('Devices.Wallbox0.OutputAdoptionProof_JSON'));
    assert.equal(proof.valid, true);
    assert.equal(proof.adoptedAt, h.now(), 'reset occurs in the exact clock millisecond of publication');
    h.run('resetSlowTargets()');
    assert.equal(h.run('wallboxCompletedAdoptionProof(0,Date.now(),wallboxVehicleHandoffObservation[0].adoptedGeneration)'), 0,
        'reset consumes the existing generation without relying on a strict timestamp inequality');
    await h.advance(2);
    assert.equal(h.run('wallboxVehicleHandoffObservation[0].qualified'), false);
    const endedAt = h.now();
    h.put('DP_WB0_SOC', 80);
    await h.advance(70);
    assert.ok(!h.writes.some(row => row.id === 'goe.allow' && row.val === 1 && row.at > endedAt),
        'the retained full donor cannot renew the consumed adoption proof');
});

test('adopted running proof needs independently known clear fault, response and phase flags', async () => {
    for (const flag of ['OutputFault', 'ResponsePending', 'PhaseSwitchPending', 'PhaseTransitionActive']) {
        for (const cause of ['missing', 'unconfirmed', 'quality']) {
            const h = await plant({mii: true, adoptRunningMii: true,
                startDelayS: 300, minimumRuntimeS: 600, split: false, initialSurplusW: 3000});
            for (let seconds = 0; seconds < 30
                && JSON.parse(h.value('Devices.Wallbox0.OutputAdoptionProof_JSON')).valid !== true; seconds++)
                await h.advance(1);
            const id = `ems.0.Devices.Wallbox0.${flag}`;
            if (cause === 'missing') h.states.delete(id);
            else h.put(id, flag === 'OutputFault' ? '' : false,
                cause === 'unconfirmed' ? {ack: false} : {q: 64});
            assert.equal(h.run('wallboxCompletedAdoptionProof(0,Date.now(),0)'), 0,
                `${flag}/${cause}: absent confirmation is not a known safe state`);
        }
    }
});

test('bounded idle go-e zero noise does not withdraw another running cars real parallel release', async () => {
    for (const rawKW of [-0.01, -0.02]) {
        const h = await plant({mii: true, startDelayS: 0, minimumRuntimeS: 600,
            split: false, initialSurplusW: 3000});
        h.config.wallboxParallelChargingEnabled = true;
        h.own('Config.WallboxParallelChargingEnabled', true);
        h.put('DP_WB_PRIORITY', 0);
        await h.advance(40);
        assert.equal(h.physical().miiAllow, 1, h.diagnostic());
        assert.equal(h.physical().allow, 0, 'the non-preferred box is idle');
        const changedAt = h.now();
        h.setIdleWallboxNoise(rawKW);
        await h.advance(30);
        assert.equal(h.states.get('DP_WB2_POWER').val, rawKW, 'the raw idle source is not rewritten');
        assert.equal(JSON.parse(h.value('Control.ParallelWallboxAllocation_JSON')).valid, true);
        assert.equal(h.physical().miiAllow, 1);
        assert.ok(h.physical().miiPowerW > 0);
        assert.ok(!h.writes.some(row => row.id === 'goe0.allow' && row.val === 0 && row.at > changedAt),
            `${rawKW} kW from an idle peer cannot cause a spurious global source stop`);
    }
});

test('larger negative idle go-e power still withdraws live release and identifies its unmodified source', async () => {
    const h = await plant({mii: true, startDelayS: 0, minimumRuntimeS: 600,
        split: false, initialSurplusW: 3000});
    h.config.wallboxParallelChargingEnabled = true;
    h.own('Config.WallboxParallelChargingEnabled', true);
    h.put('DP_WB_PRIORITY', 0);
    await h.advance(40);
    assert.equal(h.physical().miiAllow, 1);
    const changedAt = h.now();
    h.setIdleWallboxNoise(-0.04);
    await h.advance(2);
    const grant = JSON.parse(h.value('Control.ParallelWallboxAllocation_JSON'));
    assert.equal(grant.valid, false);
    assert.equal(grant.sourceDiagnostics[0].id, 'DP_WB2_POWER');
    assert.equal(grant.sourceDiagnostics[0].rawValue, -0.04);
    assert.equal(grant.sourceDiagnostics[0].reason, 'source-value-invalid');
    await h.advance(6);
    assert.ok(h.writes.some(row => row.id === 'goe0.allow' && row.val === 0 && row.at > changedAt),
        'a value outside the existing tolerance remains an actual safety stop');
    assert.equal(h.physical().miiAllow, 0);
    assert.equal(h.states.get('DP_WB2_POWER').val, -0.04);
});

for (const [name, kw, quality, valid] of [
    ['minus 10 W', -0.01, {}, true],
    ['minus 30 W', -0.03, {}, true],
    ['outside the zero band', -0.031, {}, false],
    ['unacknowledged', -0.01, {ack: false}, false],
    ['bad quality', -0.01, {q: 1}, false],
    ['stale', -0.01, {ts: 1}, false]
]) test(`coordinated wallbox start reads ${name} with the shared power contract`, async () => {
    const h = await plant({battery: true, split: false, startDelayS: 0, minimumRuntimeS: 600,
        initialSurplusW: 2560, nativeConfig: {wallboxParallelChargingEnabled: true, dhwControlEnabled: false}});
    h.own('Devices.MyPV_DHW.ControlEnabled', false);
    for (let second = 0; second < 30 && h.physical().allow === 0; second++) await h.advance(1);
    assert.equal(h.physical().allow, 1, h.diagnostic());
    const at = h.now();
    await h.replayAt(at + 1000, [['DP_WB2_POWER', kw, quality]]);
    assert.equal(h.states.get('DP_WB2_POWER').val, kw, 'the original reading is preserved');
    assert.equal(h.run('coordinatedConsumptionLoads().valid'), valid, h.diagnostic());
    assert.equal(h.value('Control.Valid'), valid, h.diagnostic());
    assert.equal(h.writes.some(write => write.id === 'goe.allow' && write.val === 0 && write.at > at),
        !valid, h.diagnostic());
});

test('a 30.3-second poll gap on the idle Mii preserves the EQE release in coordinated parallel operation', async () => {
    const h = await plant({battery: true, mii: true, split: false, startDelayS: 0, initialSurplusW: 4300,
        nativeConfig: {wallboxParallelChargingEnabled: true, dhwControlEnabled: false}});
    h.put('DP_WB0_SOC', 100);
    h.put('DP_WB2_SOC', 90);
    h.put('DP_WB2_MIN_SOC', 95);
    h.put('DP_WB2_TARGET', 100);
    await h.advance(65);
    assert.equal(h.physical().allow, 1, h.diagnostic());
    const before = h.now(), at = before + 1000;
    const zero = ['goe0.allow', 'DP_WB0_POWER', 'DP_WB0_L1_A', 'DP_WB0_L2_A', 'DP_WB0_L3_A']
        .map(id => [id, 0, {ts: at - 30300, lc: at - 50000, q: 0}]);
    await h.replayAt(at, zero);
    assert.equal(h.run('coordinatedConsumptionLoads().valid'), true);
    assert.equal(h.run('coordinatedPhaseReservations("Wallbox2").valid'), true);
    const grant = JSON.parse(h.value('Control.ParallelWallboxAllocation_JSON'));
    assert.deepEqual(grant.isolatedIdleWallboxes, [0]);
    assert.equal(grant.allocations.find(entry => entry.wb === 0).targetA, 0);
    assert.ok(grant.allocations.find(entry => entry.wb === 2).targetA >= 6);
    assert.ok(!h.writes.some(row => row.id === 'goe.allow' && row.val === 0 && row.at > before));
    // A stale nonzero phase contradicts the OFF proof even though total power reads zero.
    await h.replayAt(at + 1000, [...zero, ['DP_WB0_L1_A', 2, {ts: at - 30300}]]);
    assert.equal(h.value('Control.Valid'), false);
    assert.ok(h.writes.some(row => row.id === 'goe.allow' && row.val === 0 && row.at > at));
});

test('parallel priority defers a new handoff while donor phase preparation is pending', async () => {
    for (const phaseFlag of ['PhaseSwitchPending', 'PhaseTransitionActive']) {
        const h = await plant({mii: true, startDelayS: 300, minimumRuntimeS: 600,
            split: false, initialSurplusW: 3000});
        h.config.wallboxParallelChargingEnabled = true;
        h.own('Config.WallboxParallelChargingEnabled', true);
        h.put('DP_WB_PRIORITY', 0);
        await h.advance(350);
        const requestedAt = h.now();
        h.own(`Devices.Wallbox0.${phaseFlag}`, true);
        h.put('DP_WB_PRIORITY', 2);
        await h.advance(1);
        assert.ok(!h.writes.some(row => row.id === 'goe0.allow' && row.val === 0 && row.at > requestedAt),
            `${phaseFlag}: phase work must finish before preparing a new priority handoff`);
        assert.ok(!h.run('typeof wallboxParallelPriorityHandoff === "undefined" ? null : wallboxParallelPriorityHandoff'),
            `${phaseFlag}: no start-delay bypass token may be prepared from an unresolved topology`);
    }
});

test('qualified parallel handoff remains armed inside the start-reserve band before recipient permission arrives', async () => {
    const h = await plant({mii: true, startDelayS: 300, minimumRuntimeS: 600,
        split: false, initialSurplusW: 3000, wallboxStopResponseDelayMs: 10000});
    h.config.wallboxParallelChargingEnabled = true;
    h.own('Config.WallboxParallelChargingEnabled', true);
    h.setWallboxPhysical(2, {allow: 0, amps: 8});
    h.put('DP_WB_PRIORITY', 0);
    await h.advance(350);
    const requestedAt = h.now();
    h.put('DP_WB_PRIORITY', 2);
    for (let seconds = 0; seconds < 60 && !h.run('wallboxVehicleHandoff?.qualified && wallboxVehicleHandoff?.pending === false'); seconds++)
        await h.advance(1);
    assert.equal(h.run('wallboxVehicleHandoff?.qualified'), true);
    assert.equal(h.run('wallboxVehicleHandoff?.pending'), false);
    assert.equal(h.physical().miiPowerW, 0, 'donor has reached confirmed electrical rest');
    assert.equal(h.physical().allow, 0, 'recipient permission has not yet arrived');
    const budgetReducedAt = h.now();
    h.setSurplus(1500);
    await h.advance(60);
    const on = h.writes.find(row => row.id === 'goe.allow' && row.val === 1 && row.at > requestedAt);
    assert.ok(on && on.at < budgetReducedAt + 300000,
        'qualified transfer needs minimum power, not a second start reserve: ' + h.diagnostic());
    assert.equal(h.physical().allow, 1, h.diagnostic());
    assert.equal(h.physical().amps, 6, 'only the physical minimum fits the reduced budget');
    assert.ok(h.trace.filter(row => row.at > requestedAt).every(row => !(row.wbW > 20 && row.miiW > 20)));
});

test('retained parallel priority after a control reset stops the optional donor without inheriting a witnessed start', async () => {
    const h = await plant({mii: true, startDelayS: 300, minimumRuntimeS: 600,
        split: false, initialSurplusW: 3000, wallboxStopResponseDelayMs: 10000});
    h.config.wallboxParallelChargingEnabled = true;
    h.config.wallboxStopDelayS = 600;
    h.own('Config.WallboxParallelChargingEnabled', true);
    h.own('Config.WallboxStopDelay_s', 600);
    h.put('DP_WB_PRIORITY', 0);
    await h.advance(350);
    assert.equal(h.physical().miiAllow, 1, h.diagnostic());
    h.put('DP_WB_PRIORITY', 2);
    h.run('resetSlowTargets()');
    assert.equal(h.run('wallboxVehicleHandoffObservation[0].qualified'), false);
    const restartedAt = h.now();
    await h.advance(6);
    assert.ok(h.writes.some(row => row.id === 'goe0.allow' && row.val === 0 && row.at > restartedAt),
        'retained priority is a bounded request to stop the optional restart-owned donor');
    await h.advance(100);
    assert.ok(!h.writes.some(row => row.id === 'goe.allow' && row.val === 1 && row.at > restartedAt),
        'restart ownership cannot supply the missing start qualification');
    await h.advance(300);
    const on = h.writes.find(row => row.id === 'goe.allow' && row.val === 1 && row.at > restartedAt);
    assert.ok(on && on.at >= restartedAt + 300000, h.diagnostic());
    assert.ok(h.trace.filter(row => row.at > restartedAt).every(row => !(row.wbW > 20 && row.miiW > 20)));
});

test('parallel priority handoff chooses one phase for a stopped three-phase recipient before its release', async () => {
    const h = await plant({mii: true, startDelayS: 300, minimumRuntimeS: 600,
        split: false, initialSurplusW: 3000, wallboxStopResponseDelayMs: 10000,
        wb2InitialPhaseMode: 2});
    h.config.wallboxParallelChargingEnabled = true;
    h.own('Config.WallboxParallelChargingEnabled', true);
    h.own('Vehicles.Wallbox2.MinCurrent3P_A', 6);
    h.own('Vehicles.Wallbox2.MaxCurrent3P_A', 32);
    h.put('DP_WB_PRIORITY', 0);
    await h.advance(350);
    assert.equal(h.physical().miiAllow, 1, h.diagnostic());
    assert.equal(h.physical().allow, 0);
    assert.equal(h.states.get('goe.phase').val, 2, 'stopped receiving charger still reports its retained 3P mode');
    const requestedAt = h.now();
    h.put('DP_WB_PRIORITY', 2);
    for (let seconds = 0; seconds < 60 && !h.run('wallboxParallelPriorityHandoff?.phaseBasis === 1'); seconds++)
        await h.advance(1);
    assert.equal(h.value('Control.Targets.Wallbox2_Phases'), 1,
        'live 3000 W budget selects 1P before recipient charging');
    assert.equal(h.run('wallboxParallelPriorityHandoff?.phaseBasis'), 1,
        'the transfer locks its usable requested topology after donor rest');
    assert.equal(h.physical().miiPowerW, 0);
    assert.equal(h.physical().allow, 0, 'the configured 1P request has not yet been confirmed by go-e');
    assert.ok(!h.writes.some(row => row.id === 'goe.allow' && row.val === 1 && row.at > requestedAt));
    const phaseConfirmedAt = h.now();
    // The synthetic plant is permanently 1P. This fresh mode ACK models only
    // the stopped follower's confirmation, not a successful loaded phase test.
    h.put('goe.phase', 1);
    await h.advance(60);
    const on = h.writes.find(row => row.id === 'goe.allow' && row.val === 1 && row.at > requestedAt);
    assert.ok(on && on.at >= phaseConfirmedAt && on.at < requestedAt + 300000,
        'phase confirmation completes preparation without a repeated cold timer: ' + h.diagnostic());
    assert.equal(h.physical().allow, 1, h.diagnostic());
    assert.equal(h.value('Devices.Wallbox2.ConfirmedPhases'), 1);
    assert.ok(h.trace.filter(row => row.at > requestedAt).every(row => !(row.wbW > 20 && row.miiW > 20)));
});

test('lost old-output evidence or control reset requires the full delay for the next vehicle', async () => {
    for (const cause of ['missing-active', 'missing-owned', 'stale-active', 'control-reset']) {
        const h = await plant({mii: true, startDelayS: 120, minimumRuntimeS: 600,
            split: false, wallboxStopResponseDelayMs: 10000});
        await h.advance(160);
        assert.equal(h.physical().allow, 1, h.diagnostic());
        if (cause === 'missing-active') h.states.delete('ems.0.Devices.Wallbox2.OutputActive');
        if (cause === 'missing-owned') h.states.delete('ems.0.Devices.Wallbox2.OutputOwned');
        if (cause === 'stale-active') h.put('ems.0.Devices.Wallbox2.OutputActive', true,
            {ts: h.now() - 60000});
        if (cause === 'control-reset') h.run('resetSlowTargets()');
        const requestedAt = h.now();
        h.put('DP_WB_PRIORITY', 0);
        await h.advance(100);
        assert.ok(!h.writes.some(row => row.id === 'goe0.allow' && row.val === 1 && row.at > requestedAt), cause);
        await h.advance(70);
        const on = h.writes.find(row => row.id === 'goe0.allow' && row.val === 1 && row.at > requestedAt);
        assert.ok(on && on.at >= requestedAt + 120000, `${cause}: ${h.diagnostic()}`);
        assert.ok(h.trace.every(row => !(row.wbW > 20 && row.miiW > 20)), cause);
    }
});

test('a foreign running Mii never substitutes for a qualified EMS owner before an EQE cold start', async () => {
    const h = await plant({mii: true, startDelayS: 120, split: false, wallboxStopResponseDelayMs: 10000});
    h.setWallboxPhysical(0, {allow: 1, amps: 6});
    const startedAt = h.now();
    await h.advance(100);
    assert.ok(!h.writes.some(row => row.id === 'goe.allow' && row.val === 1));
    await h.advance(80);
    const on = h.writes.find(row => row.id === 'goe.allow' && row.val === 1);
    assert.ok(on && on.at >= startedAt + 120000, h.diagnostic());
    assert.ok(h.trace.every(row => !(row.wbW > 20 && row.miiW > 20)));
});

test('budget loss while the old vehicle stops revokes the handoff shortcut instead of renewing it', async () => {
    const h = await plant({mii: true, startDelayS: 120, minimumRuntimeS: 600,
        split: false, wallboxStopResponseDelayMs: 10000, lpcLimitW: 4200});
    await h.advance(160);
    assert.equal(h.physical().allow, 1);
    const requestedAt = h.now();
    h.put('DP_WB_PRIORITY', 0);
    await h.advance(2);
    h.put('lpc.limit', 1000);
    await h.advance(4);
    const restoredAt = h.now();
    h.put('lpc.limit', 4200);
    await h.advance(100);
    assert.ok(!h.writes.some(row => row.id === 'goe0.allow' && row.val === 1 && row.at > requestedAt));
    await h.advance(70);
    const on = h.writes.find(row => row.id === 'goe0.allow' && row.val === 1 && row.at > requestedAt);
    assert.ok(on && on.at >= restoredAt + 120000, h.diagnostic());
    assert.ok(h.trace.every(row => !(row.wbW > 20 && row.miiW > 20)));
});

test('expired price permission cannot be used by a prepared cross-vehicle handoff', async () => {
    const h = await plant({mii: true, startDelayS: 120, minimumRuntimeS: 600,
        split: false, wallboxStopResponseDelayMs: 10000, lpcLimitW: 4200});
    h.put('DP_WB_PRIORITY', 0);
    await h.advance(160);
    assert.equal(h.physical().miiAllow, 1, h.diagnostic());
    const requestedAt = h.now();
    armPricePlans(h, {batteryW: 0, until: requestedAt + 10000});
    h.setSurplus(-500);
    h.put('DP_WB_PRIORITY', 2);
    await h.advance(180);
    assert.ok(!h.writes.some(row => row.id === 'goe.allow' && row.val === 1 && row.at > requestedAt),
        'price expiry before old physical zero must not leak a charging permission');
    assert.equal(h.physical().allow, 0);
    assert.equal(h.physical().miiAllow, 0);
    assert.ok(h.trace.every(row => !(row.wbW > 20 && row.miiW > 20)));
});

test('manual priority for an ineligible Mii or invalid index does not displace the eligible running EQE', async () => {
    for (const cause of ['unplugged', 'unknown-car', 'target-reached', 'user-release-off',
        'user-release-null', 'user-release-missing', 'invalid-index']) {
        const h = await plant({mii: true, startDelayS: 0, minimumRuntimeS: 600, split: false});
        await h.advance(40);
        assert.equal(h.physical().allow, 1, h.diagnostic());
        const requestedAt = h.now();
        if (cause === 'unplugged') h.put('DP_WB0_CAR', 1);
        if (cause === 'unknown-car') h.put('DP_WB0_CAR', null);
        if (cause === 'target-reached') h.put('DP_WB0_SOC', 80);
        if (cause === 'user-release-off') h.put('DP_WB0_ALLOW', false);
        if (cause === 'user-release-null') h.put('DP_WB0_ALLOW', null);
        if (cause === 'user-release-missing') h.states.delete('DP_WB0_ALLOW');
        h.put('DP_WB_PRIORITY', cause === 'invalid-index' ? 9 : 0);
        await h.advance(30);
        assert.equal(h.value('Control.SelectedWallbox'), 2, `${cause}: ${h.diagnostic()}`);
        assert.equal(h.physical().allow, 1, `${cause}: ${h.diagnostic()}`);
        assert.equal(h.physical().miiAllow, 0);
        assert.ok(!h.writes.some(row => row.id === 'goe.allow' && row.val === 0 && row.at > requestedAt),
            `${cause}: ${JSON.stringify(h.trace.filter(row => row.at > requestedAt).slice(0, 8))}`
                + `\n${JSON.stringify(h.writes.filter(row => row.id.startsWith('goe') && row.at > requestedAt))}`);
        assert.ok(!h.writes.some(row => row.id === 'goe0.allow' && row.val === 1 && row.at > requestedAt), cause);
    }
});

test('price plans wait at an expensive dark hour then drive real EV and battery outputs in a cheap hour', async () => {
    const h = await plant({battery: true, startDelayS: 0, initialSurplusW: -500});
    armPricePlans(h, {price: 35});
    await h.advance(20);
    assert.equal(h.physical().allow, 0, h.diagnostic());
    assert.equal(h.physical().batteryW, 0, h.diagnostic());
    h.own('Config.FixedEnergyComponent_ct_kWh', 15);
    await h.advance(80);
    assert.equal(h.physical().allow, 1, h.diagnostic());
    assert.equal(h.physical().amps, 10, h.diagnostic());
    assert.equal(h.physical().batteryW, 1200, h.diagnostic());
    assert.equal(h.physical().heaterW, 0, 'EV import cannot become a heater PV budget');
    assert.ok(h.trace.every(row => row.batteryW >= 0), 'battery must not supply imported EV charging');
    assert.ok(h.writes.some(row => row.id === 'goe.allow' && row.val === 1));
    assert.ok(h.writes.some(row => row.id === h.config.batterySetpointId && row.val === -1200));
    h.setSurplus(208);
    await h.advance(24);
    assert.equal(h.physical().wbPowerW, 2300, h.diagnostic());
    assert.equal(h.physical().batteryW, 1200, 'only the separate storage purchase can fund charging here');
    assert.equal(h.trace.at(-1).gridW, 2300 + 1200 - 208);
});

test('price expiry stops an already running EV despite minimum runtime and stops battery grid charging', async () => {
    const h = await plant({battery: true, startDelayS: 0, minimumRuntimeS: 600, initialSurplusW: -500});
    const {until} = armPricePlans(h, {until: h.now() + 60000});
    await h.advance(50);
    assert.equal(h.physical().allow, 1, h.diagnostic());
    assert.equal(h.physical().batteryW, 1200, h.diagnostic());
    await h.advance(20);
    assert.equal(h.physical().allow, 0, h.diagnostic());
    assert.equal(h.physical().batteryW, 0, h.diagnostic());
    assert.ok(h.writes.some(row => row.id === 'goe.allow' && row.val === 0
        && row.at >= until && row.at <= until + 2000), h.diagnostic());
});

test('live price revision and invalid source revoke output permission before a forecast rebuild', async () => {
    for (const invalid of [false, true]) {
        const h = await plant({battery: true, startDelayS: 0, minimumRuntimeS: 600, initialSurplusW: -500});
        armPricePlans(h);
        await h.advance(50);
        assert.equal(h.physical().allow, 1, h.diagnostic());
        h.own('Config.FixedEnergyComponent_ct_kWh', invalid ? null : 35);
        // Deliberately leave allocated targets/diagnostics stale. The physical
        // controllers must check price again, independently of realtimeControl.
        await h.output.tick();
        h.run('updateBatteryProductionOutput()');
        assert.equal(h.writes.filter(row => row.id === 'goe.allow').at(-1).val, 0);
        assert.equal(h.writes.filter(row => row.id === h.config.batterySetpointId).at(-1).val, 0);
    }
});

test('standalone wallbox price import passes its NVP guard and expiry still allows genuine PV', async () => {
    const h = await plant({startDelayS: 0, minimumRuntimeS: 600, initialSurplusW: -500});
    h.config.dhwControlEnabled = false;
    h.own('Devices.MyPV_DHW.ControlEnabled', false);
    armPricePlans(h, {batteryW: 0, until: h.now() + 60000});
    await h.advance(45);
    assert.equal(h.physical().allow, 1, h.diagnostic());
    assert.equal(h.physical().amps, 10, h.diagnostic());
    h.setSurplus(3000);
    await h.advance(35);
    assert.equal(h.physical().allow, 1, h.diagnostic());
    assert.ok(h.physical().amps >= 6, h.diagnostic());
    assert.equal(h.value('Control.Wallbox2PriceGridCharge_W'), 0);
    h.setSurplus(-500);
    await h.advance(8);
    assert.equal(h.physical().allow, 0, h.diagnostic());
});

test('price EV and storage remain under gross LPC limits with delayed physical response', async () => {
    const h = await plant({battery: true, startDelayS: 0, initialSurplusW: -500, lpcLimitW: 3000});
    armPricePlans(h);
    await h.advance(100);
    assert.ok(h.trace.every(row => row.wbW + Math.max(0, row.batteryW)
        + row.heaterW + row.heatingW <= 3000), h.diagnostic());
    assert.equal(h.physical().allow, 1, h.diagnostic());
    h.put('lpc.limit', 1000);
    await h.advance(12);
    assert.equal(h.physical().allow, 0, h.diagnostic());
    assert.ok(h.physical().batteryW <= 1000, h.diagnostic());
});

test('price import cannot bypass a nearly exhausted physical house-connection phase', async () => {
    const h = await plant({battery: true, startDelayS: 0, initialSurplusW: -500,
        phaseBiasW: [10300, 0, 0]});
    armPricePlans(h);
    await h.advance(35);
    assert.equal(h.physical().allow, 0, h.diagnostic());
    assert.ok(h.physical().batteryW <= 113, h.diagnostic());
    assert.ok(h.trace.every(row => Math.max(...row.phaseImportW) <= 46 * 230), h.diagnostic());
});

test('partial final price slot uses physical minimum current only until its explicit end', async () => {
    const h = await plant({startDelayS: 0, minimumRuntimeS: 600, initialSurplusW: -500});
    h.config.dhwControlEnabled = false;
    h.own('Devices.MyPV_DHW.ControlEnabled', false);
    armPricePlans(h, {batteryW: 0, wallboxW: 1380, until: h.now() + 45000});
    const plan = JSON.parse(h.value('Plan.Wallbox2_48h_JSON'));
    plan[0].valueW = 69; // 45 s at 1380 W, averaged over a full 15-min slot.
    h.own('Plan.Wallbox2_48h_JSON', JSON.stringify(plan));
    await h.advance(30);
    assert.equal(h.physical().allow, 1, h.diagnostic());
    assert.equal(h.physical().amps, 6, h.diagnostic());
    await h.advance(25);
    assert.equal(h.physical().allow, 0, h.diagnostic());
});

test('price session mismatch, stale plan and reached battery target never authorize grid power', async () => {
    const h = await plant({battery: true, startDelayS: 0, initialSurplusW: -500});
    armPricePlans(h);
    const plan = JSON.parse(h.value('Plan.Wallbox2_48h_JSON'));
    plan[0].priceSessionId = 'previous-plug-session';
    h.own('Plan.Wallbox2_48h_JSON', JSON.stringify(plan));
    h.put('sunenergyxt500.0.heads.1.battery.SC', 70);
    await h.advance(10);
    assert.equal(h.physical().allow, 0);
    assert.ok(h.physical().batteryW <= 0);
    h.own('Plan.LastUpdate', h.now() - 21 * 60000);
    assert.equal(h.run("priceChargingAuthorization('Battery').allowed"), false);
    assert.equal(h.run("priceChargingAuthorization('Wallbox2').allowed"), false);
});

test('manual no-SoC price quota drives the real wallbox and stops when measured session energy is consumed', async () => {
    const h = await plant({startDelayS: 0, minimumRuntimeS: 600, initialSurplusW: -500});
    h.states.delete('DP_WB2_SOC');
    h.own('Config.Wallbox2PriceEnergy_kWh', 0.015);
    h.config.dhwControlEnabled = false;
    h.own('Devices.MyPV_DHW.ControlEnabled', false);
    armPricePlans(h, {batteryW: 0, wallboxW: 1380, until: h.now() + 120000});
    await h.advance(25);
    assert.equal(h.physical().allow, 1, h.diagnostic());
    await h.advance(55);
    assert.equal(h.physical().allow, 0, h.diagnostic());
    assert.equal(h.value('Vehicles.Wallbox2.PriceRemainingEnergy_kWh'), 0);
    assert.ok(h.value('Vehicles.Wallbox2.PriceChargedEnergy_kWh') < 0.018,
        'only bounded physical stop latency may exceed the 0.015-kWh quota');
    const session = h.value('Vehicles.Wallbox2.PriceSessionId');
    h.run('updateVehicles()');
    assert.equal(h.value('Vehicles.Wallbox2.PriceSessionId'), session);
    assert.equal(h.run("priceChargingAuthorization('Wallbox2').allowed"), false);
});

test('manual no-SoC car uses PV outside a purchase window and still stops at its measured quota', async () => {
    const h = await plant({startDelayS: 0, minimumRuntimeS: 600, initialSurplusW: 2000});
    h.states.delete('DP_WB2_SOC');
    h.own('Config.Wallbox2PriceEnergy_kWh', 0.015);
    h.config.dhwControlEnabled = false;
    h.own('Devices.MyPV_DHW.ControlEnabled', false);
    armPricePlans(h, {batteryW: 0, wallboxW: 1380, price: 35, limit: 15});
    assert.equal(h.run("priceChargingAuthorization('Wallbox2').allowed"), false);
    const plan = JSON.parse(h.value('Plan.Wallbox2_48h_JSON'));
    plan[0].gridChargeW = 0;
    plan[0].priceOptimized = false;
    h.own('Plan.Wallbox2_48h_JSON', JSON.stringify(plan));
    await h.advance(25);
    assert.equal(h.physical().allow, 1, h.diagnostic());
    assert.ok(h.trace.every(row => row.gridW <= 0), 'PV-only authorization cannot import for the car');
    await h.advance(55);
    assert.equal(h.physical().allow, 0, h.diagnostic());
    assert.equal(h.value('Vehicles.Wallbox2.PriceRemainingEnergy_kWh'), 0);
});

test('fresh known-SoC session completion overrides stale Release and PV allocation before minimum runtime', async () => {
    const h = await plant({startDelayS: 0, minimumRuntimeS: 600, initialSurplusW: 6000});
    armPricePlans(h, {batteryW: 0, price: 35, limit: 15});
    await h.advance(50);
    assert.equal(h.physical().allow, 1, h.diagnostic());
    assert.equal(h.value('Vehicles.Wallbox2.Release'), true);
    assert.ok(h.value('Control.Targets.Wallbox2_W') > 0);
    assert.equal(h.states.get('DP_WB2_SOC').val, 50);
    const ledger = JSON.parse(h.value('Vehicles.Wallbox2.PriceSessionLedger_JSON'));
    // Model a just-persisted actual-energy ledger while the slow vehicle
    // mirrors and unchanged 50% SoC report still describe the previous cycle.
    ledger.PriceChargedEnergy_kWh = ledger.PriceEnergyAtSoCSample_kWh + 20;
    h.own('Vehicles.Wallbox2.PriceSessionLedger_JSON', JSON.stringify(ledger));
    const before = h.writes.length;
    await h.output.tick();
    assert.equal(h.value('Vehicles.Wallbox2.Release'), true, 'do not rely on the next slow mirror update');
    assert.equal(h.value('Vehicles.Wallbox2.PriceRemainingEnergy_kWh'), 0);
    assert.ok(h.writes.slice(before).some(row => row.id === 'goe.allow' && row.val === 0));
    assert.ok(h.writes.slice(before).every(row => row.id !== 'goe.cmd'
        && !(row.id === 'goe.allow' && row.val === 1)));
});

test('scheduled lower-priority EV receives handoff from a still-released PV-only owner', async () => {
    const h = await plant({startDelayS: 0, initialSurplusW: -500});
    h.config.wallboxPriority = -1; // automatic choice; a manual 0 would deliberately retain the old car
    armPricePlans(h, {batteryW: 0});
    h.own('Devices.Wallbox0.OutputOwned', true);
    h.own('Devices.Wallbox0.OutputActive', true);
    h.own('Vehicles.Wallbox0.Priority', 100);
    const selected = h.run(`selectRealtimeWallboxes([currentPlanItem('Wallbox0', Date.now()),
        currentPlanItem('Wallbox1', Date.now()),currentPlanItem('Wallbox2', Date.now())],
        {production: true, wallboxes: [0,2], dhw: false})[0].wb`);
    assert.equal(selected, 2);
});

for (const parallel of [false, true]) {
    test(`unplugged manual priority retains the fallback through start and physical charge, parallel=${parallel}`, async () => {
        const h = await plant({mii: true, startDelayS: 20, minimumRuntimeS: 10, split: false,
            initialSurplusW: 2300, nativeConfig: {wallboxParallelChargingEnabled: parallel, wallboxStopDelayS: 5}});
        h.own('Config.WallboxParallelChargingEnabled', parallel);
        h.own('Config.WallboxStopDelay_s', 5);
        h.config.dhwControlEnabled = false;
        h.own('Devices.MyPV_DHW.ControlEnabled', false);
        h.put('DP_WB_PRIORITY', 1);
        h.put('DP_WB1_CAR', 1);
        h.put('DP_WB0_SOC', 65);
        h.put('DP_WB2_SOC', 50);
        await h.advance(10);
        assert.equal(h.value('Control.SelectedWallbox'), 2, h.diagnostic());
        assert.ok(h.run('wallboxStartCandidateSince[2] > 0'), 'the winning car is qualifying its start');
        h.put('DP_WB0_SOC', 50);
        h.put('DP_WB2_SOC', 74);
        await h.advance(70);
        assert.equal(h.physical().allow, 1, h.diagnostic());
        assert.equal(h.physical().miiAllow, 0, h.diagnostic());
        assert.equal(h.value('Control.SelectedWallbox'), 2);

        h.put('DP_WB0_SOC', 45);
        h.put('DP_WB2_SOC', 76);
        await h.advance(20);
        assert.equal(h.physical().allow, 1, h.diagnostic());
        assert.equal(h.physical().miiAllow, 0, h.diagnostic());

        h.setSurplus(0);
        await h.advance(60);
        assert.equal(h.physical().allow, 0, h.diagnostic());
        assert.equal(h.value('Devices.Wallbox2.OutputOwned'), false);
        h.setSurplus(2300);
        await h.advance(70);
        assert.equal(h.physical().miiAllow, 1, h.diagnostic());
        assert.equal(h.physical().allow, 0, h.diagnostic());
        assert.equal(h.value('Control.SelectedWallbox'), 0);
        assert.equal(h.states.get('DP_WB_PRIORITY').val, 1);
    });
}

test('battery planned reserve protects bought energy until its discharge floor declines', async () => {
    const h = await plant({battery: true, wallbox: false, initialSurplusW: -1000});
    armPricePlans(h, {price: 35, floor: 55});
    await h.advance(15);
    assert.equal(h.physical().batteryW, 0);
    const plan = JSON.parse(h.value('Plan.BatteryPower_48h_JSON'));
    plan[0].dischargeFloorPct = 20;
    h.own('Plan.BatteryPower_48h_JSON', JSON.stringify(plan));
    await h.advance(45);
    assert.ok(h.physical().batteryW <= -900, h.diagnostic());
});

test('high tariff reserve holds the battery before 16:30 and releases against measured demand', async () => {
    const start = Date.parse('2026-11-17T16:30:00+01:00');
    const h = await plant({battery: true, wallbox: false, initialSurplusW: -1000, initialTime: start - 20000});
    h.own('Config.BatteryHighTariffReserveEnabled', true);
    h.own('Plan.BatteryForecastValid', true);
    const ready = {highTariffReserve: true, forecastValid: true, gridChargeW: 0};
    h.own('Plan.BatteryPower_48h_JSON', JSON.stringify([
        {...ready, timestamp: start - 900000, valueW: 0, dischargeFloorPct: 55},
        {...ready, timestamp: start, valueW: -1800, dischargeFloorPct: 20}
    ]));
    await h.advance(15);
    assert.equal(h.physical().batteryW, 0);
    assert.equal(h.run('batteryPriceDischargeFloor()'), 55);
    h.own('Plan.LastUpdate', h.now() - 21 * 60000);
    assert.equal(h.run('batteryPriceDischargeFloor()'), 0, 'an expired reserve cannot hold the battery');
    await h.advance(45);
    assert.equal(h.run('batteryPriceDischargeFloor()'), 20);
    assert.equal(h.value('Control.BatteryPriceGridCharge_W'), 0);
    assert.ok(h.physical().batteryW <= -900 && h.physical().batteryW >= -1050, h.diagnostic());
});

test('queued battery purchase is rejected after price revocation without changing the old allocation', async () => {
    const h = await plant({battery: true, wallbox: false, initialSurplusW: -500});
    armPricePlans(h, {wallboxW: 0});
    await h.advance(45);
    assert.equal(h.run("checkQueuedElectricalOutput('Battery', -1200).allowed"), true);
    h.own('Config.FixedEnergyComponent_ct_kWh', 40);
    assert.equal(h.value('Control.Targets.Battery_W'), 1200);
    assert.equal(h.run("checkQueuedElectricalOutput('Battery', -1200).allowed"), false);
    assert.equal(h.run("checkQueuedElectricalOutput('Battery', 0).allowed"), true);
});

test('negative gross price ceiling is enforced exactly and zero means no fixed ceiling', async () => {
    const h = await plant({startDelayS: 0, initialSurplusW: -500});
    armPricePlans(h, {batteryW: 0, price: -2, limit: 0});
    h.own('Config.Wallbox2PriceMax_ct_kWh', -3);
    assert.equal(h.run("priceChargingAuthorization('Wallbox2').allowed"), false);
    h.own('Config.FixedEnergyComponent_ct_kWh', -4);
    assert.equal(h.run("priceChargingAuthorization('Wallbox2').allowed"), true);
    h.own('Config.Wallbox2PriceMax_ct_kWh', 0);
    assert.equal(h.run("priceChargingAuthorization('Wallbox2').allowed"), true);
});

test('battery-only plant follows one-second fresh feedback and refreshes a settled GS demand', async () => {
    const h = await plant({battery: true, wallbox: false, initialSurplusW: 1000, batteryDelayMs: 1000});
    h.config.dhwControlEnabled = false;
    h.own('Devices.MyPV_DHW.ControlEnabled', false);
    await h.advance(12);
    const commands = h.writes.filter(item => item.id === h.config.batterySetpointId);
    assert.equal(commands.length, 12);
    assert.deepEqual(commands.map(item => item.val),
        [-100, -200, -300, -400, -500, -600, -700, -800, -900, -900, -900, -900]);
    assert.ok(commands.slice(1).every((item, index) => item.at - commands[index].at === 1000));
    assert.equal(h.value('Control.FineRegulator'), 'Battery');
    h.config.globalWriteEnabled = false;
    h.own('System.RealOutputsEnabled', false);
    await h.advance(5);
    const stopped = h.writes.filter(item => item.id === h.config.batterySetpointId);
    assert.deepEqual(stopped.slice(commands.length).map(item => item.val), [0]);
});

test('SunEnergy follows a household load reduction through brief export without interrupting discharge', async () => {
    const h = await plant({battery: true, batteryHeadType: 2, wallbox: false, initialSurplusW: -270,
        nativeConfig: {batteryDispatchMode: 'sunenergy-heads', dhwControlEnabled: false}});
    h.own('Config.BatteryDeadband_W', 10);
    h.own('Config.BatteryFineStep_W', 600);
    h.own('Control.TargetGridPower_W', 0);
    const start = h.now();
    const snapshot = (gs, gp, ts) => ['sunenergyxt500.0.heads.1.info.rawResponse', JSON.stringify({
        GS: gs, GP: gp, SC: 22, ON: 2, MM: 0, LM: 1, SI: 10, SA: 90, MG: 2400, IS: 2400, LP: 0, PK: 2, timestamp: ts
    }), {ts, from: 'system.adapter.sunenergyxt500.0'}];
    const frame = async (elapsed, gridW, gs, gp, gridLag = 100, batteryLag = 300) => {
        const at = start + elapsed;
        const gridSample = {ts: at - gridLag};
        const driverSample = {ts: at - batteryLag, from: 'system.adapter.sunenergyxt500.0'};
        await h.replayAt(at, [['DP_GRID_IMPORT', Math.max(gridW, 0), gridSample],
            ['DP_GRID_EXPORT', Math.max(-gridW, 0), gridSample], [h.config.batterySetpointId, gs, driverSample],
            snapshot(gs, gp, driverSample.ts)], {output: false});
    };
    const commands = () => h.writes.filter(w => w.id === h.config.batterySetpointId).map(w => w.val);

    await frame(1000, 270, 0, 0);
    await frame(3000, -34, 270, 220, 300, 100);
    assert.deepEqual(commands(), [270, 186], h.value('Devices.Battery.OutputStatus'));
    await frame(4000, -54, 270, 222);
    assert.equal(h.value('Control.Targets.Battery_W'), -168);
    assert.deepEqual(commands(), [270, 186, 168]);
    await frame(6000, 0, 168, 168);
    await frame(8000, 0, 168, 168);
    assert.equal(h.value('Devices.Battery.Heads.1.ActuatorSettled'), true);
    assert.deepEqual(commands(), [270, 186, 168]);

    await frame(9000, -168, 168, 168);
    assert.deepEqual(commands(), [270, 186, 168, 0], 'loss of the remaining household demand still stops discharge');
});

test('integrated delayed plant absorbs PV during 120s countdown then starts only WB2 without dropouts', async () => {
    const h = await plant();
    await h.advance(110);
    assert.equal(h.physical().allow, 0, h.diagnostic());
    assert.ok(h.physical().heaterW >= 5500, h.diagnostic());
    assert.equal(h.value('Control.SelectedWallbox'), 2, 'unarmed priority WB0 cannot reserve productive budget');
    assert.equal(h.value('Control.Targets.Wallbox0_W'), 0);
    await h.advance(130);
    assert.equal(h.physical().allow, 1, h.diagnostic());
    assert.ok(h.physical().amps >= 6, h.diagnostic());
    const start = h.writes.find(write => write.id === 'goe.allow' && write.val === 1);
    assert.ok(start, h.diagnostic());
    assert.equal(h.writes.filter(write => write.id === 'goe.allow' && write.val === 0 && write.at > start.at).length, 0,
        h.diagnostic());
    assert.ok(h.physical().heaterW + h.physical().amps * 230 <= 6300, h.diagnostic());
});

test('coordinated battery fine + two heaters + coarse WB converge through startup and a cloud step', async () => {
    const h = await plant({battery: true, heating: true});
    await h.advance(110);
    assert.equal(h.physical().allow, 0, h.diagnostic());
    assert.ok(h.physical().heaterW > 0 && h.physical().heatingW > 0, h.diagnostic());
    assert.ok(h.physical().batteryW > 0, h.diagnostic());
    assert.equal(h.value('Control.FineRegulator'), 'Battery', h.diagnostic());
    await h.advance(130);
    assert.equal(h.physical().allow, 1, h.diagnostic());
    assert.equal(h.value('Control.SelectedWallbox'), 2);
    assert.equal(h.value('Control.Targets.Wallbox0_W'), 0);
    assert.equal(h.value('Control.Targets.Wallbox2_A') % 1, 0);
    h.setSurplus(300);
    await h.advance(30);
    assert.equal(h.physical().allow, 1, h.diagnostic());
    assert.equal(h.physical().heaterW, 0, h.diagnostic());
    assert.equal(h.physical().heatingW, 0, h.diagnostic());
    assert.equal(h.physical().batteryW, 0, 'storage must not discharge into a held discretionary EV');
    h.setSurplus(6000);
    await h.advance(100);
    assert.equal(h.physical().allow, 1, h.diagnostic());
    assert.ok(h.physical().heaterW > 0 && h.physical().heatingW > 0, h.diagnostic());
    assert.ok(Math.abs(h.trace.at(-1).gridW + 100) <= 300, h.diagnostic());
});

test('battery PV priority reserves the available charge power before a wallbox start', async () => {
    const h = await plant({battery: true, initialSurplusW: 3000, split: false, startDelayS: 0,
        nativeConfig: {batteryPvPriorityEnabled: true, wallboxParallelChargingEnabled: true}});
    h.own('Control.TargetGridPower_W', 0);
    await h.advance(70);
    assert.equal(h.value('Control.BatteryPVReserve_W'), 2400);
    assert.equal(h.physical().batteryW, 2400, h.diagnostic());
    assert.equal(h.physical().allow, 0, '600 W remaining PV cannot start the car');
    h.setSurplus(4500);
    await h.advance(90);
    assert.equal(h.physical().batteryW, 2400, h.diagnostic());
    assert.equal(h.physical().allow, 1, h.diagnostic());
    assert.ok(h.physical().amps * 230 <= 2100, h.diagnostic());
});

test('battery buffers PV wallbox power within tolerance without covering a larger deficit or mandatory charge', async () => {
    const h = await plant({battery: true, initialSurplusW: 1800, split: false, startDelayS: 0,
        nativeConfig: {batteryPvPriorityEnabled: true, wallboxParallelChargingEnabled: true,
            wallboxPVImportToleranceW: 100, batteryDeadbandW: 50, wb2CommissioningMaxA: 6}});
    h.own('Control.TargetGridPower_W', 0);
    h.config.dhwControlEnabled = false;
    h.own('Devices.MyPV_DHW.ControlEnabled', false);
    h.put(h.run('CFG.dp.batterySoc'), 95);
    await h.advance(65);
    assert.equal(h.physical().allow, 1, h.diagnostic());
    assert.equal(h.physical().amps, 6, h.diagnostic());
    h.setSurplus(1330);
    await h.advance(20);
    assert.equal(h.value('Control.BatteryWallboxBuffer_W'), 50, h.diagnostic());
    assert.equal(h.physical().batteryW, -50, h.diagnostic());
    assert.equal(h.trace.at(-1).gridW, 0, h.diagnostic());
    h.setSurplus(1300);
    await h.advance(20);
    assert.equal(h.physical().batteryW, -80, h.diagnostic());
    h.put('DP_WB2_SOC', 10);
    await h.advance(15);
    assert.equal(h.value('Control.BatteryWallboxBuffer_W'), 0);
    assert.equal(h.physical().batteryW, 0, h.diagnostic());
    h.put('DP_WB2_SOC', 50);
    h.setSurplus(1200);
    await h.advance(20);
    assert.equal(h.value('Control.BatteryWallboxBuffer_W'), 0);
    assert.equal(h.physical().batteryW, 0, h.diagnostic());
});

test('SunEnergy bridges a 300 W PV dip without resetting the wallbox stop delay', async () => {
    const h = await plant({battery: true, batteryHeadMaxSoc: 90, initialSurplusW: 4500, split: false,
        startDelayS: 0, minimumRuntimeS: 0,
        nativeConfig: {batteryDispatchMode: 'sunenergy-heads', batterySunEnergyInstance: 'sunenergyxt500.0',
            batteryHeadCount: 1, batteryHead1MaxChargeW: 2400, batteryHead1MaxDischargeW: 2400,
            batteryPvPriorityEnabled: true, batteryWallboxHalfStepEnabled: true,
            wallboxParallelChargingEnabled: true, wallboxStopDelayS: 40,
            dhwControlEnabled: false, wb2CommissioningMaxA: 6}});
    h.own('Control.TargetGridPower_W', 0);
    h.own('Config.BatteryFineStep_W', 600);
    h.own('Devices.MyPV_DHW.ControlEnabled', false);
    const timestamp = h.now() - 1000;
    const socId = h.mapping.DP_BATTERY_SOC;
    h.put(socId, 82);
    h.own('Plan.BatteryTargetSoC_48h_JSON', JSON.stringify([{timestamp, value_pct: 90}]));
    await h.advance(80);
    assert.equal(h.physical().allow, 1, h.diagnostic());
    h.setSurplus(1080);
    await h.advance(18);
    assert.equal(h.physical().batteryW, -300, h.diagnostic());
    assert.equal(h.trace.at(-1).gridW, 0, h.diagnostic());
    assert.equal(h.value('Devices.Wallbox2.StopDelayActive'), true, h.diagnostic());
    const remaining = h.value('Devices.Wallbox2.StopDelayRemaining_s');
    await h.advance(8);
    assert.ok(h.value('Devices.Wallbox2.StopDelayRemaining_s') < remaining, h.diagnostic());
    h.setSurplus(4500);
    await h.advance(10);
    assert.equal(h.value('Devices.Wallbox2.StopDelayActive'), false, h.diagnostic());
    assert.equal(h.physical().allow, 1, h.diagnostic());
    await h.advance(30);
    h.setSurplus(-200);
    await h.advance(18);
    assert.equal(h.physical().batteryW, -800, h.diagnostic());
    assert.equal(h.trace.at(-1).gridW, 780, 'the battery offsets import up to the head limit');
    h.setSurplus(4500);
    await h.advance(10);
    assert.equal(h.value('Devices.Wallbox2.StopDelayActive'), false, h.diagnostic());
    await h.advance(12);
    h.setSurplus(1080);
    await h.advance(18);
    assert.equal(h.physical().batteryW, -300, h.diagnostic());
    h.put(socId, 70);
    await h.advance(10);
    assert.equal(h.value('Control.BatteryWallboxBuffer_W'), 0);
    assert.equal(h.physical().batteryW, 0, h.diagnostic());
    assert.equal(h.physical().allow, 1, 'stop delay continues after the buffer SoC floor');
    await h.advance(27);
    assert.equal(h.physical().allow, 0, h.diagnostic());
    assert.equal(h.value('Control.BatteryWallboxBuffer_W'), 0);
    assert.ok(h.physical().batteryW >= 0, h.diagnostic());
});

test('a running Mii takes successive forecast amperes after each response and releases them on a PV drop', async () => {
    const h = await plant({battery: true, batteryHeadType: 2, batteryHeadMaxSoc: 100, mii: true,
        wallbox: false, split: false, initialSurplusW: 4050, startDelayS: 0, minimumRuntimeS: 0, sourceQuality: 0,
        nativeConfig: {batteryDispatchMode: 'sunenergy-heads', batteryPvPriorityEnabled: true,
            batteryWallboxHalfStepEnabled: true, wallboxParallelChargingEnabled: true,
            dhwControlEnabled: false, wb0CommissioningMaxA: 16}});
    h.own('Devices.MyPV_DHW.ControlEnabled', false);
    h.own('Control.TargetGridPower_W', 0);
    h.own('Config.BatteryMaxSoC_pct', 100);
    h.own('Config.WallboxStartReserve_W', 0);
    h.own('Config.BatteryFineStep_W', 600);
    h.put(h.mapping.DP_BATTERY_SOC, 45);
    h.put('DP_WB0_MIN_SOC', 50);
    h.put('DP_WB0_SOC', 60);
    const timestamp = h.now();
    const publish = (name, point) => h.own(`Plan.${name}_48h_JSON`, JSON.stringify([{timestamp, ...point}]));
    publish('BatteryTargetSoC', {value_pct: 90});
    publish('BatteryPower', {valueW: 2400, requiredPvChargeW: 2400, gridChargeW: 0});
    publish('Wallbox0', {valueW: 1610, currentA: 7, phases: 1});
    await h.advance(160);
    assert.equal(h.physical().miiPowerW, 1610, h.diagnostic());
    publish('Wallbox0', {valueW: 1840, currentA: 8, phases: 1, pvHeadroom: {baseA: 7, stepW: 230, from: timestamp}});
    publish('BatteryPower', {valueW: 2210, requiredPvChargeW: 2210, gridChargeW: 0});
    await h.advance(45);
    assert.ok(h.trace.slice(-20).every(s => s.miiW === 1840 && s.batteryW === 2210 && s.gridW === 0), h.diagnostic());
    assert.equal(h.value('Devices.Wallbox0.ResponseState'), 'confirmed');
    const before = h.writes.length;
    const commands = () => h.writes.slice(before).filter(w => w.id === 'goe0.cmd').map(w => w.val);
    h.setWallboxCurrentAck(0, false);
    publish('Wallbox0', {valueW: 2300, currentA: 10, phases: 1, pvHeadroom: {baseA: 7, stepW: 230, from: timestamp}});
    publish('BatteryPower', {valueW: 1750, requiredPvChargeW: 1750, gridChargeW: 0});
    for (let t = 0; t < 15 && !commands().length; t++) await h.advance(1);
    await h.advance(7);
    assert.deepEqual(commands(), [9], 'no 10 A request while 9 A is awaiting feedback');
    assert.equal(h.physical().miiAmps, 8);
    h.setWallboxCurrentAck(0, true);
    h.setWallboxPhysical(0, {amps: 9});
    await h.advance(50);
    assert.deepEqual([...new Set(commands())], [9, 10]);
    assert.ok(h.trace.slice(-15).every(s => s.miiW === 2300 && s.batteryW === 1750 && s.gridW === 0), h.diagnostic());
    h.setSurplus(3000);
    await h.advance(36);
    assert.ok(h.physical().miiPowerW < 1840 && h.physical().batteryW > 0, h.diagnostic());
    assert.equal(h.trace.at(-1).gridW, 0);
});

test('active warm-water output trims a measured surplus within the actuator resolution; an idle heater stays idle', async () => {
    const h = await plant({battery: true, batteryHeadType: 2, batteryHeadMaxSoc: 100, wallbox: false,
        split: false, initialSurplusW: 3525, minimumRuntimeS: 0, sourceQuality: 0,
        nativeConfig: {batteryDispatchMode: 'sunenergy-heads', batteryPvPriorityEnabled: true,
            batteryWallboxHalfStepEnabled: false, wallboxParallelChargingEnabled: true, dhwPresent: true, dhwControlEnabled: true}});
    h.own('Control.TargetGridPower_W', 0);
    h.own('Config.BatteryMaxSoC_pct', 100);
    h.own('Config.BatteryFineStep_W', 600);
    h.own('Config.DHWCommissioningMaxPower_W', 9000);
    h.own('Config.DHWMinTemperature_C', 40);
    h.own('Config.DHWTargetTemperature_C', 76);
    h.put(h.mapping.DP_BATTERY_SOC, 45);
    for (const sensor of [1, 2, 3, 4]) h.put(`DP_DHW_TEMP${sensor}`, 55);
    const timestamp = h.now();
    const publish = (name, point) => h.own(`Plan.${name}_48h_JSON`, JSON.stringify([{timestamp, ...point}]));
    publish('BatteryTargetSoC', {value_pct: 90});
    publish('BatteryPower', {valueW: 2400, requiredPvChargeW: 2400, gridChargeW: 0});
    publish('MyPV_DHW', {valueW: 1125});
    await h.advance(130);
    assert.equal(h.physical().heaterW, 1100, h.diagnostic());
    h.config.batteryWallboxHalfStepEnabled = true;
    h.setSurplus(3647);
    publish('MyPV_DHW', {valueW: 1247, pvTrimW: 122});
    await h.advance(70);
    assert.equal(h.physical().heaterW, 1200, h.diagnostic());
    assert.equal(h.physical().batteryW, 2400);
    assert.equal(h.trace.at(-1).gridW, -47);
    h.setSurplus(2750);
    await h.advance(70);
    assert.equal(h.physical().heaterW, 0);
    h.setSurplus(3647);
    await h.advance(40);
    assert.equal(h.physical().heaterW, 0, 'a PV trim never starts an idle hot-water output');
});

async function unpluggedSunEnergyDhw(initialSurplusW = 4540) {
    const h = await plant({battery: true, batteryHeadType: 2, batteryHeadMaxSoc: 100,
        wallboxIndex: 1, split: false, initialSurplusW, batteryPlanW: 2370, batteryDelayMs: 5000, sourceQuality: 0,
        nativeConfig: {batteryDispatchMode: 'sunenergy-heads', batteryPvPriorityEnabled: true,
            batteryWallboxHalfStepEnabled: true, wallboxParallelChargingEnabled: true, dhwPresent: true}});
    h.own('Control.TargetGridPower_W', 0);
    h.own('Control.Deadband_W', 100);
    h.own('Config.BatteryDeadband_W', 10);
    h.own('Config.BatteryMaxSoC_pct', 100);
    h.own('Config.BatteryFineStep_W', 600);
    h.own('Config.DHWCommissioningMaxPower_W', 9000);
    h.own('Config.DHWMinTemperature_C', 40);
    h.own('Config.DHWTargetTemperature_C', 76);
    h.put(h.mapping.DP_BATTERY_SOC, 59);
    for (const [i, temp] of [36.8, 50, 60, 64.5].entries()) h.put(`DP_DHW_TEMP${i + 1}`, temp);
    h.own('Plan.MyPV_DHW_48h_JSON', JSON.stringify([{timestamp: h.now(), valueW: 0}]));
    for (const wb of [0, 1, 2]) h.put(`DP_WB${wb}_CAR`, 1);
    return h;
}

test('empty wallboxes give measured storage overflow to idle hot water and reclaim it when conditions change', async () => {
    const h = await unpluggedSunEnergyDhw();
    await h.advance(5);
    assert.equal(h.physical().heaterW, 0, 'a battery command is not measured AC charging');
    await h.advance(100);
    assert.equal(h.value('Devices.MyPV_DHW.MustHeat'), false);
    assert.equal(h.value('Devices.MyPV_DHW.MinimumAdmissionPower_W'), 900);
    assert.ok(h.trace.slice(-15).every(s => s.batteryW === 2400 && s.heaterW === 2100 && s.gridW === -40), h.diagnostic());
    h.setBatteryPower(2399);
    await h.replayAt(h.now());
    assert.equal(h.value('Control.Targets.MyPV_DHW_W'), 2100, '2399 W of measured AC charge leaves the final watt for storage');
    h.setBatteryPower(2400);
    h.setSurplus(3400);
    await h.advance(60);
    assert.ok(h.trace.slice(-10).every(s => s.batteryW === 2400 && s.heaterW === 1000 && s.gridW === 0), h.diagnostic());
    h.setSurplus(3150);
    await h.advance(35);
    assert.equal(h.physical().heaterW, 0, '750 W is below the stratified tank minimum');
    assert.equal(h.physical().batteryW, 2400);
    h.setSurplus(4540);
    await h.advance(40);
    assert.equal(h.physical().heaterW, 2100);
    h.setBatteryPower(1800);
    await h.replayAt(h.now());
    assert.equal(h.value('Control.Targets.MyPV_DHW_W'), 2100, '600 W remain available to bring storage back to 2400 W');
    h.setBatteryPower(2400);
    await h.advance(30);
    assert.equal(h.physical().heaterW, 2100);
    h.put('DP_WB0_CAR', 4); // Connected, including an unselected wallbox with no charging release.
    await h.advance(20);
    assert.equal(h.physical().heaterW, 0, h.diagnostic());
    assert.equal(h.value('Control.AllowHeaterGridImport'), false);
    for (const status of [{ack: false}, {q: 64}, {ts: h.now() - 60000}]) {
        await h.replayAt(h.now(), [['DP_WB0_CAR', 1, status]]);
        assert.equal(h.value('Control.Targets.MyPV_DHW_W'), 0, JSON.stringify(status));
    }
    await h.replayAt(h.now(), [['DP_WB0_CAR', 1], ['goe.connection', false]]);
    assert.equal(h.value('Control.Targets.MyPV_DHW_W'), 0, 'offline wallbox');
    await h.replayAt(h.now(), [['goe.connection', true], ['DP_DHW_TEMP4', 90]]);
    assert.equal(h.value('Control.Targets.MyPV_DHW_W'), 0, 'hot tank');
});

test('hot water follows the measured residual across storage dips and yields to the returning EQV', async () => {
    const h = await unpluggedSunEnergyDhw(4900);
    await h.advance(100);
    assert.equal(h.physical().heaterW, 2500);
    const gsId = h.config.batterySetpointId;
    const rawId = gsId.replace('.control.GS', '.info.rawResponse');
    const driver = {from: 'system.adapter.sunenergyxt500.0'};
    const frame = (chargeW, reportedChargeW, heaterW, gridW) => {
        const at = h.now() + 1000;
        const raw = {...JSON.parse(h.states.get(rawId).val), GS: -reportedChargeW, GP: -chargeW, timestamp: at};
        return h.replayAt(at, [[gsId, -reportedChargeW, driver], [rawId, JSON.stringify(raw), driver],
            ['DP_DHW_OUTPUT1', heaterW], ['DP_GRID_IMPORT', Math.max(0, gridW)], ['DP_GRID_EXPORT', Math.max(0, -gridW)]]);
    };
    // 24 November, 10:06:35 and 10:14:35. A 25 or 60 W charge shortfall
    // still leaves more than 2.5 kW for the running AC THOR.
    await frame(2400, 2400, 2600, 34);
    assert.equal(h.value('Devices.Battery.OutputCommandInternal_W'), 2366);
    for (const [chargeW, gsW, heaterW, gridW] of [[2375, 2366, 2476, -136], [2340, 2400, 2568, -70]]) {
        await frame(chargeW, gsW, heaterW, gridW);
        assert.equal(h.value('Control.Targets.MyPV_DHW_W'), 2500);
        assert.equal(h.value('Devices.MyPV_DHW.OutputCommand_W'), 2500);
        assert.equal(h.value('Control.Targets.Battery_W'), 2400);
    }
    await frame(2155, 2400, 2500, 245);
    assert.equal(h.value('Control.Targets.MyPV_DHW_W'), 2000, 'deduct both grid import and the missing 245 W of charging');
    await frame(2155, 2400, 2000, 1000);
    assert.equal(h.value('Devices.MyPV_DHW.OutputCommand_W'), 0, '755 W cannot sustain the 900 W minimum');

    // 10:10:20. An idle heater may recover after the inverter echoes its
    // full charge request. Its slower AC response still needs 245 W.
    const requestedChargeW = () => h.value('Devices.Battery.OutputCommandInternal_W');
    let lastEchoW = requestedChargeW();
    for (let tick = 0; tick < 5 && requestedChargeW() < 2400; tick++) {
        lastEchoW = requestedChargeW();
        await frame(2155, lastEchoW, 0, -2892);
        assert.equal(h.value('Control.Targets.MyPV_DHW_W'), 0);
    }
    assert.equal(requestedChargeW(), 2400);
    await frame(2155, lastEchoW, 0, -2892);
    assert.equal(h.value('Control.Targets.MyPV_DHW_W'), 0, 'no new start on an unconfirmed full charge request');
    await frame(0, 2400, 0, -2892);
    assert.equal(h.value('Control.Targets.MyPV_DHW_W'), 0, 'a full setpoint alone does not prove AC charging');
    await frame(2155, 2400, 0, -2892);
    assert.equal(h.value('Control.Targets.MyPV_DHW_W'), 2600);
    assert.equal(h.value('Control.Targets.Battery_W'), 2400);
    assert.equal(h.value('Control.AllowHeaterGridImport'), false);
    for (const chargeW of [2155, 2213, 2351, 2399, 2375]) {
        await frame(chargeW, 2400, 2600, chargeW + 2600 - 5047);
        assert.equal(h.value('Control.Targets.MyPV_DHW_W'), 2600);
        assert.ok(h.value('Devices.MyPV_DHW.OutputCommand_W') > 0);
    }
    await h.advance(35);
    assert.ok(h.physical().heaterW > 0, h.diagnostic());
    h.put('DP_WB1_SOC', 33);
    h.put('DP_WB1_MIN_SOC', 50);
    h.put('DP_WB1_CAR', 4);
    await h.advance(6);
    assert.equal(h.value('Vehicles.Wallbox1.MustCharge'), true);
    assert.equal(h.value('Control.Targets.MyPV_DHW_W'), 0);
    assert.equal(h.value('Devices.MyPV_DHW.OutputCommand_W'), 0);
});

async function runningSunEnergyPvWallbox() {
    const h = await plant({battery: true, batteryHeadType: 2, batteryHeadMaxSoc: 100,
        split: false, initialSurplusW: 3170, startDelayS: 0, minimumRuntimeS: 0,
        nativeConfig: {batteryDispatchMode: 'sunenergy-heads', batteryPvPriorityEnabled: true,
            batteryWallboxHalfStepEnabled: true, wallboxParallelChargingEnabled: true, dhwControlEnabled: false,
            wb2CommissioningMaxA: 13}});
    h.own('Control.TargetGridPower_W', 0);
    h.own('Config.BatteryMaxSoC_pct', 100);
    h.own('Config.BatteryFineStep_W', 600);
    h.own('Plan.BatteryTargetSoC_48h_JSON', JSON.stringify([{timestamp: h.now(), value_pct: 90}]));
    h.put(h.mapping.DP_BATTERY_SOC, 95);
    await h.advance(125);
    assert.equal(h.physical().wbPowerW, 2990, h.diagnostic());
    assert.equal(h.physical().batteryW, 180, 'the battery takes the free rest after starting the wallbox');
    h.setSurplus(2990);
    await h.advance(12);
    assert.equal(h.physical().batteryW, 0, h.diagnostic());
    return h;
}

test('a running Mii keeps its 6 A PV allocation through a full battery charge request and stops on a real shortage', async () => {
    const h = await plant({mii: true, wallbox: false, battery: true, batteryHeadType: 2, split: false,
        initialSurplusW: 4250, startDelayS: 0, minimumRuntimeS: 0, batteryHeadPollMs: 5000,
        wallboxUptakeA: (wb, amps) => wb === 0 ? amps - 60 / 230 : amps,
        nativeConfig: {batteryDispatchMode: 'sunenergy-heads', batteryPvPriorityEnabled: true,
            batteryWallboxHalfStepEnabled: true, wallboxParallelChargingEnabled: true, wallboxStopDelayS: 600,
            dhwControlEnabled: false, wb0CommissioningMaxA: 6}});
    h.own('Control.TargetGridPower_W', 0);
    h.own('Config.BatteryDeadband_W', 10);
    h.put(h.mapping.DP_BATTERY_SOC, 29);
    h.put('DP_WB0_MIN_SOC', 50);
    h.put('DP_WB0_SOC', 55);
    const timestamp = h.now() - 1000;
    h.own('Plan.BatteryTargetSoC_48h_JSON', JSON.stringify([{timestamp, value_pct: 80}]));
    h.own('Plan.BatteryPower_48h_JSON', JSON.stringify([{timestamp, valueW: 2400, requiredPvChargeW: 2400, gridChargeW: 0}]));
    await h.advance(90);
    assert.equal(h.physical().miiAllow, 1, h.diagnostic());
    const before = h.writes.length;

    // At 09:07 the Mii was drawing 1,320 W on a 1,380 W command. A full
    // 2,400 W battery reservation left only 880 W of the 3,280 W PV budget.
    h.setSurplus(3280);
    await h.advance(620);
    assert.equal(h.writes.slice(before).filter(w => w.id === 'goe0.allow' && w.val === 0).length, 0,
        'a battery reservation must not time out an already PV-funded charge');
    assert.equal(h.value('Control.Targets.Wallbox0_A'), 6, h.diagnostic());
    assert.equal(h.value('Devices.Wallbox0.StopDelayActive'), false, h.diagnostic());
    assert.equal(h.physical().miiPowerW, 1320, h.diagnostic());
    assert.ok(Math.abs(h.physical().batteryW - 1960) <= 10, h.diagnostic());
    assert.ok(h.trace.slice(-20).every(row => Math.abs(row.gridW) <= 10), h.diagnostic());

    h.setSurplus(820);
    await h.advance(10);
    assert.equal(h.value('Devices.Wallbox0.StopDelayActive'), true, h.diagnostic());
    assert.equal(h.physical().miiAllow, 1);
    await h.advance(605);
    assert.equal(h.physical().miiAllow, 0, h.diagnostic());
    assert.match(h.value('Devices.Wallbox0.LastStopReason'), /unter Mindeststrom/);
});

async function lateBatteryHandoffPlant({surplusW = 2450, wallboxPlanW = 0} = {}) {
    const slot = Date.UTC(2026, 10, 14, 13, 15);
    const h = await plant({mii: true, wallbox: false, battery: true, batteryHeadType: 2, batteryHeadMaxSoc: 100,
        initialTime: slot - 60000, initialSurplusW: surplusW, startDelayS: 0, minimumRuntimeS: 600, split: false,
        wallboxStopResponseDelayMs: 8000, nativeConfig: {wallboxParallelChargingEnabled: true, wallboxStopDelayS: 600,
            batteryDispatchMode: 'sunenergy-heads', batteryPvPriorityEnabled: true, batteryWallboxHalfStepEnabled: true,
            dhwControlEnabled: false}});
    h.own('Devices.MyPV_DHW.ControlEnabled', false);
    h.own('Control.TargetGridPower_W', 0);
    h.own('Config.BatteryMaxSoC_pct', 100);
    h.put(h.mapping.DP_BATTERY_SOC, 91);
    h.put('DP_WB0_MIN_SOC', 60);
    h.put('DP_WB0_SOC', 61);
    const plan = (name, before, after) => h.own(`Plan.${name}_48h_JSON`, JSON.stringify([
        {timestamp: slot - 900000, ...before}, {timestamp: slot, ...after}
    ]));
    plan('BatteryTargetSoC', {value_pct: 90}, {value_pct: 100});
    plan('BatteryStage', {stage: 'AFTERNOON_90', target_pct: 90}, {stage: 'LATE_100', target_pct: 100});
    plan('BatteryPower', {valueW: 0, gridChargeW: 0}, {valueW: 1496, requiredPvChargeW: 0, gridChargeW: 0});
    for (const name of ['MyPV_DHW', 'MyPV_Heating', 'Wallbox1', 'Wallbox2'])
        plan(name, {valueW: 0, phases: 1}, {valueW: 0, phases: 1});
    plan('Wallbox0', {valueW: 1380, phases: 1, gridChargeW: 0}, {valueW: wallboxPlanW, phases: 1, gridChargeW: 0});
    await h.advance(59);
    assert.equal(h.physical().miiAllow, 1, h.diagnostic());
    assert.equal(h.value('Control.BatteryPVReserve_W'), 0);
    assert.ok(h.physical().batteryW <= surplusW - h.physical().miiPowerW, h.diagnostic());
    const {activeSince} = h.output.devices[0];
    assert.ok(activeSince > 0 && slot - activeSince < 600000);
    return {h, slot};
}

test('planned PV final charge pauses a running Mii at the slot boundary with both timers set to ten minutes', async () => {
    const {h, slot} = await lateBatteryHandoffPlant();
    const before = h.writes.length;
    await h.advance(3);
    const stop = h.writes.slice(before).find(write => write.id === 'goe0.allow' && write.val === 0);
    assert.ok(stop && stop.at >= slot && stop.at <= slot + 2000, h.diagnostic());
    assert.match(h.value('Devices.Wallbox0.LastStopReason'), /PV-Schlussladung des Speichers/);
    assert.equal(h.value('Devices.Wallbox0.StopDelayActive'), false);
    assert.equal(h.physical().miiAllow, 1, 'the real allow feedback has not arrived yet');
    assert.ok(h.value('Devices.Wallbox0.OutputReservedPower_W') > 0);

    await h.advance(7);
    assert.equal(h.physical().miiAllow, 0);
    assert.ok(h.physical().miiPowerW > 0, 'the car still draws briefly after the allow ACK');
    assert.equal(h.value('Devices.Wallbox0.StopPowerPending'), true);
    assert.ok(h.value('Devices.Wallbox0.OutputReservedPower_W') > 0);
    assert.equal(h.value('Control.BatteryWallboxBuffer_W'), 0);

    await h.advance(45);
    assert.equal(h.physical().miiPowerW, 0);
    assert.equal(h.value('Devices.Wallbox0.OutputReservedPower_W'), 0);
    assert.equal(h.physical().batteryW, 2400, h.diagnostic());
    assert.ok(h.trace.slice(-10).every(row => row.gridW <= 0), h.diagnostic());
});

test('final battery charging preserves manual and mandatory vehicle load and uses the normal timer for a PV dip', async t => {
    const cases = [
        ['manual minimum current', h => h.put('DP_WB0_AMIN', 6)],
        ['below minimum SoC', h => h.put('DP_WB0_SOC', 59)],
        ['battery output unavailable', h => h.own('Devices.Battery.ControlEnabled', false)],
        ['invalid forecast', h => h.own('Plan.Valid', false)],
        ['bad-quality final stage', h => {
            const id = 'ems.0.Plan.BatteryStage_48h_JSON';
            h.put(id, h.states.get(id).val, {q: 64});
        }],
        ['PV insufficient even without the battery', h => h.setSurplus(1150)],
        ['plan still allocates power to the vehicle', () => {}, {wallboxPlanW: 1380}],
        ['measured PV can supply both consumers', () => {}, {surplusW: 4000}]
    ];
    for (const [name, setCondition, settings] of cases) await t.test(name, async () => {
        const {h} = await lateBatteryHandoffPlant(settings);
        const before = h.writes.length;
        setCondition(h);
        await h.advance(17);
        assert.equal(h.physical().miiAllow, 1, h.diagnostic());
        assert.equal(h.writes.slice(before).some(write => write.id === 'goe0.allow' && write.val === 0), false);
        if (name === 'PV insufficient even without the battery')
            assert.equal(h.value('Devices.Wallbox0.StopDelayActive'), true);
    });
});

test('SunEnergy buffers a net import step while a running PV wallbox reduces current', async () => {
    const h = await runningSunEnergyPvWallbox();
    const gs = h.config.batterySetpointId;
    const stepAt = h.now();
    h.setSurplus(1750);
    await h.advance(3);
    const first = h.writes.find(row => row.id === gs && row.val > 0 && row.at > stepAt);
    assert.ok(first && first.val === 600 && first.at === stepAt + 1000, h.diagnostic());
    assert.equal(h.physical().batteryW, -600, h.diagnostic());
    assert.equal(h.physical().wbPowerW, 2990, 'the vehicle has not yet followed its reduction');
    assert.equal(h.trace.at(-1).gridW, 640, h.diagnostic());

    await h.advance(32);
    assert.ok(h.physical().wbPowerW <= 1840, h.diagnostic());
    assert.ok(h.physical().batteryW >= -115, h.diagnostic());
    assert.equal(h.physical().allow, 1, h.diagnostic());
    assert.equal(h.value('Control.BatteryPVReserve_W'), 0);
    assert.equal(h.value('Devices.Battery.Fault'), '', h.diagnostic());
});

test('fast SunEnergy wallbox support requires 80% irrespective of a higher charge target', async () => {
    for (const soc of [81, 80, 79]) {
        const h = await runningSunEnergyPvWallbox();
        h.put(h.mapping.DP_BATTERY_SOC, soc);
        h.setSurplus(1750);
        await h.advance(3);
        assert.equal(h.physical().batteryW, soc >= 80 ? -600 : 0, h.diagnostic());
    }
});

test('SunEnergy limits the wallbox reduction buffer to one ten-second window per deficit', async () => {
    const h = await runningSunEnergyPvWallbox();
    h.setWallboxCurrentAck(2, false);
    h.setSurplus(1750);
    await h.advance(3);
    const first = h.writes.findLast(row => row.id === h.config.batterySetpointId && row.val > 0);
    const check = `batteryHeadsQueuedCheck(${JSON.stringify(first.id)}, ${first.val}).allowed`;
    assert.ok(h.value('Control.BatteryWallboxBuffer_W') >= first.val);
    assert.equal(h.run(check), true);
    h.put('DP_GRID_IMPORT', 0);
    h.put('DP_GRID_EXPORT', 700);
    assert.equal(h.run(check), false, 'a more recent net reading revokes the old discharge budget');
    await h.advance(13);
    assert.equal(h.physical().wbPowerW, 2990, h.diagnostic());
    assert.equal(h.physical().batteryW, 0, h.diagnostic());
    assert.equal(h.value('Control.BatteryWallboxBuffer_W'), 0);

    h.setSurplus(2990);
    await h.advance(5);
    h.setSurplus(1750);
    await h.advance(2);
    assert.ok(h.value('Control.BatteryWallboxBuffer_W') > 115, h.diagnostic());
});

test('SunEnergy replenishes the minimum reserve at up to 1000 W without price permission', async () => {
    const h = await plant({battery: true, batteryHeadType: 2, wallbox: false, initialSurplusW: 0,
        split: false, lpcLimitW: 4200,
        nativeConfig: {batteryDispatchMode: 'sunenergy-heads', dhwControlEnabled: false}});
    h.own('Devices.MyPV_DHW.ControlEnabled', false);
    h.own('Config.BatteryPriceChargingEnabled', false);
    h.own('Config.BatteryFineStep_W', 600);
    h.own('Control.TargetGridPower_W', 0);
    const setSoc = soc => h.put(h.mapping.DP_BATTERY_SOC, soc);
    setSoc(20); await h.advance(8);
    assert.equal(h.physical().batteryW, 0);
    setSoc(19); await h.advance(20);
    assert.equal(h.value('Control.BatteryReserveGridCharge_W'), 1000);
    assert.equal(h.value('Control.BatteryPriceGridCharge_W'), 0);
    assert.equal(h.physical().batteryW, 1000, h.diagnostic());
    h.put('lpc.limit', 600); await h.advance(10);
    assert.equal(h.value('Control.BatteryReserveGridCharge_W'), 600);
    assert.equal(h.physical().batteryW, 600, h.diagnostic());
    h.put('lpc.limit', 4200);
    setSoc(21); await h.advance(8);
    assert.equal(h.physical().batteryW, 1000);
    setSoc(22); await h.advance(15);
    assert.equal(h.value('Devices.Battery.ReserveRecoveryActive'), false);
    assert.equal(h.value('Control.BatteryReserveGridCharge_W'), 0);
    assert.equal(h.physical().batteryW, 0, h.diagnostic());
    setSoc(21); await h.advance(8);
    assert.equal(h.physical().batteryW, 0);
});

test('night CHP surplus and battery start the Mii at 6 A, stop at 80%, and recharge before repeating', async () => {
    const h = await plant({battery: true, batteryHeadType: 2, batteryHeadMaxSoc: 90, mii: true, wallbox: false, initialSurplusW: 530,
        split: false, startDelayS: 5, minimumRuntimeS: 600, initialTime: Date.UTC(2026, 10, 13, 22),
        nativeConfig: {batteryDispatchMode: 'sunenergy-heads', batteryHead1MaxDischargeW: 2400,
            bhkwPresent: true, bhkwWallboxCycleEnabled: true, wallboxParallelChargingEnabled: true,
            dhwControlEnabled: false}});
    h.own('Devices.MyPV_DHW.ControlEnabled', false);
    h.own('Config.WallboxStartReserve_W', 150);
    h.own('Config.BatteryCapacity_kWh', 5.02);
    h.own('Control.TargetGridPower_W', 0);
    h.put(h.run('CFG.dp.pvPower'), 0);
    h.put(h.run('CFG.dp.bhkwPower'), 890);
    const setSoc = soc => h.put(h.mapping.DP_BATTERY_SOC, soc);
    setSoc(89); await h.advance(12);
    assert.equal(h.physical().miiAllow, 0);
    setSoc(90); await h.advance(45);
    assert.equal(h.physical().miiAllow, 1, h.value('Devices.Wallbox0.OutputStatus'));
    assert.equal(h.physical().miiAmps, 6);
    assert.equal(h.physical().batteryW, -850, h.diagnostic());
    assert.equal(h.trace.at(-1).gridW, 0);
    setSoc(81); await h.advance(8);
    assert.equal(h.physical().miiAllow, 1);
    setSoc(80); await h.advance(40);
    assert.equal(h.physical().miiAllow, 0);
    assert.ok(h.physical().batteryW > 0, h.diagnostic());
    setSoc(89); await h.advance(12);
    assert.equal(h.physical().miiAllow, 0);
    setSoc(90); await h.advance(60);
    assert.equal(h.physical().miiAllow, 1, h.value('Devices.Wallbox0.OutputStatus'));
    h.put(h.run('CFG.dp.bhkwPower'), 0);
    h.setSurplus(0);
    await h.advance(15);
    assert.equal(h.physical().miiAllow, 0, 'loss of CHP stops the assisted session despite minimum runtime');
    assert.equal(h.value('Control.BatteryWallboxBuffer_W'), 0);
});

async function daytimeMiiStoragePlant({surplusW = 900, chargeHysteresisPct = 0, groupNet = false} = {}) {
    const h = await plant({battery: true, batteryHeadType: 2, batteryHeadMaxSoc: 100,
        batteryHeadChargeHysteresis: chargeHysteresisPct,
        mii: true, wallbox: false, initialSurplusW: surplusW, split: false, startDelayS: 8, sourceQuality: 0,
        minimumRuntimeS: 600, wallboxStopResponseDelayMs: 8000, initialTime: Date.UTC(2026, 10, 14, 14),
        wallboxUptakeA: (_wb, amps) => amps === 6 ? 1300 / 230 : amps,
        nativeConfig: {batteryDispatchMode: 'sunenergy-heads', batteryPvPriorityEnabled: true,
            batteryWallboxHalfStepEnabled: true, bhkwWallboxCycleEnabled: true, wallboxParallelChargingEnabled: true,
            wallboxStopDelayS: 600, dhwControlEnabled: false,
            ...(groupNet ? {par14aAccountingMode: 'groupNet', par14aGroupId: 'controlled-loads',
                par14aBoundaryId: 'whole-site', par14aSiteScope: 'whole-site-ac', par14aStorageCoverage: 'complete-ac',
                par14aStorageMeters: [{powerId: 'sunenergyxt500.0.heads.1.grid.GP', powerUnit: 'W',
                    powerScope: 'total-ac', direction: 'discharge-positive'}],
                par14aParticipants: [{name: 'Mii', kind: 'wallbox', connectionPowerW: 7360,
                    deviceId: 'Wallbox0', powerId: 'DP_WB0_POWER', powerUnit: 'kW', powerScope: 'total-ac'}],
                par14aBudgetMode: 'fixed', par14aLimitW: 4200} : {})}});
    h.own('Devices.MyPV_DHW.ControlEnabled', false);
    h.own('Config.WallboxStartReserve_W', 150);
    h.own('Config.BatteryMaxSoC_pct', 100);
    h.own('Control.TargetGridPower_W', 0);
    h.put(h.mapping.DP_BATTERY_SOC, 100);
    h.put(h.run('CFG.dp.pvPower'), 950);
    h.put(h.run('CFG.dp.bhkwPower'), 910);
    const timestamp = h.now();
    h.own('Plan.BatteryTargetSoC_48h_JSON', JSON.stringify([{timestamp, value_pct: 100}]));
    h.own('Plan.BatteryPower_48h_JSON', JSON.stringify([{timestamp, valueW: 0, gridChargeW: 0, dischargeFloorPct: 20}]));
    return h;
}

async function daytimeEqvStoragePlant({startDelayS = 300, surplusW = 800, soc = 99, phases = 1} = {}) {
    const h = await plant({battery: true, batteryHeadType: 2, batteryHeadMaxSoc: 100,
        batteryHeadChargeHysteresis: 2, wallboxIndex: 1, initialWallboxPhaseMode: phases === 1 ? 1 : 2,
        initialSurplusW: surplusW, split: false, startDelayS, sourceQuality: 0, minimumRuntimeS: 600,
        wallboxStopResponseDelayMs: 8000, initialTime: Date.UTC(2026, 10, 15, 13),
        nativeConfig: {batteryDispatchMode: 'sunenergy-heads', batteryPvPriorityEnabled: true,
            batteryWallboxHalfStepEnabled: true, bhkwWallboxCycleEnabled: true, wallboxParallelChargingEnabled: true,
            wallboxStopDelayS: 600, dhwControlEnabled: false}});
    h.own('Devices.MyPV_DHW.ControlEnabled', false);
    h.own('Config.WallboxStartReserve_W', 150);
    h.own('Config.BatteryMaxSoC_pct', 100);
    h.own('Config.BatteryFineStep_W', 600);
    h.own('Control.TargetGridPower_W', 0);
    h.put(h.mapping.DP_BATTERY_SOC, soc);
    const timestamp = h.now();
    h.own('Plan.BatteryTargetSoC_48h_JSON', JSON.stringify([{timestamp, value_pct: 100}]));
    h.own('Plan.BatteryPower_48h_JSON', JSON.stringify([{timestamp, valueW: 0, gridChargeW: 0, dischargeFloorPct: 20}]));
    return h;
}

async function eqvPvStartCountdownPlant() {
    const h = await daytimeEqvStoragePlant({startDelayS: 300, surplusW: 1800, soc: 52});
    const timestamp = h.now();
    h.own('Control.BatteryPVReachedTarget_JSON', JSON.stringify({day: h.run('localDateKey(new Date())'), target: 70}));
    h.own('Plan.BatteryForecastValid', true);
    h.own('Plan.BatteryTargetSoC_48h_JSON', JSON.stringify([{timestamp, value_pct: 70}]));
    h.own('Plan.Wallbox1_48h_JSON', JSON.stringify([{timestamp, valueW: 2070, phases: 1, currentA: 9, gridChargeW: 0}]));
    return h;
}

async function eqvBatteryTelemetryPlant({start = true, parallel = true, groupNet = false} = {}) {
    const h = await daytimeEqvStoragePlant({startDelayS: 10, surplusW: 3340, soc: 52});
    h.config.wb1CommissioningMaxA = 6;
    h.config.wallboxParallelChargingEnabled = parallel;
    if (groupNet) {
        Object.assign(h.config, {par14aAccountingMode: 'groupNet', par14aGroupId: 'group',
            par14aBoundaryId: 'site', par14aSiteScope: 'whole-site-ac', par14aId: 'group.contact',
            par14aBudgetMode: 'fixed', par14aLimitW: 4200});
        h.put('group.contact', false);
    }
    const timestamp = h.now();
    h.own('Control.BatteryPVReachedTarget_JSON', JSON.stringify({day: h.run('localDateKey(new Date())'), target: 70}));
    h.own('Plan.BatteryForecastValid', true);
    h.own('Plan.BatteryTargetSoC_48h_JSON', JSON.stringify([{timestamp, value_pct: 70}]));
    h.own('Plan.Wallbox1_48h_JSON', JSON.stringify([{timestamp, valueW: 1380, phases: 1, currentA: 6, gridChargeW: 0}]));
    if (start) {
        await h.advance(60);
        assert.equal(h.value('Devices.Wallbox1.ResponseState'), 'confirmed', h.diagnostic());
        assert.equal(h.physical().wbPowerW, 1380, h.diagnostic());
    }
    return h;
}

for (const parallel of [true, false]) for (const allocate of [false, true]) test(`running EQV holds 6 A through an isolated battery outage, parallel=${parallel}, allocator first=${allocate}`, async () => {
    const h = await eqvBatteryTelemetryPlant({parallel, groupNet: true});
    const before = h.writes.length;
    h.setBatteryHeartbeat(false);
    await h.replayAt(h.now() + 500, [], {allocate});
    assert.match(h.value('Devices.Wallbox1.OutputStatus'), /Speicherrueckmeldung/);
    await h.advance(8);
    assert.equal(h.value('Control.Valid'), false);
    assert.equal(h.run('coordinatedPhaseReservations("Wallbox1").valid'), false);
    h.setSurplus(350);
    await h.advance(12);
    assert.ok(h.trace.at(-1).gridW > 0, h.diagnostic());
    assert.equal(h.physical().wbPowerW, 1380, h.diagnostic());
    if (parallel && !allocate) {
        h.config.wb1CommissioningMaxA = 16;
        h.setSurplus(6000);
        await h.advance(305);
        assert.equal(h.physical().wbPowerW, 1380, h.diagnostic());
        h.config.wb1CommissioningMaxA = 6;
    }
    h.setSurplus(3340);
    h.setBatteryHeartbeat(true);
    await h.advance(30);
    assert.equal(h.value('Control.Valid'), true);
    assert.equal(h.physical().wbPowerW, 1380);
    assert.ok(!h.writes.slice(before).some(w => ['goe.allow', 'goe.cmd', 'goe.phase'].includes(w.id)),
        JSON.stringify(h.writes.slice(before)));
});

test('battery telemetry loss cannot start an idle EQV or override grid and vehicle interlocks', async () => {
    const idle = await eqvBatteryTelemetryPlant({start: false});
    idle.setBatteryHeartbeat(false);
    await idle.advance(40);
    assert.ok(!idle.writes.some(w => w.id === 'goe.allow' && w.val === 1));
    for (const [id, val, extra] of [
        ['DP_HA_CRITICAL', true], ['DP_GRID_IMPORT', 0, {q: 0x20}],
        ['DP_DHW_HA_L1_CURRENT_A', 48], ['DP_DHW_HA_L2_CURRENT_A', 0, {ack: false}],
        ['DP_WB1_ALLOW', false], ['goe.error', 5]
    ]) {
        const h = await eqvBatteryTelemetryPlant();
        h.setBatteryHeartbeat(false);
        await h.advance(5);
        assert.equal(h.physical().wbPowerW, 1380, id);
        const before = h.writes.length;
        await h.replayAt(h.now() + 1000, [[id, val, extra || {}]]);
        assert.ok(h.writes.slice(before).some(w => w.id === 'goe.allow' && w.val === 0),
            `${id}: ${h.value('Devices.Wallbox1.OutputStatus')}`);
    }
});

test('storage outage reserves the blind head on its grid phase and counts the measured EQV only once', async () => {
    const h = await eqvBatteryTelemetryPlant();
    h.config.batteryHead1GridPhase = 2;
    h.setBatteryHeartbeat(false);
    await h.replayAt(h.now() + 1000, [['DP_DHW_HA_L1_CURRENT_A', 48]]);
    assert.match(h.value('Devices.Wallbox1.OutputStatus'), /Speicherrueckmeldung/);
    const reserve = h.run('coordinatedPhaseReservations("Wallbox1", [], true)');
    assert.deepEqual(Array.from(reserve.batteryW), [0, 4800, 0]);
    const before = h.writes.length;
    await h.replayAt(h.now() + 1000, [['DP_DHW_HA_L2_CURRENT_A', 32]]);
    assert.ok(h.writes.slice(before).some(w => w.id === 'goe.allow' && w.val === 0));
});

test('storage loss cannot revive a withdrawn wallbox allocation before the output consumes it', async () => {
    const h = await eqvBatteryTelemetryPlant();
    const id = 'Control.ParallelWallboxAllocation_JSON';
    const allocation = JSON.parse(h.value(id));
    const eqv = allocation.allocations.find(entry => entry.wb === 1);
    Object.assign(eqv, {authorized: false, targetA: 0});
    h.own(id, JSON.stringify(allocation));
    h.setBatteryHeartbeat(false);
    const before = h.writes.length;
    await h.replayAt(h.now() + 500);
    assert.deepEqual(JSON.parse(h.value(id)).heldWallboxes, []);
    assert.ok(h.writes.slice(before).some(w => w.id === 'goe.allow' && w.val === 0));
});

test('stale storage measurements hold a verified session, invalid input and an active operator limit revoke it', async () => {
    for (const reason of ['storage payload', 'withdrawn limit evidence', 'stale phase', 'second missing load']) {
        const h = await eqvBatteryTelemetryPlant({groupNet: true});
        const raw = 'sunenergyxt500.0.heads.1.info.rawResponse';
        const at = h.now() + 1000;
        const stale = [raw, h.states.get(raw).val, {ts: at - 600000}];
        await h.replayAt(at, [stale]);
        assert.match(h.value('Devices.Wallbox1.OutputStatus'), /Speicherrueckmeldung/);
        let samples;
        if (reason === 'storage payload') samples = [[raw, '{broken']];
        if (reason === 'withdrawn limit evidence') samples = [stale, ['group.contact', true]];
        if (reason === 'stale phase') samples = [stale, ['DP_DHW_HA_L3_CURRENT_A', 1, {ts: at - 31000}]];
        if (reason === 'second missing load') samples = [stale, ['DP_WB1_POWER', 1.38, {ts: at - 60000}]];
        const before = h.writes.length;
        await h.replayAt(at + 1000, samples);
        assert.ok(h.writes.slice(before).some(w => w.id === 'goe.allow' && w.val === 0),
            `${reason}: ${h.value('Devices.Wallbox1.OutputStatus')}`);
    }
});

test('storage absorbs the 1800 W surplus throughout the five-minute EQV start delay', async () => {
    const h = await eqvPvStartCountdownPlant();
    const start = h.now();
    await h.advance(300);
    assert.equal(h.physical().allow, 0);
    assert.ok(h.trace.filter(row => row.at >= start + 15000).every(row =>
        row.batteryW === 1800 && row.gridW === 0 && row.wbW === 0), h.diagnostic());
    assert.ok(h.value('Vehicles.Wallbox1.StartDelayRemaining_s') > 0);
    const exportWh = h.trace.reduce((wh, row) => wh + Math.max(0, -row.gridW) / 3600, 0);
    assert.ok(exportWh <= 3, `export during startup and countdown: ${exportWh} Wh`);
    await h.advance(45);
    const starts = h.writes.filter(w => w.id === 'goe.allow' && w.val === 1);
    assert.equal(starts.length, 1, h.diagnostic());
    assert.ok(starts[0].at >= start + 300000 && starts[0].at <= start + 330000);
    assert.ok(h.physical().wbPowerW >= 1380);
    assert.ok(h.trace.every(row => row.gridW <= 0), h.diagnostic());
});

test('a PV start waits for measured battery reduction after its countdown expires', async () => {
    const h = await eqvPvStartCountdownPlant();
    await h.advance(280);
    h.setBatteryResponse(false);
    await h.advance(45);
    assert.equal(h.value('Vehicles.Wallbox1.StartDelayRemaining_s'), 0);
    assert.equal(h.value('Control.Targets.Battery_W'), 0);
    assert.equal(h.physical().batteryW, 1800);
    assert.equal(h.physical().allow, 0, h.diagnostic());
    h.setBatteryResponse(true);
    h.setBatteryPower(0);
    await h.advance(30);
    assert.equal(h.physical().allow, 1, h.diagnostic());
    assert.ok(h.physical().wbPowerW >= 1380);
    assert.ok(h.trace.every(row => row.gridW <= 0));
});

test('a PV drop resets the EQV start delay while storage tracks only the available solar power', async () => {
    const h = await eqvPvStartCountdownPlant();
    h.own('Control.TargetGridPower_W', 100);
    await h.advance(110);
    assert.equal(h.physical().batteryW, 1800);
    h.own('Control.TargetGridPower_W', 0);
    h.setSurplus(900);
    await h.advance(30);
    assert.equal(h.value('Vehicles.Wallbox1.StartDelayRemaining_s'), 0);
    assert.equal(h.physical().allow, 0);
    assert.equal(h.physical().batteryW, 900);
    h.setSurplus(1800);
    const recovered = h.now();
    await h.advance(290);
    assert.equal(h.physical().allow, 0);
    assert.equal(h.physical().batteryW, 1800);
    await h.advance(40);
    const starts = h.writes.filter(w => w.id === 'goe.allow' && w.val === 1);
    assert.equal(starts.length, 1, h.diagnostic());
    assert.ok(starts[0].at >= recovered + 300000);
    assert.ok(h.physical().wbPowerW >= 1380);
});

test('a running EQV at 50% home SoC crosses the planned 49 W dip and returns to PV without restarting', async () => {
    const h = await daytimeEqvStoragePlant({startDelayS: 10, surplusW: 1610, soc: 50});
    const from = h.now();
    const ordinary = {timestamp: from, valueW: 1610, phases: 1, currentA: 7, gridChargeW: 0};
    const gap = {from, capsW: [600]};
    h.own('Plan.BatteryForecastValid', true);
    h.own('Plan.BatteryTargetSoC_48h_JSON', JSON.stringify([{timestamp: from, value_pct: 70}]));
    h.own('Control.BatteryPVReachedTarget_JSON', JSON.stringify({day: h.run('localDateKey(new Date())'), target: 70}));
    h.own('Plan.Wallbox1_48h_JSON', JSON.stringify([ordinary]));
    await h.advance(55);
    assert.equal(h.physical().allow, 1, h.diagnostic());
    const dipAt = h.now();
    h.own('Plan.Wallbox1_48h_JSON', JSON.stringify([{...ordinary, valueW: 1380, currentA: 6, pvGap: gap}]));
    h.setSurplus(1331);
    await h.advance(630);
    assert.equal(h.physical().allow, 1, h.diagnostic());
    assert.equal(h.physical().amps, 6);
    assert.equal(h.physical().batteryW, -49, h.diagnostic());
    assert.equal(h.trace.at(-1).gridW, 0);
    assert.deepEqual(JSON.parse(h.value('Control.EqvPvGap_JSON')), gap);
    h.own('Plan.Wallbox1_48h_JSON', JSON.stringify([ordinary]));
    h.setSurplus(1837);
    await h.advance(35);
    assert.equal(h.value('Control.EqvPvGap_JSON'), '{}');
    assert.equal(h.physical().allow, 1, h.diagnostic());
    assert.equal(h.writes.filter(w => w.id === 'goe.allow' && w.val === 1).length, 1);
    assert.ok(!h.writes.some(w => w.id === 'goe.allow' && w.val === 0 && w.at >= dipAt), h.diagnostic());
});

test('a rolling EQV plan cannot enlarge an accepted gap, start an idle car, or spend the pack reserve', async () => {
    for (const scenario of ['replan', 'idle', 'reserve']) {
        const h = await daytimeEqvStoragePlant({startDelayS: 10, surplusW: scenario === 'idle' ? 1331 : 1610, soc: 50});
        const from = h.now();
        const point = {timestamp: from, valueW: 1380, currentA: 6, phases: 1, gridChargeW: 0};
        const publish = capsW => h.own('Plan.Wallbox1_48h_JSON', JSON.stringify([{...point, pvGap: {from, capsW}}]));
        h.own('Plan.BatteryForecastValid', true);
        h.own('Plan.BatteryTargetSoC_48h_JSON', JSON.stringify([{timestamp: from, value_pct: 70}]));
        h.own('Control.BatteryPVReachedTarget_JSON', JSON.stringify({day: h.run('localDateKey(new Date())'), target: 70}));
        if (scenario !== 'idle') await h.advance(90);
        h.setSurplus(1331);
        publish([50]);
        await h.advance(35);
        if (scenario !== 'idle') {
            assert.equal(h.physical().batteryW, -49, scenario);
            if (scenario === 'reserve') h.put(h.mapping.DP_BATTERY_SOC, 20);
            else {
                publish([600, 600]);
                h.setSurplus(1270);
            }
            await h.advance(30);
        }
        assert.equal(h.physical().allow, 0, scenario);
        assert.ok(h.physical().batteryW >= 0, scenario);
        assert.equal(h.value('Control.Wallbox1PriceGridCharge_W'), 0, scenario);
    }
});

test('the EQV starts with 800 W of PV and bounded battery support after a fresh two-minute qualification', async () => {
    const h = await daytimeEqvStoragePlant();
    await h.advance(70);
    h.setSurplus(790);
    await h.advance(4);
    h.setSurplus(800);
    const restoredAt = h.now();
    await h.advance(119);
    assert.equal(h.value('Vehicles.Wallbox1.StartDelayRemaining_s'), 2);
    assert.ok(!h.writes.some(w => w.id === 'goe.allow' && w.val === 1));
    assert.equal(h.physical().batteryW, 0);
    await h.advance(35);
    const start = h.writes.find(w => w.id === 'goe.allow' && w.val === 1);
    assert.ok(start && start.at >= restoredAt + 120000, h.diagnostic());
    assert.equal(h.physical().allow, 1, h.diagnostic());
    assert.equal(h.physical().amps, 6);
    assert.equal(h.physical().batteryW, -580, h.diagnostic());
    assert.equal(h.trace.at(-1).gridW, 0);
    assert.equal(h.value('Control.ProtectedGridImport_W'), 0);
    assert.equal(h.value('Control.EqvStorageCycleOwned'), true);
    assert.equal(h.value('Control.BhkwWallboxCycleOwned'), false);
});

test('the EQV buffers a short PV dip and stops on a persistent shortfall, then lets the store recharge from PV', async () => {
    const h = await daytimeEqvStoragePlant({startDelayS: 10});
    await h.advance(55);
    assert.equal(h.physical().batteryW, -580, h.diagnostic());
    const dipAt = h.now();
    h.setSurplus(700);
    await h.advance(1);
    h.setSurplus(800);
    await h.advance(6);
    assert.ok(!h.writes.some(w => w.id === 'goe.allow' && w.val === 0 && w.at > dipAt));
    h.put(h.mapping.DP_BATTERY_SOC, 98);
    h.setSurplus(700);
    await h.advance(35);
    assert.equal(h.physical().allow, 0, h.diagnostic());
    assert.equal(h.value('Devices.Wallbox1.LastStopReason'), 'EQV-Speicherhilfe beendet');
    assert.equal(h.physical().batteryW, 0, h.diagnostic());
    h.put(h.mapping.DP_BATTERY_SOC, 97);
    await h.advance(35);
    assert.equal(h.physical().batteryW, 700, h.diagnostic());
    assert.equal(h.trace.at(-1).gridW, 0);
    assert.ok(h.trace.every(row => row.batteryW >= -600
        && !(row.batteryW > 0 && row.wbW > 0)), h.diagnostic());
});

test('the EQV keeps charging when PV recovers and the store only takes the remaining surplus', async () => {
    const h = await daytimeEqvStoragePlant({startDelayS: 10});
    await h.advance(55);
    assert.equal(h.physical().batteryW, -580, h.diagnostic());
    const recoveredAt = h.now();
    h.put(h.mapping.DP_BATTERY_SOC, 97);
    h.setSurplus(1700);
    await h.advance(45);
    assert.equal(h.physical().allow, 1, h.diagnostic());
    assert.equal(h.physical().batteryW, 320, h.diagnostic());
    assert.equal(h.trace.at(-1).gridW, 0);
    h.setSurplus(4400);
    await h.advance(45);
    assert.equal(h.physical().allow, 1, h.diagnostic());
    assert.equal(h.value('Control.EqvStorageCycleOwned'), false);
    assert.ok(!h.writes.some(w => w.id === 'goe.allow' && w.val === 0 && w.at > recoveredAt));
});

test('EQV storage support requires a confirmed single phase and preserves the 90% reserve', async () => {
    const h = await daytimeEqvStoragePlant({startDelayS: 10, phases: 3});
    await h.advance(40);
    assert.equal(h.physical().allow, 0, h.diagnostic());
    h.put('goe.phase', 1);
    await h.advance(50);
    assert.equal(h.physical().allow, 1, h.diagnostic());
    h.put(h.mapping.DP_BATTERY_SOC, 90);
    await h.advance(35);
    assert.equal(h.physical().allow, 0, h.diagnostic());
    assert.equal(h.value('Control.EqvStorageCycleOwned'), false);
    assert.ok(h.physical().batteryW >= 0);
});

test('a queued EQV start loses its grant when fresh surplus falls below the supported minimum', async () => {
    const h = await daytimeEqvStoragePlant({startDelayS: 10});
    await h.advance(11);
    const allocation = h.output.parallelAllocation(1);
    assert.equal(allocation.entry?.storageCycle, true);
    assert.ok(h.run(`storageWallboxCycleBacking(1, ${allocation.timestamp})`));
    h.setSurplus(700);
    await h.replayAt(h.now() + 1000, [], {allocate: false, output: false});
    assert.equal(h.run(`storageWallboxCycleBacking(1, ${allocation.timestamp})`), null);
    assert.equal(h.output.parallelWriteProblem(h.output.devices[1], 'allow', 1, h.mapping),
        'EQV-Speicherhilfe beendet');
    await h.advance(25);
    assert.ok(!h.writes.some(w => w.id === 'goe.allow' && w.val === 1), h.diagnostic());
});

test('daytime Mii starts from 900 W with a full store and stops after three confirmed deficits over 500 W', async () => {
    const h = await daytimeMiiStoragePlant({surplusW: 899});
    await h.advance(35);
    assert.equal(h.physical().miiAllow, 0);
    h.setSurplus(900);
    await h.advance(50);
    assert.equal(h.physical().miiAllow, 1, h.value('Devices.Wallbox0.OutputStatus'));
    assert.equal(h.physical().miiAmps, 6);
    assert.equal(h.physical().batteryW, -400, h.diagnostic());
    assert.equal(h.trace.at(-1).gridW, 0);
    h.put(h.mapping.DP_BATTERY_SOC, 99);
    await h.advance(5);
    const dipAt = h.now();
    h.setSurplus(790);
    await h.advance(1);
    assert.equal(h.physical().miiAllow, 1);
    assert.ok(!h.writes.some(w => w.id === 'goe0.allow' && w.val === 0 && w.at > dipAt));
    h.setSurplus(900);
    await h.advance(6);
    assert.equal(h.physical().miiAllow, 1);
    h.setSurplus(800);
    await h.advance(12);
    assert.equal(h.physical().miiAllow, 1);
    assert.equal(h.physical().batteryW, -500);
    const at = h.now();
    h.setSurplus(780);
    await h.advance(31);
    const off = h.writes.find(w => w.id === 'goe0.allow' && w.val === 0 && w.at > at);
    assert.ok(off && off.at >= at + 3000 && off.at <= at + 5000, h.diagnostic());
    assert.equal(h.physical().miiAllow, 0);
    assert.equal(h.value('Devices.Wallbox0.LastStopReason'), 'Mii-Speicherhilfe tagsueber beendet');
    assert.ok(h.trace.filter(row => row.at > at && row.miiW > 20).every(row => row.batteryW <= 0));
    assert.ok(h.trace.every(row => row.batteryW >= -500));
    await h.advance(30);
    assert.equal(h.physical().batteryW, 780, h.diagnostic());
    assert.equal(h.trace.at(-1).gridW, 0);
    assert.equal(h.value('Control.BatteryPriceGridCharge_W'), 0);
    h.setSurplus(-250);
    await h.advance(20);
    assert.ok(h.physical().batteryW <= 0, 'refill permission uses the real surplus');
    h.setSurplus(900);
    await h.advance(40);
    assert.equal(h.physical().miiAllow, 0, '99% does not rearm battery-assisted starting');
    assert.equal(h.physical().batteryW, 900);
    h.put(h.mapping.DP_BATTERY_SOC, 100);
    await h.advance(60);
    assert.equal(h.physical().miiAllow, 1);
});

test('daytime Mii preserves the 90% reserve and continues on PV alone when the surplus recovers', async () => {
    const h = await daytimeMiiStoragePlant();
    await h.advance(60);
    assert.equal(h.physical().miiAllow, 1, h.value('Devices.Wallbox0.OutputStatus'));
    h.put(h.mapping.DP_BATTERY_SOC, 95);
    h.setSurplus(1800);
    await h.advance(20);
    assert.equal(h.physical().miiAllow, 1);
    assert.equal(h.value('Control.BhkwWallboxCycleOwned'), false);
    assert.equal(h.value('Control.BatteryWallboxBuffer_W'), 0);
    h.put(h.mapping.DP_BATTERY_SOC, 100);
    h.setSurplus(900);
    await h.advance(45);
    assert.equal(h.physical().miiAllow, 1);
    assert.equal(h.physical().batteryW, -400);
    h.put(h.mapping.DP_BATTERY_SOC, 90);
    await h.advance(18);
    assert.equal(h.physical().miiAllow, 0);
    assert.ok(h.physical().batteryW >= 0);
});

test('a manually forced Mii minimum receives no daytime PV battery support', async () => {
    const h = await daytimeMiiStoragePlant();
    h.put('DP_WB0_AMIN', 6);
    await h.advance(35);
    assert.equal(h.physical().miiAllow, 1);
    assert.equal(h.physical().batteryW, 0);
    assert.equal(h.value('Control.BatteryWallboxBuffer_W'), 0);
    assert.equal(h.trace.at(-1).gridW, 400);
});

test('daytime Mii uses net export including CHP and refills within SunEnergy charge hysteresis', async () => {
    const h = await daytimeMiiStoragePlant({chargeHysteresisPct: 2});
    h.put(h.run('CFG.dp.pvPower'), 0);
    await h.advance(55);
    assert.equal(h.physical().miiAllow, 1);
    h.put(h.mapping.DP_BATTERY_SOC, 98);
    h.setSurplus(750);
    await h.advance(35);
    assert.equal(h.physical().miiAllow, 0);
    assert.equal(h.physical().batteryW, 0);
    assert.equal(h.trace.at(-1).gridW, -750);
    h.put(h.mapping.DP_BATTERY_SOC, 97);
    await h.advance(45);
    assert.equal(h.physical().batteryW, 750);
    assert.equal(h.trace.at(-1).gridW, 0);
});

test('daytime Mii rechecks discharge and refill against a new meter sample before output', async () => {
    const h = await daytimeMiiStoragePlant();
    await h.advance(60);
    h.put(h.mapping.DP_BATTERY_SOC, 97);
    await h.advance(4);
    assert.equal(h.physical().batteryW, -400);
    h.setSurplus(1150);
    await h.replayAt(h.now() + 1000, [], {allocate: false, output: false});
    assert.equal(h.run('batteryHeadsBudget(batteryRegulationState()).targetW'), -150,
        'new grid data reduces the previous 400 W permission before writing');
    h.setSurplus(750);
    await h.advance(50);
    assert.equal(h.physical().miiAllow, 0);
    assert.equal(h.physical().batteryW, 750);
    h.setSurplus(400);
    await h.replayAt(h.now() + 1000, [], {allocate: false, output: false});
    assert.equal(h.run('batteryHeadsBudget(batteryRegulationState()).targetW'), 400,
        'the previous 750 W target cannot purchase the shortfall from the grid');
});

test('daytime Mii yields its optional battery-backed run when a network operator limit becomes active', async () => {
    const h = await daytimeMiiStoragePlant({groupNet: true});
    h.mapping.DP_PAR14A = 'network.contact';
    h.mapping.DP_BATTERY_AC_POWER = h.config.batteryAcPowerId;
    h.run("CFG.dp.par14a='network.contact'");
    h.put('network.contact', false);
    await h.advance(50);
    assert.equal(JSON.parse(h.value('Control.ParallelWallboxAllocation_JSON')).accounting, 'explicit-group-net',
        h.value('Control.GridOperatorStatus'));
    assert.equal(h.physical().miiAllow, 1, h.value('Devices.Wallbox0.OutputStatus'));
    assert.equal(h.physical().batteryW, -400);
    h.put('network.contact', true);
    await h.advance(27);
    assert.equal(h.value('Control.GridOperatorLimitActive'), true);
    assert.equal(h.physical().miiAllow, 0);
    assert.equal(h.value('Control.BatteryWallboxBuffer_W'), 0);
});

test('battery full, minimum SoC and off hand fine regulation back to EHZ without phantom allocation', async () => {
    const h = await plant({battery: true, heating: true, wallbox: false});
    await h.advance(90);
    h.put(h.run('CFG.dp.batterySoc'), 95);
    await h.advance(40);
    assert.equal(h.value('Control.Targets.Battery_W'), 0, h.diagnostic());
    assert.equal(h.value('Control.FineRegulator'), 'MyPV_DHW');
    assert.ok(h.physical().heaterW + h.physical().heatingW >= 5600, h.diagnostic());
    h.put(h.run('CFG.dp.batterySoc'), 20);
    h.setSurplus(-800);
    await h.advance(30);
    assert.equal(h.value('Control.Targets.Battery_W'), 0, h.diagnostic());
    assert.equal(h.physical().batteryW, 0);
    h.own('Devices.Battery.ControlEnabled', false);
    h.setSurplus(6000);
    await h.advance(60);
    assert.equal(h.value('Control.FineRegulator'), 'MyPV_DHW');
    assert.equal(h.value('Control.BatteryPVReserve_W'), 0);
    assert.ok(h.physical().heaterW + h.physical().heatingW >= 5600, h.diagnostic());
});

test('battery heartbeat failure zeroes GS then EHZ accepts the released surplus', async () => {
    const h = await plant({battery: true, heating: true, wallbox: false, batteryPlanW: 1500});
    await h.advance(100);
    assert.ok(h.physical().batteryW >= 1000, h.diagnostic());
    h.setBatteryHeartbeat(false);
    await h.advance(70);
    assert.equal(h.physical().batteryW, 0, h.diagnostic());
    assert.equal(h.value('Control.FineRegulator'), 'MyPV_DHW');
    assert.ok(h.writes.some(write => write.id === h.config.batterySetpointId && write.val === 0));
    assert.ok(h.physical().heaterW + h.physical().heatingW >= 5600, h.diagnostic());
});

test('cheap import heats both independent tanks without being canceled or supplied by the battery', async () => {
    const h = await plant({battery: true, heating: true, wallbox: false, cheap: true, initialSurplusW: 0});
    await h.advance(90);
    assert.ok(h.physical().heaterW > 0 && h.physical().heatingW > 0, h.diagnostic());
    assert.equal(h.physical().heaterW + h.physical().heatingW, 2000, h.diagnostic());
    assert.equal(h.physical().batteryW, 0);
    assert.equal(h.value('Control.HeaterCheapGridAllocation_W'), 2000);
    assert.equal(h.value('Control.AllowHeaterGridImport'), true);
    assert.equal(h.value('Control.HeaterBudgetMode'), 'BUDGET');
    h.put('hk.cooling', true);
    await h.advance(20);
    assert.equal(h.physical().heatingW, 0, h.diagnostic());
    assert.equal(h.physical().heaterW, 2000, 'cooling inhibits HK, never the independent hot-water tank');
    assert.equal(h.physical().batteryW, 0);
    h.own('Config.ThermalCheapPriceEnabled', false);
    await h.advance(15);
    assert.equal(h.physical().heaterW, 0, h.diagnostic());
});

test('every below-minimum car pauses battery discharge and the battery returns at the minimum', async t => {
    for (const wb of [0, 1, 2]) await t.test(`WB${wb}`, async () => {
        const h = await plant({battery: true, mii: wb === 0, wallbox: wb !== 0,
            wallboxIndex: wb === 0 ? 2 : wb, startDelayS: 0, split: false, initialSurplusW: -800,
            batteryDelayMs: 12000, nativeConfig: {dhwControlEnabled: false,
                ...(wb !== 2 ? {batteryDispatchMode: 'sunenergy-heads', wallboxParallelChargingEnabled: true} : {})}});
        h.own('Devices.MyPV_DHW.ControlEnabled', false);
        h.own('Control.TargetGridPower_W', 0);
        h.own('Config.BatteryFineStep_W', 1000);
        await h.advance(42);
        assert.equal(h.physical().batteryW, -800, h.diagnostic());
        const plugAt = h.now();
        h.put(`DP_WB${wb}_SOC`, 10);
        await h.advance(8);
        assert.equal(h.value('Control.Targets.Battery_W'), 0);
        assert.equal(h.value('Control.BatteryPVReserve_W'), 0);
        assert.equal(h.physical()[wb === 0 ? 'miiAllow' : 'allow'], 0);
        await h.advance(37);
        assert.equal(h.physical()[wb === 0 ? 'miiAllow' : 'allow'], 1, h.diagnostic());
        assert.equal(h.physical().batteryW, 0, h.diagnostic());
        assert.ok(h.trace.filter(row => row.at > plugAt && (wb === 0 ? row.miiW : row.wbW) > 0)
            .every(row => row.batteryW === 0), h.diagnostic());
        h.put(`DP_WB${wb}_SOC`, 20);
        await h.advance(32);
        assert.equal(h.physical().batteryW, -800, h.diagnostic());
    });
});

test('surplus above two mandatory cars at their commissioning limits goes to storage', async () => {
    const h = await plant({battery: true, mii: true, startDelayS: 0, split: false, initialSurplusW: 4200,
        nativeConfig: {batteryPvPriorityEnabled: true, wallboxParallelChargingEnabled: true,
            dhwControlEnabled: false, wb0CommissioningMaxA: 6, wb2CommissioningMaxA: 6}});
    h.own('Devices.MyPV_DHW.ControlEnabled', false);
    h.own('Control.TargetGridPower_W', 0);
    h.put('DP_WB0_SOC', 10);
    h.put('DP_WB2_SOC', 10);
    await h.advance(70);
    assert.equal(h.physical().miiAllow, 1, h.diagnostic());
    assert.equal(h.physical().allow, 1, h.diagnostic());
    assert.equal(h.physical().miiPowerW + h.physical().wbPowerW, 2760);
    assert.equal(h.physical().batteryW, 1440, h.diagnostic());
    assert.equal(h.trace.at(-1).gridW, 0);
    assert.ok(h.trace.every(row => !row.batteryW || row.miiW > 0 && row.wbW > 0));
    h.put('DP_WB2_SOC', 20);
    await h.advance(10);
    assert.equal(h.value('Control.Targets.Battery_W'), 1440);
    assert.equal(h.value('Control.BatteryPVReserve_W'), 0);
    h.put('DP_WB0_SOC', 20);
    await h.advance(26);
    assert.ok(h.physical().batteryW > 0, h.diagnostic());
    assert.equal(h.value('Control.BatteryPVReserve_W'), 2400);
});

for (const mode of ['single-head', 'sunenergy-heads'])
    test(`mandatory EQE takes its allocation before the battery absorbs 562 W of export (${mode})`, async () => {
        const h = await plant({battery: true, mii: true, startDelayS: 0, split: false, initialSurplusW: 5162,
            nativeConfig: {batteryDispatchMode: mode, batteryPvPriorityEnabled: true, wallboxParallelChargingEnabled: true,
                dhwControlEnabled: false, wb2CommissioningMaxA: 20}});
        h.own('Vehicles.Wallbox2.MaxCurrent1P_A', 20);
        h.own('Control.TargetGridPower_W', 0);
        h.own('Config.BatteryFineStep_W', 1000);
        h.put('DP_WB0_SOC', 100);
        h.put('DP_WB2_SOC', 92);
        h.put('DP_WB2_MIN_SOC', 95);
        h.put('DP_WB2_TARGET', 100);
        h.put(h.mapping.DP_BATTERY_SOC, 57);
        for (let second = 0; second < 140; second++) {
            await h.advance(1);
            if (h.physical().wbPowerW === 4600 && h.physical().batteryW === 562) break;
        }
        assert.equal(h.physical().wbPowerW, 4600, h.diagnostic());
        assert.equal(h.physical().batteryW, 562, h.diagnostic());
        assert.equal(h.trace.at(-1).gridW, 0);
        assert.equal(h.value('Control.BatteryPriceGridCharge_W'), 0);
        assert.equal(h.value('Control.BatteryPVReserve_W'), 0);
        assert.ok(h.trace.every(row => row.batteryW >= 0 && (!row.batteryW || row.wbW > 0)));
        h.setSurplus(1500);
        await h.replayAt(h.now() + 1, [], {allocate: false, output: false});
        // The allocator still shows the previous grant when the newer meter sample arrives.
        assert.equal(h.value('Control.Targets.Battery_W'), 562);
        assert.equal(h.run('batteryVehicleOutputCapW(batteryRegulationState())'), 0);
        assert.equal(h.run(mode === 'sunenergy-heads' ? 'batteryHeadsBudget(batteryHeadsRegulationState()).targetW'
            : 'checkQueuedElectricalOutput("Battery",-562).allowed'), mode === 'sunenergy-heads' ? 0 : false);
        await h.advance(35);
        assert.equal(h.physical().allow, 1);
        assert.equal(h.physical().batteryW, 0);
        assert.ok(h.trace.every(row => row.batteryW >= 0));
    });

function publishForecastReserve(h, {chargeAt = h.now(), deadlineAt = 0} = {}) {
    h.own('Plan.BatteryForecastValid', true);
    h.own('Plan.BatteryForecastReserve_JSON', JSON.stringify({
        plannedAt: h.now(), lowFrom: h.now(), lowUntil: h.now() + 8 * 3600000,
        chargeAt, deadlineAt}));
}

test('20% forecast recovery runs alongside mandatory EV charging within the live grid budget', async () => {
    const h = await plant({battery: true, initialSurplusW: -200, split: false, startDelayS: 0,
        lpcLimitW: 2000, nativeConfig: {batteryDispatchMode: 'sunenergy-heads',
            wallboxParallelChargingEnabled: true, dhwControlEnabled: false, wb2CommissioningMaxA: 6}});
    h.own('Devices.MyPV_DHW.ControlEnabled', false);
    h.own('Config.BatteryMinSoC_pct', 10);
    h.own('Config.BatteryPriceChargingEnabled', false);
    h.own('Config.BatteryFineStep_W', 1000);
    h.own('Control.TargetGridPower_W', 0);
    h.put(h.mapping.DP_BATTERY_SOC, 18);
    h.put('DP_WB2_SOC', 10);
    publishForecastReserve(h);
    await h.advance(32);
    assert.equal(h.physical().allow, 1, h.diagnostic());
    assert.equal(h.physical().batteryW, 620, h.diagnostic());
    assert.equal(h.value('Control.BatteryForecastReserveGridCharge_W'), 620);
    assert.equal(h.value('Control.BatteryPriceGridCharge_W'), 0);
    assert.ok(h.trace.every(row => row.wbW + Math.max(0, row.batteryW) <= 2000), h.diagnostic());
    h.put('lpc.limit', 1380);
    await h.advance(28);
    assert.equal(h.physical().allow, 1, h.diagnostic());
    assert.equal(h.physical().batteryW, 0, h.diagnostic());
    h.put('lpc.limit', 2000);
    await h.advance(15);
    assert.equal(h.physical().batteryW, 620, h.diagnostic());
    h.put(h.mapping.DP_BATTERY_SOC, 20);
    await h.advance(10);
    assert.equal(h.physical().batteryW, 0, h.diagnostic());
    assert.equal(h.value('Control.BatteryForecastReserveGridCharge_W'), 0);
    assert.equal(h.physical().allow, 1, h.diagnostic());
});

test('forecast recovery uses surplus above 1 kW and buys only the shortfall as PV falls', async () => {
    const h = await plant({battery: true, initialSurplusW: 4300, split: false, startDelayS: 0,
        nativeConfig: {batteryDispatchMode: 'sunenergy-heads', wallboxParallelChargingEnabled: true,
            dhwControlEnabled: false, wb2CommissioningMaxA: 6}});
    h.own('Devices.MyPV_DHW.ControlEnabled', false);
    h.own('Config.BatteryMinSoC_pct', 10);
    h.own('Config.BatteryFineStep_W', 1000);
    h.own('Control.TargetGridPower_W', 0);
    h.put(h.mapping.DP_BATTERY_SOC, 16);
    h.put('DP_WB2_SOC', 10);
    publishForecastReserve(h);
    await h.advance(34);
    assert.equal(h.physical().wbPowerW, 1380, h.diagnostic());
    assert.equal(h.physical().batteryW, 2400, h.diagnostic());
    assert.equal(h.value('Control.BatteryForecastReserveCharge_W'), 2400);
    assert.equal(h.value('Control.BatteryForecastReserveGridCharge_W'), 0);

    h.setSurplus(1980);
    await h.replayAt(h.now() + 1, [], {allocate: false, output: false});
    assert.equal(h.value('Control.Targets.Battery_W'), 2400, 'previous target still displayed');
    assert.equal(h.run('batteryHeadsBudget(batteryHeadsRegulationState()).targetW'), 600,
        'a fresh meter sample invalidates the old PV-backed target before the next allocation');
    await h.advance(24);
    assert.equal(h.physical().wbPowerW, 1380, h.diagnostic());
    assert.equal(h.physical().batteryW, 1000, h.diagnostic());
    assert.equal(h.value('Control.BatteryForecastReserveGridCharge_W'), 400);

    h.setSurplus(-200);
    await h.advance(8);
    assert.equal(h.physical().batteryW, 1000, h.diagnostic());
    assert.equal(h.value('Control.BatteryForecastReserveGridCharge_W'), 1000);
    h.put(h.mapping.DP_BATTERY_SOC, 20);
    await h.advance(10);
    assert.equal(h.physical().batteryW, 0, h.diagnostic());
    assert.equal(h.value('Control.BatteryForecastReserveCharge_W'), 0);
    assert.equal(h.value('Control.BatteryForecastReserveGridCharge_W'), 0);
    assert.equal(h.physical().wbPowerW, 1380, h.diagnostic());
});

test('forecast holds the legacy output at 20% and refills past the price wait only when timely', async () => {
    const h = await plant({battery: true, wallbox: false, initialSurplusW: -800, cheap: true,
        nativeConfig: {dhwControlEnabled: false}});
    h.own('Devices.MyPV_DHW.ControlEnabled', false);
    h.own('Config.BatteryMinSoC_pct', 10);
    h.own('Control.TargetGridPower_W', 0);
    h.own('Config.BatteryFineStep_W', 1000);
    const batterySocId = h.run('CFG.dp.batterySoc');
    h.put(batterySocId, 20);
    publishForecastReserve(h);
    await h.advance(8);
    assert.equal(h.physical().batteryW, 0, h.diagnostic());
    assert.equal(h.run('batteryEffectiveMinimumSoc()'), 20);
    h.put(batterySocId, 19);
    const cheapAt = h.now() + 2 * 3600000;
    publishForecastReserve(h, {chargeAt: cheapAt, deadlineAt: h.now() + 6 * 3600000});
    await h.advance(8);
    assert.equal(h.value('Control.BatteryForecastReserveGridCharge_W'), 0);
    assert.equal(h.physical().batteryW, 0);
    h.setSurplus(1800);
    await h.advance(22);
    assert.equal(h.physical().batteryW, 1800, 'PV can refill the reserve while grid charging waits for a better price');
    assert.equal(h.value('Control.BatteryForecastReserveGridCharge_W'), 0);
    h.setSurplus(-800);
    publishForecastReserve(h, {chargeAt: cheapAt, deadlineAt: h.now() + 30 * 60000});
    await h.advance(22);
    assert.equal(h.physical().batteryW, 1000, h.diagnostic());
    h.put(batterySocId, 20);
    await h.advance(10);
    assert.equal(h.physical().batteryW, 0, h.diagnostic());
});

test('LPC constrains gross battery charging + both heaters + WB during delayed handoffs and cooling', async () => {
    const h = await plant({battery: true, heating: true, lpcLimitW: 4200, initialSurplusW: 10000,
        batteryPlanW: 600, startDelayS: 30});
    await h.advance(200);
    h.put('hk.cooling', true);
    await h.advance(30);
    assert.ok(h.trace.every(point => Math.max(0, point.batteryW) + point.heaterW
        + point.heatingW + point.wbW <= 4200), h.diagnostic());
    assert.ok(h.value('Control.GrossConsumptionTarget_W') <= 4200);
    assert.equal(h.physical().heatingW, 0);
    assert.equal(h.value('Control.Targets.Wallbox0_W'), 0);
});

test('unavailable external battery charging cannot be reclaimed and its discharge cannot masquerade as PV', async () => {
    const h = await plant({battery: false, heating: true, wallbox: false, initialSurplusW: 4000});
    h.setBatteryPower(2000);
    await h.advance(90);
    assert.ok(h.physical().heaterW + h.physical().heatingW <= 2000, h.diagnostic());
    assert.ok(h.value('Control.AvailablePVPower_W') <= 2000);
    h.setSurplus(0);
    h.setBatteryPower(-2000);
    await h.advance(30);
    assert.equal(h.physical().heaterW + h.physical().heatingW, 0, h.diagnostic());
    assert.equal(h.value('Control.AvailablePVPower_W'), 0);
});

test('legacy productive heater cannot consume a verified external battery discharge as PV', async () => {
    const h = await plant({battery: false, heating: false, wallbox: false, initialSurplusW: 2000});
    await h.advance(90);
    assert.ok(h.physical().heaterW >= 1800, h.diagnostic());
    // Replacing real PV by the same battery discharge leaves the raw NVP in
    // its old deadband. That must not preserve the existing heating budget.
    h.setSurplus(0);
    h.setBatteryPower(-2000);
    await h.advance(30);
    assert.equal(h.run('batteryMeasuredPowerW()'), -2000);
    assert.equal(h.value('Control.Targets.MyPV_DHW_W'), 0, h.diagnostic());
    assert.equal(h.physical().heaterW, 0, h.diagnostic());
    assert.equal(h.physical().batteryW, -2000, 'the EMS does not command an external battery');
    h.setSurplus(2000);
    await h.advance(30);
    assert.ok(h.physical().heaterW >= 1800 && h.physical().heaterW <= 2000,
        'only the real PV portion may heat, not PV plus discharge: ' + h.diagnostic());
});

test('legacy battery telemetry neither reclaims external charging nor blocks operation when optional evidence is invalid', async () => {
    const h = await plant({battery: false, heating: false, wallbox: false, initialSurplusW: 4000});
    h.setBatteryPower(2000);
    await h.advance(90);
    assert.ok(h.physical().heaterW >= 1800 && h.physical().heaterW <= 2000, h.diagnostic());
    const expectedTarget = h.value('Control.Targets.MyPV_DHW_W');
    h.put(h.config.batteryAcPowerId, 9000, {ack: false});
    h.run('lastSlowUpdate = 0; realtimeControl()');
    assert.equal(h.run('batteryMeasuredPowerW()'), null);
    assert.equal(h.value('Control.Valid'), true, 'optional battery telemetry is no new dependency');
    assert.equal(h.value('Control.Targets.MyPV_DHW_W'), expectedTarget,
        'unconfirmed battery power cannot create or withdraw a PV allowance');
});

test('shared LPC reservation rejects missing live peers and never credits a battery discharge', async () => {
    const h = await plant({battery: true, heating: true, wallbox: false, lpcLimitW: 4200});
    await h.advance(30);
    const before = h.run('coordinatedConsumptionLoads()');
    assert.equal(before.valid, true);
    h.put('hk.power1', 0, {ts: h.now() - 130000});
    assert.equal(h.run('coordinatedConsumptionLoads().valid'), false);
    h.put('hk.power1', 0);
    h.put(h.config.batteryAcPowerId, 2400);
    h.own('Devices.Battery.OutputOwned', true);
    h.own('Devices.Battery.OutputCommandInternal_W', -2400);
    assert.ok(h.run('coordinatedConsumptionLoads().batteryW') >= 200,
        'an older positive reservation survives a newer discharge command');
    h.own('Devices.Battery.OutputReservedCharge_W', 0);
    assert.equal(h.run('coordinatedConsumptionLoads().batteryW'), 0);
    h.own('Devices.Battery.OutputCommandInternal_W', 1200);
    assert.equal(h.run('coordinatedConsumptionLoads().batteryW'), 1200, 'pending charge counts before real response');
});

test('battery actuator without real response never winds up and relinquishes fine regulation', async () => {
    const h = await plant({battery: true, heating: true, wallbox: false, batteryPlanW: 1800});
    h.setBatteryResponse(false);
    await h.advance(100);
    const commands = h.writes.filter(write => write.id === h.config.batterySetpointId && write.val !== 0);
    assert.ok(commands.length >= 1);
    assert.ok(commands.every(write => Math.abs(write.val) <= 100), JSON.stringify(commands));
    assert.equal(h.physical().batteryW, 0);
    assert.equal(h.value('Control.FineRegulator'), 'MyPV_DHW');
    assert.equal(h.value('Control.BatteryPVReserve_W'), 0);
    assert.ok(h.physical().heaterW + h.physical().heatingW >= 5500, h.diagnostic());
});

test('PV plus cheap import remains bounded and no thermal permission leaks into EV or battery grid charging', async () => {
    const h = await plant({battery: true, heating: true, cheap: true, initialSurplusW: 500,
        startDelayS: 0});
    await h.advance(150);
    assert.equal(h.physical().allow, 0, 'cheap heat is never an EV start allowance');
    assert.ok(h.physical().batteryW >= 0 && h.physical().batteryW <= 500, h.diagnostic());
    assert.ok(h.physical().heaterW > 0 && h.physical().heatingW > 0, h.diagnostic());
    assert.ok(h.trace.at(-1).gridW <= 2000, h.diagnostic());
    h.setSurplus(0);
    await h.advance(25);
    assert.equal(h.physical().batteryW, 0, 'zero PV cannot charge battery using thermal cheap-import permission');
    assert.equal(h.physical().heaterW + h.physical().heatingW, 2000, h.diagnostic());
});

test('unknown cooling status stops HK while independent hot water remains available', async () => {
    const h = await plant({heating: true, wallbox: false});
    await h.advance(50);
    assert.ok(h.physical().heatingW > 0, h.diagnostic());
    h.put('hk.cooling', null);
    await h.advance(25);
    assert.equal(h.physical().heatingW, 0);
    assert.ok(h.physical().heaterW >= 5600, h.diagnostic());
    assert.equal(h.value('Devices.MyPV_Heating.CoolingBlocked'), true);
});

test('joint phase protection reserves concurrent actuator increases on an almost full house phase', async () => {
    const h = await plant({battery: true, heating: true, wallbox: true, batteryPlanW: 800,
        startDelayS: 20, phaseBiasW: [10000, -5000, -5000]});
    await h.advance(180);
    assert.ok(h.trace.every(point => point.phaseImportW.every(watts => watts <= 46 * 230 + 1)),
        JSON.stringify(h.trace.filter(point => point.phaseImportW.some(watts => watts > 46 * 230 + 1)).slice(0, 8), null, 2));
    assert.ok(h.writes.some(write => write.id === 'DP_DHW_SETPOINT' && write.val > 0)
        || h.writes.some(write => write.id === 'hk.setpoint' && write.val > 0), 'safe available phase room remains usable');
});

test('phase reservations include staged EHZ relocation and battery sign reversal, never pending reductions', async () => {
    const h = await plant({battery: true, heating: true, wallbox: false});
    await h.advance(2);
    h.own('Devices.MyPV_DHW.OutputOwned', true);
    h.own('Devices.MyPV_DHW.OutputCommand_W', 3001);
    h.put('DP_DHW_OUTPUT1', 3000); h.put('DP_DHW_OUTPUT2', 0); h.put('DP_DHW_OUTPUT3', 0);
    h.own('Devices.Battery.OutputOwned', true);
    h.own('Devices.Battery.OutputCommandInternal_W', 100);
    h.put(h.config.batteryAcPowerId, 500);
    let phases = h.run('coordinatedPhaseReservations("MyPV_Heating")');
    assert.deepEqual(Array.from(phases.dhwW), [0, 3000, 0], 'one watt across a stage boundary is not a one-watt phase change');
    assert.deepEqual(Array.from(phases.batteryW), [600, 600, 600], 'unknown battery grid phase is never guessed');
    h.own('Devices.MyPV_DHW.OutputCommand_W', 0);
    phases = h.run('coordinatedPhaseReservations("Battery")');
    assert.deepEqual(Array.from(phases.dhwW), [0, 0, 0]);
    assert.ok(phases.otherW.every(watts => watts >= 0));
});

test('coordinated plant baseline uses fresh physical powers, never stale optimistic mirrors', async () => {
    const h = await plant({battery: true, heating: true, wallbox: false});
    await h.advance(2);
    h.own('Actual.MyPV_DHW_W', 50000);
    h.own('Actual.MyPV_Heating_W', 50000);
    h.run('realtimeControl()');
    assert.equal(h.value('Control.AvailablePVPower_W'), 5900);
    assert.ok(h.value('Control.HeaterPVAllocation_W') <= 5900);
    h.put('DP_DHW_OUTPUT1', 3000, {ts: h.now() - 130000});
    h.run('realtimeControl()');
    assert.equal(h.value('Control.Valid'), false, 'missing physical peer data is not zero watts even without an LPC cap');
    assert.equal(h.value('Control.Targets.MyPV_DHW_W'), 0);
    assert.equal(h.value('Control.Targets.MyPV_Heating_W'), 0);
    assert.equal(h.value('Control.Targets.Battery_W'), 0);
    assert.equal(h.value('Control.FineRegulator'), 'none');
});

test('battery at its HA charge bound hands fine control back rather than reserving unreachable PV', async () => {
    const h = await plant({battery: true, heating: true, wallbox: false});
    await h.advance(2);
    for (const p of [1, 2, 3]) h.put(`DP_DHW_HA_L${p}_CURRENT_A`, 46);
    h.run('realtimeControl()');
    assert.equal(h.value('Control.BatteryPVReserve_W'), 0);
    assert.equal(h.value('Control.Targets.Battery_W'), 0);
    assert.equal(h.value('Control.FineRegulator'), 'MyPV_DHW');
});

test('late first battery charging response remains reserved after an earlier zero request', async () => {
    const h = await plant({battery: true, wallbox: false, lpcLimitW: 4200,
        initialSurplusW: 10000, batteryDelayMs: 8000});
    h.own('Config.DHWFastIncreaseMaxStep_W', 9000);
    await h.advance(2);
    assert.ok(h.writes.some(write => write.id === h.config.batterySetpointId && write.val === -100));
    h.put(h.run('CFG.dp.batterySoc'), 95);
    await h.advance(6);
    assert.equal(h.physical().batteryW, 0, 'old positive command has not taken effect yet');
    assert.equal(h.value('Devices.Battery.OutputOwned'), true, 'pre-effect zero cannot prove cancellation');
    assert.ok(h.run('coordinatedConsumptionLoads().batteryW') >= 100,
        'pending positive command is not spendable when a newer zero was accepted');
    await h.advance(30);
    assert.ok(h.trace.every(point => Math.max(0, point.batteryW) + point.heaterW + point.heatingW
        + point.wbW <= 4200), JSON.stringify(h.trace.slice(0, 18), null, 2));
    assert.equal(h.physical().batteryW, 0);
    assert.equal(h.value('Devices.Battery.OutputOwned'), false, 'observed rise and subsequent real zero complete shutdown');
});

test('cooling cancellation keeps the delayed first HK increase reserved until its real rise and stop', async () => {
    const h = await plant({heating: true, wallbox: false, lpcLimitW: 4200,
        initialSurplusW: 10000, heatingDelayMs: 8000});
    await h.advance(6);
    assert.ok(h.writes.some(write => write.id === 'hk.setpoint' && write.val > 0));
    h.put('hk.cooling', true);
    await h.advance(4);
    assert.equal(h.physical().heatingW, 0, 'the old nonzero command is still in flight');
    assert.ok(h.run('coordinatedConsumptionLoads().heatingW') >= 1000,
        'cooling stop acknowledgement cannot free a still-unseen positive command');
    await h.advance(35);
    assert.ok(h.trace.every(point => point.heaterW + point.heatingW <= 4200),
        JSON.stringify(h.trace.slice(4, 22), null, 2));
    assert.equal(h.physical().heatingW, 0);
    assert.ok(h.physical().heaterW >= 4000, h.diagnostic());
});

test('DC-only battery charging from local PV is never treated as controllable AC grid consumption', async () => {
    const h = await plant({battery: true, heating: true, wallbox: false,
        initialSurplusW: 0, batteryDcPvW: 800});
    await h.advance(30);
    assert.equal(h.run('readNumber(CFG.dp.batteryPower, 0)'), 800);
    assert.equal(h.run('batteryMeasuredPowerW()'), 0);
    assert.equal(h.run('batteryRegulationState().available'), true,
        'DC charging is not a foreign AC actuator command');
    assert.equal(h.value('Control.AvailablePVPower_W'), 0);
    assert.equal(h.physical().heaterW + h.physical().heatingW + h.physical().batteryW, 0);
    assert.ok(!h.writes.some(write => write.id === h.config.batterySetpointId && write.val !== 0));
});

test('battery GS feedback follows AC port power despite DC conversion loss', async () => {
    const h = await plant({battery: true, heating: true, wallbox: false,
        batteryPlanW: 1000, batteryDcFactor: 0.9});
    await h.advance(100);
    assert.ok(h.physical().batteryW >= 900, h.diagnostic());
    assert.equal(h.value('Devices.Battery.Fault'), '');
    assert.equal(h.run('batteryMeasuredPowerW()'), h.physical().batteryW);
    assert.ok(Math.abs(h.run('readNumber(CFG.dp.batteryPower, 0)') - h.physical().batteryW * 0.9) < 0.01);
    assert.ok(h.writes.some(write => write.id === h.config.batterySetpointId && write.val <= -900),
        'normal conversion losses cannot look like a stuck actuator at 300 W');
});

test('queued electrical recheck uses current LPC, thermal cooling and latest target after persistence waits', async () => {
    const h = await plant({battery: true, heating: true, wallbox: false, lpcLimitW: 4200});
    await h.advance(2);
    h.own('Control.Targets.MyPV_DHW_W', 3000);
    h.own('Control.Targets.MyPV_Heating_W', 2000);
    h.put('lpc.limit', 500);
    assert.equal(h.run('checkQueuedElectricalOutput("MyPV_DHW", 3000).allowed'), false);
    assert.equal(h.run('checkQueuedElectricalOutput("MyPV_Heating", 2000).allowed'), false);
    h.put('lpc.limit', 4200);
    h.put('hk.cooling', true);
    assert.equal(h.run('checkQueuedElectricalOutput("MyPV_Heating", 500).allowed'), false);
    assert.equal(h.run('checkQueuedElectricalOutput("MyPV_DHW", 500).allowed'), true);
    h.own('Control.Targets.MyPV_DHW_W', 100);
    assert.equal(h.run('checkQueuedElectricalOutput("MyPV_DHW", 500).allowed'), false);
    h.own('Control.Targets.Battery_W', 0);
    assert.equal(h.run('checkQueuedElectricalOutput("Battery", -100).allowed'), false);
    assert.equal(h.run('checkQueuedElectricalOutput("Battery", 100).allowed'), false);
    h.put('lpc.state', 'failsafe');
    for (const device of ['Battery', 'MyPV_DHW', 'MyPV_Heating'])
        assert.equal(h.run(`checkQueuedElectricalOutput(${JSON.stringify(device)}, 0).allowed`), true,
            'safety zero cannot be blocked by a stale or failsafe limit');
});

test('queued DHW writes recheck protection source, plausible temperatures and hysteresis settings', async () => {
    const h = await plant({wallbox: false});
    await h.advance(2);
    h.own('Control.Targets.MyPV_DHW_W', 3000);
    const allowed = watts => h.run(`checkQueuedElectricalOutput("MyPV_DHW", ${watts}).allowed`);
    assert.equal(allowed(500), true);
    for (const value of [null, true, 'unknown']) {
        h.put('DP_HA_CRITICAL', value);
        assert.equal(allowed(500), false);
        assert.equal(allowed(0), true);
    }
    h.put('DP_HA_CRITICAL', false, {ack: false});
    assert.equal(allowed(500), false);
    h.put('DP_HA_CRITICAL', false, {q: 128});
    assert.equal(allowed(500), false);
    h.put('DP_HA_CRITICAL', false);
    assert.equal(allowed(500), true);
    h.run("CFG.dp.dhwTemps[0]='bad-temperature'");
    h.put('bad-temperature', -127);
    assert.equal(allowed(500), false);
    assert.equal(allowed(0), true);
    h.put('bad-temperature', 50);
    assert.equal(allowed(500), true);
    h.own('Config.DHWControllerResumeTemperature_C', 80);
    assert.equal(allowed(500), false);
    assert.equal(allowed(0), true);
});

test('passive diagnostics preserve all four actuator sequences in coordinated operation', async () => {
    const scenario = async diagnostics => {
        const h = await plant({battery: true, heating: true, cheap: true,
            diagnostics, startDelayS: 30});
        await h.advance(140);
        h.setSurplus(300);
        await h.advance(30);
        h.put('hk.cooling', true);
        await h.advance(25);
        h.setSurplus(6000);
        await h.advance(60);
        return h;
    };
    const disabled = await scenario(false), enabled = await scenario(true);
    assert.deepEqual(enabled.writes, disabled.writes);
    assert.deepEqual(enabled.trace, disabled.trace);
    assert.ok(enabled.diagnosticWrites.length > disabled.diagnosticWrites.length);
});

test('integrated 30s cloud dip holds charging; recovered surplus cancels delayed stop; 50/50 off does not stop', async () => {
    const h = await plant({startDelayS: 0});
    await h.advance(180);
    assert.equal(h.physical().allow, 1, h.diagnostic());
    const beforeDip = h.now();
    h.setSurplus(300);
    await h.advance(30);
    assert.equal(h.physical().allow, 1, h.diagnostic());
    assert.equal(h.physical().amps, 6, h.diagnostic());
    assert.equal(h.physical().heaterW, 0, h.diagnostic());
    h.setSurplus(6000);
    await h.advance(150);
    h.put('DP_DHW_PARALLEL_RELEASE', false);
    await h.advance(40);
    assert.equal(h.physical().allow, 1, h.diagnostic());
    assert.equal(h.value('Control.ParallelDistributionActive'), false);
    assert.equal(h.writes.filter(write => write.id === 'goe.allow' && write.val === 0 && write.at >= beforeDip).length, 0,
        h.diagnostic());
});

test('fast raw grid feedback stays aligned with physical EHZ power while the observer mirror lags', async () => {
    const h = await plant({startDelayS: 120});
    await h.advance(30);
    assert.equal(h.physical().allow, 0, h.diagnostic());
    assert.ok(h.physical().heaterW >= 5500, h.diagnostic());
    const heaterTarget = h.value('Control.Targets.MyPV_DHW_W');
    const startDelay = h.value('Vehicles.Wallbox2.StartDelayRemaining_s');
    assert.ok(startDelay > 0);
    // Physical phase readings and the fresh NVP already include the heater's
    // ramp, but the normal ten-second observer has not published that ramp yet.
    h.own('Actual.MyPV_DHW_W', 0);
    h.run('lastSlowUpdate = 0; realtimeControl();');
    assert.equal(h.value('Control.Targets.MyPV_DHW_W'), heaterTarget,
        'fresh NVP must not be paired with an older observer heater measurement');
    assert.ok(h.value('Vehicles.Wallbox2.StartDelayRemaining_s') > 0
        && h.value('Vehicles.Wallbox2.StartDelayRemaining_s') <= startDelay,
    'the countdown continues from its original start; an extra fast sample may decrement it');
    assert.equal(h.value('Control.Valid'), true);
    h.put('DP_DHW_OUTPUT1', h.physical().heaterW, {q: 64});
    h.run('lastSlowUpdate = 0; realtimeControl();');
    assert.equal(h.value('Control.Valid'), false, 'invalid physical heater telemetry must not fall back to an old mirror');
    assert.equal(h.value('Control.Targets.MyPV_DHW_W'), 0);
    assert.equal(h.value('Control.Targets.Wallbox2_W'), 0);
});

test('integrated deficit countdown starts during minimum runtime and held EV power stays reserved', async () => {
    const h = await plant({startDelayS: 0, minimumRuntimeS: 600});
    await h.advance(60);
    assert.equal(h.physical().allow, 1, h.diagnostic());
    const activeSince = h.output.devices.find(device => device.wb === 2).activeSince;
    assert.ok(activeSince > 0);
    const deficitAt = h.now();
    h.setSurplus(800);
    await h.advance(30);
    assert.equal(h.value('Control.Targets.Wallbox2_W'), 0,
        'allocator must expose the actual shortfall while the output holds minimum current');
    assert.equal(h.physical().allow, 1, h.diagnostic());
    assert.equal(h.physical().amps, 6, h.diagnostic());
    assert.ok(h.value('Devices.Wallbox2.StopDelayRemaining_s') > 0,
        'stop countdown starts immediately, concurrently with minimum runtime');
    assert.equal(h.value('Control.Targets.MyPV_DHW_W'), 0,
        'held physical EV consumption must not become available EHZ budget');
    assert.equal(h.physical().heaterW, 0, h.diagnostic());
    await h.advance(110);
    assert.equal(h.value('Devices.Wallbox2.StopDelayRemaining_s'), 0);
    assert.equal(h.physical().allow, 1, 'minimum runtime still protects the ongoing charge');
    assert.ok(h.value('Vehicles.Wallbox2.MinimumRunTimeRemaining_s') > 0);
    await h.advance(Math.ceil((activeSince + 600000 - h.now()) / 1000) + 20);
    const stop = h.writes.find(write => write.id === 'goe.allow' && write.val === 0 && write.at >= deficitAt);
    assert.ok(stop, h.diagnostic());
    assert.ok(stop.at >= activeSince + 600000, 'minimum runtime is respected');
    assert.ok(stop.at <= activeSince + 604000,
        'an additional 120-second stop delay must not begin after minimum runtime has ended');
    assert.equal(h.physical().allow, 0, h.diagnostic());
    assert.ok(h.physical().heaterW >= 500 && h.physical().heaterW <= 800,
        'EHZ may absorb the small surplus after the EV stop is confirmed');
});

test('integrated continuous deficit stops after the configured 120s delay, then EHZ takes small residual', async () => {
    const h = await plant({startDelayS: 0});
    await h.advance(180);
    assert.equal(h.physical().allow, 1, h.diagnostic());
    const beforeDip = h.now();
    h.setSurplus(800);
    await h.advance(110);
    assert.equal(h.physical().allow, 1, h.diagnostic());
    assert.equal(h.physical().heaterW, 0, h.diagnostic());
    await h.advance(30);
    assert.equal(h.physical().allow, 0, h.diagnostic());
    const stop = h.writes.find(write => write.id === 'goe.allow' && write.val === 0 && write.at >= beforeDip);
    assert.ok(stop && stop.at - beforeDip >= 120000, h.diagnostic());
    assert.ok(stop.at - beforeDip <= 126000, h.diagnostic());
    assert.ok(h.physical().heaterW >= 500 && h.physical().heaterW <= 800, h.diagnostic());
});

test('passive diagnostics preserve every WB/EHZ command through delayed startup and a cloud dip', async () => {
    const disabled = await plant({diagnostics: false});
    const enabled = await plant({diagnostics: true});
    for (const h of [disabled, enabled]) {
        await h.advance(240);
        assert.equal(h.physical().allow, 1, h.diagnostic());
        h.setSurplus(300);
        await h.advance(30);
        assert.equal(h.physical().allow, 1, h.diagnostic());
        assert.equal(h.physical().amps, 6, h.diagnostic());
        h.setSurplus(6000);
        await h.advance(150);
        h.put('DP_DHW_PARALLEL_RELEASE', false);
        await h.advance(40);
    }
    assert.deepEqual(enabled.writes, disabled.writes,
        'diagnostics must not change any external command, mirror value, ordering or timestamp');
    assert.deepEqual(enabled.trace, disabled.trace,
        'physical response, allocator targets and control statuses remain identical');
    const snapshots = enabled.diagnosticWrites.filter(write => write.id === 'ems.0.Debug.Snapshot_JSON');
    assert.ok(snapshots.length > 0, 'enabled recorder actually persisted diagnostic snapshots');
    assert.ok(snapshots.length <= 460 / 5 + 1, 'snapshots are bounded by the diagnostic sampling cadence');
    assert.ok(enabled.diagnosticWrites.length <= 20 + (460 / 5) * 20,
        'diagnostic persistence remains bounded independently of high-frequency state changes');
    assert.equal(disabled.diagnosticWrites.filter(write => write.id === 'ems.0.Debug.Snapshot_JSON').length, 0,
        'disabled recorder does not collect snapshots');
    const events = JSON.parse(enabled.value('Debug.Events_JSON'));
    const power = JSON.parse(enabled.value('Debug.PowerTrace_JSON'));
    assert.ok(events.length > 0 && events.length <= 100, 'bounded meaningful event ring');
    assert.ok(power.length > 0 && power.length <= 120, 'bounded power trace ring');
});

test('start diagnostics distinguish reserve shortfall, countdown and ready state without forcing a start', async () => {
    const h = await plant({startDelayS: 30});
    h.own('Config.WallboxStartReserve_W', 300);
    h.own('Config.WallboxStartDelay_s', 30);
    const call = (watts, elapsedMs = 0) => h.run(`stabilizedWallboxPower(1, ${watts},
        {phaseSwitchEnabled:false, maximumPhases:1, minCurrent1pA:6, maximumPowerW:7360},
        0, 1, Date.now() + ${elapsedMs});`);
    const diag = () => h.run('wallboxStartDiagnostics[1]');
    assert.equal(call(1590), 0);
    assert.equal(diag().minimumW, 1380); assert.equal(diag().startThresholdW, 1680);
    assert.equal(diag().reason, 'budget-below-start-threshold');
    assert.equal(call(1680), 0);
    assert.equal(diag().reason, 'start-delay'); assert.equal(diag().startDelayRemainingS, 30);
    assert.equal(call(1500, 31000), 1500, 'armed reserve hysteresis remains intact');
    assert.equal(diag().reason, 'ready-to-start'); assert.equal(diag().startThresholdW, 1380);
});

test('countdown diagnostics retain budget-reset history without bypassing start hysteresis', async () => {
    const h = await plant({startDelayS: 30});
    h.own('Config.WallboxStartDelay_s', 30);
    h.own('Config.WallboxStartReserve_W', 300);
    const call = (watts, elapsed) => h.run(`stabilizedWallboxPower(1, ${watts},
        {maximumPhases:1, minCurrent1pA:6, maximumPowerW:7360}, 0, 1, Date.now() + ${elapsed})`);
    assert.equal(call(1680, 0), 0);
    assert.equal(call(1300, 10000), 0);
    let d = h.run('wallboxStartDiagnostics[1]');
    assert.equal(d.history.armedCount, 1);
    assert.equal(d.history.resetCount, 1);
    assert.equal(d.history.lastResetReason, 'budget-below-minimum-during-countdown');
    assert.equal(d.history.lastResetBudgetW, 1300);
    assert.equal(d.minimumShortfallW, 80);
    assert.equal(d.candidateSince, null);
    assert.equal(call(1500, 20000), 0, 'reset requires entry reserve again');
    assert.equal(call(1680, 30000), 0);
    assert.equal(call(1500, 61000), 1500, 'armed countdown survives within reserve band');
    d = h.run('wallboxStartDiagnostics[1]');
    assert.equal(d.history.armedCount, 2);
    assert.equal(d.history.resetCount, 1);
});


test('parallel heater yields power before an already charging Mii increases from six amps', async () => {
    const h = await plant({mii: true, startDelayS: 0, initialSurplusW: 6800, dhwDelayMs: 15000});
    h.put('DP_WB2_CAR', 1);
    h.put('DP_WB_PRIORITY', 0);
    await h.advance(180);
    assert.equal(h.physical().miiAllow, 1, h.diagnostic());
    assert.ok(h.physical().miiAmps >= 12, `heater must not trap Mii at 6 A: ${h.diagnostic()}`);
    assert.ok(h.physical().heaterW > 2000, h.diagnostic());
    const start = h.writes.find(x => x.id === 'goe0.allow' && x.val === 1);
    const increases = h.writes.filter(x => x.id === 'goe0.cmd' && x.val > 6 && x.at > start.at);
    assert.ok(increases.length > 0);
    for (const command of increases) {
        const prior = h.trace.findLast(x => x.at <= command.at);
        assert.ok(prior && prior.miiW - prior.gridW - 100 >= command.val * 230 - 1,
            'current increase needs measured budget, not a merely planned heater reduction');
    }
    assert.equal(h.writes.filter(x => x.id === 'goe0.allow' && x.val === 0 && x.at > start.at).length, 0,
        'redistribution keeps the charging block alive');
});

test('unplugged qualified donor hands over across an empty selection without another 300s delay', async () => {
    const h = await plant({mii: true, startDelayS: 300, split: false,
        wallboxStopResponseDelayMs: 10000});
    await h.advance(400);
    assert.equal(h.physical().allow, 1, h.diagnostic());
    const at = h.now();
    assert.ok(h.run('wallboxVehicleHandoffObservation[2].qualified'), JSON.stringify(h.run('wallboxVehicleHandoffObservation')));
    h.put('DP_WB2_CAR', 1);
    h.put('DP_WB0_ALLOW', 0);
    await h.advance(2);
    assert.equal(h.value('Control.SelectedWallbox'), -1);
    assert.ok(h.run('wallboxDisconnectedDonor'), 'retain recent disconnected donor: ' + JSON.stringify(h.run('wallboxVehicleHandoffObservation')));
    h.put('DP_WB0_ALLOW', 1);
    await h.advance(60);
    const on = h.writes.find(x => x.id === 'goe0.allow' && x.val === 1 && x.at > at);
    assert.ok(on && on.at < at + 300000, h.diagnostic() + '\n' + JSON.stringify(h.run('wallboxVehicleHandoff')) + '\n' + JSON.stringify(h.run('wallboxDisconnectedDonor')));
    const zero = h.trace.find(x => x.at > at && x.physicalAllow === 0 && x.wbW === 0);
    assert.ok(zero && on.at >= zero.at, 'OFF and real zero remain mandatory');
    assert.ok(!h.trace.some(x => x.wbW > 0 && x.miiW > 0), 'no overlapping vehicle draw');
});

test('disconnected donor shortcut expires instead of turning a later cold start into a handoff', async () => {
    const h = await plant({mii: true, startDelayS: 300, split: false});
    await h.advance(400);
    h.put('DP_WB2_CAR', 1);
    h.put('DP_WB0_ALLOW', 0);
    await h.advance(120);
    const at = h.now();
    h.put('DP_WB0_ALLOW', 1);
    await h.advance(60);
    assert.ok(!h.writes.some(x => x.id === 'goe0.allow' && x.val === 1 && x.at > at));
    assert.ok(h.value('Vehicles.Wallbox0.StartDelayRemaining_s') > 200,
        JSON.stringify({timer:h.value('Vehicles.Wallbox0.StartDelayRemaining_s'),
            allocation:h.value('Control.Wallbox0.AllocationDiagnostics_JSON'),
            token:h.run('wallboxDisconnectedDonor'), handoff:h.run('wallboxVehicleHandoff')}));
});

async function activeThreePhaseAllocationSnapshot(oldCurrentA = 6) {
    const h = await plant({startDelayS: 300, split: false});
    Object.assign(h.config, {wb2PhaseSwitchEnabled: true, wb2PhaseControlMode: 'ems',
        wb2PhaseModeId: 'goe.phase', phaseSwitchMinHoldMin: 0,
        phaseSwitchRealDownDelayS: 120, phaseSwitchRealUpDelayS: 300, wb2MaxPowerW: 11040});
    h.own('Vehicles.Wallbox2.PhaseSwitchEnabled', true);
    h.own('Vehicles.Wallbox2.MaximumPhases', 3);
    h.own('Vehicles.Wallbox2.MinCurrent3P_A', 6);
    h.own('Vehicles.Wallbox2.MaxCurrent3P_A', 32);
    h.own('Vehicles.Wallbox2.MaxCurrent1P_A', 20);
    h.own('Config.Wallbox2MaxPower_W', 11040);
    h.own('Vehicles.Wallbox2.DepartureTime', '');
    h.own('Devices.MyPV_DHW.Release', true);
    h.own('Devices.MyPV_DHW.TemperaturePowerLimit_W', 9000);
    for (const [key, value] of Object.entries({OutputOwned: true, OutputActive: true,
        OutputCommand_A: oldCurrentA, OutputPhases: 3, ConfirmedPhases: 3,
        PhaseSwitchPending: false, PhaseTransitionActive: false, OutputFault: ''}))
        h.own(`Devices.Wallbox2.${key}`, value);
    h.put('goe.allow', 1); h.put('goe.feedback', oldCurrentA); h.put('goe.phase', 2);
    h.put('DP_WB2_POWER', oldCurrentA * 230 * 3 / 1000);
    h.put('DP_GRID_IMPORT', oldCurrentA * 230 * 3 - 3600);
    h.put('DP_GRID_EXPORT', 0);
    for (const phase of [1, 2, 3]) h.put(`DP_WB2_L${phase}_A`, oldCurrentA);
    const startedAt = h.now();
    h.run(`wallboxRunStartedAt[2] = ${startedAt}; wallboxOutputWasActive[2] = true;
        stableWallboxPhases[2] = 3; lastPhaseChangeAt[2] = 0;`);
    const plan = Array.from({length: 3}, (_, index) => ({timestamp: startedAt + index * 900000,
        valueW: 6210, phases: 3, chargingMinutes: 15}));
    h.own('Plan.Wallbox2_48h_JSON', JSON.stringify(plan));
    // Only the allocator is exercised here. These acknowledged source frames
    // model a car whose old electrical topology has not responded yet; they
    // do not claim that the fixed-1P synthetic plant switches physical phases.
    const allocateAt = elapsedS => {
        const at = startedAt + elapsedS * 1000;
        for (const [id, state] of h.states) h.states.set(id, {...state, ts: at});
        h.run(`Date.now = () => ${at}; updateSlowTargets(3500,
            [{valueW: 0}, {valueW: 0}, {valueW: 6210, phases: 3}], {valueW: 0});`);
        return JSON.parse(h.value('Control.Wallbox2.AllocationDiagnostics_JSON'));
    };
    return {h, startedAt, allocateAt};
}

test('live-budget three-to-one phase request preserves the active session and reserves old three-phase draw', async () => {
    for (const oldCurrentA of [6, 16]) {
        const {h, startedAt, allocateAt} = await activeThreePhaseAllocationSnapshot(oldCurrentA);
        for (let second = 0; second < 120; second += 2) {
            allocateAt(second);
            assert.equal(h.run('slowTargets.wallboxPhases[2]'), 3,
                'shortfall must persist for the configured phase qualification');
        }
        const allocation = allocateAt(120);
        assert.equal(h.run('slowTargets.wallboxPhases[2]'), 1,
            'real persistent budget must override the unchanged three-phase forecast');
        assert.ok(allocation.targetA >= 6, JSON.stringify(allocation));
        assert.notEqual(allocation.reason, 'quantized-below-minimum',
            'old three-phase watts must not become a false one-phase ampere correction');
        assert.equal(allocation.start.startDelayRemainingS, 0);
        assert.equal(h.run('wallboxRunStartedAt[2]'), startedAt,
            'the phase request does not create a new charging session');
        assert.equal(h.value('Devices.Wallbox2.OutputOwned'), true);
        assert.equal(h.value('Devices.Wallbox2.OutputActive'), true);
        assert.equal(h.run('slowTargets.dhwW'), 0,
            'the heater must not consume watts still drawn in the old three-phase topology');
        h.own('Devices.Wallbox2.PhaseSwitchPending', true);
        h.put('goe.phase', 1, {ack: false});
        for (const second of [122, 124]) {
            const pending = allocateAt(second);
            assert.equal(h.run('slowTargets.wallboxPhases[2]'), 1);
            assert.ok(pending.targetA >= 6, JSON.stringify(pending));
            assert.equal(pending.start.startDelayRemainingS, 0);
            assert.equal(h.run('slowTargets.dhwW'), 0);
        }
        assert.equal(h.writes.length, 0, 'allocator phase decisions never write physical actuators');
    }
});

test('unacknowledged fresh SMA samples restart live phase qualification', async () => {
    const {h, allocateAt} = await activeThreePhaseAllocationSnapshot();
    for (let second = 0; second < 60; second += 2) allocateAt(second);
    h.put('DP_GRID_IMPORT', 540, {ack: false});
    const invalid = allocateAt(60);
    assert.equal(invalid.phaseDecision.valid, false,
        'a fresh write echo is not an acknowledged physical grid measurement');
    assert.equal(h.run('wallboxRealPhaseCandidate[2].since'), 0,
        'the preceding sixty seconds cannot survive unknown grid evidence');
    h.put('DP_GRID_IMPORT', 540, {ack: true});
    for (let second = 62; second < 182; second += 2) {
        allocateAt(second);
        assert.equal(h.run('slowTargets.wallboxPhases[2]'), 3,
            'a restored source must supply a new uninterrupted qualification window');
    }
    allocateAt(182);
    assert.equal(h.run('slowTargets.wallboxPhases[2]'), 1);
    assert.equal(h.writes.length, 0);
});

test('lowered grid-charge SoC ceiling revokes a still-current battery price plan immediately', async () => {
    const h = await plant({battery: true, wallbox: false, initialSurplusW: -500});
    armPricePlans(h, {wallboxW: 0});
    assert.equal(h.run("priceChargingAuthorization('Battery').allowed"), true);
    h.own('Config.BatteryPriceMaxSoC_pct', 45);
    assert.equal(h.run("priceChargingAuthorization('Battery').allowed"), false);
    assert.equal(h.run("checkQueuedElectricalOutput('Battery', -1200).allowed"), false);
    h.own('Config.BatteryPriceMaxSoC_pct', 65);
    assert.equal(h.run("priceChargingAuthorization('Battery').allowed"), true);
    h.put(h.run('CFG.dp.batterySoc'), 65);
    assert.equal(h.run("priceChargingAuthorization('Battery').allowed"), false);
});

test('sequential handoff preserves its logical minimum through a long exact phase echo before real confirmation', async () => {
    const h = await plant({mii: true, startDelayS: 300, split: false,
        initialSurplusW: 2400, wallboxStopResponseDelayMs: 10000});
    h.put('DP_WB2_CAR', 1); h.put('DP_WB_PRIORITY', 0);
    await h.advance(380);
    assert.equal(h.physical().miiAllow, 1, h.diagnostic());
    Object.assign(h.config, {wb2PhaseSwitchEnabled: true, wb2PhaseControlMode: 'ems',
        wb2PhaseModeId: 'goe.phase', phaseSwitchMinHoldMin: 15,
        phaseSwitchRealDownDelayS: 120});
    const receiver = h.output.devices.find(d => d.wb === 2);
    receiver.ids.phaseMode = 'goe.phase'; receiver.confirmedPhases = 3;
    h.own('Vehicles.Wallbox2.PhaseSwitchEnabled', true);
    h.own('Vehicles.Wallbox2.MaximumPhases', 3);
    h.own('Vehicles.Wallbox2.MinCurrent3P_A', 6);
    h.own('Vehicles.Wallbox2.MaxCurrent3P_A', 32);
    h.put('goe.phase', 2);
    h.own('Devices.Wallbox2.ConfirmedPhases', 3);
    h.own('Devices.Wallbox2.OutputPhases', 3);
    const at = h.now();
    h.put('DP_WB2_CAR', 2); h.put('DP_WB_PRIORITY', 2);
    await h.advance(2);
    assert.equal(h.value('Control.Targets.Wallbox2_Phases'), 1, h.diagnostic());
    assert.equal(h.physical().allow, 0, 'old 3P setting cannot authorize the receiving car');
    const phase = JSON.parse(h.value('Control.Wallbox2.PhaseDecision_JSON'));
    assert.equal(phase.reason, 'pre-start-budget-phase');
    const echoAt = h.now();
    h.put('goe.phase', 1, {ack: false});
    let reservedTicks = 0;
    for (let second = 0; second < 60; second++) {
        await h.advance(1);
        assert.equal(h.physical().allow, 0, 'even a long exact phase echo is not independent confirmation');
        assert.ok(!h.writes.some(row => row.id === 'goe.allow' && row.val === 1 && row.at >= echoAt),
            'the productive driver cannot issue ON during the phase write echo');
        if (h.physical().miiPowerW === 0 && h.run('wallboxVehicleHandoff?.pending === false')) {
            reservedTicks++;
            assert.ok(h.value('Control.Targets.Wallbox2_A') >= 6,
                'the qualified sequential handoff retains a logical minimum while real phase ACK is pending');
            const allocation = JSON.parse(h.value('Control.Wallbox2.AllocationDiagnostics_JSON'));
            assert.equal(allocation.start.vehicleHandoff.phaseConfirmationPending, true,
                'public diagnostics distinguish the reserved logical target from a confirmed real phase');
            const wallboxW = h.value('Control.Targets.Wallbox2_W');
            assert.ok(wallboxW >= 1380);
            assert.ok(h.value('Control.Targets.MyPV_DHW_W') + wallboxW <= 2400,
                'the heater cannot consume the receiving vehicles reserved logical watts');
        }
    }
    assert.ok(reservedTicks >= 30, 'the test observes a sustained logical reservation beyond command-poll delays');
    const phaseConfirmedAt = h.now();
    h.put('goe.phase', 1, {ack: true});
    await h.advance(35);
    assert.equal(h.physical().allow, 1, h.diagnostic());
    const enable = h.writes.find(x => x.id === 'goe.allow' && x.val === 1 && x.at > at);
    assert.ok(enable && enable.at - at < 120000, 'no running-phase or new 300s start delay');
    assert.ok(enable.at >= phaseConfirmedAt, 'independent phase confirmation precedes every productive ON');
    const before = h.trace.findLast(x => x.at <= enable.at);
    assert.equal(before.miiW, 0, 'donor must be electrically quiet before receiver starts');
});


test('parallel unplug transfers a witnessed EQE charge to Mii without a new 300s delay',async()=>{
    const h=await plant({mii:true,startDelayS:300,split:false,wallboxStopResponseDelayMs:10000});
    h.config.wallboxParallelChargingEnabled=true;
    h.own('Config.WallboxParallelChargingEnabled',true);
    h.put('DP_WB0_ALLOW',0);
    await h.advance(400);
    assert.equal(h.physical().allow,1,h.diagnostic());
    assert.ok(h.run('wallboxVehicleHandoffObservation[2].qualified'));
    const at=h.now();h.put('DP_WB2_CAR',1);h.put('DP_WB0_ALLOW',1);
    await h.advance(60);
    const on=h.writes.find(x=>x.id==='goe0.allow'&&x.val===1&&x.at>at);
    assert.ok(on&&on.at<at+300000,h.diagnostic()+' '+JSON.stringify(h.run('wallboxVehicleHandoff')));
    const quiet=h.trace.find(x=>x.at>at&&x.physicalAllow===0&&x.wbW===0);
    assert.ok(quiet&&on.at>=quiet.at,'real donor OFF and electrical quiet precede recipient ON');
    assert.ok(!h.trace.some(x=>x.wbW>0&&x.miiW>0),'no overlap');
});

test('heater emergency thresholds are independent and admit grid heating below the configured temperature', async () => {
    const h = await plant({heating: true, wallbox: false, initialSurplusW: -600, nativeConfig: {
        dhwEmergencyEnabled: true, dhwEmergencyOnly: true, dhwEmergencyStartC: 30, dhwEmergencySensorId: 'emergency.dhw',
        heatingEmergencyEnabled: true, heatingEmergencyOnly: true, heatingEmergencyStartC: 30, heatingEmergencySensorId: 'emergency.heating'
    }});
    h.own('Devices.MyPV_DHW.DriverReady', true);
    h.own('Plan.Valid', false);
    h.own('System.DataValid', false); // e.g. PV telemetry missing at night
    h.put('emergency.dhw', 30);
    h.put('emergency.heating', 35);
    await h.advance(15);
    assert.equal(h.physical().heaterW, 0);
    assert.equal(h.physical().heatingW, 0);

    h.put('emergency.dhw', 29);
    await h.advance(20);
    assert.ok(h.physical().heaterW > 0, h.diagnostic());
    assert.equal(h.physical().heatingW, 0);
    assert.equal(h.value('Control.AllowHeaterGridImport'), true);
    h.put('emergency.dhw', 31);
    await h.advance(10);
    assert.ok(h.physical().heaterW > 0, h.diagnostic());

    h.put('emergency.dhw', 32);
    h.put('emergency.heating', 29);
    await h.advance(25);
    assert.equal(h.physical().heaterW, 0, h.diagnostic());
    assert.ok(h.physical().heatingW > 0, h.diagnostic());
    h.put('hk.cooling', true);
    await h.advance(15);
    assert.equal(h.physical().heatingW, 0, h.diagnostic());
    assert.equal(h.value('Control.AllowHeaterGridImport'), false);
});

test('heater emergency mode respects the off settings, fresh sensor proof and the shared consumption limit', async () => {
    const h = await plant({heating: true, wallbox: false, initialSurplusW: -600, lpcLimitW: 4200,
        nativeConfig: {
            dhwEmergencyEnabled: true, dhwEmergencyOnly: true, dhwEmergencyStartC: 0, dhwEmergencySensorId: 'emergency.dhw',
            heatingEmergencyEnabled: false, heatingEmergencyOnly: true, heatingEmergencyStartC: 30, heatingEmergencySensorId: 'emergency.heating'
        }});
    h.own('Devices.MyPV_DHW.DriverReady', true);
    h.put('emergency.dhw', 29);
    h.put('emergency.heating', 29);
    await h.advance(15);
    assert.equal(h.value('Control.AllowHeaterGridImport'), false);
    assert.equal(h.physical().heaterW + h.physical().heatingW, 0);

    h.config.dhwEmergencyStartC = 30;
    h.config.heatingEmergencyEnabled = true;
    await h.advance(40);
    assert.equal(h.physical().heaterW, 4200, h.diagnostic());
    assert.equal(h.physical().heatingW, 0, h.diagnostic());
    h.put('emergency.dhw', 29, {ack: false});
    assert.equal(h.run("checkQueuedElectricalOutput('MyPV_DHW', 1000).allowed"), false);
    await h.advance(40);
    assert.equal(h.physical().heaterW, 0, h.diagnostic());
    assert.equal(h.physical().heatingW, 4200, h.diagnostic());
    assert.ok(h.trace.every(row => row.heaterW + row.heatingW <= 4200));
    h.put('DP_HA_CRITICAL', true);
    await h.advance(15);
    assert.equal(h.physical().heatingW, 0, h.diagnostic());
    assert.equal(h.value('Control.AllowHeaterGridImport'), false);
});

for (const phases of [1, 3]) {
    test(`battery SoC and half-amp margin coordinate a running ${phases}P PV wallbox`, async () => {
        const stepW = phases * 230;
        const h = await plant({battery: true, split: false, startDelayS: 0, minimumRuntimeS: 0,
            initialSurplusW: 8 * stepW + stepW / 2 - 30,
            ...(phases === 3 ? {wb2InitialPhaseMode: 2, phaseResponseDelayMs: 6000} : {}),
            nativeConfig: {batteryWallboxHalfStepEnabled: true, wallboxParallelChargingEnabled: true,
                dhwControlEnabled: false, wb2MaxPowerW: 11040, wb2MaxCurrent3pA: 16}});
        h.own('Devices.MyPV_DHW.ControlEnabled', false);
        h.own('Control.TargetGridPower_W', 0);
        h.own('Plan.BatteryTargetSoC_48h_JSON', JSON.stringify([{timestamp: h.now() - 1000, value_pct: 60}]));
        h.put(h.run('CFG.dp.batterySoc'), 80);
        await h.advance(130);
        assert.equal(h.physical().allow, 1, h.diagnostic());
        assert.equal(h.physical().amps, 8, h.diagnostic());
        assert.equal(h.physical().batteryW, stepW / 2 - 30, h.diagnostic());

        const surplus = 8 * stepW + stepW / 2 + 40;
        h.setSurplus(surplus);
        await h.advance(45);
        assert.equal(h.physical().amps, 9, h.diagnostic());
        assert.equal(h.physical().batteryW, -(9 * stepW - surplus), h.diagnostic());
        assert.equal(h.trace.at(-1).gridW, 0, h.diagnostic());
        assert.ok(h.trace.slice(-20).every(row => row.wbW === 9 * stepW), h.diagnostic());

        h.setSurplus(8 * stepW + stepW / 2 + 5);
        await h.advance(20);
        assert.equal(h.physical().amps, 9, 'a running step stays admitted inside the hysteresis band');
        h.setSurplus(8 * stepW + stepW / 2 - 20);
        await h.advance(30);
        assert.equal(h.physical().amps, 8, h.diagnostic());

        h.own('Plan.BatteryTargetSoC_48h_JSON', JSON.stringify([{timestamp: h.now(), value_pct: 90}]));
        h.put(h.run('CFG.dp.batterySoc'), 19);
        await h.advance(160);
        assert.equal(h.value('Control.BatteryWallboxBuffer_W'), 0);
        const lowSocSurplus = 8 * stepW + stepW / 2 - 20;
        assert.equal(h.physical().batteryW, Math.min(2400, lowSocSurplus), h.diagnostic());
    });
}

for (const phases of [1, 3]) {
    test(`PV above battery capacity starts a ${phases}P wallbox at 6 A before filling the battery and raising current`, async () => {
        const stepW = phases * 230, minimumW = 6 * stepW;
        const startSurplusW = minimumW + 1220;
        const startDelayS = phases === 1 ? 300 : 15;
        const aggregateBatteryLimitW = phases === 1 ? 3000 : 2400;
        const h = await plant({battery: true, batteryHeadType: 2, split: false, startDelayS, minimumRuntimeS: 0, initialSurplusW: 2400,
            ...(phases === 3 ? {wb2InitialPhaseMode: 2, phaseResponseDelayMs: 6000} : {}),
            nativeConfig: {batteryDispatchMode: 'sunenergy-heads', batteryHead1MaxChargeW: 2400,
                batteryPvPriorityEnabled: true, batteryWallboxHalfStepEnabled: true, wallboxParallelChargingEnabled: true,
                dhwControlEnabled: false, wallboxStopDelayS: 10,
                ...(phases === 3 ? {wb2PhaseControlMode: 'script', wb2MaxPowerW: 11040, wb2MaxCurrent3pA: 16} : {})}});
        h.own('Devices.MyPV_DHW.ControlEnabled', false);
        h.own('Control.TargetGridPower_W', 0);
        h.own('Config.WallboxStartReserve_W', 150);
        h.own('Config.BatteryMaxCharge_W', aggregateBatteryLimitW);
        const timestamp = h.now() - 1000;
        const socId = h.mapping.DP_BATTERY_SOC;
        h.own('Plan.BatteryTargetSoC_48h_JSON', JSON.stringify([{timestamp, value_pct: 70}]));
        h.put(socId, 45);
        await h.advance(80);
        assert.equal(h.physical().allow, 0, h.diagnostic());
        assert.equal(h.physical().batteryW, 2400, h.diagnostic());

        h.setSurplus(2200);
        await h.advance(8);
        h.setSurplus(minimumW + 1170);
        await h.advance(10);
        assert.equal(h.physical().allow, 0, 'a live handoff without proved near-limit charging cannot waive the planned floor');

        // A short real shortage invalidates the earlier battery observation.
        h.setSurplus(2200);
        await h.advance(8);
        const start = h.trace.length;
        h.own('Plan.BatteryPower_48h_JSON', JSON.stringify([{timestamp, valueW: 2400, requiredPvChargeW: 1000}]));
        h.setSurplus(startSurplusW);
        await h.advance(Math.min(startDelayS, 120) - 1);
        assert.equal(h.physical().allow, 0, 'the start still requires proved stability');
        await h.advance(70);
        assert.equal(h.physical().allow, 1, h.diagnostic());
        assert.equal(h.physical().amps, 6, h.diagnostic());
        assert.ok(h.trace.slice(start).some(row => row.wbW === 0
            && row.batteryW === 1070), 'the battery temporarily yields the 150 W start reserve');
        assert.equal(h.physical().batteryW, 1220, h.diagnostic());
        assert.ok(h.trace.slice(-20).every(row => row.gridW === 0), h.diagnostic());

        h.setSurplus(2400 + minimumW);
        await h.advance(35);
        assert.equal(h.physical().amps, 6, h.diagnostic());
        assert.equal(h.physical().batteryW, 2400, h.diagnostic());

        h.setSurplus(2400 + 7 * stepW);
        await h.advance(40);
        assert.equal(h.physical().amps, 7, h.diagnostic());
        assert.equal(h.physical().batteryW, 2400, h.diagnostic());
        assert.ok(h.trace.slice(-20).every(row => row.wbW === 7 * stepW && row.gridW === 0), h.diagnostic());

        h.setSurplus(startSurplusW);
        await h.advance(35);
        assert.equal(h.physical().wbPowerW, minimumW, h.diagnostic());
        assert.equal(h.physical().batteryW, 1220, h.diagnostic());

        h.own('Plan.BatteryPower_48h_JSON', JSON.stringify([{timestamp, valueW: 0}]));
        h.put(socId, 20);
        await h.advance(40);
        assert.equal(h.value('Devices.Battery.Heads.1.SoC_pct'), 20);
        assert.equal(h.physical().allow, 0, 'the configured minimum SoC keeps full battery priority');
        assert.equal(h.physical().batteryW, 2400, h.diagnostic());
    });
}

async function batteryPvTransferPlant(initialSurplusW = 2400, batteryHeadPollMs = 0) {
    const h = await plant({battery: true, batteryHeadType: 2, split: false, startDelayS: 300,
        minimumRuntimeS: 0, initialSurplusW, batteryDelayMs: 5000, batteryHeadPollMs, dhwDelayMs: 9000,
        nativeConfig: {batteryDispatchMode: 'sunenergy-heads', batteryHead1MaxChargeW: 2400,
            batteryPvPriorityEnabled: true, batteryWallboxHalfStepEnabled: true, wallboxParallelChargingEnabled: true}});
    h.own('Control.TargetGridPower_W', 0);
    h.own('Config.WallboxStartReserve_W', 150);
    h.own('Plan.BatteryTargetSoC_48h_JSON', JSON.stringify([{timestamp: h.now() - 1000, value_pct: 70}]));
    return h;
}

for (const {surplusW, requiredPvChargeW, startCapW, remainderW} of [
    {surplusW: 2430, requiredPvChargeW: 1524, startCapW: 900, remainderW: 1050},
    {surplusW: 3400, requiredPvChargeW: 2400, startCapW: 1870, remainderW: 2020}
]) {
    test(`two minutes of measured battery charging hand off ${surplusW} W of surplus at 6 A`, async () => {
        const h = await batteryPvTransferPlant(surplusW);
        h.own('Plan.BatteryPower_48h_JSON', JSON.stringify([{timestamp: h.now() - 1000,
            valueW: 2400, requiredPvChargeW}]));
        h.own('Config.BatteryDeadband_W', 10);
        await h.advance(125);
        const saturated = h.trace.find(row => row.batteryW >= 2350);
        assert.ok(saturated, h.diagnostic());
        assert.equal(h.physical().allow, 0, 'near-limit charging must be observed for two minutes');
        const readyAt = saturated.at + 120000;
        await h.advance(Math.ceil((readyAt - h.now()) / 1000) + 45);
        const start = h.writes.find(w => w.id === 'goe.allow' && w.val === 1);
        assert.ok(start && start.at >= readyAt && start.at < readyAt + 45000, h.diagnostic());
        assert.ok(h.trace.some(row => row.wbW === 0 && row.batteryW === startCapW),
            'the battery clears the measured start reserve');
        assert.ok(h.trace.some(row => row.at === start.at && row.gridW <= -1380),
            'the output waits for measured surplus');
        assert.equal(h.physical().wbPowerW, 1380, h.diagnostic());
        assert.equal(h.physical().batteryW, remainderW, h.diagnostic());
        assert.equal(h.trace.at(-1).gridW, 0);

        h.own('Plan.BatteryPower_48h_JSON', JSON.stringify([{timestamp: h.now() - 1000,
            valueW: 2400, requiredPvChargeW: 2400}]));
        h.setSurplus(2160);
        await h.advance(50);
        assert.equal(h.physical().wbPowerW, 1380, h.diagnostic());
        assert.equal(h.physical().batteryW, 780, h.diagnostic());
    });
}

test('a five-second SunEnergy head releases the 6 A PV start before the five-minute timer', async () => {
    const h = await batteryPvTransferPlant(3675, 5000);
    h.own('Plan.BatteryPower_48h_JSON', JSON.stringify([{timestamp: h.now() - 1000,
        valueW: 2400, requiredPvChargeW: 1348}]));
    h.own('Config.BatteryDeadband_W', 10);
    const initialTime = h.now();
    await h.advance(40);
    const qualificationUntil = () => JSON.parse(h.value('Control.Wallbox2.AllocationDiagnostics_JSON')).start?.batteryPvQualificationUntil;
    const until = qualificationUntil();
    assert.ok(until > h.now() && until <= initialTime + 150000, 'the waiting car reports the battery observation deadline');
    assert.equal(JSON.parse(h.value('Control.Wallbox0.AllocationDiagnostics_JSON')).start?.batteryPvQualificationUntil, undefined);
    await h.advance(5);
    assert.equal(qualificationUntil(), until, 'polling does not restart the two-minute observation');
    await h.advance(135);
    assert.equal(qualificationUntil(), undefined, 'completed qualification clears independently of the wallbox start timer');

    const saturated = h.trace.find(row => row.batteryW >= 2350);
    const start = h.writes.find(w => w.id === 'goe.allow' && w.val === 1);
    assert.ok(saturated && start, h.diagnostic());
    assert.ok(start.at >= saturated.at + 120000 && start.at < initialTime + 180000, h.diagnostic());
    assert.ok(h.trace.some(row => row.at <= start.at && row.wbW === 0 && row.batteryW === 2145),
        'the battery releases the 1380 W minimum and the 150 W start reserve');
    assert.ok(h.trace.some(row => row.at === start.at && row.gridW <= -1380),
        'the wallbox output sees the measured export before starting');
    assert.ok(h.trace.slice(-10).every(row => row.wbW === 1380 && row.physicalAllow === 1), h.diagnostic());
});

test('a five-second SunEnergy head settles on the PV left by the running wallbox', async () => {
    const h = await batteryPvTransferPlant(2400, 5000);
    h.own('Config.BatteryDeadband_W', 10);
    h.own('Plan.BatteryPower_48h_JSON', JSON.stringify([{timestamp: h.now() - 1000,
        valueW: 2400, requiredPvChargeW: 2400}]));
    await h.advance(180);
    assert.equal(h.physical().batteryW, 2400);
    assert.equal(h.physical().allow, 0);

    // The meter saw 1,076 W export with the head charging at 2,400 W.
    // The test plant supplies the subsequent physical response to each order.
    h.setSurplus(3476);
    await h.advance(110);
    assert.ok(h.trace.slice(-20).every(row => row.wbW === 1380 && row.batteryW === 2096 && row.gridW === 0), h.diagnostic());
    const beforeDrop = h.now();
    h.setSurplus(2850);
    await h.advance(75);
    assert.ok(h.trace.some(row => row.at > beforeDrop && row.at <= beforeDrop + 5000 && row.batteryTargetW < 2096),
        'rising household demand promptly reduces the charge order');
    assert.ok(h.trace.slice(-20).every(row => row.wbW === 1380 && row.batteryW === 1470 && row.gridW === 0), h.diagnostic());
});

test('a completed forecast stage releases the PV reservation while live charging and the wallbox continue', async () => {
    const h = await plant({battery: true, batteryHeadType: 2, batteryHeadMaxSoc: 100, batteryHeadChargeHysteresis: 5,
        startDelayS: 0, minimumRuntimeS: 0, initialSurplusW: 2500, batteryDelayMs: 5000,
        nativeConfig: {batteryDispatchMode: 'sunenergy-heads', batteryPvPriorityEnabled: true,
            batteryWallboxHalfStepEnabled: true, wallboxParallelChargingEnabled: true, dhwControlEnabled: false}});
    const finalStart = h.now() + 180000;
    const soc = h.mapping.DP_BATTERY_SOC;
    const gs = h.config.batterySetpointId;
    h.own('Config.BatteryMaxSoC_pct', 100);
    h.own('Config.BatteryPvFeedbackObservationEnabled', true);
    h.own('Control.TargetGridPower_W', 0);
    h.own('Plan.BatteryTargetSoC_48h_JSON', JSON.stringify([
        {timestamp: finalStart - 900000, value_pct: 90}, {timestamp: finalStart, value_pct: 100}
    ]));
    h.put(soc, 89);
    h.put('DP_WB2_TARGET', 100);
    await h.advance(2);
    assert.ok(h.writes.some(write => write.id === gs && write.val < 0), h.diagnostic());
    assert.equal(h.physical().batteryW, 0, 'the start has yet to be confirmed by the AC measurement');

    h.put(soc, 90);
    h.setSurplus(5000);
    await h.advance(60);
    assert.equal(h.value('Control.BatteryPVReserve_W'), 0);
    assert.ok(h.physical().wbPowerW > 2500, h.diagnostic());
    assert.ok(h.physical().batteryW > 0, h.diagnostic());
    assert.ok(h.value('Control.Targets.Battery_W') <= 5000 - h.physical().wbPowerW, h.diagnostic());

    h.put(soc, 89);
    h.put('DP_WB2_CAR', 1);
    h.own('Plan.Valid', false);
    await h.advance(25);
    assert.equal(h.physical().wbPowerW, 0, h.diagnostic());
    assert.equal(h.value('Control.BatteryPVReserve_W'), 0);
    h.own('Plan.Valid', true);
    await h.advance((finalStart - h.now()) / 1000 - 1);
    assert.equal(h.value('Control.BatteryPVReserve_W'), 0);
    assert.ok(h.physical().batteryW > 0, h.diagnostic());
    await h.advance(2);
    assert.equal(h.value('Control.BatteryPVReserve_W'), 2400);
});

test('SunEnergy live dispatch raises the recorded 10 W request before GP responds without stacking the same export', async () => {
    const h = await plant({battery: true, batteryHeadType: 2, wallbox: false, initialSurplusW: 0,
        nativeConfig: {batteryDispatchMode: 'sunenergy-heads', dhwControlEnabled: false}});
    h.own('Control.TargetGridPower_W', 0);
    h.own('Config.BatteryDeadband_W', 10);
    h.own('Config.BatteryFineStep_W', 600);
    h.own('Config.BatteryPvFeedbackObservationEnabled', true);
    const gsId = h.config.batterySetpointId;
    const rawId = gsId.replace('.control.GS', '.info.rawResponse');
    const driver = {from: 'system.adapter.sunenergyxt500.0'};
    const commands = () => h.writes.filter(write => write.id === gsId).map(write => write.val);
    const frame = (exportW, gs, gp) => {
        const at = h.now() + 1000;
        const raw = {...JSON.parse(h.states.get(rawId).val), GS: gs, GP: gp, timestamp: at};
        return h.replayAt(at, [['DP_GRID_IMPORT', 0], ['DP_GRID_EXPORT', exportW],
            [gsId, gs, driver], [rawId, JSON.stringify(raw), driver]], {output: false});
    };

    await frame(10, 0, 0);
    assert.deepEqual(commands(), [-10]);
    await frame(545, -10, 0);
    assert.equal(h.value('Control.Targets.Battery_W'), 545);
    assert.deepEqual(commands(), [-10, -545]);
    await frame(545, -10, 0);
    assert.equal(h.value('Control.Targets.Battery_W'), 545);
    assert.deepEqual(commands(), [-10, -545], 'an unchanged export must not stack another 545 W');
    await frame(700, -10, 0);
    assert.deepEqual(commands(), [-10, -545, -700]);
    await frame(0, -700, -700);
    assert.equal(h.value('Devices.Battery.OutputUnobservedCommand_W'), 0);
    assert.equal(h.value('Control.Targets.Battery_W'), 700);
});

for (const batteryDispatchMode of ['single-head', 'sunenergy-heads']) {
    test(`a fresh 15 W import with delayed GP trims charging in ${batteryDispatchMode} mode`, async () => {
        for (const oldGp of [0, 17]) {
            const h = await plant({battery: true, batteryHeadType: 2, wallbox: false, initialSurplusW: 0,
                nativeConfig: {batteryDispatchMode, dhwControlEnabled: false}});
            h.own('Control.TargetGridPower_W', 0);
            h.own('Config.BatteryDeadband_W', 10);
            h.own('Config.BatteryFineStep_W', 300);
            const gsId = h.config.batterySetpointId;
            const rawId = gsId.replace('.control.GS', '.info.rawResponse');
            const start = h.now();
            const oldAt = start + 900;
            const driver = {from: 'system.adapter.sunenergyxt500.0', ts: oldAt};
            const frame = (at, gridW, meterAt = at) => {
                const samples = [['DP_GRID_IMPORT', Math.max(0, gridW), {ts: meterAt}],
                    ['DP_GRID_EXPORT', Math.max(0, -gridW), {ts: meterAt}],
                    [gsId, 0, driver], [h.run('CFG.dp.batteryAcPower'), oldGp, driver]];
                if (batteryDispatchMode === 'sunenergy-heads') {
                    const raw = {...JSON.parse(h.states.get(rawId).val), GS: 0, GP: oldGp, timestamp: oldAt};
                    samples.push([rawId, JSON.stringify(raw), driver]);
                }
                return h.replayAt(at, samples, {output: false});
            };
            const commands = () => h.writes.filter(write => write.id === gsId).map(write => write.val);

            await frame(start + 1000, -210 - oldGp);
            assert.deepEqual(commands(), [-210]);
            await frame(start + 4000, 15.4);
            assert.equal(h.value('Control.Targets.Battery_W'), 195);
            assert.deepEqual(commands(), [-210, -195]);

            await frame(start + 5000, 15.4, start + 4000);
            assert.equal(h.value('Control.Targets.Battery_W'), 195, 'the same SMA sample cannot trim twice');
            assert.deepEqual(commands(), [-210, -195]);
        }
    });

    test(`small grid import trims an unconfirmed charge to the 10 W limit in ${batteryDispatchMode} mode`, async () => {
        const h = await plant({battery: true, batteryHeadType: 2, batteryHeadMaxSoc: 100, wallbox: false,
            initialSurplusW: 0, nativeConfig: {batteryDispatchMode, batteryPvPriorityEnabled: true,
                batteryWallboxHalfStepEnabled: true, wallboxParallelChargingEnabled: true, dhwControlEnabled: false}});
        h.own('Control.TargetGridPower_W', 0);
        h.own('Config.BatteryDeadband_W', 10);
        h.own('Config.BatteryMaxSoC_pct', 100);
        h.own('Config.BatteryPvFeedbackObservationEnabled', true);
        h.own('Plan.BatteryTargetSoC_48h_JSON', JSON.stringify([{timestamp: h.now() - 1000, value_pct: 100}]));
        const socId = batteryDispatchMode === 'single-head' ? h.run('CFG.dp.batterySoc') : h.mapping.DP_BATTERY_SOC;
        h.put(socId, 100);
        await h.advance(2);
        assert.equal(JSON.parse(h.value('Control.BatteryPVReachedTarget_JSON')).target, 100);
        h.put(socId, 60);
        const start = h.now();
        const frame = (elapsed, gridW, meterAt = start + elapsed) => h.replayAt(start + elapsed, [
            ['DP_GRID_IMPORT', Math.max(0, gridW), {ts: meterAt}],
            ['DP_GRID_EXPORT', Math.max(0, -gridW), {ts: meterAt}]
        ], {output: false});
        const commands = () => h.writes.filter(write => write.id === h.config.batterySetpointId).map(write => write.val);

        await frame(1000, -11);
        assert.deepEqual(commands(), [-11]);
        assert.equal(h.physical().batteryW, 0, 'GP still reads zero when the small import arrives');

        await frame(2000, 1.1);
        assert.equal(h.value('Control.Targets.Battery_W'), 10);
        assert.deepEqual(commands(), [-11, -10]);
        assert.equal(h.value('Devices.Battery.OutputReservedCharge_W'), 11);

        await frame(3000, 1.1, start + 2000);
        assert.equal(h.value('Control.Targets.Battery_W'), 10, 'a repeated meter sample cannot trim again');
        const beforeStop = commands();
        assert.ok(beforeStop.slice(2).every(val => val === -10), 'the single-head driver may refresh 10 W');

        await frame(4000, 1.1);
        assert.deepEqual(commands(), [...beforeStop, 0], 'the next fresh watt would reduce charge to 9 W');
    });

    for (const {name, previousW, gridW, nextW} of [
        {name: '107 W grid import reverses 25 W charge into 82 W discharge', previousW: 25, gridW: 107, nextW: -82},
        {name: '806 W grid export reverses 705 W discharge into 101 W charge', previousW: -705, gridW: -806, nextW: 101}
    ]) {
        test(`${name} in ${batteryDispatchMode} mode`, async () => {
            const h = await plant({battery: true, batteryHeadType: 2, wallbox: false, initialSurplusW: 0,
                nativeConfig: {batteryDispatchMode, dhwControlEnabled: false}});
            h.own('Control.TargetGridPower_W', 0);
            h.own('Config.BatteryDeadband_W', 10);
            h.own('Config.BatteryFineStep_W', 1000);
            h.put(h.mapping.DP_BATTERY_SOC, 60);
            const gsId = h.config.batterySetpointId;
            const driver = {from: 'system.adapter.sunenergyxt500.0'};
            const commands = () => h.writes.filter(write => write.id === gsId).map(write => write.val);
            const frame = (meterW, gs, gp) => {
                const at = h.now() + 1000;
                const samples = [['DP_GRID_IMPORT', Math.max(0, meterW)], ['DP_GRID_EXPORT', Math.max(0, -meterW)],
                    [gsId, gs, driver], [h.run('CFG.dp.batteryAcPower'), gp, driver]];
                if (batteryDispatchMode === 'sunenergy-heads') {
                    const rawId = gsId.replace('.control.GS', '.info.rawResponse');
                    const raw = {...JSON.parse(h.states.get(rawId).val), GS: gs, GP: gp, timestamp: at};
                    samples.push([rawId, JSON.stringify(raw), driver]);
                }
                return h.replayAt(at, samples, {output: false});
            };

            await frame(-previousW, 0, 0);
            assert.deepEqual(commands(), [-previousW]);
            await frame(0, -previousW, -previousW);
            const before = commands().length;
            await frame(gridW, -previousW, -previousW);
            assert.equal(h.value('Control.Targets.Battery_W'), nextW);
            assert.deepEqual(commands().slice(before), [-nextW]);
            assert.equal(h.value('Devices.Battery.OutputReservedCharge_W'), Math.max(previousW, nextW));
            if (batteryDispatchMode === 'single-head')
                assert.equal(h.run(`checkQueuedElectricalOutput('Battery', ${-nextW}).allowed`), true);

            await frame(gridW, -previousW, -previousW);
            await frame(0, -previousW, -previousW);
            assert.deepEqual(commands().slice(before), [-nextW], 'old feedback cannot undo the direct switch');

            await frame(0, -nextW, -nextW);
            assert.equal(h.value('Control.Targets.Battery_W'), nextW);
            assert.equal(h.value('Devices.Battery.OutputReservedCharge_W'), Math.max(0, nextW));
            assert.ok(commands().slice(before).every(watts => watts === -nextW));
        });
    }

    test(`live battery absorbs 10, 20 and 100 W of CHP export after the daily target in ${batteryDispatchMode} mode`, async () => {
        const h = await plant({battery: true, batteryHeadType: 2, batteryHeadMaxSoc: 100, wallbox: false,
            initialSurplusW: 100, nativeConfig: {batteryDispatchMode, batteryPvPriorityEnabled: true,
                batteryWallboxHalfStepEnabled: true, wallboxParallelChargingEnabled: true,
                bhkwPresent: true, dhwControlEnabled: false}});
        const socId = batteryDispatchMode === 'single-head' ? h.run('CFG.dp.batterySoc') : h.mapping.DP_BATTERY_SOC;
        h.put(h.run('CFG.dp.bhkwPower'), 910);
        h.own('Actual.PV_W', 0);
        h.own('Control.TargetGridPower_W', 0);
        h.own('Config.BatteryDeadband_W', 10);
        h.own('Config.BatteryMaxSoC_pct', 100);
        h.own('Config.BatteryPriceChargingEnabled', false);
        h.own('Plan.BatteryTargetSoC_48h_JSON', JSON.stringify([{timestamp: h.now() - 1000, value_pct: 100}]));
        h.put(socId, 100);
        await h.advance(5);
        const reached = h.value('Control.BatteryPVReachedTarget_JSON');
        assert.equal(JSON.parse(reached).target, 100);
        assert.equal(h.physical().batteryW, 0, 'the configured maximum SoC blocks charging');

        h.put(socId, 61);
        h.setSurplus(9);
        await h.advance(8);
        assert.equal(h.physical().batteryW, 0, 'an export smaller than the configured deadband stays idle');

        for (const watts of [10, 20, 100]) {
            h.own('Config.BatteryMaxCharge_W', watts === 10 ? 10 : 2400);
            h.setSurplus(watts);
            await h.advance(15);
            assert.equal(h.value('Control.Targets.Battery_W'), watts);
            assert.ok(h.writes.some(w => w.id === h.config.batterySetpointId && w.val === -watts));
            assert.equal(h.physical().batteryW, watts, h.diagnostic());
            assert.equal(h.value('Control.ActualGridPower_W'), 0);
            assert.equal(h.value('Control.BatteryPVReserve_W'), 0);
            assert.equal(h.value('Control.BatteryPVReachedTarget_JSON'), reached);
            if (batteryDispatchMode === 'single-head')
                assert.equal(h.run(`checkQueuedElectricalOutput('Battery', ${-watts}).allowed`), true);
        }

        h.setSurplus(0);
        await h.advance(12);
        assert.equal(h.value('Control.Targets.Battery_W'), 0);
        assert.equal(h.physical().batteryW, 0, 'the fine controller gives up its charge when export disappears');
    });
}

test('two minutes at 2350 W qualify a later export for immediate transfer without starting at zero export', async () => {
    const h = await batteryPvTransferPlant(2350);
    h.own('Config.BatteryDeadband_W', 10);
    h.own('Plan.BatteryPower_48h_JSON', JSON.stringify([{timestamp: h.now() - 1000,
        valueW: 2400, requiredPvChargeW: 2400}]));
    await h.advance(170);
    assert.equal(h.physical().batteryW, 2350, h.diagnostic());
    assert.equal(h.physical().allow, 0, 'the battery can absorb all the surplus');
    const at = h.now();
    h.setSurplus(2430);
    await h.advance(45);
    const start = h.writes.find(w => w.id === 'goe.allow' && w.val === 1);
    assert.ok(start && start.at > at && start.at < at + 45000, h.diagnostic());
    assert.equal(h.physical().batteryW, 1050, h.diagnostic());
});

test('export and a battery setpoint cannot qualify a handoff without measured battery charging', async () => {
    const h = await batteryPvTransferPlant(2430);
    h.own('Plan.BatteryPower_48h_JSON', JSON.stringify([{timestamp: h.now() - 1000,
        valueW: 2400, requiredPvChargeW: 2400}]));
    h.setBatteryResponse(false);
    await h.advance(170);
    assert.equal(h.physical().batteryW, 0);
    assert.ok(h.writes.some(w => w.id === h.config.batterySetpointId && w.val < 0));
    assert.ok(h.writes.every(w => w.id !== 'goe.allow' || w.val === 0));
});

test('measured battery PV qualifies the 2600 W handoff without a second timer or optional heat', async () => {
    const h = await batteryPvTransferPlant();
    await h.advance(170);
    assert.equal(h.physical().batteryW, 2400);
    assert.equal(h.physical().allow, 0, '2400 W alone causes no export');
    const at = h.now();
    h.setSurplus(2600);
    await h.advance(55);
    const start = h.writes.find(w => w.id === 'goe.allow' && w.val === 1);
    assert.ok(start && start.at <= at + 45000, h.diagnostic());
    assert.ok(h.trace.some(row => row.at === start.at && row.gridW <= -1380), 'the meter must prove the power before ON');
    assert.ok(h.trace.some(row => row.at > at && row.wbW === 0 && row.batteryW === 1070));
    assert.ok(h.trace.filter(row => row.at >= at).every(row => row.heaterW === 0 && row.heaterTargetW === 0));
    assert.equal(h.physical().wbPowerW, 1380);
    assert.equal(h.physical().batteryW, 1220);
    assert.equal(h.trace.at(-1).gridW, 0);
});

test('a short good PV interval, a measured dip, and missing battery feedback cannot lend the wallbox a full timer', async () => {
    const h = await batteryPvTransferPlant();
    await h.advance(365);
    h.setSurplus(2100);
    await h.advance(12);
    h.setSurplus(2600);
    await h.advance(130);
    assert.equal(h.physical().allow, 0, 'the physical PV dip revoked prior battery evidence');
    h.setBatteryHeartbeat(false);
    await h.advance(20);
    assert.equal(h.physical().allow, 0, 'an offline head cannot supply a qualified start');
    h.setBatteryHeartbeat(true);
    await h.advance(80);
    assert.equal(h.physical().allow, 0, 'a telemetry interruption cannot complete an old qualification');
    await h.advance(270);
    assert.equal(h.physical().wbPowerW, 1380, h.diagnostic());
});

test('an initial 2600 W handoff waits for the measured heater reduction and keeps the qualified start', async () => {
    const h = await batteryPvTransferPlant();
    // Reproduce the optional heater being on when battery/vehicle priority is
    // enabled. The AC THOR's command changes before its electrical response.
    h.config.batteryPvPriorityEnabled = false;
    h.put('DP_WB2_ALLOW', false);
    h.setSurplus(4000);
    await h.advance(350);
    assert.ok(h.physical().heaterW > 1000, h.diagnostic());
    h.config.batteryPvPriorityEnabled = true;
    h.put('DP_WB2_ALLOW', true);
    h.setSurplus(2600);
    const at = h.now();
    await h.advance(340);
    const start = h.writes.find(w => w.id === 'goe.allow' && w.val === 1);
    assert.ok(start && start.at >= at + 120000 && start.at < at + 300000, h.diagnostic());
    assert.ok(h.trace.some(row => row.at === start.at && row.heaterW === 0 && row.gridW <= -1380));
    assert.equal(h.physical().batteryW, 1220);
    assert.equal(h.physical().heaterW, 0);
});

test('an expired start for a non-responsive car restores battery priority', async () => {
    const h = await batteryPvTransferPlant();
    h.setWallboxPowerAcceptance(false);
    await h.advance(365);
    const at = h.now();
    h.setSurplus(2600);
    await h.advance(135);
    const start = h.writes.find(w => w.id === 'goe.allow' && w.val === 1);
    const stop = h.writes.find(w => w.id === 'goe.allow' && w.val === 0 && w.at > start?.at);
    assert.ok(start && stop && stop.at <= at + 47000, h.diagnostic());
    assert.equal(h.physical().allow, 0);
    assert.equal(h.physical().batteryW, 2400);
    assert.equal(h.value('Control.Targets.Wallbox2_A'), 0);
});

async function miiReadinessPlant({minimumSoc = 70, soc = 49, minimumRuntimeS = 0} = {}) {
    const h = await plant({mii: true, wallbox: false, split: false, startDelayS: 0, minimumRuntimeS,
        initialSurplusW: -350, nativeConfig: {wallboxParallelChargingEnabled: true,
            wallboxMinimumSchedule: 'departure', wb0MinimumSocByDepartureEnabled: true, wb0DeadlineEnabled: true,
            dhwControlEnabled: false}});
    h.own('Devices.MyPV_DHW.ControlEnabled', false);
    h.run("CFG.dp.dynamicEnergyPriceEnabled=''; CFG.dp.dynamicGridFeeEnabled=''");
    h.own('Config.DynamicEnergyPriceEnabled', false);
    h.own('Config.DynamicGridFeeEnabled', false);
    h.own('Config.FixedEnergyComponent_ct_kWh', 30);
    h.own('Config.FixedGridFee_ct_kWh', 0);
    h.own('Config.Wallbox0PriceChargingEnabled', true);
    h.own('Config.Wallbox0PriceMax_ct_kWh', 12);
    h.own('Vehicles.Wallbox0.MobilityReserve_pct', 30);
    h.own('Vehicles.Wallbox0.DepartureTime', '23:30');
    h.put('DP_WB0_MIN_SOC', minimumSoc);
    h.put('DP_WB0_SOC', soc);
    h.run('updateVehicles()');
    const sessionId = h.value('Vehicles.Wallbox0.PriceSessionId');
    const departureAt = h.value('Vehicles.Wallbox0.DepartureTimestamp');
    const timestamp = h.now() - 1000;
    const readyBy = {reservePct: 30, minimumSocPct: minimumSoc, departureAt, sessionId, confirmBy: departureAt};
    return {h, timestamp, readyBy};
}

test('Mii readiness waits for price permission, stops at minimum, and falls back to immediate charging', async () => {
    const {h, timestamp, readyBy} = await miiReadinessPlant();
    h.own('Config.WallboxStartDelay_s', 300);
    h.own('Plan.Wallbox0_48h_JSON', JSON.stringify([{timestamp, valueW: 0, phases: 1, readyBy}]));
    await h.advance(28);
    assert.equal(h.value('Vehicles.Wallbox0.MustCharge'), false, h.diagnostic());
    assert.equal(h.trace.at(-1).miiW, 0, h.diagnostic());

    h.put('DP_WB0_SOC', 25);
    await h.advance(25);
    assert.equal(h.value('Vehicles.Wallbox0.MustCharge'), true, h.diagnostic());
    assert.equal(h.trace.at(-1).miiW, 2300, 'the Mii uses its 10 A step below the mobility reserve');
    h.put('DP_WB0_SOC', 49);
    await h.advance(20);
    assert.equal(h.value('Vehicles.Wallbox0.MustCharge'), false, h.diagnostic());
    assert.equal(h.trace.at(-1).miiW, 0, h.diagnostic());

    h.own('Config.FixedEnergyComponent_ct_kWh', 20);
    h.own('Plan.Wallbox0_48h_JSON', JSON.stringify([{timestamp, valueW: 1380, phases: 1, readyBy,
        readinessPurchase: true, priceOptimized: true, priceLimitCt: 20, gridChargeW: 1380, priceSessionId: readyBy.sessionId,
        priceChargeUntil: h.now() + 240000}]));
    await h.advance(35);
    assert.equal(h.trace.at(-1).miiW, 1380, h.diagnostic());

    h.put('DP_WB0_SOC', 70);
    await h.advance(20);
    assert.equal(h.trace.at(-1).miiW, 0, h.diagnostic());

    h.put('DP_WB0_SOC', 49);
    h.own('Vehicles.Wallbox0.DepartureTime', '');
    await h.advance(35);
    assert.equal(h.value('Vehicles.Wallbox0.MustCharge'), true, h.diagnostic());
    assert.equal(h.trace.at(-1).miiW, 1380, h.diagnostic());
});

test('Mii stops a readiness grid charge when metered energy reaches minimum and the app SoC stays constant', async () => {
    const {h, timestamp, readyBy} = await miiReadinessPlant({minimumSoc: 53, soc: 52.9, minimumRuntimeS: 600});
    h.own('Config.Wallbox0VehicleCapacity_kWh', 32.3);
    h.own('Config.VehicleChargingEfficiency_pct', 90);
    h.own('Config.FixedEnergyComponent_ct_kWh', 20);
    h.own('Plan.Wallbox0_48h_JSON', JSON.stringify([{timestamp, valueW: 1380, phases: 1, readyBy,
        readinessPurchase: true, priceOptimized: true, priceLimitCt: 20, gridChargeW: 1380,
        priceSessionId: readyBy.sessionId, priceDepartureAt: readyBy.departureAt,
        priceChargeUntil: h.now() + 240000}]));
    await h.advance(35);
    assert.equal(h.trace.at(-1).miiW, 1380, h.diagnostic());
    await h.advance(115);
    assert.equal(h.value('Vehicles.Wallbox0.SoC_pct'), 52.9);
    assert.ok(h.run('vehicleState(0).readinessSocPct >= 53'), h.diagnostic());
    assert.equal(h.run('priceChargingAuthorization("Wallbox0").allowed'), false);
    assert.equal(h.trace.at(-1).miiW, 0, h.diagnostic());
    h.own('Plan.Valid', false);
    await h.advance(20);
    assert.equal(h.value('Vehicles.Wallbox0.MustCharge'), false);
    assert.equal(h.trace.at(-1).miiW, 0, h.diagnostic());
});

test('an edited departure rejects the previous optional grid window before a new vehicle state is published', async () => {
    const {h, timestamp, readyBy} = await miiReadinessPlant();
    h.own('Config.FixedEnergyComponent_ct_kWh', 10);
    h.own('Plan.Wallbox0_48h_JSON', JSON.stringify([{timestamp, valueW: 1380, phases: 1, readyBy,
        priceOptimized: true, priceLimitCt: 10, gridChargeW: 1380, priceSessionId: readyBy.sessionId,
        priceDepartureAt: readyBy.departureAt, priceChargeUntil: h.now() + 240000}]));
    assert.equal(h.run('priceChargingAuthorization("Wallbox0").allowed'), true);
    h.own('Vehicles.Wallbox0.DepartureTime', '23:45');
    assert.equal(h.value('Vehicles.Wallbox0.DepartureTimestamp'), readyBy.departureAt);
    assert.equal(h.run('priceChargingAuthorization("Wallbox0").allowed'), false);
    h.run('updateVehicles()');
    const departureAt = h.value('Vehicles.Wallbox0.DepartureTimestamp');
    assert.notEqual(departureAt, readyBy.departureAt);
    assert.equal(h.value('Vehicles.Wallbox0.PriceDeadlineTimestamp'), departureAt);
    assert.equal(h.value('Vehicles.Wallbox0.PriceSessionId'), readyBy.sessionId);
    h.run(`
        historyReady = true;
        buildForecast = () => {
            const start = Math.floor(Date.now() / 900000) * 900000;
            const pv = Array.from({length: 96}, (_, index) => ({timestamp: start + index * 900000, valueW: 0}));
            const house = pv.map(slot => ({...slot, valueW: 350}));
            const total = pv.map((slot, index) => ({timestamp: slot.timestamp, value_ct_kWh: index < 8 ? 35 : 10}));
            buildDevicePlan({pv, house, prices: {total}});
        };
        requestForecastRebuild();
    `);
    const newPlan = JSON.parse(h.value('Plan.Wallbox0_48h_JSON'));
    assert.equal(newPlan[0].readyBy?.departureAt, departureAt, 'publish the new plan before an output tick');
    assert.equal(newPlan[0].gridChargeW, 0);
    await h.advance(30);
    assert.equal(h.value('Vehicles.Wallbox0.MustCharge'), false, h.diagnostic());
    assert.equal(h.trace.at(-1).miiW, 0, h.diagnostic());
});

test('closed loop raises Mii from 6 to 9 A on grid while preferred EQE keeps charging', async () => {
    const h = await plant({mii: true, split: false, startDelayS: 0, initialSurplusW: -350,
        nativeConfig: {wallboxParallelChargingEnabled: true, wallboxPrioritySource: 'internal',
            wallboxPriority: 2, wb0DeadlineEnabled: true, wb0TaperEnabled: true, dhwControlEnabled: false}});
    h.own('Devices.MyPV_DHW.ControlEnabled', false);
    h.own('Config.Wallbox0VehicleCapacity_kWh', 32.3);
    h.put('DP_WB0_SOC', 56.3); h.put('DP_WB0_MIN_SOC', 100); h.put('DP_WB0_TARGET', 100);
    h.put('DP_WB2_MIN_SOC', 80);
    await h.advance(55);
    assert.equal(h.physical().miiAmps, 6, h.diagnostic());
    h.own('Vehicles.Wallbox0.DepartureTime', new Date(h.now() + (8 * 60 + 5) * 60000).toTimeString().slice(0, 5));
    await h.advance(120);
    assert.equal(h.physical().miiAllow, 1, h.diagnostic());
    assert.equal(h.physical().miiAmps, 9, h.diagnostic());
    assert.equal(h.physical().allow, 1, h.diagnostic());
    assert.equal(h.physical().amps, 6, h.diagnostic());
    h.own('Vehicles.Wallbox0.DepartureTime', '');
    await h.advance(50);
    assert.equal(h.physical().miiAmps, 6, h.diagnostic());
});

test('a price schedule that no longer covers the observed minimum restores departure charging', async () => {
    const {h, timestamp, readyBy} = await miiReadinessPlant();
    Object.assign(readyBy, {until: timestamp + 900000, plannedW: 0, futureAcKWh: 20});
    const plan = () => h.own('Plan.Wallbox0_48h_JSON', JSON.stringify([{timestamp, valueW: 0, phases: 1, readyBy}]));
    plan(); await h.advance(20);
    assert.equal(h.value('Vehicles.Wallbox0.MustCharge'), false, h.diagnostic());
    readyBy.futureAcKWh = 0.5;
    plan(); await h.advance(25);
    assert.equal(h.value('Vehicles.Wallbox0.MustCharge'), true, h.diagnostic());
    assert.ok(h.trace.at(-1).miiW >= 1380, h.diagnostic());
});

test('an earned departure PV pause survives a lost forecast and releases an earlier edited departure', async () => {
    const h = await plant({wallbox: true, startDelayS: 0, minimumRuntimeS: 120, split: false,
        initialSurplusW: -350, nativeConfig: {wb2DeadlineEnabled: true, wb2CommissioningMaxA: 20,
            wallboxParallelChargingEnabled: true, dhwControlEnabled: false}});
    h.own('Devices.MyPV_DHW.Present', false);
    h.own('Devices.Wallbox0.Present', false);
    h.own('Devices.MyPV_DHW.ControlEnabled', false);
    h.own('Config.Wallbox2VehicleCapacity_kWh', 90.6);
    h.own('Config.Wallbox2PriceChargingEnabled', false);
    h.put('DP_WB2_MIN_SOC', 90);
    h.put('DP_WB2_TARGET', 90);
    h.put('DP_WB2_SOC', 86.5);
    const start = Math.floor(h.now() / 900000) * 900000;
    const departure = start + 21 * 900000;
    h.own('Vehicles.Wallbox2.DepartureTime', new Date(departure).toTimeString().slice(0, 5));
    const slots = Array.from({length: 24}, (_, i) => ({timestamp: start + i * 900000}));
    h.engineContext.departureData = {pv: slots.map((s, i) => ({...s, valueW: i < 12 ? 0 : 2840})),
        house: slots.map(s => ({...s, valueW: 1000})), prices: {total: slots.map(s => ({...s, value_ct_kWh: 30}))}};
    h.run('historyReady = true; buildDevicePlan(departureData); updateVehicles()');
    const proof = JSON.parse(h.value('Plan.Wallbox2_48h_JSON'))[0].departurePv;
    assert.ok(proof && proof.reservePct > 86.5 && proof.reservePct < 90);
    await h.advance(35);
    assert.ok(h.trace.at(-1).wbW >= 1380, h.diagnostic());
    h.put('DP_WB2_SOC', proof.reservePct + 0.1);
    await h.advance(20);
    assert.equal(h.value('Vehicles.Wallbox2.MustCharge'), false, h.diagnostic());
    assert.equal(h.trace.at(-1).wbW, 0, h.diagnostic());
    h.run('departureData.pv.forEach(p => { p.valueW = 0; }); buildDevicePlan(departureData); updateVehicles()');
    const backup = JSON.parse(h.value('Plan.Wallbox2_48h_JSON'))[0].departurePv;
    assert.ok(backup.backupUntil > backup.releaseAt && backup.releaseAt > h.now());
    await h.advance(30);
    assert.equal(h.value('Vehicles.Wallbox2.MustCharge'), false, h.diagnostic());
    assert.equal(h.physical().wbPowerW, 0, h.diagnostic());
    h.setSurplus(6000);
    await h.advance(35);
    assert.equal(h.value('Vehicles.Wallbox2.MustCharge'), false);
    assert.ok(h.physical().wbPowerW >= 1380, h.diagnostic());
    h.setSurplus(-350);
    h.own('Vehicles.Wallbox2.DepartureTime', new Date(start + 900000).toTimeString().slice(0, 5));
    await h.advance(30);
    assert.equal(h.value('Vehicles.Wallbox2.MustCharge'), true, h.diagnostic());
    assert.ok(h.trace.at(-1).wbW >= 1380, h.diagnostic());
});

async function eqvDeparturePlant({initialTime, initialSurplusW, soc, count}) {
    const h = await plant({initialTime, initialSurplusW, wallboxIndex: 1, mii: true, startDelayS: 0,
        split: false, nativeConfig: {wallboxMinimumSchedule: 'departure', wb1DeadlineEnabled: true, wb1MinimumSocByDepartureEnabled: true,
            wallboxParallelChargingEnabled: true, dhwControlEnabled: false}});
    h.own('Devices.MyPV_DHW.Present', false);
    h.own('Config.WallboxParallelChargingEnabled', true);
    h.put('DP_WB_PRIORITY', 1);
    h.put('DP_WB0_MIN_SOC', 50); h.put('DP_WB0_SOC', 42);
    h.put('DP_WB1_MIN_SOC', 70); h.put('DP_WB1_TARGET', 90); h.put('DP_WB1_SOC', soc);
    h.own('Config.Wallbox1VehicleCapacity_kWh', 90);
    h.own('Config.Wallbox1PriceChargingEnabled', false);
    h.own('Vehicles.Wallbox1.MobilityReserve_pct', 20);
    h.own('Vehicles.Wallbox1.DepartureTime', '07:00');
    const rebuild = () => {
        const first = Math.floor(h.now() / 900000) * 900000;
        const slots = Array.from({length: count}, (_, i) => ({timestamp: first + i * 900000}));
        h.engineContext.departureData = {pv: slots.map(s => ({...s, valueW: 0})),
            house: slots.map(s => ({...s, valueW: 900})), prices: {total: slots.map(s => ({...s, value_ct_kWh: 30}))}};
        h.run('historyReady = true; buildDevicePlan(departureData); updateVehicles()');
        return JSON.parse(h.value('Plan.Wallbox1_48h_JSON'))[0].departurePv;
    };
    return {h, rebuild};
}

test('the untimed car charges first and a price-disabled EQV starts its booked minimum without another plan', async () => {
    const start = new Date(2026, 10, 26, 5, 0).getTime();
    const {h, rebuild} = await eqvDeparturePlant({initialTime: start + 14 * 60000, initialSurplusW: -350,
        soc: 68.5, count: 10});
    assert.equal(rebuild()?.releaseAt, start + 900000);
    await h.advance(45);
    assert.equal(h.value('Vehicles.Wallbox1.MustCharge'), false);
    assert.equal(h.physical().wbPowerW, 0, h.diagnostic());
    assert.ok(h.physical().miiPowerW >= 1380, h.diagnostic());
    await h.advance(45);
    assert.equal(h.value('Vehicles.Wallbox1.MustCharge'), true);
    assert.ok(h.physical().wbPowerW >= 1380, h.diagnostic());
    h.put('DP_WB1_SOC', 69.7);
    assert.equal(rebuild()?.releaseAt, start + 900000, 'progress on the booked grid charge must not re-arm a later pause');
    await h.advance(25);
    assert.ok(h.physical().wbPowerW >= 1380, h.diagnostic());
    h.put('DP_WB1_SOC', 70);
    await h.advance(25);
    assert.equal(h.physical().wbPowerW, 0, h.diagnostic());
    assert.ok(h.physical().miiPowerW >= 1380, h.diagnostic());
});

test('the booked EQV yields limited measured PV to the untimed car and can share the remaining surplus', async () => {
    const {h, rebuild} = await eqvDeparturePlant({initialTime: new Date(2026, 10, 26, 9, 15).getTime(),
        initialSurplusW: 3000, soc: 60.3, count: 92});
    assert.equal(rebuild()?.minimumByDeparture, true);
    await h.advance(65);
    assert.equal(h.value('Control.SelectedWallbox'), 0);
    assert.ok(h.physical().miiPowerW > 1380 && h.physical().wbPowerW === 0, h.diagnostic());
    h.setSurplus(8000);
    await h.advance(75);
    assert.ok(h.physical().miiPowerW >= 1380 && h.physical().wbPowerW >= 1380, h.diagnostic());
    assert.ok(h.physical().miiPowerW + h.physical().wbPowerW <= 8000);
    assert.equal(h.value('Vehicles.Wallbox1.MustCharge'), false);
});

test('the wallbox resumes charging at the certified grid slot when sunlight does not arrive', async () => {
    const start = Date.UTC(2026, 10, 22, 7);
    const h = await plant({initialTime: start + 14 * 60000, wallbox: true, startDelayS: 0, split: false,
        initialSurplusW: -350, nativeConfig: {wb2DeadlineEnabled: true, wb2CommissioningMaxA: 20,
            wallboxParallelChargingEnabled: true, dhwControlEnabled: false}});
    h.own('Devices.MyPV_DHW.Present', false);
    h.own('Devices.Wallbox0.Present', false);
    h.put('DP_WB2_MIN_SOC', 90); h.put('DP_WB2_TARGET', 90); h.put('DP_WB2_SOC', 88.5);
    h.own('Config.Wallbox2VehicleCapacity_kWh', 90.6);
    h.own('Vehicles.Wallbox2.DepartureTime', new Date(start + 8 * 900000).toTimeString().slice(0, 5));
    const slots = Array.from({length: 10}, (_, i) => ({timestamp: start + i * 900000}));
    h.engineContext.departureData = {pv: slots.map((s, i) => ({...s, valueW: i < 4 ? 0 : 5200})),
        house: slots.map(s => ({...s, valueW: 1000})), prices: {total: slots.map(s => ({...s, value_ct_kWh: 30}))}};
    h.run('historyReady = true; buildDevicePlan(departureData); updateVehicles()');
    h.run('departureData.pv.forEach(p => { p.valueW = 0; }); buildDevicePlan(departureData); updateVehicles()');
    const fallback = JSON.parse(h.value('Plan.Wallbox2_48h_JSON'))[0].departurePv;
    assert.equal(fallback?.releaseAt, start + 900000);
    await h.advance(56);
    assert.equal(h.physical().wbPowerW, 0, h.diagnostic());
    assert.equal(h.value('Vehicles.Wallbox2.MustCharge'), false);
    await h.advance(35);
    assert.equal(h.value('Vehicles.Wallbox2.MustCharge'), true);
    assert.ok(h.physical().wbPowerW >= 1380, h.diagnostic());
});

for (const wb of [0, 1]) {
    test(`summer 80% ceiling starts WB${wb} on measured PV and protects the forecast night reserve`, async () => {
        const h = wb === 0 ? await daytimeMiiStoragePlant() : await daytimeEqvStoragePlant({startDelayS: 10, soc: 80});
        h.put(h.mapping.DP_BATTERY_SOC, 80);
        const timestamp = h.now();
        h.own('Plan.BatteryForecastValid', true);
        h.own('Plan.BatteryStage_48h_JSON', JSON.stringify([{timestamp, stage: 'LATE_100', target_pct: 80,
            operatingWindow: {offsetPct: 20, ceilingPct: 80, supportFloorPct: 73}}]));
        h.own('Plan.BatteryTargetSoC_48h_JSON', JSON.stringify([{timestamp, value_pct: 80}]));
        await h.advance(65);
        assert.equal(wb === 0 ? h.physical().miiAllow : h.physical().allow, 1, h.diagnostic());
        assert.ok(h.physical().batteryW < 0, h.diagnostic());
        h.put(h.mapping.DP_BATTERY_SOC, 73);
        await h.advance(22);
        assert.equal(wb === 0 ? h.physical().miiAllow : h.physical().allow, 0, h.diagnostic());
        assert.ok(h.physical().batteryW >= 0);
    });
}

test('real output checks apply the morning ceiling and close the late PV exception after a measured full charge', async () => {
    const h = await daytimeMiiStoragePlant();
    const timestamp = h.now();
    h.own('Plan.BatteryForecastValid', true);
    const stage = {timestamp, target_pct: 50, operatingWindow: {offsetPct: 20, ceilingPct: 80, supportFloorPct: 64}};
    const install = () => h.own('Plan.BatteryStage_48h_JSON', JSON.stringify([stage]));
    install();
    h.put(h.mapping.DP_BATTERY_SOC, 60);
    await h.advance(1);
    assert.equal(h.run('batteryRegulationState().canCharge'), false);
    stage.target_pct = 100;
    stage.operatingWindow.calibrationStart = timestamp;
    install();
    assert.equal(h.run('batteryRegulationState().maxSoc'), 100);
    h.own('Devices.Battery.LastFullChargeAt', h.now());
    assert.equal(h.run('batteryRegulationState().maxSoc'), 80);
    h.own('Plan.Valid', false);
    assert.equal(h.run('batteryWallboxFloor(DAYTIME_STORAGE_MIN_SOC)'), 90);
});

function lowGridTariff(h, until = '06:00') {
    const year = Number(new Intl.DateTimeFormat('en', {timeZone: 'Europe/Berlin', year: 'numeric'}).format(h.now()));
    Object.assign(h.config, {gridFeeSource: 'schedule', gridTariffYear: year, gridTariffBasis: 'gross',
        gridTariffLowCt: 0, gridTariffStandardCt: 8, gridTariffHighCt: 16,
        gridTariffRules: [1, 2, 3, 4].flatMap(quarter => [
            {quarter, from: '00:00', to: until, level: 'low'},
            {quarter, from: until, to: '24:00', level: 'standard'}])});
    h.run("CFG.dp.dynamicGridFeeEnabled=''");
    h.own('Config.DynamicGridFeeEnabled', true);
    h.own('Config.BatteryLowTariffDischargeBlockEnabled', true);
}

for (const mode of ['single-head', 'sunenergy-heads'])
    test(`Modul 3 blocks discharge after the price goal and across an idle low quarter (${mode})`, async () => {
        const h = await plant({battery: true, wallbox: false, initialSurplusW: -1800,
            initialTime: Date.parse('2026-11-28T05:58:00+01:00'), nativeConfig: {batteryDispatchMode: mode}});
        h.own('Control.TargetGridPower_W', 0);
        armPricePlans(h, {wallboxW: 0, floor: 20});
        lowGridTariff(h);
        await h.advance(38);
        assert.ok(h.physical().batteryW > 0, h.diagnostic());
        h.own('Config.BatteryPriceMaxSoC_pct', 35);
        await h.advance(25);
        assert.equal(h.physical().batteryW, 0, h.diagnostic());
        h.own('Config.BatteryPriceChargingEnabled', false);
        assert.equal(h.run('batteryPriceDischargeFloor()'), 100);
        assert.equal(h.run("checkQueuedElectricalOutput('Battery', 500).allowed"), false);
        await h.advance(52);
        assert.equal(h.physical().batteryW, 0);
        assert.ok(h.trace.every(row => row.batteryW >= 0));
        await h.advance(45);
        assert.ok(h.physical().batteryW < 0, h.diagnostic());
    });

for (const mode of ['single-head', 'sunenergy-heads'])
    test(`forecast grid charging shares low tariff with a confirmed mandatory EV (${mode})`, async () => {
        const h = await plant({battery: true, startDelayS: 0, minimumRuntimeS: 0, split: false,
            initialTime: Date.parse('2026-11-28T04:00:00+01:00'), initialSurplusW: -500,
            nativeConfig: {batteryDispatchMode: mode, dhwControlEnabled: false, wb2CommissioningMaxA: 6}});
        h.own('Devices.MyPV_DHW.ControlEnabled', false);
        h.own('Control.TargetGridPower_W', 0);
        h.put('DP_WB2_SOC', 10);
        armPricePlans(h, {wallboxW: 0, floor: 20});
        lowGridTariff(h);
        await h.advance(90);
        assert.equal(h.physical().allow, 1, h.diagnostic());
        assert.equal(h.physical().wbPowerW, 1380);
        assert.equal(h.value('Control.BatteryPriceGridCharge_W'), 1200, h.diagnostic());
        assert.ok(h.physical().batteryW > 0, h.diagnostic());
        assert.ok(h.trace.every(row => row.batteryW === 0 || row.wbW > 0), 'EV starts first');
        h.run("CFG.dp.lpcState='lpc.state';CFG.dp.lpcLimit='lpc.limit'");
        h.put('lpc.state', 'limited'); h.put('lpc.limit', 1400);
        assert.equal(h.run("checkQueuedElectricalOutput('Battery', -1200).allowed"), false);
        await h.advance(12);
        assert.ok(h.value('Control.Targets.Battery_W') <= 20, h.diagnostic());
        h.own('Config.BatteryPriceChargingEnabled', false);
        await h.advance(12);
        assert.equal(h.physical().batteryW, 0, h.diagnostic());
        assert.equal(h.physical().allow, 1);
    });

test('low discharge protection requires a valid current Modul 3 schedule and is independent of the total price', async () => {
    const h = await plant({initialTime: Date.parse('2026-11-28T04:00:00+01:00'), battery: true});
    lowGridTariff(h);
    h.own('Config.DynamicEnergyPriceEnabled', true);
    h.own('Plan.Valid', false);
    assert.equal(h.run('batteryPriceDischargeFloor()'), 100);
    h.own('Config.BatteryLowTariffDischargeBlockEnabled', false);
    assert.ok(h.run('batteryPriceDischargeFloor()') < 100, 'can switch off between plan rebuilds');
    h.own('Config.BatteryLowTariffDischargeBlockEnabled', true);
    h.own('Config.DynamicGridFeeEnabled', false);
    assert.ok(h.run('batteryPriceDischargeFloor()') < 100);
    h.own('Config.DynamicGridFeeEnabled', true);
    h.config.gridFeeSource = 'external';
    assert.ok(h.run('batteryPriceDischargeFloor()') < 100);
    h.config.gridFeeSource = 'schedule';
    assert.equal(h.run("batteryLowTariffActive(Date.parse('2027-01-01T01:00:00+01:00'))"), false);
    h.config.gridTariffRules.pop();
    await h.advance(2);
    assert.ok(h.run('batteryPriceDischargeFloor()') < 100);
});
