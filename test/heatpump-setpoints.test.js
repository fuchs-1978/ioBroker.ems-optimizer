'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {createEngineContext} = require('../lib/engine-loader');
const {buildNativeMapping} = require('../lib/native-mapping');
const {HeatPumpOutput} = require('../lib/heatpump-output');
const {isgProfile, sources, addresses} = require('../lib/heatpump-setpoints');
const defaults = require('../io-package.json').native;
const gridConstraints = require('../lib/grid-constraints');
const heatPumpTelemetryParser = require('../lib/heatpump-telemetry');

const rules = [1, 4].flatMap(quarter => [
    {quarter, from: '23:00', to: '05:00', level: 'low'},
    {quarter, from: '05:00', to: '16:30', level: 'standard'},
    {quarter, from: '16:30', to: '21:00', level: 'high'},
    {quarter, from: '21:00', to: '23:00', level: 'standard'}
]).concat([2, 3].map(quarter => ({quarter, from: '00:00', to: '24:00', level: 'standard'})));

function rig(t, local = '01:00', options = {}) {
    t.mock.timers.enable({apis: ['Date'], now: Date.parse(`2026-12-12T${local}:00+01:00`)});
    const config = {...defaults, heatPumpPresent: true, globalWriteEnabled: true, heatPumpControlEnabled: true,
        gridFeeSource: 'schedule', gridTariffYear: 2026, gridTariffRules: rules, gridTariffLowCt: 0.71,
        gridTariffStandardCt: 7.19, gridTariffHighCt: 10.01, fixedEnergyCt: 21.7, fixedTariffMode: 'components',
        thermalCheapPriceEnabled: true, thermalCheapPriceMaxCt: 29, thermalCheapGridMaxW: 3000,
        gridImportId: 'meter.0.import', gridExportId: 'meter.0.export', pvPowerId: 'pv.0.power',
        heatPumpIsgInstance: 'modbus.6', heatPumpPowerId: 'wp.0.power', heatPumpSetpointMode: 'active',
        heatPumpHk1Type: 'radiator', heatPumpHk1RoomId: 'room.0.radiator', ...options};
    const states = new Map(), writes = [], errors = [];
    const p = isgProfile('modbus.6');
    const ns = 'ems.0', base = 'ems.0.Devices.HeatPump.';
    const put = (id, val, extra = {}) => states.set(id, {val, ts: Date.now(), ack: true, q: 0,
        from: id.startsWith('modbus.') ? 'system.adapter.modbus.6' : 'system.adapter.ems.0', ...extra});
    const own = (suffix, val) => put(`${ns}.${suffix}`, val);
    const get = id => states.get(id);
    const read = key => get(base + key)?.val;
    const context = createEngineContext(ns, buildNativeMapping(config), {
        Date, nativeConfig: config, gridConstraints, heatPumpTelemetryParser, getState: get,
        existsState: id => states.has(id), log() {}, setState: (id, value) => put(id, value),
        createState: (id, value) => {if (!states.has(id)) put(id, value);}
    });
    context.createHeatPumpStates();
    context.createHeatPumpSetpointStates();
    for (const suffix of ['System.RealOutputsEnabled', 'System.DataValid', 'Control.Enabled', 'Control.Valid',
        'Devices.HeatPump.Present', 'Devices.HeatPump.ControlEnabled', 'Config.DynamicGridFeeEnabled']) own(suffix, true);
    for (const suffix of ['System.LastUpdate', 'Control.LastUpdate']) own(suffix, Date.now());
    own('Config.DynamicEnergyPriceEnabled', false);
    for (const id of [config.gridImportId, config.gridExportId, config.pvPowerId, config.heatPumpPowerId,
        ...Object.values(p.locks)]) put(id, 0);
    put(p.mode, 3); put(p.outside, 2); put(p.buffer, 36); put(p.flow, 39); put(p.water, 48);
    put(p.targets.HK1, 21); put(p.targets.HK2, 21); put(p.targets.DHW, 50);
    put('room.0.radiator', 21); put('room.0.floor', 21);
    const advance = seconds => {
        t.mock.timers.tick(seconds * 1000);
        for (const state of states.values()) state.ts = Date.now();
        for (const suffix of ['System.LastUpdate', 'Control.LastUpdate']) own(suffix, Date.now());
    };
    const adapter = {config, namespace: ns, log: {error: message => errors.push(message)},
        engineContext: context, registerSchedule() {}, getCachedState: get,
        setCompatState: async (id, val) => { put(id, val); },
        getForeignObjectAsync: async id => ({
            type: 'state', common: {type: 'number', read: true, write: true, unit: id === p.mode ? '' : '°C'},
            native: {address: id === p.mode ? 1500 : addresses[Object.keys(p.targets).find(k => p.targets[k] === id)],
                regType: 'holdingRegs', deviceId: 1, poll: true, len: 1, offset: 0,
                type: id === p.mode ? 'uint16be' : 'int16be', factor: id === p.mode ? 1 : 0.1}
        }),
        writeRecordedForeignState: async (id, value) => {
            const key = Object.keys(p.targets).find(k => p.targets[k] === id);
            assert.ok(key && read(`Setpoints.${key}.Claim_JSON`), 'durable claim must precede every dispatch');
            writes.push([id, value]);
        }
    };
    const driver = new HeatPumpOutput(adapter);
    const start = async () => {driver.start(); await driver.running;};
    const pv = watts => {put(config.pvPowerId, watts); put(config.gridExportId, watts);};
    return {get, put, own, p, adapter, read, writes, errors, start, driver, config, advance, pv, context};
}

test('the profile only derives explicit zero-based WPM paths and cannot subscribe wildcards', () => {
    assert.equal(isgProfile('modbus.*'), null);
    assert.deepEqual(sources(defaults), []);
    const ids = sources({...defaults, heatPumpIsgInstance: 'modbus.6', heatPumpHk1RoomId: 'a.0.*'});
    assert.equal(ids.length, 23);
    assert.ok(ids.includes('modbus.6.inputRegisters.517_0517_Systemwerte_actual_buffer_temperature_r'));
    assert.ok(ids.includes('modbus.6.holdingRegisters.1504_1504_Systemparameter_comfort_temperature_hk_2_rw'));
});

