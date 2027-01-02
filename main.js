"use strict";

const fs = require("node:fs");
const {createOwnObject, repairExistingOwnObjectParents} = require("./lib/own-object-hierarchy");
const {InputStateCache} = require("./lib/input-state-cache");
const {GridMeasurement} = require("./lib/grid-measurement");
const {migratedGridTarget} = require("./lib/grid-target-migration");
const path = require("node:path");
const vm = require("node:vm");
const schedule = require("node-schedule");
const utils = require("@iobroker/adapter-core");
const WallboxOutput = require("./lib/wallbox-output");
const DebugRecorder = require("./lib/debug-recorder");
const {DailySummary} = require("./lib/daily-summary");
const {OperatorDiagnostics} = require("./lib/operator-diagnostics");
const {LatestStateWriter, isDisplaySeries, isWallboxDisplayStatus} = require("./lib/latest-state-writer");
const ShadowController = require("./lib/shadow-controller");
const ShadowHistory = require("./lib/shadow-history");
const {SourcePowerHistory} = require("./lib/source-power-history");
const {WeatherForecastHistory} = require("./lib/weather-forecast-history");
const {RoomTemperatureHistory} = require("./lib/room-temperature-history");
const {ThermalShadow} = require("./lib/thermal-shadow");
const {ExistingHeatingLearning} = require("./lib/heatpump-existing-learning");
const {roomOptions} = require("./lib/heatpump-room-influences");
const {shareSummaryText} = require("./lib/heatpump-share-summary");
const {simpleMigration} = require("./lib/heatpump-room-entry");
const {centralTopology} = require("./lib/heatpump-room-topology");
const {AppliancePhases, appliancePowerSourceIds} = require("./lib/appliance-phases");
const {historyCorrections} = require("./lib/appliance-load");
const {createEngineContext} = require("./lib/engine-loader");
const gridConstraints = require("./lib/grid-constraints");
const {buildNativeMapping, mappedInputPatterns, houseConnectionSettings, FIELD_TO_MAPPING,
    WALLBOX_FIELDS} = require("./lib/native-mapping");
const {shouldPreserveWallboxOnUnload} = require("./lib/unload-policy");
const {EXTENSION_SETTINGS} = require("./lib/extension-settings");
const {OutputMetadata, SUN_SETPOINT, batteryHeadOwnership} = require("./lib/output-metadata");
const {MarketPrices} = require("./lib/market-prices");
const {HeatPumpOutput} = require("./lib/heatpump-output");
const {sources: heatPumpSources} = require("./lib/heatpump-setpoints");
const heatPumpTelemetryParser = require("./lib/heatpump-telemetry");
const {normalizeWallboxPowerKW} = require("./lib/wallbox-measurement");
const batteryTemperatureReserve = require("./lib/battery-temperature-reserve");
const batteryOperatingWindow = require("./lib/battery-operating-window");
const sunEnergyHeads = require("./lib/sunenergy-heads");
const {readHistoryCache, writeHistoryCache} = require("./lib/history-cache");
const {journalDirectory} = require("./lib/journal-location");
const DecisionRecordJournal = require("./lib/decision-record-journal");
const DecisionRecordDelivery = require("./lib/decision-record-delivery");
const {readDecisionRecordDatabase} = require("./lib/decision-record-sql");
const SqlQueryFailures = require("./lib/sql-query-failures");
const {SqlVerificationRecovery, requestAutomaticSqlRestart} = require("./lib/sql-verification-recovery");
const {dedicatedMySql} = require("./lib/sql-restart-policy");
const SqlDiagnosticBackoff = require("./lib/sql-diagnostic-backoff");
const {buildDiagnosticSourceContract} = require("./lib/diagnostic-source-contract");
const {HeaterWriteProof} = require("./lib/heater-write-proof");
const {adapterTimers} = require("./lib/adapter-timers");
const shutdownTimers = require("node:timers");

// Translate only known adapter-authored error text at the logging boundary.
// Original error messages and codes still reach control callbacks and persisted diagnostics.
const OUTPUT_LOG_MESSAGES = new Map([
    ['Ausgangsbesitz/Leistungsreserve nach Datenbankfehler noch nicht dauerhaft bestaetigt', 'Output ownership/power reserve not yet durably confirmed after database error'],
    ['Speicherkopf-Besitz und Ziel muessen vor dem Stellbefehl dokumentiert sein', 'Battery head ownership and target must be recorded before dispatch'],
    ['Ausgangsbesitz und Ziel muessen vor dem Stellbefehl dokumentiert sein', 'Output ownership and target must be recorded before dispatch'],
    ['Schreibfreigabe vor Ausgabe entzogen', 'Write permission withdrawn before dispatch'],
    ['Stellbefehl durch neueren Sollwert ueberholt', 'Command superseded by newer setpoint'],
    ['Frueherer Ausgang nur fuer sichere Null freigegeben', 'Previous output authorized only for safe zero'],
    ['Speicherkopf-Zuordnung vor Ausgabe geaendert', 'Battery head mapping changed before dispatch'],
    ['EHZ-Freigabe vor Ausgabe entzogen', 'Heater permission withdrawn before dispatch'],
    ['Speicherkopf-Ausgabe ohne vollstaendige Reglerpruefung gesperrt', 'Battery head output blocked without complete controller check'],
    ['Speicherkopf-/Gesamtgrenzen vor Ausgabe nicht bestaetigt', 'Battery head/aggregate limits not confirmed before dispatch'],
    ['Speicher-Leistungsgrenze vor Ausgabe reduziert/ungueltig', 'Battery power limit reduced or invalid before dispatch'],
    ['Heizpuffer-Freigabe/Kuehlsperre vor Ausgabe geaendert', 'Heating buffer permission/cooling interlock changed before dispatch'],
    ['Heizpuffer-Leistungsgrenze vor Ausgabe reduziert/ungueltig', 'Heating buffer power limit reduced or invalid before dispatch'],
    ['Elektrische Grenze vor Ausgabe nicht bestaetigt', 'Electrical limit not confirmed before dispatch']
]);

function outputLogMessage(error) {
    const message = String(error.message || error);
    const translated = OUTPUT_LOG_MESSAGES.get(message);
    if (translated) return translated;
    const permission = /^(Battery|MyPV_DHW|MyPV_Heating): Ausgabefreigabe vor Stellbefehl entzogen$/.exec(message);
    if (permission) return `${permission[1]}: output permission withdrawn before dispatch`;
    // A runtime reason can contain historical/technical values. Keep those
    // values in the existing diagnostics instead of rewriting their content.
    if (message.startsWith('Speicher vor Ausgabe gesperrt: '))
        return 'Battery blocked before dispatch; see battery diagnostic states for the original reason';
    return message;
}

const RECORDER_MAPPING_FIELDS = ["dataPointMapJson", "energyPriceSource", "batteryDispatchMode", "batterySunEnergyInstance",
    ...Object.keys(FIELD_TO_MAPPING),
    ...[0, 1, 2].flatMap(wb => Object.keys(WALLBOX_FIELDS).map(field => `wb${wb}${field}`))];

// Only the local, pre-dispatch shutdown gate can create this cancellation.
// A transport error with the same message is still an actual failure.
class QueuedOutputCancelledOnUnload extends Error {}

class EmsOptimizer extends utils.Adapter {
    constructor(options = {}) {
        super({...options, name: "ems-optimizer"});
        this.stateCache = new Map();
        this.inputStates = new InputStateCache(this.stateCache, {log: message => this.log.debug(message)});
        this.gridMeasurement = new GridMeasurement();
        this.knownObjects = new Set();
        this.objectPromises = new Map();
        this.listeners = [];
        this.jobs = [];
        this.timers = new Set();
        this.runtimeTimers = adapterTimers(this);
        this.engineContext = null;
        this.allowedForeignWriteIds = new Set();
        this.zeroOnlyForeignWriteIds = new Set();
        this.pendingForeignWrites = new Set();
        this.foreignWriteQueues = new Map();
        this.foreignWriteGeneration = new Map();
        this.heaterWriteProof = new HeaterWriteProof(this.namespace);
        this.pendingOwnWrites = new Map();
        this.displayWriter = new LatestStateWriter(async (id, state) => {
            await (this.objectPromises.get(id) || Promise.resolve());
            return this.setStateAsync(this.ownRelative(id), state);
        });
        this.failedOwnWrites = new Set();
        this.unloading = false;
        this.outputInitialization = null;
        this.wallboxOutput = new WallboxOutput(this);
        this.heatPumpOutput = new HeatPumpOutput(this);
        this.outputMetadata = new OutputMetadata(this);
        this.debugRecorder = new DebugRecorder(this);
        this.dailySummary = new DailySummary(this);
        this.operatorDiagnostics = new OperatorDiagnostics(this);
        this.shadowController = new ShadowController(this, {
            createContext: sandbox => createEngineContext(this.namespace, this.readMapping(), sandbox, 'ems-shadow-decisions')
        });
        this.shadowHistory = new ShadowHistory(this);
        this.sourcePowerHistory = new SourcePowerHistory(this);
        this.weatherForecastHistory = new WeatherForecastHistory(this);
        this.roomTemperatureHistory = new RoomTemperatureHistory(this);
        this.thermalShadow = new ThermalShadow(this);
        this.existingHeatingLearning = new ExistingHeatingLearning(this);
        this.electricHeatingLearning = new ExistingHeatingLearning(this, {electric: true});
        this.appliancePhases = new AppliancePhases(this);
        this.marketPrices = new MarketPrices(this, {onUpdate: () => {
            if (this.engineContext && !this.unloading)
                this.runEngine('requestForecastRebuild();');
        }});
        this.marketInitialization = null;
        this.shadowInitialization = null;
        this.decisionRecordJournal = null;
        this.decisionRecordDelivery = null;
        this.sqlDiagnosticBackoff = new SqlDiagnosticBackoff();
        this.sqlWriteBackoff = new SqlDiagnosticBackoff();
        this.debugInitialization = null;
        this.debugWarningAt = null;
        this.on("log", entry => {
            const instance = String(this.config.historyInstance || "").trim();
            this.sqlDiagnosticBackoff.observeLog(entry, instance);
            this.sqlWriteBackoff.observeLog(entry, instance);
        });
        this.on("ready", this.onReady.bind(this));
        this.on("stateChange", this.onStateChange.bind(this));
        this.on("message", message => void this.onMessage(message).catch(error => this.log.error(`Message handling failed: ${error.message}`)));
        this.on("objectChange", id => this.outputMetadata.changed(id));
        this.on("unload", this.onUnload.bind(this));
    }

