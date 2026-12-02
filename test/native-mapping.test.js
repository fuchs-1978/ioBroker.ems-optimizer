'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {buildNativeMapping, mappedInputPatterns, houseConnectionSettings} = require('../lib/native-mapping');

test('alias forecast trees subscribe once per branch and scalar aliases use their exact ID', () => {
    const mapping = {DP_PV_FORECAST_BASE: 'alias.0.pv', DP_WEATHER_HOURLY_BASE: 'alias.0.weather.hourly',
        DP_WEATHER_QUARTER_HOUR_BASE: 'alias.0.weather.15min', DP_PV_POWER: 'alias.0.meter'};
    assert.deepEqual(mappedInputPatterns(mapping), ['alias.0.pv.*', 'alias.0.weather.hourly.*',
        'alias.0.weather.15min.*', 'alias.0.meter']);
});

test('the weather quarter-hour branch follows the selected hourly location', () => {
    const legacy = 'open-meteo-weather.0.first.weather.forecast.hourly.next_hours';
    const explicit = 'open-meteo-weather.1.second.weather.forecast.hourly.next_hours';
    const mapping = buildNativeMapping({weatherHourlyBaseId: explicit,
        dataPointMapJson: JSON.stringify({DP_WEATHER_HOURLY_BASE: legacy})});
    assert.equal(mapping.DP_WEATHER_QUARTER_HOUR_BASE, 'open-meteo-weather.1.second.weather.forecast.15min');
    assert.equal(buildNativeMapping({weatherHourlyBaseId: 'custom.hourly'}).DP_WEATHER_QUARTER_HOUR_BASE, undefined);
});

test('explicit AP2 fields override legacy JSON while untouched keys survive migration', () => {
    const mapping = buildNativeMapping({
        dataPointMapJson: JSON.stringify({DP_PV_POWER: 'legacy.pv', DP_CUSTOM: 'keep.me',
            DP_WB0_TARGET: 'legacy.target'}),
        pvPowerId: 'admin.pv', wb0TargetSocId: 'admin.target', outsideTemperatureId: 'admin.outside'
    });
    assert.equal(mapping.DP_PV_POWER, 'admin.pv');
    assert.equal(mapping.DP_WB0_TARGET, 'admin.target');
    assert.equal(mapping.DP_OUTSIDE_TEMP, 'admin.outside');
    assert.equal(mapping.DP_CUSTOM, 'keep.me');
});

test('blank explicit AP2 fields keep legacy mappings', () => {
    const mapping = buildNativeMapping({
        dataPointMapJson: JSON.stringify({DP_GRID_IMPORT: 'legacy.import'}), gridImportId: '   '
    });
    assert.equal(mapping.DP_GRID_IMPORT, 'legacy.import');
});

test('phase mode feedback participates in preload mapping and preserves legacy fallback', () => {
    const mapping=buildNativeMapping({wb0PhaseModeId:' go-e.0.psm ',wb1PhaseModeId:'',
        dataPointMapJson:JSON.stringify({DP_WB0_PHASE_MODE:'legacy.zero',DP_WB1_PHASE_MODE:'legacy.one'})});
    assert.equal(mapping.DP_WB0_PHASE_MODE,'go-e.0.psm');
    assert.equal(mapping.DP_WB1_PHASE_MODE,'legacy.one');
});

test('invalid legacy JSON is diagnosed but explicit fields still work', () => {
    const errors = [];
    const mapping = buildNativeMapping({dataPointMapJson: '{', pvPowerId: 'admin.pv'},
        message => errors.push(message));
    assert.equal(mapping.DP_PV_POWER, 'admin.pv');
    assert.equal(errors.length, 1);
});

test('central house-connection settings derive one working limit', () => {
    assert.deepEqual(houseConnectionSettings({houseConnectionFuseA: 50,
        houseConnectionReserveA: 4}), {fuseA: 50, reserveA: 4, increaseLimitA: 46});
    assert.deepEqual(houseConnectionSettings({wallboxHaLimitA: 63,
        wallboxHaIncreaseLimitA: 58}), {fuseA: 63, reserveA: 5, increaseLimitA: 58});
});

test('SunEnergy head mode derives historical sources from the selected instance only', () => {
    const mapping = buildNativeMapping({batteryDispatchMode: 'sunenergy-heads',
        batterySunEnergyInstance: 'sunenergyxt500.2', batterySocId: 'wrong.soc', batteryPowerId: 'wrong.dc',
        dataPointMapJson: '{"DP_BATTERY_SOC":"legacy.soc","DP_CUSTOM":"keep"}'});
    assert.equal(mapping.DP_BATTERY_SOC, 'sunenergyxt500.2.total.soc');
    assert.equal(mapping.DP_BATTERY_POWER, 'sunenergyxt500.2.total.batteryPower');
    assert.equal(mapping.DP_CUSTOM, 'keep');
    const invalid = buildNativeMapping({batteryDispatchMode: 'sunenergy-heads',
        batterySunEnergyInstance: 'other.0', batterySocId: 'wrong.soc'});
    assert.equal(invalid.DP_BATTERY_SOC, '');
    assert.equal(invalid.DP_BATTERY_POWER, '');
});

test('legacy battery sources remain explicit outside SunEnergy head mode', () => {
    const mapping = buildNativeMapping({batterySocId: 'legacy.soc', batteryPowerId: 'legacy.power'});
    assert.equal(mapping.DP_BATTERY_SOC, 'legacy.soc');
    assert.equal(mapping.DP_BATTERY_POWER, 'legacy.power');
});

test('BHKW power and counter explicit mappings override legacy sources independently', () => {
    const mapping = buildNativeMapping({bhkwPowerId: 'meter.power', bhkwEnergyId: 'meter.energy',
        dataPointMapJson: '{"DP_BHKW_POWER":"old.power","DP_BHKW_ENERGY":"old.energy"}'});
    assert.equal(mapping.DP_BHKW_POWER, 'meter.power'); assert.equal(mapping.DP_BHKW_ENERGY, 'meter.energy');
});

test('external binary budget is preloaded separately from contact and LPC without renaming legacy fields', () => {
    const mapping=buildNativeMapping({par14aId:'shelly.contact',par14aLimitId:' external.budget ',
        lpcStateId:'eebus.state',lpcLimitId:'eebus.limit'});
    assert.equal(mapping.DP_PAR14A,'shelly.contact');
    assert.equal(mapping.DP_PAR14A_LIMIT,'external.budget');
    assert.equal(mapping.DP_LPC_LIMIT,'eebus.limit');
});


test('all wallbox energy and measurement-time sources have explicit independent mappings', () => {
    const {buildNativeMapping}=require('../lib/native-mapping');
    for(const wb of [0,1,2]) {
        const mapping=buildNativeMapping({[`wb${wb}SocEnergyId`]:'energy',
            [`wb${wb}SocMeasurementTimeId`]:'measurementTime'});
        assert.equal(mapping[`DP_WB${wb}_SOC_ENERGY`],'energy');
        assert.equal(mapping[`DP_WB${wb}_SOC_MEASURED_AT`],'measurementTime');
    }
});
