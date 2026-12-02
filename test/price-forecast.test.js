'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const QUARTER = 900000;
// Public 2026 tariff schedule; no private runtime measurements.
const rules = [1, 4].flatMap(quarter => [
    {quarter, from: '23:00', to: '05:00', level: 'low'},
    {quarter, from: '05:00', to: '16:30', level: 'standard'},
    {quarter, from: '16:30', to: '21:00', level: 'high'},
    {quarter, from: '21:00', to: '23:00', level: 'standard'}
]).concat([2, 3].map(quarter => ({quarter, from: '00:00', to: '24:00', level: 'standard'})));
const tariffConfig = {gridFeeSource: 'schedule', gridTariffYear: 2026,
    gridTariffBasis: 'gross', gridTariffStandardCt: 7.19, gridTariffHighCt: 10.01,
    gridTariffLowCt: 0.71, gridTariffRules: rules};

function engine(config = {}, clock = '2026-10-01T14:00:00Z') {
    let now = Date.parse(clock);
    const states = new Map();
    class Clock extends Date {
        constructor(...args) { super(...(args.length ? args : [now])); }
        static now() { return now; }
    }
    const put = (id, val, extra = {}) => states.set(id, {val, ts: now, ack: true, q: 0, ...extra});
    const context = vm.createContext({vehicleSocEstimator: require('../lib/vehicle-soc-estimator'), nativeConfig: config, Date: Clock,
        getState: id => states.get(id), existsState: id => states.has(id),
        createState: (id, val) => { if (!states.has(id)) put(id, val); }, setState: put, log() {}});
    for (const file of ['core', 'prices', 'forecast', 'history', 'vehicles', 'planner', 'heatpump-controller']) {
        const source = fs.readFileSync(path.join(__dirname, '../lib/engine', `${file}.js`), 'utf8')
            .replaceAll('__ADAPTER_ROOT__', 'ems.0').replace(/__([A-Z0-9_]+)__/g, (_, key) => key);
        vm.runInContext(source, context);
    }
    const run = code => vm.runInContext(code, context);
    run("createStates(); createHeatPumpStates(); CFG.dp.dynamicEnergyPriceEnabled=''; CFG.dp.dynamicGridFeeEnabled=''; historyReady=true;");
    return {run, put, config, states, now: () => now, at: value => { now = Date.parse(value); },
        own: (suffix, value) => put(`ems.0.${suffix}`, value),
        price: value => run(`evaluatePriceAt(${value === undefined ? 'Date.now()' : Date.parse(value)})`),
        forecast: () => run('buildPriceForecast(Date.now())')};
}

function schedule(config = {}, clock) {
    const h = engine({...tariffConfig, ...config}, clock);
    h.own('Config.DynamicGridFeeEnabled', true);
    return h;
}

function weatherFixture(pvBase = 'pv') {
    const h = engine();
    h.run(`CFG.dp.weatherHourlyBase='wx'; CFG.dp.pvForecastBase='${pvBase}'; CFG.pvAreas=[{name:'Carport'},{name:'Roof'}]`);
    for (let hour = 0; hour < 48; hour++) {
        const timestamp = h.now() + hour * 3600000;
        h.put(`wx.hour${hour}.date`, timestamp);
        h.put(`wx.hour${hour}.temperature_2m`, 10);
        h.put(`wx.hour${hour}.wind_speed_10m`, 5);
        for (const area of ['Carport', 'Roof']) {
            h.put(`${pvBase}.${area}.hourly-forecast.hour${hour}.unix_time_stamp`, timestamp);
            h.put(`${pvBase}.${area}.hourly-forecast.hour${hour}.global_tilted_irradiance`, 1000);
        }
    }
    return h;
}

const meteoPv = 'open-meteo-weather.0.pv-forecast';
function addQuarterForecast(h) {
    h.run("CFG.dp.weatherQuarterHourBase='wx.15min'");
    for (let i = 0; i <= 16; i++) {
        h.put(`wx.15min.${i}.date`, h.now() + i * QUARTER);
        h.put(`wx.15min.${i}.temperature_2m`, i);
        h.put(`wx.15min.${i}.wind_speed_10m`, 11);
        for (const [area, index] of [['Carport', i], ['Roof', i + 30]]) {
            const id = `${meteoPv}.${area}.15-min-forecast.${index}`;
            h.put(`${id}.unix_time_stamp`, h.now() + (i + 1) * QUARTER);
            h.put(`${id}.global_tilted_irradiance`, i * 100);
        }
    }
}