    async onReady() {
        try {
            if (typeof this.requireLog === "function") this.requireLog(true);
            await this.initializeAdapter();
        } catch (error) {
            this.log.error(`EMS startup failed; stopping owned outputs: ${error.message}`);
            if (!this.outputInitialization) this.log.error(
                'Output ownership could not yet be validated. Check physical outputs and stop them manually if necessary; do not enable parallel script control.');
            try {
                await this.prepareUnload({allowHandoff: false});
            } catch (cleanupError) {
                this.log.error(`Startup cleanup incomplete; check physical outputs manually: ${cleanupError.message}`);
            }
            try {
                await this.setStateAsync('info.connection', false, true);
            } catch (connectionError) {
                this.log.error(`Cannot publish failed connection: ${connectionError.message}`);
            }
        }
    }

    async initializeAdapter() {
        await this.setStateAsync("info.connection", false, true);
        await this.preloadStates();
        if (this.unloading) return;
        // Historical metadata repair is independent of productive startup.
        this.objectHierarchyInitialization = repairExistingOwnObjectParents(this).catch(error =>
            this.log.warn(`Own object hierarchy repair: ${error.message}`));
        await this.migrateBatteryCadence();
        this.migrateGridTarget();
        if (this.unloading) return;
        const dhwActualMirrorId = String(this.config.dhwActualMirrorId || "").trim();
        if (dhwActualMirrorId) this.allowedForeignWriteIds.add(dhwActualMirrorId);
        await this.startEngine();
        this.runEngine('createStates(); createBatteryStates(); createHeatingStates(); createHeatPumpStates(); createEnergyCoordinationStates();');
        this.engineContext?.createHeatPumpSetpointStates?.();
        await Promise.all([...this.objectPromises.values()]);
        await this.applyNativeVehicleSettings();
        await this.applyNativeEmsSettings();
        // Persisted booleans are not evidence of a completed current startup.
        for (const [id, value] of [['Diagnostics.SQLRestartRecommended', false], ['Diagnostics.SQLRestartRequest_JSON', '{}']])
            this.setCompatState(`${this.namespace}.${id}`, value, true);
        for (const id of ['Plan.Valid', 'Control.Valid', 'System.DataValid'])
            this.setCompatState(`${this.namespace}.${id}`, false, true);
        for (const id of ['Plan.LastUpdate', 'Control.LastUpdate', 'System.LastUpdate'])
            this.setCompatState(`${this.namespace}.${id}`, 0, true);
        await this.flushOwnWrites();
        if (this.unloading) return;
        await this.outputMetadata.refresh();
        if (this.unloading) return;
        this.runEngine('updateVehicles(); updateDhwSimulation(); updateHeatingSimulation(); observe();');
        this.publishMappingStatus();
        this.outputInitialization = this.wallboxOutput.initialize();
        await this.outputInitialization;
        if (this.unloading) return;
        this.runEngine(fs.readFileSync(path.join(__dirname, 'lib/engine/bootstrap.js'), 'utf8'));
        if (this.engineContext) this.heatPumpOutput.start();
        await this.setStateAsync("info.connection", true, true);
        this.appliancePhasesInitialization = this.appliancePhases.initialize().catch(error =>
            this.log.warn(`Appliance phase learning unavailable: ${error.message}`));
        require("./lib/device-setpoints").startDeviceSetpoints(this);
        require("./lib/device-programs").startDevicePrograms(this,
            (runs, now) => this.engineContext.updateApplianceRuns(runs, now));
        this.log.info(`EMS Optimizer ${require('./package.json').version} started; alpha outputs require explicit release`);
        // Diagnostics must never hold up actuator initialization or scheduling.
        this.debugInitialization = this.startDebug();
        this.dailySummaryInitialization = this.startDailySummary();
        this.shadowInitialization = this.startShadow();
        this.marketInitialization = this.startMarketPrices();
        // Optional source-history metadata setup never delays actuator startup.
        this.sourcePowerHistoryInitialization = this.sourcePowerHistory.initialize().catch(error => this.warnDebug(error));
        this.weatherForecastHistoryInitialization = this.weatherForecastHistory.initialize().catch(error => this.warnDebug(error));
        this.roomTemperatureHistoryInitialization = this.roomTemperatureHistory.initialize().catch(error => this.warnDebug(error));
        this.thermalShadowInitialization = this.thermalShadow.initialize().catch(error => this.warnDebug(error));
        this.existingHeatingInitialization = this.existingHeatingLearning.initialize().catch(error => this.warnDebug(error));
        this.electricHeatingInitialization = this.electricHeatingLearning.initialize().catch(error => this.warnDebug(error));
        await this.persistSimpleRoomMigration();
        await this.persistBatteryCadenceMigration();
        await this.persistGridTargetMigration();
    }

    warnDebug(error) {
        const now = Date.now();
        if (this.debugWarningAt === null || now - this.debugWarningAt >= 60000) {
            this.debugWarningAt = now;
            try {
                this.log.warn(`EMS debug recording unavailable (control unchanged): ${error.message || error}`);
            } catch { /* Optional diagnostics must not propagate logger failures. */ }
        }
    }

    runDebug(method, ...args) {
        try {
            return this.debugRecorder?.[method]?.(...args);
        } catch (error) {
            this.warnDebug(error);
            return false;
        }
    }

    async startDailySummary() {
        try {
            await this.dailySummary.initialize();
            if (this.unloading) return;
            // Optional display setup must not delay the existing daily sampler.
            void this.operatorDiagnostics.initialize().catch(error => this.warnDebug(error));
            const sample = () => {
                if (this.unloading) return;
                try {
                    const snapshot = this.debugRecorder.snapshot();
                    snapshot.control.TargetGridPower_W = this.debugRecorder.own('Control.TargetGridPower_W');
                    this.dailySummary.sample(snapshot, {
                        dropped: this.shadowController?.recordDropped,
                        writeErrors: this.shadowController?.recordWriteErrors
                    });
                    this.operatorDiagnostics.publish(snapshot, this.dailySummary.report());
                } catch (error) { this.warnDebug(error); }
            };
            sample();
            this.registerSchedule('*/5 * * * * *', sample);
        } catch (error) { this.warnDebug(error); }
    }

    async startDebug() {
        try {
            await this.debugRecorder.initialize();
            if (this.unloading) return;
            this.runDebug('sample');
            this.registerSchedule('*/5 * * * * *', () => this.runDebug('sample'));
        } catch (error) {
            this.warnDebug(error);
        }
    }

    runShadow(method, ...args) {
        try {
            const result = this.shadowController?.[method]?.(...args);
            if (result && typeof result.then === 'function') return result.catch(error => {
                this.warnDebug(error);
                return false;
            });
            return result;
        } catch (error) {
            this.warnDebug(error);
            return false;
        }
    }

    async writeRecordedForeignState(id, value) {
        // Diagnostic persistence is not awaited and never authorizes or rejects an output.
        // Transport completion is deliberately not called an actuator ACK.
        const commandId = this.runShadow('commandEvent', 'attempt', id, value);
        const heaterToken = this.heaterWriteProof.begin(id, value);
        try {
            if (this.config.batteryDispatchMode === 'sunenergy-heads' && SUN_SETPOINT.test(id))
                this.runShadow('beginBatteryFeedbackTiming', id, value, commandId);
            const result = await this.setForeignStateAsync(id, value, false);
            this.heaterWriteProof.transportCompleted(id, heaterToken);
            this.runShadow('commandEvent', 'transport_complete', id, value, commandId);
            return result;
        } catch (error) {
            this.heaterWriteProof.transportFailed(id, heaterToken);
            this.runShadow('commandEvent', 'transport_error', id, value, commandId, error.message || error);
            throw error;
        }
    }

    async startShadow() {
        try {
            await this.startDecisionRecording();
            if (this.unloading) return;
            await this.shadowController.initialize();
            if (this.unloading) return;
            this.runShadow('tick');
            this.registerSchedule('* * * * * *', () => this.runShadow('tick'));
            this.registerSchedule('* * * * * *', () => {
                void this.decisionRecordDelivery?.tick().then(() => this.runShadow('publishRecordHealth'))
                    .catch(error => this.warnDebug(error));
            });
            this.registerSchedule('*/1 * * * *', () => {
                const flag = `${this.namespace}.Diagnostics.SQLRestartRecommended`;
                const request = `${this.namespace}.Diagnostics.SQLRestartRequest_JSON`;
                const expire = async () => {
                    await this.setCompatState(flag, false, true);
                    await this.setCompatState(request, '{}', true);
                };
                const expireIfNeeded = async () => {
                    if (this.getCachedState(flag)?.val !== true) return;
                    let at;
                    try {at = JSON.parse(this.getCachedState(request)?.val || '{}').at;} catch { /* Invalid recommendation expires. */ }
                    if (!this.config.recorderSqlAutoRestartEnabled || !Number.isSafeInteger(at)
                        || Date.now() - at >= 120000 || this.getCachedState(`${this.namespace}.History.Building`)?.val === true) await expire();
                };
                void expireIfNeeded().then(async () => {
                    if (this.getCachedState(`${this.namespace}.History.Building`)?.val === true) return;
                    const status = await this.sqlVerificationRecovery?.tick();
                    if (!status) return;
                    if (status.state !== 'restart-requested' && this.getCachedState(flag)?.val === true) await expire();
                    await this.setCompatState(`${this.namespace}.Debug.Shadow.RecordSQLRecoveryStatus`, JSON.stringify(status), true);
                })
                    .catch(error => this.warnDebug(error));
            });
            // SQL setup is optional diagnostics; actuator startup never waits for it.
            await this.shadowHistory.initialize(this.shadowController.historyIds);
        } catch (error) {
            this.warnDebug(error);
        }
    }

