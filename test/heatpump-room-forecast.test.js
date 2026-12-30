'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {RoomTemperatureForecast} = require('../lib/heatpump-room-forecast');

const MINUTE = 60000, HOUR = 60 * MINUTE;
const start = 1800000000000;
const settings = {signature: 'test', rooms: [{key: 'room-a', name: 'Raum A', links: [{circuit: 'HK1', type: 'radiator'}]}],
    influences: {rooms: []}};
const room = (patch = {}) => ({key: 'room-a', name: 'Raum A', valid: true, mode: 'HK1',
    temperatureC: 19, targetC: 21, links: [{circuit: 'HK1', demandPct: 60}], ...patch});
const live = (patch = {}, outsideC = 6) => ({outsideC, rooms: [room(patch)]});
const sample = (patch = {}) => ({at: start, temp: 19, goal: 21, outside: 6, mode: 'HK1',
    demand: [60], phase: 'steady', from: null, transitionAge: null, slope: 0.2, ...patch});
const seed = (model, count = 6, patch = {}) => {
    for (let i = 0; i < count; i++) model.sample('room-a', sample({...patch, at: start - i * HOUR}), start);
};
const observeMinutes = (model, n, fn, offset = 0) => {
    for (let i = 1; i <= n; i++) model.observe(fn(i), start + (offset + i) * MINUTE);
};

test('matched observations yield conditional forecasts at 1, 2, 4, 6 h and a bounded lead-time estimate', () => {
    const model = new RoomTemperatureForecast(settings);
    seed(model);
    model.observe(live(), start);
    const r = model.report(live(), start).rooms[0];
    assert.equal(r.source, 'matched');
    assert.equal(r.windows, 6);
    assert.deepEqual(r.predictions.map(p => p.temperatureC), [19.2, 19.4, 19.8, 20.2]);
    assert.equal(r.minutesToTarget, null, 'target takes longer than supported 6 h projection');
    const nearer = live({temperatureC: 20.5});
    assert.ok(model.report(nearer, start).rooms[0].minutesToTarget >= 149);
});

test('scoring compares a prior prediction against an actual measurement and the no-change baseline', () => {
    const model = new RoomTemperatureForecast(settings);
    seed(model);
    model.observe(live(), start);
    model.report(live(), start);
    model.report(live(), start + 5 * MINUTE);
    assert.equal(model.quality()[0].issued, 1, 'rolling display does not issue duplicate validation cases');
    observeMinutes(model, 60, i => live({temperatureC: 19 + 0.3 * i / 60}));
    const q = model.quality()[0];
    assert.equal(q.count, 1);
    assert.equal(q.maeK, 0.1);
    assert.equal(q.biasK, -0.1);
    assert.equal(q.persistenceMaeK, 0.3);
    assert.equal(q.pending, 0);
});

test('a setpoint jump discards pending scenarios and uses only the matching transition direction', () => {
    const model = new RoomTemperatureForecast(settings);
    seed(model);
    model.observe(live(), start);
    model.report(live(), start);
    const lowered = live({targetC: 18, mode: 'no-request', links: [{circuit: 'HK1', demandPct: 0}],
        setpointTransition: {direction: 'lowering', fromC: 21, startedAt: start + MINUTE, ageMinutes: 0}});
    model.observe(lowered, start + MINUTE);
    assert.equal(model.quality()[0].discarded, 1);
    const aggregate = {'room-a': {'lowering:no-request:5': {count: 8, value: -0.2},
        'raising:HK1:5': {count: 50, value: 0.9}}};
    const r = model.report(lowered, start + MINUTE, aggregate).rooms[0];
    assert.equal(r.source, 'transition-aggregate');
    assert.deepEqual(r.predictions.map(p => p.temperatureC), [18.8, 18.6, null, null]);
    assert.equal(r.phase, 'lowering');
    const reversed = live({targetC: 21, setpointTransition: {direction: 'raising', fromC: 18, startedAt: start + 2 * MINUTE, ageMinutes: 0}});
    model.observe(reversed, start + 2 * MINUTE);
    assert.equal(model.quality()[0].discarded, 2, 'second jump invalidates even the newly issued forecast');
    assert.equal(model.report(reversed, start + 2 * MINUTE, aggregate).rooms[0].slopeKPerHour, 0.9);
});

