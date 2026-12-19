'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const {SMA_GRID_MAX_AGE_MS} = require('../lib/source-diagnostics');
const fs=require('node:fs');
const path=require('node:path');

function engine(config={}, clock=Date) {
    const states=new Map();
    const put=(id,val)=>states.set(id,{val,ts:clock.now(),ack:true});
    const ctx=vm.createContext({gridMeasurement: new (require('../lib/grid-measurement').GridMeasurement)(), normalizeWallboxPowerKW: require('../lib/wallbox-measurement').normalizeWallboxPowerKW, wallboxAllocationPolicy: require('../lib/wallbox-allocation'), SMA_GRID_MAX_AGE_MS, nativeConfig:config,Date:clock,console,
        gridConstraints:require('../lib/grid-constraints'),
        vehicleSocEstimator:require('../lib/vehicle-soc-estimator'),
        getState:id=>states.get(id),existsState:id=>states.has(id),
        createState:(id,val)=>{if(!states.has(id))put(id,val);},setState:put,
        log:()=>{},sendTo:()=>{}});
    for(const file of ['core', 'prices','history','forecast','vehicles','dhw-controller','planner','realtime']) {
        let source=fs.readFileSync(path.join(__dirname,'../lib/engine',file+'.js'),'utf8');
        source=source.replaceAll('__ADAPTER_ROOT__','ems.0').replace(/__([A-Z0-9_]+)__/g,(_,k)=>k);
        vm.runInContext(source,ctx);
    }
    vm.runInContext('createStates()',ctx);
    // Supply the actual mapping overlay; avoids legacy fallback paths.
    vm.runInContext(fs.readFileSync(path.join(__dirname,'../lib/engine/config-mapping.js'),'utf8')
        .replace(/__([A-Z0-9_]+)__/g,(_,k)=>k),ctx);
    for(let wb=0;wb<3;wb++) {
        put(`ems.0.Devices.Wallbox${wb}.Present`,true);
        put(`DP_WB${wb}_CAR`,2);put(`DP_WB${wb}_SOC`,50);
        put(`DP_WB${wb}_MIN_SOC`,20);put(`DP_WB${wb}_TARGET`,80);
        put(`DP_WB${wb}_ALLOW`,true);put(`DP_WB${wb}_RELEASE`,1);
        put(`ems.0.Vehicles.Wallbox${wb}.MaxCurrent1P_A`,32);
        put(`ems.0.Vehicles.Wallbox${wb}.MinCurrent1P_A`,6);
        put(`ems.0.Vehicles.Wallbox${wb}.MaxCurrent3P_A`,16);
        put(`ems.0.Vehicles.Wallbox${wb}.MinCurrent3P_A`,6);
        put(`ems.0.Config.Wallbox${wb}VehicleCapacity_kWh`,50);
        put(`ems.0.Config.Wallbox${wb}MaxPower_W`,7360);
    }
    const run=source=>vm.runInContext(source,ctx);
    return {put,states,run,ctx};
}

function productionEngine(config={}) {
    const native={globalWriteEnabled:true,wb2ControlEnabled:true,wb2ProductionArmed:true,
        dhwControlEnabled:true,combinedProductionArmed:true,...config};
    const h=engine(native);
    h.put('ems.0.System.RealOutputsEnabled',true);
    for(let wb=0;wb<3;wb++)h.put(`ems.0.Devices.Wallbox${wb}.ControlEnabled`,native[`wb${wb}ControlEnabled`]===true);
    h.put('ems.0.Devices.MyPV_DHW.Present',true);
    h.put('ems.0.Devices.MyPV_DHW.ControlEnabled',native.dhwControlEnabled===true);
    h.put('ems.0.Devices.MyPV_DHW.Release',true);
    h.put('ems.0.Devices.MyPV_DHW.TemperaturePowerLimit_W',9000);
    h.put('ems.0.Config.DHWCommissioningMaxPower_W',9000);
    h.put('ems.0.Config.DHWParallelDistributionEnabled',true);
    h.put('ems.0.Config.WallboxStartDelay_s',0);
    h.put('ems.0.Config.WallboxStartReserve_W',0);
    h.run('simulateDhwTarget=valueW=>valueW;updateVehicles()');
    return h;
}

test('realtime plan selection rejects future, expired and malformed active slots',()=>{
    const h=engine();const now=Date.now();
    for(const slots of [[{timestamp:now+1,valueW:1000}],
        [{timestamp:now-900000,valueW:1000}],
        [{timestamp:now,valueW:null}],[{timestamp:now,valueW:false}],
        [{timestamp:now,valueW:' '}],[{timestamp:now,valueW:'broken'}]]) {
        h.put('ems.0.Plan.MyPV_DHW_48h_JSON',JSON.stringify(slots));
        assert.equal(h.run(`currentPlanItem('MyPV_DHW',${now})`),null,JSON.stringify(slots));
    }
    h.put('ems.0.Plan.MyPV_DHW_48h_JSON',JSON.stringify([
        {timestamp:now+900000,valueW:2000},{timestamp:now-899999,valueW:1000}]));
    assert.equal(h.run(`currentPlanItem('MyPV_DHW',${now}).valueW`),1000);
});
test('future timestamps cannot make a grid-operator constraint look fresh',()=>{
    const h=engine();h.states.set('limit',{val:4200,ack:true,ts:Date.now()+60000});
    assert.equal(h.run("freshConstraintValue('limit')"),null);
});

test('admin min/target override mapped values only when selected',()=>{
    const h=engine({wb0SocLimitsSource:'admin',wb0MinSocPct:60,wb0TargetSocPct:90});
    h.run('updateVehicles()');
    assert.equal(h.run('vehicleState(0).minimumSocPct'),60);
    assert.equal(h.run('vehicleState(0).mustCharge'),true);
    assert.equal(h.run('vehicleState(1).targetSocPct'),80);
});
test('automatic choice gives below-minimum need precedence over a previous plan slot',()=>{
    const h=engine({wallboxPriority:-1});h.put('DP_WB0_SOC',10);
    h.run('updateVehicles()');
    assert.equal(h.run('selectRealtimeWallboxes([{valueW:0},{valueW:6000},{valueW:0}])[0].wb'),0);
});
test('priority source selects admin or external object explicitly',()=>{
    const internal=engine({wallboxPrioritySource:'internal',wallboxPriority:1});
    internal.put('DP_WB_PRIORITY',2);internal.run('updateVehicles()');
    assert.equal(internal.run('vehicleState(1).selectedPriority'),true);
    assert.equal(internal.run('vehicleState(2).selectedPriority'),false);
    const external=engine({wallboxPrioritySource:'external',wallboxPriority:1});
    external.put('DP_WB_PRIORITY',2);external.run('updateVehicles()');
    assert.equal(external.run('vehicleState(1).selectedPriority'),false);
    assert.equal(external.run('vehicleState(2).selectedPriority'),true);
});
test('external dynamic price switch overrides the internal switch and fails safe',()=>{
    const h=engine();h.put('ems.0.Config.DynamicEnergyPriceEnabled',true);
    h.put('DP_DYNAMIC_ENERGY_ENABLED',false);
    let result=h.run('buildPriceForecast(Date.now())');
    assert.match(result.mode,/Energie=fest/);
    assert.match(h.states.get('ems.0.Config.DynamicEnergyPriceSourceStatus').val,/extern/);
    h.put('DP_DYNAMIC_ENERGY_ENABLED','invalid');
    result=h.run('buildPriceForecast(Date.now())');
    assert.match(result.mode,/Energie=ungueltig/);
    assert.equal(result.total[0].value_ct_kWh,null);
    assert.match(h.states.get('ems.0.Config.DynamicEnergyPriceSourceStatus').val,/keine Preisfreigabe/);
});
test('disabled wallbox has no release or candidate even if car is attached',()=>{
    const h=engine();h.put('ems.0.Devices.Wallbox0.Present',false);h.run('updateVehicles()');
    assert.equal(h.run('vehicleState(0).release'),false);
    assert.equal(h.run('vehicleState(0).connected'),false);
});
test('null SoC is not a valid 0 percent reading',()=>{
    const h=engine();h.put('DP_WB0_SOC',null);h.run('updateVehicles()');
    assert.equal(h.run('vehicleState(0).socValid'),false);
});
test('invalid SoC quality, command echoes and timestamps never become mandatory zero-percent readings',()=>{
    const now=Date.now();
    const invalid=[{val:false},{val:' '},{val:0,ack:false},{val:0,q:64},
        {val:0,ts:now+60000},{val:0,ts:0}];
    for(const overrides of invalid) {
        const h=engine();h.states.set('DP_WB0_SOC',{val:0,ack:true,ts:now,...overrides});
        h.run('updateVehicles()');
        assert.equal(h.run('vehicleState(0).socValid'),false,JSON.stringify(overrides));
        assert.equal(h.run('vehicleState(0).release'),false,JSON.stringify(overrides));
        assert.equal(h.states.get('ems.0.Vehicles.Wallbox0.SoC_pct').val,null,
            'unusable source is unknown, never a manufactured 0 percent');
    }
});
test('taper follows simulated SoC in later slots and affects quantization',()=>{
    const h=engine({wb0TaperEnabled:true});h.run('updateVehicles()');
    assert.equal(h.run('plannedVehicleAtSoc(vehicleState(0), 2).maxCurrent1pA'),13);
    assert.equal(h.run('plannedVehicleAtSoc(vehicleState(0), 0.5).maxCurrent1pA'),8);
    assert.equal(h.run('quantizePlannedWallbox(7000, plannedVehicleAtSoc(vehicleState(0),0.5),1)'),1840);
});
test('realtime taper uses current SoC and cannot be exceeded by downward ramp',()=>{
    const h=engine({wb0TaperEnabled:true});h.put('DP_WB0_SOC',79);h.run('updateVehicles()');
    assert.equal(h.run('quantizeWallbox(7000,vehicleState(0),32,1).amps'),8);
    assert.equal(h.run('quantizeWallbox(0,vehicleState(0),32,1).amps'),0);
});
test('running wallbox follows actual power response instead of nominal command power',()=>{
    const h=engine();h.run('updateVehicles()');h.put('DP_WB0_POWER',1.72);
    const result=h.run('quantizeWallbox(2256,vehicleState(0),10,1,1720)');
    assert.equal(result.amps,12);
    assert.equal(result.powerW,2760);
    assert.equal(result.expectedPowerW,2180);
});
test('running three-phase EQE reduces a sub-amp deficit beyond the control deadband',()=>{
    const h=engine();
    h.put('ems.0.Vehicles.Wallbox2.PhaseSwitchEnabled',true);
    h.put('ems.0.Vehicles.Wallbox2.MaximumPhases',3);
    h.put('ems.0.Control.Deadband_W',100);h.run('updateVehicles()');
    // Observed live case: 9 A command, 5890 W response, 5283 W budget.
    // Keeping 9 A would retain 607 W of unwanted budget excess.
    const reduced=h.run('quantizeWallbox(5283,vehicleState(2),9,3,5890)');
    assert.equal(reduced.amps,8);
    assert.equal(reduced.diagnostics.deltaA,-1);
    assert.equal(reduced.diagnostics.deadbandW,100);
    assert.equal(reduced.expectedPowerW,5200);
    // After the vehicle responds, the 83 W remainder cannot provoke an
    // immediate increase: increases still require a complete 690 W step.
    assert.equal(h.run('quantizeWallbox(5283,vehicleState(2),8,3,5200).amps'),8);
});
test('measured wallbox deficits respect the configured noise band and minimum current',()=>{
    const h=engine();h.run('updateVehicles()');
    h.put('ems.0.Control.Deadband_W',100);
    for(const deficit of [1,20,100]) {
        const held=h.run(`quantizeWallbox(${2300-deficit},vehicleState(0),10,1,2300)`);
        assert.equal(held.amps,10,`${deficit} W is within the deadband`);
        assert.equal(held.diagnostics.deltaA,0);
    }
    assert.equal(h.run('quantizeWallbox(2199,vehicleState(0),10,1,2300).amps'),9);
    // A 240 W deficit only needs one 230 W decrease; the remaining 10 W
    // falls within the configured band instead of causing a second step.
    assert.equal(h.run('quantizeWallbox(2060,vehicleState(0),10,1,2300).amps'),9);
    h.put('ems.0.Control.Deadband_W',250);
    assert.equal(h.run('quantizeWallbox(2060,vehicleState(0),10,1,2300).amps'),10);
    h.put('ems.0.Control.Deadband_W',0);
    assert.equal(h.run('quantizeWallbox(2299,vehicleState(0),10,1,2300).amps'),9);
    h.put('ems.0.Control.Deadband_W',100);
    assert.equal(h.run('quantizeWallbox(1279,vehicleState(0),6,1,1380).amps'),0);
    assert.equal(h.run('quantizeWallbox(2300+229,vehicleState(0),10,1,2300).amps'),10);
    assert.equal(h.run('quantizeWallbox(2300+230,vehicleState(0),10,1,2300).amps'),11);
});
test('non-finite or unusable actual power retains nominal quantization',()=>{
    const h=engine();h.run('updateVehicles()');
    for(const actual of ['null','undefined','NaN','Infinity','-Infinity','-1']) {
        const result=h.run(`quantizeWallbox(2256,vehicleState(0),10,1,${actual})`);
        assert.equal(result.amps,9,actual);
        assert.equal(result.expectedPowerW,2070,actual);
        assert.equal(result.diagnostics.responseBasis,'nominal',actual);
    }
    h.put('ems.0.Control.Deadband_W',Infinity);
    const result=h.run('quantizeWallbox(2199,vehicleState(0),10,1,2300)');
    assert.equal(result.amps,9);
    assert.equal(result.diagnostics.deadbandW,100);
});
test('allocation diagnostics explain a mismatched command and response without changing quantization',()=>{
    const h=engine();h.run('updateVehicles()');
    // Independently constructed nominal powers: 12 A budget, 16 A real load,
    // but a previous virtual command of only 6 A.
    const result=h.run('quantizeWallbox(12*230,vehicleState(0),6,1,16*230)');
    assert.equal(result.amps,0);
    assert.equal(result.diagnostics.requestedW,2760);
    assert.equal(result.diagnostics.previousA,6);
    assert.equal(result.diagnostics.actualPowerW,3680);
    assert.equal(result.diagnostics.deltaA,-4);
    assert.equal(result.diagnostics.requestedA,2);
    assert.equal(result.diagnostics.reason,'quantized-below-minimum');
    const coherent=h.run('quantizeWallbox(12*230,vehicleState(0),6,1,6*230)');
    assert.equal(coherent.amps,12);
    assert.equal(coherent.diagnostics.responseBasis,'power-response');
});
test('allocator publishes pre-stabilization budget and clears diagnostics on invalidation',()=>{
    const h=engine({wallboxPrioritySource:'internal',wallboxPriority:0});h.run('updateVehicles()');
    h.put('ems.0.Config.WallboxStartDelay_s',0);
    h.put('ems.0.Config.WallboxStartReserve_W',0);
    h.run('updateSlowTargets(4000,[{valueW:4000},{valueW:0},{valueW:0}],{valueW:0})');
    const diag=JSON.parse(h.states.get('ems.0.Control.Wallbox0.AllocationDiagnostics_JSON').val);
    assert.equal(diag.valid,true);
    assert.equal(diag.selected,true);
    assert.ok(diag.requestedBeforeStabilizationW>0);
    assert.equal(diag.targetA,h.run('slowTargets.wallboxA[0]'));
    const idle=JSON.parse(h.states.get('ems.0.Control.Wallbox1.AllocationDiagnostics_JSON').val);
    assert.equal(idle.selected,false);
    h.run("zeroRealtimeTargets('test-invalid')");
    const cleared=JSON.parse(h.states.get('ems.0.Control.Wallbox0.AllocationDiagnostics_JSON').val);
    assert.equal(cleared.valid,false);
    assert.equal(cleared.reason,'test-invalid');
});
test('ceiling below minimum never gets lifted to six amps',()=>{
    const h=engine();h.run('updateVehicles()');
    assert.equal(h.run('quantizeWallbox(7000,{...vehicleState(0),maximumPowerW:1000},32,1).amps'),0);
    assert.equal(h.run('quantizePlannedWallbox(7000,{...vehicleState(0),maximumPowerW:1000},1)'),0);
});
test('mandatory minimum charging receives realtime budget without PV',()=>{
    const h=engine();h.put('DP_WB0_SOC',10);h.run('updateVehicles()');
    h.run('updateSlowTargets(0,[{valueW:0},{valueW:0},{valueW:0}],{valueW:0})');
    assert.ok(h.run('slowTargets.wallboxA[0]')>=6);
});
test('LPC budget caps the combined simulated wallbox targets',()=>{
    const h=engine();h.put('DP_DHW_PARALLEL_RELEASE',0);h.run('updateVehicles()');
    h.run('updateSlowTargets(12000,[{valueW:7000},{valueW:7000},{valueW:7000}],{valueW:0},4200)');
    assert.ok(h.run('slowTargets.wallboxW.reduce((sum,value)=>sum+value,0)')<=4200);
});
test('realtime allocator never targets two wallboxes at once',()=>{
    const h=engine();h.put('DP_DHW_PARALLEL_RELEASE',0);h.put('ems.0.Config.WallboxStartDelay_s',0);
    h.run('updateVehicles()');
    h.run('updateSlowTargets(20000,[{valueW:7000},{valueW:7000},{valueW:6000}],{valueW:0},20000)');
    assert.equal(h.run('slowTargets.wallboxA.filter(value=>value>0).length'),1);
});
test('automatic mode retains the running productive wallbox until it is released',()=>{
    const h=engine({wallboxPriority:-1});h.put('ems.0.Devices.Wallbox0.OutputActive',true);
    h.put('ems.0.Devices.Wallbox0.OutputOwned',true);h.run('updateVehicles()');
    assert.equal(h.run('selectRealtimeWallboxes([{valueW:0},{valueW:7000},{valueW:0}])[0].wb'),0);
});