    async startDecisionRecording() {
        // Only the adapter's private instance-data directory is used. These
        // files never belong to the package or to public diagnostic reports.
        try {
            const dataDirectory = utils.getAbsoluteInstanceDataDir(this);
            const directory = await journalDirectory(dataDirectory, this.config.recorderJournalRoot, this.namespace);
            const journal = new DecisionRecordJournal({directory,
                maxRecordBytes: 512 * 1024, segmentBatches: true});
            const startup = await journal.initialize();
            if (startup.quarantinedEmptySegmentsThisStart) {
                this.log.warn(`EMS journal quarantined ${startup.quarantinedEmptySegmentsThisStart} empty temporary segments. Last file: ${startup.lastEmptySegmentTemp.file}. SQL delivery is unresolved.`);
            }
            if (this.unloading) { await journal.close(); return; }
            this.decisionRecordJournal = journal;
            let queryFailures;
            try {
                const saved = await this.getStateAsync('Debug.Shadow.RecordSQLFailures_JSON');
                queryFailures = new SqlQueryFailures(saved?.val);
            } catch {
                queryFailures = new SqlQueryFailures(); queryFailures.checkpointStatus = 'unavailable';
            }
            const instance = String(this.config.historyInstance || '').trim();
            this.decisionRecordDelivery = new DecisionRecordDelivery({journal, publishIntervalMs: 5000,
                verificationInstance: instance,
                queryFailures,
                backoff: this.sqlDiagnosticBackoff, writeBackoff: this.sqlWriteBackoff,
                maxPublishPerTick: 16, maxWritesPerTick: 4,
                maxOriginalsPerTick: 64, maxReadOriginalBytes: 2 * 1024 * 1024,
                maxVerificationSpanMs: 10000,
                bundleOriginals: true, maxQueriesPerTick: 1,
                maxBatchBytes: 512 * 1024,
                publish: async payload => {
                    const id = `${this.namespace}.Debug.Shadow.DecisionRecord`;
                    await this.setCompatState(id, payload, true);
                    const cached = this.getCachedState(id);
                    return cached?.val === payload && Number.isSafeInteger(cached.ts) && cached.ts >= 0
                        ? {publishedAt: cached.ts} : {};
                }, readHistory: options => this.readDecisionRecordHistory(options)});
            this.sqlVerificationRecovery = new SqlVerificationRecovery({journal, instance,
                delivery: this.decisionRecordDelivery,
                autoRestartEnabled: () => !this.unloading && this.config.recorderSqlAutoRestartEnabled === true,
                restart: reservation => requestAutomaticSqlRestart(this, journal, this.decisionRecordDelivery, reservation),
                warn: message => this.log.warn(message),
                query: sql => new Promise((resolve, reject) => {
                    if (this.unloading || String(this.config.historyInstance || '').trim() !== instance)
                        return resolve({backendRequestIssued: false,
                            localNotIssuedEvidence: 'EMS unload/configuration gate before invoking SQL metadata transport'});
                    try {this.sendTo(instance, 'query', sql, response => resolve({...response, backendCompletionObserved: true}));}
                    catch (error) {reject(error);}
                }),
                states: async () => {
                    if (this.unloading || String(this.config.historyInstance || '').trim() !== instance)
                        throw new Error('EMS unloading or SQL configuration changed; recovery inspection stopped');
                    const object = await this.getForeignObjectAsync(`system.adapter.${instance}`);
                    if (!/^sql\.\d+$/.test(instance) || object?.native?.dbtype !== 'mysql')
                        throw new Error('Read-only recovery is supported for a configured MySQL/MariaDB SQL adapter only');
                    const [alive, kill, connection, uptime] = await Promise.all([
                        this.getForeignStateAsync(`system.adapter.${instance}.alive`),
                        this.getForeignStateAsync(`system.adapter.${instance}.sigKill`),
                        this.getForeignStateAsync(`${instance}.info.connection`),
                        this.getForeignStateAsync(`system.adapter.${instance}.uptime`)]);
                    return {alive, kill, connection, uptime, restartEligible: dedicatedMySql(object)};
                }});
            const recordingHealth = journal.health();
            if (recordingHealth.sqlVerificationPending) {
                const since = recordingHealth.sqlVerificationQuery?.beganAt;
                this.log.warn(`Recorder SQL verification blocked since ${Number.isFinite(since) ? new Date(since).toISOString() : 'unknown'}; retained journal ${recordingHealth.bytes}/${recordingHealth.maxBytes} bytes. EMS restart is not SQL completion proof; recovery requires observed SQL adapter restart and read-only checks. Storage coverage remains unknown.`);
            }
        } catch (error) {
            this.warnDebug(error);
        }
    }

    readDecisionRecordHistory(options) {
        return readDecisionRecordDatabase(this, options);
    }

    async startMarketPrices() {
        try {
            await this.marketPrices.initialize();
            if (this.unloading || !this.marketPrices.enabled) return;
            this.registerSchedule('0 */15 * * * *', () => {
                void this.marketPrices.refresh().catch(error => this.log.warn(`Market prices: ${error.message}`));
            });
            await this.marketPrices.refresh();
        } catch (error) {
            this.log.warn(`Market price source unavailable: ${error.message}`);
        }
    }

    async preloadStates() {
        const mapping = this.readMapping();
        const batteryTemperature = this.config.batteryTemperatureForecastId;
        const diagnosticIds = buildDiagnosticSourceContract({namespace: this.namespace, config: this.config, mapping})
            .map(source => source.id).filter(id => !id.startsWith(`${this.namespace}.`));
        const patterns = [...new Set([
            `${this.namespace}.*`,
            ...mappedInputPatterns(mapping),
            ...(typeof batteryTemperature === "string" && batteryTemperature.trim() ? [batteryTemperature.trim()] : []),
            ...diagnosticIds,
            ...appliancePowerSourceIds(this.config),
            ...heatPumpSources(this.config),
            ...this.batteryHeadSourceIds()
        ])];
        for (const pattern of patterns) {
            try {
                await this.subscribeForeignStatesAsync(pattern);
                const readRevision = this.inputStates.beginRead();
                const states = await this.getForeignStatesAsync(pattern);
                for (const [id, state] of Object.entries(states || {})) {
                    this.acceptInputState(id, state, 'initial-read', readRevision);
                    this.knownObjects.add(id);
                }
                // The own-state read reveals persisted former ownership. Add
                // only those exact foreign feedback states, even after changing
                // back to the legacy mode or to another SunEnergy instance.
                if (pattern === `${this.namespace}.*`) {
                    for (const id of this.batteryHeadSourceIds())
                        if (!patterns.includes(id)) patterns.push(id);
                }
            } catch (error) {
                this.log.debug(`Preload skipped for ${pattern}: ${error.message}`);
            }
        }
    }

    batteryHeadSourceIds() {
        const topology = this.config.batteryDispatchMode === 'sunenergy-heads'
            ? sunEnergyHeads.readTopology(this.config) : null;
        const bases = new Set(topology?.valid ? topology.heads.map(head => head.baseId) : []);
        try {
            for (const former of batteryHeadOwnership(this))
                bases.add(former.setpointId.slice(0, -'.control.GS'.length));
        } catch { /* Metadata validation reports corrupt ownership and blocks arming. */ }
        return [...bases].flatMap(baseId => ['info.rawResponse', 'info.online', 'info.timestamp',
            'info.lastError', 'control.GS', 'control.MM', 'control.LM', 'grid.GP', 'battery.SC', 'battery.ON']
            .map(suffix => `${baseId}.${suffix}`));
    }

    readMapping({forRecorder = false} = {}) {
        const {config, namespace} = this;
        // The normal input is a string. Keep the existing conversion and
        // diagnostics for unusual legacy inputs whose string value can mutate.
        const reusable = forRecorder && typeof (config.dataPointMapJson || "") === "string";
        const cached = reusable ? this.recorderMapping : null;
        if (cached && cached.namespace === namespace
            && RECORDER_MAPPING_FIELDS.every((field, index) => config[field] === cached.inputs[index]))
            return cached.mapping;
        const mapping = buildNativeMapping(config,
            message => this.log.error(`Invalid dataPointMapJson: ${message}`));
        if (config.energyPriceSource === 'energy-charts')
            mapping.DP_ENERGY_PRICE_SERIES = `${namespace}.Market.EnergyPrice_JSON`;
        if (reusable) this.recorderMapping = {namespace, inputs: RECORDER_MAPPING_FIELDS.map(field => config[field]),
            mapping: Object.freeze(mapping)};
        return mapping;
    }

    publishMappingStatus() {
        const mapping = this.readMapping();
        const explicitKeys = new Set();
        for (const [field, key] of Object.entries(FIELD_TO_MAPPING)) {
            if (String(this.config[field] || "").trim()) explicitKeys.add(key);
        }
        for (let wb = 0; wb < 3; wb++) {
            for (const [suffix, keySuffix] of Object.entries(WALLBOX_FIELDS)) {
                if (String(this.config[`wb${wb}${suffix}`] || "").trim())
                    explicitKeys.add(`DP_WB${wb}_${keySuffix}`);
            }
        }
        const required = ["DP_PV_POWER", "DP_GRID_IMPORT", "DP_GRID_EXPORT"];
        const recommended = ["DP_OUTSIDE_TEMP", "DP_SQL_INSTANCE"];
        const missingRequired = required.filter(key => !String(mapping[key] || "").trim());
        const missingRecommended = recommended.filter(key => !String(mapping[key] || "").trim());
        const status = {
            schema: "AP2-0.17",
            precedence: "explicit admin field > legacy JSON",
            explicit: [...explicitKeys].sort(),
            legacyFallback: Object.keys(mapping).filter(key => !explicitKeys.has(key)).sort(),
            missingRequired,
            missingRecommended,
            valid: missingRequired.length === 0
        };
        this.setCompatState(`${this.namespace}.System.MappingStatus_JSON`,
            JSON.stringify(status), true);
    }