function readBuiltForecast(h) {
    h.run('buildForecast()');
    const series = name => JSON.parse(h.states.get(`ems.0.Forecast.${name}_48h_JSON`).val);
    return {pv: series('PV'), weather: series('Weather'), heat: series('HeatDemandIndex')};
}

test('preloaded forecast fields reproduce the full 48-hour output including the Carport fallback', () => {
    const {mappedInputPatterns} = require('../lib/native-mapping');
    for (const pvBase of [meteoPv, 'custom.pv']) {
        const h = weatherFixture(pvBase);
        addQuarterForecast(h);
        h.run("CFG.pvAreas=[{name:'Roof'}]");
        h.put('wx.hour19.temperature_2m', null);
        h.put(`${pvBase}.Carport.hourly-forecast.hour19.temperature_2m`, 17);
        h.put('wx.hour19.cloud_cover', 77);
        h.put('wx.15min.3.cloud_cover', 25);
        h.put(`${pvBase}.Roof.daily-forecast.day0.unused`, 12);
        const before = readBuiltForecast(h);
        const mapping = {DP_PV_FORECAST_BASE: pvBase, PV_AREA1_NAME: 'Roof', PV_AREA1_KWP: '10',
            DP_WEATHER_HOURLY_BASE: 'wx', DP_WEATHER_QUARTER_HOUR_BASE: 'wx.15min',
            DP_SQL_INSTANCE: 'sql.0', DP_GRID_IMPORT: 'meter.import'};
        const selected = mappedInputPatterns(mapping);
        const match = id => selected.some(pattern => {
            const parts = pattern.split('*').map(part => part.replaceAll('.', '\\.'));
            return new RegExp(`^${parts.join('.*')}$`).test(id);
        });
        assert.ok(match('meter.import'));
        for (const id of ['meter.import.child', 'sql.0.info.connection', 'Roof', '10',
            `${pvBase}.Roof.daily-forecast.day0.unused`, `${pvBase}.Spare.hourly-forecast.hour1.unix_time_stamp`])
            assert.equal(match(id), false, id);
        for (const id of h.states.keys())
            if (!id.startsWith('ems.0.') && !match(id)) h.states.delete(id);
        assert.deepEqual(readBuiltForecast(h), before);
    }
});

test('the next four hours use exact weather and preceding-interval PV on the plan quarter-hour grid', () => {
    const h = weatherFixture(meteoPv); addQuarterForecast(h);
    const {pv, weather, heat} = readBuiltForecast(h);
    assert.equal(pv.length, 192);
    assert.deepEqual(pv.slice(0, 16).map(row => row.valueW), Array.from({length: 16}, (_, i) => i * 200));
    assert.ok(pv.slice(0, 16).every(row => row.source === '15min'));
    assert.equal(pv[16].valueW, 2000);
    assert.equal(pv[16].source, 'hourly');
    assert.equal(weather[15].temperatureC, 15);
    assert.equal(weather[16].temperatureC, 10);
    assert.equal(weather[15].temperatureSource, '15min');
    assert.equal(weather[16].temperatureSource, 'hourly');
    assert.equal(heat[0].value, 20.2);
    assert.equal(h.states.get('ems.0.Forecast.PVNext2h_Wh').val, 1400);
});

test('monthly PV factors are applied per area in both grids, using the delivery interval month', () => {
    const h = weatherFixture(meteoPv);
    const start = new Date(h.now());
    start.setMonth(9, 31);
    start.setHours(23, 45, 0, 0);
    h.at(start.toISOString());
    for (let hour = 0; hour < 8; hour++) {
        const timestamp = h.now() - 3 * QUARTER + hour * 3600000;
        h.put(`wx.hour${hour}.date`, timestamp);
        h.put(`wx.hour${hour}.temperature_2m`, 10);
        h.put(`wx.hour${hour}.wind_speed_10m`, 5);
        for (const [area, watts] of [['Carport', 600], ['Roof', 1400]]) {
            h.put(`${meteoPv}.${area}.hourly-forecast.hour${hour}.unix_time_stamp`, timestamp);
            h.put(`${meteoPv}.${area}.hourly-forecast.hour${hour}.global_tilted_irradiance`, watts);
        }
    }
    addQuarterForecast(h);
    h.put(`${meteoPv}.Carport.15-min-forecast.0.global_tilted_irradiance`, 600);
    h.put(`${meteoPv}.Roof.15-min-forecast.30.global_tilted_irradiance`, 1400);
    h.config.pvMonthlyCorrections = [
        {area: 'Carport', oct: '0,50', nov: 0}, {area: ' Roof ', oct: 'bad', nov: 1.2},
        {area: 'unknown', oct: 10, nov: 10}];
    let {pv} = readBuiltForecast(h);
    assert.equal(pv[0].valueW, 1700, '23:45 is in October even when delivery ends at November midnight');
    assert.equal(pv[1].valueW, 120);
    assert.equal(pv[16].valueW, 1680);
    assert.equal(pv[16].source, 'hourly');

    h.config.pvMonthlyCorrections.push({area: 'Roof', nov: 0.5});
    ({pv} = readBuiltForecast(h));
    assert.equal(pv[1].valueW, 100, 'ambiguous duplicate rows use the neutral factor');
    assert.equal(pv[16].valueW, 1400);
    assert.equal(h.states.get(`${meteoPv}.Roof.hourly-forecast.hour4.global_tilted_irradiance`).val, 1400);
});