test('preview works without master, shows separate values and cannot write', async t => {
    const h = rig(t, '23:00', {heatPumpSetpointMode: 'preview', globalWriteEnabled: false});
    h.own('System.RealOutputsEnabled', false);
    await h.start();
    assert.match(h.read('Setpoints.Status'), /Vorschau.*NT/);
    assert.equal(h.read('Setpoints.HK1.Target_C'), 21.5, h.read('Setpoints.HK1.Status'));
    assert.equal(h.read('Setpoints.HK1.Readback_C'), 21);
    assert.equal(h.read('Setpoints.GridReserve_W'), 0);
    assert.deepEqual(h.writes, []);
});

test('NT only writes enabled channels, waits for real poll and returns their individual bases', async t => {
    const h = rig(t, '04:59', {heatPumpDhwShiftEnabled: true});
    await h.start();
    assert.deepEqual(h.writes, [[h.p.targets.HK1, 21.5], [h.p.targets.DHW, 53]], h.read('Setpoints.Status'));
    assert.equal(h.read('OutputOwned'), true);
    assert.equal(h.read('OutputActive'), false);
    assert.equal(h.read('Setpoints.GridReserve_W'), 2500);
    h.put(h.p.targets.HK1, 21.5, {ack: false});
    await h.driver.tick();
    assert.equal(h.read('OutputActive'), false);
    h.advance(10); h.put(h.p.targets.HK1, 21.5); h.put(h.p.targets.DHW, 53);
    await h.driver.tick();
    h.context.updateHeatPumpAdvice();
    assert.equal(h.read('OutputActive'), true, 'SG advice cannot clear real ownership');
    assert.equal(h.writes.length, 2);
    h.advance(50); await h.driver.tick();
    assert.deepEqual(h.writes.slice(2), [[h.p.targets.HK1, 21], [h.p.targets.DHW, 50]]);
    assert.equal(h.read('OutputOwned'), true);
    h.advance(10); h.put(h.p.targets.HK1, 21); h.put(h.p.targets.DHW, 50);
    await h.driver.tick();
    assert.equal(h.read('OutputOwned'), false);
    assert.equal(h.read('Setpoints.GridReserve_W'), 0);
});

test('HT starts at 16:30 Berlin and respects the measured room comfort floor immediately', async t => {
    const h = rig(t, '16:30', {heatPumpDhwShiftEnabled: true, thermalCheapPriceEnabled: false});
    await h.start();
    assert.deepEqual(h.writes, [[h.p.targets.HK1, 20.5]]);
    h.advance(10); h.put(h.p.targets.HK1, 20.5); h.put('room.0.radiator', 20.5);
    await h.driver.tick();
    assert.deepEqual(h.writes[1], [h.p.targets.HK1, 21]);
    assert.equal(h.read('Setpoints.DHW.Target_C'), 50);
});

test('different heating types use separate lead times and the future HT price', async t => {
    const h = rig(t, '13:30', {heatPumpHk2Type: 'floor', heatPumpHk2RoomId: 'room.0.floor'});
    await h.start();
    assert.deepEqual(h.writes, [[h.p.targets.HK2, 21.5]]);
    h.advance(135 * 60); h.put(h.p.targets.HK2, 21.5);
    await h.driver.tick();
    assert.deepEqual(h.writes[1], [h.p.targets.HK1, 21.5]);
});

test('PV starts from measured surplus, uses hysteresis and gives up when the flow limit is reached', async t => {
    const h = rig(t, '12:00');
    h.pv(2600); await h.start();
    assert.deepEqual(h.writes, [[h.p.targets.HK1, 22]]);
    h.advance(10); h.put(h.p.targets.HK1, 22); h.pv(1400); await h.driver.tick();
    assert.equal(h.writes.length, 1);
    h.put(h.p.flow, 55); await h.driver.tick();
    assert.deepEqual(h.writes[1], [h.p.targets.HK1, 21]);
    h.advance(10); h.put(h.p.targets.HK1, 21); h.put(h.p.flow, 40); h.pv(4000);
    await h.driver.tick();
    assert.equal(h.writes.length, 2, 'no instant restart');
});

test('reliable PV minus baseload can suppress the night boost but never starts PV heating', async t => {
    const h = rig(t, '02:00');
    const slots = valueW => JSON.stringify(Array.from({length: 64}, (_, i) =>
        ({timestamp: Date.now() + (i + 1) * 900000, valueW})));
    h.own('Forecast.Confidence_pct', 85); h.own('Forecast.LastUpdate', Date.now());
    h.own('Forecast.PV_48h_JSON', slots(1000)); h.own('Forecast.Baseload_48h_JSON', slots(500));
    await h.start();
    assert.equal(h.read('Setpoints.ForecastSurplus_kWh'), 7.125);
    assert.match(h.read('Setpoints.HK1.Status'), /PV erwartet/);
    assert.equal(h.writes.length, 0);
    h.own('Forecast.PV_48h_JSON', '[]'); await h.driver.tick();
    assert.deepEqual(h.writes, [[h.p.targets.HK1, 21.5]]);
});

for (const [label, change] of Object.entries({
    'master off': h => h.own('System.RealOutputsEnabled', false),
    'control off': h => h.own('Devices.HeatPump.ControlEnabled', false),
    'untrusted room': h => h.put('room.0.radiator', 21, {ack: false}),
    'stale room': h => h.put('room.0.radiator', 21, {ts: Date.now() - 3600001}),
    'stale grid': h => h.put(h.config.gridImportId, 0, {ts: Date.now() - 31000}),
    'partial power for grid boost': h => {h.config.heatPumpPowerScope = 'inverter';},
    'tariff gap': h => {h.config.gridTariffRules = [];},
    'missing dynamic energy price': h => h.own('Config.DynamicEnergyPriceEnabled', true),
    'price threshold': h => h.own('Config.ThermalCheapPriceMax_ct_kWh', 20),
    'no budget': h => h.own('Config.ThermalCheapGridMax_W', 0),
    'occupied budget': h => h.own('Control.HeaterCheapGridAllocation_W', 1000),
    'manual mode': h => h.put(h.p.mode, 2),
    'manual setpoint': h => h.put(h.p.targets.HK1, 22),
    'other writer': h => h.put(h.p.targets.HK1, 21, {from: 'system.adapter.javascript.0'}),
    'wrong metadata': h => {h.adapter.getForeignObjectAsync = async () => ({type: 'state'});},
    'target collision': h => {h.config.heatingSetpointId = h.p.targets.HK1;},
    'foreign SG boost': h => {h.config.heatPumpSgReadyStateId = 'sensor.0.sg'; h.put('sensor.0.sg', 3);},
    'grid limit': h => {h.context.currentConsumptionLimit = () => ({valid: true, active: true});},
    'invalid grid limit': h => {h.context.currentConsumptionLimit = () => ({valid: false, active: false});},
    'lost heating status': h => h.put(h.p.locks.Kühlung, 0, {q: 64}),
    'defrost': h => h.put(h.p.locks.Abtauung, 1),
    'auxiliary heat': h => h.put(h.p.locks['NHZ 1'], 1),
    'plant fault': h => h.put(h.p.locks.Anlagenfehler, 1),
    'buffer full': h => h.put(h.p.buffer, 45),
    'invalid offset': h => {h.config.heatPumpTariffRiseK = -1;}
})) test(`no setpoint command on ${label}`, async t => {
    const h = rig(t); change(h); await h.start();
    assert.deepEqual(h.writes, []);
    assert.equal(h.read('OutputOwned'), false);
});

