'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const {createHash} = require('node:crypto');
const RecorderLossDiagnostics = require('./recorder-loss-diagnostics');
const {syncJournalPath} = require('./journal-location');
const {RESTART_AFTER_MS, RESTART_COOLDOWN_MS, sqlInstance} = require('./sql-restart-policy');

const FILE = /^(\d{16})\.(json|tmp)$/;
const SEGMENT = /^(\d{16})-(\d{16})\.(segment|segment-tmp|segment-tmp\.quarantined)$/;
const RETIRED = /^(\d{16})\.retired$/;
const COUNTERS = ['rejectedRecords', 'writeErrors', 'readErrors', 'sqlConfirmedRecords', 'expiredRecords', 'expiredUnconfirmedRecords'];
const digest = value => createHash('sha256').update(value).digest('hex');
const identity = record => JSON.stringify([record.recordSession, record.recordSequence]);
const integer = (value, name) => {
    if (!Number.isSafeInteger(value) || value < 1) throw new Error(`${name} must be a positive safe integer`);
    return value;
};

/** A bounded local durability journal, NOT an acknowledgement of SQL storage.
 * Records are immutable. Publication never deletes one. Independently verified
 * exact history matches permit cleanup. Unconfirmed originals never expire by age.
 * Compact checkpoint chains retire as
 * whole closed groups after every member is verified; the latest basis stays.
 * The caller controls bounded replay. SQL queries carry a durable outstanding
 * fence so an unknown backend completion cannot disappear on restart.
 * Accepted appends are serialized and close() drains them. A finite/full or
 * unavailable disk rejects explicitly; it cannot promise infinite retention.
 */
class DecisionRecordJournal {
    constructor({directory, maxBytes = 128 * 1024 * 1024, maxRecords = 65536,
        maxPendingRecords = 128, maxPendingBytes = 8 * 1024 * 1024,
        maxRecordBytes = 4 * 1024 * 1024,
        now = () => Date.now(), fileSystem = fs, segmentBatches = false} = {}) {
        if (typeof directory !== 'string' || !path.isAbsolute(directory))
            throw new Error('journal directory must be an absolute instance-data path');
        for (const [name, value] of Object.entries({maxBytes, maxRecords, maxPendingRecords, maxPendingBytes, maxRecordBytes}))
            integer(value, name);
        Object.assign(this, {directory, maxBytes, maxRecords, maxPendingRecords, maxPendingBytes, maxRecordBytes, now});
        this.fs = fileSystem;
        this.segmentBatches = segmentBatches === true; this.segments = new Map();
        this.entries = new Map(); this.identities = new Map();
        this.groups = new Map(); this.currentGroupId = null;
        this.confirmedRetainedRecords = 0;
        this.bytes = 0; this.fileCount = 0; this.nextOrdinal = 1;
        this.pendingRecords = 0; this.pendingBytes = 0;
        this.publishedRecords = 0;
        this.initialized = false; this.closed = false; this.closing = null;
        this.readTail = Promise.resolve(); this.readPins = new Set(); this.activeRead = null;
        this.tail = Promise.resolve(); this.operationQueue = []; this.operationRunning = false;
        this.appendTurns = 0; this.recorderBacklog = 0; this.retirementPending = false;
        this.healthPending = false; this.healthRevision = 0;
        this.queuedOperations = 0; this.activeOperation = null;
        this.lossDiagnostics = new RecorderLossDiagnostics();
        this.rejectedRecords = 0; this.writeErrors = 0; this.readErrors = 0;
        this.sqlConfirmedRecords = 0; this.recoveredRecords = 0; this.invalidFiles = 0;
        this.quarantinedEmptySegmentsThisStart = 0;
        this.lastEmptySegmentTemp = null;
        this.lastError = ''; this.capacityUncertain = false;
        this.expiredRecords = 0; this.expiredUnconfirmedRecords = 0; this.lastExpiry = null;
        this.oldestRetainedAt = null;
        this.sqlVerificationPending = false; this.sqlVerificationQuery = null;
        this.sqlVerificationUnknown = false;
        this.sqlRecoveryInspection = null;
        this.lastSqlAutoRestart = null;
    }

    health({details = true} = {}) {
        return {initialized: this.initialized, closed: this.closed, records: this.entries.size,
            oldestRetainedAt: this.oldestRetainedAt,
            oldestAgeMs: this.oldestRetainedAt === null ? null : Math.max(0, this.now() - this.oldestRetainedAt),
            maxAgeMs: null, retentionPolicy: 'confirmed-only; finite-capacity', expiredRecords: this.expiredRecords,
            expiredUnconfirmedRecords: this.expiredUnconfirmedRecords, lastExpiry: this.lastExpiry,
            bytes: this.bytes, maxBytes: this.maxBytes, maxRecords: this.maxRecords,
            pendingRecords: this.pendingRecords, pendingBytes: this.pendingBytes,
            recorderBacklog: this.recorderBacklog,
            ...(details ? {
                lastAppendBatch: this.lastAppendBatch ? structuredClone(this.lastAppendBatch) : null,
                lastReadBatch: this.lastReadBatch || null,
                ...(this.activeRead ? {activeRead: {...this.activeRead,
                    elapsedMs: Math.max(0, this.now() - this.activeRead.startedAt)}} : {}),
                queuedOperations: this.queuedOperations,
                activeOperation: this.activeOperation ? {...structuredClone(this.activeOperation),
                    elapsedMs: Math.max(0, this.now() - this.activeOperation.startedAt),
                    ...(this.activeOperation.phase ? {phaseElapsedMs:
                        Math.max(0, this.now() - this.activeOperation.phaseStartedAt)} : {})} : null,
                lossEpisodes: this.lossDiagnostics.snapshot()
            } : {}),
            publishedRecords: this.publishedRecords,
            confirmedRetainedRecords: this.confirmedRetainedRecords,
            unconfirmedRecords: this.entries.size - this.confirmedRetainedRecords,
            rejectedRecords: this.rejectedRecords, writeErrors: this.writeErrors, readErrors: this.readErrors,
            sqlConfirmedRecords: this.sqlConfirmedRecords, recoveredRecords: this.recoveredRecords,
            ...(this.lastEmptySegmentTemp && {quarantinedEmptySegmentsThisStart: this.quarantinedEmptySegmentsThisStart,
                lastEmptySegmentTemp: {...this.lastEmptySegmentTemp}}),
            invalidFiles: this.invalidFiles, integrityValid: this.invalidFiles === 0 && !this.capacityUncertain,
            capacityVerified: !this.capacityUncertain,
            sqlVerificationPending: this.sqlVerificationPending,
            sqlVerificationQuery: this.sqlVerificationQuery ? {...this.sqlVerificationQuery} : null,
            sqlVerificationUnknown: this.sqlVerificationUnknown,
            sqlRecoveryInspection: this.sqlRecoveryInspection ? {...this.sqlRecoveryInspection} : null,
            lastSqlAutoRestart: this.lastSqlAutoRestart ? {...this.lastSqlAutoRestart} : null,
            lastError: this.lastError, storageStatus: 'local_durable_sql_unconfirmed'};
    }

    _enqueue(operation, kind = 'maintenance') {
        const queuedAt = this.now();
        this.queuedOperations++;
        let resolve, reject;
        const result = new Promise((yes, no) => {resolve = yes; reject = no;});
        this.operationQueue.push({operation, kind, queuedAt, resolve, reject});
        if (!this.operationRunning) {
            this.operationRunning = true;
            this.tail = Promise.resolve().then(async () => {
                while (this.operationQueue.length) {
                    // Append order is immutable. At most four append turns may
                    // overtake the oldest other operation, so SQL fences/reads
                    // and health checkpoints cannot starve under a source burst.
                    const append = item => item.kind === 'append' || item.kind === 'append-batch';
                    const firstAppend = this.operationQueue.findIndex(append);
                    const firstOther = this.operationQueue.findIndex(item => !append(item));
                    const index = firstAppend >= 0 && (firstOther < 0 || this.appendTurns < 4)
                        ? firstAppend : firstOther;
                    const item = this.operationQueue.splice(index, 1)[0];
                    this.appendTurns = append(item) ? Math.min(4, this.appendTurns + 1) : 0;
                    const startedAt = this.now();
                    this.queuedOperations--;
                    this.activeOperation = {kind: item.kind, queuedAt: item.queuedAt,
                        startedAt, waitMs: Math.max(0, startedAt - item.queuedAt)};
                    try {item.resolve(await item.operation());}
                    catch (error) {item.reject(error);}
                    finally {this.activeOperation = null;}
                    // Let the recorder submit its next already accepted batch
                    // before selecting maintenance; never preempt an active I/O.
                    await Promise.resolve();
                }
                this.operationRunning = false;
                this.appendTurns = 0;
            });
        }
        return result;
    }

    setRecorderBacklog(records) {
        if (!Number.isSafeInteger(records) || records < 0) throw new Error('invalid recorder backlog');
        this.recorderBacklog = records;
        if (!records) this._scheduleRetirement();
    }