test('quarter-hour fields fall back independently and partial or misdated PV never replaces the hourly total', () => {
    const h = weatherFixture(meteoPv); addQuarterForecast(h);
    const roof = `${meteoPv}.Roof.15-min-forecast`;
    h.put(`${roof}.31.global_tilted_irradiance`, 1, {ts: h.now() - 120001});
    h.put(`${roof}.32.unix_time_stamp`, h.now() - 86400000 + 3 * QUARTER);
    h.put(`${roof}.33.global_tilted_irradiance`, -1);
    h.put(`${roof}.35.unix_time_stamp`, h.now() + 5 * QUARTER); // duplicate of index 34
    h.put('wx.15min.1.temperature_2m', 1, {q: 64});
    h.put('wx.15min.2.wind_speed_10m', null);
    h.put('wx.15min.3.date', h.now() + 2 * QUARTER); // duplicate weather time
    const {pv, weather} = readBuiltForecast(h);
    assert.ok(pv.slice(1, 6).every(row => row.valueW === 2000 && row.source === 'hourly'));
    assert.equal(pv[6].valueW, 1200);
    assert.equal(weather[1].temperatureC, 10);
    assert.equal(weather[1].temperatureSource, 'hourly');
    assert.equal(weather[1].windKmh, 11);
    assert.equal(weather[2].windKmh, 5);
    assert.equal(weather[3].temperatureC, 10);
    assert.equal(weather[5].temperatureC, 5);
});

for (const [label, extra] of [
    ['unacknowledged', {ack: false}], ['missing ACK', {ack: undefined}], ['bad quality', {q: 128}],
    ['missing publication timestamp', {ts: undefined}], ['invalid timestamp', {ts: 'invalid'}],
    ['future publication', {ts: Date.parse('2026-10-01T14:00:02Z')}],
    ['old publication', {ts: Date.parse('2026-10-01T07:59:59Z')}]
]) {
    test(`weather/PV forecasts reject ${label} independently of future delivery times`, () => {
        for (const source of ['weather', 'pv']) {
            const h = weatherFixture();
            for (const [id, state] of h.states) {
                if (source === 'weather' ? id.startsWith('wx.') : id.startsWith('pv.'))
                    h.put(id, state.val, extra);
            }
            assert.equal(h.run('weatherHours().length'), 0);
            h.run('buildForecast()');
            assert.equal(h.states.get('ems.0.Forecast.WeatherValid').val, false);
            assert.ok(JSON.parse(h.states.get('ems.0.Forecast.PV_48h_JSON').val).every(slot => slot.valueW === 0));
        }
    });
}

test('acknowledged forecast publication stays usable for six hours, including future delivery', () => {
    const h = weatherFixture();
    for (const [id, state] of h.states) {
        if (id.startsWith('wx.') || id.startsWith('pv.'))
            h.put(id, state.val, {ts: h.now() - 6 * 3600000, q: '0'});
    }
    assert.equal(h.run('weatherHours().length'), 48);
    assert.equal(h.run('weatherHours()[47].pvW'), 2000);
    h.run('buildForecast()');
    assert.equal(h.states.get('ems.0.Forecast.WeatherValid').val, true);
    h.at('2026-10-01T14:00:01Z');
    assert.equal(h.run('weatherHours().length'), 0);
});

test('PV areas join delivery times even when provider hour indices differ', () => {
    const h = weatherFixture();
    const prefix = 'pv.Roof.hourly-forecast';
    h.put(`${prefix}.hour0.unix_time_stamp`, h.now() + 3600000);
    h.put(`${prefix}.hour0.global_tilted_irradiance`, 7000);
    h.put(`${prefix}.hour1.unix_time_stamp`, h.now());
    h.put(`${prefix}.hour1.global_tilted_irradiance`, 3000);
    const hours = h.run('weatherHours()');
    assert.equal(hours[0].timestamp, h.now());
    assert.equal(hours[0].pvW, 4000);
    assert.equal(hours[1].pvW, 8000);
});