    async applyNativeVehicleSettings() {
        await Promise.all([...this.objectPromises.values()]);
        const defaults = [0, 1, 2].map(wb => ({
            name: `Vehicle ${wb}`, capacity: 50, maxPower: 11000,
            switchPhases: false, min1p: 6, max1p: 16, min3p: 6, max3p: 16
        }));
        for (let wb = 0; wb < 3; wb++) {
            const name = String(this.config[`wb${wb}Name`] || defaults[wb].name);
            const capacity = Number(this.config[`wb${wb}CapacityKWh`] ?? defaults[wb].capacity);
            const maxPower = Number(this.config[`wb${wb}MaxPowerW`] ?? defaults[wb].maxPower);
            const phaseSwitchEnabled = Boolean(this.config[`wb${wb}PhaseSwitchEnabled`] ?? defaults[wb].switchPhases);
            const phaseControlMode = String(this.config[`wb${wb}PhaseControlMode`] ?? 'script');
            const minCurrent1p = Number(this.config[`wb${wb}MinCurrent1pA`] ?? defaults[wb].min1p);
            const maxCurrent1p = Number(this.config[`wb${wb}MaxCurrent1pA`] ?? defaults[wb].max1p);
            const minCurrent3p = Number(this.config[`wb${wb}MinCurrent3pA`] ?? defaults[wb].min3p);
            const maxCurrent3p = Number(this.config[`wb${wb}MaxCurrent3pA`] ?? defaults[wb].max3p);
            const definitions = [
                [`Vehicles.Wallbox${wb}.VehicleName`, name, {type: "string", role: "text"}],
                [`Vehicles.Wallbox${wb}.MaximumPhases`, phaseSwitchEnabled ? 3 : 1, {type: "number", role: "value"}],
                [`Vehicles.Wallbox${wb}.PhaseSwitchEnabled`, phaseSwitchEnabled, {type: "boolean", role: "indicator"}],
                [`Vehicles.Wallbox${wb}.PhaseControlMode`, phaseControlMode, {type: "string", role: "text"}],
                [`Vehicles.Wallbox${wb}.MinCurrent1P_A`, minCurrent1p, {type: "number", role: "value.current", unit: "A"}],
                [`Vehicles.Wallbox${wb}.MaxCurrent1P_A`, maxCurrent1p, {type: "number", role: "value.current", unit: "A"}],
                [`Vehicles.Wallbox${wb}.MinCurrent3P_A`, minCurrent3p, {type: "number", role: "value.current", unit: "A"}],
                [`Vehicles.Wallbox${wb}.MaxCurrent3P_A`, maxCurrent3p, {type: "number", role: "value.current", unit: "A"}],
                [`Vehicles.Wallbox${wb}.RecommendedPhases`, 1, {type: "number", role: "value"}],
                [`Control.Targets.Wallbox${wb}_Phases`, 1, {type: "number", role: "value"}]
            ];
            definitions.push(
                [`Devices.Wallbox${wb}.Present`, Boolean(this.config[`wb${wb}Present`] ?? true), {type: "boolean", role: "indicator"}],
                [`Devices.Wallbox${wb}.ControlEnabled`, Boolean(this.config[`wb${wb}ControlEnabled`] ?? false), {type: "boolean", role: "indicator"}]
            );
            await Promise.all(definitions.map(([id, value, common]) =>
                this.queueCompatState(`${this.namespace}.${id}`, value, common)));
            this.setCompatState(`${this.namespace}.Vehicles.Wallbox${wb}.VehicleName`, name, true);
            this.setCompatState(`${this.namespace}.Config.Wallbox${wb}VehicleCapacity_kWh`, capacity, true);
            this.setCompatState(`${this.namespace}.Config.Wallbox${wb}MaxPower_W`, maxPower, true);
            this.setCompatState(`${this.namespace}.Vehicles.Wallbox${wb}.MaximumPhases`, phaseSwitchEnabled ? 3 : 1, true);
            this.setCompatState(`${this.namespace}.Vehicles.Wallbox${wb}.PhaseSwitchEnabled`, phaseSwitchEnabled, true);
            this.setCompatState(`${this.namespace}.Vehicles.Wallbox${wb}.PhaseControlMode`, phaseControlMode, true);
            this.setCompatState(`${this.namespace}.Vehicles.Wallbox${wb}.MinCurrent1P_A`, minCurrent1p, true);
            this.setCompatState(`${this.namespace}.Vehicles.Wallbox${wb}.MaxCurrent1P_A`, maxCurrent1p, true);
            this.setCompatState(`${this.namespace}.Vehicles.Wallbox${wb}.MinCurrent3P_A`, minCurrent3p, true);
            this.setCompatState(`${this.namespace}.Vehicles.Wallbox${wb}.MaxCurrent3P_A`, maxCurrent3p, true);
            this.setCompatState(`${this.namespace}.Devices.Wallbox${wb}.Present`, Boolean(this.config[`wb${wb}Present`] ?? true), true);
            this.setCompatState(`${this.namespace}.Devices.Wallbox${wb}.ControlEnabled`, Boolean(this.config[`wb${wb}ControlEnabled`] ?? false), true);
        }
    }

    async applyNativeEmsSettings() {
        await Promise.all([...this.objectPromises.values()]);
        const houseConnection = houseConnectionSettings(this.config);
        const settings = {
            ...EXTENSION_SETTINGS,
            BatteryCapacity_kWh: ["batteryCapacityKWh", 10],
            BatteryCapacitySource: ["batteryCapacitySource", "manual"],
            BatteryPackCapacity_kWh: ["batteryPackCapacityKWh", 0],
            BatteryMaxCharge_W: ["batteryMaxChargeW", 2400],
            BatteryMaxDischarge_W: ["batteryMaxDischargeW", 2400],
            BatteryMinSoC_pct: ["batteryMinSocPct", 15],
            BatteryMaxSoC_pct: ["batteryMaxSocPct", 100],
            BatteryMorningTargetSoC_pct: ["batteryMorningTargetPct", 70],
            BatteryAfternoonTargetSoC_pct: ["batteryAfternoonTargetPct", 90],
            BatteryLateTargetSoC_pct: ["batteryLateTargetPct", 100],
            BatteryFinalChargeReserve_min: ["batteryReserveMin", 45],
            BatteryForecastSafetyFactor_pct: ["batterySafetyPct", 80],
            BatteryEfficiency_pct: ["batteryEfficiencyPct", 92],
            BatterySelfConsumptionEnabled: ["batterySelfConsumption", true],
            DHWVolume_l: ["dhwVolumeL", 500],
            DHWMinTemperature_C: ["dhwMinTempC", 48],
            DHWTargetTemperature_C: ["dhwTargetTempC", 60],
            DHWControllerMaxPower_W: ["dhwMaxPowerW", 9000],
            DHWControllerStopTemperature_C: ["dhwStopTempC", 76],
            DHWControllerResumeTemperature_C: ["dhwResumeTempC", 75.5],
            DHWControllerOutletDerating_C: ["dhwOutletDeratingC", 60],
            DHWControllerOutletProtection_C: ["dhwOutletProtectionC", 76],
            DHWControllerTopEmergencyStop_C: ["dhwTopEmergencyC", 82],
            DHWCurve1Temperature_C: ["dhwCurve1TempC", 70],
            DHWCurve70Power_W: ["dhwCurve70PowerW", 7500],
            DHWCurve2Temperature_C: ["dhwCurve2TempC", 71],
            DHWCurve71Power_W: ["dhwCurve71PowerW", 6000],
            DHWCurve3Temperature_C: ["dhwCurve3TempC", 73],
            DHWCurve73Power_W: ["dhwCurve73PowerW", 4000],
            DHWCurve4Temperature_C: ["dhwCurve4TempC", 74],
            DHWCurve74Power_W: ["dhwCurve74PowerW", 3000],
            DHWMaxStep_W: ["dhwMaxStepW", 1000],
            DHWFastIncreaseMaxStep_W: ["dhwFastIncreaseMaxStepW", 3000],
            DHWSettleTolerance_W: ["dhwSettleToleranceW", 300],
            DHWSettleTimeout_s: ["dhwSettleTimeoutS", 15],
            DHWCommissioningMaxPower_W: ["dhwCommissioningMaxW", 1000],
            HouseConnectionFuse_A: ["houseConnectionFuseA", houseConnection.fuseA],
            HouseConnectionReserve_A: ["houseConnectionReserveA", houseConnection.reserveA],
            HouseConnectionWorkingLimit_A: ["__derivedHouseConnectionWorkingLimitA", houseConnection.increaseLimitA],
            DHWHouseConnectionLimit_A: ["__legacyDhwHouseConnectionLimitA", houseConnection.increaseLimitA],
            DHWTemperatureMaxAge_min: ["dhwTemperatureMaxAgeMin", 60],
            DHWParallelDistributionEnabled: ["dhwParallelDistributionEnabled", true],
            WallboxParallelChargingEnabled: ["wallboxParallelChargingEnabled", false],
            DHWParallelStartPower1P_W: ["dhwParallelStartPower1PW", 4000],
            DHWParallelStopPower1P_W: ["dhwParallelStopPower1PW", 3000],
            DHWParallelStartPower3P_W: ["dhwParallelStartPower3PW", 9000],
            DHWParallelStopPower3P_W: ["dhwParallelStopPower3PW", 8000],
            DHWParallelShare_pct: ["dhwParallelSharePct", 50],
            HeatingBufferVolume_l: ["heatingVolumeL", 400],
            HeatingBufferTemperature_C: ["heatingTempC", 40],
            HeatingBufferMinTemperature_C: ["heatingMinTempC", 35],
            HeatingBufferTargetTemperature_C: ["heatingTargetTempC", 50],
            HeatingControllerMaxPower_W: ["heatingMaxPowerW", 6000],
            SlowControlCycle_s: ["slowCycleS", 5],
            WallboxMaxStep_A: ["wallboxMaxStepA", 6],
            WallboxCombinedMaxStep_A: ["wallboxCombinedMaxStepA", 1],
            WallboxStartReserve_W: ["wallboxStartReserveW", 300],
            WallboxStartDelay_s: ["wallboxStartDelayS", 30],
            WallboxMinimumRunTime_s: ["wallboxMinimumRunTimeS", 120],
            WallboxStopDelay_s: ["wallboxStopDelayS", 120],
            WallboxRestartHandoffSettle_s: ["wallboxRestartHandoffSettleS", 10],
            WallboxMeasurementMaxAge_s: ["wallboxMeasurementMaxAgeS", 30],
            WallboxResponseSettleTimeout_s: ["wallboxResponseSettleTimeoutS", 45],
            WallboxResponseCurrentTolerance_A: ["wallboxResponseCurrentToleranceA", 1.5],
            PhaseSwitchTransition_s: ["phaseSwitchTransitionS", 90],
            DynamicEnergyPriceEnabled: ["dynamicEnergyPrice", false],
            DynamicGridFeeEnabled: ["dynamicGridFee", false],
            FixedEnergyComponent_ct_kWh: ["fixedEnergyCt", 22.85],
            FixedTotalPrice_ct_kWh: ["fixedTotalPriceCt", 0],
            ReferenceGridFee_ct_kWh: ["referenceGridFeeCt", 7.19],
            FixedGridFee_ct_kWh: ["fixedGridFeeCt", 6.04],
            DynamicEnergyAdders_ct_kWh: ["dynamicEnergyAddersCt", 9.301]
        };
        for (const [stateName, [nativeName, fallback]] of Object.entries(settings)) {
            const configured = this.config[nativeName];
            const value = configured === undefined || configured === null ? fallback : configured;
            await this.queueCompatState(`${this.namespace}.Config.${stateName}`, fallback, {
                type: typeof fallback, role: typeof fallback === "boolean" ? "switch.enable" : "value",
                write: true
            });
            this.setCompatState(`${this.namespace}.Config.${stateName}`, value, true);
        }
        const controls = {
            Enabled: ["controlEnabled", true],
            TargetGridPower_W: ["targetGridPowerW", -100],
            Deadband_W: ["deadbandW", 100]
        };
        for (const [stateName, [nativeName, fallback]] of Object.entries(controls)) {
            const configured = this.config[nativeName];
            this.setCompatState(`${this.namespace}.Control.${stateName}`,
                configured === undefined || configured === null ? fallback : configured, true);
        }
        const gates = {
            "System.RealOutputsEnabled": ["globalWriteEnabled", false],
            "Control.MultiWallboxAlphaArmed": ["multiWallboxAlphaArmed", false],
            "Control.CombinedProductionArmed": ["combinedProductionArmed", false],
            "Devices.MyPV_DHW.Present": ["dhwPresent", true],
            "Devices.MyPV_DHW.ControlEnabled": ["dhwControlEnabled", false],
            "Devices.MyPV_Heating.Present": ["heatingPresent", false],
            "Devices.MyPV_Heating.ControlEnabled": ["heatingControlEnabled", false],
            "Devices.Battery.Present": ["batteryPresent", false],
            "Devices.Battery.ControlEnabled": ["batteryControlEnabled", false],
            "Devices.HeatPump.Present": ["heatPumpPresent", false],
            "Devices.HeatPump.ControlEnabled": ["heatPumpControlEnabled", false]
        };
        for (const [relativeId, [nativeName, fallback]] of Object.entries(gates)) {
            const value = Boolean(this.config[nativeName] ?? fallback);
            await this.queueCompatState(`${this.namespace}.${relativeId}`, fallback,
                {type: "boolean", role: "indicator"});
            this.setCompatState(`${this.namespace}.${relativeId}`, value, true);
        }
    }