    _scheduleRetirement() {
        if (!this.initialized || this.closed || this.retirementPending || this.recorderBacklog
            || this.capacityUncertain || !this._nextConfirmedGroup()) return;
        this.retirementPending = true;
        void this._enqueue(async () => {
            try {await this._retireConfirmedGroups();}
            catch { /* Existing retirement diagnostics retain the durable fence. */ }
            finally {
                this.retirementPending = false;
                this._scheduleRetirement();
            }
        }, 'cleanup');
    }

    async _syncDirectory() {
        await syncJournalPath(this.directory, this.fs);
    }

    async _syncFile(file) {
        await syncJournalPath(file, this.fs);
    }

    async _readBoundedFile(file, expectedBytes, maxBytes = this.maxRecordBytes * 2 + 8192) {
        const handle = await this.fs.open(file, 'r');
        try {
            const stat = await handle.stat();
            if (!stat.isFile() || stat.size !== expectedBytes || stat.size > maxBytes)
                throw new Error('journal original is not an unchanged bounded regular file');
            // readFile can follow concurrent growth to an unbounded allocation.
            // Read at most the known envelope plus one byte instead; that extra
            // byte detects growth without admitting its remainder into memory.
            const buffer = Buffer.alloc(expectedBytes + 1);
            let received = 0;
            while (received < buffer.length) {
                const {bytesRead} = await handle.read(buffer, received, buffer.length - received, received);
                if (!bytesRead) break;
                received += bytesRead;
            }
            if (received !== expectedBytes || (await handle.stat()).size !== expectedBytes)
                throw new Error('journal original changed length during bounded read');
            return buffer.subarray(0, received).toString('utf8');
        } finally { await handle.close(); }
    }

    async _appendStage(phase, timings, run) {
        const operation = this.activeOperation, began = this.now();
        operation.phase = phase; operation.phaseStartedAt = began;
        if (phase === 'write-files') operation.fileIO = {open: 0, write: 0, sync: 0, close: 0};
        try { return await run(operation.fileIO); }
        finally {
            timings[phase] = Math.max(0, this.now() - began);
            delete operation.phase; delete operation.phaseStartedAt; delete operation.fileIO;
        }
    }

    async _writeFile(file, content, flags = 'wx', io = null) {
        if (!io) {
            const handle = await this.fs.open(file, flags, 0o600);
            try { await handle.writeFile(content, 'utf8'); await handle.sync(); }
            finally { await handle.close(); }
            return;
        }
        const traced = async (phase, run) => {
            if (io) io[phase]++;
            try { return await run(); } finally { if (io) io[phase]--; }
        };
        const handle = await traced('open', () => this.fs.open(file, flags, 0o600));
        try {
            await traced('write', () => handle.writeFile(content, 'utf8'));
            await traced('sync', () => handle.sync());
        } finally { await traced('close', () => handle.close()); }
    }

    async _persistHealth(required = false) {
        // One reusable metadata temporary bounds crash leftovers as well as
        // normal operation. Records themselves always use exclusive creation.
        const temporary = path.join(this.directory, '.health.tmp');
        const data = {schema: 1, ...Object.fromEntries(COUNTERS.map(key => [key, this[key]])),
            lastError: String(this.lastError).slice(0, 1000), lastExpiry: this.lastExpiry,
            ...(this.lastEmptySegmentTemp && {lastEmptySegmentTemp: this.lastEmptySegmentTemp}),
            lossEpisodes: this.lossDiagnostics.snapshot()};
        try {
            // Escaped error strings can occupy six bytes per character. The
            // four scalar episodes take precedence over this bounded text.
            let content = JSON.stringify(data);
            while (Buffer.byteLength(content) > 8192 && data.lastError.length) {
                data.lastError = data.lastError.slice(0, Math.max(0, data.lastError.length - 128));
                content = JSON.stringify(data);
            }
            // Unusually large existing expiry metadata must not turn a valid
            // loss checkpoint into an unreadable file. Old episodes may be
            // retired with explicit totals, preserving the newest if it fits.
            while (Buffer.byteLength(content) > 8192 && this.lossDiagnostics.evictOldest()) {
                data.lossEpisodes = this.lossDiagnostics.snapshot();
                content = JSON.stringify(data);
            }
            if (Buffer.byteLength(content) > 8192) throw new Error('journal health metadata exceeds bounded capacity');
            await this._writeFile(temporary, content, 'w');
            await this.fs.rename(temporary, path.join(this.directory, 'health.json'));
            await this._syncDirectory();
        } catch (error) {
            // Error reporting must not recursively schedule itself. The caller
            // still receives the original error; unavailable disks stay unknown.
            this.lastError = `journal health persistence failed: ${error.message}`.slice(0, 1000);
            try { await this.fs.unlink(temporary); } catch { /* Missing/unavailable file stays a diagnostic boundary. */ }
            if (required) throw error;
        }
    }

    _verificationQuery(query) {
        if (!query || typeof query.verificationId !== 'string' || !query.verificationId.trim()
            || query.verificationId.length > 256
            || !Number.isSafeInteger(query.start) || query.start < 0
            || !Number.isSafeInteger(query.end) || query.end < query.start
            || !Number.isSafeInteger(query.limit) || query.limit < 1
            || !Number.isSafeInteger(query.beganAt) || query.beganAt < 0)
            throw new Error('verification requires a bounded identity and valid original query limits/times');
        if (query.instance !== undefined && !sqlInstance(query.instance))
            throw new Error('invalid SQL verification instance');
        return {verificationId: query.verificationId, start: query.start, end: query.end,
            limit: query.limit, beganAt: query.beganAt, ...(query.instance !== undefined && {instance: query.instance})};
    }

    _parseAutoRestart(value) {
        if (!value || typeof value.verificationId !== 'string' || !value.verificationId
            || value.verificationId.length > 256 || !sqlInstance(value.instance)
            || !Number.isSafeInteger(value.at) || value.at < 0
            || !Number.isSafeInteger(value.generation) || value.generation < 0 || value.generation > value.at)
            throw new Error('invalid SQL automatic restart reservation');
        return {verificationId: value.verificationId, instance: value.instance, at: value.at, generation: value.generation};
    }

    _parseVerification(content) {
        const envelope = JSON.parse(content), data = envelope?.data;
        if (data?.schema !== 1 || typeof data.pending !== 'boolean'
            || envelope.sha256 !== digest(JSON.stringify(data))) throw new Error('invalid SQL verification fence');
        if (!data.pending && data.query !== null) throw new Error('cleared SQL verification fence has a query');
        if (data.inspection && !data.pending) throw new Error('recovery inspection without original fence');
        return {pending: data.pending, query: data.pending ? this._verificationQuery(data.query) : null,
            inspection: data.inspection ? this._verificationQuery(data.inspection) : null,
            lastAutoRestart: data.lastAutoRestart == null ? null : this._parseAutoRestart(data.lastAutoRestart)};
    }

    async _persistVerification(pending, query) {
        const data = {schema: 1, pending, query: pending ? query : null, inspection: this.sqlRecoveryInspection,
            ...(this.lastSqlAutoRestart && {lastAutoRestart: this.lastSqlAutoRestart})};
        const content = JSON.stringify({data, sha256: digest(JSON.stringify(data))});
        const temporary = path.join(this.directory, '.verification.tmp');
        try {
            await this._writeFile(temporary, content, 'w');
            await this.fs.rename(temporary, path.join(this.directory, 'verification.json'));
            await this._syncDirectory();
        } catch (error) {
            // An attempted clear that was not durably completed cannot make a
            // subsequent query safe. Preserve the previous committed fence and
            // the temporary; startup interprets either pending copy as blocked.
            this.writeErrors++; this.lastError = `SQL verification fence persistence failed: ${error.message}`;
            this._scheduleHealth(); throw error;
        }
    }

    async _recoverVerification() {
        let recovered = null;
        for (const name of ['verification.json', '.verification.tmp']) {
            try {
                const file = path.join(this.directory, name), stat = await this.fs.lstat(file);
                if (!stat.isFile() || stat.size > 8192) throw new Error('SQL verification fence is not bounded regular metadata');
                const value = this._parseVerification(await this._readBoundedFile(file, stat.size));
                if (value.lastAutoRestart) {
                    const old = this.lastSqlAutoRestart;
                    if (old && old.at === value.lastAutoRestart.at
                        && JSON.stringify(old) !== JSON.stringify(value.lastAutoRestart))
                        throw new Error('conflicting SQL automatic restart reservations');
                    if (!old || value.lastAutoRestart.at > old.at) this.lastSqlAutoRestart = value.lastAutoRestart;
                }
                if (value.pending) {
                    if (recovered && JSON.stringify(recovered) !== JSON.stringify(value.query))
                        throw new Error('conflicting outstanding SQL verification identities');
                    recovered = value.query;
                    if (value.inspection) {
                        if (this.sqlRecoveryInspection && JSON.stringify(this.sqlRecoveryInspection) !== JSON.stringify(value.inspection))
                            throw new Error('conflicting recovery inspection identities');
                        this.sqlRecoveryInspection = value.inspection;
                    }
                }
            } catch (error) {
                if (error.code === 'ENOENT') continue;
                this.readErrors++; this.sqlVerificationUnknown = true;
                this.lastError = `SQL verification fence retained as unknown: ${error.message}`;
            }
        }
        this.sqlVerificationQuery = recovered;
        this.sqlVerificationPending = !!recovered || this.sqlVerificationUnknown;
    }