test('mismatched, missing or duplicated area delivery timestamps leave a gap', () => {
    for (const invalid of [null, 'invalid', -1, 'yesterday', 'duplicate']) {
        const h = weatherFixture();
        const value = invalid === 'yesterday' ? h.now() - 86400000
            : invalid === 'duplicate' ? h.now() + 3600000 : invalid;
        h.put('pv.Roof.hourly-forecast.hour0.unix_time_stamp', value);
        const hours = h.run('weatherHours()');
        assert.ok(!hours.some(row => row.timestamp === h.now()));
        if (invalid === 'duplicate') assert.ok(!hours.some(row => row.timestamp === h.now() + 3600000));
        h.run('buildForecast()');
        assert.equal(JSON.parse(h.states.get('ems.0.Forecast.PV_48h_JSON').val)[0].valueW, 0);
    }
});

test('weather fallback uses the same delivery time instead of the same hour index', () => {
    const h = weatherFixture();
    h.put('wx.hour0.temperature_2m', null);
    h.put('pv.Carport.hourly-forecast.hour1.temperature_2m', 99);
    assert.ok(!h.run('weatherHours()').some(row => row.timestamp === h.now()));
    h.put('pv.Carport.hourly-forecast.hour0.temperature_2m', 12);
    assert.equal(h.run('weatherHours()[0].temperatureC'), 12);
});

test('historical delivery rows cannot mark the current 48h forecast valid', () => {
    const h = weatherFixture();
    for (let hour = 0; hour < 48; hour++) {
        const timestamp = h.now() - 3 * 86400000 + hour * 3600000;
        h.put(`wx.hour${hour}.date`, timestamp);
        for (const area of ['Carport', 'Roof'])
            h.put(`pv.${area}.hourly-forecast.hour${hour}.unix_time_stamp`, timestamp);
    }
    assert.equal(h.run('weatherHours().length'), 48);
    h.run('buildForecast()');
    assert.equal(h.states.get('ems.0.Forecast.WeatherValid').val, false);
});

test('annual network schedule preserves 16:30 boundary, midnight, quarters and a full independent 48h horizon', () => {
    const h = schedule();
    const forecast = h.forecast();
    assert.equal(forecast.grid.length, 192);
    assert.equal(forecast.grid[1].value_ct_kWh, 7.19); // Berlin 16:15
    assert.equal(forecast.grid[2].value_ct_kWh, 10.01); // Berlin 16:30
    assert.equal(forecast.grid[1].level, 'standard');
    assert.equal(forecast.grid[2].level, 'high');
    assert.equal(h.price('2026-10-01T21:00:00Z').gridCt, 0.71);
    assert.equal(h.price('2026-10-01T22:00:00Z').gridCt, 0.71);
    assert.equal(h.price('2026-03-31T21:00:00Z').gridCt, 0.71);
    assert.equal(h.price('2026-03-31T22:00:00Z').gridCt, 7.19);
    assert.equal(h.price('2026-09-30T21:45:00Z').gridCt, 7.19);
    assert.equal(h.price('2026-09-30T22:00:00Z').gridCt, 0.71);
    assert.ok(forecast.grid.every(point => point.valid));
});

test('unknown market data does not truncate the known network schedule or receive a fixed fallback', () => {
    const h = schedule(); h.own('Config.DynamicEnergyPriceEnabled', true);
    h.put('DP_ENERGY_PRICE_SERIES', JSON.stringify([{ts: h.now(), val: 8, endTs: h.now() + QUARTER}]));
    const prices = h.forecast();
    assert.equal(prices.total[0].valid, true);
    assert.equal(prices.total[1].value_ct_kWh, null);
    assert.ok(prices.grid.every(point => point.valid));
    assert.match(prices.status, /191\/192/);
    const chart = JSON.parse(h.run(`priceChartJson(${JSON.stringify(prices.total)})`));
    assert.equal(chart.length, 192);
    assert.deepEqual(chart[1], {ts: prices.total[1].timestamp, val: null});
});

test('Berlin DST spring jump and both repeated autumn hours use the local tariff', () => {
    const h = schedule();
    for (const time of ['2026-03-29T00:45:00Z', '2026-03-29T01:00:00Z',
        '2026-10-25T00:15:00Z', '2026-10-25T01:15:00Z'])
        assert.equal(h.price(time).gridCt, 0.71, time);
    assert.equal(h.price('2026-03-29T03:00:00Z').gridCt, 7.19);
    assert.equal(h.price('2026-10-25T04:00:00Z').gridCt, 7.19);
});