    async persistSimpleRoomMigration() {
        if (this.unloading) return;
        const patch = simpleMigration(this.config);
        if (!patch || !centralTopology({...this.config, ...patch}, this.namespace).valid) return;
        try {
            const id = `system.adapter.${this.namespace}`;
            const current = await this.getForeignObjectAsync(id);
            if (this.unloading || JSON.stringify(simpleMigration(current?.native || {})) !== JSON.stringify(patch)) return;
            await this.extendForeignObjectAsync(id, {native: patch});
            this.log.info("Central room entry migrated; existing advanced rows and control permissions unchanged");
        } catch (error) {
            this.log.warn(`Room entry migration not saved: ${error.message}`);
        }
    }

    migrateGridTarget() {
        const previous = this.getCachedState(`${this.namespace}.System.Version`)?.val;
        const target = migratedGridTarget(previous, this.config.targetGridPowerW);
        if (target === null) return;
        this.config.targetGridPowerW = target;
        this.gridTargetMigrationPending = true;
    }

    async persistGridTargetMigration() {
        if (!this.gridTargetMigrationPending || this.unloading) return;
        // Persist only after ownership recovery/output initialization. Saving
        // native settings can restart the adapter; a failure remains visible.
        try {
            await this.extendForeignObjectAsync(`system.adapter.${this.namespace}`,
                {native: {targetGridPowerW: 50}});
            this.gridTargetMigrationPending = false;
            this.log.info('NVP target migrated from 0 W to 50 W import (alpha.130)');
        } catch (error) {
            this.log.warn(`NVP target is 50 W for this run; saving failed: ${error.message}. Set targetGridPowerW to 50 W in Admin.`);
        }
    }

    async migrateBatteryCadence() {
        // #58 changes the old two-second default to one second. Persist the
        // native value as well so Admin and runtime agree after an update.
        // Only recognized older installations are migrated; later deliberate
        // changes (including 2 s) and custom slower intervals remain intact.
        const previous = String(this.getCachedState(`${this.namespace}.System.Version`)?.val || '');
        const oldAlpha = /^0\.17\.0-alpha\.(\d+)$/.exec(previous);
        if (!oldAlpha || Number(oldAlpha[1]) > 19 || Number(this.config.batteryCycleS) !== 2) return;
        this.config.batteryCycleS = 1;
        this.batteryCadenceMigrationPending = true;
    }

    async persistBatteryCadenceMigration() {
        if (!this.batteryCadenceMigrationPending || this.unloading) return;
        // Saving our own native config may restart this adapter. Do it only
        // after ownership recovery and output cleanup have been initialized.
        // Optional settings persistence must not prevent that safety setup.
        try {
            await this.extendForeignObjectAsync(`system.adapter.${this.namespace}`, {native: {batteryCycleS: 1}});
            this.batteryCadenceMigrationPending = false;
            this.log.info('Battery control cycle migrated from 2 s to 1 s (#58); output releases unchanged');
        } catch (error) {
            this.log.warn(`Battery runs at 1 s; saving the Admin cycle failed: ${error.message}. Set Battery control cycle to 1 s in Admin.`);
        }
    }

    ownRelative(id) {
        return id === this.namespace ? "" : id.startsWith(`${this.namespace}.`)
            ? id.slice(this.namespace.length + 1) : null;
    }

    acceptInputState(id, state, via = 'stateChange', readRevision = null) {
        this.inputStates.cache = this.stateCache;
        return this.inputStates.accept(id, state, via, readRevision,
            via === 'stateChange' && this.ownRelative(id) !== null && state?.ack === false);
    }

    getCachedStateReceipt(id) {
        return this.inputStates.getReceipt(id);
    }

    getCachedState(id) {
        return this.stateCache.get(id) || null;
    }

    async createCompatState(id, initialValue, common = {}) {
        const relative = this.ownRelative(id);
        if (relative === null) return;
        const cachedBeforeCreate = this.stateCache.get(id);
        try {
            await createOwnObject(this, relative, {
                type: "state",
                common: {
                    name: common.name || relative,
                    type: common.type || typeof initialValue,
                    role: common.role || "state",
                    read: common.read !== false,
                    write: common.write === true,
                    ...(common.unit ? {unit: common.unit} : {})
                },
                native: {}
            }, {localizeName: true});
            this.knownObjects.add(id);
            const readRevision = this.inputStates.beginRead();
            const existing = await this.getStateAsync(relative);
            if (!existing) {
                await this.setStateAsync(relative, initialValue, true);
                if (this.stateCache.get(id) === cachedBeforeCreate)
                    this.stateCache.set(id, {val: initialValue, ack: true, ts: Date.now()});
            } else {
                // Do not overwrite a newer initialization/configuration write
                // with a persisted value returned by the asynchronous read.
                if (this.stateCache.get(id) === cachedBeforeCreate)
                    this.acceptInputState(id, existing, 'own-initial-read', readRevision);
            }
        } catch (error) {
            this.log.warn(`Cannot create ${id}: ${error.message}`);
        }
    }

    queueCompatState(id, initialValue, common = {}) {
        if (!this.objectPromises.has(id)) {
            const pending = this.createCompatState(id, initialValue, common)
                .finally(() => this.objectPromises.delete(id));
            this.objectPromises.set(id, pending);
        }
        return this.objectPromises.get(id);
    }

    setCompatState(id, value, ack = true) {
        const previous = this.stateCache.get(id);
        const relative = this.ownRelative(id);
        if (ack === true && previous?.ack === true && !previous.q && previous.val === value
            && !this.failedOwnWrites.has(id) && isWallboxDisplayStatus(relative))
            return this.pendingOwnWrites.get(id) || Promise.resolve();
        const now = Math.max(Date.now(), Number(previous?.ts || 0) + 1);
        const published = {val: value, ack: Boolean(ack), q: 0, ts: now,
            lc: previous?.val === value ? previous.lc ?? previous.ts ?? now : now};
        this.stateCache.set(id, published);
        const ready = this.objectPromises.get(id) || Promise.resolve();
        const previousWrite = this.pendingOwnWrites.get(id) || Promise.resolve();
        const promise = isDisplaySeries(relative, ack)
            ? this.displayWriter.enqueue(id, published)
            : relative === null ? Promise.resolve()
            : Promise.all([ready, previousWrite.catch(() => {})]).then(() =>
                // Keep the decision timestamp on the database echo, which can
                // arrive AFTER the write promise resolves and a newer decision.
                this.setStateAsync(relative, published));
        this.pendingOwnWrites.set(id, promise);
        // A coalesced display burst shares one drain promise; attaching handlers
        // on every update would itself retain an unbounded callback queue.
        if (this.pendingOwnWrites.get(id) !== previousWrite) {
            void promise.then(() => this.failedOwnWrites.delete(id), () => this.failedOwnWrites.add(id));
            void promise.finally(() => {
                if (this.pendingOwnWrites.get(id) === promise) this.pendingOwnWrites.delete(id);
            }).catch(() => {});
            void promise.catch(error => {
                if (relative !== null && relative.startsWith('Debug.')) this.warnDebug(error);
                else this.log.warn(`Cannot write ${id}: ${error.message}`);
            });
        }
        if (relative !== null && !relative.startsWith('Debug.'))
            this.runDebug('capture', id, published, previous);
        if (relative !== null && !relative.startsWith('Debug.'))
            this.runShadow('captureProduction', id, published, previous);
        return promise;
    }

    async flushOwnWrites() {
        // Optional diagnostic persistence must not fail a startup, handoff or
        // safety stop. Debug writes still use the normal per-state echo ordering.
        await Promise.all([...this.pendingOwnWrites.entries()]
            .filter(([id]) => !id.startsWith(`${this.namespace}.Debug.`))
            .map(([, promise]) => promise));
    }

    async flushDebugWrites() {
        const pendingWrites = () => [
            ...[...this.pendingOwnWrites.entries()]
                .filter(([id]) => id.startsWith(`${this.namespace}.Debug.`))
                .map(([, promise]) => promise),
            ...(this.debugRecorder?.writing?.values() || [])
        ];
        if (!pendingWrites().length) return;
        let timeout;
        let expired = false;
        const drain = async () => {
            while (!expired) {
                // A completed recorder write can schedule its one coalesced
                // replacement. Include that final snapshot in the same bound.
                const pending = pendingWrites();
                if (!pending.length) return;
                await Promise.allSettled(pending);
                await Promise.resolve();
            }
        };
        try {
            await Promise.race([drain(),
                new Promise(resolve => { timeout = shutdownTimers.setTimeout(resolve, 250); })]);
        } finally {
            expired = true;
            shutdownTimers.clearTimeout(timeout);
        }
    }