function manualHandoffEngine() {
    const h=productionEngine({dhwControlEnabled:false,wb0ControlEnabled:true,wb0ProductionArmed:true,
        multiWallboxAlphaArmed:true,wallboxPrioritySource:'external',wallboxPriority:-2});
    h.put('DP_WB_PRIORITY',-1);
    h.put('ems.0.Devices.Wallbox2.OutputActive',true);
    h.put('ems.0.Devices.Wallbox2.OutputOwned',true);
    h.put('ems.0.Devices.Wallbox2.OutputCommand_A',13);
    h.put('ems.0.Devices.Wallbox2.OutputPhases',1);
    h.put('DP_WB2_POWER',2.99);
    h.put('ems.0.Config.WallboxMinimumRunTime_s',600);
    h.run('updateVehicles()');
    const choose=()=>h.run('selectRealtimeWallboxes([{valueW:0},{valueW:0},{valueW:7000}])[0]?.wb ?? -1');
    return {...h,choose};
}

test('manual Mii zero preempts an active owned EQE even during minimum runtime',()=>{
    const h=manualHandoffEngine();assert.equal(h.choose(),2);
    // Commands intentionally use ack=false; this preference is not actuator
    // feedback. The realtime path reads it before the next observer refresh.
    h.states.set('DP_WB_PRIORITY',{val:0,ts:Date.now(),ack:false});
    assert.equal(h.choose(),0);
    assert.match(h.states.get('ems.0.Control.WallboxSelectionReason').val,/Manuelle Prioritaet Wallbox 0/);
    h.run('updateSlowTargets(6000,[{valueW:0},{valueW:0},{valueW:7000}],{valueW:0})');
    assert.equal(h.states.get('ems.0.Control.SelectedWallbox').val,0);
    assert.equal(h.run('slowTargets.wallboxA[2]'),0,'old target must relinquish selection');
    assert.ok(h.run('slowTargets.wallboxA[0]')>=6);
    assert.ok(h.run('slowTargets.wallboxA.filter(amps=>amps>0).length')<=1);
    assert.ok(h.run('slowTargets.wallboxExpectedW[2]')>=2990,'physical old load remains reserved until OFF');
    const diag=JSON.parse(h.states.get('ems.0.Control.Wallbox0.AllocationDiagnostics_JSON').val);
    assert.match(diag.selectionReason,/Manuelle Prioritaet Wallbox 0/);
});

test('manual choice overrides old minimum-SoC, mandatory deadline and manual-current policy',()=>{
    for(const cause of ['minimum','deadline','amin']) {
        const h=manualHandoffEngine();
        if(cause==='minimum')h.put('DP_WB2_SOC',10);
        if(cause==='deadline'){
            h.run('nativeConfig.wb2DeadlineEnabled=true; nativeConfig.wb2DeadlineTargetSocEnabled=true');
            const departure=new Date(Date.now()+5*60000);
            h.put('ems.0.Vehicles.Wallbox2.DepartureTime',
                `${String(departure.getHours()).padStart(2,'0')}:${String(departure.getMinutes()).padStart(2,'0')}`);
        }
        if(cause==='amin')h.put('DP_WB2_AMIN',10);
        h.run('updateVehicles()');
        assert.equal(h.run('vehicleState(2).mustCharge'),true,cause);
        h.put('DP_WB_PRIORITY',0);
        assert.equal(h.choose(),0,cause);
    }
});

test('ineligible manual target never displaces a running eligible owner',()=>{
    for(const cause of ['disabled','disconnect','release','soc','target','unarmed','phase']) {
        const h=manualHandoffEngine();
        if(cause==='disabled')h.put('ems.0.Devices.Wallbox0.Present',false);
        if(cause==='disconnect')h.put('DP_WB0_CAR',1);
        if(cause==='release')h.put('DP_WB0_ALLOW',false);
        if(cause==='soc')h.put('DP_WB0_SOC',null);
        if(cause==='target')h.put('DP_WB0_SOC',80);
        if(cause==='unarmed')h.put('ems.0.Devices.Wallbox0.ControlEnabled',false);
        if(cause==='phase'){
            h.run("nativeConfig.wb0PhaseControlMode='script';nativeConfig.wb0PhaseModeId='missing.phase'");
            h.put('ems.0.Vehicles.Wallbox0.PhaseSwitchEnabled',true);
        }
        h.put('DP_WB_PRIORITY',0);h.run('updateVehicles()');
        assert.equal(h.choose(),2,cause);
        assert.match(h.states.get('ems.0.Control.WallboxSelectionReason').val,/derzeit nicht zulaessig/,cause);
    }
});

test('fresh manual priority never uses stale observer eligibility for a disconnected or blocked target',()=>{
    for(const cause of ['disconnect','release','soc','target']) {
        const h=manualHandoffEngine();assert.equal(h.choose(),2);
        assert.equal(h.run('vehicleState(0).release'),true);
        if(cause==='disconnect')h.put('DP_WB0_CAR',1);
        if(cause==='release')h.put('DP_WB0_ALLOW',false);
        if(cause==='soc')h.put('DP_WB0_SOC',null);
        if(cause==='target')h.put('DP_WB0_SOC',80);
        h.put('DP_WB_PRIORITY',0);
        // No updateVehicles call here: selection is itself the coherent
        // boundary for a new command and the current raw input snapshots.
        assert.equal(h.choose(),2,cause);
        assert.equal(h.run('wallboxManualHandoff'),null,cause);
    }
});

test('invalid current car evidence cannot start or retain a manual handoff',()=>{
    const now=Date.now();
    for(const sample of [{val:2,q:64},{val:2,ack:false},{val:2,ts:now+60000},
        {val:2,ts:0},{val:null},{val:false}]) {
        for(const pending of [false,true]) {
            const h=manualHandoffEngine();assert.equal(h.choose(),2);
            if(pending){h.put('DP_WB_PRIORITY',0);assert.equal(h.choose(),0);}
            h.states.set('DP_WB0_CAR',{val:2,ts:now,ack:true,...sample});
            h.put('DP_WB_PRIORITY',0);
            assert.equal(h.choose(),2,JSON.stringify({sample,pending}));
            assert.equal(h.run('wallboxManualHandoff'),null);
        }
    }
    const h=manualHandoffEngine();
    h.states.set('DP_WB0_CAR',{val:2,ack:true,ts:now-24*3600000,q:0});
    h.put('DP_WB_PRIORITY',0);
    assert.equal(h.choose(),0,'an unchanged confirmed plug status is retained; productive freshness gates still apply');
});

test('missing or invalid mapped user release cannot interrupt the healthy owner for manual priority',()=>{
    const now=Date.now();
    for(const sample of [null,{val:null},{val:''},{val:false},{val:0},{val:'0'},
        {val:true,q:64},{val:true,ts:now+60000},{val:true,ts:0}]) {
        for(const pending of [false,true]) {
            const h=manualHandoffEngine();assert.equal(h.choose(),2);
            if(pending){h.put('DP_WB_PRIORITY',0);assert.equal(h.choose(),0);}
            if(sample===null)h.states.delete('DP_WB0_ALLOW');
            else h.states.set('DP_WB0_ALLOW',{ts:now,ack:false,...sample});
            h.put('DP_WB_PRIORITY',0);
            assert.equal(h.choose(),2,JSON.stringify({sample,pending}));
            assert.equal(h.run('wallboxManualHandoff'),null);
        }
    }
    for(const value of [true,1,'1']) {
        const h=manualHandoffEngine();
        h.states.set('DP_WB0_ALLOW',{val:value,ack:false,q:0,ts:now-24*3600000});
        h.put('DP_WB_PRIORITY',0);
        assert.equal(h.choose(),0,'valid retained user commands need no actuator acknowledgement');
    }
});

test('invalid and neutral priorities never create a false Mii choice or round a fractional index',()=>{
    const now=Date.now();
    for(const sample of [{val:null},{val:''},{val:false},{val:true},{val:0.4},{val:3},{val:-1},{val:-2},
        {val:0,q:64},{val:0,ts:0},{val:0,ts:now+60000}]) {
        const h=manualHandoffEngine();
        h.states.set('DP_WB_PRIORITY',{ts:now,ack:false,...sample});
        h.run('updateVehicles()');
        assert.equal(h.run('vehicleState(0).selectedPriority'),false,JSON.stringify(sample));
        assert.equal(h.choose(),2,JSON.stringify(sample));
    }
});

test('neutral priority during manual handoff does not reselect the old stopping owned vehicle',()=>{
    const h=manualHandoffEngine();assert.equal(h.choose(),2);
    h.put('DP_WB_PRIORITY',0);assert.equal(h.choose(),0);
    h.put('ems.0.Devices.Wallbox2.OutputActive',false);
    h.put('DP_WB_PRIORITY',-1);h.run('updateVehicles()');
    assert.equal(h.choose(),0);
    h.put('DP_WB2_SOC',80);h.run('updateVehicles()');
    assert.equal(h.choose(),0,'old owner awaiting OFF does not force selection back to old or -1');
    h.put('ems.0.Devices.Wallbox2.OutputOwned',false);
    assert.equal(h.choose(),0,'retain preparation through the normal initial start delay');
    h.put('ems.0.Devices.Wallbox0.OutputOwned',true);
    h.put('ems.0.Devices.Wallbox0.OutputActive',true);
    assert.equal(h.choose(),0);
    assert.equal(h.run('wallboxManualHandoff'),null,'new active ownership completes the manual transition');
    assert.equal(h.choose(),0,'automatic mode now retains the new active owner');
});

test('manual preparation cancels on target ineligibility, timeout or control reset',()=>{
    for(const cause of ['ineligible','timeout','reset']) {
        const h=manualHandoffEngine();h.choose();
        h.put('DP_WB_PRIORITY',0);assert.equal(h.choose(),0);
        h.put('DP_WB_PRIORITY',-1);
        if(cause==='ineligible')h.put('DP_WB0_ALLOW',false);
        if(cause==='timeout')h.run('wallboxManualHandoff.until=Date.now()-1');
        if(cause==='reset')h.run('resetSlowTargets()');
        h.run('updateVehicles()');
        assert.equal(h.choose(),2,cause);
        assert.equal(h.run('wallboxManualHandoff'),null,cause);
    }
});

test('a newer ineligible manual request cancels the superseded prepared vehicle',()=>{
    const h=manualHandoffEngine();assert.equal(h.choose(),2);
    h.put('DP_WB_PRIORITY',0);assert.equal(h.choose(),0);
    assert.equal(h.run('wallboxManualHandoff.target'),0);
    h.put('DP_WB_PRIORITY',1);
    assert.equal(h.choose(),2,'ineligible EQV request must not finish the superseded Mii request');
    assert.equal(h.run('wallboxManualHandoff'),null);
    assert.match(h.states.get('ems.0.Control.WallboxSelectionReason').val,/Wallbox 1.*derzeit nicht zulaessig/);
    h.put('ems.0.Devices.Wallbox2.OutputActive',false);
    assert.equal(h.choose(),2,'the already stopping owner remains protected until its own OFF handshake completes');
});
test('default PV-only above minimum does not force charging at departure deadline',()=>{
    const h=engine();h.put('ems.0.Config.Wallbox0VehicleCapacity_kWh',100000);
    h.run('updateVehicles()');assert.equal(h.run('vehicleState(0).mustCharge'),false);
});
test('empty departure keeps the vehicle available for the full forecast horizon',()=>{
    const h=engine({wb0DeadlineEnabled:true});
    h.put('ems.0.Vehicles.Wallbox0.DepartureTime','');
    h.put('ems.0.Devices.Wallbox1.Present',false);h.put('ems.0.Devices.Wallbox2.Present',false);
    h.put('ems.0.Forecast.Valid',true);h.put('ems.0.Devices.MyPV_DHW.Present',false);
    h.run('historyReady=true; updateVehicles()');
    assert.equal(h.run('vehicleState(0).departureTimestamp'),0);
    assert.equal(h.run('vehicleState(0).latestStartTimestamp'),0);
    assert.equal(h.run('vehicleState(0).mustCharge'),false);
    const start=Date.now()+24*60*60*1000;
    h.run(`buildDevicePlan({pv:Array.from({length:4},(_,i)=>({timestamp:${start}+i*900000,valueW:3000})),
        house:Array.from({length:4},()=>({valueW:500})),prices:{total:Array.from({length:4},()=>({value_ct_kWh:28.89}))}})`);
    const plan=JSON.parse(h.states.get('ems.0.Plan.Wallbox0_48h_JSON').val);
    assert.ok(plan.some(slot=>slot.valueW>0));
});
test('forecast schedules wallboxes sequentially, never in the same slot',()=>{
    const h=engine();h.put('ems.0.Forecast.Valid',true);h.put('ems.0.Devices.MyPV_DHW.Present',false);
    h.run('historyReady=true');
    h.run(`buildDevicePlan({pv:Array.from({length:8},(_,i)=>({timestamp:Date.now()+i*900000,valueW:16000})),
        house:Array.from({length:8},()=>({valueW:500})),prices:{total:Array.from({length:8},()=>({value_ct_kWh:28.89}))}})`);
    const plans=[0,1,2].map(wb=>JSON.parse(h.states.get(`ems.0.Plan.Wallbox${wb}_48h_JSON`).val));
    for(let slot=0;slot<plans[0].length;slot++)
        assert.ok(plans.filter(plan=>plan[slot].valueW>0).length<=1,`parallel slot ${slot}`);
});
test('48-hour planner imports only to minimum, then waits for PV',()=>{
    const h=engine({wb0SocLimitsSource:'admin',wb0MinSocPct:20,wb0TargetSocPct:80});
    h.put('DP_WB0_SOC',19);h.put('ems.0.Devices.Wallbox1.Present',false);
    h.put('ems.0.Devices.Wallbox2.Present',false);
    h.put('ems.0.Forecast.Valid',true);h.put('ems.0.Devices.MyPV_DHW.Present',false);
    h.run('historyReady=true');
    h.run(`buildDevicePlan({pv:Array.from({length:8},(_,i)=>({timestamp:Date.now()+i*900000,valueW:0})),
        house:Array.from({length:8},()=>({valueW:600})),prices:{total:Array.from({length:8},()=>({value_ct_kWh:28.89}))}})`);
    const plan=JSON.parse(h.states.get('ems.0.Plan.Wallbox0_48h_JSON').val);
    assert.ok(plan[0].valueW>0);
    const kwh=plan.reduce((s,x)=>s+x.valueW/4000*0.9,0);
    assert.ok(Math.abs(kwh-0.5)<0.001,`charged ${kwh} instead of 0.5 kWh to minimum`);
});
test('low-SoC stages follow authoritative minimum even when legacy socfrei is stale',()=>{
    const h=engine();h.put('DP_WB0_SOC',25);h.put('DP_WB0_MIN_SOC',30);
    h.put('DP_WB0_RELEASE',1);h.run('updateVehicles()');
    assert.equal(h.run('vehicleState(0).lowSocMinimumCurrentA'),10);
    assert.equal(h.run('vehicleState(0).minCurrent1pA'),10);
    h.put('DP_WB0_RELEASE',2);h.put('DP_WB0_MIN_SOC',20);h.run('updateVehicles()');
    assert.equal(h.run('vehicleState(0).lowSocMinimumCurrentA'),0);
    assert.equal(h.run('vehicleState(0).minCurrent1pA'),6);
    assert.equal(h.run('vehicleState(0).mustCharge'),false);
});
test('EQV low-SoC 25 A request is clipped by phase and vehicle maximum',()=>{
    const h=engine();h.put('DP_WB1_SOC',8);h.put('DP_WB1_RELEASE',2);
    h.put('ems.0.Config.Wallbox1MaxPower_W',11040);h.run('updateVehicles()');
    assert.equal(h.run('vehicleState(1).requestedMinimumCurrentA'),25);
    assert.equal(h.run('vehicleState(1).minCurrent1pA'),25);
    assert.equal(h.run('vehicleState(1).minCurrent3pA'),16);
});
test('manual amin forces its configured minimum from qualified EMS SoC',()=>{
    const h=engine();h.put('DP_WB0_AMIN',12);h.put('DP_WB0_RELEASE',1);h.run('updateVehicles()');
    assert.equal(h.run('vehicleState(0).manualMinimumCurrentA'),12);
    assert.equal(h.run('vehicleState(0).mustCharge'),true);
    h.run('updateSlowTargets(0,[{valueW:0},{valueW:0},{valueW:0}],{valueW:0})');
    assert.equal(h.run('slowTargets.wallboxA[0]'),12);
});