    beginVerification(query) {
        let original;
        try {this._requireOpen(); original = this._verificationQuery(query);}
        catch (error) {return Promise.reject(error);}
        return this._enqueue(async () => {
            if (this.sqlVerificationPending) throw new Error('SQL verification is already pending; backend completion remains unknown');
            // Set in-memory state first: a failed disk operation prevents the
            // caller from sending SQL and conservatively blocks any later try.
            this.sqlVerificationPending = true; this.sqlVerificationQuery = original;
            await this._persistVerification(true, original);
            return {...original};
        }, 'verification');
    }

    // Reserve BEFORE any restart side effect. A missing/failed acknowledgement
    // consumes the attempt as well. Keep the reservation even when the fence
    // is cleared, so a new fence or EMS process restart cannot create a loop.
    reserveSqlAutoRestart(value) {
        return this._enqueue(async () => {
            this._requireOpen();
            const reservation = this._parseAutoRestart(value);
            const original = this.sqlVerificationQuery;
            if (!this.sqlVerificationPending || this.sqlVerificationUnknown || this.sqlRecoveryInspection
                || original?.verificationId !== reservation.verificationId || original.instance !== reservation.instance
                || reservation.generation > original.beganAt || reservation.at - original.beganAt < RESTART_AFTER_MS)
                throw new Error('automatic restart requires the exact aged, bound unresolved SQL fence');
            const old = this.lastSqlAutoRestart;
            if (old && (old.verificationId === reservation.verificationId
                || reservation.at - old.at < RESTART_COOLDOWN_MS))
                throw new Error('automatic restart already reserved or cooling down');
            this.lastSqlAutoRestart = reservation;
            // Do not roll back an ambiguous durable write. A subsequent start
            // conservatively reads either committed or temporary metadata.
            await this._persistVerification(true, original);
            return {...reservation};
        }, 'verification');
    }

    beginRecoveryInspection(originalId, query) {
        return this._enqueue(async () => {
            this._requireOpen();
            if (!this.sqlVerificationPending || this.sqlVerificationUnknown || this.sqlRecoveryInspection
                || this.sqlVerificationQuery?.verificationId !== originalId)
                throw new Error('recovery inspection requires the exact unresolved original fence');
            this.sqlRecoveryInspection = this._verificationQuery(query);
            await this._persistVerification(true, this.sqlVerificationQuery);
        }, 'verification');
    }

    completeRecoveryInspection(inspectionId) {
        return this._enqueue(async () => {
            this._requireOpen();
            if (this.sqlRecoveryInspection?.verificationId !== inspectionId)
                throw new Error('recovery inspection completion identity mismatch');
            const original = this.sqlRecoveryInspection;
            this.sqlRecoveryInspection = null;
            try {await this._persistVerification(true, this.sqlVerificationQuery);}
            catch (error) {this.sqlRecoveryInspection = original; throw error;}
        }, 'verification');
    }

    completeVerification(proof = {}) {
        try {
            this._requireOpen();
            if (proof.kind !== 'observed-backend-completion' || typeof proof.evidence !== 'string'
                || !proof.evidence.trim() || proof.evidence.length > 1000)
                throw new Error('verification clear requires observed backend completion evidence');
        } catch (error) {return Promise.reject(error);}
        return this._clearVerification(proof.verificationId);
    }

    cancelUnissuedVerification(proof = {}) {
        try {
            this._requireOpen();
            // Trusted caller evidence that its transport was NEVER invoked is
            // distinct from an observation that an issued backend job ended.
            if (proof.kind !== 'locally-never-issued' || typeof proof.evidence !== 'string'
                || !proof.evidence.trim() || proof.evidence.length > 1000)
                throw new Error('verification cancellation requires locally never-issued evidence');
        } catch (error) {return Promise.reject(error);}
        return this._clearVerification(proof.verificationId);
    }

    _clearVerification(verificationId) {
        return this._enqueue(async () => {
            if (!this.sqlVerificationPending || this.sqlVerificationUnknown || this.sqlRecoveryInspection
                || verificationId !== this.sqlVerificationQuery?.verificationId)
                throw new Error('observed completion does not match the outstanding verification fence');
            await this._persistVerification(false, null);
            this.sqlVerificationPending = false; this.sqlVerificationQuery = null;
            return true;
        }, 'verification');
    }

    _scheduleHealth() {
        this.healthRevision++;
        // close() checkpoints accepted work after draining it. Later losses
        // remain in memory without starting filesystem work after shutdown.
        if (!this.initialized || this.closed || this.healthPending) return;
        this.healthPending = true;
        void this._enqueue(async () => {
            const revision = this.healthRevision;
            try { await this._persistHealth(); }
            finally {
                this.healthPending = false;
                // A loss received while the checkpoint was being written must
                // not depend on a later unrelated event or shutdown to persist.
                if (revision !== this.healthRevision) this._scheduleHealth();
            }
        }, 'health');
    }

    _reject(message, count = 1) {
        this.reportLoss(message, count);
        const error = new Error(message); error.code = 'EMS_JOURNAL_REJECTED';
        return Promise.reject(error);
    }

    // The caller's bounded pre-append queue can reject a raw frame before an
    // append reaches this module. Preserve that loss in the same durable health
    // accounting rather than claiming that the local spool covered the frame.
    reportLoss(message, count = 1, diagnostic = null) {
        integer(count, 'loss count');
        this.rejectedRecords += count;
        this.lastError = String(message || 'record rejected before durable append').slice(0, 1000);
        this.lossDiagnostics.record(diagnostic, count, {pendingRecords: this.pendingRecords,
            pendingBytes: this.pendingBytes, queuedOperations: this.queuedOperations,
            activeOperation: this.activeOperation ? {...this.activeOperation,
                elapsedMs: Math.max(0, this.now() - this.activeOperation.startedAt),
                ...(this.activeOperation.phase ? {phaseElapsedMs:
                    Math.max(0, this.now() - this.activeOperation.phaseStartedAt)} : {})} : null,
            lastAppendBatch: this.lastAppendBatch});
        this._scheduleHealth();
        return this.health();
    }

    _requireOpen() {
        if (!this.initialized) throw new Error('journal is not initialized');
        if (this.closed) throw new Error('journal is closed');
    }

    _payloadMetadata(payload) {
        if (typeof payload !== 'string') throw new Error('journal payload must be an original serialized record string');
        const payloadBytes = Buffer.byteLength(payload);
        if (payloadBytes > this.maxRecordBytes) throw new Error('journal record exceeds per-record capacity');
        const record = JSON.parse(payload);
        if (!record || typeof record !== 'object' || Array.isArray(record)
            || !((typeof record.recordSession === 'string' && record.recordSession.length > 0)
                || (typeof record.recordSession === 'number' && Number.isFinite(record.recordSession)))
            || !Number.isSafeInteger(record.recordSequence) || record.recordSequence < 1)
            throw new Error('journal record lacks a valid session/sequence identity');
        if (record.schema === 3 && (!['snapshot', 'delta'].includes(record.frameType)
            || !Number.isSafeInteger(record.checkpointSequence) || record.checkpointSequence < 1
            || (record.frameType === 'snapshot' && (record.checkpointSequence !== record.recordSequence
                || !record.data || typeof record.data !== 'object' || Array.isArray(record.data)))
            || (record.frameType === 'delta' && (!Number.isSafeInteger(record.baseSequence)
                || record.baseSequence !== record.recordSequence - 1 || record.checkpointSequence > record.baseSequence
                || !Array.isArray(record.ops)))))
            throw new Error('journal compact checkpoint identity/format is invalid');
        return {recordSession: record.recordSession, recordSequence: record.recordSequence,
            sha256: digest(payload), payloadBytes, identity: identity(record), schema: record.schema,
            eventTimestamp: Number.isFinite(record.timestamp) ? record.timestamp : null,
            frameType: record.frameType, checkpointSequence: record.checkpointSequence, baseSequence: record.baseSequence};
    }

    _parseEnvelope(value, id) {
        if (value?.schema !== 1 || value.id !== id) throw new Error('invalid journal envelope');
        const metadata = this._payloadMetadata(value.payload);
        if (value.sha256 !== metadata.sha256 || value.payloadBytes !== metadata.payloadBytes
            || value.recordSession !== metadata.recordSession || value.recordSequence !== metadata.recordSequence)
            throw new Error('journal checksum or original identity mismatch');
        return {...metadata, id, payload: value.payload};
    }