test('uncertain transition, window, missing influence, special target and unmatched conditions withhold predictions', () => {
    const model = new RoomTemperatureForecast(settings);
    seed(model);
    for (const patch of [
        {setpointTransition: {direction: 'unknown'}}, {targetC: 7},
        {influence: {category: 'window-open', label: 'Fenster offen'}},
        {influence: {category: 'unknown', label: 'Einflussdaten fehlen'}},
        {links: [{circuit: 'HK1', demandPct: null}]}, {links: [{circuit: 'HK1', demandPct: 95}]},
        {setpointTransition: {direction: 'raising', fromC: 18, ageMinutes: 20}},
        {temperatureC: 30}
    ]) assert.deepEqual(model.report(live(patch), start).rooms[0].predictions, []);
    assert.deepEqual(model.report(live({}, -5), start).rooms[0].predictions, []);
});

test('stable-condition aggregate fallback is bounded, checks actual target and request and ignores legacy or stale evidence', () => {
    const model = new RoomTemperatureForecast(settings);
    const key = JSON.stringify(['HK1', 5, 21]);
    const cell = {count: 9, last: start, slope: 0.1, request: 60, deviation: -2};
    const stats = {'room-a': {[key]: cell}};
    const r = model.report(live(), start, {}, stats).rooms[0];
    assert.equal(r.source, 'settled-aggregate');
    assert.deepEqual(r.predictions.map(p => p.temperatureC), [19.1, 19.2, null, null]);
    assert.deepEqual(model.report(live({targetC: 22}), start, {}, stats).rooms[0].predictions, []);
    assert.deepEqual(model.report(live(), start, {}, {'room-a': {[key]: {...cell, last: start - 20 * 24 * HOUR}}}).rooms[0].predictions, []);
});

test('changed demand, outside weather or influence and missing observations discard the previous forecast', () => {
    for (const changed of [live({links: [{circuit: 'HK1', demandPct: 90}]}), live({}, 9),
        live({influence: {category: 'appliance', label: 'Gerätebetrieb'}}), live({valid: false})]) {
        const m = new RoomTemperatureForecast(settings);
        seed(m);
        m.observe(live(), start);
        m.report(live(), start);
        m.observe(changed, start + MINUTE);
        assert.equal(m.quality()[0].discarded, 1);
        assert.equal(m.quality()[0].count, 0);
    }
    const model = new RoomTemperatureForecast(settings);
    seed(model);
    model.observe(live(), start);
    model.report(live(), start);
    model.observe(live(), start + HOUR);
    assert.equal(model.quality()[0].discarded, 1);
    assert.equal(model.quality()[0].count, 0);
});

test('restart keeps samples and past scores, discards unobserved forecasts and isolates incompatible configuration', () => {
    const model = new RoomTemperatureForecast(settings);
    seed(model);
    model.observe(live(), start);
    model.report(live(), start);
    observeMinutes(model, 60, () => live({temperatureC: 19.2}));
    const save = model.save(start + HOUR);
    const next = new RoomTemperatureForecast(settings);
    next.restore(JSON.parse(JSON.stringify(save)), start + HOUR);
    assert.equal(next.samples['room-a'].length, 6);
    assert.equal(next.quality()[0].count, 1);
    assert.equal(next.quality()[0].maeK, 0);
    assert.equal(next.quality()[1].discarded, 1);
    assert.equal(next.quality()[1].pending, 0);
    const changed = new RoomTemperatureForecast({...settings, signature: 'changed'});
    changed.restore(save, start + HOUR);
    assert.deepEqual(changed.samples, {});
    assert.equal(changed.quality()[0].issued, 0);
});

test('no-request estimate exposes the explicit half-kelvin reference, not a control action', () => {
    const model = new RoomTemperatureForecast(settings);
    seed(model, 6, {mode: 'no-request', demand: [0], temp: 21, slope: -0.25});
    const scenario = live({temperatureC: 21, mode: 'no-request', links: [{circuit: 'HK1', demandPct: 0}]});
    const r = model.report(scenario, start).rooms[0];
    assert.equal(r.referenceC, 20.5);
    assert.equal(r.minutesToReference, 120);
    assert.equal(r.minutesToTarget, null);
});