for (const wb of [0,1,2]) for (const legacy of [0,2,'missing']) {
    test(`manual 6 A uses EMS SoC 51 below target 90 with legacy=${legacy}, WB${wb}`,()=>{
        const h=engine();
        h.put(`DP_WB${wb}_SOC`,51);h.put(`DP_WB${wb}_MIN_SOC`,50);
        h.put(`DP_WB${wb}_TARGET`,90);h.put(`DP_WB${wb}_AMIN`,6);
        if(legacy==='missing')h.states.delete(`DP_WB${wb}_RELEASE`);
        else h.put(`DP_WB${wb}_RELEASE`,legacy);
        h.put('alias.0.mii.soc',94); // obsolete script source must not authorize or block the EMS
        h.run('updateVehicles()');
        assert.equal(h.run(`vehicleState(${wb}).release`),true);
        assert.equal(h.run(`vehicleState(${wb}).mustCharge`),true);
        assert.equal(h.run(`vehicleState(${wb}).manualMinimumCurrentA`),6);
        assert.match(h.run(`vehicleState(${wb}).status`),/Manueller Mindeststrom/);
        assert.equal(h.run(`plannedVehicleAtSoc(vehicleState(${wb}),5).mustCharge`),true);
        assert.equal(h.run(`plannedVehicleAtSoc(vehicleState(${wb}),0).mustCharge`),false,
            'projected target SoC ends manual import');
        h.put(`DP_WB${wb}_AMIN`,0);h.run('updateVehicles()');
        assert.equal(h.run(`vehicleState(${wb}).mustCharge`),false,'manual zero returns to PV-flexible operation');
    });
}