test('manual change while active wins, even on unload', async t => {
    const h = rig(t);
    await h.start(); h.advance(10); h.put(h.p.targets.HK1, 21.5); await h.driver.tick();
    h.advance(10); h.put(h.p.targets.HK1, 22); await h.driver.tick();
    h.adapter.unloading = true; await h.driver.stop();
    assert.equal(h.read('OutputOwned'), false);
    assert.equal(h.writes.length, 1);
    assert.match(h.read('Setpoints.HK1.Status'), /Manuelle Änderung/);
});

test('a restart restores a retained owned value first, even with new output permission off', async t => {
    const h = rig(t); await h.start();
    h.advance(10); h.put(h.p.targets.HK1, 21.5); h.config.heatPumpSetpointMode = 'off';
    const restarted = new HeatPumpOutput(h.adapter);
    restarted.start(); await restarted.running;
    assert.deepEqual(h.writes[1], [h.p.targets.HK1, 21]);
    h.advance(10); h.put(h.p.targets.HK1, 21);
    await restarted.tick();
    assert.equal(h.read('Setpoints.HK1.Claim_JSON'), '');
});

test('a failed ownership write cannot reach the ISG', async t => {
    const h = rig(t); const publish = h.adapter.setCompatState;
    h.adapter.setCompatState = async (id, val) => {
        if (id.endsWith('Claim_JSON')) throw new Error('persistence failed');
        return publish(id, val);
    };
    await h.start();
    assert.equal(h.writes.length, 0);
    assert.match(h.read('Setpoints.HK1.Status'), /persistence failed/);
});

test('permission loss while persisting cancels an increase before dispatch', async t => {
    const h = rig(t); const publish = h.adapter.setCompatState;
    h.adapter.setCompatState = async (id, val) => {
        await publish(id, val);
        if (id.endsWith('Claim_JSON') && val) h.own('System.RealOutputsEnabled', false);
    };
    await h.start();
    assert.equal(h.writes.length, 0);
    assert.equal(h.read('Setpoints.HK1.Claim_JSON'), '');
});

test('unload returns a confirmed setpoint once and never sends zero', async t => {
    const h = rig(t);
    await h.start(); h.advance(10); h.put(h.p.targets.HK1, 21.5);
    await h.driver.tick(); h.adapter.unloading = true;
    await h.driver.stop(); await h.driver.stop();
    assert.deepEqual(h.writes, [[h.p.targets.HK1, 21.5], [h.p.targets.HK1, 21]]);
});

test('unconfirmed write has no blind retry and does not count as an active setpoint', async t => {
    const h = rig(t);
    await h.start(); h.advance(50); await h.driver.tick(); h.advance(350); await h.driver.tick();
    assert.equal(h.writes.length, 1);
    assert.equal(h.read('OutputActive'), false);
    assert.match(h.read('Setpoints.HK1.Status'), /nicht übernommen/);
});

test('measured pump uptake sustains a PV boost without permitting a fresh grid purchase', async t => {
    const h = rig(t, '12:00');
    h.pv(3000); await h.start();
    h.advance(10); h.put(h.p.targets.HK1, 22); h.put(h.config.gridExportId, 300);
    h.put(h.config.heatPumpPowerId, 2100);
    await h.driver.tick();
    assert.equal(h.read('OutputActive'), true);
    assert.deepEqual(h.writes, [[h.p.targets.HK1, 22]]);
    h.advance(10); h.put(h.config.gridExportId, 0); h.put(h.config.gridImportId, 800);
    await h.driver.tick();
    assert.deepEqual(h.writes[1], [h.p.targets.HK1, 21]);
});

test('connection loss preserves the claim and restores on reconnect after a new observation', async t => {
    const h = rig(t, '01:00', {heatPumpConnectionId: 'wp.0.online'});
    h.put(h.config.heatPumpConnectionId, true); await h.start();
    h.advance(10); h.put(h.p.targets.HK1, 21.5); await h.driver.tick();
    h.put(h.config.heatPumpConnectionId, false); await h.driver.tick();
    assert.equal(h.writes.length, 1);
    assert.match(h.read('Setpoints.HK1.Status'), /Rückgabe offen/);
    h.advance(10); h.put(h.config.heatPumpConnectionId, true); await h.driver.tick();
    assert.deepEqual(h.writes[1], [h.p.targets.HK1, 21]);
});

test('a different ISG instance after restart never receives the former return or a new command', async t => {
    const h = rig(t); await h.start(); h.advance(10);
    h.config.heatPumpIsgInstance = 'modbus.7';
    const restarted = new HeatPumpOutput(h.adapter);
    restarted.start(); await restarted.running;
    assert.equal(h.writes.length, 1);
    assert.match(h.read('Setpoints.Status'), /frühere ISG-Instanz/);
});

test('a malformed ownership record cannot supply an arbitrary target or temperature', async t => {
    const h = rig(t);
    h.own('Devices.HeatPump.Setpoints.HK1.Claim_JSON', JSON.stringify({
        version: 1, instance: 'modbus.6', base: 55, target: 21, sentAt: Date.now() - 15000, returnAt: 0}));
    await h.start();
    assert.deepEqual(h.writes, []);
    assert.match(h.read('Setpoints.Status'), /Unklare gespeicherte Zuordnung/);
});

