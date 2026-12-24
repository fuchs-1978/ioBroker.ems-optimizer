'use strict';

// Stiebel WPMsystem profile. ioBroker import addresses are zero-based, °C
// already scaled by the Modbus adapter. Comfort and cooling flow targets only.
// The noncontiguous HK3–5 offsets are fixed, never supplied by a user.
const addresses = Object.freeze({HK1: 1501, HK2: 1504, HK3: 1550, HK4: 1553, HK5: 1556, DHW: 1509,
    KK1: 1703, KK2: 1704, KK3: 1705, KK4: 1706, KK5: 1707});
const CHANNELS = Object.freeze(Object.keys(addresses));
const circuits = CHANNELS.filter(key => key.startsWith('HK'));
const cooling = CHANNELS.filter(key => key.startsWith('KK'));
const circuitPrefix = key => 'heatPumpHk' + key.slice(2);
const invalid = reason => ({reason, valid: false});
const inRange = (x, min, max) => Number.isFinite(x) && x >= min && x <= max;
const round = value => Math.round(value * 10) / 10;
const validId = id => typeof id === 'string' && /^[\w-]+\.\d+\.[^*\s]+$/.test(id);

function isgProfile(instance) {
    if (typeof instance !== 'string' || !/^modbus\.\d+$/.test(instance)) return null;
    const holding = name => `${instance}.holdingRegisters.${name.slice(0, 4)}_${name}_rw`;
    const input = name => `${instance}.inputRegisters.${Number(name.slice(0, 4))}_${name}_r`;
    return {
        instance, mode: holding('1500_Systemparameter_operating_mode'),
        targets: Object.fromEntries(CHANNELS.map(key => {
            if (cooling.includes(key)) {
                const n = key.slice(2);
                return [key, holding(`${addresses[key]}_Erweiterte_Systemparameter_set_flow_temperature_cc_${n}_hk_${n}`)];
            }
            const suffix = key === 'DHW' ? 'dhw' : 'hk_' + key.slice(2);
            return [key, holding(`${addresses[key]}_Systemparameter_comfort_temperature_${suffix}`)];
        })),
        outside: input('0506_Systemwerte_outside_temperature'),
        flow: input('0514_Systemwerte_actual_flow_temperature'),
        buffer: input('0517_Systemwerte_actual_buffer_temperature'),
        water: input('0521_Systemwerte_actual_temperature_dhw'),
        locks: {
            Anlagenfehler: input('2503_Systemstatus_fault_status'),
            Busfehler: input('2504_Systemstatus_bus_status'),
            Abtauung: input('2505_Systemstatus_defrost_initiated'),
            Kühlung: input('2519_Systemstatus_cooling_mode'),
            'NHZ 1': input('2524_Systemstatus_nhz_1'),
            'NHZ 2': input('2525_Systemstatus_nhz_2'),
            'NHZ 1+2': input('2526_Systemstatus_nhz_1_2')
        }
    };
}

function sources(config) {
    const p = isgProfile(config.heatPumpIsgInstance);
    if (!p) return [];
    const sensors = cooling.flatMap(key => {
        const prefix = circuitPrefix(key) + 'Cooling';
        if (!['active', 'preview'].includes(config[prefix + 'Mode'])) return [];
        const rooms = config[prefix + 'Rooms'];
        return [config[prefix + 'FlowId'], config[prefix + 'PermitId'],
            ...(Array.isArray(rooms) ? rooms.flatMap(row => [row?.temperatureId, row?.humidityId]) : [])];
    });
    // Retain readback even for disabled channels with a pending return.
    return [p.mode, ...Object.values(p.targets), ...Object.values(p.locks), ...sensors,
        p.outside, p.flow, p.buffer, p.water, ...circuits.map(key => config[circuitPrefix(key) + 'RoomId'])].filter(validId);
}

function fresh(state, now, maxAgeS, instance) {
    if (!state || state.ack !== true || (state.q !== undefined && state.q !== 0)
        || !inRange(state.ts, now - maxAgeS * 1000, now + 1000)
        || (instance && state.from !== `system.adapter.${instance}`)) return null;
    return Number.isFinite(state.val) ? state.val : null;
}