for (const reason of ['target','allow','unplugged','invalid','future','unacknowledged']) {
    test(`legacy release cannot bypass ${reason} for manual minimum`,()=>{
        const h=engine();h.put('DP_WB0_SOC',51);h.put('DP_WB0_TARGET',90);
        h.put('DP_WB0_AMIN',6);h.put('DP_WB0_RELEASE',2);
        if(reason==='target')h.put('DP_WB0_SOC',90);
        if(reason==='allow')h.put('DP_WB0_ALLOW',false);
        if(reason==='unplugged')h.put('DP_WB0_CAR',1);
        if(reason==='invalid')h.put('DP_WB0_SOC',null);
        if(reason==='future')h.states.get('DP_WB0_SOC').ts=Date.now()+60000;
        if(reason==='unacknowledged')h.states.get('DP_WB0_SOC').ack=false;
        h.run('updateVehicles()');
        assert.equal(h.run('vehicleState(0).release'),false);
        assert.equal(h.run('vehicleState(0).mustCharge'),false);
    });
}
test('upper taper safety limit wins over a higher manual minimum',()=>{
    const h=engine({wb0TaperEnabled:true});h.put('DP_WB0_SOC',79);h.put('DP_WB0_AMIN',16);
    h.run('updateVehicles()');
    assert.equal(h.run('vehicleState(0).requestedMinimumCurrentA'),16);
    assert.equal(h.run('vehicleState(0).minCurrent1pA'),8);
    assert.equal(h.run('quantizeWallbox(7000,vehicleState(0),0,1).amps'),8);
});
test('phase target uses a continuous forecast window and leaves the detected phase input untouched',()=>{
    const h=engine({wb1PhaseControlMode:'ems',phaseSwitchLookAheadMin:30,phaseSwitchMinHoldMin:30});
    h.put('ems.0.Vehicles.Wallbox1.PhaseSwitchEnabled',true);
    h.put('ems.0.Vehicles.Wallbox1.MaximumPhases',3);h.run('updateVehicles()');
    const now=Date.now();
    const plan=Array.from({length:3},(_,i)=>({timestamp:now+i*900000,valueW:6210,phases:3,chargingMinutes:15}));
    h.put('ems.0.Plan.Wallbox1_48h_JSON',JSON.stringify(plan));
    h.put('ems.0.Control.Targets.Wallbox1_Phases',1);h.put('DP_WB1_PHASES',1);
    assert.equal(h.run(`stabilizedPhaseTarget(1,vehicleState(1),3,${now})`),3);
    assert.equal(h.states.get('DP_WB1_PHASES').val,1);
});
test('phase minimum hold time prevents rapid switching of the existing EMS target',()=>{
    const h=engine({wb1PhaseControlMode:'ems',phaseSwitchLookAheadMin:30,phaseSwitchMinHoldMin:30});
    h.put('ems.0.Vehicles.Wallbox1.PhaseSwitchEnabled',true);
    // Isolate phase holding from deadline urgency. The default 06:00 departure
    // requires three phases near that time, irrespective of the forecast.
    h.put('ems.0.Vehicles.Wallbox1.DepartureTime','');
    h.put('ems.0.Vehicles.Wallbox1.MaximumPhases',3);h.run('updateVehicles()');
    assert.equal(h.run('vehicleState(1).departureTimestamp'),0);
    const now=Date.now();
    const plan=Array.from({length:3},(_,i)=>({timestamp:now+i*900000,valueW:2300,phases:1,chargingMinutes:15}));
    h.put('ems.0.Plan.Wallbox1_48h_JSON',JSON.stringify(plan));
    h.run(`stableWallboxPhases[1]=3;lastPhaseChangeAt[1]=${now}`);
    assert.equal(h.run(`stabilizedPhaseTarget(1,vehicleState(1),1,${now+60000})`),3);
    h.run(`lastPhaseChangeAt[1]=${now-31*60000}`);
    assert.equal(h.run(`stabilizedPhaseTarget(1,vehicleState(1),1,${now})`),1);
});
test('missing energy that no longer fits one-phase selects three phases',()=>{
    const h=engine({wb1PhaseControlMode:'ems',phaseSwitchLookAheadMin:30,phaseSwitchMinHoldMin:30});
    h.put('ems.0.Vehicles.Wallbox1.PhaseSwitchEnabled',true);
    h.put('ems.0.Vehicles.Wallbox1.MaximumPhases',3);h.run('updateVehicles()');
    const now=Date.now();
    h.put('ems.0.Vehicles.Wallbox1.GridEnergyRequired_kWh',10);
    h.put('ems.0.Vehicles.Wallbox1.DepartureTimestamp',now+3600000);
    h.put('ems.0.Plan.Wallbox1_48h_JSON','[]');
    h.put('ems.0.Control.Targets.Wallbox1_Phases',1);
    assert.equal(h.run(`stabilizedPhaseTarget(1,vehicleState(1),1,${now})`),3);
});
test('script phase authority keeps a confirmed 1P car charging despite a 3P forecast',()=>{
    const h=productionEngine({wb2PhaseControlMode:'script',wb2PhaseModeId:'phase2'});
    h.put('ems.0.Vehicles.Wallbox2.PhaseSwitchEnabled',true);
    h.put('ems.0.Vehicles.Wallbox2.MaximumPhases',3);
    h.put('phase2',1);h.put('DP_DHW_PARALLEL_RELEASE',true);
    h.put('ems.0.Control.Targets.Wallbox2_Phases',3);
    const now=Date.now();
    h.put('ems.0.Plan.Wallbox2_48h_JSON',JSON.stringify(Array.from({length:3},(_,i)=>({
        timestamp:now+i*900000,valueW:6210,phases:3,chargingMinutes:15}))));
    h.run('updateVehicles();updateSlowTargets(5000,[{valueW:0},{valueW:0},{valueW:6210,phases:3}],{valueW:0})');
    assert.equal(h.run('slowTargets.wallboxPhases[2]'),1);
    assert.equal(h.run('slowTargets.wallboxW[2]'),1380);
    assert.equal(h.run('realtimeParallelActive'),true,'1P start threshold applies to the actual phase');
    assert.equal(h.run('slowTargets.dhwW'),3620,'heater receives the unused physical 1P budget');
    assert.equal(h.states.get('phase2').val,1,'external script remains the phase authority');
    h.put('phase2',2);
    h.run('updateVehicles();updateSlowTargets(5000,[{valueW:0},{valueW:0},{valueW:1380,phases:1}],{valueW:0})');
    assert.equal(h.run('slowTargets.wallboxPhases[2]'),3,'confirmed script switch applies immediately');
    assert.equal(h.run('slowTargets.wallboxW[2]'),4140);
    assert.equal(h.run('realtimeParallelActive'),false,'3P stop threshold follows the confirmed switch');
});
test('script phase allocation rejects unknown or unconfirmed modes without guessing 1P',()=>{
    const now=Date.now();
    const cases=[null,{val:0},{val:3},{val:true},{val:null},{val:' '},
        {val:1,ack:false},{val:1,q:64},{val:1,ts:0},{val:1,ts:now+60000}];
    for(const invalid of cases) {
        const h=productionEngine({wb2PhaseControlMode:'script',wb2PhaseModeId:'phase2'});
        h.put('ems.0.Vehicles.Wallbox2.PhaseSwitchEnabled',true);
        h.put('ems.0.Vehicles.Wallbox2.MaximumPhases',3);
        if(invalid)h.states.set('phase2',{val:1,ack:true,ts:now,...invalid});
        h.run('updateVehicles();updateSlowTargets(5000,[{valueW:0},{valueW:0},{valueW:5000,phases:1}],{valueW:0})');
        assert.equal(h.run('vehicleState(2).release'),false,JSON.stringify(invalid));
        assert.equal(h.run('slowTargets.wallboxPhases[2]'),0,JSON.stringify(invalid));
        assert.equal(h.run('slowTargets.wallboxW[2]'),0,JSON.stringify(invalid));
        assert.equal(h.run('slowTargets.dhwW'),5000,JSON.stringify(invalid));
        assert.match(h.states.get('ems.0.Vehicles.Wallbox2.Status').val,/Phasenmodus/);
    }
});
test('retained confirmed script mode stays valid and loss of confirmation gates before the next observer cycle',()=>{
    const h=productionEngine({wb2PhaseControlMode:'script',wb2PhaseModeId:'phase2'});
    h.put('ems.0.Vehicles.Wallbox2.PhaseSwitchEnabled',true);
    h.put('ems.0.Vehicles.Wallbox2.MaximumPhases',3);
    h.states.set('phase2',{val:'1',ack:true,ts:Date.now()-86400000});
    h.run('updateVehicles()');
    assert.equal(h.run('vehicleState(2).release'),true);
    h.states.set('phase2',{val:1,ack:false,ts:Date.now()});
    assert.equal(h.run('vehicleState(2).release'),false);
    assert.equal(h.run('selectRealtimeWallboxes([{},{},{}]).length'),0);
});
test('phase control defaults to the script and accepts the mapped source when the native ID is blank',()=>{
    const h=productionEngine({wb2PhaseModeId:'   '});
    h.put('ems.0.Vehicles.Wallbox2.PhaseSwitchEnabled',true);
    h.put('ems.0.Vehicles.Wallbox2.MaximumPhases',3);
    h.put('DP_WB2_PHASE_MODE',1);
    h.put('ems.0.Control.Targets.Wallbox2_Phases',3);
    h.run('updateVehicles();updateSlowTargets(5000,[{},{},{valueW:5000,phases:3}],{valueW:0})');
    assert.equal(h.run('vehicleState(2).phaseControlMode'),'script');
    assert.equal(h.run('vehicleState(2).release'),true);
    assert.equal(h.run('slowTargets.wallboxPhases[2]'),1);
    assert.equal(h.run('slowTargets.wallboxW[2]'),1380);
});
test('script mode does not change fixed-phase installations with phase switching disabled',()=>{
    const h=productionEngine({wb2PhaseControlMode:'script'});
    h.put('ems.0.Vehicles.Wallbox2.PhaseSwitchEnabled',false);
    h.run('updateVehicles();updateSlowTargets(5000,[{},{},{valueW:5000,phases:3}],{valueW:0})');
    assert.equal(h.run('vehicleState(2).release'),true);
    assert.equal(h.run('slowTargets.wallboxPhases[2]'),1);
    assert.equal(h.run('slowTargets.wallboxW[2]'),1380);
});
test('50/50 allocator requires existing external switch and gives rounding remainder to DHW',()=>{
    const h=engine();h.put('DP_DHW_PARALLEL_RELEASE',1);
    h.put('ems.0.Devices.Wallbox1.Present',false);h.put('ems.0.Devices.Wallbox2.Present',false);
    h.put('ems.0.Config.DHWParallelDistributionEnabled',true);
    h.put('ems.0.Config.WallboxStartDelay_s',0);
    h.put('ems.0.Devices.MyPV_DHW.Release',true);
    h.put('ems.0.Devices.MyPV_DHW.TemperaturePowerLimit_W',9000);
    h.run('simulateDhwTarget = valueW => valueW');
    h.run('updateVehicles()');h.run('updateSlowTargets(6000,[{valueW:6000},{valueW:0},{valueW:0}],{valueW:0})');
    assert.equal(h.run('realtimeParallelActive'),true);
    assert.equal(h.run('slowTargets.wallboxW[0]'),1380);
    assert.equal(h.run('slowTargets.dhwW'),4620);
    h.put('DP_DHW_PARALLEL_RELEASE',0);h.run('resetSlowTargets()');
    h.run('updateSlowTargets(6000,[{valueW:6000},{valueW:0},{valueW:0}],{valueW:0})');
    assert.equal(h.run('realtimeParallelActive'),false);
});
test('combined allocator uses measured wallbox feedback for the EHZ residual',()=>{
    const h=engine();h.put('DP_DHW_PARALLEL_RELEASE',1);
    h.put('ems.0.Devices.Wallbox1.Present',false);h.put('ems.0.Devices.Wallbox2.Present',false);
    h.put('ems.0.Devices.Wallbox0.ControlEnabled',true);
    h.put('ems.0.Devices.Wallbox0.OutputActive',true);
    h.put('ems.0.Config.DHWParallelDistributionEnabled',true);
    h.put('ems.0.Config.WallboxStartDelay_s',0);
    h.put('ems.0.Config.WallboxCombinedMaxStep_A',1);
    h.put('ems.0.Devices.MyPV_DHW.Release',true);
    h.put('ems.0.Devices.MyPV_DHW.TemperaturePowerLimit_W',9000);
    h.put('DP_WB0_POWER',2.6);
    h.run('simulateDhwTarget = valueW => valueW');h.run('updateVehicles()');
    h.run('slowTargets.wallboxA[0]=10');
    h.run('updateSlowTargets(6000,[{valueW:6000},{valueW:0},{valueW:0}],{valueW:0})');
    assert.equal(h.run('realtimeParallelActive'),true);
    assert.equal(h.run('slowTargets.wallboxA[0]'),11);
    assert.equal(h.run('slowTargets.wallboxExpectedW[0]'),2600);
    assert.equal(h.run('slowTargets.dhwW'),3400);
    assert.equal(h.run('slowTargets.wallboxExpectedW[0]+slowTargets.dhwW'),6000);
});
test('combined wallbox ramp advances by only one ampere per slow cycle',()=>{
    const h=engine();h.run('updateVehicles()');
    const result=h.run('quantizeWallbox(5000,vehicleState(0),10,1,2300,{rampA:1,nearestAmp:true})');
    assert.equal(result.amps,11);
});
test('small surplus below wallbox minimum falls back completely to DHW',()=>{
    const h=engine();h.put('DP_DHW_PARALLEL_RELEASE',1);
    h.put('ems.0.Devices.Wallbox1.Present',false);h.put('ems.0.Devices.Wallbox2.Present',false);
    h.put('ems.0.Devices.MyPV_DHW.Release',true);
    h.put('ems.0.Devices.MyPV_DHW.TemperaturePowerLimit_W',9000);
    h.run('simulateDhwTarget = valueW => valueW');h.run('updateVehicles()');
    h.run('updateSlowTargets(700,[{valueW:0},{valueW:0},{valueW:0}],{valueW:0})');
    assert.equal(h.run('slowTargets.wallboxA[0]'),0);
    assert.equal(h.run('slowTargets.dhwW'),700);
});
test('PV-only wallbox requires stable surplus before it starts',()=>{
    const h=engine();h.put('DP_DHW_PARALLEL_RELEASE',1);
    h.put('ems.0.Devices.Wallbox1.Present',false);h.put('ems.0.Devices.Wallbox2.Present',false);
    h.put('ems.0.Devices.MyPV_DHW.Release',true);
    h.put('ems.0.Devices.MyPV_DHW.TemperaturePowerLimit_W',9000);
    h.put('ems.0.Config.WallboxStartReserve_W',300);h.put('ems.0.Config.WallboxStartDelay_s',30);
    h.run('simulateDhwTarget = valueW => valueW');h.run('updateVehicles()');
    h.run('updateSlowTargets(2000,[{valueW:0},{valueW:0},{valueW:0}],{valueW:0})');
    assert.equal(h.run('slowTargets.wallboxA[0]'),0);
    assert.equal(h.run('slowTargets.dhwW'),2000);
    h.run('wallboxStartCandidateSince[0]=Date.now()-10000');
    h.run('updateSlowTargets(1500,[{valueW:0},{valueW:0},{valueW:0}],{valueW:0})');
    assert.ok(h.run('wallboxStartCandidateSince[0]')>0);
    h.run('wallboxStartCandidateSince[0]=Date.now()-31000');
    h.run('updateSlowTargets(2000,[{valueW:0},{valueW:0},{valueW:0}],{valueW:0})');
    assert.ok(h.run('slowTargets.wallboxA[0]')>=6);
});
test('started wallbox keeps minimum current for configured minimum run time',()=>{
    const h=engine();h.put('DP_DHW_PARALLEL_RELEASE',1);
    h.put('ems.0.Devices.Wallbox1.Present',false);h.put('ems.0.Devices.Wallbox2.Present',false);
    h.put('ems.0.Devices.MyPV_DHW.Release',true);
    h.put('ems.0.Devices.MyPV_DHW.TemperaturePowerLimit_W',9000);
    h.put('ems.0.Config.WallboxStartReserve_W',0);h.put('ems.0.Config.WallboxStartDelay_s',0);
    h.put('ems.0.Config.WallboxMinimumRunTime_s',120);
    h.run('simulateDhwTarget = valueW => valueW');h.run('updateVehicles()');
    h.run('updateSlowTargets(2000,[{valueW:0},{valueW:0},{valueW:0}],{valueW:0})');
    assert.ok(h.run('slowTargets.wallboxA[0]')>=6);
    h.run('updateSlowTargets(500,[{valueW:0},{valueW:0},{valueW:0}],{valueW:0})');
    assert.equal(h.run('slowTargets.wallboxA[0]'),6);
    assert.equal(h.run('slowTargets.dhwW'),0);
    h.run('wallboxRunStartedAt[0]=Date.now()-121000');
    h.run('updateSlowTargets(500,[{valueW:0},{valueW:0},{valueW:0}],{valueW:0})');
    assert.equal(h.run('slowTargets.wallboxA[0]'),0);
    assert.equal(h.run('slowTargets.dhwW'),500);
});
test('productive minimum run time starts with the real wallbox output',()=>{
    const h=engine();h.put('DP_DHW_PARALLEL_RELEASE',1);
    h.put('ems.0.Devices.Wallbox1.Present',false);h.put('ems.0.Devices.Wallbox2.Present',false);
    h.put('ems.0.Devices.Wallbox0.ControlEnabled',true);
    h.put('ems.0.Devices.Wallbox0.OutputActive',false);
    h.put('ems.0.Devices.MyPV_DHW.Release',true);
    h.put('ems.0.Devices.MyPV_DHW.TemperaturePowerLimit_W',9000);
    h.put('ems.0.Config.WallboxStartReserve_W',0);h.put('ems.0.Config.WallboxStartDelay_s',0);
    h.put('ems.0.Config.WallboxMinimumRunTime_s',600);
    h.run('simulateDhwTarget = valueW => valueW');h.run('updateVehicles()');
    h.run('updateSlowTargets(2000,[{valueW:0},{valueW:0},{valueW:0}],{valueW:0})');
    assert.equal(h.run('wallboxRunStartedAt[0]'),0);
    h.put('ems.0.Devices.Wallbox0.OutputActive',true);
    h.run('updateSlowTargets(500,[{valueW:0},{valueW:0},{valueW:0}],{valueW:0})');
    assert.equal(h.run('slowTargets.wallboxA[0]'),6);
    assert.equal(h.states.get('ems.0.Vehicles.Wallbox0.MinimumRunTimeActive').val,true);
    assert.ok(h.states.get('ems.0.Vehicles.Wallbox0.MinimumRunTimeRemaining_s').val>=599);
});
test('productive wallbox never rearms start delay while minimum runtime is active',()=>{
    const h=engine();h.put('DP_DHW_PARALLEL_RELEASE',1);
    h.put('ems.0.Devices.Wallbox1.Present',false);h.put('ems.0.Devices.Wallbox2.Present',false);
    h.put('ems.0.Devices.Wallbox0.ControlEnabled',true);
    h.put('ems.0.Devices.Wallbox0.OutputActive',true);
    h.put('ems.0.Devices.MyPV_DHW.Release',true);
    h.put('ems.0.Devices.MyPV_DHW.TemperaturePowerLimit_W',9000);
    h.put('ems.0.Config.WallboxStartReserve_W',300);
    h.put('ems.0.Config.WallboxStartDelay_s',120);
    h.put('ems.0.Config.WallboxMinimumRunTime_s',600);
    h.run('simulateDhwTarget = valueW => valueW');h.run('updateVehicles()');
    h.run('updateSlowTargets(500,[{valueW:0},{valueW:0},{valueW:0}],{valueW:0})');
    assert.equal(h.run('slowTargets.wallboxA[0]'),6);
    assert.equal(h.run('wallboxStartCandidateSince[0]'),0);
    assert.equal(h.states.get('ems.0.Vehicles.Wallbox0.StartDelayActive').val,false);
    assert.equal(h.states.get('ems.0.Vehicles.Wallbox0.StartDelayRemaining_s').val,0);
    assert.equal(h.states.get('ems.0.Vehicles.Wallbox0.MinimumRunTimeActive').val,true);
    assert.ok(h.states.get('ems.0.Vehicles.Wallbox0.MinimumRunTimeRemaining_s').val>=599);
});
test('restart handoff restarts productive minimum runtime without OutputActive edge',()=>{
    const h=engine();h.put('DP_DHW_PARALLEL_RELEASE',1);
    h.put('ems.0.Devices.Wallbox1.Present',false);h.put('ems.0.Devices.Wallbox2.Present',false);
    h.put('ems.0.Devices.Wallbox0.ControlEnabled',true);
    h.put('ems.0.Devices.Wallbox0.OutputActive',true);
    h.put('ems.0.Config.WallboxMinimumRunTime_s',600);
    h.put('ems.0.Control.RestartHandoffSince',Date.now());
    h.run('simulateDhwTarget = valueW => valueW');h.run('updateVehicles()');
    h.run('wallboxOutputWasActive[0]=true;wallboxRunStartedAt[0]=Date.now()-700000');
    h.run('updateSlowTargets(500,[{valueW:0},{valueW:0},{valueW:0}],{valueW:0})');
    assert.equal(h.run('slowTargets.wallboxA[0]'),6);
    assert.equal(h.states.get('ems.0.Vehicles.Wallbox0.MinimumRunTimeActive').val,true);
    assert.ok(h.states.get('ems.0.Vehicles.Wallbox0.MinimumRunTimeRemaining_s').val>=599);
});
test('binding grid-operator budget overrides wallbox minimum run time',()=>{
    const h=engine();h.put('ems.0.Devices.Wallbox1.Present',false);
    h.put('ems.0.Devices.Wallbox2.Present',false);
    h.put('ems.0.Config.WallboxStartReserve_W',0);h.put('ems.0.Config.WallboxStartDelay_s',0);
    h.put('ems.0.Config.WallboxMinimumRunTime_s',120);h.run('updateVehicles()');
    h.run('updateSlowTargets(2000,[{valueW:0},{valueW:0},{valueW:0}],{valueW:0})');
    assert.ok(h.run('slowTargets.wallboxA[0]')>=6);
    h.run('updateSlowTargets(500,[{valueW:0},{valueW:0},{valueW:0}],{valueW:0},1000)');
    assert.equal(h.run('slowTargets.wallboxA[0]'),0);
});
test('fresh allocation below 4 kW keeps 50/50 off and gives DHW only the ampere remainder',()=>{
    const h=engine();h.put('DP_DHW_PARALLEL_RELEASE',1);
    h.put('ems.0.Devices.Wallbox1.Present',false);h.put('ems.0.Devices.Wallbox2.Present',false);
    h.put('ems.0.Devices.MyPV_DHW.Release',true);
    h.put('ems.0.Devices.MyPV_DHW.TemperaturePowerLimit_W',9000);
    h.put('ems.0.Config.DHWParallelDistributionEnabled',true);
    h.put('ems.0.Config.WallboxStartReserve_W',0);h.put('ems.0.Config.WallboxStartDelay_s',0);
    h.run('simulateDhwTarget = valueW => valueW');h.run('updateVehicles()');
    for(let i=0;i<3;i++)h.run('updateSlowTargets(3500,[{valueW:0},{valueW:0},{valueW:0}],{valueW:0})');
    assert.equal(h.run('realtimeParallelActive'),false);
    assert.equal(h.run('slowTargets.wallboxA[0]'),15);
    assert.equal(h.run('slowTargets.wallboxW[0]'),3450);
    assert.equal(h.run('slowTargets.dhwW'),50);
});
test('50/50 hysteresis starts at 4 kW, stays active down to 3 kW and stops below 3 kW',()=>{
    const h=engine();h.put('DP_DHW_PARALLEL_RELEASE',1);
    h.put('ems.0.Devices.Wallbox1.Present',false);h.put('ems.0.Devices.Wallbox2.Present',false);
    h.put('ems.0.Devices.MyPV_DHW.Release',true);
    h.put('ems.0.Devices.MyPV_DHW.TemperaturePowerLimit_W',9000);
    h.put('ems.0.Config.DHWParallelDistributionEnabled',true);
    h.put('ems.0.Config.WallboxStartReserve_W',0);h.put('ems.0.Config.WallboxStartDelay_s',0);
    h.run('simulateDhwTarget = valueW => valueW');h.run('updateVehicles()');
    h.run('updateSlowTargets(4000,[{valueW:0},{valueW:0},{valueW:0}],{valueW:0})');
    assert.equal(h.run('realtimeParallelActive'),true);
    h.run('updateSlowTargets(3500,[{valueW:0},{valueW:0},{valueW:0}],{valueW:0})');
    assert.equal(h.run('realtimeParallelActive'),true);
    assert.ok(h.run('slowTargets.dhwW')>0);
    h.run('updateSlowTargets(2900,[{valueW:0},{valueW:0},{valueW:0}],{valueW:0})');
    assert.equal(h.run('realtimeParallelActive'),false);
    assert.ok(h.run('slowTargets.wallboxA[0]')>=6);
    assert.ok(h.run('slowTargets.dhwW')<230);
});
test('50/50 allocation settles within one wallbox ampere while DHW closes the residual',()=>{
    const h=engine();h.put('DP_DHW_PARALLEL_RELEASE',1);
    h.put('ems.0.Devices.Wallbox1.Present',false);h.put('ems.0.Devices.Wallbox2.Present',false);
    h.put('ems.0.Devices.Wallbox0.ControlEnabled',true);
    h.put('ems.0.Devices.Wallbox0.OutputActive',true);
    h.put('ems.0.Config.DHWParallelDistributionEnabled',true);
    h.put('ems.0.Config.WallboxStartDelay_s',0);
    h.put('ems.0.Config.WallboxCombinedMaxStep_A',1);
    h.put('ems.0.Devices.MyPV_DHW.Release',true);
    h.put('ems.0.Devices.MyPV_DHW.TemperaturePowerLimit_W',9000);
    h.run('simulateDhwTarget = valueW => valueW');h.run('updateVehicles()');
    for(let cycle=0;cycle<12;cycle++) {
        h.run('updateSlowTargets(6000,[{valueW:6000},{valueW:0},{valueW:0}],{valueW:0})');
        h.put('DP_WB0_POWER',h.run('slowTargets.wallboxW[0]')/1000);
    }
    assert.equal(h.run('realtimeParallelActive'),true);
    assert.ok(Math.abs(h.run('slowTargets.wallboxExpectedW[0]')-3000)<=230);
    assert.ok(Math.abs(h.run('slowTargets.dhwW')-3000)<=230);
    assert.equal(h.run('slowTargets.wallboxExpectedW[0]+slowTargets.dhwW'),6000);
});
test('minimum SoC changes keep a released running wallbox selected',()=>{
    const h=engine();h.put('DP_DHW_PARALLEL_RELEASE',1);
    h.put('ems.0.Devices.Wallbox1.Present',false);h.put('ems.0.Devices.Wallbox2.Present',false);
    h.put('ems.0.Config.WallboxStartDelay_s',0);h.run('updateVehicles()');
    h.run('updateSlowTargets(2900,[{valueW:0},{valueW:0},{valueW:0}],{valueW:0})');
    assert.ok(h.run('slowTargets.wallboxA[0]')>=6);
    h.put('DP_WB0_MIN_SOC',40);h.run('updateVehicles()');
    h.run('updateSlowTargets(2900,[{valueW:0},{valueW:0},{valueW:0}],{valueW:0})');
    assert.ok(h.run('slowTargets.wallboxA[0]')>=6);
    h.put('DP_WB0_MIN_SOC',60);h.run('updateVehicles()');
    h.run('updateSlowTargets(2900,[{valueW:0},{valueW:0},{valueW:0}],{valueW:0})');
    assert.ok(h.run('slowTargets.wallboxA[0]')>=6);
});
test('higher target SoC keeps charging; only an already reached target revokes release',()=>{
    const h=engine();h.run('updateVehicles()');
    assert.equal(h.run('vehicleState(0).release'),true);
    h.put('DP_WB0_TARGET',90);h.run('updateVehicles()');
    assert.equal(h.run('vehicleState(0).release'),true);
    h.put('DP_WB0_TARGET',50);h.run('updateVehicles()');
    assert.equal(h.run('vehicleState(0).release'),false);
});

