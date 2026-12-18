'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {plant}=require('./control-plant');

test('real engine invalidation and output restart retain 3P beyond the phase timeout during history warmup',async()=>{
    const h=await plant({split:false,wb2InitialPhaseMode:2,minimumRuntimeS:600});
    h.own('Control.RestartHandoffActive',true);h.own('Control.RestartHandoffSince',h.now()-100);
    for(const [key,val] of Object.entries({OutputOwned:true,OutputActive:true,OutputPhases:3,OutputCommand_A:6}))
        h.own(`Devices.Wallbox2.${key}`,val);
    h.own('Control.Targets.Wallbox2_Phases',3);
    h.put('goe.allow',1);h.put('goe.feedback',6);
    h.run('updateVehicles()');
    await h.restartOutput();
    h.run("zeroRealtimeTargets('Kein gueltiger 48-h-Fahrplan')");
    const frame=()=>[['goe.phase',2],['goe.allow',1],['goe.feedback',6],['DP_WB2_POWER',4.1],
        ['DP_WB2_L1_A',5.9],['DP_WB2_L2_A',5.9],['DP_WB2_L3_A',5.9],['ems.0.Plan.LastUpdate',0],['DP_WB2_SOC',50]];
    h.writes.length=0;
    await h.replayAt(h.now()+1000,frame(),{allocate:false});
    assert.equal(h.value('Control.Targets.Wallbox2_Phases'),3);
    assert.equal(h.value('Devices.Wallbox2.PhaseSwitchPending'),false);
    await h.replayAt(h.now()+181000,frame(),{allocate:false});
    assert.equal(h.value('Devices.Wallbox2.PhaseSwitchTimedOut'),false);
    assert.ok(!h.writes.some(w=>w.id==='goe.allow'&&w.val===0),JSON.stringify({writes:h.writes,status:h.value('Devices.Wallbox2.OutputStatus'),fault:h.value('Devices.Wallbox2.OutputFault'),reason:h.value('Devices.Wallbox2.LastStopReason')}));
});

test('restart invalidation repairs a transient target using retained 3P output topology',async()=>{
    const h=await plant({split:false,wb2InitialPhaseMode:2,minimumRuntimeS:600});
    h.own('Control.RestartHandoffActive',true);h.own('Control.RestartHandoffSince',h.now()-100);
    for(const [key,val] of Object.entries({OutputOwned:true,OutputActive:true,OutputPhases:3,OutputCommand_A:6}))
        h.own(`Devices.Wallbox2.${key}`,val);
    h.own('Control.Targets.Wallbox2_Phases',1);
    h.put('goe.allow',1);h.put('goe.feedback',6);
    h.run("zeroRealtimeTargets('Neustart ohne fertigen Fahrplan')");
    assert.equal(h.value('Control.Targets.Wallbox2_Phases'),3);
});

test('fresh allocation cannot request a 1P topology for a retained 3P output during takeover',async()=>{
    const h=await plant({split:false,wb2InitialPhaseMode:2,minimumRuntimeS:600});
    h.own('Control.RestartHandoffActive',true);h.own('Control.RestartHandoffSince',h.now()-100);
    for(const [key,val] of Object.entries({OutputOwned:true,OutputActive:true,OutputPhases:3,OutputCommand_A:6}))
        h.own(`Devices.Wallbox2.${key}`,val);
    h.own('Control.Targets.Wallbox2_Phases',3);
    h.put('goe.allow',1);h.put('goe.feedback',6);
    h.run('updateVehicles()');
    const decide=()=>h.run('stabilizedPhaseTarget(2,vehicleState(2),1,Date.now(),{valid:true,active:true,starting:false,budgetW:1380,forceOnePhase:true})');
    assert.equal(decide(),3);
    assert.equal(JSON.parse(h.value('Control.Wallbox2.PhaseDecision_JSON')).reason,'restart-phase-hold');
    h.own('Control.RestartHandoffActive',false);
    assert.equal(decide(),1,'ordinary phase policy resumes when takeover completes');
});

test('restart phase protection does not replace genuine pre-existing phase requests or corrupt targets',async()=>{
    const h=await plant({split:false,wb2InitialPhaseMode:2,minimumRuntimeS:600});
    h.own('Control.RestartHandoffActive',true);h.own('Control.RestartHandoffSince',h.now()-100);
    for(const [key,val] of Object.entries({OutputOwned:true,OutputActive:true,OutputPhases:3,OutputCommand_A:6}))
        h.own(`Devices.Wallbox2.${key}`,val);
    h.put('ems.0.Control.Targets.Wallbox2_Phases',1,{ts:h.now()-200});
    h.run("zeroRealtimeTargets('Neustart ohne fertigen Fahrplan')");
    assert.equal(h.value('Control.Targets.Wallbox2_Phases'),1);
    h.own('Control.Targets.Wallbox2_Phases',0);
    h.run("zeroRealtimeTargets('Neustart ohne fertigen Fahrplan')");
    assert.equal(h.value('Control.Targets.Wallbox2_Phases'),0);
});