// A forecast can only reduce a cheap-grid request. Count complete, matched
// future quarters, not today's daily total or already elapsed generation.
function forecastSurplus(get, now, until) {
    const updated = get('Forecast.LastUpdate');
    if (!inRange(updated, now - 20 * 60000, now + 1000)
        || !(get('Forecast.Confidence_pct') >= 75)) return null;
    const first = Math.floor(now / 900000) * 900000 + 900000;
    const end = Math.min(until ?? Infinity, first + 16 * 3600000);
    function series(key) {
        const slots = new Map();
        const values = JSON.parse(get(`Forecast.${key}_48h_JSON`));
        if (!Array.isArray(values)) return slots;
        for (const point of values) {
            if (point?.timestamp < first || point?.timestamp >= end) continue;
            const valid = !slots.has(point?.timestamp) && point?.source !== 'unavailable'
                && inRange(point?.valueW, 0, 1000000);
            slots.set(point?.timestamp, valid ? point.valueW : null);
        }
        return slots;
    }
    try {
        const pv = series('PV'), base = series('Baseload');
        let wh = 0;
        for (let ts = first; ts < end; ts += 900000) {
            if (!Number.isFinite(pv.get(ts)) || !Number.isFinite(base.get(ts))) return null;
            wh += Math.max(0, pv.get(ts) - base.get(ts)) / 4;
        }
        return Math.round(wh) / 1000;
    } catch { return null; }
}

function eligibleBase(key, value) {
    if (cooling.includes(key)) return inRange(value, 18, 25) && value === round(value);
    return inRange(value, key === 'DHW' ? 35 : 16, key === 'DHW' ? 60 : 25) && value === round(value);
}

