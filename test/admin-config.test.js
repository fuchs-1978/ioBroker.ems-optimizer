'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const admin = JSON.parse(fs.readFileSync('admin/jsonConfig.json', 'utf8'));
const ioPackage = JSON.parse(fs.readFileSync('io-package.json', 'utf8'));
const packageJson = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const tabs = admin.items;
const allFields = Object.assign({}, ...Object.values(tabs).map(tab => tab.items || {}));

test('passive appliance phases expose live results and optional refrigerator power units', () => {
    assert.equal(ioPackage.native.appliancePhaseLearningEnabled, true);
    const items = tabs.devicesTab.items;
    assert.equal(items.appliancePhaseLearningEnabled.default, true);
    assert.equal(items._appliancePhases.oid, 'Devices.Phases.Summary');
    assert.equal(items._appliancePhases.controlled, false);
    for (const key of ['devicePrograms', 'deviceSetpoints']) {
        assert.ok(items[key].items.some(column => column.attr === 'powerObject'));
        const unit = items[key].items.find(column => column.attr === 'powerUnit');
        assert.deepEqual(unit.options.map(option => option.value), ['W', 'mW', 'kW']);
    }
    for (const lang of ['en', 'de', 'es', 'fr', 'it', 'nl', 'pl', 'pt', 'ru', 'uk', 'zh-cn']) {
        const texts = JSON.parse(fs.readFileSync(`admin/i18n/${lang}/translations.json`, 'utf8'));
        assert.ok(texts[items.appliancePhaseLearningEnabled.label]);
        assert.ok(texts[items._appliancePhases.label]);
        assert.ok(texts[items._appliancePhaseHelp.text]);
    }
});

test('room histories expose configurable original sources and bounded retention without installation defaults', () => {
    assert.equal(ioPackage.native.roomHistoryEnabled, true);
    assert.equal(ioPackage.native.roomHistoryRetentionDays, 90);
    assert.deepEqual(ioPackage.native.roomHistoryRooms, []);
    assert.equal(allFields.roomHistoryRetentionDays.min, 14);
    assert.equal(allFields.roomHistoryRetentionDays.max, 365);
    assert.deepEqual(allFields.roomHistoryRooms.items.map(item => item.attr), ['name', 'heatingType', 'actualId', 'setpointId']);
    const keys = ['roomHistoryEnabled', 'roomHistoryRetentionDays', 'roomHistoryRooms', '_roomHistoryStatus']
        .map(key => allFields[key].label);
    for (const lang of ['en', 'de', 'es', 'fr', 'it', 'nl', 'pl', 'pt', 'ru', 'uk', 'zh-cn']) {
        const texts = JSON.parse(fs.readFileSync(`admin/i18n/${lang}/translations.json`, 'utf8'));
        for (const key of keys) assert.ok(texts[key], `${lang}: ${key}`);
    }
});

test('AP2 admin exposes the shared source and house-connection fields', () => {
    for (const field of ['houseConnectionFuseA', 'houseConnectionReserveA', 'pvPowerId',
        'gridImportId', 'gridExportId', 'outsideTemperatureId', 'historyInstance', 'historyDays',
        'energyPriceSeriesId', 'gridFeeSeriesId', 'dynamicEnergyPriceEnabledId',
        'dynamicGridFeeEnabledId', 'wallboxMaxStepA', 'wallboxCombinedMaxStepA',
        'phaseSwitchLookAheadMin', 'phaseSwitchMinHoldMin', 'phaseSwitchTransitionS', 'wallboxStopDelayS', 'wallboxPrioritySource',
        'wallboxPriorityId']) assert.ok(allFields[field], `missing Admin field ${field}`);
});