test('tariff expires exactly at the local year boundary, with a visible gap', () => {
    const h = schedule();
    assert.equal(h.price('2026-12-31T22:45:00Z').valid, true);
    const expired = h.price('2026-12-31T23:00:00Z');
    assert.equal(expired.gridCt, null);
    assert.equal(expired.valid, false);
    assert.match(expired.gridReason, /2027.*nicht gueltig/);
});

for (const [label, config] of [
    ['missing table', {gridTariffRules: []}],
    ['gap', {gridTariffRules: rules.filter(rule => rule.quarter !== 2)}],
    ['overlap', {gridTariffRules: [...rules, rules[0]]}],
    ['bad quarter', {gridTariffRules: [...rules, {...rules[0], quarter: 5}]}],
    ['bad minute', {gridTariffRules: [{...rules[0], from: '23:03'}, ...rules.slice(1)]}],
    ['ambiguous empty day', {gridTariffRules: [{...rules[0], from: '00:00', to: '00:00'}, ...rules.slice(1)]}],
    ['invalid amount', {gridTariffLowCt: -1}],
    ['invalid year', {gridTariffYear: ''}],
    ['invalid basis', {gridTariffBasis: 'unknown'}]
]) test(`invalid annual tariff fails closed: ${label}`, () => {
    const h = schedule(config);
    assert.equal(h.price().valid, false);
    assert.match(h.price().gridReason, /Netztarif/);
});

test('legacy hourly prices fill four quarters, quarter-hour prices preserve changes and gaps', () => {
    const h = engine(); const ts = h.now();
    h.own('Config.DynamicEnergyPriceEnabled', true);
    h.own('Config.DynamicEnergyAdders_ct_kWh', 0);
    h.put('DP_ENERGY_PRICE_SERIES', JSON.stringify([{ts, val: 5}, {ts: ts + 3600000, val: 9}]));
    let prices = h.forecast();
    assert.deepEqual(Array.from(prices.energy.slice(0, 5), x => x.value_ct_kWh), [5, 5, 5, 5, 9]);
    h.put('DP_ENERGY_PRICE_SERIES', JSON.stringify([{ts, val: 5}, {ts: ts + QUARTER, val: -1}, {ts: ts + 3 * QUARTER, val: 7}]));
    prices = h.forecast();
    assert.deepEqual(Array.from(prices.energy.slice(0, 5), x => x.value_ct_kWh), [5, -1, null, 7, null]);
});

test('explicit end timestamps prevent sparse hourly-aligned quarter prices extending across missing quarters', () => {
    const h = engine(); const ts = h.now();
    h.own('Config.DynamicEnergyPriceEnabled', true);
    h.put('DP_ENERGY_PRICE_SERIES', JSON.stringify([{ts, val: -10, endTs: ts + QUARTER},
        {ts: ts + 3600000, val: 8, endTs: ts + 5 * QUARTER}]));
    const prices = h.forecast();
    assert.equal(prices.energy[0].valid, true);
    assert.equal(prices.energy[1].value_ct_kWh, null);
    assert.equal(prices.energy[3].value_ct_kWh, null);
    assert.equal(prices.energy[4].valid, true);
    assert.equal(prices.energy[5].value_ct_kWh, null);
});

test('overlapping and too short intervals cannot authorize a full planning slot', () => {
    const h = engine(); const ts = h.now();
    h.own('Config.DynamicEnergyPriceEnabled', true);
    for (const series of [[{ts, val: 5, endTs: ts + 1000}],
        [{ts, val: 5, endTs: ts + QUARTER}, {ts, val: 9, endTs: ts + QUARTER}]]) {
        h.put('DP_ENERGY_PRICE_SERIES', JSON.stringify(series));
        assert.equal(h.forecast().total[0].valid, false);
    }
});

test('an overlap beginning inside a quarter invalidates that entire forecast quarter', () => {
    const h = engine(); const ts = h.now();
    h.own('Config.DynamicEnergyPriceEnabled', true);
    h.put('DP_ENERGY_PRICE_SERIES', JSON.stringify([
        {ts, val: 5, endTs: ts + 3600000},
        {ts: ts + 5 * 60000, val: 40, endTs: ts + 20 * 60000}
    ]));
    const prices = h.forecast();
    assert.equal(prices.total[0].valid, false);
    assert.match(prices.total[0].reason, /ueberlappen/);
    assert.equal(prices.total[1].valid, false);
    assert.equal(prices.total[2].valid, true);
    // Instantaneous thermal authorization is revoked as soon as that point
    // actually becomes ambiguous; it need not reject a known earlier point.
    assert.equal(h.price().valid, true);
    h.at(new Date(ts + 10 * 60000).toISOString());
    assert.equal(h.run('evaluateThermalPricePolicy().valid'), false);
});