test('the reserved share waits for the other heater and is freed if the WPM is changed locally', async t => {
    const h = rig(t);
    h.own('Control.HeaterCheapGridAllocation_W', 2000);
    await h.start();
    assert.equal(h.read('Setpoints.GridReserve_W'), 2500);
    assert.equal(h.writes.length, 0);
    h.own('Control.HeaterCheapGridAllocation_W', 500);
    h.advance(10); await h.driver.tick();
    assert.equal(h.writes.length, 1);
    h.advance(10); h.put(h.p.targets.HK1, 23); await h.driver.tick();
    h.advance(10); await h.driver.tick();
    assert.equal(h.read('Setpoints.GridReserve_W'), 0);
});

test('DHW is independently capped and never gets a negative shift', async t => {
    const h = rig(t, '10:00', {heatPumpHk1Type: 'off', heatPumpDhwShiftEnabled: true, heatPumpDhwBaseC: 54});
    h.put(h.p.targets.DHW, 54); h.pv(3000); await h.start();
    assert.deepEqual(h.writes, [[h.p.targets.DHW, 55]]);
    h.advance(10); h.put(h.p.targets.DHW, 55); h.put(h.p.water, 55);
    await h.driver.tick();
    assert.deepEqual(h.writes[1], [h.p.targets.DHW, 54]);
});

test('admin separates optional sections, hides inactive circuits and leaves links inside this instance', () => {
    const tab = require('../admin/jsonConfig.json').items.heatPumpTab.items;
    const visible = (name, data) => !new Function('data', 'return ' + (tab[name].hidden || 'false'))(data);
    assert.ok(!visible('heatPumpHk1RoomId', defaults));
    assert.ok(!visible('heatPumpCoolingFlowTemperatureId', defaults));
    const data = {...defaults, heatPumpSetpointMode: 'preview', heatPumpHk2Type: 'floor'};
    assert.ok(visible('heatPumpHk2RoomId', data));
    assert.ok(!visible('heatPumpHk1RoomId', data));
    assert.ok(!visible('heatPumpDhwBaseC', data));
    assert.ok(!visible('heatPumpFloorLeadMin', data));
    assert.ok(visible('heatPumpFloorLeadMin', {...data, heatPumpDetails: true}));
    for (const target of ['pricesTab', 'thermalStrategyTab', 'heatingRoomsTab']) {
        const link = tab['_hpLink' + target];
        const hash = '#tab-instances/config/system.adapter.ems-optimizer.2';
        const destination = new Function('window', 'return `' + link.href + '`')({location: {hash: hash + '/heatPumpTab'}});
        assert.equal(destination, hash + '/' + target);
    }
});

test('HK1–5 and DHW resolve only the six documented comfort registers', () => {
    const p = isgProfile('modbus.6');
    assert.deepEqual(addresses, {HK1: 1501, HK2: 1504, HK3: 1550, HK4: 1553, HK5: 1556, DHW: 1509,
        KK1: 1703, KK2: 1704, KK3: 1705, KK4: 1706, KK5: 1707});
    const ids = sources({...defaults, heatPumpIsgInstance: 'modbus.6',
        heatPumpHk3RoomId: 'room.0.three', heatPumpHk4RoomId: 'room.0.four', heatPumpHk5RoomId: 'room.0.*'});
    assert.equal(new Set(ids).size, 25);
    assert.ok(ids.includes('room.0.three') && ids.includes('room.0.four') && !ids.includes('room.0.*'));
    for (const [key, offset] of Object.entries(addresses)) {
        if (key.startsWith('KK')) {
            assert.equal(p.targets[key], `modbus.6.holdingRegisters.${offset}_${offset}_Erweiterte_Systemparameter_set_flow_temperature_cc_${key[2]}_hk_${key[2]}_rw`);
            assert.ok(ids.includes(p.targets[key]));
            continue;
        }
        const name = key === 'DHW' ? 'dhw' : 'hk_' + key[2];
        assert.equal(p.targets[key], `modbus.6.holdingRegisters.${offset}_${offset}_Systemparameter_comfort_temperature_${name}_rw`);
        assert.ok(ids.includes(p.targets[key]));
    }
});

function mixedCircuits(h, numbers) {
    for (const i of numbers) {
        const prefix = 'heatPumpHk' + i;
        h.config[prefix + 'RoomId'] = 'room.0.circuit' + i;
        h.config[prefix + 'Type'] = i % 2 ? 'radiator' : 'floor';
        h.put(h.config[prefix + 'RoomId'], 21);
        h.put(h.p.targets['HK' + i], 21);
    }
}

test('HK1–4 use separate normal values, shifts and claims with one shared grid reserve', async t => {
    const h = rig(t, '04:59', {heatPumpHk3Custom: true, heatPumpHk3TariffRiseK: 0.3,
        heatPumpHk4Custom: true, heatPumpHk4TariffRiseK: 0.8, heatPumpHk4BaseC: 22});
    mixedCircuits(h, [2, 3, 4]);
    const {HK1, HK2, HK3, HK4} = h.p.targets;
    h.put(HK4, 22);
    await h.start();
    assert.deepEqual(h.writes, [[HK1, 21.5], [HK2, 21.5], [HK3, 21.3], [HK4, 22.8]]);
    assert.equal(h.read('Setpoints.GridReserve_W'), 2500);
    h.advance(10);
    for (const [id, value] of h.writes) h.put(id, value);
    await h.driver.tick();
    assert.equal(h.read('Setpoints.HK4.Readback_C'), 22.8);
    assert.equal(h.read('Setpoints.HK5.Claim_JSON'), '');
    h.advance(60);
    h.put(HK3, 23); // local intervention must survive the end of NT
    await h.driver.tick();
    assert.deepEqual(h.writes.slice(4), [[HK1, 21], [HK2, 21], [HK4, 22]]);
    assert.equal(h.read('Setpoints.HK3.Claim_JSON'), '');
    assert.equal(h.read('Setpoints.GridReserve_W'), 0);
});

test('four mixed circuits without HK1 and independent DHW honor individual PV settings', async t => {
    const h = rig(t, '12:00', {heatPumpHk1Type: 'off', heatPumpHk4Custom: true, heatPumpHk4PvRiseK: 0,
        heatPumpHk5Custom: true, heatPumpHk5PvRiseK: 1.4, heatPumpDhwShiftEnabled: true});
    mixedCircuits(h, [2, 3, 4, 5]);
    const {HK2, HK3, HK5, DHW} = h.p.targets;
    h.pv(3400);
    await h.start();
    assert.deepEqual(h.writes, [[HK2, 22], [HK3, 22], [HK5, 22.4], [DHW, 53]]);
    assert.equal(h.read('Setpoints.HK4.Target_C'), 21);
    assert.equal(h.read('Setpoints.HK1.Target_C'), null);
    h.advance(10);
    for (const [id, value] of h.writes) h.put(id, value);
    h.put(h.p.locks['NHZ 2'], 1);
    await h.driver.tick();
    assert.deepEqual(h.writes.slice(4), [[HK2, 21], [HK3, 21], [HK5, 21], [DHW, 50]]);
});