    writeForeignStateGuarded(id, value, onComplete) {
        if (!id || !this.allowedForeignWriteIds.has(id)) {
            this.log.error(`Blocked unconfigured foreign write to ${id || '<empty>'}`);
            return false;
        }
        if (typeof value !== 'number' || !Number.isFinite(value)) return false;
        const nonzero = value !== 0;
        const topology = this.config.batteryDispatchMode === 'sunenergy-heads'
            ? sunEnergyHeads.readTopology(this.config) : null;
        const head = topology?.valid ? topology.heads.find(candidate => candidate.setpointId === id) : null;
        const legacyBatteryId = String(this.config.batterySetpointId || '').trim();
        if (nonzero && id === legacyBatteryId
            && !['single-head', 'single', 'sunenergy-heads'].includes(this.config.batteryDispatchMode || 'single-head')) return false;
        // The allowlist also contains formerly owned heads for safe zeros. A
        // changed topology must never turn an old GS into an unguarded generic
        // positive-watt output while metadata is being refreshed.
        if (nonzero && SUN_SETPOINT.test(id) && !head
            && (this.config.batteryDispatchMode === 'sunenergy-heads' || id !== legacyBatteryId)) return false;
        const device = head || id === String(this.config.batterySetpointId || '').trim() ? 'Battery'
            : id === String(this.config.heatingSetpointId || '').trim() ? 'MyPV_Heating'
                : id === String(this.config.dhwSetpointId || '').trim() ? 'MyPV_DHW' : null;
        if (value < 0 && device !== 'Battery') return false;
        if (nonzero && this.zeroOnlyForeignWriteIds.has(id)) return false;
        if (nonzero && (this.unloading || this.config.globalWriteEnabled !== true
            || this.getCachedState(`${this.namespace}.System.RealOutputsEnabled`)?.val !== true))
            return false;
        // A periodic identical heater refresh must not create two outstanding
        // write-only commands merely because the Modbus reset trails the DB
        // callback. Keep the original proof pending; no new command/receipt or
        // transport event is manufactured. A changed value (especially zero),
        // an ambiguous source or a >15-s delay still follows the normal path.
        const refresh = !this.foreignWriteQueues.has(id)
            ? this.heaterWriteProof.pendingRefresh(id, value, this.getCachedState(id)) : null;
        if (refresh) {
            void Promise.resolve().then(() => onComplete?.(null, refresh))
                .catch(error => this.log.warn(`Output callback failed: ${error.message}`));
            return refresh;
        }
        const ownershipIds = head ? [`${this.namespace}.Devices.Battery.OutputOwned`,
            `${this.namespace}.Devices.Battery.HeadOwnership_JSON`,
            `${this.namespace}.Devices.Battery.Heads.${head.index}.OutputOwned`,
            `${this.namespace}.Devices.Battery.Heads.${head.index}.OutputSetpointId`]
            : device ? ['OutputOwned', 'OutputSetpointId']
            .map(key => `${this.namespace}.Devices.${device}.${key}`) : [];
        const reservationKeys = device === 'Battery'
            ? ['OutputReservedCharge_W', 'OutputUnobservedCommand_W', 'OutputUnobservedCommandSince']
            : ['OutputReservedPower_W', 'OutputReservedPhase1_W', 'OutputReservedPhase2_W',
                'OutputReservedPhase3_W', 'OutputReservationState_JSON', 'OutputReservationPending'];
        const durableIds = device ? [...ownershipIds, ...reservationKeys.map(key =>
            `${this.namespace}.Devices.${device}.${key}`)] : [];
        if (head) {
            // Every peer's high-water reservation is part of the same physical
            // battery budget. Wait for the whole plan, never merely this head.
            for (const peer of topology.heads) {
                for (const key of ['OutputOwned', 'OutputSetpointId', 'OutputCommandInternal_W',
                    'OutputReservedCharge_W', 'OutputUnobservedCommand_W', 'OutputUnobservedCommandSince'])
                    durableIds.push(`${this.namespace}.Devices.Battery.Heads.${peer.index}.${key}`);
            }
        }
        // Capture these promises now: a rejected durable ownership claim must
        // not disappear from pendingOwnWrites before a queued GS write runs.
        const ownershipWrites = nonzero ? durableIds.map(key => this.pendingOwnWrites.get(key)).filter(Boolean) : [];
        const generation = (this.foreignWriteGeneration.get(id) || 0) + 1;
        this.foreignWriteGeneration.set(id, generation);
        const previousWrite = this.foreignWriteQueues.get(id) || Promise.resolve();
        let dispatchStarted = false;
        const promise = previousWrite.catch(() => {}).then(async () => {
            if (nonzero && device) {
                await Promise.all(ownershipWrites);
                if (head) {
                    // A newer peer plan can be published while this command is
                    // queued. Its current high-water reservation must also be
                    // durable before an unchanged local command may run.
                    let pending;
                    do {
                        pending = durableIds.map(key => this.pendingOwnWrites.get(key)).filter(Boolean);
                        await Promise.all(pending);
                    } while (durableIds.some(key => this.pendingOwnWrites.has(key)
                        && !pending.includes(this.pendingOwnWrites.get(key))));
                }
                if (durableIds.some(key => this.failedOwnWrites.has(key)))
                    throw new Error('Ausgangsbesitz/Leistungsreserve nach Datenbankfehler noch nicht dauerhaft bestaetigt');
                if (head) {
                    const ownership = batteryHeadOwnership(this);
                    if (this.getCachedState(ownershipIds[0])?.val !== true
                        || !ownership.some(candidate => candidate.owned === true
                            && candidate.index === head.index && candidate.setpointId === id)
                        || this.getCachedState(ownershipIds[2])?.val !== true
                        || this.getCachedState(ownershipIds[3])?.val !== id)
                        throw new Error('Speicherkopf-Besitz und Ziel muessen vor dem Stellbefehl dokumentiert sein');
                } else if (this.getCachedState(ownershipIds[0])?.val !== true
                    || this.getCachedState(ownershipIds[1])?.val !== id)
                    throw new Error('Ausgangsbesitz und Ziel muessen vor dem Stellbefehl dokumentiert sein');
            }
            // Recheck after queued work, immediately before the actual write.
            if (nonzero && this.unloading)
                throw new QueuedOutputCancelledOnUnload('Schreibfreigabe vor Ausgabe entzogen');
            if (nonzero && (this.config.globalWriteEnabled !== true
                || this.getCachedState(`${this.namespace}.System.RealOutputsEnabled`)?.val !== true))
                throw new Error('Schreibfreigabe vor Ausgabe entzogen');
            // A lower safety budget supersedes an old queued increase just as
            // a stop does. Already in-flight writes cannot be withdrawn, but
            // obsolete queued positive commands must never reach the actuator.
            // Zero commands always retain their place, even before a new start.
            if (nonzero && generation < this.foreignWriteGeneration.get(id))
                throw new Error('Stellbefehl durch neueren Sollwert ueberholt');
            if (nonzero && this.zeroOnlyForeignWriteIds.has(id))
                throw new Error('Frueherer Ausgang nur fuer sichere Null freigegeben');
            if (nonzero && head) {
                const current = this.config.batteryDispatchMode === 'sunenergy-heads'
                    ? sunEnergyHeads.readTopology(this.config) : null;
                if (!current?.valid || current.instance !== topology.instance || current.count !== topology.count
                    || !current.heads.some(candidate => candidate.index === head.index && candidate.setpointId === id))
                    throw new Error('Speicherkopf-Zuordnung vor Ausgabe geaendert');
            }
            if (nonzero && id === String(this.config.dhwSetpointId || '').trim()
                && (this.config.dhwControlEnabled !== true || this.config.dhwPresent === false
                    || ['Present', 'ControlEnabled', 'Release'].some(key =>
                        this.getCachedState(`${this.namespace}.Devices.MyPV_DHW.${key}`)?.val !== true)))
                throw new Error('EHZ-Freigabe vor Ausgabe entzogen');
            if (nonzero && device) {
                const nativePrefix = device === 'Battery' ? 'battery' : device === 'MyPV_DHW' ? 'dhw' : 'heating';
                const base = `${this.namespace}.Devices.${device}`;
                if (this.config[`${nativePrefix}Present`] !== true
                    || this.config[`${nativePrefix}ControlEnabled`] !== true
                    || (device !== 'MyPV_DHW' && this.config[`${nativePrefix}ProductionArmed`] !== true)
                    || ['Present', 'ControlEnabled', 'DriverReady'].some(key => this.getCachedState(`${base}.${key}`)?.val !== true))
                    throw new Error(`${device}: Ausgabefreigabe vor Stellbefehl entzogen`);
                if (head) {
                    if (!this.engineContext)
                        throw new Error('Speicherkopf-Ausgabe ohne vollstaendige Reglerpruefung gesperrt');
                    const check = this.runEngine(`batteryHeadsQueuedCheck(${JSON.stringify(id)}, ${value})`);
                    if (!check?.allowed)
                        throw Object.assign(new Error(check?.reason || 'Speicherkopf-/Gesamtgrenzen vor Ausgabe nicht bestaetigt'),
                            {code: check?.code});
                } else if (this.engineContext && device === 'Battery') {
                    const state = this.runEngine('batteryRegulationState()');
                    if (!state.eligible || (value < 0 ? !state.canCharge : !state.canDischarge))
                        throw Object.assign(new Error(`Speicher vor Ausgabe gesperrt: ${state.reason}`),
                            {code: state.eligible && (value > 0 && state.forecastReserve || value < 0 && state.operatingWindow) ? 'BATTERY_LIVE_REPLAN' : undefined});
                    // GS uses the opposite sign to the internal allocation.
                    // A limit can shrink while a previously valid command is
                    // queued, without changing its release or direction.
                    const maximumW = value < 0 ? state.maxChargeW : state.maxDischargeW;
                    if (!Number.isFinite(maximumW) || maximumW < 0 || Math.abs(value) > maximumW)
                        throw new Error('Speicher-Leistungsgrenze vor Ausgabe reduziert/ungueltig');
                }
                if (device === 'MyPV_Heating') {
                    const thermal = this.engineContext ? this.runEngine('evaluateHeatingSimulation()') : null;
                    if (this.getCachedState(`${this.namespace}.Config.HeatingInhibit`)?.val === true
                        || this.getCachedState(`${base}.Release`)?.val !== true
                        || (thermal && !thermal.release))
                        throw new Error('Heizpuffer-Freigabe/Kuehlsperre vor Ausgabe geaendert');
                    if (thermal && (!Number.isFinite(thermal.thermalCapW)
                        || thermal.thermalCapW < 0 || value > thermal.thermalCapW))
                        throw new Error('Heizpuffer-Leistungsgrenze vor Ausgabe reduziert/ungueltig');
                }
                if (this.engineContext && !head) {
                    let electrical = this.runEngine(`checkQueuedElectricalOutput(${JSON.stringify(device)}, ${value})`);
                    if (!electrical?.allowed && device === 'MyPV_DHW'
                        && electrical?.code === 'DHW_BUDGET_SUPERSEDED'
                        && Number.isFinite(electrical.replacementW)
                        && electrical.replacementW > 0 && electrical.replacementW < value) {
                        const replacementW = electrical.replacementW;
                        electrical = this.runEngine(`checkQueuedElectricalOutput(${JSON.stringify(device)}, ${replacementW})`);
                        if (electrical?.allowed) value = replacementW;
                    }
                    if (!electrical?.allowed)
                        throw Object.assign(new Error(electrical?.reason || 'Elektrische Grenze vor Ausgabe nicht bestaetigt'),
                            {code: electrical?.code});
                }
            }
            dispatchStarted = true;
            return this.writeRecordedForeignState(id, value);
        });
        this.foreignWriteQueues.set(id, promise);
        this.pendingForeignWrites.add(promise);
        void promise.then(() => onComplete?.(null, {value}), error => {
            const replanBattery = !dispatchStarted
                && ['BATTERY_CHARGE_REPLAN', 'BATTERY_DISCHARGE_REPLAN', 'BATTERY_LIVE_REPLAN'].includes(error.code);
            if (!dispatchStarted && error instanceof QueuedOutputCancelledOnUnload)
                this.log.info(`Discarded queued nonzero production output ${id} on unload before dispatch`);
            else if (replanBattery) this.log.debug(`Deferred production output ${id}: ${outputLogMessage(error)}`);
            else this.log.error(`Cannot write production output ${id}${nonzero ? '' : ' (zero/stop command)'}: ${outputLogMessage(error)}`);
            onComplete?.(error, device === 'Battery' && nonzero && !dispatchStarted ? {notDispatched: true} : undefined);
        }).catch(error => this.log.warn(`Output callback failed: ${error.message}`))
            .finally(() => {
                this.pendingForeignWrites.delete(promise);
                if (this.foreignWriteQueues.get(id) === promise) this.foreignWriteQueues.delete(id);
            });
        return true;
    }