test('production excludes priority WB0 with only an observer release; WB2 and EHZ retain budget',()=>{
    const h=productionEngine({wallboxPriority:0});
    h.run('updateSlowTargets(6000,[{valueW:6000},{valueW:0},{valueW:0}],{valueW:0})');
    assert.equal(h.states.get('ems.0.Control.SelectedWallbox').val,2);
    assert.equal(h.run('slowTargets.wallboxW[0]'),0);
    assert.equal(h.run('slowTargets.wallboxA[2]'),6);
    assert.equal(h.run('slowTargets.dhwW'),4620);
    assert.equal(h.run('vehicleState(0).release'),true,'forecast still sees observer vehicle');
});
test('observer realtime retains all configured vehicles when master is off',()=>{
    const h=productionEngine({wallboxPriority:0});
    h.put('ems.0.System.RealOutputsEnabled',false);
    assert.equal(h.run('selectRealtimeWallboxes([{valueW:0},{valueW:0},{valueW:0}])[0].wb'),0);
});
test('EHZ-only production cannot lose surplus to unarmed forecast wallboxes or heating',()=>{
    const h=productionEngine({wb2ControlEnabled:false});
    h.run('updateSlowTargets(4000,[{valueW:4000},{valueW:4000},{valueW:4000}],{valueW:4000})');
    assert.equal(h.states.get('ems.0.Control.SelectedWallbox').val,-1);
    assert.equal(h.run('slowTargets.heatingW'),0);
    assert.equal(h.run('slowTargets.dhwW'),4000);
    assert.equal(h.run('slowTargets.wallboxW.reduce((sum,w)=>sum+w,0)'),0);
});
test('production scope fails closed without single/combined/multi commissioning',()=>{
    const cases=[
        {wb2ProductionArmed:false},
        {combinedProductionArmed:false},
        {wb0ControlEnabled:true,wb0ProductionArmed:true,multiWallboxAlphaArmed:false},
        {wb0ControlEnabled:true,wb0ProductionArmed:false,multiWallboxAlphaArmed:true},
        {globalWriteEnabled:false}
    ];
    for(const config of cases) {
        const h=productionEngine(config);
        h.run('updateSlowTargets(6000,[{valueW:6000},{valueW:6000},{valueW:6000}],{valueW:0})');
        assert.equal(h.run('slowTargets.wallboxW.reduce((sum,w)=>sum+w,0)'),0,JSON.stringify(config));
        assert.equal(h.run('slowTargets.dhwW'),0,JSON.stringify(config));
    }
});
test('disabled productive EHZ does not steal a priority wallbox budget',()=>{
    const h=productionEngine({dhwControlEnabled:false});
    h.put('ems.0.Devices.MyPV_DHW.MustHeat',true);
    h.run('updateSlowTargets(4000,[{valueW:0},{valueW:0},{valueW:4000}],{valueW:0})');
    assert.equal(h.run('slowTargets.dhwW'),0);
    assert.equal(h.run('slowTargets.wallboxA[2]'),6);
});
test('unowned stale active flag cannot override the configured priority',()=>{
    const h=engine({wallboxPriority:1});
    h.put('ems.0.Devices.Wallbox0.OutputActive',true);
    h.put('ems.0.Devices.Wallbox0.OutputOwned',false);h.run('updateVehicles()');
    assert.equal(h.run('selectRealtimeWallboxes([{valueW:0},{valueW:0},{valueW:0}])[0].wb'),1);
});
test('production ramp uses confirmed current and cannot wind up while feedback is delayed',()=>{
    const h=productionEngine({dhwControlEnabled:false});
    h.put('ems.0.Devices.Wallbox2.OutputOwned',true);
    h.put('ems.0.Devices.Wallbox2.OutputActive',true);
    h.put('ems.0.Devices.Wallbox2.OutputCommand_A',6);
    h.put('DP_WB2_POWER',1.38);
    for(let cycle=0;cycle<5;cycle++) {
        h.run('updateSlowTargets(7000,[{valueW:0},{valueW:0},{valueW:7000}],{valueW:0})');
        assert.equal(h.run('slowTargets.wallboxA[2]'),12);
    }
});
test('elapsed productive start countdown stays latched while EHZ handoff is still pending',()=>{
    const h=productionEngine();h.put('ems.0.Config.WallboxStartDelay_s',120);
    h.run('wallboxStartCandidateSince[2]=Date.now()-121000');
    for(let cycle=0;cycle<5;cycle++) {
        h.run('updateSlowTargets(6000,[{valueW:0},{valueW:0},{valueW:6000}],{valueW:0})');
        assert.equal(h.run('slowTargets.wallboxA[2]'),6);
        assert.equal(h.states.get('ems.0.Vehicles.Wallbox2.StartDelayActive').val,false);
    }
    h.run('updateSlowTargets(500,[{valueW:0},{valueW:0},{valueW:0}],{valueW:0})');
    assert.equal(h.run('wallboxStartCandidateSince[2]'),0,'real shortage must reset the ready latch');
});

function vehicleHandoffFixture({alreadyActive=false,foreign=false,shadow=false}={}) {
    const h=productionEngine({dhwControlEnabled:false,wb0ControlEnabled:true,wb0ProductionArmed:true,
        multiWallboxAlphaArmed:true,wallboxPrioritySource:'external',wallboxPriority:-2,
        wb0AmpereFeedbackId:'wb0.feedback',wb0AllowOutputId:'wb0.allow',
        wb2AmpereFeedbackId:'wb2.feedback',wb2AllowOutputId:'wb2.allow'});
    const clock={now:Date.now()};
    h.ctx.Date=class extends Date {static now(){return clock.now;}};
    const state=(id,val,metadata={})=>h.states.set(id,{val,ack:true,q:0,ts:clock.now,...metadata});
    h.put('ems.0.Control.Enabled',true);h.put('ems.0.System.DataValid',true);h.put('ems.0.Plan.Valid',true);
    h.put('ems.0.Config.WallboxStartDelay_s',120);h.put('ems.0.Config.WallboxStartReserve_W',300);
    state('DP_WB_PRIORITY',-1);
    for(let wb=0;wb<3;wb++) {
        for(const [key,value] of Object.entries({OutputActive:false,OutputOwned:false,
            OutputCommand_A:0,OutputPhases:1,OutputFault:''}))state(`ems.0.Devices.Wallbox${wb}.${key}`,value);
        state(`DP_WB${wb}_POWER`,0);
        for(let phase=1;phase<=3;phase++)state(`DP_WB${wb}_L${phase}_A`,0);
        state(`wb${wb}.feedback`,0);state(`wb${wb}.allow`,0);
    }
    if(shadow) {
        h.ctx.getActualState=id=>h.states.get(id);
        h.ctx.shadowElectricalResponseValid=true;
    }
    const active=(wb,owned=true)=>{
        state(`ems.0.Devices.Wallbox${wb}.OutputActive`,true);
        state(`ems.0.Devices.Wallbox${wb}.OutputOwned`,owned);
        state(`ems.0.Devices.Wallbox${wb}.OutputCommand_A`,13);
        state(`DP_WB${wb}_POWER`,2.99);state(`DP_WB${wb}_L1_A`,13);
        state(`wb${wb}.feedback`,13);state(`wb${wb}.allow`,1);
    };
    const advance=ms=>{
        clock.now+=ms;
        for(const [id,value] of h.states) {
            if(/^DP_WB[012]_(CAR|POWER|L[123]_A)$/.test(id)||/^wb[012]\.(feedback|allow)$/.test(id))
                h.states.set(id,{...value,ts:clock.now});
        }
    };
    const cycle=(watts=6000,cap=Infinity)=>h.run(`updateSlowTargets(${watts},
        [{valueW:0},{valueW:0},{valueW:7000}],{valueW:0},${cap})`);
    if(alreadyActive||foreign)active(2,!foreign);
    cycle();
    if(!alreadyActive&&!foreign) {advance(5000);active(2);cycle();}
    const choose=(index=0,watts=6000,cap=Infinity)=>{
        advance(1000);state('DP_WB_PRIORITY',index,{ack:false});cycle(watts,cap);
    };
    const diagnostic=()=>JSON.parse(h.states.get('ems.0.Control.Wallbox0.AllocationDiagnostics_JSON').val).start;
    return {...h,clock,state,active,advance,cycle,choose,diagnostic};
}

test('observed running donor prepares manual vehicle handoff without a second full start delay',()=>{
    const h=vehicleHandoffFixture();h.choose();
    assert.ok(h.run('slowTargets.wallboxA[0]')>=6);
    assert.equal(h.run('slowTargets.wallboxA[2]'),0);
    let d=h.diagnostic();assert.equal(d.reason,'prepared-vehicle-handoff');
    assert.equal(d.vehicleHandoff.eligible,true);assert.equal(d.vehicleHandoff.from,2);
    assert.equal(d.vehicleHandoff.to,0);assert.equal(d.startDelayRemainingS,0);
    const deadline=d.vehicleHandoff.until;
    h.advance(5000);h.cycle();d=h.diagnostic();
    assert.equal(d.vehicleHandoff.until,deadline,'repeated allocation cannot extend the preparation');
    assert.equal(d.vehicleHandoff.eligible,true);
});

test('valid target SoC end can prepare the next vehicle while old ownership still waits for OFF',()=>{
    const h=vehicleHandoffFixture();h.advance(1000);h.state('DP_WB2_SOC',80);h.cycle();
    assert.equal(h.states.get('ems.0.Control.SelectedWallbox').val,0);
    assert.equal(h.states.get('ems.0.Devices.Wallbox2.OutputOwned').val,true,'selection never clears physical ownership');
    assert.ok(h.run('slowTargets.wallboxA[0]')>=6);
    assert.equal(h.diagnostic().vehicleHandoff.eligible,true);
    assert.equal(h.diagnostic().vehicleHandoff.from,2);
});

test('cached startup or foreign real charging cannot donate a vehicle start qualification',()=>{
    for(const config of [{alreadyActive:true},{foreign:true}]) {
        const h=vehicleHandoffFixture(config);h.choose();
        assert.equal(h.run('slowTargets.wallboxA[0]'),0,JSON.stringify(config));
        assert.equal(h.diagnostic().vehicleHandoff.eligible,false);
        assert.equal(h.diagnostic().startDelayRemainingS,120);
    }
});

test('old active metadata predating the session stopped observation cannot qualify a donor',()=>{
    const h=vehicleHandoffFixture();
    h.run('resetSlowTargets()');h.state('ems.0.Devices.Wallbox2.OutputActive',false);
    h.state('ems.0.Devices.Wallbox2.OutputOwned',false);h.cycle();
    const oldTs=h.clock.now-1000;h.advance(1000);h.active(2);
    h.states.get('ems.0.Devices.Wallbox2.OutputActive').ts=oldTs;
    h.states.get('ems.0.Devices.Wallbox2.OutputCommand_A').ts=oldTs;
    h.cycle();h.choose();
    assert.equal(h.diagnostic().vehicleHandoff.eligible,false);
    assert.equal(h.diagnostic().startDelayRemainingS,120);
});

test('retained ownership claim stays valid while active command evidence refreshes during a long charge',()=>{
    const h=vehicleHandoffFixture();
    const claimTs=h.states.get('ems.0.Devices.Wallbox2.OutputOwned').ts;
    for(let tick=0;tick<10;tick++){
        h.advance(5000);
        h.state('ems.0.Devices.Wallbox2.OutputActive',true);
        h.state('ems.0.Devices.Wallbox2.OutputCommand_A',13);
        h.cycle();
    }
    assert.equal(h.states.get('ems.0.Devices.Wallbox2.OutputOwned').ts,claimTs);
    h.choose();assert.equal(h.diagnostic().vehicleHandoff.eligible,true);
});

test('stale active or current-command heartbeat after a qualifying session start cannot donate',()=>{
    for(const key of ['OutputActive','OutputCommand_A']) {
        const h=vehicleHandoffFixture();
        h.states.get(`ems.0.Devices.Wallbox2.${key}`).ts=h.clock.now-60000;
        h.choose();
        assert.equal(h.diagnostic().vehicleHandoff.eligible,false,key);
        assert.equal(h.diagnostic().startDelayRemainingS,120);
    }
});

test('initial handoff budget needs reserve and cannot acquire the shortcut later from the same donor',()=>{
    for(const [watts,cap] of [[1379,Infinity],[1500,Infinity],[6000,1000]]) {
        const h=vehicleHandoffFixture();h.choose(0,watts,cap);
        assert.equal(h.diagnostic().vehicleHandoff.eligible,false,`${watts}/${cap}`);
        h.advance(1000);h.cycle();
        assert.equal(h.diagnostic().vehicleHandoff.eligible,false);
        assert.equal(h.run('slowTargets.wallboxA[0]'),0,'restored budget must use ordinary qualification');
    }
});

test('vehicle handoff keeps minimum-budget hysteresis but revokes permanently below minimum',()=>{
    const h=vehicleHandoffFixture();h.choose();
    h.advance(1000);h.cycle(1500);assert.equal(h.diagnostic().vehicleHandoff.eligible,true);
    h.advance(1000);h.cycle(1379);assert.equal(h.diagnostic().vehicleHandoff.eligible,false);
    h.advance(1000);h.cycle(6000);
    assert.equal(h.diagnostic().vehicleHandoff.eligible,false);
    assert.equal(h.run('slowTargets.wallboxA[0]'),0);
    assert.equal(h.diagnostic().startDelayRemainingS,120);
});

test('unknown current-frame shadow response cannot qualify or retain a vehicle handoff',()=>{
    for(const when of ['initial','during']) {
        const h=vehicleHandoffFixture({shadow:true});
        if(when==='initial')h.ctx.shadowElectricalResponseValid=false;
        h.choose();
        if(when==='during'){h.ctx.shadowElectricalResponseValid=false;h.advance(1000);h.cycle();}
        assert.equal(h.diagnostic().vehicleHandoff.eligible,false,when);
        h.ctx.shadowElectricalResponseValid=true;h.advance(1000);h.cycle();
        assert.equal(h.diagnostic().vehicleHandoff.eligible,false);
        assert.equal(h.run('slowTargets.wallboxA[0]'),0);
    }
});

test('vehicle handoff expires and phase, price, source, eligibility or reset loss cannot renew it',()=>{
    for(const cause of ['phase','price','source','donor-source','release','soc','fault','control','gap','expiry','reset']) {
        const h=vehicleHandoffFixture();h.choose();assert.equal(h.diagnostic().vehicleHandoff.eligible,true);
        h.advance(1000);
        if(cause==='phase') {
            h.state('ems.0.Vehicles.Wallbox0.PhaseSwitchEnabled',true);
            h.state('ems.0.Vehicles.Wallbox0.MaximumPhases',3);
            h.run('stableWallboxPhases[0]=3');
        }
        if(cause==='price')h.state('ems.0.Config.Wallbox0PriceChargingEnabled',true);
        if(cause==='source')h.states.get('DP_WB0_L1_A').q=64;
        if(cause==='donor-source')h.states.get('DP_WB2_L1_A').q=64;
        if(cause==='release')h.state('DP_WB0_ALLOW',false);
        if(cause==='soc')h.state('DP_WB0_SOC',80);
        if(cause==='fault')h.state('ems.0.Devices.Wallbox0.OutputFault','fault');
        if(cause==='control')h.state('ems.0.System.DataValid',false);
        if(cause==='gap')h.advance(11000);
        if(cause==='expiry')h.advance(300000);
        if(cause==='reset')h.run('resetSlowTargets()');
        h.cycle();
        const pending=h.run('wallboxVehicleHandoff');
        assert.ok(!pending||!pending.qualified,cause);
        if(cause!=='release'&&cause!=='soc')assert.equal(h.run('slowTargets.wallboxA[0]'),0,cause);
    }
});

function sequenceResumeFixture() {
    const h=productionEngine({dhwControlEnabled:false});
    const startedAt=Date.now();
    h.ctx.resumeNow=startedAt;
    const state=(suffix,value)=>h.states.set(suffix,{val:value,ts:h.ctx.resumeNow,ack:true});
    const advance=milliseconds=>{
        h.ctx.resumeNow+=milliseconds;
        state('DP_WB2_CAR',2);state('DP_WB2_SOC',50);
    };
    h.put('ems.0.Control.Enabled',true);
    h.put('ems.0.System.DataValid',true);h.put('ems.0.Plan.Valid',true);
    h.put('ems.0.Config.WallboxStartDelay_s',120);
    h.put('ems.0.Config.WallboxStartReserve_W',300);
    state('ems.0.Devices.Wallbox2.OutputOwned',true);
    state('ems.0.Devices.Wallbox2.OutputActive',true);
    state('ems.0.Devices.Wallbox2.OutputCommand_A',6);
    state('ems.0.Devices.Wallbox2.SequenceResumePending',false);
    state('ems.0.Devices.Wallbox2.SequenceResumeUntil',0);
    h.run('resumeVehicle=vehicleState(2)');
    const cycle=(watts=2000,cap=7360,price=false,phases=1,valid=true,selected=true)=>h.run(
        `stabilizedWallboxPower(2,${watts},resumeVehicle,0,${phases},resumeNow,${cap},${price},`+
        `{selected:${selected},valid:${valid}})`);
    const stop=()=>{
        state('ems.0.Devices.Wallbox2.OutputActive',false);
        state('ems.0.Devices.Wallbox2.SequenceResumePending',true);
        state('ems.0.Devices.Wallbox2.SequenceResumeUntil',h.ctx.resumeNow+65000);
    };
    const diagnostic=()=>h.run('wallboxStartDiagnostics[2]');
    return {...h,state,advance,cycle,stop,diagnostic};
}

test('same selected owned charge resumes without another start delay after a bounded peer interlock',()=>{
    const h=sequenceResumeFixture();
    assert.equal(h.cycle(),2000,'the engine must first observe the active owned output');
    h.advance(5000);h.stop();
    assert.equal(h.cycle(1400),1400,'prepared continuation needs the real minimum, not a new start reserve');
    assert.equal(h.diagnostic().reason,'prepared-sequence-resume');
    assert.equal(h.diagnostic().sequenceResume.eligible,true);
    assert.equal(h.run('wallboxStartCandidateSince[2]'),0);
    h.advance(5000);
    assert.equal(h.cycle(1600),1600);
    assert.equal(h.diagnostic().sequenceResume.remainingS,60);
    assert.equal(h.states.get('ems.0.Devices.Wallbox2.OutputActive').val,false,
        'a prepared target does not claim a physical start or acknowledge OFF');
});

