'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {createOwnObject, repairExistingOwnObjectParents, normalizedStateRole} = require('../lib/own-object-hierarchy');
const ioPackage = require('../io-package.json');

const leaf = {type: 'state', common: {name: 'Existing measurement', type: 'number', read: true, write: false}, native: {}};
const channel = {type: 'channel', common: {name: 'My preserved channel'}, native: {marker: true}};

function fixture(entries = []) {
    const namespace = 'ems-optimizer.0';
    const objects = new Map(entries);
    const calls = [];
    const adapter = {namespace,
        async getObjectListAsync(query) {
            assert.equal(query.startkey, namespace + '.');
            assert.equal(query.endkey, namespace + '.\u9999');
            return {rows: [
                ...[...objects].map(([id, value]) => ({id: namespace + '.' + id, value})),
                {id: 'foreign.0.Do.Not.Touch.Value', value: leaf},
                {id: 'ems-optimizer.1.Do.Not.Touch.Value', value: leaf}
            ]};
        },
        async setObjectNotExistsAsync(id, object) {
            calls.push([id, object.type]);
            if (!objects.has(id)) objects.set(id, object);
        }
    };
    return {adapter, objects, calls};
}

test('historical repair covers the reported tree including nested and inactive features, without changing existing objects', async () => {
    const expected = [
        'Actual', 'Capacity', 'Chart', 'Config', 'Config.RoomHistory', 'Control', 'Control.Targets',
        ...[0, 1, 2].map(n => 'Control.Wallbox' + n),
        'Debug', ...['Battery', 'Coordination', 'EHZ', 'HeatPump', 'Heating', 'RoomHistory', 'Shadow',
            'Wallbox0', 'Wallbox1', 'Wallbox2', 'WeatherArchive'].map(name => 'Debug.' + name),
        ...['Actuals', 'BHKW', 'Battery', 'HeatPump', 'Modeled', 'MyPV_DHW', 'MyPV_Heating',
            'Response', 'SQL', 'Targets', 'Wallbox0', 'Wallbox1', 'Wallbox2'].map(name => 'Debug.Shadow.' + name),
        'Devices', 'Devices.Battery', 'Devices.Battery.Heads', ...[1, 2, 3].map(n => 'Devices.Battery.Heads.' + n),
        'Devices.Battery.Profile', 'Devices.HeatPump', 'Devices.HeatPump.Setpoints', 'Devices.HeatPump.Setpoints.DHW',
        ...['HK', 'KK'].flatMap(kind => [1, 2, 3, 4, 5].map(n => 'Devices.HeatPump.Setpoints.' + kind + n)),
        ...['MyPV_DHW', 'MyPV_Heating', 'ProgramHistory', 'ProgramProfiles', 'Programs', 'Setpoints',
            'Wallbox0', 'Wallbox1', 'Wallbox2'].map(name => 'Devices.' + name),
        'Diagnostics', 'Evaluation', 'Forecast', 'Forecast.LoadComparison', 'History', 'Market', 'Plan',
        'Recommendation', 'System', 'Vehicles', ...[0, 1, 2].map(n => 'Vehicles.Wallbox' + n), 'info'
    ];
    const initial = expected.map(parent => [parent + '.Measurement', leaf]);
    initial.push(['Devices.Programs.1', leaf], ['Devices.Programs.1.Announcement', leaf], ['Devices.Phases', channel]);
    const h = fixture(initial);
    await repairExistingOwnObjectParents(h.adapter);
    assert.deepEqual(new Set(h.calls.map(([id]) => id)), new Set(expected));
    assert.equal(h.calls.length, expected.length);
    for (const [id, object] of initial) assert.equal(h.objects.get(id), object);
    for (const parent of expected) assert.equal(h.objects.get(parent).type, parent === 'info' ? 'channel' : 'folder');
    const order = new Map(h.calls.map(([id], index) => [id, index]));
    for (const id of expected) {
        const parent = id.slice(0, id.lastIndexOf('.'));
        if (order.has(parent)) assert.ok(order.get(parent) < order.get(id));
    }
    await repairExistingOwnObjectParents(h.adapter);
    assert.equal(h.calls.length, expected.length, 'second start must not recreate parents');
});