function decideChannel(key, config, env, read, last) {
    const water = key === 'DHW';
    const prefix = water ? 'heatPumpDhw' : circuitPrefix(key);
    const type = config[`${prefix}Type`];
    if (water ? config.heatPumpDhwShiftEnabled !== true : !['floor', 'radiator'].includes(type)) return invalid('Aus');
    const base = config[`${prefix}BaseC`];
    if (!eligibleBase(key, base)) return invalid('Normalwert prüfen');
    const normal = reason => ({base, target: base, valid: true, source: 'normal', reason});
    const shift = (target, reason, source) => ({base, target: round(target), valid: true, source, reason});
    const {tariff, highInMin, pv, grid, sunny, profile: p, settings} = env;
    if (water) {
        const temperature = read(config.heatPumpDhwTemperatureId || p.water);
        const rise = config.heatPumpDhwRiseK;
        if (!inRange(temperature, 1, 90) || !inRange(rise, 0.5, 5) || !inRange(settings.waterC, 10, 80))
            return invalid('Warmwasserfühler oder Grenze prüfen');
        // No reduction, no hygiene schedule changes, no request above 55 °C.
        const target = Math.min(55, settings.waterC, base + rise);
        if (target <= base || temperature >= target - (last?.target === target ? 0 : 1))
            return normal('Warmwasser ausreichend');
        if (env.waterHeaterW > 0) return normal('Warmwasser-Heizstab aktiv');
        if (pv) return shift(target, 'PV für Warmwasser', 'pv');
        if (tariff === 'low' && grid && !sunny) return shift(target, 'Warmwasser im NT', 'grid');
        return normal(sunny && tariff === 'low' ? 'PV erwartet' : 'WPM übernimmt Warmwasser');
    }
    const roomId = config[`${prefix}RoomId`];
    const room = validId(roomId) && !Object.values(p.targets).includes(roomId) ? read(roomId, true) : null;
    const min = config[`${prefix}FloorC`];
    if (!inRange(room, 5, 40) || !inRange(min, 15, base)) return invalid('Raumfühler oder Komfortgrenze prüfen');
    // Older installations retain shared values. A malformed override only
    // inhibits this circuit, including when a previously owned shift must end.
    const custom = config[prefix + 'Custom'];
    if (custom !== undefined && typeof custom !== 'boolean') return invalid('Heizkreiseinstellungen prüfen');
    const setting = field => config[(custom ? prefix : 'heatPump') + field];
    const tariffRise = setting('TariffRiseK'), pvRise = setting('PvRiseK'), drop = setting('HighDropK');
    const floor = type === 'floor';
    const lead = setting(floor ? 'FloorLeadMin' : 'RadiatorLeadMin');
    if (!inRange(tariffRise, 0, 1) || !inRange(pvRise, 0, 1.5) || !inRange(drop, 0, 1)
        || !inRange(lead, 0, floor ? 240 : 120)) return invalid('Heizkreiseinstellungen prüfen');
    // Stop immediately at the comfort floor. Use a small deadband on re-entry.
    if (tariff === 'high' && !pv) {
        const reduced = Math.max(min, base - drop);
        if (reduced >= base || room <= min + (last?.source === 'ht' ? 0 : 0.2))
            return normal('Komfortgrenze im HT');
        return shift(reduced, 'HT · Wärme nutzen', 'ht');
    }
    const flow = read(p.flow), buffer = read(config.heatPumpBufferTemperatureId || p.buffer);
    const outside = read(p.outside);
    if (!inRange(flow, 0, 95) || !inRange(buffer, 0, 95) || !inRange(outside, -50, 60)
        || !inRange(settings.bufferC, 5, 80)) return invalid('Vorlauf, Puffer oder Außentemperatur prüfen');
    if (outside >= 18 || buffer >= settings.bufferC || flow >= config.heatPumpFlowMaxC)
        return normal('Heizgrenze, Vorlauf oder Pufferziel erreicht');
    const rise = pv ? pvRise : tariffRise;
    const target = Math.min(26, base + rise);
    if (rise === 0 || room >= target - (last?.target === target ? 0 : 0.2)) return normal('Raumziel erreicht');
    if (pv) return shift(target, 'PV-Überschuss', 'pv');
    const beforeHigh = tariff === 'standard' && highInMin > 0 && highInMin <= lead && env.cheaperThanHigh;
    if (tariff !== 'low' && !beforeHigh) return normal('Normalbetrieb');
    if (sunny && tariff === 'low') return normal('PV erwartet · Nachtanhebung entfällt');
    if (!grid) return normal(env.gridReason);
    return shift(target, beforeHigh ? `Vorheizen · HT in ${Math.ceil(highInMin)} min` : 'Niedertarif', 'grid');
}