test('measurement setup links to the only editors for the existing grid and PV mappings', () => {
    const link = tabs.diagnosticsTab.items._setupMeasurements;
    assert.equal(link.type, 'staticLink');
    assert.equal(link.button, true);
    assert.equal(link.target, '_self');
    const resolveHref = new Function('window', 'return `' + link.href + '`');
    for (const instance of [0, 2]) {
        const base = `#tab-instances/config/system.adapter.ems-optimizer.${instance}`;
        for (const hash of [base, `${base}/diagnosticsTab`, `${base}/0`]) {
            assert.equal(resolveHref({location: {hash}}), `${base}/measurementsTab`);
        }
    }
    const items = tabs.measurementsTab.items;
    const sources = ['gridImportId', 'gridExportId', 'pvPowerId'];
    assert.deepEqual(Object.keys(items).filter(key => Object.hasOwn(ioPackage.native, key)).slice(0, 3), sources);

    function editorLocations(panel, key, parents = []) {
        return Object.entries(panel.items || {}).flatMap(([name, child]) => {
            if (name === key) return [[...parents, name]];
            return child.type === 'panel' ? editorLocations(child, key, [...parents, name]) : [];
        });
    }
    for (const key of sources) {
        assert.deepEqual(editorLocations(admin, key), [['measurementsTab', key]]);
        assert.equal(items[key].type, 'objectId');
        assert.equal(items[key].types, 'state');
        assert.equal(items[key].default, ioPackage.native[key]);
    }
    assert.ok(Object.keys(items).indexOf('_partialMetersHeader') < Object.keys(items).indexOf('bhkwHeader'));
    for (const [key, field] of Object.entries(items)) {
        if (key.startsWith('bhkw') && !['bhkwHeader', 'bhkwPresent'].includes(key)) {
            assert.equal(field.hidden, '!data.bhkwPresent', key);
        }
    }
});

test('the PV correction tab exposes one neutral factor per calendar month and area', () => {
    const tab = tabs.pvCorrectionTab;
    const table = tab.items.pvMonthlyCorrections;
    assert.equal(table.type, 'table');
    assert.deepEqual(ioPackage.native.pvMonthlyCorrections, []);
    assert.deepEqual(table.items.map(column => column.attr),
        ['area', 'jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']);
    const de = JSON.parse(fs.readFileSync('admin/i18n/de/translations.json', 'utf8'));
    for (const column of table.items.slice(1)) {
        assert.equal(column.default, 1);
        assert.equal(column.min, 0);
        assert.ok(de[column.title]);
    }
    assert.equal(de[tab.label], 'PV-Korrektur');
});

test('dynamic production phase feedback is configurable for every wallbox', () => {
    for (let wb = 0; wb < 3; wb++) {
        assert.ok(allFields[`wb${wb}PhaseModeId`], `missing wb${wb}PhaseModeId`);
        assert.equal(ioPackage.native[`wb${wb}PhaseModeId`], '');
        assert.equal(ioPackage.native[`wb${wb}PhaseControlMode`], 'script');
        assert.deepEqual(allFields[`wb${wb}PhaseControlMode`].options.map(option => option.value), ['script', 'ems']);
    }
    assert.equal(allFields.wallboxPhaseSwitchTimeoutS.default, ioPackage.native.wallboxPhaseSwitchTimeoutS);
});

test('measured phase decision delays expose bounded defaults and translated guidance', () => {
    const translations = ['de', 'en'].map(locale =>
        JSON.parse(fs.readFileSync(`admin/i18n/${locale}/translations.json`, 'utf8')));
    for (const [name, defaultS, minS, maxS] of [
        ['phaseSwitchRealDownDelayS', 120, 15, 900],
        ['phaseSwitchRealUpDelayS', 300, 30, 1800],
    ]) {
        const field = allFields[name];
        assert.equal(ioPackage.native[name], defaultS);
        assert.equal(field.type, 'number');
        assert.equal(field.unit, 's');
        assert.equal(field.default, defaultS);
        assert.equal(field.min, minS);
        assert.equal(field.max, maxS);
        for (const text of [field.label, field.help]) {
            assert.ok(text);
            for (const locale of translations) assert.ok(locale[text], `missing translation: ${text}`);
        }
    }
});