test('a resume token without prior owned active evidence never skips initial qualification',()=>{
    for(const cause of ['unobserved','not-owned','virtual-only']) {
        const h=sequenceResumeFixture();
        if(cause==='not-owned')h.state('ems.0.Devices.Wallbox2.OutputOwned',false);
        if(cause==='virtual-only')h.state('ems.0.Devices.Wallbox2.OutputActive',false);
        if(cause!=='unobserved')h.cycle();
        h.advance(5000);h.stop();
        assert.equal(h.cycle(),0,cause);
        assert.equal(h.diagnostic().sequenceResume.eligible,false,cause);
        assert.equal(h.diagnostic().reason,'start-delay',cause);
    }
});

test('budget or hard cap loss revokes resume until a new observed active edge',()=>{
    for(const capLoss of [false,true]) {
        const h=sequenceResumeFixture();h.cycle();h.advance(5000);h.stop();
        assert.ok(h.cycle()>0);
        h.advance(5000);
        assert.equal(capLoss?h.cycle(2000,1000):h.cycle(1000),0);
        assert.equal(h.diagnostic().sequenceResume.qualified,false);
        h.advance(5000);
        assert.equal(h.cycle(),0,'a still-true token cannot replenish revoked readiness');
        assert.equal(h.diagnostic().reason,'start-delay');
        h.state('ems.0.Devices.Wallbox2.SequenceResumePending',false);
        h.state('ems.0.Devices.Wallbox2.OutputActive',true);
        h.state('ems.0.Devices.Wallbox2.OutputOwned',true);
        assert.ok(h.cycle()>0);
        h.advance(5000);h.stop();
        assert.ok(h.cycle()>0,'a newly observed active sequence can qualify a later continuation');
    }
});

test('ineligible vehicle, invalid data, phase or price changes cannot retain resume qualification',()=>{
    for(const cause of ['selection','release','disconnect','soc','target','car-quality',
        'output-quality','fault','data','phase','price','price-session']) {
        const h=sequenceResumeFixture();h.cycle(2000,7360,cause==='price');
        h.advance(5000);h.stop();
        if(cause==='release')h.ctx.resumeVehicle.release=false;
        if(cause==='disconnect')h.ctx.resumeVehicle.connected=false;
        if(cause==='soc')h.ctx.resumeVehicle.socValid=false;
        if(cause==='target')h.state('DP_WB2_SOC',80);
        if(cause==='car-quality')h.states.get('DP_WB2_CAR').q=64;
        if(cause==='output-quality')h.states.get('ems.0.Devices.Wallbox2.OutputActive').ack=false;
        if(cause==='fault')h.state('ems.0.Devices.Wallbox2.OutputFault','Kommunikationsfehler');
        if(cause==='price-session')h.ctx.resumeVehicle.priceSessionId='new-plug-session';
        if(cause==='phase'){
            h.ctx.resumeVehicle.phaseSwitchEnabled=true;h.ctx.resumeVehicle.maximumPhases=3;
        }
        const result=h.cycle(cause==='phase'?5000:2000,7360,false,cause==='phase'?3:1,
            cause!=='data',cause!=='selection');
        assert.equal(result,0,cause);
        assert.equal(h.diagnostic().sequenceResume.eligible,false,cause);
        assert.equal(h.diagnostic().sequenceResume.qualified,false,cause);
    }
});

test('resume expires on a missed observation, fixed deadline or restart and cannot be extended',()=>{
    for(const cause of ['gap','expiry','extension','reset']) {
        const h=sequenceResumeFixture();h.cycle();h.advance(5000);h.stop();
        assert.ok(h.cycle()>0);
        if(cause==='gap')h.advance(10000);
        if(cause==='expiry') {
            for(let tick=0;tick<12;tick++){h.advance(5000);assert.ok(h.cycle()>0);}
            h.advance(5000);
        }
        if(cause==='extension') {
            h.advance(5000);
            h.state('ems.0.Devices.Wallbox2.SequenceResumeUntil',h.ctx.resumeNow+65000);
        }
        if(cause==='reset')h.run('resetSlowTargets()');
        assert.equal(h.cycle(),0,cause);
        assert.equal(h.diagnostic().sequenceResume.eligible,false,cause);
        assert.equal(h.diagnostic().sequenceResume.qualified,false,cause);
    }
});

test('allocator does not mistake a stopped peer-interlocked virtual target for running output',()=>{
    for(const token of ['unqualified','expired','cleared']) {
        const h=productionEngine({dhwControlEnabled:false});
        h.put('ems.0.Config.WallboxStartDelay_s',120);
        h.put('ems.0.Devices.Wallbox2.OutputOwned',true);
        h.put('ems.0.Devices.Wallbox2.OutputActive',false);
        h.put('ems.0.Devices.Wallbox2.SequenceResumePending',token!=='cleared');
        h.put('ems.0.Devices.Wallbox2.SequenceResumeUntil',token==='expired'?Date.now()-1:Date.now()+65000);
        h.run('slowTargets.wallboxA[2]=6');
        h.run('updateSlowTargets(4000,[{valueW:0},{valueW:0},{valueW:4000}],{valueW:0})');
        assert.equal(h.run('slowTargets.wallboxA[2]'),0,token);
        const diag=JSON.parse(h.states.get('ems.0.Control.Wallbox2.AllocationDiagnostics_JSON').val);
        assert.equal(diag.start.sequenceResume.eligible,false,token);
        assert.equal(diag.start.reason,'start-delay',token);
    }
});

test('feedback compensation cannot exceed binding nominal LPC wattage',()=>{
    const h=productionEngine({dhwControlEnabled:false});
    h.put('ems.0.Devices.Wallbox2.OutputOwned',true);
    h.put('ems.0.Devices.Wallbox2.OutputActive',true);
    h.put('ems.0.Devices.Wallbox2.OutputCommand_A',20);
    h.put('DP_WB2_POWER',2.3);
    h.run('updateSlowTargets(7000,[{valueW:0},{valueW:0},{valueW:7000}],{valueW:0},4200)');
    assert.ok(h.run('slowTargets.wallboxW[2]')<=4200);
    assert.equal(h.run('slowTargets.wallboxA[2]'),18);
});
test('productive common LPC cap includes EHZ and the next WB current command',()=>{
    const h=productionEngine();h.put('DP_DHW_PARALLEL_RELEASE',true);
    h.put('ems.0.Devices.Wallbox2.OutputOwned',true);
    h.put('ems.0.Devices.Wallbox2.OutputActive',true);
    h.put('ems.0.Devices.Wallbox2.OutputCommand_A',6);
    h.put('DP_WB2_POWER',1.38);
    h.run('updateSlowTargets(9000,[{valueW:0},{valueW:0},{valueW:9000}],{valueW:0},4200)');
    assert.ok(h.run('slowTargets.wallboxW[2]+slowTargets.dhwW')<=4200);
    assert.ok(h.run('slowTargets.wallboxExpectedW[2]+slowTargets.dhwW')<=4200);
    assert.equal(h.run('slowTargets.wallboxA[2]'),7);
    assert.equal(h.run('slowTargets.dhwW'),2590);
});
test('productive soft shortfall remains visible to stop timer and reserves held current for EHZ',()=>{
    const h=productionEngine();
    h.put('ems.0.Config.WallboxMinimumRunTime_s',600);
    h.put('ems.0.Devices.Wallbox2.OutputOwned',true);
    h.put('ems.0.Devices.Wallbox2.OutputActive',true);
    h.put('ems.0.Devices.Wallbox2.OutputCommand_A',6);
    h.put('ems.0.Devices.Wallbox2.OutputPhases',1);
    h.put('DP_WB2_POWER',1.38);
    h.run('updateSlowTargets(500,[{valueW:0},{valueW:0},{valueW:0}],{valueW:0})');
    assert.equal(h.run('slowTargets.wallboxA[2]'),0,'output controller owns actual 6 A hold');
    assert.equal(h.run('slowTargets.wallboxExpectedW[2]'),1380);
    assert.equal(h.run('slowTargets.dhwW'),0);
    assert.equal(h.states.get('ems.0.Vehicles.Wallbox2.MinimumRunTimeActive').val,true);
    assert.equal(h.states.get('ems.0.Control.SelectedWallbox').val,2);
});
test('next car waits for owned stopping car and EHZ only receives unused residual',()=>{
    const h=productionEngine({wb0ControlEnabled:true,wb0ProductionArmed:true,multiWallboxAlphaArmed:true});
    h.put('ems.0.Devices.Wallbox2.OutputOwned',true);
    h.put('ems.0.Devices.Wallbox2.OutputActive',false);
    h.put('DP_WB2_POWER',1.38);h.put('DP_WB2_SOC',80);h.run('updateVehicles()');
    h.run('updateSlowTargets(4000,[{valueW:4000},{valueW:0},{valueW:0}],{valueW:0})');
    assert.equal(h.states.get('ems.0.Control.SelectedWallbox').val,-1);
    assert.equal(h.run('slowTargets.wallboxExpectedW[2]'),1380);
    assert.equal(h.run('slowTargets.dhwW'),2620);
    h.put('ems.0.Devices.Wallbox2.OutputOwned',false);h.put('DP_WB2_POWER',0);
    h.run('updateSlowTargets(4000,[{valueW:4000},{valueW:0},{valueW:0}],{valueW:0})');
    assert.equal(h.states.get('ems.0.Control.SelectedWallbox').val,0);
    assert.equal(h.run('slowTargets.wallboxA[0]'),6);
});
test('parallel thresholds use stable requested phase mode, not unadopted plan recommendation',()=>{
    const h=engine({wb2PhaseControlMode:'ems',phaseSwitchMinHoldMin:30});
    h.put('ems.0.Devices.Wallbox0.Present',false);h.put('ems.0.Devices.Wallbox1.Present',false);
    h.put('ems.0.Vehicles.Wallbox2.PhaseSwitchEnabled',true);
    h.put('ems.0.Vehicles.Wallbox2.MaximumPhases',3);
    h.put('ems.0.Devices.MyPV_DHW.Release',true);
    h.put('ems.0.Devices.MyPV_DHW.TemperaturePowerLimit_W',9000);
    h.put('ems.0.Config.DHWParallelDistributionEnabled',true);h.put('DP_DHW_PARALLEL_RELEASE',1);
    h.run('simulateDhwTarget=valueW=>valueW;updateVehicles();stableWallboxPhases[2]=3;lastPhaseChangeAt[2]=Date.now()');
    h.run('updateSlowTargets(6000,[{valueW:0},{valueW:0},{valueW:6000,phases:1}],{valueW:0})');
    assert.equal(h.run('realtimeParallelActive'),false);
    assert.match(h.states.get('ems.0.Control.ParallelDistributionThresholds').val,/3-phasig/);
});
test('productive uncontrolled loads are not reconstructed as reclaimable PV surplus',()=>{
    const h=productionEngine({wb2ControlEnabled:false});
    h.run("CFG.dp.par14a='';CFG.dp.lpcState='';CFG.dp.lpcLimit='';CFG.dp.haCritical='' ");
    h.put('ems.0.System.DataValid',true);h.put('ems.0.Plan.Valid',true);
    h.put('ems.0.Actual.GridPower_W',-2000);
    h.put('DP_GRID_IMPORT',0);h.put('DP_GRID_EXPORT',2000);
    h.put('ems.0.Actual.MyPV_DHW_W',0);h.put('ems.0.Actual.MyPV_Heating_W',1000);
    for(const phase of [1,2,3])h.put(`DP_DHW_OUTPUT${phase}`,0);
    h.put('DP_WB0_POWER',3);h.put('DP_BATTERY_POWER',2400);
    const slot=JSON.stringify([{timestamp:Date.now()-1000,valueW:3000}]);
    for(const name of ['BatteryPower','MyPV_DHW','MyPV_Heating','Wallbox0','Wallbox1','Wallbox2'])
        h.put(`ems.0.Plan.${name}_48h_JSON`,slot);
    h.run('realtimeControl()');
    assert.equal(h.states.get('ems.0.Control.Targets.MyPV_DHW_W').val,1900);
    assert.equal(h.states.get('ems.0.Control.Targets.Battery_W').val,0);
    assert.equal(h.states.get('ems.0.Control.Targets.MyPV_Heating_W').val,0);
});
test('reaching minimum SoC ends mandatory import despite retained legacy socfrei two',()=>{
    const h=engine();h.put('DP_WB2_RELEASE',2);h.put('DP_WB2_MIN_SOC',30);
    h.put('DP_WB2_SOC',29);h.run('updateVehicles()');
    assert.equal(h.run('vehicleState(2).mustCharge'),true);
    assert.equal(h.run('vehicleState(2).minCurrent1pA'),16);
    h.put('DP_WB2_SOC',30);h.run('updateVehicles()');
    assert.equal(h.run('vehicleState(2).mustCharge'),false);
    assert.equal(h.run('vehicleState(2).release'),true);
    assert.equal(h.run('vehicleState(2).minCurrent1pA'),6);
    assert.match(h.run('vehicleState(2).status'),/PV-flexibel/);
    h.put('DP_WB2_AMIN',12);h.run('updateVehicles()');
    assert.equal(h.run('vehicleState(2).mustCharge'),true,'explicit manual minimum is still authoritative');
});

test('parallel minimum-SoC diagnostics reserve six amps while retained EQV low-SoC boost remains advisory',()=>{
    const h=engine({wallboxParallelChargingEnabled:true});
    h.put('DP_WB1_SOC',8);h.put('DP_WB1_RELEASE',2);
    h.put('ems.0.Config.Wallbox1MaxPower_W',11040);h.run('updateVehicles()');
    assert.equal(h.run('vehicleState(1).requestedMinimumCurrentA'),6);
    assert.equal(h.run('vehicleState(1).minCurrent1pA'),6);
    assert.equal(h.run('vehicleState(1).minimumPowerW'),1380);
    assert.equal(h.run('vehicleState(1).lowSocMinimumCurrentA'),25);
    assert.match(h.run('vehicleState(1).status'),/Parallele Mindestladung.*6 A einphasig/);
    assert.match(h.states.get('ems.0.Vehicles.Wallbox1.CurrentConstraintStatus').val,/Boost 25 A nur im sequenziellen Betrieb/);
    h.put('ems.0.Config.WallboxParallelChargingEnabled',false);h.run('updateVehicles()');
    assert.equal(h.run('vehicleState(1).requestedMinimumCurrentA'),25);
    assert.equal(h.run('vehicleState(1).minCurrent1pA'),25);
    assert.equal(h.run('vehicleState(1).minimumPowerW'),5750);
    assert.match(h.run('vehicleState(1).status'),/Pflichtladung.*25 A/);
});

test('parallel minimum-SoC diagnostics preserve explicit manual/device minimum and configured nominal voltage',()=>{
    const h=engine({wallboxParallelChargingEnabled:true});h.put('DP_WB1_SOC',8);
    h.put('DP_WB1_AMIN',12);h.put('ems.0.Config.WallboxNominalVoltage_V',240);
    h.put('DP_WB1_PHASES',3);h.put('ems.0.Vehicles.Wallbox1.MinCurrent1P_A',8);
    h.run('updateVehicles()');
    assert.equal(h.run('vehicleState(1).requestedMinimumCurrentA'),12);
    assert.equal(h.run('vehicleState(1).minimumPowerW'),2880);
    assert.equal(h.run('vehicleState(1).lowSocMinimumCurrentA'),25);
    assert.match(h.run('vehicleState(1).status'),/12 A einphasig/);
    h.put('DP_WB1_AMIN',0);h.run('updateVehicles()');
    assert.equal(h.run('vehicleState(1).requestedMinimumCurrentA'),8);
    assert.equal(h.run('vehicleState(1).minimumPowerW'),1920);
});

test('measured hold preserves one nominal step in 3P but never an increase or a larger offset', () => {
    const h = engine();
    h.put('ems.0.Vehicles.Wallbox2.PhaseSwitchEnabled', true);
    h.put('ems.0.Vehicles.Wallbox2.MaximumPhases', 3);
    h.run('updateVehicles()');
    const options = '{maximumPowerW:5283,holdMaximumPowerW:6000,holdMeasuredCurrent:true}';
    const held = h.run(`quantizeWallbox(5283,vehicleState(2),8,3,5200,${options})`);
    assert.equal(held.amps, 8);
    assert.equal(held.powerW, 5520);
    assert.equal(held.expectedPowerW, 5200);
    assert.equal(held.diagnostics.reason, 'measured-current-held');
    assert.equal(h.run(`quantizeWallbox(5283,vehicleState(2),7,3,5200,${options}).amps`), 7);
    assert.equal(h.run(`quantizeWallbox(5283,vehicleState(2),9,3,5200,${options}).amps`), 7);
    assert.equal(h.run('quantizeWallbox(5283,vehicleState(2),8,3,5200,{maximumPowerW:5283,holdMaximumPowerW:5283,holdMeasuredCurrent:true}).amps'), 7);
});