    _register(entry, fileBytes, retainedAt = this.now(), segment = null) {
        const existing = this.identities.get(entry.identity);
        if (existing) throw new Error(existing.sha256 === entry.sha256
            ? 'duplicate durable journal identity' : 'conflicting durable journal identity');
        const previous = this.groups.get(this.currentGroupId);
        const compact = entry.schema === 3 && ['snapshot', 'delta'].includes(entry.frameType);
        const follows = compact && entry.frameType === 'delta' && previous && !previous.closed
            && previous.recordSession === entry.recordSession && previous.checkpointSequence === entry.checkpointSequence
            && previous.lastSequence === entry.baseSequence && entry.recordSequence === previous.lastSequence + 1;
        let group = previous;
        if (!follows) {
            if (previous) previous.closed = true;
            group = {id: entry.id, recordSession: entry.recordSession, checkpointSequence: entry.checkpointSequence,
                compact, missingBasis: compact && entry.frameType !== 'snapshot', closed: !compact,
                firstId: entry.id, lastId: entry.id, lastSequence: entry.recordSequence, ids: new Set()};
            this.groups.set(group.id, group);
            this.currentGroupId = compact ? group.id : null;
        }
        // Only these fields are needed after validation and grouping. Use the same
        // compact index shape for a fresh append and a record recovered from disk.
        const metadata = {id: entry.id, identity: entry.identity, recordSession: group.recordSession,
            recordSequence: entry.recordSequence, sha256: entry.sha256, payloadBytes: entry.payloadBytes,
            eventTimestamp: entry.eventTimestamp, groupId: group.id, segment, fileBytes, retainedAt,
            published: false, confirmedStored: false};
        this.entries.set(entry.id, metadata);
        this.identities.set(entry.identity, metadata);
        this.oldestRetainedAt = this.oldestRetainedAt === null ? retainedAt : Math.min(this.oldestRetainedAt, retainedAt);
        group.recovered = false;
        group.lastRetainedAt = Math.max(group.lastRetainedAt ?? retainedAt, retainedAt);
        group.ids.add(entry.id); group.lastId = entry.id; group.lastSequence = entry.recordSequence;
        return metadata;
    }

    _retirementContent(group) {
        const data = {schema: 1, kind: 'independently-confirmed-closed-group', groupId: group.id,
            recordSession: group.recordSession, checkpointSequence: group.checkpointSequence,
            firstId: group.firstId, lastId: group.lastId};
        return JSON.stringify({data, sha256: digest(JSON.stringify(data))});
    }

    _parseRetirement(content, id) {
        const marker = JSON.parse(content), data = marker?.data;
        if (data?.schema !== 1 || !['independently-confirmed-closed-group', 'expired-local-group'].includes(data.kind)
            || data.groupId !== id || !/^\d{16}$/.test(data.firstId) || !/^\d{16}$/.test(data.lastId)
            || data.firstId !== id || data.lastId < data.firstId
            || data.kind !== 'expired-local-group' && (!Number.isSafeInteger(data.checkpointSequence) || data.checkpointSequence < 1)
            || !((typeof data.recordSession === 'string' && data.recordSession)
                || (typeof data.recordSession === 'number' && Number.isFinite(data.recordSession)))
            || marker.sha256 !== digest(JSON.stringify(data))) throw new Error('invalid checkpoint retirement marker');
        if (data.kind === 'expired-local-group' && (!Number.isSafeInteger(data.expiredRecords)
            || data.expiredRecords < 1 || !Number.isSafeInteger(data.expiredUnconfirmedRecords)
            || data.expiredUnconfirmedRecords < 0 || data.expiredUnconfirmedRecords > data.expiredRecords
            || !Number.isSafeInteger(data.lastExpiry?.at) || data.lastExpiry.at < 1
            || data.lastExpiry.reason !== 'local-retention-expired-sql-coverage-unknown'))
            throw new Error('invalid expiry loss marker');
        return data;
    }

    _belongsToRetirement(entry, marker) {
        return marker.kind === 'independently-confirmed-closed-group' && entry.schema === 3
            && entry.id >= marker.firstId && entry.id <= marker.lastId
            && entry.recordSession === marker.recordSession && entry.checkpointSequence === marker.checkpointSequence;
    }

    _forget(entry) {
        this.entries.delete(entry.id); this.identities.delete(entry.identity);
        if (entry.published) this.publishedRecords--;
        if (entry.confirmedStored) this.confirmedRetainedRecords--;
        if (entry.segment) {
            entry.segment.remainingRecords--;
            if (!entry.segment.remainingRecords) {
                this.bytes -= entry.segment.fileBytes; this.segments.delete(entry.segment.name);
            }
        } else this.bytes -= entry.fileBytes;
        this.fileCount--;
        this.groups.get(entry.groupId)?.ids.delete(entry.id);
    }

    async _retireGroup(group, expiry = null, maxDeletes = Infinity) {
        if (expiry) throw new Error('unconfirmed originals cannot be retired by age');
        if (!this._canRetire(group)) return;
        // A durable small retirement marker commits the WHOLE closed group
        // before any member is unlinked. A crash during cleanup can therefore
        // finish that committed removal instead of replaying a broken prefix.
        let committed = group.retirementCommitted || !group.compact;
        try {
            if (group.compact && !group.retirementCommitted) {
                const marker = path.join(this.directory, `${group.id}.retired`);
                const temporary = path.join(this.directory, `${group.id}.retire-tmp`);
                const content = this._retirementContent(group);
                await this._writeFile(temporary, content, 'w');
                try { await this.fs.link(temporary, marker); }
                catch (error) {
                    if (error.code !== 'EEXIST') throw error;
                    const stat = await this.fs.lstat(marker);
                    const previous = this._parseRetirement(await this._readBoundedFile(marker, stat.size), group.id);
                    if (JSON.stringify(previous) !== JSON.stringify(JSON.parse(content).data))
                        throw new Error('conflicting checkpoint retirement marker');
                    await this._syncFile(marker);
                }
                await this._syncDirectory(); committed = true;
                await this.fs.unlink(temporary); await this._syncDirectory();
                group.retirementCommitted = true;
            }
            let deleted = 0;
            for (const id of group.ids) {
                if (deleted >= maxDeletes) break;
                const entry = this.entries.get(id);
                await this._unlinkOriginal(entry);
                this._forget(entry);
                deleted++;
            }
            await this._syncDirectory();
            if (group.ids.size) {this._refreshOldest(); return;}
            if (group.compact) {
                await this.fs.unlink(path.join(this.directory, `${group.id}.retired`));
                await this._syncDirectory();
            }
            this.groups.delete(group.id);
            if (this.currentGroupId === group.id) this.currentGroupId = null;
            this._refreshOldest();
        } catch (error) {
            this.writeErrors++; this.lastError = `journal confirmed-group cleanup failed: ${error.message}`;
            error.retirementCommitted = committed;
            this.capacityUncertain = true;
            this._scheduleHealth(); throw error;
        }
    }

    _refreshOldest() {
        this.oldestRetainedAt = null;
        for (const entry of this.entries.values()) this.oldestRetainedAt = this.oldestRetainedAt === null
            ? entry.retainedAt : Math.min(this.oldestRetainedAt, entry.retainedAt);
    }

    _applyExpiry(data) {
        this.expiredRecords = Math.max(this.expiredRecords, data.expiredRecords);
        this.expiredUnconfirmedRecords = Math.max(this.expiredUnconfirmedRecords, data.expiredUnconfirmedRecords);
        if (!this.lastExpiry || data.lastExpiry.at >= this.lastExpiry.at) this.lastExpiry = data.lastExpiry;
    }

    // Compatibility entry point for older callers. Age is diagnostic only;
    // neither an open SQL request nor capacity pressure authorizes deletion.
    async expireOldGroups() {
        this._requireOpen();
        return [];
    }

    _canRetire(group) {
        if (!group.closed || group.missingBasis || !group.ids.size) return false;
        for (const id of group.ids) {
            if (this.readPins.has(id) || !this.entries.get(id)?.confirmedStored) return false;
        }
        return true;
    }

    _nextConfirmedGroup() {
        if (!this.confirmedRetainedRecords) return;
        for (const group of this.groups.values()) {
            if (this._canRetire(group)) return group;
        }
    }

    async _retireConfirmedGroups() {
        if (this.recorderBacklog || this.capacityUncertain) return;
        const group = this._nextConfirmedGroup();
        // One group and at most sixteen deletions per lock acquisition. The
        // whole-group retirement marker precedes the first deletion and stays
        // until the final chunk, preserving existing crash recovery semantics.
        if (group) await this._retireGroup(group, null, 16);
        this._scheduleRetirement();
    }