test('each emitter can override the standard lead time, including zero', async t => {
    const h = rig(t, '15:00', {heatPumpHk3Custom: true, heatPumpHk3RadiatorLeadMin: 90,
        heatPumpHk4Custom: true, heatPumpHk4FloorLeadMin: 0});
    mixedCircuits(h, [2, 3, 4, 5]);
    await h.start();
    assert.deepEqual(h.writes, [[h.p.targets.HK2, 21.5], [h.p.targets.HK3, 21.5]]);
});

test('peak reductions respect per-circuit floors while invalid data only blocks its circuit', async t => {
    const h = rig(t, '17:00', {heatPumpHk1Type: 'off', heatPumpHk3Custom: true, heatPumpHk3HighDropK: 0.9,
        heatPumpHk3FloorC: 20.4, heatPumpHk4Custom: true, heatPumpHk4HighDropK: 0.2});
    mixedCircuits(h, [2, 3, 4, 5]);
    h.put('room.0.circuit2', 21, {ts: Date.now() - 3601000});
    h.put(h.p.targets.HK5, -3276.8);
    await h.start();
    assert.deepEqual(h.writes, [[h.p.targets.HK3, 20.4], [h.p.targets.HK4, 20.8]]);
});

test('bad custom values and wrong register metadata never authorize a shift', async t => {
    const h = rig(t, '01:00', {heatPumpHk1Type: 'off', heatPumpHk3Custom: true, heatPumpHk3TariffRiseK: 2,
        heatPumpHk4Custom: true, heatPumpHk4FloorLeadMin: -1});
    mixedCircuits(h, [3, 4, 5]);
    const original = h.adapter.getForeignObjectAsync;
    h.adapter.getForeignObjectAsync = async id => {
        const obj = await original(id);
        if (id === h.p.targets.HK5) obj.native.address = 1557;
        return obj;
    };
    await h.start();
    assert.deepEqual(h.writes, []);
    assert.match(h.read('Setpoints.HK5.Status'), /1556/);
    for (const i of [3, 4]) assert.match(h.read('Setpoints.HK' + i + '.Status'), /Heizkreiseinstellungen/);
});

test('a disabled HK5 can recover a persisted claim on restart without touching other channels', async t => {
    const h = rig(t, '01:00', {heatPumpSetpointMode: 'off', globalWriteEnabled: false});
    h.own('Devices.HeatPump.Setpoints.HK5.Claim_JSON', JSON.stringify({
        version: 1, instance: 'modbus.6', base: 21, target: 22, sentAt: Date.now() - 15000, returnAt: 0}));
    h.put(h.p.targets.HK5, 22);
    await h.start();
    assert.deepEqual(h.writes, [[h.p.targets.HK5, 21]]);
    h.advance(10);
    h.put(h.p.targets.HK5, 21);
    await h.driver.tick();
    assert.equal(h.read('OutputOwned'), false);
});

test('older settings keep shared behavior, new circuits are off and per-type fields are conditional', async t => {
    const h = rig(t, '01:00', {heatPumpTariffRiseK: 0.7});
    for (const key of Object.keys(h.config)) {
        if (/^heatPumpHk[345]|^heatPumpHk[12](Custom|TariffRiseK|HighDropK|PvRiseK|FloorLeadMin|RadiatorLeadMin)$/.test(key))
            delete h.config[key];
    }
    await h.start();
    assert.deepEqual(h.writes, [[h.p.targets.HK1, 21.7]]);
    const fields = require('../admin/jsonConfig.json').items.heatPumpTab.items;
    for (let i = 1; i <= 5; i++) {
        const prefix = 'heatPumpHk' + i;
        const data = {...defaults, heatPumpSetpointMode: 'preview'};
        const visible = field => !new Function('data', 'return ' + fields[prefix + field].hidden)(data);
        assert.equal(data[prefix + 'Type'], 'off');
        assert.equal(data[prefix + 'Custom'], false);
        assert.ok(!visible('RoomId') && !visible('Custom'));
        data[prefix + 'Type'] = 'floor';
        assert.ok(visible('RoomId') && visible('Custom') && !visible('TariffRiseK'));
        data[prefix + 'Custom'] = true;
        assert.ok(visible('PvRiseK') && visible('FloorLeadMin') && !visible('RadiatorLeadMin'));
        data[prefix + 'Type'] = 'radiator';
        assert.ok(!visible('FloorLeadMin') && visible('RadiatorLeadMin'));
    }
});

test('all five circuits and DHW can preheat together and still reserve the WP share only once', async t => {
    const h = rig(t, '01:00', {heatPumpDhwShiftEnabled: true});
    mixedCircuits(h, [2, 3, 4, 5]);
    h.own('Control.HeaterCheapGridAllocation_W', 501);
    await h.start();
    assert.equal(h.read('Setpoints.GridReserve_W'), 2500);
    assert.deepEqual(h.writes, []);
    h.own('Control.HeaterCheapGridAllocation_W', 500);
    h.advance(10);
    await h.driver.tick();
    assert.deepEqual(h.writes, Object.values(h.p.targets).slice(0, 6).map(id => [id, id === h.p.targets.DHW ? 53 : 21.5]));
    assert.equal(h.read('Setpoints.GridReserve_W'), 2500);
    h.advance(10);
    for (const [id, value] of h.writes) h.put(id, value);
    h.config.heatPumpHk4Type = 'off';
    await h.driver.tick();
    assert.deepEqual(h.writes.slice(6), [[h.p.targets.HK4, 21]]);
    assert.equal(h.read('Setpoints.GridReserve_W'), 2500);
});