test('component inputs and external market prices have independent net/gross bases, including negatives', () => {
    const h = schedule({priceInputBasis: 'net', energyPriceSeriesBasis: 'net'});
    h.own('Config.DynamicEnergyPriceEnabled', true);
    h.own('Config.DynamicEnergyAdders_ct_kWh', 5);
    h.put('DP_ENERGY_PRICE_SERIES', JSON.stringify([{ts: h.now(), val: -10, endTs: h.now() + QUARTER}]));
    assert.ok(Math.abs(h.price().energyCt - -5.95) < 1e-10);
    assert.ok(Math.abs(h.price().totalCt - 1.24) < 1e-10);
    h.config.energyPriceSeriesBasis = 'gross';
    assert.ok(Math.abs(h.price().energyCt - -4.05) < 1e-10);
    h.config.gridTariffBasis = 'net'; h.config.gridTariffStandardCt = 6.04;
    assert.ok(Math.abs(h.price().gridCt - 7.1876) < 1e-10);
});

test('fixed gross total subtracts its fixed gross reference once and adds the selected gross network fee', () => {
    const h = schedule({fixedTariffMode: 'total', priceInputBasis: 'net'});
    h.own('Config.FixedTotalPrice_ct_kWh', 30);
    h.own('Config.ReferenceGridFee_ct_kWh', 7.19);
    assert.ok(Math.abs(h.price().totalCt - 30) < 1e-10);
    assert.ok(Math.abs(h.price('2026-10-01T15:00:00Z').totalCt - 32.82) < 1e-10);
    assert.ok(Math.abs(h.price('2026-10-01T22:00:00Z').totalCt - 23.52) < 1e-10);
    h.own('Config.FixedTotalPrice_ct_kWh', 0); h.own('Config.ReferenceGridFee_ct_kWh', 0);
    assert.equal(h.price().valid, false);
});

test('provider always supplies net prices, unknown selected sources fail closed', () => {
    const h = engine({energyPriceSource: 'energy-charts', energyPriceSeriesBasis: 'gross'});
    h.own('Config.DynamicEnergyPriceEnabled', true); h.own('Config.DynamicEnergyAdders_ct_kWh', 0);
    h.own('Market.EnergyPrice_JSON', JSON.stringify([{ts: h.now(), val: 10, endTs: h.now() + QUARTER}]));
    assert.equal(h.forecast().energy[0].value_ct_kWh, 11.9);
    h.config.energyPriceSource = 'unknown';
    h.put('DP_ENERGY_PRICE_SERIES', JSON.stringify([{ts: h.now(), val: -10}]));
    assert.equal(h.price().valid, false);
});

test('forecast and thermal use one calculation and identical series quality, timestamp and switch protections', () => {
    const h = schedule({priceInputBasis: 'net', energyPriceSeriesBasis: 'net', thermalCheapPriceEnabled: true});
    h.own('Config.DynamicEnergyPriceEnabled', true);
    const series = JSON.stringify([{ts: h.now(), val: -12, endTs: h.now() + QUARTER}]);
    h.put('DP_ENERGY_PRICE_SERIES', series);
    const thermal = h.run('evaluateThermalPricePolicy()');
    assert.equal(h.forecast().total[0].value_ct_kWh, Math.round(thermal.totalCt * 1000) / 1000);
    for (const extra of [{ack: false}, {q: 64}, {ts: 0}, {ts: h.now() + 10000}]) {
        h.put('DP_ENERGY_PRICE_SERIES', series, extra);
        assert.equal(h.forecast().total[0].valid, false);
        assert.equal(h.run('evaluateThermalPricePolicy().valid'), false);
    }
    h.put('DP_ENERGY_PRICE_SERIES', series);
    h.run("CFG.dp.dynamicEnergyPriceEnabled='external.enabled'");
    assert.equal(h.forecast().total[0].valid, false);
    assert.equal(h.run('evaluateThermalPricePolicy().cheapAllowed'), false);
    h.put('external.enabled', false);
    assert.equal(h.forecast().energy[0].source, 'fixed');
});

