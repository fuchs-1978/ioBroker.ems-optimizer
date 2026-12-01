'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {plant} = require('./control-plant');

test('fixed Mii without psm reaches a measured 6-to-7 A PV step through the real allocator and output', async () => {
    const h = await plant({mii:true,wallbox:false,split:false,initialSurplusW:1380,
        startDelayS:5,minimumRuntimeS:0,nativeConfig:{wallboxParallelChargingEnabled:true,wallboxPVImportToleranceW:100,dhwControlEnabled:false}});
    h.put('DP_WB0_SOC',53); h.put('DP_WB0_MIN_SOC',50); h.put('DP_WB0_TARGET',100);
    h.own('Control.TargetGridPower_W',0);
    h.own('Devices.MyPV_DHW.ControlEnabled',false);
    h.put('DP_WB0_AMIN',6); h.put('DP_WB0_RELEASE',0);
    await h.advance(40);
    assert.equal(h.physical().miiAmps,6);
    assert.equal(h.value('Devices.Wallbox0.ResponseState'),'confirmed');
    assert.equal(h.states.has('DP_WB0_PHASE_MODE'),false,'the Mii has no psm feedback');
    const at=h.now()+10000;
    const samples=[['DP_WB0_POWER',1.31],['DP_WB0_L1_A',5.9],['DP_WB0_L2_A',0],['DP_WB0_L3_A',0],
        ['DP_GRID_IMPORT',0],['DP_GRID_EXPORT',258.5]];
    h.writes.length=0;
    await h.replayAt(at,samples);
    const d=JSON.parse(h.value('Control.Wallbox0.AllocationDiagnostics_JSON'));
    assert.equal(d.actualPowerW,1310);
    assert.equal(d.measuredPVStep,true,JSON.stringify(d));
    assert.equal(h.value('Control.Targets.Wallbox0_A'),7);
    assert.ok(h.writes.some(w=>w.id==='goe0.cmd'&&w.val===7),h.value('Devices.Wallbox0.OutputStatus'));
    assert.ok(h.value('Devices.Wallbox0.OutputReservedPower_W')>=1610);
    const frozen=samples.map(([id,value])=>[id,value,{...h.states.get(id)}]);
    await h.replayAt(at+2000,frozen);
    assert.ok(!h.writes.some(w=>w.id==='goe0.cmd'&&w.val>7),'one response cannot fund repeated increases');
    assert.ok(!h.writes.some(w=>w.id==='goe0.cmd'&&w.val===6),'pending PV step must not be reversed before ACK');
    // Supply the independently acknowledged 7 A and its actual electrical
    // response; the synthetic plant's nominal 230 V model cannot reproduce
    // this real car's lower measured uptake.
    const response=[['goe0.feedback',7],['DP_WB0_POWER',1.54],['DP_WB0_L1_A',6.7],
        ['DP_WB0_L2_A',0],['DP_WB0_L3_A',0],['DP_GRID_IMPORT',0],['DP_GRID_EXPORT',28.5]];
    await h.replayAt(at+4000,[...frozen,['goe0.feedback',7]]);
    await h.replayAt(at+6000,response);
    await h.replayAt(at+8000,response);
    assert.equal(h.value('Devices.Wallbox0.OutputCommand_A'),7,h.value('Devices.Wallbox0.OutputStatus'));
    assert.equal(h.value('Devices.Wallbox0.ResponseState'),'confirmed');
    assert.equal(h.value('Control.Targets.Wallbox0_Phases'),1);
    assert.ok(!h.writes.some(w=>w.id==='goe0.allow'&&w.val===0));
});