test('AP2 admin exposes all vehicle input mappings', () => {
    for (let wb = 0; wb < 3; wb++) for (const suffix of ['SocId', 'MinSocId', 'TargetSocId',
        'ReleaseId', 'UserAllowId', 'CarStateId', 'PhaseStateId', 'PowerId', 'L1CurrentId',
        'L2CurrentId', 'L3CurrentId', 'ManualMinCurrentId']) {
        assert.ok(allFields[`wb${wb}${suffix}`], `missing wb${wb}${suffix}`);
    }
});

test('update defaults never arm a productive output', () => {
    const native = ioPackage.native;
    assert.equal(native.globalWriteEnabled, false);
    assert.equal(native.multiWallboxAlphaArmed, false);
    assert.equal(native.combinedProductionArmed, false);
    assert.equal(native.dhwControlEnabled, false);
    assert.equal(native.batteryControlEnabled, false);
    assert.equal(native.batteryProductionArmed, false);
    assert.equal(native.heatingControlEnabled, false);
    assert.equal(native.heatingProductionArmed, false);
    assert.equal(native.heatPumpAdviceEnabled, false);
    for (let wb = 0; wb < 3; wb++) {
        assert.equal(native[`wb${wb}ControlEnabled`], false);
        assert.equal(native[`wb${wb}ProductionArmed`], false);
    }
});

test('package manifests and runtime report the release version', () => {
    assert.equal(packageJson.version, '0.18.1');
    assert.equal(ioPackage.common.version, packageJson.version);
    const core = fs.readFileSync('lib/engine/core.js', 'utf8');
    const bootstrap = fs.readFileSync('lib/engine/bootstrap.js', 'utf8');
    assert.ok(core.includes("stateDef(`${r}.System.Version`, '" + packageJson.version + "'"));
    assert.ok(bootstrap.includes("write(`${CFG.root}.System.Version`, '" + packageJson.version + "'"));
});

test('grid charging to the upper target is a separate opt-in on every wallbox', () => {
    for (const wb of [0, 1, 2]) {
        const deadline = `wb${wb}DeadlineEnabled`;
        const target = `wb${wb}DeadlineTargetSocEnabled`;
        assert.equal(allFields[deadline].label, 'Secure the minimum SoC by departure');
        assert.equal(ioPackage.native[target], false);
        assert.equal(allFields[target].default, false);
        assert.equal(allFields[target].hidden, `!data.${deadline}`);
    }
});

test('three storage phases default unknown and all six Admin phase buttons use the guarded test command', () => {
    assert.equal(ioPackage.common.messagebox, true);
    for (const head of [1, 2, 3]) {
        const field = `batteryHead${head}GridPhase`;
        assert.equal(ioPackage.native[field], 0);
        assert.deepEqual(allFields[field].options.map(option => option.value), [0, 1, 2, 3]);
        const button = allFields[`_batteryHead${head}PhaseTest`];
        assert.equal(button.command, 'phaseTest');
        assert.deepEqual(button.data, {kind: 'battery', index: head});
        assert.equal(button.useNative, true);
    }
    for (const wb of [0, 1, 2]) {
        const button = allFields[`_wallbox${wb}PhaseTest`];
        assert.equal(button.command, 'phaseTest');
        assert.deepEqual(button.data, {kind: 'wallbox', index: wb});
        assert.equal(button.useNative, true);
        assert.equal(allFields[`_wallbox${wb}PhaseTestStatus`].controlled, false);
    }
});

test('multi-head Admin exposes the power threshold and the SoC band with consistent defaults', () => {
    for (const [key, expected, maximum] of [
        ['batterySingleHeadThresholdW', 500, 2400], ['batterySingleHeadSocHysteresisPct', 5, 100]
    ]) {
        const field = allFields[key];
        assert.equal(field.default, expected);
        assert.equal(ioPackage.native[key], expected);
        assert.equal(field.min, 0);
        assert.equal(field.max, maximum);
        assert.match(field.hidden, /batteryHeadCount\) < 2/);
    }
});