    async _quarantineEmptySegment(file, name) {
        const quarantine = file + '.quarantined';
        try {
            await this.fs.link(file, quarantine);
        } catch (error) {
            if (error.code !== 'EEXIST') throw error;
            // A previous startup may have linked the file before it was interrupted.
        }
        const saved = await this.fs.lstat(quarantine, {bigint: true});
        if (!saved.isFile() || saved.size !== 0n) throw new Error('quarantine destination is not an empty regular file');

        this.lastEmptySegmentTemp = {file: name, observedAt: this.now(), sqlCoverage: 'unknown'};
        if (this.lastError.startsWith(`journal file ${name} retained as invalid:`)) this.lastError = '';
        // The health checkpoint also syncs the directory containing the new link.
        await this._persistHealth(true);
        const source = await this.fs.lstat(file, {bigint: true});
        if (!source.isFile() || source.size !== 0n || source.dev !== saved.dev || source.ino !== saved.ino)
            throw new Error('empty temporary segment changed or quarantine destination conflicts');
        await this.fs.unlink(file);
        await this._syncDirectory();
        this.quarantinedEmptySegmentsThisStart++;
    }

    async initialize() {
        if (this.initialized) return this.health();
        if (this.closed) throw new Error('journal is closed');
        await this.fs.mkdir(this.directory, {recursive: true, mode: 0o700});
        // mkdir's mode does not protect an already existing directory. This
        // must be a dedicated per-instance spool, not the shared data root.
        await this.fs.chmod(this.directory, 0o700);
        await this._recoverVerification();
        for (const name of ['health.json', '.health.tmp']) {
            try {
                const healthFile = path.join(this.directory, name);
                const stat = await this.fs.lstat(healthFile);
                if (!stat.isFile() || stat.size > 8192) throw new Error('journal health is not a bounded regular file');
                const content = await this.fs.readFile(healthFile, 'utf8');
                const old = JSON.parse(content);
                if (old?.schema !== 1) throw new Error('invalid journal health envelope');
                for (const key of COUNTERS) if (Number.isSafeInteger(old[key]) && old[key] >= 0)
                    this[key] = Math.max(this[key], old[key]);
                if (old.lastExpiry?.reason === 'local-retention-expired-sql-coverage-unknown'
                    && Number.isSafeInteger(old.lastExpiry.at)) this.lastExpiry = old.lastExpiry;
                const seen = old.lastEmptySegmentTemp;
                if (typeof seen?.file === 'string' && SEGMENT.exec(seen.file)?.[3] === 'segment-tmp'
                    && Number.isSafeInteger(seen.observedAt) && seen.observedAt >= 0
                    && (!this.lastEmptySegmentTemp || seen.observedAt > this.lastEmptySegmentTemp.observedAt))
                    this.lastEmptySegmentTemp = {file: seen.file, observedAt: seen.observedAt, sqlCoverage: 'unknown'};
                if (typeof old.lastError === 'string') this.lastError = old.lastError.slice(0, 1000);
                if (old.lossEpisodes !== undefined) this.lossDiagnostics.restore(old.lossEpisodes);
            } catch (error) {
                if (error.code !== 'ENOENT') { this.readErrors++; this.lastError = `journal health unreadable: ${error.message}`; }
            }
        }
        const names = [], retirements = [], retirementTemporaries = [];
        const directory = await this.fs.opendir(this.directory);
        for await (const entry of directory) {
            const segment = SEGMENT.exec(entry.name);
            const match = FILE.exec(entry.name);
            if (!match && !segment) {
                const retired = RETIRED.exec(entry.name);
                if (retired) retirements.push({id: retired[1], name: entry.name});
                else if (/^\d{16}\.retire-tmp$/.test(entry.name)) retirementTemporaries.push(entry.name);
                if (retirements.length + retirementTemporaries.length > this.maxRecords + this.maxPendingRecords)
                    throw new Error('existing retirement metadata capacity exceeded');
                continue;
            }
            if (segment && (!Number.isSafeInteger(Number(segment[2])) || segment[2] < segment[1]
                || Number(segment[2]) - Number(segment[1]) >= 16))
                throw new Error('invalid bounded segment ordinal range');
            this.nextOrdinal = Math.max(this.nextOrdinal, Number((segment || match)[1]) + 1,
                segment ? Number(segment[2]) + 1 : 1);
            const quarantined = segment?.[3] === 'segment-tmp.quarantined';
            if (quarantined) {
                try {
                    const saved = await this.fs.lstat(path.join(this.directory, entry.name));
                    if (saved.isFile() && saved.size === 0) continue;
                } catch (error) {
                    if (error.code === 'ENOENT') continue;
                    // Report unreadable evidence alongside other invalid files below.
                }
            }
            // Empty quarantine evidence reserves its ordinals but takes no active journal slots.
            if (names.length >= this.maxRecords + this.maxPendingRecords)
                throw new Error('existing journal file capacity exceeded; retained originals require inspection');
            names.push({name: entry.name, id: (segment || match)[1],
                lastId: segment ? segment[2] : match[1], segment: !!segment, quarantined,
                temporary: segment ? segment[3] === 'segment-tmp' : match[2] === 'tmp'});
        }
        names.sort((a, b) => a.id.localeCompare(b.id) || Number(a.temporary) - Number(b.temporary));
        for (const retired of retirements) {
            try {
                const file = path.join(this.directory, retired.name), stat = await this.fs.lstat(file);
                if (!stat.isFile() || stat.size > 8192) throw new Error('retirement marker is not bounded regular metadata');
                retired.marker = this._parseRetirement(await this._readBoundedFile(file, stat.size), retired.id);
                this.nextOrdinal = Math.max(this.nextOrdinal, Number(retired.marker.lastId) + 1);
                await this._syncFile(file); await this._syncDirectory();
                if (retired.marker.kind === 'expired-local-group') {
                    // Preserve the old loss checkpoint, but do NOT finish deleting
                    // its remaining unconfirmed originals after this upgrade.
                    this._applyExpiry(retired.marker); await this._persistHealth(true);
                }
            } catch (error) {
                retired.failed = true; this.invalidFiles++; this.readErrors++;
                this.lastError = `journal retirement marker retained as invalid: ${error.message}`;
            }
        }
        // Small filesystem batches avoid a long chain of serial startup reads.
        // They are local I/O only; no SQL/history requests are made here.
        for (let index = 0; index < names.length; index += 8) {
            const parsed = await Promise.all(names.slice(index, index + 8).map(async entry => {
                const file = path.join(this.directory, entry.name);
                let fileBytes = 0;
                try {
                    const stat = await this.fs.lstat(file); fileBytes = stat.size;
                    const maxBytes = entry.segment ? this._segmentMaxBytes() : this.maxRecordBytes * 2 + 8192;
                    if (!stat.isFile() || stat.size > maxBytes)
                        throw new Error('journal file is not a bounded regular file');
                    if (entry.quarantined) {
                        if (fileBytes !== 0) throw new Error('quarantined segment contains data');
                        return {...entry, file, fileBytes};
                    }
                    const content = await this._readBoundedFile(file, fileBytes, maxBytes);
                    if (entry.segment && entry.temporary && fileBytes === 0)
                        return {...entry, file, fileBytes, emptySegmentTemp: true};
                    const records = entry.segment ? this._parseSegment(content, entry.id, entry.lastId)
                        : [this._parseEnvelope(JSON.parse(content), entry.id)];
                    return {...entry, file, fileBytes, retainedAt: stat.mtimeMs, records, record: records[0]};
                } catch (error) { return {...entry, file, fileBytes, error}; }
            }));
            for (const entry of parsed) {
                if (entry.quarantined && !entry.error) continue;
                if (entry.emptySegmentTemp) {
                    try {
                        await this._quarantineEmptySegment(entry.file, entry.name);
                        continue;
                    } catch (error) { entry.error = error; }
                }
                this.bytes += entry.fileBytes; this.fileCount += entry.records?.length || 1;
                if (entry.error) {
                    this.invalidFiles++; this.readErrors++;
                    this.lastError = `journal file ${entry.name} retained as invalid: ${entry.error.message}`;
                    for (const retired of retirements) if (retired.marker && entry.id >= retired.marker.firstId
                        && entry.id <= retired.marker.lastId) retired.failed = true;
                    continue;
                }
                let retired;
                try {
                    retired = retirements.find(candidate => !candidate.failed && candidate.marker && this._belongsToRetirement(entry.record, candidate.marker));
                    if (retired) {
                        if (!entry.records.every(record => this._belongsToRetirement(record, retired.marker)))
                            throw new Error('retirement marker crosses segment boundary');
                        await this.fs.unlink(entry.file); await this._syncDirectory();
                        this.bytes -= entry.fileBytes; this.fileCount -= entry.records.length;
                        continue;
                    }
                    if (entry.temporary) {
                        const existing = this.entries.get(entry.id);
                        if (existing) {
                            if (entry.records.some(record => this.entries.get(record.id)?.sha256 !== record.sha256))
                                throw new Error('conflicting interrupted append');
                            await this.fs.unlink(entry.file);
                            await this._syncDirectory();
                            this.bytes -= entry.fileBytes; this.fileCount -= entry.records.length;
                            continue;
                        }
                        // Exclusive hard-link publication never overwrites an
                        // existing immutable final file, even after a crash.
                        // A complete temporary may come from writeFile followed
                        // by a failed file fsync. Directory fsync alone does not
                        // establish durability of those original record bytes.
                        await this._syncFile(entry.file);
                        await this.fs.link(entry.file, path.join(this.directory, entry.segment
                            ? `${entry.id}-${entry.lastId}.segment` : `${entry.id}.json`));
                        await this._syncDirectory();
                        await this.fs.unlink(entry.file);
                        await this._syncDirectory();
                        this.recoveredRecords++;
                    }
                    if (this.entries.size + entry.records.length > this.maxRecords + this.maxPendingRecords)
                        throw new Error('existing journal record capacity exceeded');
                    if (entry.segment) {
                        if (entry.records.some(record => this.entries.has(record.id) || this.identities.has(record.identity)))
                            throw new Error('conflicting durable segment identity');
                        const name = `${entry.id}-${entry.lastId}.segment`;
                        const storage = {name, fileBytes: entry.fileBytes, remainingRecords: entry.records.length,
                            firstId: entry.id, lastId: entry.lastId};
                        this.segments.set(name, storage);
                        for (const record of entry.records) this._register(record, 0, entry.retainedAt, storage);
                    } else this._register(entry.record, entry.fileBytes, entry.retainedAt);
                } catch (error) {
                    if (retired) retired.failed = true;
                    this.invalidFiles++; this.readErrors++;
                    this.lastError = `journal recovery retained ${entry.name}: ${error.message}`;
                }
            }
        }
        for (const retired of retirements) if (retired.marker && !retired.failed) {
            await this.fs.unlink(path.join(this.directory, retired.name)); await this._syncDirectory();
        }
        for (const temporary of retirementTemporaries) {
            // Uncommitted retirement metadata is not an original observation.
            // Original record files survive and all proofs must be renewed.
            await this.fs.unlink(path.join(this.directory, temporary)); await this._syncDirectory();
        }
        for (const group of this.groups.values()) group.recovered = true;
        this.initialized = true;
        if (this.readErrors || this.recoveredRecords || this.rejectedRecords) await this._persistHealth();
        return this.health();
    }