test('25 November at 23:00: a low network fee cannot create unapproved heater import', () => {
    const h = schedule({}, '2026-11-25T17:15:00+01:00');
    for (let wb = 0; wb < 3; wb++) h.own(`Devices.Wallbox${wb}.Present`, false);
    h.own('Devices.Battery.Present', false);
    h.own('Devices.MyPV_DHW.Present', true);
    h.own('Devices.MyPV_Heating.Present', false);
    h.own('Config.DHWVolume_l', 500);
    h.own('Config.DHWMinTemperature_C', 20);
    h.own('Config.DHWTargetTemperature_C', 76);
    h.own('Config.DHWDailyDemand_kWh', 25);
    h.own('Config.DHWStandingLoss_kWh_day', 2);
    h.own('Config.DHWForecastReserve_kWh', 0.5);
    for (const id of h.run('CFG.dp.dhwTemps')) h.put(id, 51.425);
    const late = Date.parse('2026-11-25T23:00:00+01:00');
    const sun = Date.parse('2026-11-26T09:45:00+01:00');
    const read = name => JSON.parse(h.states.get(`ems.0.Plan.${name}_JSON`).val);
    const plan = (enabled, capW) => {
        h.own('Config.ThermalCheapPriceEnabled', enabled);
        h.own('Config.ThermalCheapGridMax_W', capW);
        h.own('Config.ThermalCheapPriceMax_ct_kWh', 24);
        const prices = h.forecast();
        const pv = prices.total.map(({timestamp}) => ({timestamp, valueW: timestamp >= sun && timestamp < sun + 6 * 3600000 ? 4888 : 0}));
        // Hold all non-heater demand at its recorded total in the disputed quarter.
        const house = pv.map(p => ({valueW: p.timestamp === late ? 829 + 1883.688 : 829}));
        h.run(`buildDevicePlan(${JSON.stringify({pv, house, prices})})`);
        return read('Allocation_48h');
    };
    for (const [enabled, capW] of [[false, 0], [false, 9000], [true, 0]]) {
        const slots = plan(enabled, capW), index = slots.findIndex(s => s.timestamp === late);
        assert.equal(slots[index].price, 23.56);
        assert.equal(slots[index - 1].price, 30.04);
        assert.ok(slots[index].mandatoryThermalRequestedW > 0);
        assert.equal(slots[index].gridW, 2713);
        assert.equal(read('GridPower_48h')[index].valueW, 2713);
        assert.equal(read('MyPV_DHW_48h')[index].valueW, 0);
        assert.ok(slots.every(s => s.dhwGridW === 0 && !s.dhwGridShiftW));
        const report = read('DHWThermalDiagnostics');
        assert.equal(report.gridHeatingKWh, 0);
        assert.ok(report.unmetReserveKWh > 0 && report.pvHeatingKWh > 0);
        assert.ok(report.slots.every(s => s.gridKWh === 0));
    }
    const slots = plan(true, 1200);
    assert.ok(slots.some(s => s.dhwGridW === 1200));
    assert.ok(slots.every(s => s.dhwGridW <= (s.price <= 24 ? 1200 : 0) + 1e-7));
    assert.ok(read('DHWThermalDiagnostics').gridHeatingKWh > 0);
});

test('thermal watts use the unrounded price, fixed tariff consent and the remaining shared heater budget', () => {
    const h = engine();
    h.own('Config.ThermalCheapPriceEnabled', true);
    h.own('Config.ThermalCheapGridMax_W', 1200);
    h.own('Config.ThermalCheapPriceMax_ct_kWh', 24);
    h.own('Config.FixedEnergyComponent_ct_kWh', 23);
    h.own('Config.FixedGridFee_ct_kWh', 1);
    assert.equal(h.forecast().total[0].thermalGridLimitW, 0);
    h.own('Config.ThermalCheapFixedTariffAllowed', true);
    assert.equal(h.forecast().total[0].thermalGridLimitW, 1200);
    h.own('Config.FixedEnergyComponent_ct_kWh', 23.0004);
    assert.equal(h.forecast().total[0].value_ct_kWh, 24);
    assert.equal(h.forecast().total[0].thermalGridLimitW, 0);
    assert.equal(h.run('evaluateThermalPricePolicy().cheapAllowed'), false);
    h.own('Config.FixedEnergyComponent_ct_kWh', 23);
    for (let wb = 0; wb < 3; wb++) h.own(`Devices.Wallbox${wb}.Present`, false);
    h.own('Devices.Battery.Present', false);
    h.own('Devices.MyPV_DHW.Present', true);
    h.own('Devices.MyPV_Heating.Present', true);
    h.own('Config.HeatingBufferTemperature_C', 20);
    h.own('Config.DHWControllerMaxPower_W', 1000);
    for (const id of h.run('CFG.dp.dhwTemps')) h.put(id, 30);
    const prices = h.forecast(), pv = [{timestamp: h.now(), valueW: 900}], house = [{valueW: 500}];
    h.run(`buildDevicePlan(${JSON.stringify({prices, pv, house})})`);
    const [s] = JSON.parse(h.states.get('ems.0.Plan.Allocation_48h_JSON').val);
    assert.equal(s.dhwPvW, 400);
    assert.equal(s.dhwGridW, 600);
    assert.equal(s.heatingGridW, 600);
    assert.equal(s.gridW, 1200);
});