test('fresh concurrent creation builds ancestors once and retains explicitly named channels', async () => {
    const h = fixture();
    await createOwnObject(h.adapter, 'Devices.Programs', channel);
    await createOwnObject(h.adapter, 'Devices.Programs.1', channel);
    await Promise.all(['Status_JSON', 'Announcement'].map(name =>
        createOwnObject(h.adapter, 'Devices.Programs.1.' + name, leaf)));
    await Promise.all(['Actual.Power', 'Actual.Voltage', 'Actual.Current'].map(id =>
        createOwnObject(h.adapter, id, leaf)));
    assert.deepEqual(h.calls.filter(([, type]) => type !== 'state'), [
        ['Devices', 'folder'], ['Devices.Programs', 'channel'],
        ['Devices.Programs.1', 'channel'], ['Actual', 'folder']
    ]);
    assert.equal(h.objects.get('Devices.Programs.1'), channel);
    assert.equal(h.objects.get('Devices.Programs.1.Announcement'), leaf);
    assert.equal(h.objects.get('Actual.Current'), leaf);
});

test('failed parent writes are retried instead of creating orphan leaves', async () => {
    const h = fixture();
    const create = h.adapter.setObjectNotExistsAsync;
    let fail = true;
    h.adapter.setObjectNotExistsAsync = async (id, object) => {
        if (id === 'Debug.Shadow' && fail) {fail = false; throw new Error('DB unavailable');}
        await create(id, object);
    };
    await assert.rejects(createOwnObject(h.adapter, 'Debug.Shadow.Value', leaf), /DB unavailable/);
    assert.equal(h.objects.has('Debug.Shadow.Value'), false);
    await createOwnObject(h.adapter, 'Debug.Shadow.Value', leaf);
    assert.equal(h.objects.get('Debug.Shadow').type, 'folder');
    assert.equal(h.objects.get('Debug.Shadow.Value'), leaf);
    await assert.rejects(createOwnObject(h.adapter, 'ems-optimizer.0.Debug.Value', leaf), /relative/);
    await assert.rejects(createOwnObject(h.adapter, 'Debug..Value', leaf), /Invalid/);
});

test('connection state has an explicit instance channel for new installations', () => {
    const ids = ioPackage.instanceObjects.map(object => object._id);
    assert.ok(ids.includes('info'));
    assert.equal(ioPackage.instanceObjects[ids.indexOf('info')].type, 'channel');
    assert.equal(ioPackage.instanceObjects[ids.indexOf('info.connection')].type, 'state');
    assert.ok(ids.indexOf('info') < ids.indexOf('info.connection'));
});

test('role repair preserves custom object settings and fixes only own incompatible roles', async () => {
    const number = {type: 'state', common: {name: 'User label', type: 'number', role: 'value.power',
        unit: 'W', read: true, write: true, custom: {'sql.0': {enabled: true}}}, native: {marker: true}};
    const h = fixture([['Config.Setpoint_W', number]]);
    const changes = [];
    h.adapter.extendObjectAsync = async (id, patch) => {
        changes.push([id, patch]);
        const obj = h.objects.get(id);
        h.objects.set(id, {...obj, common: {...obj.common, ...patch.common}});
    };
    await repairExistingOwnObjectParents(h.adapter);
    assert.deepEqual(changes, [['Config.Setpoint_W', {common: {role: 'level'}}]]);
    assert.equal(h.objects.get('Config.Setpoint_W').common.name, 'User label');
    assert.deepEqual(h.objects.get('Config.Setpoint_W').common.custom, number.common.custom);
    assert.deepEqual(h.objects.get('Config.Setpoint_W').native, number.native);
    await createOwnObject(h.adapter, 'Devices.Mode', {type: 'state',
        common: {name: 'Betriebsart', type: 'string', role: 'value', read: true, write: false},
        native: {}}, {localizeName: true});
    assert.equal(h.objects.get('Devices.Mode').common.role, 'text');
    assert.deepEqual(h.objects.get('Devices.Mode').common.name, {en: 'Devices Mode', de: 'Betriebsart'});
});