test('optional BHKW inputs default disabled and expose explicit energy units', () => {
    for (const field of ['bhkwPresent', 'bhkwPowerId', 'bhkwEnergyId', 'bhkwEnergyUnit',
        'bhkwPowerMaxAgeS', 'bhkwEnergyMaxAgeS']) {
        assert.ok(allFields[field]); assert.equal(allFields[field].default, ioPackage.native[field]);
    }
    assert.equal(ioPackage.native.bhkwPresent, false);
    assert.deepEqual(allFields.bhkwEnergyUnit.options.map(option => option.value), ['kWh', 'Wh', 'J']);
});


// Parallel mode changes allocation, never the independent production gates.
test('parallel wallbox mode exposes translated native default and mode-dependent priority', () => {
    const field = allFields.wallboxParallelChargingEnabled;
    assert.equal(field.type, 'checkbox');
    assert.equal(field.default, true);
    assert.equal(ioPackage.native.wallboxParallelChargingEnabled, true);
    for (const lang of ['de', 'en']) {
        const translations = JSON.parse(fs.readFileSync(`admin/i18n/${lang}/translations.json`, 'utf8'));
        for (const key of [field.label, field.help, allFields.wallboxPriority.help])
            assert.ok(translations[key], `${lang}: missing translation ${key}`);
    }
    assert.match(allFields.wallboxPriority.help, /after the minimum-SoC reservations/);
    assert.match(allFields.wallboxPriority.help, /In sequential mode/);
    assert.match(field.help, /does not enable Master Control or arm outputs/);
});




test('shared PV step tolerance has bounded matching defaults and translated hysteresis guidance', () => {
    const field = allFields.wallboxPVImportToleranceW;
    assert.equal(field.default, 50);
    assert.equal(ioPackage.native.wallboxPVImportToleranceW, 50);
    assert.equal(field.min, 0); assert.equal(field.max, 200); assert.equal(field.unit, 'W');
    for (const locale of ['de', 'en']) {
        const texts = JSON.parse(fs.readFileSync(`admin/i18n/${locale}/translations.json`, 'utf8'));
        assert.ok(texts[field.label]); assert.ok(texts[field.help]);
    }
});

test('grid tab exposes opt-in EMS GZF sources and preserves existing keys and fixed migration', () => {
    const fields=tabs.gridConnectionTab.items;
    assert.ok(fields.par14aId && fields.lpcStateId && fields.lpcLimitId && fields.houseConnectionFuseA);
    assert.equal(ioPackage.native.par14aBudgetMode,'fixed');
    assert.deepEqual(ioPackage.native.par14aParticipants,[]);
    assert.equal(ioPackage.native.par14aGzfOverrideEnabled,false);
    assert.equal(ioPackage.native.par14aLimitW,4200);
    assert.deepEqual(fields.par14aBudgetMode.options.map(row=>row.value),['fixed','ems','external']);
    assert.deepEqual(ioPackage.native.par14aGzfFactors.map(row=>row.count),[2,3,4,5,6,7,8,9]);
    for(const locale of ['de','en']) {
        const texts=JSON.parse(fs.readFileSync(`admin/i18n/${locale}/translations.json`,'utf8'));
        assert.ok(texts[tabs.gridConnectionTab.label]);
        for(const key of ['par14aBudgetMode','par14aParticipants','par14aLimitId','par14aGzfFactors'])
            assert.ok(texts[fields[key].label]);
    }
});

test('group net accounting defaults preserve the legacy limit and require explicit physical declarations', () => {
    const fields = tabs.gridConnectionTab.items;
    const expected = {par14aAccountingMode: 'legacyGross', par14aGroupId: '', par14aBoundaryId: '',
        par14aSiteScope: 'unconfigured', par14aAccountingMaxAgeS: 30, par14aAccountingMaxSkewMs: 0,
        par14aStorageCoverage: 'unconfigured', par14aStorageMeters: []};
    for (const [key, value] of Object.entries(expected)) {
        assert.deepEqual(ioPackage.native[key], value, `native default ${key}`);
        assert.deepEqual(fields[key].default, value, `Admin default ${key}`);
    }
    assert.equal(ioPackage.native.par14aBudgetMode, 'fixed');
    assert.equal(ioPackage.native.par14aLimitW, 4200);
    assert.deepEqual(ioPackage.native.par14aParticipants, []);
    assert.deepEqual(fields.par14aAccountingMode.options.map(row => row.value), ['legacyGross', 'groupNet']);
    assert.equal(fields.par14aAccountingMaxAgeS.max, 30);
    assert.equal(fields.par14aAccountingMaxSkewMs.min, 0);
    assert.equal(fields.par14aAccountingMaxSkewMs.max, 1000);
    assert.deepEqual(fields.par14aSiteScope.options.map(row => row.value), ['unconfigured', 'whole-site-ac']);
    assert.deepEqual(fields.par14aStorageCoverage.options.map(row => row.value),
        ['unconfigured', 'none', 'complete-ac']);
    assert.match(fields.par14aAccountingMode.help, /does not enable Master Control or arm any output/);
    assert.match(fields.par14aAccountingMode.help, /Configured LPC inputs block the new mode/);
});