    _segmentMaxBytes() { return Math.max(512 * 1024, this.maxRecordBytes) * 2 + 8192; }

    _parseSegment(content, firstId, lastId) {
        const value = JSON.parse(content), envelopes = value?.records;
        if (value?.schema !== 1 || value.kind !== 'ems-journal-segment'
            || !Array.isArray(envelopes) || !envelopes.length || envelopes.length > 16
            || value.sha256 !== digest(JSON.stringify(envelopes))) throw new Error('invalid segment checksum/envelope');
        const records = envelopes.map((entry, index) => {
            const id = String(Number(firstId) + index).padStart(16, '0');
            return this._parseEnvelope(entry, id);
        });
        if (records.at(-1).id !== lastId || records.some((entry, index) => entry.schema !== 3
            || index > 0 && !(entry.frameType === 'delta'
                && entry.recordSession === records[0].recordSession
                && entry.checkpointSequence === records[0].checkpointSequence
                && entry.baseSequence === records[index - 1].recordSequence))
            || records.reduce((sum, entry) => sum + entry.payloadBytes, 0) > Math.max(512 * 1024, records.length === 1 ? this.maxRecordBytes : 0))
            throw new Error('segment crosses dependency or capacity boundary');
        return records;
    }

    async _unlinkOriginal(entry) {
        if (!entry.segment) return this.fs.unlink(path.join(this.directory, `${entry.id}.json`));
        // Every segment belongs to just one dependency group. That group's
        // durable retirement marker covers ALL members before the first removal.
        // Release physical bytes only with its last live member, never on proof
        // of one delta or during a pinned read of any member of the group.
        if (entry.segment.remainingRecords === 1)
            await this.fs.unlink(path.join(this.directory, entry.segment.name));
    }

    _appendSegments(payloads, metadata, bytes) {
        if (this.pendingRecords + metadata.length > this.maxPendingRecords
            || this.pendingBytes + bytes > this.maxPendingBytes)
            return this._reject('journal pending-memory capacity exceeded; batch was not accepted', metadata.length);
        this.pendingRecords += metadata.length; this.pendingBytes += bytes;
        const queuedAt = this.now();
        return this._enqueue(async () => {
            const startedAt = this.now(), prepared = []; let started = false;
            try {
                if (this.capacityUncertain)
                    return await this._reject('journal capacity is unknown after an I/O failure; restart/inspection required', metadata.length);
                // Validate the entire request before issuing I/O or exposing a prefix.
                for (const item of metadata) {
                    const old = this.identities.get(item.identity);
                    if (old && old.sha256 !== item.sha256)
                        return await this._reject('conflicting journal record identity', metadata.length);
                }
                for (let index = 0; index < metadata.length; index++) {
                    const item = metadata[index];
                    if (this.identities.has(item.identity)) continue;
                    const id = String(this.nextOrdinal++).padStart(16, '0');
                    if (!/^\d{16}$/.test(id) || !Number.isSafeInteger(Number(id)))
                        throw new Error('journal ordinal capacity exceeded');
                    const record = {schema: 1, id, recordSession: item.recordSession,
                        recordSequence: item.recordSequence, sha256: item.sha256,
                        payloadBytes: item.payloadBytes, payload: payloads[index]};
                    const previous = prepared.at(-1), last = previous?.items.at(-1);
                    // Never share storage across checkpoint/session/gap boundaries.
                    if (last && item.frameType === 'delta' && item.recordSession === last.recordSession
                        && item.checkpointSequence === last.checkpointSequence
                        && item.baseSequence === last.recordSequence) {
                        previous.items.push({...item, id}); previous.records.push(record);
                    } else prepared.push({items: [{...item, id}], records: [record]});
                }
                for (const segment of prepared) {
                    segment.firstId = segment.items[0].id; segment.lastId = segment.items.at(-1).id;
                    segment.name = `${segment.firstId}-${segment.lastId}.segment`;
                    segment.file = path.join(this.directory, segment.name);
                    segment.temporary = path.join(this.directory, `${segment.firstId}-${segment.lastId}.segment-tmp`);
                    segment.content = JSON.stringify({schema: 1, kind: 'ems-journal-segment',
                        records: segment.records, sha256: digest(JSON.stringify(segment.records))});
                    segment.fileBytes = Buffer.byteLength(segment.content);
                }
                const count = prepared.reduce((sum, segment) => sum + segment.items.length, 0);
                if (this.fileCount + count > this.maxRecords
                    || this.bytes + prepared.reduce((sum, segment) => sum + segment.fileBytes, 0) > this.maxBytes)
                    return await this._reject('journal disk/record capacity exceeded; retained originals were not evicted', metadata.length);
                const parallel = async run => {
                    for (let at = 0; at < prepared.length; at += 4) {
                        const results = await Promise.allSettled(prepared.slice(at, at + 4).map(run));
                        const failure = results.find(result => result.status === 'rejected');
                        if (failure) throw failure.reason;
                    }
                };
                const phases = {};
                if (prepared.length) {
                    started = true;
                    await this._appendStage('write-files', phases,
                        io => parallel(segment => this._writeFile(segment.temporary, segment.content, 'wx', io)));
                    await this._appendStage('link-files', phases, () => parallel(segment => this.fs.link(segment.temporary, segment.file)));
                    await this._appendStage('commit-directory-sync', phases, () => this._syncDirectory());
                    await this._appendStage('unlink-temporaries', phases, () => parallel(segment => this.fs.unlink(segment.temporary)));
                    await this._appendStage('cleanup-directory-sync', phases, () => this._syncDirectory());
                }
                // No publication before EVERY durability barrier of this batch.
                for (const segment of prepared) {
                    const storage = {name: segment.name, fileBytes: segment.fileBytes,
                        firstId: segment.firstId, lastId: segment.lastId,
                        remainingRecords: segment.items.length};
                    this.segments.set(storage.name, storage);
                    for (const item of segment.items) this._register(item, 0, this.now(), storage);
                    this.bytes += storage.fileBytes; this.fileCount += segment.items.length;
                }
                const completedAt = this.now();
                this.lastAppendBatch = {records: metadata.length, bytes, elapsedMs: Math.max(0, completedAt - queuedAt),
                    parallelFiles: Math.min(4, prepared.length), queuedAt, startedAt, completedAt,
                    waitMs: Math.max(0, startedAt - queuedAt), appendMs: Math.max(0, completedAt - startedAt), phases};
                const result = metadata.map(item => this._public(this.identities.get(item.identity),
                    !prepared.some(segment => segment.items.some(entry => entry.identity === item.identity))));
                try { await this._retireConfirmedGroups(); } catch { /* separately diagnosed */ }
                return result;
            } catch (error) {
                if (started) {
                    this.writeErrors++; this.capacityUncertain = true;
                    this.lastError = `journal segment append not confirmed durable: ${error.message}`;
                    for (const segment of prepared) for (const file of [segment.temporary, segment.file]) {
                        try {const stat = await this.fs.lstat(file); this.bytes += stat.size; this.fileCount++; this.invalidFiles++;}
                        catch (inspection) {if (inspection.code !== 'ENOENT') this.lastError += '; artifact inspection failed';}
                    }
                    this._scheduleHealth();
                }
                throw error;
            } finally {this.pendingRecords -= metadata.length; this.pendingBytes -= bytes;}
        }, 'append-batch');
    }