// Cooling is a separate, opt-in PV shift. The WPM must already be cooling.
// Each room contributes its own paired readings, including rooms without demand.
function decideCooling(key, config, env, readSensor, last) {
    const prefix = circuitPrefix(key);
    const field = name => config[prefix + 'Cooling' + name];
    const mode = field('Mode');
    if (!['active', 'preview'].includes(mode)) return invalid('Aus');
    if (config[prefix + 'Type'] !== 'floor') return invalid('Nur Fußbodenkühlung');
    const base = field('BaseC'), desired = field('FlowTargetC'), goal = field('RoomTargetC');
    const margin = field('MarginK'), rooms = field('Rooms');
    if (!eligibleBase(key, base) || !inRange(desired, 18, base) || !inRange(goal, 20, 30)
        || !inRange(margin, 2, 10)) return invalid('Kühlgrenzen prüfen');
    if (!Array.isArray(rooms) || !rooms.length) return invalid('Raumfühler fehlen');
    const used = new Set([...Object.values(env.profile.targets), ...Object.values(env.profile.locks), env.profile.mode]);
    function sensor(id, kind) {
        if (!validId(id) || used.has(id)) return null;
        used.add(id);
        return readSensor(id, kind);
    }
    const flow = sensor(field('FlowId'), 'flow');
    if (!inRange(flow, 18, 35)) return invalid('Kreisvorlauf fehlt oder außerhalb 18–35 °C');
    let dew = -Infinity, hottest = -Infinity;
    for (const row of rooms) {
        const temp = sensor(row?.temperatureId, 'room'), rh = sensor(row?.humidityId, 'room');
        if (!inRange(temp, 5, 40) || !inRange(rh, 1, 100)) return invalid('Raumtemperatur oder Feuchte prüfen');
        const gamma = Math.log(rh / 100) + 17.62 * temp / (243.12 + temp);
        dew = Math.max(dew, 243.12 * gamma / (17.62 - gamma));
        hottest = Math.max(hottest, temp);
    }
    const limit = Math.max(18, Math.ceil((dew + margin) * 10) / 10);
    const info = 'Taupunkt ' + dew.toFixed(1) + ' °C · Grenze ' + limit + ' °C';
    if (flow < limit || base < limit) return invalid(info + ' · Taupunktschutz vor Ort prüfen');
    // A communication heartbeat or operating mode is not a safety permit.
    const unrelated = [config.heatPumpConnectionId, config.heatingCoolingActiveId, config.heatingCoolingHeartbeatId,
        config.heatPumpPowerId, config.heatPumpSgReadyStateId];
    const permitted = !unrelated.includes(field('PermitId')) && sensor(field('PermitId'), 'permit') === 1;
    if (mode === 'active' && !permitted) return invalid('Lokale Taupunktfreigabe fehlt · ' + info);
    const preview = mode === 'preview' ? 'Vorschau · ' : '';
    const demand = hottest > goal + (last?.source === 'pv' ? 0 : 0.3);
    const target = demand && env.pv ? Math.max(limit, Math.ceil(desired * 10) / 10) : base;
    const reason = !demand ? 'Raumziel erreicht' : !env.pv ? 'Kein PV-Überschuss'
        : target < base ? 'PV-Kühlung' : 'Keine Absenkung möglich';
    return {valid: true, base, target, source: target < base ? 'pv' : 'normal',
        previewOnly: mode === 'preview', reason: preview + reason + ' · ' + info};
}