test('three-phase PV tolerance admits only a full measured 690 W step near the target', () => {
    const h = engine();
    h.put('ems.0.Vehicles.Wallbox2.PhaseSwitchEnabled', true);
    h.put('ems.0.Vehicles.Wallbox2.MaximumPhases', 3); h.run('updateVehicles()');
    const options = '{maximumPowerW:5880,holdMaximumPowerW:11000,holdMeasuredCurrent:true,pvStepToleranceW:50}';
    const step = h.run(`quantizeWallbox(5880,vehicleState(2),8,3,5200,${options})`);
    assert.equal(step.amps, 9);
    assert.equal(step.expectedPowerW, 5890);
    assert.equal(step.diagnostics.measuredPVStep, true);
    assert.equal(h.run(`quantizeWallbox(5850,vehicleState(2),8,3,5200,${options}).amps`), 8);
    assert.equal(h.run(`quantizeWallbox(5420,vehicleState(2),8,3,5200,${options}).amps`), 8,
        '220 W export cannot pay a 690 W step with 50 W tolerance');
});


test('optional energy SoC crosses minimum/target for each vehicle without modifying raw sources', () => {
    for (const wb of [0,1,2]) {
        let now=1800000000000;
        class Clock extends Date { static now() { return now; } }
        const h=engine({[`wb${wb}SocEstimationEnabled`]:true,[`wb${wb}CapacityKWh`]:50,
            [`wb${wb}SocEfficiencyPct`]:90},Clock);
        h.put(`DP_WB${wb}_SOC`,19);
        h.put(`DP_WB${wb}_SOC_MEASURED_AT`,now);
        h.put(`DP_WB${wb}_SOC_ENERGY`,10);
        h.put(`DP_WB${wb}_TARGET`,21);
        h.run('updateVehicles()');
        assert.equal(h.states.get(`ems.0.Vehicles.Wallbox${wb}.MustCharge`).val,true);
        now+=30000;
        h.put(`DP_WB${wb}_SOC_ENERGY`,10.75);
        h.run('updateVehicles()');
        assert.equal(h.states.get(`ems.0.Vehicles.Wallbox${wb}.MustCharge`).val,false);
        assert.equal(h.states.get(`ems.0.Vehicles.Wallbox${wb}.Release`).val,true);
        now+=30000;
        h.put(`DP_WB${wb}_SOC_ENERGY`,11.2);
        h.run('updateVehicles()');
        assert.equal(h.states.get(`ems.0.Vehicles.Wallbox${wb}.Release`).val,false);
        assert.equal(h.states.get(`DP_WB${wb}_SOC`).val,19);
        assert.equal(h.states.get(`ems.0.Vehicles.Wallbox${wb}.SoCSource`).val,'energy-estimate');
    }
});


test('price ledger receives reported SoC energy, not an already interpolated deficit', () => {
    const h=engine({wb0SocEstimationEnabled:true,wb0CapacityKWh:50,wb0SocEfficiencyPct:90});
    const now=Date.now();
    h.put('DP_WB0_SOC',40);h.put('DP_WB0_SOC_ENERGY',10);h.put('DP_WB0_SOC_MEASURED_AT',now);
    h.run('updateVehicles()');
    const id='ems.0.Vehicles.Wallbox0.SocEstimateLedger_JSON';
    const l=JSON.parse(h.states.get(id).val);
    l.basis.kwh=9; // one measured kWh after the raw report
    l.samples=[[now-60000,9]];
    h.put(id,JSON.stringify(l));
    h.run('globalThis.priceInputs=[]; updateVehiclePriceSession=(wb,args)=>{priceInputs.push({wb,...args}); return {};}; updateVehicles();');
    const input=h.run('priceInputs.find(x=>x.wb===0)');
    assert.ok(Math.abs(input.gridEnergyKWh-(80-40)/100*50/.9)<1e-9);
    assert.ok(h.states.get('ems.0.Vehicles.Wallbox0.SoC_pct').val>40);
});

for (const wb of [0, 1, 2]) test(`WB${wb} price planning uses the latest manual observation despite an older cloud import`, () => {
    let now = 1800000000000;
    const h = engine({[`wb${wb}SocEstimationEnabled`]: true, [`wb${wb}CapacityKWh`]: 50,
        [`wb${wb}SocEfficiencyPct`]: 90}, class extends Date {static now() {return now;}});
    h.run(`requestForecastRebuild=()=>{};CFG.dp.wallboxSocMeasuredAt[${wb}]=''`);
    h.states.set(`DP_WB${wb}_SOC`, {val:91, ts:now-40*3600000, ack:true});
    h.put(`DP_WB${wb}_SOC_ENERGY`, 10);
    h.run(`updateVehicles();applyVehicleSocCorrection(${wb},{val:23,ack:false,ts:${now},q:0})`);
    now += 30000; h.put(`DP_WB${wb}_SOC_ENERGY`, 10.5);
    h.states.set(`DP_WB${wb}_SOC`, {val:82, ts:now-41*3600000, lc:now, ack:true});
    h.run('globalThis.priceInputs=[];updateVehiclePriceSession=(wb,args)=>{priceInputs.push({wb,...args});return {};};updateVehicles()');
    const input = h.run(`priceInputs.find(x=>x.wb===${wb})`);
    assert.ok(Math.abs(input.gridEnergyKWh - (80-23)/100*50/.9) < 1e-9);
    assert.equal(h.states.get(`ems.0.Vehicles.Wallbox${wb}.SoC_pct`).val, 23.9);
    assert.equal(h.states.get(`ems.0.Vehicles.Wallbox${wb}.SoCReportedAt`).val, now-41*3600000);
});

for (const wb of [0,1,2]) test(`manual minimum uses internal energy-estimated SoC and stops at its target, WB${wb}`,()=>{
    let now=1800000000000;
    class Clock extends Date {static now(){return now;}}
    const h=engine({[`wb${wb}SocEstimationEnabled`]:true,[`wb${wb}CapacityKWh`]:50,
        [`wb${wb}SocEfficiencyPct`]:90},Clock);
    h.put(`DP_WB${wb}_SOC`,51);h.put(`DP_WB${wb}_SOC_MEASURED_AT`,now);
    h.put(`DP_WB${wb}_SOC_ENERGY`,10);h.put(`DP_WB${wb}_MIN_SOC`,50);
    h.put(`DP_WB${wb}_TARGET`,52);h.put(`DP_WB${wb}_AMIN`,6);
    h.put(`DP_WB${wb}_RELEASE`,0);h.put('alias.0.mii.soc',94);
    h.run('updateVehicles()');
    assert.equal(h.run(`vehicleState(${wb}).mustCharge`),true);
    now+=30000;h.put(`DP_WB${wb}_SOC_ENERGY`,10.6);h.run('updateVehicles()');
    assert.ok(h.run(`vehicleState(${wb}).socPct`)>=52);
    assert.equal(h.run(`vehicleState(${wb}).release`),false);
    assert.equal(h.run(`vehicleState(${wb}).mustCharge`),false);
    assert.equal(h.states.get(`DP_WB${wb}_SOC`).val,51,'reported source stays unchanged');
    assert.equal(h.states.get(`DP_WB${wb}_RELEASE`).val,0,'legacy script output stays untouched');
});

for (const estimated of [false,true]) test(`Mii keeps a 3-hour-old 84% for target and minimum decisions; estimation=${estimated}`,()=>{
    let now=1800000000000;
    class Clock extends Date {static now(){return now;}}
    const h=engine({wb0SocEstimationEnabled:estimated,wb0CapacityKWh:32.3,wb0SocEfficiencyPct:90},Clock);
    const reportAt=now-3*3600000;
    h.states.set('DP_WB0_SOC',{val:84,ts:reportAt,ack:true,q:0});
    h.put('DP_WB0_CAR',1);h.run('updateVehicles()');
    assert.equal(h.states.get('ems.0.Vehicles.Wallbox0.SoC_pct').val,84);
    assert.equal(h.states.get('ems.0.Vehicles.Wallbox0.SoCValid').val,true);
    assert.equal(h.states.get('ems.0.Vehicles.Wallbox0.SoCStale').val,true);
    assert.equal(h.states.get('ems.0.Vehicles.Wallbox0.SoCAge_s').val,10800);
    assert.equal(h.states.get('ems.0.Vehicles.Wallbox0.SoCReportedAt').val,reportAt);
    h.put('DP_WB0_CAR',3);h.put('DP_WB0_AMIN',6);h.run('updateVehicles()');
    assert.equal(h.run('vehicleState(0).release'),false,'84% already meets the 80% target, even with manual minimum');
    h.put('DP_WB0_TARGET',90);h.run('updateVehicles()');
    assert.equal(h.run('vehicleState(0).release'),true);
    assert.equal(h.run('vehicleState(0).mustCharge'),true);
    h.put('DP_WB0_SOC',60);h.run('updateVehicles()');
    assert.equal(h.states.get('ems.0.Vehicles.Wallbox0.SoC_pct').val,60,'new lower report replaces old value');
    assert.equal(h.states.get('ems.0.Vehicles.Wallbox0.SoCStale').val,false);
});

test('no-draw pause excludes a manually required preferred vehicle from current allocation inputs',()=>{
    const h=engine();h.put('DP_WB0_AMIN',6);h.run('updateVehicles()');
    assert.equal(h.run('vehicleState(0).release'),true);
    h.put('ems.0.Devices.Wallbox0.NoDrawPaused',true);
    assert.equal(h.run('vehicleState(0).release'),false,'fast gate rejects the retained release before next vehicle refresh');
    h.run('updateVehicles()');
    assert.equal(h.run('vehicleState(0).mustCharge'),false);
    assert.equal(h.run('vehicleState(1).release'),true);
    h.put('ems.0.Devices.Wallbox0.NoDrawPaused',false);h.run('updateVehicles()');
    assert.equal(h.run('vehicleState(0).release'),true);
});

test('manual correction updates target release live and never writes the foreign SoC', () => {
    let now = 1800000000000;
    const h = engine({wb0SocEstimationEnabled: true, wb0CapacityKWh: 32.3,
        wb0SocEfficiencyPct: 90}, class extends Date { static now() { return now; } });
    h.run("requestForecastRebuild = () => {}; CFG.dp.wallboxSocMeasuredAt[0] = ''");
    h.put('DP_WB0_SOC', 65);
    h.put('DP_WB0_SOC_ENERGY', 10);
    h.put('DP_WB0_TARGET', 90);
    h.run('updateVehicles()');
    h.run(`applyVehicleSocCorrection(0, {val:94, ack:false, ts:${now}, q:0})`);
    assert.equal(h.states.get('ems.0.Vehicles.Wallbox0.SoC_pct').val, 94);
    assert.equal(h.states.get('ems.0.Vehicles.Wallbox0.Release').val, false);
    assert.equal(h.states.get('ems.0.Vehicles.Wallbox0.SoCCorrectionActive').val, true);
    assert.equal(h.states.get('DP_WB0_SOC').val, 65);
    const before = h.states.get('ems.0.Vehicles.Wallbox0.SocEstimateLedger_JSON').val;
    now += 1000;
    h.run(`applyVehicleSocCorrection(0, {val:20, ack:true, ts:${now}, q:0})`);
    assert.equal(h.states.get('ems.0.Vehicles.Wallbox0.SocEstimateLedger_JSON').val, before);
    h.states.set('DP_WB0_SOC', {val:65, ts:now - 1000, lc:now, ack:true}); h.put('DP_WB0_SOC_ENERGY', 10);
    h.run('updateVehicles()');
    assert.equal(h.states.get('ems.0.Vehicles.Wallbox0.SoC_pct').val, 94);
    h.run(`applyVehicleSocCorrection(0, {val:94, ack:false, ts:${now}, q:0})`);
    assert.equal(h.states.get('ems.0.Vehicles.Wallbox0.SoC_pct').val, 94);
    h.run(`applyVehicleSocCorrection(0, {val:-1, ack:false, ts:${now}, q:0})`);
    assert.equal(h.states.get('ems.0.Vehicles.Wallbox0.SoCCorrectionActive').val, false);
    assert.equal(h.states.get('ems.0.Vehicles.Wallbox0.SoC_pct').val, 65);
});

test('Mii uses a pending 65% in the first realtime selection, before the new energy counter arrives', () => {
    let now = 1800000000000;
    const h = engine({wb0SocEstimationEnabled: true, wb0CapacityKWh: 32.3,
        wb0SocEfficiencyPct: 90}, class extends Date { static now() { return now; } });
    const root = 'ems.0.Vehicles.Wallbox0';
    h.run("requestForecastRebuild = () => {}; CFG.dp.wallboxSocMeasuredAt[0] = ''");
    h.put('DP_WB0_CAR', 1);
    h.put('DP_WB0_SOC', 49);
    h.put('DP_WB0_MIN_SOC', 50);
    h.put('DP_WB0_TARGET', 90);
    h.put('DP_WB0_SOC_ENERGY', 14);
    h.run(`applyVehicleSocCorrection(0, {val:65, ack:false, ts:${now}, q:0})`);
    assert.equal(h.states.get(root + '.SoCCorrection_pct').val, 65);
    assert.equal(h.states.get(root + '.SoCCorrectionActive').val, false);
    assert.match(h.states.get(root + '.SoCCorrectionStatus').val, /vorgemerkt/);
    assert.equal(h.states.get(root + '.SoC_pct').val, 49);
    now += 1000;
    h.put('DP_WB0_CAR', 2);
    const selected = h.run('selectRealtimeWallboxes([{}, {}, {}]).find(entry => entry.wb === 0).vehicle');
    assert.equal(selected.socPct, 65);
    assert.equal(selected.belowMinimum, false);
    assert.equal(selected.mustCharge, false);
    assert.equal(h.states.get(root + '.SoCCorrectionActive').val, true);
    assert.match(h.states.get(root + '.SoCCorrectionStatus').val, /warte auf frischen/);
    now += 5000;
    h.put('DP_WB0_SOC_ENERGY', 0);
    h.run('updateVehicles()');
    assert.equal(h.states.get(root + '.SoC_pct').val, 65);
    assert.match(h.states.get(root + '.SoCCorrectionStatus').val, /uebernommen/);
    now += 30000;
    h.put('DP_WB0_SOC_ENERGY', .1);
    h.run('updateVehicles()');
    assert.equal(h.states.get(root + '.SoC_pct').val, 65.3);
    assert.equal(h.states.get('DP_WB0_SOC').val, 49);
});

test('Mii keeps its release and warns through missing cloud SoC and an interrupted energy counter', () => {
    let now = 1800000000000;
    const h = engine({wb0SocEstimationEnabled: true, wb0CapacityKWh: 32.3,
        wb0SocEfficiencyPct: 90}, class extends Date { static now() { return now; } });
    const root = 'ems.0.Vehicles.Wallbox0';
    h.run("requestForecastRebuild = () => {}; CFG.dp.wallboxSocMeasuredAt[0] = ''");
    h.put('DP_WB0_SOC', 45); h.put('DP_WB0_SOC_ENERGY', 11.55); h.put('DP_WB0_TARGET', 90);
    h.run(`applyVehicleSocCorrection(0, {val:81.1, ack:false, ts:${now}, q:0})`);
    h.states.delete('DP_WB0_SOC');
    h.states.delete('DP_WB0_SOC_ENERGY');
    for (let i = 0; i < 3; i++) {
        now += 30000;
        h.run('updateVehicles()');
        assert.equal(h.states.get(root + '.SoC_pct').val, 81.1);
        assert.equal(h.run('vehicleState(0).release'), true);
        assert.match(h.states.get(root + '.SoCWarningText').val, /Akkustand in der App pruefen/);
    }
    now += 30000;
    h.put('DP_WB0_SOC_ENERGY', 11.65); h.run('updateVehicles()');
    assert.equal(h.states.get(root + '.SoC_pct').val, 81.4);
    assert.equal(h.run('vehicleState(0).release'), true);
    assert.equal(h.states.get(root + '.SoCWarning').val, true, 'cloud SoC is still absent');
    h.states.set('DP_WB0_SOC', {val:45, ts:1800000000000, lc:now, ack:true}); h.run('updateVehicles()');
    assert.equal(h.states.get(root + '.SoC_pct').val, 81.4);
    assert.equal(h.states.get(root + '.SoCWarning').val, false);
});

