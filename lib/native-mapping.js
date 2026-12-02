'use strict';

// Explicit native fields always win. The free JSON mapping remains a migration
// fallback so an update from 0.16 does not silently lose any source.
const FIELD_TO_MAPPING = Object.freeze({
    historyInstance: 'DP_SQL_INSTANCE',
    pvPowerId: 'DP_PV_POWER',
    bhkwPowerId: 'DP_BHKW_POWER',
    bhkwEnergyId: 'DP_BHKW_ENERGY',
    gridImportId: 'DP_GRID_IMPORT',
    gridExportId: 'DP_GRID_EXPORT',
    outsideTemperatureId: 'DP_OUTSIDE_TEMP',
    dhwTemperatureId: 'DP_DHW_TEMP',
    energyPriceSeriesId: 'DP_ENERGY_PRICE_SERIES',
    gridFeeSeriesId: 'DP_GRID_FEE_SERIES',
    dynamicEnergyPriceEnabledId: 'DP_DYNAMIC_ENERGY_ENABLED',
    dynamicGridFeeEnabledId: 'DP_DYNAMIC_GRID_ENABLED',
    holidayTodayId: 'DP_HOLIDAY_TODAY',
    holidayTomorrowId: 'DP_HOLIDAY_TOMORROW',
    holidayAfterTomorrowId: 'DP_HOLIDAY_AFTER_TOMORROW',
    weatherHourlyBaseId: 'DP_WEATHER_HOURLY_BASE',
    pvForecastBaseId: 'DP_PV_FORECAST_BASE',
    haFreePowerId: 'DP_HA_FREE_POWER',
    haCriticalId: 'DP_HA_CRITICAL',
    lppStateId: 'DP_LPP_STATE',
    lppLimitId: 'DP_LPP_LIMIT',
    house1PowerId: 'DP_HOUSE1',
    house2PowerId: 'DP_HOUSE2',
    hallPowerId: 'DP_HALL',
    apartmentPowerId: 'DP_APARTMENT',
    batterySocId: 'DP_BATTERY_SOC',
    batteryPowerId: 'DP_BATTERY_POWER',
    batteryAcPowerId: 'DP_BATTERY_AC_POWER',
    batterySetpointId: 'DP_BATTERY_SETPOINT',
    batteryHeartbeatId: 'DP_BATTERY_HEARTBEAT',
    batteryOnlineId: 'DP_BATTERY_ONLINE',
    batteryManualModeId: 'DP_BATTERY_MANUAL_MODE',
    batteryLocalModeId: 'DP_BATTERY_LOCAL_MODE',
    batteryFaultId: 'DP_BATTERY_FAULT',
    batteryTemperatureId: 'DP_BATTERY_TEMPERATURE',
    dhwPowerId: 'DP_DHW_POWER1',
    dhwHistoryId: 'DP_DHW_HISTORY',
    dhwTemp1Id: 'DP_DHW_TEMP1',
    dhwTemp2Id: 'DP_DHW_TEMP2',
    dhwTemp3Id: 'DP_DHW_TEMP3',
    dhwTemp4Id: 'DP_DHW_TEMP4',
    dhwEmergencySensorId: 'DP_DHW_EMERGENCY_TEMP',
    dhwReleaseId: 'DP_DHW_RELEASE',
    dhwParallelReleaseId: 'DP_DHW_PARALLEL_RELEASE',
    dhwOutletTempId: 'DP_DHW_OUTLET_TEMP',
    dhwConnectionId: 'DP_DHW_CONNECTION',
    dhwHysteresisId: 'DP_DHW_HYSTERESIS',
    heatingPowerId: 'DP_HEAT_POWER1',
    heatingHistoryId: 'DP_HEAT_HISTORY',
    heatingTempId: 'DP_HEAT_TEMP',
    heatingEmergencySensorId: 'DP_HEAT_EMERGENCY_TEMP',
    heatingSetpointId: 'DP_HEAT_SETPOINT',
    heatingConnectionId: 'DP_HEAT_CONNECTION',
    heatingCoolingActiveId: 'DP_HEAT_COOLING_ACTIVE',
    heatingCoolingHeartbeatId: 'DP_HEAT_COOLING_HEARTBEAT',
    heatingOutput1Id: 'DP_HEAT_OUTPUT1',
    heatingOutput2Id: 'DP_HEAT_OUTPUT2',
    heatingOutput3Id: 'DP_HEAT_OUTPUT3',
    heatingOutletTempId: 'DP_HEAT_OUTLET_TEMP',
    heatPumpPowerId: 'DP_HEAT_PUMP_POWER',
    heatPumpBufferTemperatureId: 'DP_HEAT_PUMP_BUFFER_TEMP',
    heatPumpDhwTemperatureId: 'DP_HEAT_PUMP_DHW_TEMP',
    heatPumpConnectionId: 'DP_HEAT_PUMP_CONNECTION',
    heatPumpSgReadyStateId: 'DP_HEAT_PUMP_SG_READY_STATE',
    heatPumpCoolingRoomTemperatureId: 'DP_HEAT_PUMP_COOLING_ROOM_TEMP',
    heatPumpCoolingDewPointId: 'DP_HEAT_PUMP_COOLING_DEW_POINT',
    heatPumpCoolingFlowTemperatureId: 'DP_HEAT_PUMP_COOLING_FLOW_TEMP',
    dhwSetpointId: 'DP_DHW_SETPOINT',
    dhwActualMirrorId: 'DP_DHW_ACTUAL_MIRROR',
    dhwOutput1Id: 'DP_DHW_OUTPUT1',
    dhwOutput2Id: 'DP_DHW_OUTPUT2',
    dhwOutput3Id: 'DP_DHW_OUTPUT3',
    dhwHaL1FreeCurrentId: 'DP_DHW_HA_L1_FREE_A',
    dhwHaL2FreeCurrentId: 'DP_DHW_HA_L2_FREE_A',
    dhwHaL3FreeCurrentId: 'DP_DHW_HA_L3_FREE_A',
    dhwHaL1CurrentId: 'DP_DHW_HA_L1_CURRENT_A',
    dhwHaL2CurrentId: 'DP_DHW_HA_L2_CURRENT_A',
    dhwHaL3CurrentId: 'DP_DHW_HA_L3_CURRENT_A',
    haL1ImportPowerId: 'DP_HA_L1_IMPORT_W',
    haL2ImportPowerId: 'DP_HA_L2_IMPORT_W',
    haL3ImportPowerId: 'DP_HA_L3_IMPORT_W',
    haL1ExportPowerId: 'DP_HA_L1_EXPORT_W',
    haL2ExportPowerId: 'DP_HA_L2_EXPORT_W',
    haL3ExportPowerId: 'DP_HA_L3_EXPORT_W',
    par14aId: 'DP_PAR14A',
    par14aLimitId: 'DP_PAR14A_LIMIT',
    lpcStateId: 'DP_LPC_STATE',
    lpcLimitId: 'DP_LPC_LIMIT',
    wallboxPriorityId: 'DP_WB_PRIORITY'
});