function cooled(t, numbers = [2]) {
    const h = rig(t, '12:00', {heatPumpDhwShiftEnabled: true});
    mixedCircuits(h, numbers);
    h.put(h.p.locks.Kühlung, 1);
    h.pv(3000);
    for (const i of numbers) {
        const name = 'heatPumpHk' + i + 'Cooling';
        h.config[name + 'Mode'] = 'active';
        h.config[name + 'FlowId'] = 'sensor.0.flow' + i;
        h.config[name + 'PermitId'] = 'sensor.0.permit' + i;
        h.config[name + 'Rooms'] = ['a', 'b'].map(suffix => ({
            temperatureId: 'knx.0.temp' + i + suffix, humidityId: 'knx.0.rh' + i + suffix
        }));
        h.put('sensor.0.flow' + i, 22);
        h.put('sensor.0.permit' + i, true);
        h.put(h.p.targets['KK' + i], 22);
        h.put('knx.0.temp' + i + 'a', 26);
        h.put('knx.0.temp' + i + 'b', 25);
        h.put('knx.0.rh' + i + 'a', 45);
        h.put('knx.0.rh' + i + 'b', 45);
    }
    return h;
}

test('cooling uses the highest paired dew point per floor loop rounded upward and excludes radiators and DHW', async t => {
    const h = cooled(t, [2, 3, 4, 5]);
    h.put('knx.0.rh2b', 68);
    h.config.heatPumpHk4CoolingFlowTargetC = 18;
    await h.start();
    assert.deepEqual(h.writes, [[h.p.targets.KK2, 20.7], [h.p.targets.KK4, 18]], h.read('Setpoints.KK2.Status'));
    assert.match(h.read('Setpoints.KK2.Status'), /Taupunkt 18.7/);
    assert.equal(h.read('Setpoints.GridReserve_W'), 0);
    h.advance(10);
    h.put(h.p.targets.KK2, 20.7); h.put(h.p.targets.KK4, 18);
    h.put('knx.0.rh2a', 90);
    await h.driver.tick();
    assert.deepEqual(h.writes.slice(2), [[h.p.targets.KK2, 22]]);
    assert.equal(h.read('OutputActive'), true);
    assert.match(h.read('Setpoints.KK4.Status'), /bestätigt/);
});

test('cooling is off by default, preview never grants a write, and exact sensor IDs are subscribed', async t => {
    const h = cooled(t, [2, 4]);
    for (let i = 1; i <= 5; i++) assert.equal(defaults['heatPumpHk' + i + 'CoolingMode'], 'off');
    h.config.heatPumpHk2CoolingMode = 'preview';
    h.config.heatPumpHk2CoolingPermitId = '';
    h.config.heatPumpHk4CoolingMode = 'off';
    const ids = sources(h.config);
    assert.ok(ids.includes('knx.0.temp2a') && ids.includes('knx.0.rh2b') && ids.includes('sensor.0.flow2'));
    assert.ok(!ids.includes('knx.0.temp4a'));
    await h.start();
    assert.equal(h.read('Setpoints.KK2.Target_C'), 20);
    assert.match(h.read('Setpoints.KK2.Status'), /Vorschau/);
    assert.deepEqual(h.writes, []);
    h.config.heatPumpSetpointMode = 'preview';
    h.config.heatPumpHk4CoolingMode = 'active';
    await h.driver.tick();
    assert.equal(h.read('Setpoints.KK4.Target_C'), 20);
    assert.deepEqual(h.writes, []);
});

for (const [label, change] of Object.entries({
    'loss of power feedback': h => h.put(h.config.heatPumpPowerId, null),
    'stale permit': h => h.put('sensor.0.permit2', 1, {ts: Date.now() - 121000}),
    'denied permit': h => h.put('sensor.0.permit2', false),
    'stale humidity': h => h.put('knx.0.rh2b', 40, {ts: Date.now() - 301000}),
    'missing room': h => {h.config.heatPumpHk2CoolingRooms = [];},
    'wildcard': h => {h.config.heatPumpHk2CoolingRooms[1].temperatureId = 'knx.0.*';},
    'repeated humidity': h => {h.config.heatPumpHk2CoolingRooms[1].humidityId = 'knx.0.rh2a';},
    'bad quality': h => h.put('knx.0.temp2a', 26, {q: 64}),
    'unacknowledged flow': h => h.put('sensor.0.flow2', 22, {ack: false}),
    'invalid humidity': h => h.put('knx.0.rh2b', 0),
    'insufficient margin': h => {h.config.heatPumpHk2CoolingMarginK = 1.9;},
    'target below limit': h => {h.config.heatPumpHk2CoolingFlowTargetC = 17;},
    'flow below dew guard': h => {h.put('knx.0.rh2b', 68); h.put('sensor.0.flow2', 20.6);},
    'no demand': h => {h.config.heatPumpHk2CoolingRoomTargetC = 26;},
    'insufficient PV': h => h.pv(2400),
    'unconfirmed mode': h => h.put(h.p.locks.Kühlung, 2),
    'conflicting feedback': h => {h.config.heatingCoolingActiveId = 'knx.0.mode'; h.put('knx.0.mode', false);},
    'lost master': h => h.own('System.RealOutputsEnabled', false),
    'wrong baseline': h => h.put(h.p.targets.KK2, 23),
    'permission revoked during persistence': h => {
        const save = h.adapter.setCompatState;
        h.adapter.setCompatState = async (id, value) => {
            await save(id, value);
            if (id.endsWith('.KK2.Claim_JSON')) h.config.heatPumpHk2CoolingMode = 'preview';
        };
    }
})) test('cooling blocked on ' + label, async t => {
    const h = cooled(t);
    change(h);
    assert.ok(sources(h.config).every(id => !id.includes('*')));
    await h.start();
    assert.deepEqual(h.writes, []);
    assert.equal(h.read('OutputOwned'), false);
});

test('pending cooling return survives permission loss and stale bus until exact fresh readback', async t => {
    const h = cooled(t);
    await h.start();
    h.advance(10); h.put(h.p.targets.KK2, 20, {ack: false}); h.put('sensor.0.permit2', 0);
    await h.driver.tick();
    assert.equal(h.writes.length, 1);
    h.advance(10); h.put(h.p.targets.KK2, 20); h.put('sensor.0.permit2', 1);
    await h.driver.tick();
    assert.deepEqual(h.writes[1], [h.p.targets.KK2, 22]);
    h.advance(10); h.put(h.p.targets.KK2, 22);
    await h.driver.tick();
    assert.equal(h.read('OutputOwned'), false);
});

test('cooling return precedes heating and survives restart with the channel disabled', async t => {
    const h = cooled(t);
    await h.start();
    h.advance(10); h.put(h.p.targets.KK2, 20); h.put(h.p.locks.Kühlung, 0);
    h.config.heatPumpHk2CoolingMode = 'off';
    const restarted = new HeatPumpOutput(h.adapter);
    restarted.start(); await restarted.running;
    assert.deepEqual(h.writes, [[h.p.targets.KK2, 20], [h.p.targets.KK2, 22]]);
});