    // A bounded group commit retains the existing per-original format and
    // file fsync. Only directory barriers are shared; nothing is publishable
    // until ALL files and links in the batch are durable.
    appendBatch(payloads) {
        let metadata, bytes;
        try {
            this._requireOpen();
            if (!Array.isArray(payloads) || !payloads.length || payloads.length > 16)
                throw new Error('invalid journal append batch');
            metadata = payloads.map(payload => this._payloadMetadata(payload));
            bytes = metadata.reduce((sum, item) => sum + item.payloadBytes, 0);
            const segmented = this.segmentBatches && metadata.every(item => item.schema === 3);
            const byteLimit = segmented && metadata.length === 1 ? this.maxRecordBytes : 512 * 1024;
            if (bytes > byteLimit || new Set(metadata.map(item => item.identity)).size !== metadata.length)
                throw new Error(segmented ? 'journal segment byte/identity limit' : 'journal append batch byte/identity limit');
            if (segmented) return this._appendSegments(payloads, metadata, bytes);
        } catch (error) { return this._reject(error.message); }
        if (this.pendingRecords + metadata.length > this.maxPendingRecords
            || this.pendingBytes + bytes > this.maxPendingBytes)
            return this._reject('journal pending-memory capacity exceeded; batch was not accepted', metadata.length);
        this.pendingRecords += metadata.length; this.pendingBytes += bytes;
        const began = this.now();
        return this._enqueue(async () => {
            const startedAt = this.now();
            const prepared = [];
            let started = false;
            const parallel = async operation => {
                for (let at = 0; at < prepared.length; at += 4) {
                    const results = await Promise.allSettled(prepared.slice(at, at + 4).map(operation));
                    const failed = results.find(result => result.status === 'rejected');
                    if (failed) throw failed.reason;
                }
            };
            try {
                if (this.capacityUncertain) return await this._reject('journal capacity is unknown after an I/O failure; restart/inspection required', metadata.length);
                for (let at = 0; at < metadata.length; at++) {
                    const item = metadata[at], previous = this.identities.get(item.identity);
                    if (previous) {
                        if (previous.sha256 !== item.sha256) return await this._reject('conflicting journal record identity', metadata.length);
                        continue;
                    }
                    const id = String(this.nextOrdinal++).padStart(16, '0');
                    if (!/^\d{16}$/.test(id)) return await this._reject('journal ordinal capacity exceeded', metadata.length);
                    const content = JSON.stringify({schema:1,id,recordSession:item.recordSession,
                        recordSequence:item.recordSequence,sha256:item.sha256,
                        payloadBytes:item.payloadBytes,payload:payloads[at]});
                    prepared.push({item,id,content,fileBytes:Buffer.byteLength(content),
                        temporary:path.join(this.directory,`${id}.tmp`),file:path.join(this.directory,`${id}.json`)});
                }
                if (this.fileCount + prepared.length > this.maxRecords
                    || this.bytes + prepared.reduce((sum,item)=>sum+item.fileBytes,0) > this.maxBytes)
                    return await this._reject('journal disk/record capacity exceeded; retained originals were not evicted', metadata.length);
                started = prepared.length > 0;
                const phases = {};
                await this._appendStage('write-files', phases,
                    io => parallel(item=>this._writeFile(item.temporary,item.content,'wx',io)));
                await this._appendStage('link-files', phases, () => parallel(item=>this.fs.link(item.temporary,item.file)));
                await this._appendStage('commit-directory-sync', phases, async () => {if (prepared.length) await this._syncDirectory();});
                await this._appendStage('unlink-temporaries', phases, () => parallel(item=>this.fs.unlink(item.temporary)));
                await this._appendStage('cleanup-directory-sync', phases, async () => {if (prepared.length) await this._syncDirectory();});
                for (const item of prepared) {
                    this._register({...item.item,id:item.id},item.fileBytes);
                    this.bytes+=item.fileBytes;this.fileCount++;
                }
                const completedAt = this.now();
                this.lastAppendBatch = {records:metadata.length,bytes,elapsedMs:Math.max(0,completedAt-began),parallelFiles:4,
                    queuedAt:began,startedAt,completedAt,waitMs:Math.max(0,startedAt-began),
                    appendMs:Math.max(0,completedAt-startedAt),phases};
                const result = metadata.map(item=>this._public(this.identities.get(item.identity)));
                // Retirement is isolated from a successful immutable append.
                try {await this._retireConfirmedGroups();} catch { /* independently diagnosed */ }
                return result;
            } catch (error) {
                if (started) {
                    this.writeErrors++;this.capacityUncertain=true;
                    this.lastError=`journal batch append not confirmed durable: ${error.message}`;
                    // Waited for all in-flight file operations before inspecting.
                    // Preserve artifacts for normal startup recovery; never publish
                    // an apparently good prefix of a failed dependency chain.
                    for (const item of prepared) for (const file of [item.temporary,item.file]) {
                        try {const stat=await this.fs.lstat(file);this.bytes+=stat.size;this.fileCount++;this.invalidFiles++;}
                        catch (inspection) {if(inspection.code!=='ENOENT') this.lastError+='; artifact inspection failed';}
                    }
                    this._scheduleHealth();
                }
                throw error;
            } finally {this.pendingRecords-=metadata.length;this.pendingBytes-=bytes;}
        }, 'append-batch');
    }

    append(payload) {
        let metadata;
        try { this._requireOpen(); metadata = this._payloadMetadata(payload); }
        catch (error) { return this._reject(error.message); }
        if (this.segmentBatches && metadata.schema === 3)
            return this._appendSegments([payload], [metadata], metadata.payloadBytes).then(entries => entries[0]);
        if (this.pendingRecords >= this.maxPendingRecords || this.pendingBytes + metadata.payloadBytes > this.maxPendingBytes)
            return this._reject('journal pending-memory capacity exceeded; record was not accepted');
        this.pendingRecords++; this.pendingBytes += metadata.payloadBytes;
        const queuedAt = this.now();
        return this._enqueue(async () => {
            const startedAt = this.now();
            try {
                if (this.capacityUncertain) return await this._reject('journal capacity is unknown after an I/O failure; restart/inspection required');
                const previous = this.identities.get(metadata.identity);
                if (previous) {
                    if (previous.sha256 !== metadata.sha256) return await this._reject('conflicting journal record identity');
                    return this._public(previous, true);
                }
                const id = String(this.nextOrdinal++).padStart(16, '0');
                if (!/^\d{16}$/.test(id)) return await this._reject('journal ordinal capacity exceeded');
                const content = JSON.stringify({schema: 1, id, recordSession: metadata.recordSession,
                    recordSequence: metadata.recordSequence, sha256: metadata.sha256,
                    payloadBytes: metadata.payloadBytes, payload});
                const fileBytes = Buffer.byteLength(content);
                if (this.fileCount >= this.maxRecords || this.bytes + fileBytes > this.maxBytes)
                    return await this._reject('journal disk/record capacity exceeded; retained originals were not evicted');
                const temporary = path.join(this.directory, `${id}.tmp`);
                try {
                    const phases = {};
                    await this._appendStage('write-files', phases, io => this._writeFile(temporary, content, 'wx', io));
                    await this._appendStage('link-files', phases, () => this.fs.link(temporary, path.join(this.directory, `${id}.json`)));
                    await this._appendStage('commit-directory-sync', phases, () => this._syncDirectory());
                    await this._appendStage('unlink-temporaries', phases, () => this.fs.unlink(temporary));
                    await this._appendStage('cleanup-directory-sync', phases, () => this._syncDirectory());
                    const entry = this._register({...metadata, id}, fileBytes);
                    this.bytes += fileBytes; this.fileCount++;
                    const completedAt = this.now();
                    this.lastAppendBatch = {records:1,bytes:metadata.payloadBytes,
                        elapsedMs:Math.max(0,completedAt-queuedAt),parallelFiles:1,
                        queuedAt,startedAt,completedAt,waitMs:Math.max(0,startedAt-queuedAt),
                        appendMs:Math.max(0,completedAt-startedAt),phases};
                    // The new immutable original is already durably registered.
                    // Maintenance of an OLDER independently confirmed group may
                    // fail, but must not turn this append into an uncertain one
                    // or count its file for a second time in the append catch.
                    try {await this._retireConfirmedGroups();}
                    catch { /* Cleanup records its own error/capacity boundary. */ }
                    return this._public(entry, false);
                } catch (error) {
                    this.writeErrors++;
                    this.lastError = `journal append not confirmed durable: ${error.message}`;
                    // Preserve any complete/incomplete file for startup recovery;
                    // never publish/delete a record after a failed durability step.
                    // Account retained failure artifacts immediately, so repeated
                    // failed appends cannot bypass the disk/file bounds in memory.
                    for (const file of [temporary, path.join(this.directory, `${id}.json`)]) {
                        try {
                            const stat = await this.fs.lstat(file);
                            this.bytes += stat.size; this.fileCount++; this.invalidFiles++;
                        } catch (inspection) {
                            if (inspection.code !== 'ENOENT') {
                                this.capacityUncertain = true;
                                this.lastError += `; artifact inspection failed: ${inspection.message}`;
                            }
                        }
                    }
                    this._scheduleHealth();
                    throw error;
                }
            } finally { this.pendingRecords--; this.pendingBytes -= metadata.payloadBytes; }
        }, 'append');
    }