async function pvChargeAtNine({lpcLimitW = null} = {}) {
    const h = await plant({mii: true, wallbox: false, split: false, initialSurplusW: 2320, lpcLimitW,
        startDelayS: 5, minimumRuntimeS: 0,
        nativeConfig: {wallboxParallelChargingEnabled: true, wallboxPVImportToleranceW: 100, dhwControlEnabled: false},
        wallboxUptakeA: (_wb, amps) => amps === 9 ? 1910 / 230 : amps === 10 ? 2250 / 230 : amps});
    h.put('DP_WB0_SOC', 72);
    h.put('DP_WB0_MIN_SOC', 50);
    h.put('DP_WB0_TARGET', 80);
    h.own('Control.TargetGridPower_W', 0);
    h.own('Devices.MyPV_DHW.ControlEnabled', false);
    await h.advance(60);
    assert.equal(h.physical().miiAmps, 10);
    const commands = () => h.writes.filter(write => write.id === 'goe0.cmd').map(write => write.val);
    h.writes.length = 0;
    h.setSurplus(2110);
    await h.advance(6);
    assert.deepEqual(commands(), [9]);
    assert.equal(h.physical().miiAmps, 9);
    return {h, commands};
}

test('running PV charge holds 9 A through intermittent 10 A requests and accepts a sustained surplus', async () => {
    const {h, commands} = await pvChargeAtNine();
    for (let cycle = 0; cycle < 3; cycle++) {
        h.setSurplus(2135);
        await h.advance(6);
        h.setSurplus(2040);
        await h.advance(4);
    }
    assert.deepEqual(commands(), [9], 'short PV peaks must not reverse the reduction');
    h.setSurplus(2320);
    await h.advance(8);
    assert.deepEqual(commands(), [9]);
    await h.advance(12);
    assert.deepEqual(commands(), [9, 10]);
    assert.equal(h.physical().miiAmps, 10);
    h.setSurplus(1650);
    await h.advance(2);
    assert.ok(commands().at(-1) <= 7, 'a household load step must reduce current on the first output tick');
    assert.ok(!h.writes.some(write => write.id === 'goe0.allow'));
});

test('a PV rebound needs three distinct grid pairs even when the clock and go-e samples advance', async () => {
    const {h, commands} = await pvChargeAtNine();
    h.setSurplus(2320);
    await h.advance(2);
    const firstAt = h.now();
    const budget = () => JSON.parse(h.value('Devices.Wallbox0.IncreaseBudget_JSON'));
    assert.equal(budget().pvReboundSamples, 1);
    const pair = (importAt, exportAt) => [['DP_GRID_IMPORT', 0, {ts: importAt}],
        ['DP_GRID_EXPORT', 410, {ts: exportAt}]];
    for (let seconds = 2; seconds <= 12; seconds += 2)
        await h.replayAt(firstAt + seconds * 1000, pair(firstAt, firstAt));
    assert.equal(budget().pvReboundSamples, 1);
    await h.replayAt(firstAt + 14000, pair(firstAt, firstAt + 3000));
    assert.equal(budget().pvReboundSamples, 1, 'one new direction still belongs to the old pair');
    await h.replayAt(firstAt + 16000, pair(firstAt + 16000, firstAt + 16000));
    assert.equal(budget().pvReboundSamples, 2);
    assert.deepEqual(commands(), [9]);
    await h.replayAt(firstAt + 18000, pair(firstAt + 18000, firstAt + 18000));
    assert.deepEqual(commands(), [9, 10]);
});

test('a lower grid operator limit or a stop takes effect during PV rebound qualification', async () => {
    const {h, commands} = await pvChargeAtNine({lpcLimitW: 8000});
    h.setSurplus(2320);
    await h.advance(2);
    assert.equal(JSON.parse(h.value('Devices.Wallbox0.IncreaseBudget_JSON')).decision, 'await-stable-pv-step');
    h.put('lpc.limit', 8 * 230);
    await h.advance(2);
    assert.deepEqual(commands(), [9, 8]);
    h.put('DP_WB0_ALLOW', false);
    await h.advance(2);
    assert.ok(h.writes.some(write => write.id === 'goe0.allow' && write.val === 0));
});

test('a substantial new PV surplus can use the normal ramp immediately after a one-amp reduction', async () => {
    const {h, commands} = await pvChargeAtNine();
    h.setSurplus(3600);
    await h.advance(2);
    assert.ok(commands().at(-1) > 10, 'a multi-amp request must pass on the next output tick');
});