test('cooling uses only measured export, with a separate hold threshold', async t => {
    const h = cooled(t);
    await h.start();
    h.advance(10); h.put(h.p.targets.KK2, 20); h.pv(1400);
    await h.driver.tick();
    assert.equal(h.writes.length, 1);
    h.advance(10); h.put(h.config.gridExportId, 0);
    h.own('Control.HeaterPVAllocation_W', 3000);
    h.own('Devices.MyPV_DHW.OutputActive', true); h.own('Actual.MyPV_DHW_W', 3000);
    await h.driver.tick();
    assert.deepEqual(h.writes[1], [h.p.targets.KK2, 22]);
});

test('preview and denied commands never prime the lower cooling threshold', async t => {
    const h = cooled(t, [2, 4]);
    h.config.heatPumpHk2CoolingMode = 'preview';
    h.own('System.RealOutputsEnabled', false);
    await h.start();
    assert.equal(h.read('Setpoints.KK4.Target_C'), 20);
    h.advance(10); h.pv(1500);
    h.config.heatPumpHk2CoolingMode = 'active';
    h.own('System.RealOutputsEnabled', true);
    await h.driver.tick();
    assert.deepEqual(h.writes, []);
    h.pv(2600);
    await h.driver.tick();
    assert.deepEqual(h.writes, [[h.p.targets.KK2, 20], [h.p.targets.KK4, 20]]);
});

test('a configured cooling flag must agree with the WPM and cannot also be the permit', async t => {
    const h = cooled(t);
    h.config.heatingCoolingActiveId = 'sensor.0.permit2';
    await h.start();
    assert.deepEqual(h.writes, []);
    assert.match(h.read('Setpoints.KK2.Status'), /Taupunktfreigabe/);
    h.config.heatingCoolingActiveId = 'sensor.0.active';
    h.put('sensor.0.active', true);
    await h.driver.tick();
    assert.deepEqual(h.writes, [[h.p.targets.KK2, 20]]);
});

test('admin shows rooms before enabling cooling and limits cooling to selected floor circuits', () => {
    const fields = require('../admin/jsonConfig.json').items.heatPumpTab.items;
    const visible = (name, data) => !new Function('data', 'return ' + fields[name].hidden)(data);
    for (let i = 1; i <= 5; i++) {
        const name = 'heatPumpHk' + i;
        const config = {...defaults, heatPumpSetpointMode: 'preview', [name + 'Type']: 'radiator'};
        assert.equal(visible(name + 'CoolingMode', config), false);
        config[name + 'Type'] = 'floor';
        assert.equal(visible(name + 'CoolingMode', config), true);
        assert.equal(visible(name + 'CoolingRooms', config), true);
        config[name + 'CoolingMode'] = 'preview';
        assert.equal(visible(name + 'CoolingRooms', config), true);
        assert.equal(visible(name + 'CoolingPermitId', config), false);
        config[name + 'CoolingMode'] = 'active';
        assert.equal(visible(name + 'CoolingPermitId', config), true);
    }
});

function heated(t, time = '12:00') {
    const h = rig(t, time);
    h.config.heatPumpHk1CoolingRooms = [
        {name: 'Bedroom', role: 'heat', temperatureId: 'room.0.sleep', heatC: 19, ceilingC: 20.5},
        {name: 'Bath', role: 'both', temperatureId: 'room.0.bath', humidityId: 'room.0.rh', heatC: 23, ceilingC: 24},
        {name: 'Unused', role: 'off', temperatureId: 'room.0.inactive'}
    ];
    h.put('room.0.sleep', 19.2);
    h.put('room.0.bath', 23);
    return h;
}

test('radiator heating uses selected indoor temperatures without requiring cooling or humidity', async t => {
    const h = heated(t);
    const ids = sources(h.config);
    assert.ok(ids.includes('room.0.sleep') && ids.includes('room.0.bath'));
    assert.ok(!ids.includes('room.0.inactive') && !ids.includes('room.0.rh') && !ids.includes('room.0.radiator'));
    h.put('room.0.radiator', 30);
    h.pv(3000);
    await h.start();
    assert.equal(h.read('Setpoints.HK1.ColdestRoom_C'), 19.2);
    assert.match(h.read('Setpoints.HK1.RoomsStatus'), /Bedroom/);
    assert.deepEqual(h.writes, [[h.p.targets.HK1, 22]]);
    h.advance(10); h.put(h.p.targets.HK1, 22); h.put('room.0.bath', 24);
    await h.driver.tick();
    assert.deepEqual(h.writes[1], [h.p.targets.HK1, 21]);
    assert.match(h.read('Setpoints.HK1.Status'), /Bath.*Komfortobergrenze/);
});

test('HT checks every relative floor including warmer rooms with higher targets', async t => {
    const h = heated(t, '17:00');
    h.put('room.0.bath', 22.6);
    await h.start();
    assert.deepEqual(h.writes, []);
    assert.match(h.read('Setpoints.HK1.Status'), /Bath.*Komfortgrenze/);
    h.put('room.0.bath', 22.8);
    await h.driver.tick();
    assert.deepEqual(h.writes, [[h.p.targets.HK1, 20.5]]);
    h.advance(10); h.put(h.p.targets.HK1, 20.5); h.put('room.0.sleep', 18.5);
    await h.driver.tick();
    assert.deepEqual(h.writes[1], [h.p.targets.HK1, 21]);
    assert.match(h.read('Setpoints.HK1.Status'), /Bedroom.*Komfortgrenze/);
});

test('room headroom limits the common NT shift without writing individual room values', async t => {
    const h = heated(t, '01:00');
    h.config.heatPumpHk1CoolingRooms[0].ceilingC = 19.3;
    h.put('room.0.sleep', 18.9); h.put('room.0.bath', 22);
    await h.start();
    assert.deepEqual(h.writes, [[h.p.targets.HK1, 21.3]]);
    assert.equal(h.read('Setpoints.GridReserve_W'), 2500);
});

test('legacy cooling rows leave the single heating input in charge and preserve cooling subscriptions', async t => {
    const h = cooled(t);
    h.put(h.p.locks.Kühlung, 0);
    h.put('room.0.circuit2', 23);
    h.put('knx.0.temp2a', 18);
    await h.start();
    assert.equal(h.read('Setpoints.HK2.ColdestRoom_C'), 23);
    assert.equal(h.read('Setpoints.KK2.HottestRoom_C'), 25);
    assert.ok(!h.writes.some(([id]) => id === h.p.targets.HK2));
    const ids = sources(h.config);
    assert.ok(ids.includes('room.0.circuit2') && ids.includes('knx.0.rh2a'));
});

