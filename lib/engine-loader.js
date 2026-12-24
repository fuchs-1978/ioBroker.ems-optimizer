'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {GridMeasurement} = require('./grid-measurement');
const {SMA_GRID_MAX_AGE_MS} = require('./source-diagnostics');
const {normalizeWallboxPowerKW} = require('./wallbox-measurement');
const {meanProgramWatts, historySources: applianceHistorySources} = require('./appliance-load');

// Both production and the isolated decision preview load these exact modules.
// Bootstrap is deliberately separate: it installs live schedules and listeners.
const MODULES = Object.freeze([
    'core', 'config-mapping', 'history', 'prices', 'forecast', 'vehicles', 'dhw-controller',
    'battery-controller', 'phase-test', 'heating-controller', 'heatpump-controller',
    'energy-coordination', 'grid-operator-control', 'planner', 'observer', 'realtime', 'dhw-output'
]);

function createEngineContext(namespace, mapping, sandbox, name = 'ems-observer-engine') {
    const context = vm.createContext({...sandbox, gridMeasurement: sandbox.gridMeasurement || new GridMeasurement(), vehicleSocEstimator: require('./vehicle-soc-estimator'),
        wallboxAllocationPolicy: require('./wallbox-allocation'), departureMeterPolicy: require('./departure-meter'),
        normalizeWallboxPowerKW, meanProgramWatts, applianceHistorySources,
        heatPumpChannels: require('./heatpump-setpoints').CHANNELS,
        loadForecastComparison: require('./load-forecast-comparison'),
        gridOperatorRuntime: require('./grid-operator-runtime')}, {name});
    Object.defineProperty(context, 'SMA_GRID_MAX_AGE_MS', {
        value: SMA_GRID_MAX_AGE_MS, enumerable: true, writable: false, configurable: false
    });
    for (const moduleName of MODULES) {
        const filename = path.join(__dirname, 'engine', `${moduleName}.js`);
        let source = fs.readFileSync(filename, 'utf8').replaceAll('__ADAPTER_ROOT__', namespace);
        for (const token of source.match(/__[A-Z0-9_]+__/g) || []) {
            const raw = mapping[token.slice(2, -2)] ?? '';
            const escaped = String(raw).replaceAll('\\', '\\\\').replaceAll("'", "\\'");
            source = source.replaceAll(token, () => escaped);
        }
        new vm.Script(source, {filename}).runInContext(context, {timeout: 1000});
    }
    return context;
}

module.exports = {createEngineContext, MODULES};