test('participant and storage tables declare complete measurements without creating extra heater participants', () => {
    const fields = tabs.gridConnectionTab.items;
    const participants = Object.fromEntries(fields.par14aParticipants.items.map(row => [row.attr, row]));
    const storage = Object.fromEntries(fields.par14aStorageMeters.items.map(row => [row.attr, row]));
    assert.equal(fields.par14aParticipants.hidden,
        "data.par14aBudgetMode !== 'ems' && data.par14aAccountingMode !== 'groupNet'");
    assert.deepEqual(participants.deviceId.options.map(row => row.value),
        ['', 'Wallbox0', 'Wallbox1', 'Wallbox2', 'Battery']);
    assert.equal(participants.deviceId.default, '');
    for (const meters of [participants, storage]) {
        assert.equal(meters.powerId.default, '');
        assert.equal(meters.powerUnit.default, 'W');
        assert.deepEqual(meters.powerUnit.options.map(row => row.value), ['W', 'kW']);
        assert.equal(meters.powerScope.default, 'unconfigured');
        assert.deepEqual(meters.powerScope.options.map(row => row.value), ['unconfigured', 'total-ac']);
    }
    assert.deepEqual(storage.direction.options.map(row => row.value), ['charge-positive', 'discharge-positive']);
    assert.match(fields.par14aParticipantMeterHelp.text, /Standalone DHW or heating-buffer heaters are not additional/);
});

test('new group-accounting controls and measurement guidance are translated in German and English', () => {
    const fields = tabs.gridConnectionTab.items;
    const names = ['_groupAccountingHeader', 'par14aAccountingMode', 'par14aGroupId', 'par14aBoundaryId',
        'par14aSiteScope', 'par14aAccountingSiteHelp', 'par14aAccountingMaxAgeS', 'par14aAccountingMaxSkewMs',
        'par14aAccountingTimeHelp', 'par14aStorageCoverage', 'par14aStorageMeters', 'par14aStorageHelp',
        'par14aParticipantMeterHelp', 'par14aControlledBatteryHelp', 'par14aScopeHelp', 'par14aCalculationHelp'];
    const texts = new Set();
    const collect = field => {
        for (const key of ['label', 'help', 'text', 'title']) if (field[key]) texts.add(field[key]);
        for (const option of field.options || []) if (option.label && !['W', 'kW'].includes(option.label))
            texts.add(option.label);
        for (const child of field.items || []) collect(child);
    };
    names.forEach(name => collect(fields[name]));
    fields.par14aParticipants.items.filter(row => ['deviceId', 'powerId', 'powerUnit', 'powerScope'].includes(row.attr))
        .forEach(collect);
    for (const locale of ['de', 'en']) {
        const translations = JSON.parse(fs.readFileSync(`admin/i18n/${locale}/translations.json`, 'utf8'));
        for (const text of texts) assert.ok(translations[text], `${locale}: missing ${text}`);
    }
});