test('preview shows room measurements without ISG or WP enable and never dispatches', async t => {
    const h = cooled(t);
    h.config.heatPumpIsgInstance = '';
    h.config.heatPumpSetpointMode = 'preview';
    h.config.heatPumpPresent = false;
    h.config.heatPumpHk2CoolingRooms[0].role = 'both';
    h.put('knx.0.rh2b', 68);
    assert.equal(sources(h.config).filter(id => id === 'knx.0.temp2a').length, 1);
    await h.start();
    assert.equal(h.read('Setpoints.HK2.ColdestRoom_C'), 26);
    assert.equal(h.read('Setpoints.KK2.HottestRoom_C'), 26);
    assert.ok(Math.abs(h.read('Setpoints.KK2.MaxDewPoint_C') - 18.68) < 0.01);
    assert.deepEqual(h.writes, []);
});

test('cooling compares individual goals, and includes guard-only rooms in the dew limit', async t => {
    const h = cooled(t);
    const rows = h.config.heatPumpHk2CoolingRooms;
    Object.assign(rows[0], {name: 'Living', role: 'both', coolC: 27});
    Object.assign(rows[1], {name: 'Sleep', role: 'cool', coolC: 24});
    rows.push({name: 'Bath', role: 'heatDew', temperatureId: 'knx.0.tempC', humidityId: 'knx.0.rhC'});
    rows.push({role: 'heat', temperatureId: 'knx.0.tempD'});
    h.put('knx.0.tempC', 25); h.put('knx.0.rhC', 68); h.put('knx.0.tempD', 20);
    await h.start();
    assert.equal(h.read('Setpoints.HK2.ColdestRoom_C'), 20);
    assert.equal(h.read('Setpoints.KK2.HottestRoom_C'), 26);
    assert.match(h.read('Setpoints.HK2.RoomsStatus'), /Living.*Bath/);
    assert.match(h.read('Setpoints.KK2.Status'), /Sleep/);
    assert.deepEqual(h.writes, [[h.p.targets.KK2, 20.7]]);
    h.advance(10); h.put(h.p.targets.KK2, 20.7); h.put('knx.0.temp2b', 24);
    await h.driver.tick();
    assert.deepEqual(h.writes[1], [h.p.targets.KK2, 22]);
});

test('missing humidity from a guard-only room blocks its loop and clears stale diagnostics', async t => {
    const h = cooled(t, [2, 4]);
    h.config.heatPumpHk2CoolingRooms[1].role = 'dew';
    await h.start();
    h.advance(10); h.put(h.p.targets.KK2, 20); h.put(h.p.targets.KK4, 20);
    h.put('knx.0.rh2b', 55, {ack: false});
    await h.driver.tick();
    assert.equal(h.read('Setpoints.KK2.MaxDewPoint_C'), null);
    assert.equal(h.read('Setpoints.KK2.HottestRoom_C'), null);
    assert.deepEqual(h.writes.slice(2), [[h.p.targets.KK2, 22]]);
    assert.match(h.read('Setpoints.KK4.Status'), /bestätigt/);
});

test('dew point monitoring alone cannot request cooling', async t => {
    const h = cooled(t);
    for (const row of h.config.heatPumpHk2CoolingRooms) row.role = 'dew';
    await h.start();
    assert.ok(h.read('Setpoints.KK2.MaxDewPoint_C') > 0);
    assert.equal(h.read('Setpoints.KK2.HottestRoom_C'), null);
    assert.deepEqual(h.writes, []);
});

for (const [label, change] of Object.entries({
    'stale sensor': h => h.put('room.0.sleep', 19, {ts: Date.now() - 3600001}),
    'untrusted reading': h => h.put('room.0.sleep', 19, {ack: false}),
    'wildcard': (h, row) => {row.temperatureId = 'room.0.*';},
    'WPM target': (h, row) => {row.temperatureId = h.p.targets.HK1;},
    'duplicate ID': (h, row) => {row.temperatureId = 'room.0.bath';},
    'invalid role': (h, row) => {row.role = 'typo';},
    'inverted bounds': (h, row) => {row.ceilingC = 17;},
    'invalid override': (h, row) => {row.heatC = '21';},
    'malformed row': h => {h.config.heatPumpHk1CoolingRooms[0] = null;}
})) test('selected heating rooms cannot fall back to a healthy legacy sensor on ' + label, async t => {
    const h = heated(t);
    change(h, h.config.heatPumpHk1CoolingRooms[0]);
    assert.ok(sources(h.config).every(id => !id.includes('*')));
    h.pv(3000);
    await h.start();
    assert.deepEqual(h.writes, []);
    assert.equal(h.read('Setpoints.HK1.ColdestRoom_C'), null);
});

test('a lost room aborts queued heating and requires a return after delayed confirmation', async t => {
    const h = heated(t);
    h.pv(3000); await h.start();
    h.advance(10); h.put(h.p.targets.HK1, 22, {ack: false}); h.put('room.0.sleep', null);
    await h.driver.tick();
    assert.equal(h.writes.length, 1);
    h.advance(10); h.put(h.p.targets.HK1, 22); h.put('room.0.sleep', 19);
    await h.driver.tick();
    assert.deepEqual(h.writes[1], [h.p.targets.HK1, 21]);
});

test('the same room table is available for all enabled circuits, including radiators', () => {
    const fields = require('../admin/jsonConfig.json').items.heatPumpTab.items;
    for (let i = 1; i <= 5; i++) {
        const name = 'heatPumpHk' + i;
        const table = fields[name + 'CoolingRooms'];
        const hidden = new Function('data', 'return ' + table.hidden);
        assert.equal(hidden({...defaults, heatPumpSetpointMode: 'preview'}), true);
        for (const type of ['floor', 'radiator'])
            assert.equal(hidden({...defaults, heatPumpSetpointMode: 'preview', [name + 'Type']: type}), false);
        assert.deepEqual(table.items.map(x => x.attr), ['name', 'role', 'temperatureId', 'humidityId', 'heatC', 'ceilingC', 'coolC']);
        assert.equal(table.items.find(x => x.attr === 'role').default, 'cool');
    }
});