    _public(entry, duplicate = false) {
        return {id: entry.id, recordSession: entry.recordSession, recordSequence: entry.recordSequence,
            sha256: entry.sha256, payloadBytes: entry.payloadBytes, duplicate,
            groupId: entry.groupId, confirmedStored: entry.confirmedStored,
            published: entry.published, status: entry.confirmedStored
                ? 'local_durable_sql_confirmed_dependency_retained' : 'local_durable_sql_unconfirmed'};
    }

    readBatch({afterId = null, limit = 16, maxBytes = 512 * 1024, skipId = null} = {}) {
        try {
            this._requireOpen(); integer(limit, 'batch limit'); integer(maxBytes, 'batch maxBytes');
            if (afterId !== null && !/^\d{16}$/.test(afterId)) throw new Error('invalid journal cursor');
        } catch (error) { return Promise.reject(error); }
        // Exactly one accepted read batch at a time, with at most four file
        // readers as before. Immutable reads do not own the mutation lane:
        // one slow filesystem read must not prevent durable recorder appends.
        const result = this.readTail.then(() => this._readBatch({afterId, limit, maxBytes, skipId}));
        this.readTail = result.catch(() => {});
        return result;
    }

    async _readBatch({afterId, limit, maxBytes, skipId}) {
        const candidates = await this._enqueue(() => {
            const selected = []; let bytes = 0;
            for (const entry of this.entries.values()) {
                if (selected.length >= limit) break;
                // Skip only this pass. Retain the original and its dependencies
                // for independent SQL verification, replay or restart.
                if (entry.confirmedStored || afterId !== null && entry.id <= afterId || skipId?.(entry.id)) continue;
                if (bytes + entry.payloadBytes > maxBytes) {
                    if (!selected.length) throw new Error('journal batch byte capacity is smaller than the next original record');
                    break;
                }
                selected.push(entry); bytes += entry.payloadBytes;
            }
            // Selection and pinning are atomic with confirmed retirement. Files
            // remain immutable and retained until every reader has closed.
            for (const entry of selected) this.readPins.add(entry.id);
            return selected;
        }, 'read-select');
        const began = this.now(), result = []; let failure = null;
        this.activeRead = {startedAt: began, records: candidates.length,
            bytes: candidates.reduce((sum, entry) => sum + entry.payloadBytes, 0), parallelFiles: 4};
        const segmentReads = new Map();
        try {
            for (let at = 0; at < candidates.length; at += 4) {
                const reads = await Promise.allSettled(candidates.slice(at, at + 4).map(async entry => {
                    if (entry.invalid) throw new Error('journal original is known invalid; restart/inspection required');
                    let original;
                    if (entry.segment) {
                        const storage = entry.segment;
                        if (!segmentReads.has(storage.name)) segmentReads.set(storage.name,
                            this._readBoundedFile(path.join(this.directory, storage.name), storage.fileBytes, this._segmentMaxBytes())
                                .then(content => this._parseSegment(content, storage.firstId, storage.lastId)));
                        original = (await segmentReads.get(storage.name)).find(record => record.id === entry.id);
                    } else original = this._parseEnvelope(JSON.parse(await this._readBoundedFile(
                        path.join(this.directory, `${entry.id}.json`), entry.fileBytes)), entry.id);
                    if (original.sha256 !== entry.sha256) throw new Error('journal record changed after initialization');
                    return original.payload;
                }));
                // Never release a pin while a sibling I/O is still running,
                // and never publish an apparently valid prefix of a bad batch.
                for (let i = 0; i < reads.length; i++) {
                    const read = reads[i], entry = candidates[at + i];
                    if (read.status === 'rejected') {
                        failure ||= read.reason;
                        await this._enqueue(() => {
                            if (!entry.invalid) {entry.invalid = true; this.invalidFiles++;}
                            this.readErrors++; this.lastError = `journal read failed: ${read.reason.message}`;
                            this._scheduleHealth();
                        }, 'read-error');
                    } else result.push(read.value);
                }
                if (failure) throw failure;
            }
            return await this._enqueue(() => {
                const records = candidates.map((entry, index) => ({...this._public(entry), payload: result[index]}));
                this.lastReadBatch = {records: records.length, bytes: this.activeRead.bytes,
                    elapsedMs: Math.max(0, this.now() - began), parallelFiles: 4};
                return records;
            }, 'read-complete');
        } finally {
            await this._enqueue(() => {
                for (const entry of candidates) this.readPins.delete(entry.id);
                this.activeRead = null;
                this._scheduleRetirement();
            }, 'read-release');
        }
    }

    markPublished(id) {
        this._requireOpen();
        const entry = this.entries.get(id);
        if (!entry) throw new Error('journal publication references an unknown record');
        if (!entry.published) this.publishedRecords++;
        entry.published = true;
        return this._public(entry);
    }

    confirmStoredBatch(proofs) {
        try {
            this._requireOpen();
            if (!Array.isArray(proofs) || !proofs.length || proofs.length > 512
                || new Set(proofs.map(p => p?.id)).size !== proofs.length)
                throw new Error('invalid bounded independent history proof batch');
        } catch (error) {return Promise.reject(error);}
        return this._enqueue(async () => {
            // Validate the WHOLE batch before changing a single identity. A
            // publication receipt or a good prefix is not a storage proof.
            const entries = proofs.map(({id, proof}) => {
                const entry = this.entries.get(id);
                if (!entry || proof?.kind !== 'independent-history-match'
                    || proof.recordSession !== entry.recordSession || proof.recordSequence !== entry.recordSequence
                    || proof.sha256 !== entry.sha256) throw new Error('independent history proof batch identity/hash mismatch');
                return entry;
            });
            for (const entry of entries) if (!entry.confirmedStored) {
                entry.confirmedStored = true; this.confirmedRetainedRecords++; this.sqlConfirmedRecords++;
            }
            let cleanupError = '';
            try {await this._retireConfirmedGroups();}
            catch (error) {
                // The exact SQL matches remain true even when local cleanup
                // fails. Retirement retains its durable marker/capacity fence;
                // surviving originals must be re-proved after restart.
                cleanupError = error.message; this._scheduleHealth();
            }
            await this._persistHealth();
            return {confirmedIds: entries.map(e => e.id), cleanupError};
        });
    }

    confirmStored(id, proof = {}) {
        try {
            this._requireOpen();
            if (proof.kind !== 'independent-history-match')
                throw new Error('journal deletion requires an independent exact history match');
        } catch (error) { return Promise.reject(error); }
        return this._enqueue(async () => {
            const entry = this.entries.get(id);
            if (!entry || proof.recordSession !== entry.recordSession || proof.recordSequence !== entry.recordSequence
                || proof.sha256 !== entry.sha256) throw new Error('independent history proof does not match journal identity/hash');
            let removed = false;
            try {
                if (!entry.confirmedStored) {
                    entry.confirmedStored = true; this.confirmedRetainedRecords++; this.sqlConfirmedRecords++;
                }
                await this._retireConfirmedGroups();
                removed = !this.entries.has(id);
                await this._persistHealth();
                return true;
            } catch (error) {
                error.journalId = id;
                error.sqlProofVerified = true;
                error.recordRemoved = removed || !this.entries.has(id);
                this._scheduleHealth(); throw error;
            }
        });
    }

    prepareReplay(id) {
        try { this._requireOpen(); } catch (error) { return Promise.reject(error); }
        return this._enqueue(async () => {
            const entry = this.entries.get(id), group = this.groups.get(entry?.groupId);
            if (!group || group.missingBasis || group.retirementCommitted) throw new Error('journal replay requires a retained complete checkpoint basis');
            const ids = [...group.ids];
            for (const memberId of ids) {
                const member = this.entries.get(memberId);
                if (member.confirmedStored) {member.confirmedStored = false; this.confirmedRetainedRecords--;}
                if (member.published) {member.published = false; this.publishedRecords--;}
            }
            return {ids, groupId: group.id};
        });
    }

    close() {
        if (this.closing) return this.closing;
        this.closed = true;
        this.closing = (async () => {
            // Accepted immutable reads may still enqueue their completion/pin release.
            // Drain that lane first, then all accepted mutations and cleanup.
            await this.readTail;
            // Every already accepted append runs before this barrier. Shutdown
            // may be bounded externally; an aborted wait is not a durability ACK.
            let previous;
            do { previous = this.tail; await previous; } while (previous !== this.tail);
            if (this.initialized) await this._persistHealth();
            return this.health();
        })();
        return this.closing;
    }
}

module.exports = DecisionRecordJournal;

