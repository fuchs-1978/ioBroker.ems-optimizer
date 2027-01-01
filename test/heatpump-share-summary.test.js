'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const {summarizeShares, shareSummaryText} = require('../lib/heatpump-share-summary');
const items = JSON.parse(fs.readFileSync('admin/jsonConfig.json', 'utf8')).items.heatingRoomsTab.items;
const payload = (mode, rows) => ({mode, rows, locale: 'de'});

test('A and B are slots: aggregate by circuit and preserve unassigned shares', () => {
    const result = summarizeShares(payload('simple', [
        ['HK1', 'heat', 14.2, 'HK2', 'heat', 14.8],
        ['HK2', 'heat', 3.3, 'HK1', 'both', 24.9],
        ['HK1', 'heat', 55.8, 'off', 'heat', 0],
        ['HK2', 'heat', 0, 'HK3', 'cool', 0],
    ]));
    assert.deepEqual(result, {invalid: false, circuits: [
        {circuit: 'HK1', total: 94.9, remaining: 5.1, unknown: 0, over: false},
        {circuit: 'HK2', total: 18.1, remaining: 81.9, unknown: 1, over: false},
    ]});
});
test('advanced entry, exact total and overflow, unknown and cooling-only shares', () => {
    const rows = [['HK1', 'heat', 20.1], ['HK1', 'both', 79.9], ['HK2', 'heatDew', 70],
        ['HK2', 'heat', 30.1], ['HK2', 'heat', 0], ['HK3', 'dew', 0]];
    assert.deepEqual(summarizeShares(payload('advanced', rows)), {invalid: false, circuits: [
        {circuit: 'HK1', total: 100, remaining: 0, unknown: 0, over: false},
        {circuit: 'HK2', total: 100.1, remaining: -0.1, unknown: 1, over: true},
    ]});
    assert.match(shareSummaryText(payload('advanced', rows)).text, /HK1: 100 % \/ 100 %/);
    assert.match(shareSummaryText(payload('advanced', rows)).text, /⚠ HK2: 100,1 % \/ 100 % · \+0,1 % · 0 % × 1/);
});
test('invalid inputs never show a clean total or crash', () => {
    for (const input of [null, {}, payload('simple', [null]), payload('advanced', [['HK1', 'cool', 1]]),
        payload('advanced', [['HK6', 'heat', 1]]), payload('advanced', [['HK1', 'heat', '1']]),
        payload('simple', [['off', 'heat', 1, 'HK1', 'heat', 101]]), payload('simple', Array(21).fill([]))]) {
        assert.equal(summarizeShares(input).invalid, true);
        assert.match(shareSummaryText(input).text, /⚠/);
    }
    assert.equal(shareSummaryText(payload('simple', [])).text, '—');
});
test('minimum Admin textSendTo pattern sends edited rows and only share fields; both modes refresh', () => {
    const data = {heatPumpSimpleRooms: [{name: 'private room', temperatureId: 'private.id', circuitA: 'HK1', roleA: 'heat', shareA: 94.9,
        circuitB: 'HK2', roleB: 'heat', shareB: 91.4}], heatPumpRoomAssignments: [{room: 'private', circuit: 'HK1', role: 'heat', sharePct: 20}]};
    for (const [mode, table] of [['simple', 'heatPumpSimpleRooms'], ['advanced', 'heatPumpRoomAssignments']]) {
        const field = items[`_${mode}ShareTotals`];
        assert.equal(field.type, 'textSendTo'); assert.equal(field.command, 'heatPumpShareSummary');
        assert.deepEqual(field.alsoDependsOn, [table]); assert.equal(field.hidden, items[table].hidden);
        // Admin 7.8.23's ConfigGeneric.getPattern evaluates a template literal with data and _system.
        const resolve = new Function('data', '_system', `return \`${field.jsonData}\``);
        const request = JSON.parse(resolve(data, {common: {language: 'de'}}));
        assert.equal(request.mode, mode); assert.doesNotMatch(JSON.stringify(request), /private/);
        const first = shareSummaryText(request).text;
        if (mode === 'simple') {
            assert.match(first, /HK1: 94,9 % \/ 100 % · −5,1 %/);
            assert.match(first, /HK2: 91,4 % \/ 100 % · −8,6 %/);
            data[table][0].shareA = 100;
        } else data[table][0].sharePct = 100;
        assert.match(shareSummaryText(JSON.parse(resolve(data, {common: {language: 'de'}}))).text, /HK1: 100 % \/ 100 %/);
        assert.equal(shareSummaryText(JSON.parse(resolve({}, {}))).text, '—');
    }
});