test('plausible changed vehicle SoC ends manual correction live and publishes recovery status', () => {
    let now = 1800000000000;
    const h = engine({wb0SocEstimationEnabled: true, wb0CapacityKWh: 32.3,
        wb0SocEfficiencyPct: 90}, class extends Date { static now() { return now; } });
    h.run("requestForecastRebuild = () => {}; CFG.dp.wallboxSocMeasuredAt[0] = ''");
    h.put('DP_WB0_SOC', 65); h.put('DP_WB0_SOC_ENERGY', 10); h.put('DP_WB0_TARGET', 90);
    h.run('updateVehicles()');
    h.run(`applyVehicleSocCorrection(0, {val:94, ack:false, ts:${now}, q:0})`);
    now += 30000;
    h.put('DP_WB0_SOC', 94); h.put('DP_WB0_SOC_ENERGY', 10);
    h.run('updateVehicles()');
    assert.equal(h.states.get('ems.0.Vehicles.Wallbox0.SoC_pct').val, 94);
    assert.equal(h.states.get('ems.0.Vehicles.Wallbox0.SoCCorrectionActive').val, false);
    assert.match(h.states.get('ems.0.Vehicles.Wallbox0.SoCCorrectionStatus').val, /automatisch/);
    assert.equal(h.states.get('ems.0.Vehicles.Wallbox0.Release').val, false);
    assert.equal(h.states.get('DP_WB0_SOC').val, 94);
    now += 30000;
    h.put('DP_WB0_SOC_ENERGY', 10.1); h.run('updateVehicles()');
    assert.ok(h.states.get('ems.0.Vehicles.Wallbox0.SoC_pct').val > 94);
    now += 1000; h.put('DP_WB0_CAR', 1); h.run('updateVehicles()');
    assert.equal(h.states.get('ems.0.Vehicles.Wallbox0.SoCCorrection_pct').val, -1,
        'unplug resets the command display even after automatic recovery removed the basis');
});


test('confirmed unplug clears correction, acknowledges -1 and does not reapply it after reconnect', () => {
    let now = 1800000000000;
    const h = engine({wb0SocEstimationEnabled: true, wb0CapacityKWh: 32.3,
        wb0SocEfficiencyPct: 90}, class extends Date { static now() { return now; } });
    h.run("requestForecastRebuild = () => {}; CFG.dp.wallboxSocMeasuredAt[0] = ''");
    h.put('DP_WB0_SOC', 65); h.put('DP_WB0_SOC_ENERGY', 10); h.run('updateVehicles()');
    h.run(`applyVehicleSocCorrection(0, {val:94, ack:false, ts:${now}, q:0})`);
    now += 1000; h.put('DP_WB0_CAR', 1); h.run('updateVehicles()');
    assert.equal(h.states.get('ems.0.Vehicles.Wallbox0.SoCCorrection_pct').val, -1);
    assert.equal(h.states.get('ems.0.Vehicles.Wallbox0.SoCCorrection_pct').ack, true);
    assert.equal(h.states.get('ems.0.Vehicles.Wallbox0.SoCCorrectionActive').val, false);
    assert.match(h.states.get('ems.0.Vehicles.Wallbox0.SoCCorrectionStatus').val, /abgesteckt/);
    assert.equal(JSON.parse(h.states.get('ems.0.Vehicles.Wallbox0.SocEstimateLedger_JSON').val).manual, undefined);
    now += 1000; h.put('DP_WB0_CAR', 2); h.put('DP_WB0_SOC', 65); h.put('DP_WB0_SOC_ENERGY', 10);
    h.run('updateVehicles()');
    assert.equal(h.states.get('ems.0.Vehicles.Wallbox0.SoCCorrection_pct').val, -1);
    assert.equal(h.states.get('ems.0.Vehicles.Wallbox0.SoC_pct').val, 65);
});

for (const wb of [0, 1, 2]) test(`WB${wb} uses cloud 84 after the trip and resumes estimation when the new charge starts`, () => {
    let now = 1800000000000;
    const h = engine({[`wb${wb}SocEstimationEnabled`]: true, [`wb${wb}CapacityKWh`]: 32.3,
        [`wb${wb}SocEfficiencyPct`]: 90}, class extends Date { static now() { return now; } });
    h.run(`requestForecastRebuild = () => {}; CFG.dp.wallboxSocMeasuredAt[${wb}] = ''`);
    const root = `ems.0.Vehicles.Wallbox${wb}`;
    h.put(`DP_WB${wb}_SOC`, 100); h.put(`DP_WB${wb}_SOC_ENERGY`, 10); h.put(`DP_WB${wb}_TARGET`, 90);
    h.run('updateVehicles()'); assert.equal(h.states.get(root + '.Release').val, false);
    now += 1000; h.put(`DP_WB${wb}_CAR`, 1); h.run('updateVehicles()');
    now += 1000; h.put(`DP_WB${wb}_CAR`, 3); h.put(`DP_WB${wb}_SOC_ENERGY`, 0); h.run('updateVehicles()');
    now += 1000; h.put(`DP_WB${wb}_SOC`, 100); h.run('updateVehicles()');
    now += 1000; h.put(`DP_WB${wb}_SOC`, 84); h.put(`DP_WB${wb}_SOC_ENERGY`, 0); h.run('updateVehicles()');
    assert.equal(h.states.get(root + '.SoC_pct').val, 84);
    assert.equal(h.states.get(root + '.EstimatedSoC_pct').val, null);
    assert.equal(h.states.get(root + '.Release').val, true, '84% is below the 90% target');
    assert.equal(h.states.get(root + '.SoCWarning').val, false);
    assert.equal(h.states.get(root + '.SocEstimateStatus').val, 'cloud-after-unplug');
    now += 30000; h.put(`DP_WB${wb}_CAR`, 2); h.put(`DP_WB${wb}_SOC_ENERGY`, .1); h.run('updateVehicles()');
    assert.ok(h.states.get(root + '.SoC_pct').val > 84);
    h.run(`applyVehicleSocCorrection(${wb}, {val:85, ack:false, ts:${now}, q:0})`);
    now += 30000; h.put(`DP_WB${wb}_SOC_ENERGY`, .2); h.run('updateVehicles()');
    assert.ok(h.states.get(root + '.SoC_pct').val > 85);
    assert.equal(h.states.get(root + '.SoCCorrectionActive').val, true);
    assert.equal(h.states.get(`DP_WB${wb}_SOC`).val, 84, 'the source remains untouched');
});

test('Mii mandatory charging ends at the estimated 70% even while the app stays at 58%', () => {
    let now = 1800000000000;
    const h = engine({wb0SocEstimationEnabled: true, wb0CapacityKWh: 32.3,
        wb0SocEfficiencyPct: 90}, class extends Date { static now() { return now; } });
    h.run("requestForecastRebuild = () => {}; CFG.dp.wallboxSocMeasuredAt[0] = ''");
    h.put('DP_WB0_MIN_SOC', 70); h.put('DP_WB0_TARGET', 90); h.put('DP_WB0_SOC', 58);
    h.put('DP_WB0_CAR', 1); h.run('updateVehicles()');
    now += 1000; h.put('DP_WB0_CAR', 3); h.put('DP_WB0_SOC_ENERGY', 0); h.run('updateVehicles()');
    for (let n = 1; n <= 44; n++) {
        now += 60000;
        h.put('DP_WB0_CAR', 2); h.put('DP_WB0_SOC_ENERGY', n / 10); h.run('updateVehicles()');
        assert.equal(h.run('vehicleState(0).mustCharge'), n < 44);
    }
    assert.ok(h.states.get('ems.0.Vehicles.Wallbox0.EstimatedSoC_pct').val >= 70);
    assert.equal(h.states.get('DP_WB0_SOC').val, 58);
});

test('Mii switches from provisional pre-trip 70% to mandatory charging after a delayed arrival report of 60%', () => {
    let now = 1800000000000;
    const h = engine({wb0SocEstimationEnabled: true, wb0CapacityKWh: 32.3,
        wb0SocEfficiencyPct: 90}, class extends Date { static now() { return now; } });
    h.run("requestForecastRebuild = () => {}; CFG.dp.wallboxSocMeasuredAt[0] = ''");
    h.put('DP_WB0_MIN_SOC', 70); h.put('DP_WB0_TARGET', 90); h.put('DP_WB0_SOC', 70);
    h.put('DP_WB0_SOC_ENERGY', 10); h.run('updateVehicles()');
    now += 1000; h.put('DP_WB0_CAR', 1); h.run('updateVehicles()');
    now += 1200000; h.put('DP_WB0_CAR', 3); h.put('DP_WB0_SOC_ENERGY', 0); h.run('updateVehicles()');
    for (let n = 1; n <= 16; n++) {
        now += 60000;
        h.put('DP_WB0_CAR', 2); h.put('DP_WB0_SOC_ENERGY', n * .022); h.run('updateVehicles()');
    }
    assert.equal(h.run('vehicleState(0).mustCharge'), false);
    now += 1000; h.put('DP_WB0_SOC', 60); h.put('DP_WB0_SOC_ENERGY', .353); h.run('updateVehicles()');
    const root = 'ems.0.Vehicles.Wallbox0';
    assert.equal(h.states.get(root + '.SoC_pct').val, 60);
    assert.equal(h.run('vehicleState(0).mustCharge'), true);
    for (let n = 1; n <= 36; n++) {
        now += 60000;
        h.put('DP_WB0_SOC_ENERGY', .353 + n / 10); h.run('updateVehicles()');
        assert.equal(h.run('vehicleState(0).mustCharge'), n < 36);
    }
    assert.ok(h.states.get(root + '.EstimatedSoC_pct').val >= 70);
    assert.equal(h.states.get('DP_WB0_SOC').val, 60);
});

test('priority calculations carrying an older cycle time preserve the newer manual SoC ledger', () => {
    let now = 1800000000000;
    const h = engine({wb0SocEstimationEnabled: true, wb0CapacityKWh: 32.3,
        wb0SocEfficiencyPct: 90}, class extends Date { static now() { return now; } });
    h.run("requestForecastRebuild = () => {}; CFG.dp.wallboxSocMeasuredAt[0] = ''");
    h.put('DP_WB0_SOC', 65); h.put('DP_WB0_SOC_ENERGY', 10); h.put('DP_WB0_TARGET', 100);
    h.run('updateVehicles()');
    h.run(`applyVehicleSocCorrection(0, {val:94, ack:false, ts:${now}, q:0})`);
    const cycleAt = now;
    now += 2; h.run('updateVehicles()');
    const before = h.states.get('ems.0.Vehicles.Wallbox0.SocEstimateLedger_JSON').val;
    const r = h.run(`vehicleSocSample(0, ${cycleAt})`);
    assert.equal(r.value, 94); assert.equal(r.manual, true);
    assert.equal(h.states.get('ems.0.Vehicles.Wallbox0.SocEstimateLedger_JSON').val, before);
    assert.equal(h.states.get('ems.0.Vehicles.Wallbox0.SoCCorrectionActive').val, true);
});

test('plan decoding reuses identical text but never retains invalid or replaced slots', () => {
    const h = engine();
    const id = 'ems.0.Plan.MyPV_DHW_48h_JSON';
    const now = Date.now();
    const series = JSON.stringify([{timestamp: now, valueW: 1000}]);
    h.put(id, series);
    const read = () => h.run(`parsePlanSeries('${id}')`);
    const first = read();
    h.put(id, series);
    assert.equal(read(), first);
    assert.equal(h.run(`currentPlanItem('MyPV_DHW', ${now + 900000})`), null);
    h.put(id, '{broken');
    assert.equal(read().length, 0);
    h.put(id, JSON.stringify([{timestamp: now, valueW: 2000}]));
    assert.equal(read()[0].valueW, 2000);
    const quarter = 15 * 60 * 1000;
    const valueAt = time => h.run(`currentPlanItem('MyPV_DHW', ${time})?.valueW`);
    const slots = [{timestamp: now, valueW: 111}, {timestamp: now + quarter, valueW: 222}];
    h.put(id, JSON.stringify(slots));
    assert.equal(valueAt(now - 1), undefined);
    assert.equal(valueAt(now + quarter - 1), 111);
    assert.equal(valueAt(now + quarter), 222);
    assert.equal(valueAt(now + 2 * quarter), undefined);
    h.put(id, JSON.stringify([slots[1], {...slots[1], valueW: 333}, {...slots[0], timestamp: now + 1}]));
    assert.equal(valueAt(now + quarter), 222, 'first equal timestamp wins even when active slots overlap');
    h.put(id, slots);
    assert.equal(valueAt(now + quarter), 222);
    slots[1].timestamp += quarter;
    assert.equal(valueAt(now + quarter), undefined, 'a mutable plan can acquire a gap between reads');
    h.states.delete(id);
    assert.equal(read().length, 0);
});

function stoppedMorningCharge() {
    let now = new Date(2026, 11, 15, 4, 51, 23).getTime();
    const h = engine({wb0SocEstimationEnabled: true, wb0CapacityKWh: 32.3, wb0SocEfficiencyPct: 90,
        wb0CommissioningMaxA: 32, wb0MinimumSocByDepartureEnabled: true},
    class extends Date { static now() { return now; } });
    h.run("CFG.dp.wallboxSocMeasuredAt[0] = ''");
    h.put('DP_WB0_MIN_SOC', 75);
    h.put('ems.0.Config.Wallbox0VehicleCapacity_kWh', 32.3);
    h.put('ems.0.Vehicles.Wallbox0.MobilityReserve_pct', 20);
    h.put('ems.0.Vehicles.Wallbox0.Connected', true);
    h.put('DP_WB0_SOC', 74);
    const tick = (seconds, report, energy = 10.36) => {
        now += seconds * 1000;
        if (report !== undefined) h.put('DP_WB0_SOC', report);
        h.put('DP_WB0_SOC_ENERGY', energy);
        return h.run('vehicleSocSample(0)');
    };
    tick(0, 74, 10);
    tick(60);
    h.put('DP_WB0_CAR', 4);
    for (let i = 0; i < 18; i++) tick(60);
    return {h, tick};
}

test('morning minimum survives a single delayed 70% report after stopping at 75%', () => {
    const {tick} = stoppedMorningCharge();
    const pending = tick(60, 70);
    assert.equal(pending.reported, 70);
    assert.ok(pending.value >= 75);
    assert.equal(pending.reason, 'morning-drop-pending');
    for (let i = 0; i < 15; i++) assert.ok(tick(60).value >= 75);
    assert.equal(tick(57, 77).value, 77);
});

test('one whole percentage point after the morning floor waits for a confirming report', () => {
    const {tick} = stoppedMorningCharge();
    const pending = tick(60, 74);
    assert.equal(pending.reported, 74);
    assert.ok(pending.value >= 75);
    assert.equal(pending.reason, 'morning-drop-pending');
    assert.equal(tick(60, 74).value, 74);
});

test('second lower measurement, departure pressure or broken continuity releases the morning hold', () => {
    for (const reason of ['confirmation', 'deadline', 'gap', 'unplug', 'reserve']) {
        const {h, tick} = stoppedMorningCharge();
        assert.equal(tick(60, 70).reason, 'morning-drop-pending');
        if (reason === 'deadline') h.put('ems.0.Config.Wallbox0MaxPower_W', 1380);
        if (reason === 'unplug') h.put('DP_WB0_CAR', 1);
        if (reason === 'reserve') h.put('ems.0.Vehicles.Wallbox0.MobilityReserve_pct', 72);
        const next = tick(reason === 'gap' ? 65 : 10, reason === 'confirmation' ? 70 : undefined);
        assert.notEqual(next.reason, 'morning-drop-pending', reason);
        assert.equal(next.ledger.pendingMorningDrop, undefined);
        if (reason !== 'unplug') assert.ok(next.value < 75, reason);
    }
});

test('polling one suspect morning sample cannot extend the 20 minute timeout', () => {
    const {tick} = stoppedMorningCharge();
    assert.equal(tick(60, 72).reason, 'morning-drop-pending');
    for (let i = 0; i < 19; i++) assert.ok(tick(60).value >= 75);
    assert.equal(tick(60).value, 72);
});

test('a clocked vehicle report and a running vehicle bypass morning confirmation', () => {
    for (const clock of [true, false]) {
        const {h, tick} = stoppedMorningCharge();
        if (clock) {
            h.run("CFG.dp.wallboxSocMeasuredAt[0] = 'clock'");
            h.put('clock', h.run('Date.now()') + 60000);
        } else h.put('DP_WB0_CAR', 2);
        assert.equal(tick(60, 70).value, 70);
    }
});