test('deprecated positive reachability keeps its boolean meaning under a generic indicator', () => {
    assert.equal(normalizedStateRole('Devices.MyPV_DHW.Available',
        {type: 'boolean', read: true, write: false, role: 'indicator.reachable'}), 'indicator');
    assert.equal(normalizedStateRole('Devices.MyPV_DHW.Unreachable',
        {type: 'boolean', read: true, write: false, role: 'indicator.maintenance.unreach'}), 'indicator.maintenance.unreach');
});


test('generated translations are repaired even if the startup inventory resolves after state creation', async () => {
    const original = {type: 'state', common: {name: 'Betriebsart', type: 'string',
        role: 'text', read: true, write: false, custom: {'sql.0': {enabled: true}}}, native: {}};
    const h = fixture([['Devices.Mode', original], ['Devices.UserMode', {...original,
        common: {...original.common, name: 'User-defined name'}}]]);
    const getInventory = h.adapter.getObjectListAsync;
    let release;
    h.adapter.getObjectListAsync = async query => {
        await new Promise(resolve => { release = resolve; });
        return getInventory(query);
    };
    h.adapter.extendObjectAsync = async (id, patch) => {
        const obj = h.objects.get(id);
        h.objects.set(id, {...obj, common: {...obj.common, ...patch.common}});
    };
    const pending = repairExistingOwnObjectParents(h.adapter);
    await createOwnObject(h.adapter, 'Devices.Mode', original, {localizeName: true});
    await createOwnObject(h.adapter, 'Devices.UserMode', original, {localizeName: true});
    release();
    await pending;
    assert.deepEqual(h.objects.get('Devices.Mode').common.name, {en: 'Devices Mode', de: 'Betriebsart'});
    assert.deepEqual(h.objects.get('Devices.Mode').common.custom, original.common.custom);
    assert.equal(h.objects.get('Devices.UserMode').common.name, 'User-defined name');
});


test('command button metadata is write-only on fresh creation and existing object repair', async () => {
    const button = {type: 'state', common: {name: 'User command', type: 'boolean',
        role: 'button', read: true, write: true, custom: {'sql.0': {enabled: true}}},
        native: {marker: true}};
    const sensor = {type: 'state', common: {name: 'Status', type: 'boolean',
        role: 'indicator', read: true, write: false}, native: {}};
    const h = fixture([['Debug.Clear', button], ['Debug.Status', sensor]]);
    const changes = [];
    h.adapter.extendObjectAsync = async (id, patch) => {
        changes.push([id, patch]);
        const obj = h.objects.get(id);
        h.objects.set(id, {...obj, common: {...obj.common, ...patch.common}});
    };
    await repairExistingOwnObjectParents(h.adapter);
    assert.deepEqual(changes, [['Debug.Clear', {common: {read: false}}]]);
    assert.deepEqual(h.objects.get('Debug.Clear'), {...button, common: {...button.common, read: false}});
    assert.equal(h.objects.get('Debug.Status'), sensor);
    await createOwnObject(h.adapter, 'Devices.Battery.ResetFault', button);
    assert.deepEqual(h.objects.get('Devices.Battery.ResetFault'),
        {...button, common: {...button.common, read: false}});
    assert.equal(button.common.read, true);
    await repairExistingOwnObjectParents(h.adapter);
    assert.equal(changes.length, 1, 'metadata repair must be idempotent');
});
