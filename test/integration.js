'use strict';
const path = require('node:path');
const assert = require('node:assert/strict');
// The disposable test controller must never send diagnostic telemetry.
// @iobroker/testing also sets system.config.common.diag to 'none' before startup.
process.env.CI = 'true';
// The test controller sends its stop request as system.host.testing. Recent
// controllers accept that request only from their own configured host.
process.env.IOB_HOSTNAME = 'testing';
const {tests} = require('@iobroker/testing');

// Fresh isolated controller only. Shipped native defaults keep production
// releases and actuator mappings disabled; never connect to the real plant.
tests.integration(path.join(__dirname, '..'), {
    controllerVersion: process.env.EMS_TEST_CONTROLLER_VERSION || undefined,
    defineAdditionalTests({suite, it}) {
        suite('EMS object hierarchy migration', getHarness => {
            it('repairs existing metadata and migrates a program status in a real test-controller database', async function () {
                this.timeout(60000);
                const harness = getHarness();
                const root = `${harness.adapterName}.0`;
                const row = `${root}.Devices.Programs.99`;
                const status = row + '.Status_JSON';
                const announcement = row + '.Announcement';
                const oldDiagnostic = `${root}.Debug.Shadow.Historical.Value_JSON`;
                const foreign = '0_userdata.0.Foreign.Value';
                const state = {type: 'state', common: {name: 'Preserved JSON', type: 'string',
                    role: 'json', read: true, write: false}, native: {}};
                const original = JSON.stringify({identity: 'historical-appliance', reservation: {kind: 'sent'},
                    startAttempt: {attempts: 2}});
                const announcementValue = JSON.stringify({id: 'existing', text: 'Already announced'});
                const ts = Date.now() - 60000;
                for (const id of [row, announcement, oldDiagnostic, foreign])
                    await harness.objects.setObjectAsync(id, state);
                await harness.states.setStateAsync(row, {val: original, ack: true, ts, lc: ts, q: 0});
                await harness.states.setStateAsync(announcement, {val: announcementValue, ack: true, ts});
                await harness.states.setStateAsync(oldDiagnostic, {val: '{}', ack: true, ts});
                await harness.states.setStateAsync(foreign, {val: '{}', ack: true, ts});
                await harness.startAdapterAndWait(true);
                // Historical repair and appliance diagnostics intentionally run
                // independently of productive startup. Wait for their completion.
                const deadline = Date.now() + 20000;
                while (Date.now() < deadline) {
                    const parent = await harness.objects.getObjectAsync(row);
                    const folder = await harness.objects.getObjectAsync(`${root}.Debug.Shadow.Historical`);
                    if (parent?.type === 'channel' && folder?.type === 'folder') break;
                    await new Promise(resolve => setTimeout(resolve, 50));
                }
                assert.equal((await harness.objects.getObjectAsync(row))?.type, 'channel');
                assert.equal((await harness.objects.getObjectAsync(status))?.type, 'state');
                assert.equal((await harness.states.getStateAsync(status))?.val, original);
                assert.equal((await harness.states.getStateAsync(status))?.ts, ts);
                assert.equal(await harness.states.getStateAsync(row), null);
                assert.equal((await harness.states.getStateAsync(announcement))?.val, announcementValue);
                assert.equal((await harness.objects.getObjectAsync(announcement))?.type, 'state');
                assert.equal((await harness.objects.getObjectAsync(`${root}.Debug.Shadow.Historical`))?.type, 'folder');
                assert.equal((await harness.states.getStateAsync(oldDiagnostic))?.val, '{}');
                assert.equal(await harness.objects.getObjectAsync('0_userdata.0.Foreign'), null);
                const inventory = await harness.objects.getObjectListAsync({
                    startkey: root + '.', endkey: root + '.\u9999', include_docs: true
                });
                const types = new Map(inventory.rows.map(entry => [entry.id, entry.value.type]));
                for (const [id] of types) {
                    const parts = id.split('.');
                    for (let index = 3; index < parts.length; index++) {
                        const parent = parts.slice(0, index).join('.');
                        assert.ok(['folder', 'channel', 'device'].includes(types.get(parent)), `missing/invalid parent ${parent} of ${id}`);
                    }
                }
                await harness.stopAdapter();
                assert.equal(harness.adapterExit, 11);
                const checkpoint = `${root}.Debug.Shadow.RecordSQLFailures_JSON`;
                const checkpointValue = await harness.states.getStateAsync(checkpoint);
                if (checkpointValue) assert.equal((await harness.objects.getObjectAsync(checkpoint))?.type, 'state');
                assert.ok(!harness.hasLog(/RecordSQLFailures_JSON.*has no existing object/, 'warn'));
            });
        });
        suite('EMS shutdown', getHarness => {
            it('finishes a controller-requested stop after initialization', async function () {
                this.timeout(30000);
                const harness = getHarness();
                await harness.startAdapterAndWait(true);
                await harness.stopAdapter();
                assert.equal(harness.adapterExit, 11, 'js-controller exit code for a requested termination');
            });
        });
    }
});