test('each vehicle exposes opt-in energy estimation with safe defaults and translated fields', () => {
    const fs=require('node:fs'),path=require('node:path');
    const config=JSON.parse(fs.readFileSync(path.join(__dirname,'../admin/jsonConfig.json')));
    const native=JSON.parse(fs.readFileSync(path.join(__dirname,'../io-package.json'))).native;
    for(const wb of [0,1,2]) {
        const items=config.items[`wallbox${wb}Tab`].items;
        assert.equal(native[`wb${wb}SocEstimationEnabled`],false);
        assert.equal(native[`wb${wb}SocEnergyId`],'');
        assert.equal(native[`wb${wb}SocEfficiencyPct`],90);
        for(const suffix of ['SocEstimationEnabled','SocEnergyId','SocEfficiencyPct','SocMeasurementTimeId']) {
            assert.ok(items[`wb${wb}${suffix}`]);
            for(const lang of ['de','en']) {
                const translations=JSON.parse(fs.readFileSync(path.join(__dirname,`../admin/i18n/${lang}/translations.json`)));
                assert.ok(translations[items[`wb${wb}${suffix}`].label]);
            }
        }
    }
});

test('both heaters have independent emergency configuration and safe defaults', () => {
    for (const prefix of ['dhw', 'heating']) {
        for (const [suffix, type, value] of [
            ['Enabled', 'checkbox', false], ['Only', 'checkbox', false],
            ['SensorId', 'objectId', ''], ['StartC', 'number', 0]
        ]) {
            const key = `${prefix}Emergency${suffix}`;
            assert.equal(allFields[key].type, type);
            assert.equal(allFields[key].default, value);
            assert.equal(ioPackage.native[key], value);
        }
    }
});


test('thermal preview has all Admin settings, safe defaults and independent read-only status', () => {
    const {configDefault} = require('../lib/thermal-shadow');
    const items = tabs.thermalStrategyTab.items;
    assert.equal(items.thermalShadowUseAdmin.default, false);
    assert.equal(ioPackage.native.thermalShadowUseAdmin, false);
    for (const [key, value] of Object.entries(configDefault)) {
        const field = 'thermalShadow' + key[0].toUpperCase() + key.slice(1);
        assert.equal(items[field].default, key === 'feedInCt' ? -1 : value, field);
        assert.equal(items[field].default, ioPackage.native[field], field);
        if (key.endsWith('Id')) assert.equal(items[field].type, 'objectId', field);
    }
    for (const key of ['Status', 'LearningProgress']) {
        const field = items['_thermalShadow' + key];
        assert.equal(field.oid, 'Debug.ThermalShadow.' + key);
        assert.equal(field.controlled, false);
        assert.equal(field.doNotSave, true);
    }
});

test('device rows choose saved thermal room IDs; window and circuit inputs are optional', () => {
    for (const key of ['devicePrograms', 'deviceSetpoints']) {
        const field = tabs.devicesTab.items[key].items.find(column => column.attr === 'thermalRoomId');
        assert.equal(field.type, 'selectSendTo');
        assert.equal(field.command, 'thermalRoomOptions');
        assert.equal(field.default, '');
        assert.equal(field.manual, true);
    }
    for (const [attr, value] of [['thermalWindowId', ''], ['thermalWindowOpenWhenFalse', false], ['thermalIndirectCircuit', 'off']])
        assert.equal(allFields.heatPumpSimpleRooms.items.find(column => column.attr === attr).default, value);
    assert.equal(allFields._learningInfluenceRooms.oid, 'Debug.ExistingHeating.InfluenceSummary');
    assert.equal(allFields._learningInfluenceRooms.controlled, false);
    for (const [key, state] of [['_learningForecastRooms', 'ForecastSummary'], ['_learningForecastQuality', 'ForecastQuality']]) {
        assert.equal(allFields[key].oid, 'Debug.ExistingHeating.' + state);
        assert.equal(allFields[key].control, 'text');
        assert.equal(allFields[key].controlled, false);
        assert.equal(allFields[key].doNotSave, true);
    }
});