    registerListener(options, callback) {
        const ids = Array.isArray(options?.id) ? options.id : [options?.id].filter(Boolean);
        this.listeners.push({ids: new Set(ids), change: options?.change || "any", callback});
        for (const id of ids) void this.subscribeForeignStatesAsync(id).catch(error =>
            this.log.warn(`Cannot subscribe to ${id}: ${error.message}`));
        return {ids};
    }

    registerSchedule(expression, callback) {
        const job = schedule.scheduleJob(expression, () => {
            if (!this.unloading) callback();
        });
        if (job) this.jobs.push(job);
        return job;
    }

    compatSendTo(instance, command, message, callback) {
        const send = () => this.sendTo(instance, command, message, response => {
            if (!this.unloading && typeof callback === "function") callback(response);
        });
        const pending = command === "enableHistory" && message?.id
            ? this.objectPromises.get(message.id) : null;
        if (pending) {
            void pending.then(send).catch(error =>
                this.log.warn(`Cannot enable history for ${message.id}: ${error.message}`));
        } else {
            send();
        }
    }

    scheduleEngineTimeout(callback, delay, ...args) {
        const timer = this.runtimeTimers.setTimeout(() => {
            this.timers.delete(timer);
            if (!this.unloading) callback(...args);
        }, delay);
        this.timers.add(timer);
        return timer;
    }

    async startEngine() {
        const mapping = this.readMapping();
        const adapter = this;
        // Unit metadata is read only; never silently rewrite the configured unit.
        this.bhkwSourceUnits = new Map();
        for (const id of [mapping.DP_BHKW_POWER, mapping.DP_BHKW_ENERGY].filter(Boolean)) {
            try {
                const object = await this.getForeignObjectAsync(id);
                this.bhkwSourceUnits.set(id, object?.common?.unit ?? null);
            } catch { this.bhkwSourceUnits.set(id, null); }
        }
        const sandbox = {
            console,
            Date,
            JSON,
            Math,
            Number,
            String,
            Boolean,
            nativeConfig: Object.freeze({...this.config}),
            gridMeasurement: this.gridMeasurement,
            Array,
            Object,
            Map,
            Set,
            Promise,
            gridConstraints,
            heatPumpTelemetryParser,
            normalizeWallboxPowerKW,
            batteryTemperatureReserve, batteryOperatingWindow,
            sunEnergyHeads,
            Infinity,
            NaN,
            parseInt,
            parseFloat,
            isNaN,
            getState(id) { return adapter.getCachedState(id); },
            existsState(id) { return adapter.knownObjects.has(id) || adapter.stateCache.has(id); },
            getSourceUnit(id) { return adapter.bhkwSourceUnits?.get(id) ?? null; },
            getHeaterWriteOnlyZeroProof(id) {
                return adapter.foreignWriteQueues.has(id) ? null
                    : adapter.heaterWriteProof.zeroProof(id, adapter.getCachedState(id));
            },
            getHeaterWriteOnlyZeroStatus(id) {
                const status = adapter.heaterWriteProof.zeroStatus(id, adapter.getCachedState(id));
                return adapter.foreignWriteQueues.has(id) && status.status !== 'blocked'
                    ? {...status, status: 'pending', reason: 'output-queue-pending'} : status;
            },
            loadComparisonAllowed() { return !adapter.unloading; },
            readApplianceHistory() {
                return historyCorrections(adapter.config.devicePrograms, adapter.stateCache, adapter.namespace, Date.now());
            },
            readHistoryCache() {
                return readHistoryCache(utils.getAbsoluteInstanceDataDir(adapter));
            },
            writeHistoryCache(snapshot) {
                const previous = adapter.historyCacheWrite || Promise.resolve();
                adapter.historyCacheWrite = previous.catch(() => {}).then(() => {
                    if (!adapter.unloading)
                        return writeHistoryCache(utils.getAbsoluteInstanceDataDir(adapter), snapshot);
                });
                return adapter.historyCacheWrite;
            },
            async historyBackendRevision(instance) {
                const object = await adapter.getForeignObjectAsync(`system.adapter.${instance}`);
                return object?.ts ?? null;
            },
            async historySourceEnabled(id, instance) {
                const object = await adapter.getForeignObjectAsync(id);
                return object?.type === 'state' && object.common?.custom?.[instance]?.enabled === true;
            },
            async historySourceSettings(id, instance) {
                const object = await adapter.getForeignObjectAsync(id);
                const settings = object?.common?.custom?.[instance];
                return {enabled: object?.type === 'state' && settings?.enabled === true,
                    changesRelogInterval: settings?.changesRelogInterval};
            },
            async historyBackendReady(instance) {
                const ids = [`system.adapter.${instance}.alive`];
                if (/^sql\.\d+$/.test(instance)) ids.push(`${instance}.info.connection`);
                const states = await Promise.all(ids.map(id => adapter.getForeignStateAsync(id)));
                return states.every(state => state?.val === true && state.ack === true && !state.q);
            },
            historyRetryAllowed() {
                return !adapter.decisionRecordJournal?.health().sqlVerificationPending
                    && !adapter.sqlVerificationRecovery?.busy;
            },
            createState(id, value, common) { void adapter.queueCompatState(id, value, common); },
            setState(id, value, ack) { adapter.setCompatState(id, value, ack); },
            writeForeignState(id, value, onComplete) {
                return adapter.writeForeignStateGuarded(id, value, onComplete);
            },
            updateWallboxProductionOutput() { void adapter.wallboxOutput.tick().catch(error => adapter.warnDebug(error)); },
            sendTo(instance, command, message, callback) {
                adapter.compatSendTo(instance, command, message, callback);
            },
            schedule(expression, callback) { return adapter.registerSchedule(expression, callback); },
            on(options, callback) { return adapter.registerListener(options, callback); },
            log(message, level = "info") {
                const fn = typeof adapter.log[level] === "function" ? level : "info";
                adapter.log[fn](String(message));
            },
            setTimeout: this.scheduleEngineTimeout.bind(this),
            clearTimeout(timer) {
                adapter.runtimeTimers.clearTimeout(timer);
                adapter.timers.delete(timer);
            }
        };
        this.engineContext = createEngineContext(this.namespace, mapping, sandbox);
    }

    runEngine(source) {
        return vm.runInContext(source, this.engineContext);
    }

    async onMessage(message) {
        if (message?.callback && message.command === 'heatPumpShareSummary') {
            this.sendTo(message.from, message.command, shareSummaryText(message.message), message.callback);
            return;
        }
        if (message?.callback && message.command === 'thermalRoomOptions') {
            this.sendTo(message.from, message.command, roomOptions(this.config), message.callback);
            return;
        }
        if (!message?.callback || !['phaseTest', 'cancelPhaseTest'].includes(message.command)) return;
        let response;
        let started = false;
        try {
            if (!this.engineContext || this.unloading) throw new Error("Adapter ist noch nicht bereit");
            if (message.command === 'cancelPhaseTest') {
                this.runEngine('cancelPhaseTest()');
                response = {result: 'Ruecknahme des Phasentests angefordert'};
            } else {
                if (this.phaseTestBusy) throw new Error('Ein Phasentest oder dessen Speicherung laeuft bereits');
                const request = message.message || {};
                const args = {kind: request.kind, index: request.index};
                const start = this.runEngine(`beginPhaseTest(${JSON.stringify(args)})`);
                if (start.error) throw new Error(start.error);
                this.phaseTestBusy = true;
                started = true;
                await this.flushOwnWrites();
                const deadline = Date.now() + 110000;
                let report;
                do {
                    if (this.unloading) throw new Error('Phasentest durch Adapter-Neustart unterbrochen');
                    report = this.runEngine('phaseTest');
                    if (['complete', 'failed'].includes(report?.stage)) break;
                    await new Promise(resolve => this.runtimeTimers.setTimeout(resolve, 500));
                } while (Date.now() < deadline);
                if (report?.stage !== 'complete') {
                    this.runEngine('cancelPhaseTest("Ruecknahme nach fehlgeschlagenem Phasentest")');
                    throw new Error(report?.status || 'Phasentest beendet; Ruecknahme noch offen');
                }
                const field = report.kind === 'battery' ? `batteryHead${report.index}GridPhase`
                    : `wb${report.index}SinglePhaseGridPhase`;
                const instanceId = `system.adapter.${this.namespace}`;
                const current = await this.getForeignObjectAsync(instanceId);
                if (this.unloading || !current?.native) throw new Error('Konfiguration nicht mehr verfuegbar');
                const same = [field, 'globalWriteEnabled', 'controlEnabled', 'batteryControlEnabled',
                    'batteryDispatchMode', 'batterySunEnergyInstance', 'batteryHeadCount',
                    'haL1ImportPowerId', 'haL2ImportPowerId', 'haL3ImportPowerId',
                    'haL1ExportPowerId', 'haL2ExportPowerId', 'haL3ExportPowerId',
                    ...[0, 1, 2].flatMap(wb => [`wb${wb}L1CurrentId`, `wb${wb}L2CurrentId`,
                        `wb${wb}L3CurrentId`, `wb${wb}PowerId`])]
                    .every(key => current.native[key] === this.config[key]);
                if (!same) throw new Error('Anschlusskonfiguration waehrend des Tests geaendert; Ergebnis nicht uebernommen');
                await this.flushOwnWrites();
                await this.extendForeignObjectAsync(instanceId, {native: {[field]: report.phase}});
                this.config[field] = report.phase;
                response = {result: report.status, native: {...current.native, [field]: report.phase}};
            }
        } catch (error) {
            response = {error: String(error.message || error)};
        } finally {
            if (started) this.phaseTestBusy = false;
        }
        this.sendTo(message.from, message.command, response, message.callback);
    }