function planSetpoints(config, facts, get, now, previous = {}) {
    const p = isgProfile(config.heatPumpIsgInstance);
    if (!p) return invalid('ISG-Instanz eintragen, z. B. modbus.6');
    if (!facts.valid) return invalid(facts.reason);
    const {settings, price, highAt, highCt} = facts;
    if (!inRange(settings.ageS, 5, 3600) || !inRange(settings.tempAgeS, 10, 7200)
        || !inRange(settings.onW, 1, 100000) || !inRange(settings.offW, 0, settings.onW - 1)
        || !inRange(settings.holdS, 60, 3600) || !inRange(config.heatPumpPvRiseK, 0, 1.5)
        || !inRange(config.heatPumpTariffRiseK, 0, 1) || !inRange(config.heatPumpHighDropK, 0, 1)
        || !inRange(config.heatPumpForecastKWh, 0, 100) || !inRange(config.heatPumpFlowMaxC, 25, 55)
        || !inRange(config.heatPumpFloorLeadMin, 0, 240) || !inRange(config.heatPumpRadiatorLeadMin, 0, 120)
        || !inRange(config.heatPumpGridReserveW, 500, 12000)) return invalid('Grenzen und Zeitfenster prüfen');
    const read = (id, room = false) => fresh(get(id), now,
        room ? Math.min(3600, settings.tempAgeS) : Math.min(120, settings.ageS, settings.tempAgeS),
        id.startsWith(`${p.instance}.`) ? p.instance : null);
    if (read(p.mode) !== 3) return invalid('WPM-Komfortbetrieb (3) fehlt oder ist veraltet');
    const status = read(p.locks.Kühlung);
    if (![0, 1].includes(status) || (facts.externalCooling !== undefined && facts.externalCooling !== (status === 1)))
        return invalid('Kühlstatus fehlt oder widersprüchlich');
    for (const [label, id] of Object.entries(p.locks)) {
        if (label === 'Kühlung') continue;
        if (read(id) !== 0) return invalid(`${label} aktiv oder Rückmeldung ungültig`);
    }
    if (status === 1) {
        const readSensor = (id, kind) => {
            const state = get(id);
            const age = kind === 'room' ? Math.min(300, settings.tempAgeS) : Math.min(120, settings.ageS, settings.tempAgeS);
            return fresh(kind === 'permit' && state?.val === true ? {...state, val: 1} : state,
                now, age, id.startsWith(p.instance + '.') ? p.instance : null);
        };
        // Do not reclaim any heater allocation or carry over a heating PV latch.
        const exportW = Math.min(facts.exportW, facts.generationW);
        const channels = {};
        for (const key of CHANNELS) {
            // Preview, denied writes and pending returns must never qualify a
            // fresh start for the lower continuation thresholds.
            const last = previous.pvOwned?.includes(key) ? previous.channels?.[key] : null;
            const pv = exportW >= settings.onW || (last?.source === 'pv' && exportW > 0 && exportW >= settings.offW);
            channels[key] = cooling.includes(key) ? decideCooling(key, config, {profile: p, pv}, readSensor, last)
                : invalid('WPM kühlt');
        }
        return {valid: true, channels, gridW: 0, budgetReady: true, settings, reason: 'WPM kühlt · nur PV'};
    }
    const tariff = price.valid ? price.gridLevel : null;
    const highInMin = highAt ? (highAt - now) / 60000 : null;
    const forecast = tariff === 'low' ? forecastSurplus(facts.own, now, highAt) : null;
    const sunny = config.heatPumpForecastKWh > 0 && forecast !== null && forecast >= config.heatPumpForecastKWh;
    // A confirmed heat pump may itself have absorbed the export. Credit
    // only its measured increase while continuing, never for a new start.
    const continuing = previous.pv && facts.power.scope === 'total' && previous.pvOwned?.some(key =>
        read(p.targets[key]) === previous.channels[key].target);
    const pvBaseW = continuing ? previous.pvBaseW : facts.power.watts;
    const absorbed = continuing ? Math.max(0, facts.power.watts - pvBaseW) : 0;
    const pvW = Math.min(facts.generationW, facts.availableW + absorbed);
    const startPv = Math.min(facts.availableW, facts.generationW) >= settings.onW;
    const keepPv = facts.availableW >= -100 && pvW > 0 && pvW >= settings.offW;
    const pv = startPv || previous.pv === true && keepPv;
    const reserve = config.heatPumpGridReserveW;
    const gridReason = !facts.cheapAllowed ? 'Wärmestrategie oder Preisgrenze sperrt'
        : facts.power.scope !== 'total' ? 'Netzanhebung braucht WP-Gesamtmessung'
            : reserve > facts.gridMaxW || facts.power.watts > reserve ? 'WP-Netzbudget reicht nicht' : '';
    const env = {profile: p, settings, tariff, highInMin, sunny, grid: !gridReason,
        gridReason, cheaperThanHigh: Number.isFinite(highCt) && price.totalCt < highCt, waterHeaterW: facts.waterHeaterW};
    const channels = {};
    for (const key of CHANNELS) {
        const last = previous.channels?.[key];
        const channelPv = startPv || pv && last?.source === 'pv';
        channels[key] = cooling.includes(key) ? invalid('WPM kühlt nicht')
            : decideChannel(key, config, {...env, pv: channelPv}, read, last);
    }
    const gridW = Object.values(channels).some(x => x.source === 'grid') ? reserve : 0;
    return {valid: true, tariff, highInMin, pv, pvBaseW, forecast, channels, gridW, settings,
        budgetReady: gridW === 0 || facts.heaterGridW + gridW <= facts.gridMaxW,
        reason: !price.valid ? 'Preis unbekannt · nur PV' : ({low: 'NT', high: 'HT', standard: 'ST'})[tariff] || 'Ohne Tarifstufe'};
}

module.exports = {CHANNELS, addresses, isgProfile, sources, fresh, eligibleBase, planSetpoints, forecastSurplus};