test('manual regulator and curve inputs are optional, documentary and read-only status is separate', () => {
    const rooms = allFields.heatPumpSimpleRooms.items;
    for (const suffix of ['A', 'B']) {
        const mode = rooms.find(c => c.attr === 'regulatorMode' + suffix);
        assert.equal(mode.type, 'select');
        assert.equal(mode.default, 'unknown');
        assert.deepEqual(mode.options.map(o => o.value), ['unknown', 'piContinuous', 'piPwm', 'twoPoint', 'other']);
        for (const attr of ['regulatorPbK', 'regulatorTiMin', 'regulatorPwmMin']) {
            const field = rooms.find(c => c.attr === attr + suffix);
            assert.equal(field.type, 'text');
            assert.equal(field.default, '');
        }
    }
    for (let i = 1; i <= 5; i++) {
        const key = 'heatPumpHk' + i + 'ActuatorPwmMin';
        assert.equal(tabs.heatingRoomsTab.items[key].default, '');
        assert.equal(ioPackage.native[key], '');
        assert.equal(tabs.heatingRoomsTab.items[key].type, 'text');
        assert.equal(tabs.heatingRoomsTab.items[key].hidden, "data.heatPumpHk" + i + "Type === 'off'");
    }
    const curves = allFields.heatPumpLearningCurveSettings;
    assert.deepEqual(curves.default, []);
    assert.deepEqual(ioPackage.native.heatPumpLearningCurveSettings, []);
    for (const attr of ['slope', 'levelK', 'minFlowC', 'maxFlowC', 'heatingLimitC'])
        assert.equal(curves.items.find(c => c.attr === attr).default, '');
    const status = allFields._learningParameterSettings;
    assert.equal(status.oid, 'Debug.ExistingHeating.ParameterSettingsSummary');
    assert.equal(status.control, 'text');
    assert.equal(status.controlled, false);
    assert.equal(status.doNotSave, true);
});


test('heating circuits and rooms have a single independent Admin tab; no native fields are duplicated or renamed', () => {
    const tab = tabs.heatingRoomsTab;
    assert.equal(tab.label, 'Heating circuits & rooms');
    assert.equal(Object.keys(tabs).indexOf('heatingRoomsTab') + 1, Object.keys(tabs).indexOf('heatPumpTab'));
    assert.equal(tab.hidden, undefined);
    const items = tab.items;
    const moved = ['heatPumpCentralRoomsEnabled', 'heatPumpRoomEntryMode', 'heatPumpSimpleRooms',
        'heatPumpCentralRooms', 'heatPumpRoomAssignments', 'heatPumpRoomLearningEnabled',
        'heatPumpRoomLearningDemandScale', 'heatPumpRoomLearningOutsideId', 'heatPumpLearningCurveSettings',
        'heatPumpLearningAdviceEnabled', 'heatPumpLearningAdvicePeriod', 'heatPumpLearningSummerId', 'heatPumpLearningCircuitSources',
        'thermalShadowCircuitMeters', 'roomHistoryEnabled', 'roomHistoryRetentionDays', 'roomHistoryRooms',
        ...[1, 2, 3, 4, 5].flatMap(i => ['Name', 'Type', 'ActuatorPwmMin'].map(suffix => 'heatPumpHk' + i + suffix))];
    for (const k of moved) {
        assert.ok(items[k], k);
        assert.deepEqual(Object.keys(tabs).filter(name => Object.hasOwn(tabs[name].items, k)), ['heatingRoomsTab'], k);
        assert.deepEqual(items[k].default, ioPackage.native[k], k);
    }
    const visible = (field, data) => !new Function('data', 'return ' + (field.hidden || 'false'))(data);
    const existing = {...ioPackage.native, heatPumpPresent: false, heatPumpSetpointMode: 'off',
        heatPumpRoomEntryMode: 'simple', heatPumpCentralRoomsEnabled: true, heatPumpRoomLearningEnabled: true,
        heatPumpLearningAdviceEnabled: true, heatPumpHk1Type: 'radiator'};
    for (const key of ['heatPumpHk1Name', 'heatPumpHk1Type', 'heatPumpHk1ActuatorPwmMin', 'heatPumpSimpleRooms', 'heatPumpRoomLearningEnabled',
        'heatPumpLearningCurveSettings', 'heatPumpLearningCircuitSources', '_learningForecastRooms', '_learningParameterSettings'])
        assert.ok(visible(items[key], existing), key);
    for (const key of ['heatPumpCentralRoomsUseForWpm', 'heatPumpSetpointMode', 'heatPumpControlEnabled', 'heatPumpPowerId',
        'heatPumpHk1BaseC', 'heatPumpHk1FloorC', 'heatPumpHk1CoolingRooms', 'heatPumpHk1CoolingMode', 'heatPumpAdviceEnabled']) {
        assert.ok(tabs.heatPumpTab.items[key], key);
        assert.ok(!items[key], key);
    }
    assert.ok(!visible(tabs.heatPumpTab.items.heatPumpHk1BaseC, existing));
    assert.ok(visible(tabs.heatPumpTab.items.heatPumpHk1BaseC, {...existing, heatPumpSetpointMode: 'preview'}));
    for (const [source, field] of [['heatPumpTab', '_hpLinkheatingRoomsTab'],
        ['thermalStrategyTab', '_thermalLinkheatingRoomsTab'], ['forecastTab', '_historyLinkheatingRoomsTab']]) {
        const link = tabs[source].items[field];
        assert.equal(link.type, 'staticLink');
        assert.equal(link.target, '_self');
        const base = '#tab-instances/config/system.adapter.ems-optimizer.2';
        assert.equal(new Function('window', 'return ' + '`' + link.href + '`')({location: {hash: base + '/' + source}}),
            base + '/heatingRoomsTab');
    }
});