    onStateChange(id, state) {
        // A delayed foreign command still matters for ownership, even if a
        // newer driver acknowledgement has already replaced it in the cache.
        if (state?.ack === false && state.from !== `system.adapter.${this.namespace}` && SUN_SETPOINT.test(id)) {
            this.engineContext?.observeForeignBatteryHeadGsWrite?.(id);
            this.runShadow('captureForeignBatteryHeadGsWrite', id);
        }
        const previous = this.stateCache.get(id);
        if (this.ownRelative(id) !== null && state && previous && state.ack === true
            && (Number(state.ts) < Number(previous.ts)
                || (this.pendingOwnWrites.has(id) && state.val !== previous.val))) return;
        if (!this.acceptInputState(id, state)) return;
        this.heaterWriteProof.observe(id, state);
        if (this.unloading) {
            this.runShadow('captureProduction', id, state, previous);
            return;
        }
        if (this.runShadow('handleCommand', id, state)) return;
        if (this.runDebug('handleCommand', id, state)) return;
        this.runDebug('capture', id, state, previous);
        this.runShadow('captureProduction', id, state, previous);
        for (const listener of this.listeners) {
            if (!listener.ids.has(id) || !state) continue;
            const changed = !previous || previous.val !== state.val;
            if (listener.change === "ne" && !changed) continue;
            try {
                listener.callback({id, state, oldState: previous});
            } catch (error) {
                this.log.warn(`Observer listener failed for ${id}: ${error.message}`);
            }
        }
    }

    onUnload(callback) {
        void this.prepareUnload().catch(error =>
            this.log.error(`Cannot prepare safe unload: ${error.message}`)).finally(callback);
    }

    async stopBatteryOnUnload(allowHandoff, instanceRead) {
        try {
            const hasPending = () => this.runEngine(
                "typeof batteryHasUnconfirmedWriteOnRestart === 'function' && batteryHasUnconfirmedWriteOnRestart()") === true;
            if (allowHandoff && this.config.batteryDispatchMode === 'sunenergy-heads') {
                // Only a normal restart with the same armed outputs may wait.
                // A changed configuration or disabled instance needs zero now.
                let timeout;
                const instance = await Promise.race([instanceRead,
                    new Promise(resolve => { timeout = shutdownTimers.setTimeout(resolve, 250); })])
                    .finally(() => shutdownTimers.clearTimeout(timeout));
                const next = instance?.native;
                if (instance?.common?.enabled === true && next && next.controlEnabled !== false
                    && ['globalWriteEnabled', 'batteryPresent', 'batteryControlEnabled', 'batteryProductionArmed']
                        .every(key => this.config[key] === true && next[key] === true)
                    && ['controlEnabled', 'dataPointMapJson', 'par14aAccountingMode',
                        'batteryDispatchMode', 'batterySunEnergyInstance', 'batteryHeadCount',
                        'batteryHead1MaxChargeW', 'batteryHead2MaxChargeW', 'batteryHead3MaxChargeW',
                        'batteryHead1MaxDischargeW', 'batteryHead2MaxDischargeW', 'batteryHead3MaxDischargeW']
                        .every(key => this.config[key] === next[key])) {
                    if (hasPending()) {
                        const deadline = Date.now() + 2500;
                        do {
                            await new Promise(resolve => shutdownTimers.setTimeout(resolve, 100));
                        } while (Date.now() < deadline && hasPending());
                    }
                    const unchangedSafety = Object.keys({...this.config, ...next})
                        .filter(key => /^(battery|houseConnection|par14a|grid|targetGrid|control)/.test(key))
                        .every(key => this.config[key] === next[key]);
                    if (unchangedSafety && this.runEngine("typeof prepareBatteryHeadsRestartHandoff === 'function' && prepareBatteryHeadsRestartHandoff()") === true) {
                        await this.flushOwnWrites();
                        this.log.info("Adapter restart/update: confirmed SunEnergy output remains active for takeover");
                        return;
                    }
                }
            }
        } catch (error) {
            this.log.warn(`Cannot check battery restart feedback: ${error.message}`);
        }
        try {
            this.runEngine("if (typeof stopBatteryOutput === 'function') stopBatteryOutput('Adapter wird beendet');");
            await Promise.allSettled([...this.pendingForeignWrites]);
        } catch (error) {
            this.log.error(`Cannot stop stopBatteryOutput on unload: ${error.message}`);
        }
    }

    async prepareUnload({allowHandoff = true} = {}) {
        if (this.phaseTestBusy && this.engineContext) {
            allowHandoff = false;
            this.runEngine('cancelPhaseTest("Phasentest durch Adapter-Neustart unterbrochen")');
        }
        if (typeof this.requireLog === "function") this.requireLog(false);
        this.runShadow('beginShutdown');
        this.unloading = true;
        this.operatorDiagnostics?.stop();
        this.decisionRecordDelivery?.stop();
        this.marketPrices?.stop();
        try { this.shadowHistory?.stop(); }
        catch (error) { this.warnDebug(error); }
        this.sourcePowerHistory?.stop();
        this.weatherForecastHistory?.stop();
        this.roomTemperatureHistory?.stop();
        this.thermalShadow?.stop();
        this.existingHeatingLearning?.stop();
        this.electricHeatingLearning?.stop();
        // Passive checkpoint starts independently of actuator stop queues.
        this.dailySummaryStop = this.dailySummary?.stop().catch(error => this.warnDebug(error));
        this.wallboxOutput.stopping = true;
        for (const job of this.jobs) job.cancel();
        for (const timer of this.timers) this.runtimeTimers.clearTimeout(timer);
        this.jobs = [];
        this.timers.clear();
        // Issue independent stops before waiting for any foreign channel.
        // Each actuator queue already orders its own final zero; a stalled
        // storage write must not defer a different heater's stop request.
        const readInstance = async () => {
            try {
                return await this.getForeignObjectAsync(`system.adapter.${this.namespace}`);
            } catch (error) {
                this.log.warn(`Cannot determine restart handoff: ${error.message}`);
                return null;
            }
        };
        const heatPumpStop = this.heatPumpOutput.stop();
        let instanceRead, batteryStop;
        if (this.engineContext) {
            for (const stop of ['stopDhwOutput', 'stopBatteryOutput', 'stopHeatingOutput', 'stopHeatPumpOutput']) {
                if (stop === 'stopBatteryOutput' && allowHandoff && this.config.batteryDispatchMode === 'sunenergy-heads') {
                    instanceRead = readInstance();
                    batteryStop = this.stopBatteryOnUnload(allowHandoff, instanceRead);
                    continue;
                }
                try {
                    this.runEngine(`if (typeof ${stop} === 'function') ${stop}('Adapter wird beendet');`);
                } catch (error) {
                    this.log.error(`Cannot stop ${stop} on unload: ${error.message}`);
                }
            }
        }
        if (this.outputInitialization) await this.outputInitialization.catch(error =>
            this.log.warn(`Output initialization interrupted: ${error.message}`));
        await this.wallboxOutput.waitForIdle();
        const instanceObject = await (instanceRead ?? readInstance());
        const preserveWallbox = allowHandoff && shouldPreserveWallboxOnUnload(this.config, instanceObject,
            this.wallboxOutput.hasActiveOwnedOutput(), this.wallboxOutput.devices
                .filter(d => d.owned).map(d => d.wb));
        const stops = [];
        let handoffPrepared = false;
        if (preserveWallbox) {
            try {
                const now = Date.now();
                await this.setCompatState(`${this.namespace}.Control.RestartHandoffSince`, now, true);
                await this.setCompatState(`${this.namespace}.Control.RestartHandoffActive`, true, true);
                handoffPrepared = true;
                this.log.info("Adapter restart/update: active EMS-owned wallbox remains on for checked takeover");
            } catch (error) {
                this.log.warn(`Restart handoff cannot be persisted; wallbox will stop: ${error.message}`);
            }
        }
        if (!handoffPrepared) {
            stops.push(this.wallboxOutput.stopAll());
            this.setCompatState(`${this.namespace}.Control.RestartHandoffActive`, false, true);
        }
        stops.push(heatPumpStop);
        if (batteryStop) stops.push(batteryStop);
        // Wait for all writes as before, but an intentionally cancelled queued
        // nonzero command is not a failed stop. The original rejected promise
        // and controller callback are unchanged; actual stop errors stay visible.
        stops.push(...[...this.pendingForeignWrites].map(promise => promise.catch(error => {
            if (!(error instanceof QueuedOutputCancelledOnUnload)) throw error;
        })));
        const results = await Promise.allSettled(stops);
        for (const result of results) if (result.status === "rejected")
            this.log.error(`Cannot stop output on unload: ${result.reason}`);
        // Real independent stops always precede diagnostic disk completion.
        await this.runShadow('finishRecording');
        await this.dailySummaryStop;
        if (this.decisionRecordDelivery?.stopAndDrain) {
            try {
                const drained = await this.decisionRecordDelivery.stopAndDrain(2000);
                if (!drained.settled || drained.fencePending)
                    this.log.warn('Recorder shutdown: SQL completion remains unknown; persistent verification fence retained, no storage confirmation');
            } catch (error) {this.warnDebug(error);}
        }
        if (this.decisionRecordJournal) {
            let timer;
            try {
                const closed = await Promise.race([this.decisionRecordJournal.close().then(() => true),
                    new Promise(resolve => {timer = shutdownTimers.setTimeout(() => resolve(false), 250);})]);
                if (!closed) this.warnDebug(new Error('Local journal closure still pending; no storage confirmation'));
            }
            catch (error) { this.warnDebug(error); }
            finally { shutdownTimers.clearTimeout(timer); }
        }
        // Passive final checkpoint includes a late callback observed while
        // draining; it never clears a fence or confirms an original record.
        if (this.decisionRecordDelivery?.queryFailures) {
            try {
                // A restart can interrupt the asynchronous shadow setup before
                // this checkpoint has an object. Never create an orphan state.
                const relative = 'Debug.Shadow.RecordSQLFailures_JSON';
                await createOwnObject(this, relative, {
                    type: 'state', common: {name: 'Neustartfester begrenzter SQL-Prueffehlerverlauf mit lokalen Phasen und spaeten Antworten; kein Speicher-/Recoverynachweis',
                        type: 'string', role: 'json', read: true, write: false}, native: {}
                }, {localizeName: true});
                await this.setCompatState(`${this.namespace}.${relative}`,
                    JSON.stringify(this.decisionRecordDelivery.queryFailures.report()), true);
            } catch (error) {this.warnDebug(error);}
        }
        await this.flushOwnWrites();
        this.runDebug('stop', handoffPrepared ? 'Adapter-Neustart mit gepruefter Wallbox-Uebergabe'
            : 'Adapter beendet; Ausgangsbereinigung abgeschlossen, Rueckmeldungen siehe Snapshot');
        await this.flushDebugWrites();
    }
}

if (require.main !== module) module.exports = options => new EmsOptimizer(options);
else new EmsOptimizer();