const WALLBOX_FIELDS = Object.freeze({
    SocEnergyId: 'SOC_ENERGY', SocMeasurementTimeId: 'SOC_MEASURED_AT', SocId: 'SOC', MinSocId: 'MIN_SOC', TargetSocId: 'TARGET', ReleaseId: 'RELEASE',
    UserAllowId: 'ALLOW', CarStateId: 'CAR', PhaseStateId: 'PHASES', PhaseModeId: 'PHASE_MODE', PowerId: 'POWER',
    L1CurrentId: 'L1_A', L2CurrentId: 'L2_A', L3CurrentId: 'L3_A',
    ManualMinCurrentId: 'AMIN'
});

const NATIVE_BINDINGS = Object.entries(FIELD_TO_MAPPING);
const WALLBOX_BINDINGS = [0, 1, 2].flatMap(wb => Object.entries(WALLBOX_FIELDS)
    .map(([suffix, keySuffix]) => [`wb${wb}${suffix}`, `DP_WB${wb}_${keySuffix}`]));

function text(value) { return typeof value === 'string' ? value.trim() : ''; }

function buildNativeMapping(config = {}, onInvalidJson = () => {}) {
    let mapping = {};
    try {
        const parsed = JSON.parse(String(config.dataPointMapJson || '{}'));
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) mapping = {...parsed};
        else onInvalidJson('Mapping JSON must contain an object');
    } catch (error) {
        onInvalidJson(error.message);
    }
    for (const [field, key] of NATIVE_BINDINGS) {
        const id = text(config[field]);
        if (id) mapping[key] = id;
    }
    const weatherForecastBase = text(mapping.DP_WEATHER_HOURLY_BASE).match(/^(.*\.forecast)\.hourly\.[^.]+$/)?.[1];
    if (weatherForecastBase) mapping.DP_WEATHER_QUARTER_HOUR_BASE = `${weatherForecastBase}.15min`;
    for (const [field, key] of WALLBOX_BINDINGS) {
        const id = text(config[field]);
        if (id) mapping[key] = id;
    }
    if (config.batteryDispatchMode === 'sunenergy-heads') {
        const instance = text(config.batterySunEnergyInstance) || 'sunenergyxt500.0';
        // Totals are for historical learning only. Control and forecasting use
        // complete per-head snapshots, never a partial adapter total as proof.
        mapping.DP_BATTERY_SOC = /^sunenergyxt500\.\d+$/.test(instance) ? `${instance}.total.soc` : '';
        mapping.DP_BATTERY_POWER = /^sunenergyxt500\.\d+$/.test(instance) ? `${instance}.total.batteryPower` : '';
    }
    return mapping;
}