test('electric room learning has independent opt-in, no hydraulic circuit mapping and read-only outputs', () => {
    const items = tabs.heatingRoomsTab.items;
    assert.equal(items.electricHeatingLearningEnabled.default, false);
    assert.deepEqual(ioPackage.native.electricHeatingRooms, []);
    assert.deepEqual(items.electricHeatingRooms.default, []);
    assert.equal(ioPackage.native.electricHeatingDemandScale, 'percent');
    assert.equal(items.electricHeatingRooms.hidden, '!data.electricHeatingLearningEnabled');
    for (const attr of ['radiatorDemandId', 'floorDemandId', 'radiatorPwmMin', 'floorPwmMin', 'thermalWindowId'])
        assert.equal(items.electricHeatingRooms.items.find(column => column.attr === attr).default, '');
    for (const field of ['_electricStatus', '_electricForecast', '_electricForecastQuality', '_electricParameters', '_electricInfluences']) {
        assert.match(items[field].oid, /^Debug\.ElectricHeating\./);
        assert.equal(items[field].controlled, false);
        assert.equal(items[field].doNotSave, true);
    }
});

test('automatic SQL recorder restart is an explicit opt-in with a safe default', () => {
    const field = tabs.forecastTab.items.recorderSqlAutoRestartEnabled;
    assert.equal(field.type, 'checkbox');
    assert.equal(field.default, false);
    assert.equal(ioPackage.native.recorderSqlAutoRestartEnabled, false);
});

test('building physics is optional, hidden by default and independent from the heating releases', () => {
    const toggle = tabs.generalTab.items.heatPumpBuildingPhysicsEnabled;
    assert.equal(toggle.default, false);
    assert.equal(ioPackage.native.heatPumpBuildingPhysicsEnabled, false);
    const tab = tabs.buildingPhysicsTab;
    const visible = data => !new Function('data', 'return ' + tab.hidden)(data);
    assert.equal(visible({}), false);
    assert.equal(visible(ioPackage.native), false);
    assert.equal(visible({...ioPackage.native, heatPumpBuildingPhysicsEnabled: true}), true);
    for (const key of ['heatPumpBuildingPhysicsRooms', 'heatPumpBuildingPhysicsSurfaces', 'heatPumpBuildingPhysicsCouplings']) {
        assert.deepEqual(ioPackage.native[key], []);
        assert.deepEqual(tab.items[key].default, []);
        assert.equal(tab.items[key].items[0].command, 'thermalRoomOptions');
    }
    assert.equal(tab.items._buildingStatus.controlled, false);
    assert.equal(tab.items._buildingStatus.doNotSave, true);
});