test('planner never turns a missing price into grid heat or cheap battery charging; PV planning remains usable', () => {
    const h = engine();
    for (let wb = 0; wb < 3; wb++) h.own(`Devices.Wallbox${wb}.Present`, false);
    h.own('Devices.Battery.Present', true); h.own('Devices.MyPV_Heating.Present', true);
    h.own('Actual.DHWTemperature_C', 20); h.own('Config.HeatingBufferTemperature_C', 20);
    const slots = [null, 5, 35, null];
    const data = {pv: slots.map((_, i) => ({timestamp: h.now() + i * QUARTER, valueW: i === 3 ? 12000 : 0})),
        house: slots.map(() => ({valueW: 500})), prices: {total: slots.map(value_ct_kWh => ({value_ct_kWh}))}};
    h.run(`buildDevicePlan(${JSON.stringify(data)})`);
    const allocation = JSON.parse(h.states.get('ems.0.Plan.Allocation_48h_JSON').val);
    assert.equal(allocation[0].price, null);
    assert.equal(allocation[0].priceValid, false);
    assert.equal(allocation[0].dhwGridW, 0);
    assert.equal(allocation[0].heatingGridW, 0);
    assert.equal(allocation[0].batteryGridChargeW, 0);
    assert.ok(allocation[3].dhwW + allocation[3].heatingW + Math.max(0, allocation[3].batteryW) > 0);
    assert.equal(h.states.get('ems.0.Plan.Valid').val, true);
});

test('production battery and grid forecasts keep shifted load on the grid throughout scheduled NT', () => {
    const h = schedule({}, '2026-11-28T04:00:00+01:00');
    h.run("CFG.dp.par14a=''; CFG.dp.lpcState=''; CFG.dp.lpcLimit='';");
    for (const name of ['Wallbox0', 'Wallbox1', 'Wallbox2', 'MyPV_DHW', 'MyPV_Heating'])
        h.own(`Devices.${name}.Present`, false);
    h.own('Devices.Battery.Present', true);
    h.own('Config.BatteryCapacity_kWh', 10);
    h.own('Config.BatteryMinSoC_pct', 20);
    h.own('Config.BatterySelfConsumptionEnabled', true);
    h.own('Config.BatteryRoundTripEfficiency_pct', 81);
    h.own('Config.BatteryLowTariffDischargeBlockEnabled', true);
    h.put('DP_BATTERY_SOC', 55);
    const prices = h.forecast();
    const pv = prices.total.slice(0, 8).map(p => ({timestamp: p.timestamp, valueW: 0}));
    const house = pv.map((_p, i) => ({valueW: i < 4 ? 4200 : 800}));
    const build = () => {
        h.run(`buildDevicePlan(${JSON.stringify({pv, house, prices})})`);
        const read = name => JSON.parse(h.states.get(`ems.0.Plan.${name}_48h_JSON`).val);
        return {battery: read('BatteryPower'), grid: read('GridPower')};
    };
    let plan = build();
    assert.ok(plan.battery.slice(0, 4).every(p => p.lowTariffDischargeBlocked && p.valueW === 0 && !p.gridChargeW));
    assert.ok(plan.grid.slice(0, 4).every(p => p.valueW === 4200));
    assert.ok(plan.battery.slice(4).every(p => !p.lowTariffDischargeBlocked && p.valueW === -800));
    h.own('Config.BatteryPriceChargingEnabled', true);
    h.own('Config.BatteryPriceMinSavings_ct_kWh', 0);
    h.own('Config.BatteryPriceReserve_pct', 0);
    h.own('Config.BatteryPriceMaxSoC_pct', 100);
    h.put('DP_BATTERY_SOC', 20);
    plan = build();
    assert.ok(plan.battery.slice(0, 4).some(p => p.gridChargeW > 0));
    assert.ok(plan.grid.slice(0, 4).every((p, i) => Math.abs(p.valueW - (4200 + plan.battery[i].gridChargeW)) <= 1));
    h.own('Config.BatteryLowTariffDischargeBlockEnabled', false);
    assert.ok(build().battery.every(p => !p.lowTariffDischargeBlocked));
});
