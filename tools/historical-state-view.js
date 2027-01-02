'use strict';
const path = require('node:path');

// The immutable pre-155 traces cannot contain these newly introduced states
// or private observation fields. Compare every pre-existing publication,
// command and reservation without changing any production input. Dedicated
// SoC, error-5 continuation and 15-minute plant tests assert the new states
// and changed contracts. Error-5 bookkeeping is absent from the old trace;
// every pre-existing command, reservation and diagnostic remains compared.
// alpha.198 adds two passive fallback diagnostics; their values and changed
// no-plan allocation are asserted by live-without-plan.test.js. Keep every
// pre-existing target, command, reserve and status in the historical comparison.
// alpha.312 persists source-clock selection even with energy estimation off.
// Its ledger intentionally differs from the old empty record. Source-time and
// vehicle tests assert the new record; actuator decisions remain compared here.
// The booking and its five-day planning diagnostics have dedicated plant tests.
// Historical fixtures contain no bookings. Keep all of their actuator and SoC states.
// Latest review adds two read-only SQL recommendation states and one inverse
// heater reachability indicator. Their values are asserted separately; only
// these exact new paths are absent from old traces, never any old state.
const newState = id => typeof id === 'string' && /^ems\.0\.(?:Diagnostics\.SQLRestart(?:Recommended|Request_JSON)|Devices\.MyPV_DHW\.Unreachable|Control\.PhaseTest(?:_JSON|Status)|Devices\.(?:Wallbox[012]|Battery\.Heads\.[123])\.PhaseTest(?:_JSON|Status)|Control\.PlanFallback(?:Active|Status)|Vehicles\.Wallbox[012]\.(?:SoCStale|SoCAge_s|SoCReportedAt|SoCStatus|SocEstimateLedger_JSON|DepartureTrip_JSON|DeparturePlan_JSON)|Devices\.Wallbox[012]\.(?:Error5Resume_JSON|NoDrawPause_JSON|NoDrawPaused|NoDrawElapsed_s|NoDrawRemaining_s|NoDrawRetryAfter))$/.test(id);
const privateFields = new Set(['noDrawPauseLoaded', 'noDrawPause', 'noDrawObservation',
    'error5Resume', 'error5ResumeSourceValid', 'error5LastDrawAt', 'error5LastDrawPhases']);

function historicalStateView(value) {
    if (Array.isArray(value)) return value.filter(item => !(Array.isArray(item) && newState(item[0]))
        && !(item?.kind === 'state' && newState(item.id))).map(historicalStateView);
    if (value && Object.prototype.toString.call(value) === '[object Object]') {
        if (value.kind === 'state' && newState(value.id)) return undefined;
        return Object.fromEntries(Object.entries(value).filter(([key]) => !privateFields.has(key))
            .map(([key, item]) => [key, historicalStateView(item)]));
    }
    return value;
}
// Supply only the new, empty probe slot/recorder annotation to immutable
// fixtures. Do not omit writes or alter any admission/response arithmetic.
function alignResponseProbeDefaults(source, filename) {
    const basename = path.basename(filename);
    const replace = (anchor, replacement) => {
        if (source.split(anchor).length !== 2) throw new Error(`Historical probe anchor changed: ${filename}`);
        source = source.replace(anchor, replacement);
    };
    if (basename === 'wallbox-output.js' && !source.includes('ResponseProbe_JSON')) {
        const anchor = 'ResponseAcknowledgedAt: 0, ResponseMeasuredCurrent_A: null, ResponseMeasuredPower_W: null});';
        replace(anchor, 'ResponseAcknowledgedAt: 0, ResponseMeasuredCurrent_A: null, ResponseMeasuredPower_W: null,\n                ResponseProbe_JSON: \'{}\'});');
    }
    if (basename === 'debug-recorder.js' && !source.includes('responseProbe: allocationDetails')) {
        const anchor = '                startReservation: allocationDetails(';
        replace(anchor, '                responseProbe: allocationDetails(this.state(`${this.adapter.namespace}.Devices.Wallbox${wb}.ResponseProbe_JSON`)?.val),\n' + anchor);
    }
    if (basename === 'diagnostic-source-contract.js' && !source.includes('ResponseProbe_JSON')) {
        const anchor = "                ? {edgeNormalization: 'stable-reason'} : undefined);";
        replace(anchor, anchor + '\n        own(`Devices.Wallbox${wb}.ResponseProbe_JSON`, analog);');
    }
    return source;
}
module.exports = {historicalStateView, alignResponseProbeDefaults};