// The forecast engine reads scalar fields from two provider layouts. The
// weather archive queries its own full rows directly when an archive is due.
function mappedInputPatterns(mapping) {
    const patterns = [];
    function fields(prefix, names) {
        for (const name of names) patterns.push(`${prefix}.${name}`);
    }
    for (const [key, raw] of Object.entries(mapping)) {
        const id = text(raw);
        if (!id || key === 'DP_SQL_INSTANCE' || /^PV_AREA[1-5]_(NAME|KWP)$/.test(key)) continue;
        // js-controller enumerates alias targets by prefix range during subscription.
        // Overlapping field globs would register the same alias more than once.
        if (id.startsWith('alias.') && ['DP_WEATHER_HOURLY_BASE', 'DP_WEATHER_QUARTER_HOUR_BASE',
            'DP_PV_FORECAST_BASE'].includes(key)) {
            patterns.push(`${id}.*`);
            continue;
        }
        if (key === 'DP_WEATHER_HOURLY_BASE' || key === 'DP_WEATHER_QUARTER_HOUR_BASE') {
            const rows = key === 'DP_WEATHER_HOURLY_BASE' ? 'hour*' : '*';
            fields(`${id}.${rows}`, ['date', 'temperature_2m', 'wind_speed_10m', 'cloud_cover']);
        } else if (key === 'DP_PV_FORECAST_BASE') {
            const areas = new Set([1, 2, 3, 4, 5].map(i => String(mapping[`PV_AREA${i}_NAME`] ?? '')));
            for (const area of areas) {
                fields(`${id}.${area}.hourly-forecast.hour*`, ['unix_time_stamp', 'global_tilted_irradiance']);
                if (/^open-meteo-weather\.\d+\.pv-forecast$/.test(id))
                    fields(`${id}.${area}.15-min-forecast.*`, ['unix_time_stamp', 'global_tilted_irradiance']);
            }
            // weatherHours also reads Carport as a fallback without a configured Carport area.
            fields(`${id}.Carport.hourly-forecast.hour*`, ['unix_time_stamp', 'temperature_2m', 'wind_speed_10m']);
        } else {
            patterns.push(id);
        }
    }
    return patterns;
}

function houseConnectionSettings(config = {}) {
    const legacyLimit = Number(config.wallboxHaLimitA ?? config.dhwHaLimitA ?? 50);
    const fuseA = Math.max(1, Number(config.houseConnectionFuseA ?? legacyLimit) || 50);
    const legacyIncrease = Number(config.wallboxHaIncreaseLimitA);
    const inferredReserve = Number.isFinite(legacyIncrease)
        ? Math.max(0, fuseA - legacyIncrease) : 4;
    const reserveA = Math.max(0, Number(config.houseConnectionReserveA ?? inferredReserve) || 0);
    return {fuseA, reserveA, increaseLimitA: Math.max(0, fuseA - reserveA)};
}

module.exports = {buildNativeMapping, mappedInputPatterns, houseConnectionSettings, FIELD_TO_MAPPING, WALLBOX_FIELDS};
