// Timer delegates are supplied by the production or isolated VM sandbox.
const engineTimers = {
    setTimeout: typeof setTimeout === 'function' ? setTimeout : undefined,
    clearTimeout: typeof clearTimeout === 'function' ? clearTimeout : undefined
};
/*
 * EMS V0.7 – Vollstaendig abgeglichene EV-/EHZ-Simulation
 *
 * HISTORIE
 * 0.17.0-alpha.68 - Optionale temperaturgestufte Mindestreserve fuer Speicherplanung und Regelung.
 * 0.17.0-alpha.67 - Bestaetigte Ziel-SoC-Uebergabe und einheitliche Wallbox-Leerlauftoleranz im zentralen Budget.
 * 0.17.0-alpha.66 - Ungenutzte Wallboxen im Parallelbetrieb bestaetigt AUS halten.
 * 0.17.0-alpha.65 - Bestaetigte Prioritaetsuebergabe im Wallbox-Parallelbetrieb.
 * 0.17.0-alpha.58 - Unbekannte EHZ-Temperaturen und nachvollziehbare Quellendiagnose.
 * 0.17.0-alpha.55 - Laufende parallele Mindestladung bei Peer-Nachlauf erhalten.
 * 0.17.0-alpha.51 - Abgesteckte elektrisch ruhende Fremd-Wallbox beendet keine bestaetigt aktive EMS-Ladung.
 * 0.17.0-alpha.50 - Rekonstruierbare kompakte produktive DecisionRecords mit Vollsnapshots und Deltas.
 * 0.17.0-alpha.49 - Getrennte Netzquellen-Diagnosevertraege und zeitstabiler Produktivsnapshot-Vergleich.
 * 0.17.0-alpha.47 - SMA-Gesamtnetzwerte bis 30 s gueltig; Ausgang, Phasenbudget und Diagnose abgestimmt.
 * 0.17.0-alpha.46 - Startphasenwahl nach realem Budget fuer bestaetigt gestoppte Zielwallbox.
 * 0.17.0-alpha.45 - Veraltete Schrittwartebedingung bei Ersetzen offener Strombefehle entfernen.
 * 0.17.0-alpha.44 - Gemessene 1-A-Nachfuehrung mit unabhaengiger elektrischer Schrittantwort.
 * 0.17.0-alpha.43 - Reale Phasenbudget-Qualifikation und Totband-begrenzte Stromkorrektur.
 * 0.17.0-alpha.42 - Gemessene Leistungsfreigabe und qualifizierte Uebergabe nach Abstecken.
 * 0.17.0-alpha.41 - Erwartete go-e-Phasenpause ohne zusaetzlichen Fehlerstopp.
 * 0.17.0-alpha.38 - Produktive Diagnose und deaktiviertes Phasenfolge-Beispiel.
 * 0.17.0-alpha.37 - Warmwasserschutz, Prognose-/SQL-Qualitaet und gemeinsame Schatten-Zeitzuordnung abgesichert.
 * 0.17.0-alpha.36 - qualifizierte Fahrzeuguebergabe ohne erneuten allgemeinen Starttimer.
 * 0.17.0-alpha.35 - manuelle Fahrzeugprioritaet loest bestaetigte Einzel-Wallbox-Uebergabe aus.
 * 0.17.0-alpha.34 - bestaetigte elektrische Abschaltung und begrenzte Sequenz-Wiederaufnahme.
 * 0.17.0-alpha.33 - bedarfbegrenzte Waermezuteilung und gemeinsame PV-Reserve-/Wallboxplanung.
 * 0.17.0-alpha.30 - Warmwasserreserve, Folgetagsbedarf und guenstige Waermefenster.
 * 0.17.0-alpha.29 - Schatten-Schutzquellen und Modul-3-Speicherplanung.
 * 0.17.0-alpha.28 - Quellenqualitaet, Startresetdiagnose, SQL-Vorabpruefung und BHKW-Plausibilitaet.
 * 0.17.0-alpha.26 - Fahrzeuge ohne Abfahrt warten auf nutzbare PV der kommenden 48 Stunden; keine kuenstliche 24-Stunden-Ladefrist.
 * 0.17.0-alpha.25 - preisoptimierte Netzladefenster fuer Speicher und Autos bis zum realen Ausgang; gemessene Fahrzeug-Energiebudgets.
 * 0.17.0-alpha.21 - tolerante Wallbox-Leistungsmessung, konsistente Schattenantwort und SQL-Auswertung.
 * 0.17.0-alpha.20 - sekundliche Speicherregelung, Mehrfahrzeugplan und isoliertes Wallbox-Ausgangsmodell.
 * 0.17.0-alpha.18 - korrigierte PV-Restbilanz nach Wallboxbegrenzung und Fahrplan-Quelldiagnose.
 * 0.17.0-alpha.17 - koordinierter Speicher, zwei Heizkreise und passive WP-Empfehlung.
 * 0.17.0-alpha.16 - passive Debug-Snapshots, Ereignisse und begrenzter Leistungsverlauf.
 * 0.17.0-alpha.15 - geprüfte Start-/Stopp-Übergaben, produktive Budgetauswahl und EHZ-Nachführung.
 * 0.17.0-alpha.14 - eigene Ausschaltverzoegerung fuer kurze Leistungsdellen.
 * 0.17.0-alpha.13 - praxisgerechte konfigurierbare Frischefrist fuer go-e-Messwerte.
 * 0.17.0-alpha.12 - eindeutige einmalige Abschaltdiagnose mit konkretem Messwert.
 * 0.17.0-alpha.11 - Restart-Handoff wartet auf nach dem Neustart frisch berechneten Fahrplan.
 * 0.17.0-alpha.10 - dauerhafte Abschaltdiagnose fuer produktive Wallboxausgaenge.
 * 0.17.0-alpha.9 - Startsequenz bis zur bestaetigten Ladefreigabe gegen weiche Sollwertspruenge geschuetzt.
 * 0.17.0-alpha.8 - 50/50-Laufzeitschalter von der sicheren Kombinationsfreigabe getrennt.
 * 0.17.0-alpha.7 - Restart-Handoff endet erst nach stabilen frischen EMS-Daten.
 * 0.17.0-alpha.6 - Restart-Handoff startet Mindestlaufzeit auch im Echtzeitregler neu.
 * 0.17.0-alpha.5 - sinkendes Soll ersetzt offenen Amperebefehl ohne Wallbox-Stopp.
 * 0.17.0-alpha.4 - produktive 1-/3-Phasenrueckmeldung; neue Mindestlaufzeit nach Restart-Uebergabe.
 * 0.17.0-alpha.3 - kurzer Sollwertschutz nach erfolgreicher Restart-Uebergabe.
 * 0.17.0-alpha.2 - stabile 50/50-Schwellen und frische SoC-Ableitungen vor Restart-Uebergabe.
 * 0.17.0-alpha.1 - AP2-Adminfelder mit JSON-Migration; zentrale HA-Grenze;
 *                  rueckmeldungsgefuehrte Wallbox/EHZ-Verteilung, schnelle
 *                  EHZ-Einspeisenachfuehrung und Restart-Uebergabe.
 * 0.16.0-alpha.2 - Laufende Produktiv-Wallbox sperrt erneute Startverzoegerung;
 *                  Diagnoseobjekte folgen der realen Mindestlaufzeit.
 * 0.16.0-alpha.1 - Sequenzielle Produktivsteuerung aller drei Wallboxen mit
 *                  bestaetigter Uebergabe; EHZ bleibt paralleler Feinregler.
 * 0.15.5 - Sichere Wiederuebernahme einer zuvor EMS-eigenen, noch aktiven
 *          Wallbox nach ungeplantem Adapterneustart.
 * 0.15.4 - Produktive Mindestlaufzeit an den real bestaetigten Wallbox-Ausgang
 *          gekoppelt; Start- und Laufzeit-Countdowns je Wallbox ergaenzt.
 * 0.15.3 - Wallbox-Startverzoegerung, Startreserve und Mindestlaufzeit;
 *          nicht nutzbares Wallbox-Budget faellt an den EHZ-Feinregler zurueck.
 * 0.15.2 - Leere Fahrzeug-Abfahrtszeit bedeutet keine Abfahrt und begrenzt
 *          die PV-Planung nicht mehr.
 * 0.15.1 - Statischer §14a-Binaerkontakt mit konfigurierbarem Festlimit;
 *          bei parallelem EEBUS-LPC gilt automatisch das strengere Limit.
 * 0.15.0 - EEBUS-LPC als gemeinsames §14a-Budget fuer Waermepumpe und
 *          Wallboxen; richtungsrichtige HA-Pruefung aus Phasenleistungen.
 *          Reale Phasenumschaltung bleibt beim externen Skript.
 * 0.8.0 - Fahrplan als Freigabe, reale Mehr-PV-Nutzung, Wallbox-Ampere-
 *          Quantisierung und getrennte 2-s-/10-s-Regelkreise.
 * 0.7.0 - 50/50-Aufteilung mit 4/3-kW- bzw. 9/8-kW-Hysterese in
 *         Prognose und Echtzeit; bestehende Fahrzeugprioritaet und direkte
 *         Phasenerkennung aus go-e-Messwerten uebernommen.
 * 0.6.0 - Simulierter my-PV-Trinkwasser-Controller mit 9-kW-Grenze,
 *         Temperaturschutz und Leistungskennlinie aus dem Bestandsskript.
 * 0.5.0 - Vehicle-Manager fuer drei Wallboxen mit Anschluss, Freigabe,
 *         Min-/Ziel-SoC, Energiebedarf, Abfahrtszeit und Pflichtladung.
 * 0.4.0 - Simulierter NVP-Echtzeitregler im Zwei-Sekunden-Takt. Der Fahrplan
 *         gibt Freigaben/Obergrenzen vor; Batterie, my-PV und Wallboxen
 *         erhalten berechnete Sollwerte, ohne reale Aktoren zu beschreiben.
 * 0.3.2 - Versionsmeldungen des Adapters vereinheitlicht.
 * 0.3.1 - Konfigurierbare Mindestgrundlast verhindert unplausible
 *         Nullwerte nach Abzug historischer flexibler Verbraucher.
 * 0.3.0 - Unveraenderte Beobachterlogik in eigenstaendige Module fuer
 *         Kern, Historie, Prognose, Planung, Beobachtung und Start getrennt.
 * 0.2.10 - Aufbewahrung der EMS-eigenen SQL-Ausgaenge auf 90 Tage
 *          begrenzt; Eingangs- und Prognoselogik unveraendert.
 * 0.2.9 - SQL-Historie speicherschonend: Datenpunkte nacheinander und
 *         84 Tage in Sieben-Tage-Bloecken statt paralleler Grossabfragen.
 * 0.2.7 - Batterie wird im verbleibenden PV-Ueberschuss rueckwaerts auf
 *         das spaetestmoegliche sichere Ladefenster verschoben.
 * 0.2.6 - Wallboxplanung mit Fahrzeug-SoC/Ziel/Freigabe; parallele
 *         Verteilung zwischen Trinkwasser-Heizstab und Wallbox;
 *         ereignisgesteuerte, entprellte Neuplanung.
 * 0.2.5 - Dreistufige PV-Ladung der Batterie: morgens 70 %, nachmittags
 *         90 %, spaete Abschlussladung auf 100 % mit Zeitreserve.
 * 0.2.4 - Eigenverbrauchsentladung bei festem Tarif: PV-geladene Energie
 *         darf prognostizierten Netzbezug bis zum Mindest-SoC ersetzen.
 *         Zusaetzliche Kennzahlen zur Bewertung von 10 kWh und 2,4 kW.
 * 0.2.3 - PV-Prognose ohne doppelte kWp-Skalierung; Hauslast und
 *         flexible-lastbereinigte Grundlast als getrennte Prognosen.
 * 0.2.2 - my-PV-Historie nur ueber den historisierten Gesamtwert
 *         javascript.0.ehz.power; keine SQL-Abfragen der Modbus-Ausgaenge.
 * 0.2.1 - ECharts-kompatible json_chart-Objekte fuer Prognosen und Fahrplaene.
 * 0.2.0 - Bedingter 48-h-Gerätefahrplan fuer Batterie (10 kWh,
 *         +/-2,4 kW), zwei my-PV-Heizstaebe, PV-Boost und drei
 *         Wallboxen. Wallboxen werden nur geplant, wenn ein Auto steckt.
 *         Liste alter Objekte unter System.ObsoleteObjects_JSON.
 * 0.1.2 - PV-Historie nur noch Lernbasis; Grundlast aus Wohnhaus 1,
 *         Wohnhaus 2, Diele und Wohnung; Profile je Wochentag/Feiertag;
 *         Energiepreis und Netzentgelt getrennt aktivierbar.
 * 0.1.1 - 48-h-Wetter- und PV-Prognose fuer fuenf PV-Flaechen.
 * 0.1.0 - Erster reiner Beobachtungsmodus.
 *
 * Grundsatz: Historie vor Prognose vor Empfehlung.
 * - liest ausschließlich bestehende Anlagenwerte
 * - bildet aus vier Unterzaehlern getrennte Viertelstundenprofile
 *   fuer jeden Wochentag und fuer Feiertage
 * - zieht konfigurierbar flexible Verbraucher aus der Grundlast ab
 * - nutzt PV-Historie nur als Lernbasis, nicht als Prognoseersatz
 * - erstellt eine rollierende 48-h-Prognose aus realer Open-Meteo-
 *   Einstrahlung fuer alle fuenf PV-Flaechen, Temperatur und Wind
 * - schreibt nur unter 0_userdata.0.EMS.Observer
 * - schaltet weder Wallboxen noch Heizstäbe noch Wärmepumpe
 *
 * Vor dem Start als neues JavaScript-Skript in ioBroker einfuegen.
 */

'use strict';

const BATTERY_FORECAST_RESERVE_SOC = 20;
const BATTERY_FORECAST_LOW_SOC_MS = 6 * 3600000;

const CFG = {
    // Wird vom Adapter-Laufzeitmodul vor dem Start durch dessen Namespace ersetzt.
    root: '__ADAPTER_ROOT__',
    sqlInstance: 'sql.0',
    historyDays: Math.max(7, Math.min(365, Number(nativeConfig.historyDays ?? 84) || 84)),
    minHistorySamples: 1344, // mindestens 14 vollstaendige Tage
    forecastSlots: 192,
    dataMaxAgeMs: 120000,
    refreshSeconds: 10,
    forecastRefreshMinutes: 15,

    dp: {
        pvPower: '__DP_PV_POWER__',
        bhkwPower: '__DP_BHKW_POWER__',
        bhkwEnergy: '__DP_BHKW_ENERGY__',
        gridImport: '__DP_GRID_IMPORT__',
        gridExport: '__DP_GRID_EXPORT__',
        outsideTemp: '__DP_OUTSIDE_TEMP__',
        dhwTemp: '__DP_DHW_TEMP__',
        energyPriceSeries: '__DP_ENERGY_PRICE_SERIES__',
        gridFeeSeries: '__DP_GRID_FEE_SERIES__',
        dynamicEnergyPriceEnabled: '__DP_DYNAMIC_ENERGY_ENABLED__',
        dynamicGridFeeEnabled: '__DP_DYNAMIC_GRID_ENABLED__',
        holidayToday: '__DP_HOLIDAY_TODAY__',
        holidayTomorrow: '__DP_HOLIDAY_TOMORROW__',
        holidayAfterTomorrow: '__DP_HOLIDAY_AFTER_TOMORROW__',
        weatherHourlyBase: '__DP_WEATHER_HOURLY_BASE__',
        weatherQuarterHourBase: '__DP_WEATHER_QUARTER_HOUR_BASE__',
        pvForecastBase: '__DP_PV_FORECAST_BASE__',
        haFreePower: '__DP_HA_FREE_POWER__',
        haCritical: '__DP_HA_CRITICAL__',
        par14a: '__DP_PAR14A__',
        par14aLimit: '__DP_PAR14A_LIMIT__',
        lpcState: '__DP_LPC_STATE__',
        lpcLimit: '__DP_LPC_LIMIT__',
        lppState: '__DP_LPP_STATE__',
        lppLimit: '__DP_LPP_LIMIT__',
        heatPumpPower: '__DP_HEAT_PUMP_POWER__',
        heatPumpBufferTemp: '__DP_HEAT_PUMP_BUFFER_TEMP__',
        heatPumpDhwTemp: '__DP_HEAT_PUMP_DHW_TEMP__',
        batterySoc: '__DP_BATTERY_SOC__',
        batteryPower: '__DP_BATTERY_POWER__',
        batteryAcPower: '__DP_BATTERY_AC_POWER__',
        wallboxCar: ['__DP_WB0_CAR__', '__DP_WB1_CAR__', '__DP_WB2_CAR__'],
        wallboxSocEnergy: ['__DP_WB0_SOC_ENERGY__', '__DP_WB1_SOC_ENERGY__', '__DP_WB2_SOC_ENERGY__'],
        wallboxSocMeasuredAt: ['__DP_WB0_SOC_MEASURED_AT__', '__DP_WB1_SOC_MEASURED_AT__', '__DP_WB2_SOC_MEASURED_AT__'],
        wallboxSoc: [
            '__DP_WB0_SOC__', '__DP_WB1_SOC__', '__DP_WB2_SOC__'
        ],
        wallboxSocTarget: [
            '__DP_WB0_TARGET__', '__DP_WB1_TARGET__', '__DP_WB2_TARGET__'
        ],
        wallboxSocRelease: [
            '__DP_WB0_RELEASE__', '__DP_WB1_RELEASE__', '__DP_WB2_RELEASE__'
        ],
        wallboxManualMinCurrent: [
            // eslint-disable-next-line no-constant-binary-expression -- engine-loader replaces this mapping token before evaluation.
            '__DP_WB0_AMIN__' || 'javascript.0.ev.amin0',
            // eslint-disable-next-line no-constant-binary-expression -- engine-loader replaces this mapping token before evaluation.
            '__DP_WB1_AMIN__' || 'javascript.0.ev.amin1',
            // eslint-disable-next-line no-constant-binary-expression -- engine-loader replaces this mapping token before evaluation.
            '__DP_WB2_AMIN__' || 'javascript.0.ev.amin2'
        ],
        wallboxMinSoc: [
            // eslint-disable-next-line no-constant-binary-expression -- engine-loader replaces this mapping token before evaluation.
            '__DP_WB0_MIN_SOC__' || 'javascript.0.ev.socmin0',
            // eslint-disable-next-line no-constant-binary-expression -- engine-loader replaces this mapping token before evaluation.
            '__DP_WB1_MIN_SOC__' || 'javascript.0.ev.socmin1',
            // eslint-disable-next-line no-constant-binary-expression -- engine-loader replaces this mapping token before evaluation.
            '__DP_WB2_MIN_SOC__' || 'javascript.0.ev.socmin2'
        ],
        wallboxAllow: [
            // eslint-disable-next-line no-constant-binary-expression -- engine-loader replaces this mapping token before evaluation.
            '__DP_WB0_ALLOW__' || 'javascript.0.ev.alw0',
            // eslint-disable-next-line no-constant-binary-expression -- engine-loader replaces this mapping token before evaluation.
            '__DP_WB1_ALLOW__' || 'javascript.0.ev.alw1',
            // eslint-disable-next-line no-constant-binary-expression -- engine-loader replaces this mapping token before evaluation.
            '__DP_WB2_ALLOW__' || 'javascript.0.ev.alw2'
        ],
        wallboxPhases: [
            // eslint-disable-next-line no-constant-binary-expression -- engine-loader replaces this mapping token before evaluation.
            '__DP_WB0_PHASES__' || 'javascript.0.ev.pha0',
            // eslint-disable-next-line no-constant-binary-expression -- engine-loader replaces this mapping token before evaluation.
            '__DP_WB1_PHASES__' || 'javascript.0.ev.pha1',
            // eslint-disable-next-line no-constant-binary-expression -- engine-loader replaces this mapping token before evaluation.
            '__DP_WB2_PHASES__' || 'javascript.0.ev.pha2'
        ],
        wallboxPhaseCurrents: [
            // eslint-disable-next-line no-constant-binary-expression -- engine-loader replaces this mapping token before evaluation.
            ['__DP_WB0_L1_A__' || 'go-e.0.energy.phase1.ampere', '__DP_WB0_L2_A__' || 'go-e.0.energy.phase2.ampere', '__DP_WB0_L3_A__' || 'go-e.0.energy.phase3.ampere'],
            // eslint-disable-next-line no-constant-binary-expression -- engine-loader replaces this mapping token before evaluation.
            ['__DP_WB1_L1_A__' || 'go-e.1.energy.phase1.ampere', '__DP_WB1_L2_A__' || 'go-e.1.energy.phase2.ampere', '__DP_WB1_L3_A__' || 'go-e.1.energy.phase3.ampere'],
            // eslint-disable-next-line no-constant-binary-expression -- engine-loader replaces this mapping token before evaluation.
            ['__DP_WB2_L1_A__' || 'go-e.2.energy.phase1.ampere', '__DP_WB2_L2_A__' || 'go-e.2.energy.phase2.ampere', '__DP_WB2_L3_A__' || 'go-e.2.energy.phase3.ampere']
        ],
        // eslint-disable-next-line no-constant-binary-expression -- engine-loader replaces this mapping token before evaluation.
        wallboxPriority: '__DP_WB_PRIORITY__' || 'javascript.0.ev.prio',
        // eslint-disable-next-line no-constant-binary-expression -- engine-loader replaces this mapping token before evaluation.
        dhwParallelRelease: '__DP_DHW_PARALLEL_RELEASE__' || 'javascript.0.ehz.aufteilen',
        dhwTemps: [
            '__DP_DHW_TEMP1__', '__DP_DHW_TEMP2__', '__DP_DHW_TEMP3__', '__DP_DHW_TEMP4__'
        ],
        houseMetersW: [
            '__DP_HOUSE1__', '__DP_HOUSE2__', '__DP_HALL__', '__DP_APARTMENT__'
        ],
        wallboxesKW: [
            '__DP_WB0_POWER__', '__DP_WB1_POWER__', '__DP_WB2_POWER__'
        ],
        myPvDhwW: [
            '__DP_DHW_POWER1__', '__DP_DHW_POWER2__', '__DP_DHW_POWER3__'
        ],
        // Bereits vorgesehen; liefert bis zur Inbetriebnahme 0 / nicht verfügbar.
        myPvHeatingW: [
            '__DP_HEAT_POWER1__', '__DP_HEAT_POWER2__', '__DP_HEAT_POWER3__'
        ],
        // Nur dieser Gesamtwert ist derzeit in SQL historisiert.
        myPvDhwHistoryW: '__DP_DHW_HISTORY__',
        // eslint-disable-next-line no-constant-binary-expression -- engine-loader replaces this mapping token before evaluation.
        myPvDhwRelease: '__DP_DHW_RELEASE__' || 'javascript.0.ehz.freigabe',
        // eslint-disable-next-line no-constant-binary-expression -- engine-loader replaces this mapping token before evaluation.
        myPvDhwOutletTemp: '__DP_DHW_OUTLET_TEMP__' || 'modbus.4.holdingRegisters.1001_Temp1',
        // eslint-disable-next-line no-constant-binary-expression -- engine-loader replaces this mapping token before evaluation.
        myPvDhwConnection: '__DP_DHW_CONNECTION__' || 'modbus.4.info.connection',
        // Beim zweiten my-PV nach Inbetriebnahme dessen historisierten Gesamtwert eintragen.
        myPvHeatingHistoryW: '__DP_HEAT_HISTORY__'
    },

    limits: {
        myPvDhwMaxW: 9000,
        myPvHeatingMaxW: 6000,
        thermalHeaterMaxW: 15000,
        pvBoostMinExpectedW: 2500,
        pvBoostLeadSlots: 8 // zwei Stunden
    },

    pvAreas: [
        {name: '__PV_AREA1_NAME__', kwp: Number('__PV_AREA1_KWP__') || 0},
        {name: '__PV_AREA2_NAME__', kwp: Number('__PV_AREA2_KWP__') || 0},
        {name: '__PV_AREA3_NAME__', kwp: Number('__PV_AREA3_KWP__') || 0},
        {name: '__PV_AREA4_NAME__', kwp: Number('__PV_AREA4_KWP__') || 0},
        {name: '__PV_AREA5_NAME__', kwp: Number('__PV_AREA5_KWP__') || 0}
    ]
};

const DAY_TYPES = [
    'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY',
    'FRIDAY', 'SATURDAY', 'SUNDAY', 'HOLIDAY'
];

let historyProfiles = {
    pv: new Array(96).fill(null),
    houseTotal: Object.fromEntries(DAY_TYPES.map(type => [type, new Array(96).fill(null)])),
    baseload: Object.fromEntries(DAY_TYPES.map(type => [type, new Array(96).fill(null)]))
};
let historyReady = false;
let historyBuilding = false;
let historyRetryAt = null;
let historyRetryAttempts = 0;
let historyUnresolvedQueries = 0;
let forecastRebuildTimer = null;

function stateDef(id, value, type, role, unit, name) {
    const common = {name, type, role, read: true, write: false};
    if (unit) common.unit = unit;
    createState(id, value, common);
}

function configDef(id, value, type, role, unit, name) {
    const common = {name, type, role, read: true, write: true};
    if (unit) common.unit = unit;
    createState(id, value, common);
}

function createStates() {
    const r = CFG.root;
    stateDef(`${r}.Control.PhaseTest_JSON`, '{}', 'string', 'json', '', 'Ablauf und Messnachweis des Phasentests');
    stateDef(`${r}.Control.PhaseTestStatus`, 'Kein Phasentest gestartet', 'string', 'text', '', 'Phasentest');
    for (const device of ['Wallbox0', 'Wallbox1', 'Wallbox2', 'Battery.Heads.1', 'Battery.Heads.2', 'Battery.Heads.3']) {
        stateDef(`${r}.Devices.${device}.PhaseTest_JSON`, '{}', 'string', 'json', '', 'Letzter Phasentest dieses Geraets');
        stateDef(`${r}.Devices.${device}.PhaseTestStatus`, 'Noch nicht geprueft', 'string', 'text', '', 'Phasenzuordnung');
    }
    stateDef(`${r}.Diagnostics.SQLRestartRecommended`, false, 'boolean', 'indicator', '', 'SQL restart recommended');
    stateDef(`${r}.Diagnostics.SQLRestartRequest_JSON`, '{}', 'string', 'json', '', 'SQL restart recommendation (read-only)');
    stateDef(`${r}.System.Version`, '0.17.1', 'string', 'text', '', 'EMS-Version');
    stateDef(`${r}.System.Mode`, 'OBSERVER_SIMULATION', 'string', 'text', '', 'Betriebsart');
    stateDef(`${r}.System.NoActuation`, true, 'boolean', 'indicator', '', 'Keine Gerätesteuerung');
    stateDef(`${r}.System.RealOutputsEnabled`, false, 'boolean', 'indicator', '', 'Globale Freigabe reale Ausgänge');
    stateDef(`${r}.System.Status`, 'Start', 'string', 'text', '', 'Status');
    stateDef(`${r}.System.LastUpdate`, 0, 'number', 'value.time', '', 'Letzte Aktualisierung');
    stateDef(`${r}.System.DataValid`, false, 'boolean', 'indicator', '', 'Eingangsdaten gültig');
    stateDef(`${r}.System.InvalidInputs_JSON`, '[]', 'string', 'json', '', 'Ungültige Eingänge');
    stateDef(`${r}.System.MappingStatus_JSON`, '{}', 'string', 'json', '', 'AP2-Datenquellen und Migrationsstatus');
    stateDef(`${r}.System.ActiveScriptAudit_JSON`, '{}', 'string', 'json', '', 'Abgleich der aktiven EV- und EHZ-Skripte');
    stateDef(`${r}.System.ObsoleteObjects_JSON`, JSON.stringify([
        `${r}.Forecast.PV_24h_JSON`, `${r}.Forecast.HouseLoad_24h_JSON`,
        `${r}.Forecast.Price_24h_JSON`, `${r}.Forecast.Price_48h_JSON`,
        `${r}.History.GridImportSamples`, `${r}.History.GridExportSamples`,
        `${r}.Config.BatteryTargetSoC_pct`
    ]), 'string', 'json', '', 'Alte Objekte, die manuell geloescht werden koennen');

    configDef(`${r}.Config.DynamicEnergyPriceEnabled`, false, 'boolean', 'switch.enable', '', 'Dynamischen Energiepreis verwenden');
    configDef(`${r}.Config.DynamicGridFeeEnabled`, false, 'boolean', 'switch.enable', '', 'Dynamisches Netzentgelt verwenden');
    stateDef(`${r}.Config.DynamicEnergyPriceSourceStatus`, 'intern', 'string', 'text', '', 'Quelle dynamischer Energiepreis');
    stateDef(`${r}.Config.DynamicGridFeeSourceStatus`, 'intern', 'string', 'text', '', 'Quelle dynamisches Netzentgelt');
    configDef(`${r}.Config.FixedTotalPrice_ct_kWh`, 0, 'number', 'value', 'ct/kWh', 'Fester Gesamtpreis brutto bei Referenznetzentgelt');
    configDef(`${r}.Config.ReferenceGridFee_ct_kWh`, 7.19, 'number', 'value', 'ct/kWh', 'Im Gesamtpreis enthaltenes Referenznetzentgelt brutto');
    configDef(`${r}.Config.FixedEnergyComponent_ct_kWh`, 22.85, 'number', 'value', 'ct/kWh', 'Fester Preisanteil ohne Netzentgelt');
    configDef(`${r}.Config.FixedGridFee_ct_kWh`, 6.04, 'number', 'value', 'ct/kWh', 'Festes Netzentgelt');
    configDef(`${r}.Config.DynamicEnergyAdders_ct_kWh`, 9.301, 'number', 'value', 'ct/kWh', 'Aufschlaege auf Boersenpreis ohne Netzentgelt');
    configDef(`${r}.Config.WallboxesIncludedInSubmeters`, true, 'boolean', 'switch.enable', '', 'Wallboxen stecken in Unterzaehlern');
    configDef(`${r}.Config.MyPV_DHW_IncludedInSubmeters`, true, 'boolean', 'switch.enable', '', 'my-PV Trinkwasser steckt in Unterzaehlern');
    configDef(`${r}.Config.MyPV_Heating_IncludedInSubmeters`, false, 'boolean', 'switch.enable', '', 'my-PV Heizung steckt in Unterzaehlern');
    configDef(`${r}.Config.MinimumBaseload_W`, 500, 'number', 'value.power', 'W', 'Mindestgrundlast der Prognose');
    configDef(`${r}.Config.DHWParallelDistributionEnabled`, true, 'boolean', 'switch.enable', '', 'Trinkwasser und Wallbox parallel planen');
    configDef(`${r}.Config.DHWParallelMinimum_W`, 2000, 'number', 'value.power', 'W', 'Trinkwasser Mindestleistung bei paralleler Planung');
    configDef(`${r}.Config.DHWParallelStartPower1P_W`, 4000, 'number', 'value.power', 'W', '50/50 ein ab Leistung einphasig');
    configDef(`${r}.Config.DHWParallelStopPower1P_W`, 3000, 'number', 'value.power', 'W', '50/50 aus unter Leistung einphasig');
    configDef(`${r}.Config.DHWParallelStartPower3P_W`, 9000, 'number', 'value.power', 'W', '50/50 ein ab Leistung dreiphasig');
    configDef(`${r}.Config.DHWParallelStopPower3P_W`, 8000, 'number', 'value.power', 'W', '50/50 aus unter Leistung dreiphasig');
    configDef(`${r}.Config.DHWParallelShare_pct`, 50, 'number', 'value', '%', 'Anteil Trinkwasser bei paralleler Verteilung');
    configDef(`${r}.Config.SlowControlCycle_s`, 5, 'number', 'value.interval', 's', 'Regelzyklus Wallboxen und Heizstaebe');
    configDef(`${r}.Config.WallboxParallelChargingEnabled`, nativeConfig.wallboxParallelChargingEnabled === true,
        'boolean', 'switch.enable', '', 'Parallele Wallboxladung mit Mindest-SoC-Reservierung');
    configDef(`${r}.Config.WallboxNominalVoltage_V`, 230, 'number', 'value.voltage', 'V', 'Nennspannung fuer Wallbox-Ampereberechnung');
    configDef(`${r}.Config.WallboxMaxStep_A`, 6, 'number', 'value.current', 'A', 'Maximale Wallbox-Aenderung je langsamem Zyklus');
    configDef(`${r}.Config.WallboxCombinedMaxStep_A`, 1, 'number', 'value.current', 'A', 'Maximale Wallbox-Aenderung im EHZ-Kombibetrieb');
    configDef(`${r}.Config.WallboxStartReserve_W`, 300, 'number', 'value.power', 'W', 'Zusaetzlicher stabiler Ueberschuss vor Wallboxstart');
    configDef(`${r}.Config.WallboxStartDelay_s`, 30, 'number', 'value.interval', 's', 'Stabilitaetszeit vor Wallboxstart');
    configDef(`${r}.Config.WallboxMinimumRunTime_s`, 120, 'number', 'value.interval', 's', 'Mindestlaufzeit einer gestarteten Wallbox');
    configDef(`${r}.Config.WallboxStopDelay_s`, 120, 'number', 'value.interval', 's', 'Ausschaltverzoegerung bei voruebergehend zu wenig Ladeleistung');
    configDef(`${r}.Config.WallboxRestartHandoffSettle_s`, 10, 'number', 'value.interval', 's', 'Stabile EMS-Daten vor Abschluss der Restart-Uebergabe');
    configDef(`${r}.Config.WallboxMeasurementMaxAge_s`, 30, 'number', 'value.interval', 's', 'Maximales Alter der go-e-Messwerte');
    configDef(`${r}.Config.PhaseSwitchTransition_s`, 90, 'number', 'value.interval', 's', 'Toleranz nach bestaetigter go-e-Phasenumschaltung');
    configDef(`${r}.Config.DHWMaxStep_W`, 1000, 'number', 'value.power', 'W', 'Maximale Heizstab-Aenderung je langsamem Zyklus');
    configDef(`${r}.Config.DHWFastIncreaseMaxStep_W`, 3000, 'number', 'value.power', 'W', 'Schnelle EHZ-Erhoehung bei bestaetigter Einspeisung');
    configDef(`${r}.Config.DHWSettleTolerance_W`, 300, 'number', 'value.power', 'W', 'Toleranz Istleistung zum letzten EHZ-Befehl');
    configDef(`${r}.Config.DHWSettleTimeout_s`, 15, 'number', 'value.interval', 's', 'Maximale Wartezeit auf EHZ-Rueckmeldung');
    configDef(`${r}.Config.DHWCommissioningMaxPower_W`, 1000, 'number', 'value.power', 'W', 'Produktive EHZ-Leistungsgrenze fuer Inbetriebnahme');
    configDef(`${r}.Config.DHWHouseConnectionLimit_A`, 46, 'number', 'value.current', 'A', 'Legacy-EHZ-Arbeitsgrenze; aus zentraler HA-Grenze abgeleitet');
    configDef(`${r}.Config.HouseConnectionFuse_A`, 50, 'number', 'value.current', 'A', 'Physische Hausanschlusssicherung je Phase');
    configDef(`${r}.Config.HouseConnectionReserve_A`, 4, 'number', 'value.current', 'A', 'Reserve vor der Hausanschlusssicherung');
    stateDef(`${r}.Config.HouseConnectionWorkingLimit_A`, 46, 'number', 'value.current', 'A', 'Abgeleitete gemeinsame Arbeitsgrenze');
    configDef(`${r}.Config.DHWTemperatureMaxAge_min`, 60, 'number', 'value.interval', 'min', 'Maximales Alter unveraenderter Speichertemperaturen');
    configDef(`${r}.Config.WallboxPlanWithoutSoC`, false, 'boolean', 'switch.enable', '', 'Wallbox bei fehlendem Fahrzeug-SoC planen');
    configDef(`${r}.Config.PriceChargingHorizon_h`, 24, 'number', 'value.interval', 'h', 'Preisfenster für Netzladung; Fahrzeug-PV-Vorschau unabhängig 48 Stunden');
    configDef(`${r}.Config.PriceChargingMinBlock_min`, 30, 'number', 'value.interval', 'min', 'Mindestdauer preisabhängiger Ladeblöcke');
    configDef(`${r}.Config.BatteryPriceChargingEnabled`, false, 'boolean', 'switch.enable', '', 'Preisabhängiges Netzladen des Speichers erlauben');
    configDef(`${r}.Config.BatteryHighTariffReserveEnabled`, false, 'boolean', 'switch.enable', '', 'Vorhandene Speicherenergie für das nächste Hochfenster einplanen');
    configDef(`${r}.Config.BatteryLowTariffDischargeBlockEnabled`, false, 'boolean', 'switch.enable', '', 'Speicherentladung im Modul-3-Niedertarif sperren');
    configDef(`${r}.Config.BatteryPriceMax_ct_kWh`, 0, 'number', 'value', 'ct/kWh', 'Maximaler Brutto-Gesamtpreis Speicher, 0 ohne zusätzliche Grenze');
    configDef(`${r}.Config.BatteryPriceMinSavings_ct_kWh`, 2, 'number', 'value', 'ct/kWh', 'Mindestersparnis brutto nach Lade- und Entladeverlusten');
    configDef(`${r}.Config.BatteryPriceReserve_pct`, 10, 'number', 'value', '%', 'Zusätzliche Speicherreserve über Mindest-SoC');
    configDef(`${r}.Config.BatteryPriceMaxSoC_pct`, 100, 'number', 'value', '%', 'Maximaler SoC aus optionaler Netzladung; PV darf höher laden');
    configDef(`${r}.Config.BatteryRoundTripEfficiency_pct`, 0, 'number', 'value', '%', 'Round-Trip-Wirkungsgrad; 0 übernimmt bisherigen Wirkungsgrad je Richtung');
    configDef(`${r}.Config.BatteryCapacity_kWh`, 10, 'number', 'value', 'kWh', 'Batteriekapazitaet');
    configDef(`${r}.Config.BatteryCapacitySource`, 'manual', 'string', 'text', '', 'Kapazitaetsquelle: manual oder sunenergy-packs');
    configDef(`${r}.Config.BatteryPackCapacity_kWh`, 0, 'number', 'value', 'kWh', 'Explizit bestaetigte Kapazitaet pro gleich grossem SunEnergy-Pack; 0 unbekannt');
    for (const [key, value, type, role, unit, label] of [
        ['Valid', false, 'boolean', 'indicator', '', 'Alle konfigurierten Kopf-Snapshots gueltig'],
        ['Status', 'Nicht geprueft', 'string', 'text', '', 'Quelle und Gueltigkeit des automatisch gelesenen Speicherprofils'],
        ['SoC_pct', null, 'number', 'value', '%', 'Nach Online-Packanzahl gewichteter Kopf-SoC'],
        ['ActualPower_W', null, 'number', 'value.power', 'W', 'Summe bestaetigter Kopf-GP: positiv Laden'],
        ['OnlinePacks', null, 'number', 'value', '', 'Online-Packanzahl; keine Aussage ueber installierte Nennkapazitaet'],
        ['Capacity_kWh', null, 'number', 'value', 'kWh', 'Planungskapazitaet aus expliziter Eingabe oder Online-Packs mal bestaetigter Packgroesse'],
        ['CapacityValid', false, 'boolean', 'indicator', '', 'Planungskapazitaet belegt oder ausdruecklich konfiguriert'],
        ['MaxCharge_W', null, 'number', 'value.power', 'W', 'Gelesene Ladegrenze nach zusaetzlichen EMS-Grenzen'],
        ['MaxDischarge_W', null, 'number', 'value.power', 'W', 'Gelesene Entladegrenze nach zusaetzlichen EMS-Grenzen'],
        ['DeviceMinSoC_pct', null, 'number', 'value', '%', 'Strengste gelesene untere Geraetegrenze'],
        ['DeviceMaxSoC_pct', null, 'number', 'value', '%', 'Strengste gelesene obere Geraetegrenze'],
        ['SourceAt', null, 'number', 'value.time', 'ms', 'Neuester Original-Kopfzeitstempel'],
        ['OldestSourceAt', null, 'number', 'value.time', 'ms', 'Aeltester Original-Kopfzeitstempel']
    ]) stateDef(`${r}.Devices.Battery.Profile.${key}`, value, type, role, unit, label);
    configDef(`${r}.Config.BatteryMaxCharge_W`, 2400, 'number', 'value.power', 'W', 'Batterie maximale Ladeleistung');
    configDef(`${r}.Config.BatteryMaxDischarge_W`, 2400, 'number', 'value.power', 'W', 'Batterie maximale Entladeleistung');
    configDef(`${r}.Config.BatteryMinSoC_pct`, 15, 'number', 'value', '%', 'Batterie Mindest-SoC');
    configDef(`${r}.Config.BatteryMaxSoC_pct`, 100, 'number', 'value', '%', 'Batterie Maximal-SoC');
    configDef(`${r}.Config.BatteryMorningTargetSoC_pct`, 70, 'number', 'value', '%', 'Batterie Ziel-SoC morgens');
    configDef(`${r}.Config.BatteryAfternoonTargetSoC_pct`, 90, 'number', 'value', '%', 'Batterie Ziel-SoC nachmittags');
    configDef(`${r}.Config.BatteryLateTargetSoC_pct`, 100, 'number', 'value', '%', 'Batterie Ziel-SoC spaet');
    configDef(`${r}.Config.BatteryFinalChargeReserve_min`, 45, 'number', 'value.interval', 'min', 'Zeitreserve fuer Abschlussladung');
    configDef(`${r}.Config.BatteryForecastSafetyFactor_pct`, 80, 'number', 'value', '%', 'Sicher nutzbarer Anteil des Rest-PV-Ueberschusses');
    configDef(`${r}.Config.BatteryManualSoC_pct`, 50, 'number', 'value', '%', 'Batterie Ersatz-SoC');
    configDef(`${r}.Config.BatteryEfficiency_pct`, 92, 'number', 'value', '%', 'Batterie Wirkungsgrad');
    configDef(`${r}.Config.BatterySelfConsumptionEnabled`, true, 'boolean', 'switch.enable', '', 'Batterie fuer Eigenverbrauch entladen');
    configDef(`${r}.Config.MinArbitrageSpread_ct_kWh`, 4, 'number', 'value', 'ct/kWh', 'Mindestpreisspreizung fuer Netzladen');
    configDef(`${r}.Config.DHWDailyDemand_kWh`, 20, 'number', 'value', 'kWh', 'Angenommener Warmwasserbedarf pro 24 h (keine Messung)');
    configDef(`${r}.Config.DHWStandingLoss_kWh_day`, 2, 'number', 'value', 'kWh/d', 'Angenommene Speicherverluste pro 24 h');
    configDef(`${r}.Config.DHWForecastReserve_kWh`, 0.5, 'number', 'value', 'kWh', 'Warmwasser-Prognosereserve oberhalb Mindesttemperatur');
    configDef(`${r}.Config.DHWVolume_l`, 500, 'number', 'value', 'l', 'Trinkwasservolumen');
    configDef(`${r}.Config.DHWMinTemperature_C`, 48, 'number', 'value.temperature', '°C', 'Trinkwasser Mindesttemperatur');
    configDef(`${r}.Config.DHWTargetTemperature_C`, 60, 'number', 'value.temperature', '°C', 'Trinkwasser Zieltemperatur');
    configDef(`${r}.Config.DHWControllerMaxPower_W`, 9000, 'number', 'value.power', 'W', 'Trinkwasser-Heizstab maximale Leistung');
    configDef(`${r}.Config.DHWControllerStopTemperature_C`, 76, 'number', 'value.temperature', '°C', 'Trinkwasser-Heizstab Abschalttemperatur unten');
    configDef(`${r}.Config.DHWControllerResumeTemperature_C`, 75.5, 'number', 'value.temperature', '°C', 'Trinkwasser-Heizstab Wiedereinschalttemperatur unten');
    configDef(`${r}.Config.DHWControllerOutletDerating_C`, 60, 'number', 'value.temperature', '°C', 'Ausgangstemperatur fuer Leistungsreduzierung');
    configDef(`${r}.Config.DHWControllerOutletProtection_C`, 76, 'number', 'value.temperature', '°C', 'Ausgangstemperatur fuer 3-kW-Leitungsschutz');
    configDef(`${r}.Config.DHWControllerTopEmergencyStop_C`, 82, 'number', 'value.temperature', '°C', 'Obere Speicher-Sicherheitsgrenze');
    configDef(`${r}.Config.HeatingBufferVolume_l`, 400, 'number', 'value', 'l', 'Heizpuffervolumen');
    configDef(`${r}.Config.HeatingBufferTemperature_C`, 40, 'number', 'value.temperature', '°C', 'Heizpuffer Temperatur bis Sensor vorhanden');
    configDef(`${r}.Config.HeatingBufferMinTemperature_C`, 35, 'number', 'value.temperature', '°C', 'Heizpuffer Mindesttemperatur');
    configDef(`${r}.Config.HeatingBufferTargetTemperature_C`, 50, 'number', 'value.temperature', '°C', 'Heizpuffer Zieltemperatur');
    configDef(`${r}.Config.Wallbox0MaxPower_W`, 11000, 'number', 'value.power', 'W', 'Wallbox 0 Planungsgrenze');
    configDef(`${r}.Config.Wallbox1MaxPower_W`, 11000, 'number', 'value.power', 'W', 'Wallbox 1 Planungsgrenze');
    configDef(`${r}.Config.Wallbox2MaxPower_W`, 11000, 'number', 'value.power', 'W', 'Wallbox 2 Planungsgrenze');
    configDef(`${r}.Config.Wallbox0VehicleCapacity_kWh`, 90.6, 'number', 'value.energy', 'kWh', 'Fahrzeugkapazitaet Wallbox 0');
    configDef(`${r}.Config.Wallbox1VehicleCapacity_kWh`, 90, 'number', 'value.energy', 'kWh', 'Fahrzeugkapazitaet Wallbox 1');
    configDef(`${r}.Config.Wallbox2VehicleCapacity_kWh`, 32.3, 'number', 'value.energy', 'kWh', 'Fahrzeugkapazitaet Wallbox 2');
    configDef(`${r}.Config.VehicleChargingEfficiency_pct`, 90, 'number', 'value', '%', 'Ladewirkungsgrad Fahrzeuge');

    [0, 1, 2].forEach(wb => {
        configDef(`${r}.Config.Wallbox${wb}PriceChargingEnabled`, false, 'boolean', 'switch.enable', '', `Preisabhängiges Netzladen Wallbox ${wb} erlauben`);
        configDef(`${r}.Config.Wallbox${wb}PriceMax_ct_kWh`, 0, 'number', 'value', 'ct/kWh', `Maximaler Brutto-Gesamtpreis Wallbox ${wb}, 0 ohne zusätzliche Grenze`);
        configDef(`${r}.Config.Wallbox${wb}PriceEnergy_kWh`, 0, 'number', 'value.energy', 'kWh', `AC-Ladeenergie je Anstecken ohne Fahrzeug-SoC Wallbox ${wb}`);
        configDef(`${r}.Vehicles.Wallbox${wb}.SoCCorrection_pct`, -1, 'number', 'level', '%', 'SoC einmalig korrigieren (0-100); -1 hebt Korrektur auf');
        stateDef(`${r}.Vehicles.Wallbox${wb}.SoCWarning`, false, 'boolean', 'indicator.alarm', '', 'Fahrzeug-SoC auf Plausibilitaet pruefen');
        stateDef(`${r}.Vehicles.Wallbox${wb}.SoCWarningText`, '', 'string', 'text', '', 'Hinweis zur manuellen SoC-Pruefung');
        stateDef(`${r}.Vehicles.Wallbox${wb}.SoCCorrectionStatus`, '', 'string', 'text', '', 'Ergebnis der manuellen SoC-Korrektur');
        stateDef(`${r}.Vehicles.Wallbox${wb}.SoCCorrectionActive`, false, 'boolean', 'indicator', '', 'Manuelle SoC-Basis gespeichert; Status auf Gueltigkeit pruefen');
        stateDef(`${r}.Vehicles.Wallbox${wb}.SocEstimateLedger_JSON`, '', 'string', 'json', '', 'Persistente SoC-Schaetzbasis');
        stateDef(`${r}.Vehicles.Wallbox${wb}.ReportedSoC_pct`, null, 'number', 'value.battery', '%', 'Gemeldeter Fahrzeug-SoC');
        stateDef(`${r}.Vehicles.Wallbox${wb}.EstimatedSoC_pct`, null, 'number', 'value.battery', '%', 'Geschaetzter SoC, null ohne gueltige Schaetzung');
        stateDef(`${r}.Vehicles.Wallbox${wb}.SocEstimateStatus`, 'disabled', 'string', 'text', '', 'Qualitaet der SoC-Schaetzung');
        // These session states are deliberately not native settings. createState
        // preserves their persisted values across restarts; updateVehicles owns them.
        stateDef(`${r}.Vehicles.Wallbox${wb}.PriceSessionLedger_JSON`, '', 'string', 'json', '', 'Zusammengehöriger persistierter Datensatz der Preis-Ladesitzung');
        stateDef(`${r}.Vehicles.Wallbox${wb}.PriceSessionId`, '', 'string', 'text', '', 'Kennung der Preis-Ladesitzung');
        stateDef(`${r}.Vehicles.Wallbox${wb}.PriceSessionStartedAt`, 0, 'number', 'value.time', 'ms', 'Beginn der Preis-Ladesitzung');
        stateDef(`${r}.Vehicles.Wallbox${wb}.PriceChargedEnergy_kWh`, 0, 'number', 'value.energy', 'kWh', 'Gemessene AC-Ladeenergie der Sitzung');
        stateDef(`${r}.Vehicles.Wallbox${wb}.PriceRemainingEnergy_kWh`, 0, 'number', 'value.energy', 'kWh', 'Verbleibende AC-Ladeenergie der Sitzung');
        stateDef(`${r}.Vehicles.Wallbox${wb}.PriceDeadlineTimestamp`, 0, 'number', 'value.time', 'ms', 'Feste Abfahrt oder Ende der rollierenden 48-Stunden-PV-Vorschau');
        stateDef(`${r}.Vehicles.Wallbox${wb}.PriceDeadlineMode`, '', 'string', 'text', '', 'Ladefrist: departure = feste Abfahrt; flexible = rollierende PV-Vorschau');
        stateDef(`${r}.Vehicles.Wallbox${wb}.PriceLastMeasurementAt`, 0, 'number', 'value.time', 'ms', 'Letzte in der Sitzung verrechnete Leistungsmessung');
        stateDef(`${r}.Vehicles.Wallbox${wb}.PriceLastPower_kW`, 0, 'number', 'value.power', 'kW', 'Zuletzt für die Sitzung verwendete Ladeleistung');
        stateDef(`${r}.Vehicles.Wallbox${wb}.PriceSessionUsesSoC`, false, 'boolean', 'indicator', '', 'Sitzung verwendet eine Fahrzeug-SoC-Rückmeldung');
        stateDef(`${r}.Vehicles.Wallbox${wb}.PriceSoCSampleAt`, 0, 'number', 'value.time', 'ms', 'Zeitpunkt der letzten verrechneten SoC-Rückmeldung');
        stateDef(`${r}.Vehicles.Wallbox${wb}.PriceSoCSample_pct`, -1, 'number', 'value', '%', 'Letzte verrechnete Fahrzeug-SoC-Rückmeldung');
        stateDef(`${r}.Vehicles.Wallbox${wb}.PriceEnergyAtSoCSample_kWh`, 0, 'number', 'value.energy', 'kWh', 'Sitzungs-Ladeenergie beim letzten SoC-Messwert');
        stateDef(`${r}.Vehicles.Wallbox${wb}.PriceSessionConnected`, false, 'boolean', 'indicator.connected', '', 'Anschlusszustand der Preis-Ladesitzung');
        stateDef(`${r}.Vehicles.Wallbox${wb}.PriceEnergyTrackingValid`, true, 'boolean', 'indicator', '', 'Vollständigkeit der Energieerfassung dieser Sitzung');
        stateDef(`${r}.Vehicles.Wallbox${wb}.PriceSessionValid`, false, 'boolean', 'indicator', '', 'Preis-Ladesitzung für Planung gültig');
        stateDef(`${r}.Vehicles.Wallbox${wb}.PriceSessionStatus`, '', 'string', 'text', '', 'Status der Preis-Ladesitzung und Energieerfassung');
        configDef(`${r}.Vehicles.Wallbox${wb}.DepartureTrip_JSON`, '', 'string', 'json', '', `Einmalige Abfahrt Wallbox ${wb}`);
        stateDef(`${r}.Vehicles.Wallbox${wb}.DeparturePlan_JSON`, '{}', 'string', 'json', '', `Abfahrtsziel und Netzladebeginn Wallbox ${wb}`);
        configDef(`${r}.Vehicles.Wallbox${wb}.DepartureTime`, '06:00', 'string', 'text', '', `Abfahrtszeit Wallbox ${wb}`);
        configDef(`${r}.Vehicles.Wallbox${wb}.MobilityReserve_pct`, 0, 'number', 'level', '%', `Mobilitaetsreserve Wallbox ${wb}; sofortige Ladegrenze bei taeglicher Mindest-SoC-Planung`);
        stateDef(`${r}.Vehicles.Wallbox${wb}.BelowMinimum`, false, 'boolean', 'indicator', '', 'Unter Mindest-SoC');
        stateDef(`${r}.Vehicles.Wallbox${wb}.SocLimitsSource`, 'external', 'string', 'text', '', 'Quelle der SoC-Grenzen');
        stateDef(`${r}.Vehicles.Wallbox${wb}.TaperCurrentLimit_A`, 32, 'number', 'value.current', 'A', 'SoC-Strombegrenzung');
        stateDef(`${r}.Vehicles.Wallbox${wb}.ManualMinimumCurrent_A`, 0, 'number', 'value.current', 'A', 'Manueller Mindeststrom');
        stateDef(`${r}.Vehicles.Wallbox${wb}.LowSocMinimumCurrent_A`, 0, 'number', 'value.current', 'A', 'Mindeststrom aus niedriger SoC-Stufe');
        stateDef(`${r}.Vehicles.Wallbox${wb}.RequestedMinimumCurrent_A`, 0, 'number', 'value.current', 'A', 'Angeforderter Mindeststrom vor Sicherheitsgrenzen');
        stateDef(`${r}.Vehicles.Wallbox${wb}.CurrentConstraintStatus`, '', 'string', 'text', '', 'Erklaerung der wirksamen Stromgrenzen');
        stateDef(`${r}.Vehicles.Wallbox${wb}.StartDelayActive`, false, 'boolean', 'indicator', '', 'Einschaltverzoegerung aktiv');
        stateDef(`${r}.Vehicles.Wallbox${wb}.StartDelayRemaining_s`, 0, 'number', 'value.interval', 's', 'Verbleibende Einschaltverzoegerung');
        stateDef(`${r}.Vehicles.Wallbox${wb}.MinimumRunTimeActive`, false, 'boolean', 'indicator', '', 'Mindestlaufzeit aktiv');
        stateDef(`${r}.Vehicles.Wallbox${wb}.MinimumRunTimeRemaining_s`, 0, 'number', 'value.interval', 's', 'Verbleibende Mindestlaufzeit');
        stateDef(`${r}.Devices.Wallbox${wb}.LastStopReason`, '', 'string', 'text', '', 'Letzter Abschaltgrund des produktiven Ausgangs');
        stateDef(`${r}.Devices.Wallbox${wb}.LastStopAt`, 0, 'number', 'value.time', '', 'Zeitpunkt der letzten produktiven Abschaltung');
        stateDef(`${r}.Devices.Wallbox${wb}.SequenceResumePending`, false, 'boolean', 'indicator', '', 'Kurze Sequenzsperre: Wiederaufnahme derselben Ladung vorbereitet');
        stateDef(`${r}.Devices.Wallbox${wb}.SequenceResumeUntil`, 0, 'number', 'value.time', 'ms', 'Frist der vorbereiteten Wiederaufnahme; keine Live-Freigabe');
        stateDef(`${r}.Devices.Wallbox${wb}.StopConfirmedAt`, 0, 'number', 'value.time', 'ms', 'Zeitpunkt der bestaetigten AUS-Freigabe');
        stateDef(`${r}.Devices.Wallbox${wb}.StopPowerPending`, false, 'boolean', 'indicator', '', 'AUS bestaetigt, elektrische Abschaltung noch nicht bestaetigt');
        stateDef(`${r}.Devices.Wallbox${wb}.OutputStartReservation_JSON`, '{"schema":1,"pending":false}', 'string', 'json', '', 'Begrenzte Reservierung eines bereits begonnenen Starts mit fester Rueckmeldefrist');
        stateDef(`${r}.Devices.Wallbox${wb}.OutputAdoptionProof_JSON`, '{"schema":1,"valid":false}', 'string', 'json', '', 'Beleg der abgeschlossenen Wiederuebernahme in der aktuellen Adaptergeneration; keine alleinige Ladefreigabe');
        configDef(`${r}.Vehicles.Wallbox${wb}.Priority`, 3 - wb, 'number', 'value', '', `Ladeprioritaet Wallbox ${wb}`);
        configDef(`${r}.Vehicles.Wallbox${wb}.DefaultMinimumPower_W`, 1380, 'number', 'value.power', 'W', `Mindestladeleistung Wallbox ${wb}`);
        stateDef(`${r}.Vehicles.Wallbox${wb}.Connected`, false, 'boolean', 'indicator.connected', '', `Fahrzeug an Wallbox ${wb} angeschlossen`);
        stateDef(`${r}.Vehicles.Wallbox${wb}.CarState`, 1, 'number', 'value', '', `go-e Fahrzeugstatus Wallbox ${wb}`);
        stateDef(`${r}.Vehicles.Wallbox${wb}.SoC_pct`, null, 'number', 'value.battery', '%', `Wirksamer Fahrzeug-SoC Wallbox ${wb}; null wenn unbekannt`);
        stateDef(`${r}.Vehicles.Wallbox${wb}.SoCValid`, false, 'boolean', 'indicator', '', `SoC Wallbox ${wb} gueltig`);
        stateDef(`${r}.Vehicles.Wallbox${wb}.SoCStale`, false, 'boolean', 'indicator', '', 'Fahrzeugbericht aelter als 2 Stunden; letzter Wert bleibt wirksam');
        stateDef(`${r}.Vehicles.Wallbox${wb}.SoCAge_s`, null, 'number', 'value.interval', 's', 'Alter des letzten gueltigen Fahrzeugberichts');
        stateDef(`${r}.Vehicles.Wallbox${wb}.SoCReportedAt`, 0, 'number', 'value.time', 'ms', 'Zeitstempel des letzten gueltigen Fahrzeugberichts');
        stateDef(`${r}.Vehicles.Wallbox${wb}.SoCStatus`, '', 'string', 'text', '', 'Herkunft und Alter des wirksamen SoC');
        stateDef(`${r}.Devices.Wallbox${wb}.NoDrawPause_JSON`, '', 'string', 'json', '', 'Persistente Pause nach 15 Minuten ohne Leistungsaufnahme');
        stateDef(`${r}.Devices.Wallbox${wb}.NoDrawPaused`, false, 'boolean', 'indicator', '', 'Ladeversuch wegen fehlender Leistungsaufnahme pausiert');
        stateDef(`${r}.Devices.Wallbox${wb}.NoDrawElapsed_s`, 0, 'number', 'value.interval', 's', 'Bestaetigte Freigabe ohne Leistungsaufnahme');
        stateDef(`${r}.Devices.Wallbox${wb}.NoDrawRemaining_s`, 0, 'number', 'value.interval', 's', 'Zeit bis zur Pause ohne Leistungsaufnahme');
        stateDef(`${r}.Devices.Wallbox${wb}.NoDrawRetryAfter`, 0, 'number', 'value.time', 'ms', 'Fruehester neuer Versuch; laufende andere Fahrzeuge werden nicht verdraengt');
        stateDef(`${r}.Vehicles.Wallbox${wb}.SoCSource`, '', 'string', 'text', '', `SoC-Quelle Wallbox ${wb}`);
        stateDef(`${r}.Vehicles.Wallbox${wb}.DepartureMeter_JSON`, '', 'string', 'json', '',
            'Gemessene AC-Ladeenergie und SoC für die gebuchte Abfahrt');
        stateDef(`${r}.Vehicles.Wallbox${wb}.MinimumSoC_pct`, 0, 'number', 'value', '%', `Sofortladegrenze Wallbox ${wb}`);
        stateDef(`${r}.Vehicles.Wallbox${wb}.TargetSoC_pct`, 100, 'number', 'value', '%', `Ziel-SoC Wallbox ${wb}`);
        stateDef(`${r}.Vehicles.Wallbox${wb}.LegacySoCRelease`, 0, 'number', 'value', '', `Vorhandene socfrei-Stufe Wallbox ${wb}`);
        stateDef(`${r}.Vehicles.Wallbox${wb}.UserRelease`, false, 'boolean', 'indicator', '', `Vorhandene alw-Freigabe Wallbox ${wb}`);
        stateDef(`${r}.Vehicles.Wallbox${wb}.Release`, false, 'boolean', 'indicator', '', `EMS-Ladefreigabe Wallbox ${wb}`);
        stateDef(`${r}.Vehicles.Wallbox${wb}.MustCharge`, false, 'boolean', 'indicator', '', `Pflichtladung Wallbox ${wb}`);
        stateDef(`${r}.Vehicles.Wallbox${wb}.Capacity_kWh`, 0, 'number', 'value.energy', 'kWh', `Fahrzeugkapazitaet Wallbox ${wb}`);
        stateDef(`${r}.Vehicles.Wallbox${wb}.EnergyRequired_kWh`, 0, 'number', 'value.energy', 'kWh', `Fehlende Energie im Fahrzeug Wallbox ${wb}`);
        stateDef(`${r}.Vehicles.Wallbox${wb}.GridEnergyRequired_kWh`, 0, 'number', 'value.energy', 'kWh', `Erforderliche Ladeenergie Wallbox ${wb}`);
        stateDef(`${r}.Vehicles.Wallbox${wb}.MinimumPower_W`, 1380, 'number', 'value.power', 'W', `Mindestleistung Wallbox ${wb}`);
        stateDef(`${r}.Vehicles.Wallbox${wb}.DetectedPhases`, 1, 'number', 'value', '', `Direkt erkannte Phasen Wallbox ${wb}`);
        stateDef(`${r}.Vehicles.Wallbox${wb}.SelectedPriority`, false, 'boolean', 'indicator', '', `Alte prio-Auswahl Wallbox ${wb}`);
        stateDef(`${r}.Vehicles.Wallbox${wb}.EffectivePriorityScore`, 0, 'number', 'value', '', `Wirksame Prioritaet Wallbox ${wb}`);
        stateDef(`${r}.Vehicles.Wallbox${wb}.MaximumPower_W`, 11000, 'number', 'value.power', 'W', `Maximalleistung Wallbox ${wb}`);
        stateDef(`${r}.Vehicles.Wallbox${wb}.DepartureTimestamp`, 0, 'number', 'value.time', '', `Naechste Abfahrt Wallbox ${wb}`);
        stateDef(`${r}.Vehicles.Wallbox${wb}.LatestStartTimestamp`, 0, 'number', 'value.time', '', `Spaetester Ladebeginn Wallbox ${wb}`);
        stateDef(`${r}.Vehicles.Wallbox${wb}.HoursRemaining`, 0, 'number', 'value.interval', 'h', `Zeit bis Abfahrt Wallbox ${wb}`);
        stateDef(`${r}.Vehicles.Wallbox${wb}.Status`, 'Noch nicht ausgewertet', 'string', 'text', '', `Fahrzeugstatus Wallbox ${wb}`);
    });

    configDef(`${r}.Control.Enabled`, true, 'boolean', 'switch.enable', '', 'Simulierten NVP-Regler aktivieren');
    stateDef(`${r}.Control.Mode`, 'SIMULATION', 'string', 'text', '', 'Reglermodus ohne Aktorzugriff');
    stateDef(`${r}.Control.RegulatorMode`, 'SIMULATION', 'string', 'text', '', 'NVP-Regler: Simulation oder Produktivfreigabe');
    configDef(`${r}.Control.TargetGridPower_W`, -100, 'number', 'value.power', 'W', 'NVP-Ziel positiv Bezug negativ Einspeisung');
    configDef(`${r}.Control.Deadband_W`, 100, 'number', 'value.power', 'W', 'Totband um das NVP-Ziel');
    stateDef(`${r}.Control.CycleSeconds`, 2, 'number', 'value.interval', 's', 'Reglerzyklus');
    stateDef(`${r}.Control.SlowCycleSeconds`, 5, 'number', 'value.interval', 's', 'Reglerzyklus langsame Verbraucher');
    stateDef(`${r}.Control.SlowLastUpdate`, 0, 'number', 'value.time', '', 'Letzte Anpassung langsamer Verbraucher');
    stateDef(`${r}.Control.SelectedWallbox`, -1, 'number', 'value', '', 'Aktuell ausgewaehlte Wallbox');
    stateDef(`${r}.Control.ActiveWallboxes_JSON`, '[]', 'string', 'json', '',
        'Zentral zugeteilte Wallboxen; reale Aktivitaet getrennt unter Devices.Wallbox*.OutputActive');
    stateDef(`${r}.Control.ParallelWallboxAllocation_JSON`, '{}', 'string', 'json', '',
        'Parallele Wallboxzuteilung mit Reihenfolge, Mindestleistung und gemeinsamen Grenzen');
    stateDef(`${r}.Control.ParallelWallboxStatus`, '', 'string', 'text', '', 'Status der gemeinsamen Wallboxzuteilung');
    stateDef(`${r}.Control.WallboxSelectionReason`, '', 'string', 'text', '', 'Grund der Wallboxauswahl und manuellen Uebergabe');
    stateDef(`${r}.Control.WallboxPrioritySource`, 'auto', 'string', 'text', '', 'Quelle der Wallboxprioritaet');
    stateDef(`${r}.Control.RestartHandoffActive`, false, 'boolean', 'indicator', '', 'Laufende Wallbox wartet auf Wiederuebernahme nach Neustart');
    stateDef(`${r}.Control.RestartHandoffSince`, 0, 'number', 'value.time', '', 'Beginn der Neustart-Uebergabe');
    stateDef(`${r}.Control.MultiWallboxAlphaArmed`, false, 'boolean', 'indicator', '', 'ALPHA-Mehrgeraetesteuerung bestaetigt');
    stateDef(`${r}.Control.PlanFallbackActive`, false, 'boolean', 'indicator', '', 'Istwertverteilung ohne Fahrplan aktiv');
    stateDef(`${r}.Control.PlanFallbackStatus`, '', 'string', 'text', '', 'Status der Istwertverteilung ohne Fahrplan');
    stateDef(`${r}.Control.Valid`, false, 'boolean', 'indicator', '', 'Echtzeit-Simulation gueltig');
    stateDef(`${r}.Control.Status`, 'Wartet auf ersten Zyklus', 'string', 'text', '', 'Status des Echtzeitreglers');
    stateDef(`${r}.Control.LastUpdate`, 0, 'number', 'value.time', '', 'Letzter Reglerzyklus');
    stateDef(`${r}.Control.ActualGridPower_W`, 0, 'number', 'value.power', 'W', 'Gemessene NVP-Leistung positiv Bezug');
    stateDef(`${r}.Control.PredictedGridPower_W`, 0, 'number', 'value.power', 'W', 'Erwartete NVP-Leistung mit simulierten Sollwerten');
    stateDef(`${r}.Control.Error_W`, 0, 'number', 'value.power', 'W', 'Regelabweichung Ist minus Ziel');
    stateDef(`${r}.Control.RemainingError_W`, 0, 'number', 'value.power', 'W', 'Nicht ausregelbare Restabweichung');
    stateDef(`${r}.Control.PlanSlotTimestamp`, 0, 'number', 'value.time', '', 'Verwendeter Fahrplan-Zeitpunkt');
    stateDef(`${r}.Control.GridOperatorLimitActive`, false, 'boolean', 'indicator', '', 'Netzbetreiberbegrenzung aktiv');
    stateDef(`${r}.Control.GridOperatorBudget_W`, -1, 'number', 'value.power', 'W', 'Gemeinsames LPC-Budget der §14a-Verbraucher; -1 unbegrenzt');
    stateDef(`${r}.Control.GridOperatorCalculation_JSON`, '{}', 'string', 'json', '', 'Binaerbudgetquelle, EMS-Teilnehmer, GZF und konservativer Anwendungsumfang');
    stateDef(`${r}.Control.GridOperatorStatus`, 'Noch nicht ausgewertet', 'string', 'text', '', 'Status §14a/LPC-Leistungsbegrenzung');
    stateDef(`${r}.Control.Targets.Battery_W`, 0, 'number', 'value.power', 'W', 'Simulierter Batteriesollwert positiv Laden');
    stateDef(`${r}.Control.Targets.MyPV_DHW_W`, 0, 'number', 'value.power', 'W', 'Simulierter Sollwert my-PV Trinkwasser');
    stateDef(`${r}.Control.Targets.MyPV_Heating_W`, 0, 'number', 'value.power', 'W', 'Simulierter Sollwert my-PV Heizpuffer');
    [0, 1, 2].forEach(wb => stateDef(`${r}.Control.Targets.Wallbox${wb}_W`, 0,
        'number', 'value.power', 'W', `Simulierter Sollwert Wallbox ${wb}`));
    [0, 1, 2].forEach(wb => stateDef(`${r}.Control.Targets.Wallbox${wb}_A`, 0,
        'number', 'value.current', 'A', `Simulierter Ampere-Sollwert Wallbox ${wb}`));
    [0, 1, 2].forEach(wb => stateDef(`${r}.Control.Wallbox${wb}.AllocationDiagnostics_JSON`, '{}',
        'string', 'json', '', `Wallbox ${wb}: Budget und Berechnung des Ladestroms`));
    [0, 1, 2].forEach(wb => {
        const base = `${r}.Control.Wallbox${wb}`;
        stateDef(`${base}.PhaseDecision_JSON`, '{}', 'string', 'json', '',
            `Wallbox ${wb}: Reales Phasenbudget und Umschaltqualifikation`);
        stateDef(`${base}.PhaseDecisionStatus`, 'Noch nicht ausgewertet', 'string', 'text', '',
            `Wallbox ${wb}: Grund der aktuellen Phasenentscheidung`);
        stateDef(`${base}.PhaseDecisionRemaining_s`, 0, 'number', 'value.interval', 's',
            `Wallbox ${wb}: Verbleibende reale Phasenqualifikation oder Mindesthaltezeit`);
    });
    stateDef(`${r}.Control.Targets.PVBoostRelease`, false, 'boolean', 'indicator', '', 'Simulierte PV-Boost-Freigabe');

    stateDef(`${r}.History.Ready`, false, 'boolean', 'indicator', '', 'Historische Basis verfügbar');
    stateDef(`${r}.History.Building`, false, 'boolean', 'indicator.working', '', 'Historie wird ausgewertet');
    stateDef(`${r}.History.Days`, CFG.historyDays, 'number', 'value', 'd', 'Historienzeitraum');
    stateDef(`${r}.History.PVSamples`, 0, 'number', 'value', '', 'PV-Lernwerte');
    stateDef(`${r}.History.SubmeterSamples`, 0, 'number', 'value', '', 'Gemeinsame Unterzaehler-Historienwerte');
    stateDef(`${r}.History.LastBuild`, 0, 'number', 'value.time', '', 'Letzte Historienbildung');
    stateDef(`${r}.History.Status`, 'Noch nicht aufgebaut', 'string', 'text', '', 'Historienstatus');
    stateDef(`${r}.History.Profiles_JSON`, '{}', 'string', 'json', '', 'Verfuegbare Tagestyp-Profile');

    stateDef(`${r}.Actual.BHKW_W`, null, 'number', 'value.power.production', 'W', 'BHKW-Leistung; null = nicht vorhanden/ungueltig');
    stateDef(`${r}.Actual.BHKWEnergy_kWh`, null, 'number', 'value.energy', 'kWh', 'BHKW-Erzeugungszaehler; keine Tagesenergie');
    stateDef(`${r}.Actual.BHKWValid`, false, 'boolean', 'indicator', '', 'BHKW-Leistungsmessung gueltig');
    stateDef(`${r}.Actual.BHKWQuality_JSON`, '{}', 'string', 'json', '', 'BHKW-Quellenalter, ACK, Qualitaet und Zaehlerstatus');
    stateDef(`${r}.Actual.TotalGeneration_W`, null, 'number', 'value.power.production', 'W', 'Gemessene PV plus BHKW; kein zusaetzliches Regelbudget');
    stateDef(`${r}.Actual.PV_W`, 0, 'number', 'value.power.production', 'W', 'PV-Leistung');
    stateDef(`${r}.Actual.GridImport_W`, 0, 'number', 'value.power.consumption', 'W', 'Netzbezug');
    stateDef(`${r}.Actual.GridExport_W`, 0, 'number', 'value.power.production', 'W', 'Einspeisung');
    stateDef(`${r}.Actual.GridPower_W`, 0, 'number', 'value.power', 'W', 'Netzleistung positiv Bezug');
    stateDef(`${r}.Actual.HouseLoad_W`, 0, 'number', 'value.power.consumption', 'W', 'Berechnete Hauslast');
    stateDef(`${r}.Actual.SubmetersTotal_W`, 0, 'number', 'value.power.consumption', 'W', 'Summe der vier Unterzaehler');
    stateDef(`${r}.Actual.Baseload_W`, 0, 'number', 'value.power.consumption', 'W', 'Grundlast ohne enthaltene flexible Verbraucher');
    stateDef(`${r}.Actual.House1_W`, 0, 'number', 'value.power.consumption', 'W', 'Wohnhaus 1');
    stateDef(`${r}.Actual.House2_W`, 0, 'number', 'value.power.consumption', 'W', 'Wohnhaus 2');
    stateDef(`${r}.Actual.Hall_W`, 0, 'number', 'value.power.consumption', 'W', 'Diele');
    stateDef(`${r}.Actual.Apartment_W`, 0, 'number', 'value.power.consumption', 'W', 'Wohnung');
    stateDef(`${r}.Actual.Wallboxes_W`, 0, 'number', 'value.power.consumption', 'W', 'Wallboxen gesamt');
    stateDef(`${r}.Actual.MyPV_DHW_W`, 0, 'number', 'value.power.consumption', 'W', 'my-PV Trinkwasser');
    stateDef(`${r}.Actual.MyPV_Heating_W`, 0, 'number', 'value.power.consumption', 'W', 'my-PV Heizpuffer');
    stateDef(`${r}.Actual.HeatPump_W`, null, 'number', 'value.power.consumption', 'W', 'Gueltig gemessene WP-Leistung; null unbekannt, Umfang siehe Devices.HeatPump.PowerScope');
    stateDef(`${r}.Actual.FlexibleLoads_W`, 0, 'number', 'value.power.consumption', 'W', 'Flexible Verbraucher');
    stateDef(`${r}.Actual.OutsideTemperature_C`, 0, 'number', 'value.temperature', '°C', 'Außentemperatur');
    stateDef(`${r}.Actual.DHWTemperature_C`, 0, 'number', 'value.temperature', '°C', 'Trinkwasserspeicher');
    stateDef(`${r}.Actual.HAFreePower_W`, 0, 'number', 'value.power', 'W', 'Freie Hausanschlussleistung');

    stateDef(`${r}.Forecast.LoadComparison.Ready`, false, 'boolean', 'indicator', '', 'Vergleichsprognose fuer morgen bereit');
    stateDef(`${r}.Forecast.LoadComparison.Status`, 'Deaktiviert', 'string', 'text', '', 'Median / Lasso Vergleich');
    stateDef(`${r}.Forecast.LoadComparison.Result`, 'Noch keine vorab prognostizierten Tage bewertet', 'string', 'text', '', 'Vergleichsergebnis mit gemessener Grundlast');
    for (const name of ['Forecast', 'Model', 'Evaluation', 'Ledger'])
        stateDef(`${r}.Forecast.LoadComparison.${name}_JSON`, '{}', 'string', 'json', '', `Lasso-Vergleich ${name}`);
    stateDef(`${r}.Forecast.PV_48h_JSON`, '[]', 'string', 'json', '', 'PV-Prognose 48 h');
    stateDef(`${r}.Forecast.HouseLoad_48h_JSON`, '[]', 'string', 'json', '', 'Hauslastprognose 48 h');
    stateDef(`${r}.Forecast.Baseload_48h_JSON`, '[]', 'string', 'json', '', 'Grundlastprognose ohne flexible Verbraucher 48 h');
    stateDef(`${r}.Forecast.Weather_48h_JSON`, '[]', 'string', 'json', '', 'Wetterprognose 48 h');
    stateDef(`${r}.Forecast.EnergyPrice_48h_JSON`, '[]', 'string', 'json', '', 'Energiepreissignal 48 h');
    stateDef(`${r}.Forecast.GridFee_48h_JSON`, '[]', 'string', 'json', '', 'Netzentgeltsignal 48 h');
    stateDef(`${r}.Forecast.TotalPrice_48h_JSON`, '[]', 'string', 'json', '', 'Wirksamer Gesamtpreis 48 h');
    stateDef(`${r}.Forecast.PriceMode`, '', 'string', 'text', '', 'Aktive Preisquellen');
    stateDef(`${r}.Forecast.PriceValid`, false, 'boolean', 'indicator', '', 'Alle Preisintervalle gueltig');
    stateDef(`${r}.Forecast.PriceStatus`, 'Noch nicht berechnet', 'string', 'text', '', 'Preisgueltigkeit und Datenluecken');
    stateDef(`${r}.Forecast.HeatDemandIndex_48h_JSON`, '[]', 'string', 'json', '', 'Relativer Waermebedarfsindex 48 h');
    stateDef(`${r}.Forecast.PVNext2h_Wh`, 0, 'number', 'value.energy', 'Wh', 'PV-Prognose nächste 2 h');
    stateDef(`${r}.Forecast.Confidence_pct`, 0, 'number', 'value', '%', 'Prognosevertrauen');
    stateDef(`${r}.Forecast.Source`, 'SQL-Tagestypen + Open-Meteo PV/Wetter', 'string', 'text', '', 'Prognosequelle');
    stateDef(`${r}.Forecast.WeatherValid`, false, 'boolean', 'indicator', '', 'Wetterprognose gueltig');
    stateDef(`${r}.Forecast.DayTypes_JSON`, '[]', 'string', 'json', '', 'Verwendete Tagestypen');
    stateDef(`${r}.Forecast.LastUpdate`, 0, 'number', 'value.time', '', 'Letzte Prognose');

    stateDef(`${r}.Plan.Valid`, false, 'boolean', 'indicator', '', 'Fahrplan gueltig');
    stateDef(`${r}.Plan.Status`, 'Noch nicht berechnet', 'string', 'text', '', 'Fahrplanstatus');
    stateDef(`${r}.Plan.DHWForecastValid`, false, 'boolean', 'indicator', '', 'Vier Speichersensoren fuer Waermeprognose gueltig');
    stateDef(`${r}.Plan.DHWForecastStatus`, 'Noch nicht berechnet', 'string', 'text', '', 'Waermeprognose und Datenqualitaet');
    stateDef(`${r}.Plan.DHWThermalDiagnostics_JSON`, '{}', 'string', 'json', '', 'Warmwasser-Waermeinhalt, angenommener Bedarf, Verluste und Preis-/PV-Fenster');
    stateDef(`${r}.Plan.PriceChargingStatus`, 'Noch nicht berechnet', 'string', 'text', '', 'Status des preisabhängigen Ladeplans');
    stateDef(`${r}.Plan.PriceChargingDiagnostics_JSON`, '{}', 'string', 'json', '', 'Preis-Ladefenster, Bedarf und Gründe');
    stateDef(`${r}.Plan.NightPeakDiagnostics_JSON`, '{}', 'string', 'json', '', 'NT-Netzbezug: Durchschnitt, Spitzen und weiches Ziel (5 %)');
    stateDef(`${r}.Plan.BatteryGridChargingEnergy_kWh`, 0, 'number', 'value.energy', 'kWh', 'Prognostizierte zusätzliche Speicher-Netzladung');
    stateDef(`${r}.Plan.BatteryGridChargingTargetSoC_pct`, null, 'number', 'value', '%', 'Höchster prognostizierter Ziel-SoC in Netzladefenstern; null ohne Fenster');
    stateDef(`${r}.Plan.BatteryPriceSavings_EUR`, null, 'number', 'value', 'EUR', 'Prognostizierte Stromkostenersparnis zusätzlicher Netzladung; ohne Verschleiß/Exportvergütung');
    stateDef(`${r}.Plan.BatteryReservedPvCapacity_kWh`, null, 'number', 'value.energy', 'kWh', 'Freiraum am nächsten PV-Ladebeginn für geplante PV-Energie');
    stateDef(`${r}.Plan.BatteryPriceChargingWindows_JSON`, '[]', 'string', 'json', '', 'Prognostizierte Netzladefenster mit Energie und Ziel-SoC');
    stateDef(`${r}.Plan.LastUpdate`, 0, 'number', 'value.time', '', 'Letzte Fahrplanberechnung');
    stateDef(`${r}.Plan.BatterySoCSource`, '', 'string', 'text', '', 'Quelle des Batterie-SoC');
    stateDef(`${r}.Plan.BatteryForecastValid`, false, 'boolean', 'indicator', '', 'Speicherprognose mit gueltiger Quellenbasis erstellt');
    stateDef(`${r}.Plan.BatteryForecastStatus`, 'Nicht geprueft', 'string', 'text', '', 'Grund der Verfuegbarkeit der Speicherprognose');
    stateDef(`${r}.Plan.BatteryOperatingWindow_JSON`, '{}', 'string', 'json', '', 'Speicherziele, prognostizierte Nachtreserve und PV-Fenster fuer die Vollladung');
    stateDef(`${r}.Devices.Battery.LastFullChargeAt`, 0, 'number', 'value.time', '', 'Zeitpunkt der letzten durch Messwerte bestaetigten Vollladung');
    stateDef(`${r}.Plan.BatteryForecastReserve_JSON`, '{}', 'string', 'json', '', 'Prognostizierte Zeit unter 20 % und fristgerechtes Nachladefenster');
    stateDef(`${r}.Plan.BatteryStage_48h_JSON`, '[]', 'string', 'json', '', 'Batterie-Ladestufe 48 h');
    stateDef(`${r}.Plan.BatteryTargetSoC_48h_JSON`, '[]', 'string', 'json', '', 'Batterie Ziel-SoC 48 h');
    ['BatteryPower', 'BatterySoC', 'MyPV_DHW', 'MyPV_Heating', 'PVBoost', 'ParallelDistribution',
        'Wallbox0', 'Wallbox1', 'Wallbox2', 'GridPower'].forEach(name =>
        stateDef(`${r}.Plan.${name}_48h_JSON`, '[]', 'string', 'json', '', `${name} Fahrplan 48 h`));
    stateDef(`${r}.Plan.ExpectedImport_kWh`, 0, 'number', 'value.energy', 'kWh', 'Erwarteter Netzbezug');
    stateDef(`${r}.Plan.ExpectedExport_kWh`, 0, 'number', 'value.energy', 'kWh', 'Erwartete Einspeisung');
    stateDef(`${r}.Plan.ConnectedWallboxes_JSON`, '[]', 'string', 'json', '', 'Beim Planen angeschlossene Wallboxen');
    stateDef(`${r}.Plan.WallboxStatus_JSON`, '[]', 'string', 'json', '', 'Wallbox Ladebedarf und Begruendung');
    stateDef(`${r}.Plan.Allocation_48h_JSON`, '[]', 'string', 'json', '', 'PV- und Netzanteile je Fahrplanintervall');
    stateDef(`${r}.Plan.AllocationSource`, '', 'string', 'text', '', 'Grundlastquelle der Fahrplanbilanz');

    stateDef(`${r}.Evaluation.BatteryMaxPlannedCharge_W`, 0, 'number', 'value.power', 'W', 'Maximal geplante Batterieladung');
    stateDef(`${r}.Evaluation.BatteryMaxPlannedDischarge_W`, 0, 'number', 'value.power', 'W', 'Maximal geplante Batterieentladung');
    stateDef(`${r}.Evaluation.BatteryAtMinSoC_h`, 0, 'number', 'value.interval', 'h', 'Zeit am Mindest-SoC');
    stateDef(`${r}.Evaluation.BatteryAtTargetSoC_h`, 0, 'number', 'value.interval', 'h', 'Zeit am Ziel-SoC');
    stateDef(`${r}.Evaluation.RemainingGridImport_kWh`, 0, 'number', 'value.energy', 'kWh', 'Verbleibender Netzbezug im Plan');
    stateDef(`${r}.Evaluation.RemainingPVExport_kWh`, 0, 'number', 'value.energy', 'kWh', 'Verbleibender PV-Export im Plan');
    stateDef(`${r}.Evaluation.AdditionalShiftPotential_kWh`, 0, 'number', 'value.energy', 'kWh', 'Obere Abschaetzung fuer zusaetzlich verschiebbare Energie');
    stateDef(`${r}.Evaluation.BatterySizingHint`, '', 'string', 'text', '', 'Hinweis zur Batterieauslegung');

    [
        ['PV_48h_json_chart', 'PV-Prognose'],
        ['HouseLoad_48h_json_chart', 'Hauslastprognose'],
        ['Baseload_48h_json_chart', 'Grundlastprognose ohne flexible Verbraucher'],
        ['OutsideTemperature_48h_json_chart', 'Aussentemperaturprognose'],
        ['HeatDemandIndex_48h_json_chart', 'Waermebedarfsindex'],
        ['EnergyPrice_48h_json_chart', 'Energiepreis'],
        ['GridFee_48h_json_chart', 'Netzentgelt'],
        ['TotalPrice_48h_json_chart', 'Gesamtstrompreis'],
        ['BatteryPower_48h_json_chart', 'Batterieleistung'],
        ['BatterySoC_48h_json_chart', 'Batterie-SoC'],
        ['BatteryTargetSoC_48h_json_chart', 'Batterie Ziel-SoC'],
        ['MyPV_DHW_48h_json_chart', 'my-PV Trinkwasser'],
        ['MyPV_Heating_48h_json_chart', 'my-PV Heizpuffer'],
        ['PVBoostBudget_48h_json_chart', 'PV-Boost-Budget'],
        ['ParallelDistribution_48h_json_chart', '50/50-Parallelverteilung'],
        ['Wallbox0_48h_json_chart', 'Wallbox 0'],
        ['Wallbox1_48h_json_chart', 'Wallbox 1'],
        ['Wallbox2_48h_json_chart', 'Wallbox 2'],
        ['GridPower_48h_json_chart', 'Erwartete Netzleistung']
    ].forEach(([id, name]) => stateDef(`${r}.Chart.${id}`, '[]', 'string', 'json', '', `${name} fuer ECharts`));

    stateDef(`${r}.Capacity.MyPV_DHW_Max_W`, CFG.limits.myPvDhwMaxW, 'number', 'value.power', 'W', 'my-PV Trinkwasser maximal');
    stateDef(`${r}.Capacity.MyPV_Heating_Max_W`, CFG.limits.myPvHeatingMaxW, 'number', 'value.power', 'W', 'my-PV Heizpuffer maximal');
    stateDef(`${r}.Capacity.HeatersTotal_Max_W`, CFG.limits.thermalHeaterMaxW, 'number', 'value.power', 'W', 'Heizstäbe gesamt maximal');

    stateDef(`${r}.Devices.MyPV_DHW.Available`, false, 'boolean', 'indicator.reachable', '', 'my-PV Trinkwasser erreichbar');
    stateDef(`${r}.Devices.MyPV_DHW.Unreachable`, true, 'boolean', 'indicator.maintenance.unreach', '', 'my-PV Trinkwasser nicht erreichbar');
    stateDef(`${r}.Devices.MyPV_DHW.Present`, true, 'boolean', 'indicator', '', 'Trinkwasser-EHZ vorhanden');
    stateDef(`${r}.Devices.MyPV_DHW.ControlEnabled`, false, 'boolean', 'indicator', '', 'Produktive Trinkwasser-EHZ-Steuerfreigabe');
    stateDef(`${r}.Devices.MyPV_DHW.OutputActive`, false, 'boolean', 'indicator', '', 'Produktiver EHZ-Ausgang aktiv');
    stateDef(`${r}.Devices.MyPV_DHW.OutputOwned`, false, 'boolean', 'indicator', '', 'EHZ-Ausgang vom EMS uebernommen; bei AUS bis Abschluss des Abschaltbefehls');
    stateDef(`${r}.Devices.MyPV_DHW.OutputSetpointId`, '', 'string', 'text', '', 'Tatsaechlich uebernommener EHZ-Ausgang');
    stateDef(`${r}.Devices.MyPV_DHW.DriverReady`, false, 'boolean', 'indicator', '', 'EHZ-Ausgangsmetadaten geprueft');
    stateDef(`${r}.Devices.MyPV_DHW.DriverStatus`, 'Nicht geprueft', 'string', 'text', '', 'Validierung des EHZ-Ausgangs');
    for (const name of ['OutputReservedPower_W', 'OutputReservedPhase1_W', 'OutputReservedPhase2_W', 'OutputReservedPhase3_W'])
        stateDef(`${r}.Devices.MyPV_DHW.${name}`, 0, 'number', 'value.power', 'W', 'Noch nicht sicher freigewordene Leistungsreserve');
    stateDef(`${r}.Devices.MyPV_DHW.OutputReservationPending`, false, 'boolean', 'indicator', '', 'Frueherer Stellauftrag noch nicht abschliessend geklaert');
    stateDef(`${r}.Devices.MyPV_DHW.OutputReservationState_JSON`, '{}', 'string', 'json', '', 'Persistierter Nachweis ausstehender Stellwirkung');
    stateDef(`${r}.Devices.MyPV_DHW.OutputReservationStatus`, '', 'string', 'text', '', 'Begruendung ausstehender Leistungsreserve');
    configDef(`${r}.Devices.MyPV_DHW.ConfirmPhysicalStop`, false, 'boolean', 'button', '', 'Nur nach unabhaengig bestaetigtem Geraetestopp und ausgeschlossenen alten Stellauftraegen bestaetigen');
    stateDef(`${r}.Devices.MyPV_DHW.OutputCommand_W`, 0, 'number', 'value.power', 'W', 'Zuletzt gesendeter EHZ-Sollwert');
    stateDef(`${r}.Devices.MyPV_DHW.OutputStatus`, 'Gesperrt', 'string', 'text', '', 'Status produktiver EHZ-Ausgang');
    stateDef(`${r}.Devices.MyPV_DHW.OutputLastWrite`, 0, 'number', 'value.time', '', 'Letzter produktiver EHZ-Schreibzugriff');
    stateDef(`${r}.Devices.MyPV_DHW.DirectGridPower_W`, 0, 'number', 'value.power', 'W', 'Direkte NVP-Leistung des produktiven Reglers');
    stateDef(`${r}.Devices.MyPV_DHW.ActuatorSettled`, false, 'boolean', 'indicator', '', 'AC THOR hat den letzten Befehl erreicht');
    stateDef(`${r}.Devices.MyPV_DHW.ActuatorDifference_W`, 0, 'number', 'value.power', 'W', 'Istleistung minus letzter Befehl');
    stateDef(`${r}.Devices.MyPV_DHW.CommandAge_s`, 0, 'number', 'value.interval', 's', 'Alter des letzten geaenderten Befehls');
    stateDef(`${r}.Devices.MyPV_DHW.EffectiveStep_W`, 0, 'number', 'value.power', 'W', 'Aktuell verwendete adaptive Schrittweite');
    stateDef(`${r}.Devices.MyPV_DHW.ProductionRemainingError_W`, 0, 'number', 'value.power', 'W', 'Erwartete NVP-Restabweichung des produktiven EHZ');
    stateDef(`${r}.Devices.MyPV_DHW.ControlReason`, '', 'string', 'text', '', 'Begruendung des produktiven EHZ-Reglers');
    stateDef(`${r}.Devices.MyPV_DHW.ExistingRelease`, false, 'boolean', 'indicator', '', 'Freigabe des vorhandenen EHZ-Skripts');
    stateDef(`${r}.Devices.MyPV_DHW.Release`, false, 'boolean', 'indicator', '', 'Simulierte EMS-Freigabe');
    stateDef(`${r}.Devices.MyPV_DHW.MustHeat`, false, 'boolean', 'indicator', '', 'Trinkwasser Pflichtwaermebedarf');
    stateDef(`${r}.Devices.MyPV_DHW.BottomTemperature_C`, null, 'number', 'value.temperature', '°C', 'Speichertemperatur unten; null bei unbekannter Quelle');
    stateDef(`${r}.Devices.MyPV_DHW.MiddleLowerTemperature_C`, null, 'number', 'value.temperature', '°C', 'Speichertemperatur Mitte unten; null bei unbekannter Quelle');
    stateDef(`${r}.Devices.MyPV_DHW.MiddleUpperTemperature_C`, null, 'number', 'value.temperature', '°C', 'Speichertemperatur Mitte oben; null bei unbekannter Quelle');
    stateDef(`${r}.Devices.MyPV_DHW.TopTemperature_C`, null, 'number', 'value.temperature', '°C', 'Speichertemperatur oben; null bei unbekannter Quelle');
    stateDef(`${r}.Devices.MyPV_DHW.AverageTemperature_C`, null, 'number', 'value.temperature', '°C', 'Mittlere Speichertemperatur; null bei unbekannter Speicherschicht');
    stateDef(`${r}.Devices.MyPV_DHW.OutletTemperature_C`, null, 'number', 'value.temperature', '°C', 'AC-THOR Ausgangstemperatur; null bei unbekannter Quelle');
    stateDef(`${r}.Devices.MyPV_DHW.RemainingCapacity_kWh`, null, 'number', 'value.energy', 'kWh', 'Thermische Restkapazitaet bis Abschaltung; null bei unbekannter Bewertung');
    stateDef(`${r}.Devices.MyPV_DHW.TemperatureValid`, false, 'boolean', 'indicator', '', 'Vier Speicherschichten und Ausgangstemperatur gueltig');
    stateDef(`${r}.Devices.MyPV_DHW.TemperatureSources_JSON`, '{}', 'string', 'json', '', 'Temperaturquellen mit Rohwert, Zeitstempeln, ACK, Qualitaet und Fehlergrund');
    stateDef(`${r}.Devices.MyPV_DHW.ActualPower_W`, 0, 'number', 'value.power', 'W', 'Gemessene Heizstableistung');
    stateDef(`${r}.Devices.MyPV_DHW.PlannedPower_W`, 0, 'number', 'value.power', 'W', 'Aktuelle Fahrplanleistung');
    stateDef(`${r}.Devices.MyPV_DHW.TemperaturePowerLimit_W`, 0, 'number', 'value.power', 'W', 'Temperaturabhaengige Leistungsgrenze');
    stateDef(`${r}.Devices.MyPV_DHW.MinimumAdmissionPower_W`, null, 'number', 'value.power', 'W', 'Schichtungsabhaengige Mindestleistung; null bei unbekannten Temperaturen, keine Leistungsfreigabe');
    stateDef(`${r}.Devices.MyPV_DHW.SimulatedTargetPower_W`, 0, 'number', 'value.power', 'W', 'Simulierter sicherer Sollwert');
    stateDef(`${r}.Devices.MyPV_DHW.TemperatureLock`, false, 'boolean', 'indicator', '', 'Temperatur-Hysterese aktiv');
    stateDef(`${r}.Devices.MyPV_DHW.Status`, 'Noch nicht ausgewertet', 'string', 'text', '', 'Status my-PV Trinkwasser-Simulation');
    stateDef(`${r}.Control.ParallelDistributionActive`, false, 'boolean', 'indicator', '', '50/50-Aufteilung im Echtzeitregler aktiv');
    stateDef(`${r}.Control.ParallelDistributionReleased`, false, 'boolean', 'indicator', '', 'Externe Freigabe fuer EHZ-/Wallbox-Aufteilung');
    stateDef(`${r}.Control.ParallelDistributionReleaseStatus`, '', 'string', 'text', '', 'Status des externen Aufteilungsobjekts');
    stateDef(`${r}.Control.ParallelDistributionThresholds`, '', 'string', 'text', '', 'Aktive 50/50-Hystereseschwellen');

    stateDef(`${r}.Recommendation.Valid`, false, 'boolean', 'indicator', '', 'Empfehlung gültig');
    stateDef(`${r}.Recommendation.PVBoostRelease`, false, 'boolean', 'indicator', '', 'Empfohlene PV-Boost-Freigabe');
    stateDef(`${r}.Recommendation.PVBoostAvailable_W`, 0, 'number', 'value.power', 'W', 'Für PV-Boost verfügbares Budget');
    stateDef(`${r}.Recommendation.MyPV_DHW_W`, 0, 'number', 'value.power', 'W', 'Empfehlung my-PV Trinkwasser');
    stateDef(`${r}.Recommendation.MyPV_Heating_W`, 0, 'number', 'value.power', 'W', 'Empfehlung my-PV Heizpuffer');
    stateDef(`${r}.Recommendation.Reason`, 'Historie wird aufgebaut', 'string', 'text', '', 'Begründung');
    stateDef(`${r}.Recommendation.GeneratedAt`, 0, 'number', 'value.time', '', 'Empfehlung berechnet');
}

// Number(null), Number('') and Number(false) are all zero. These are not
// measurements and must not make a missing sensor look like a valid reading.
function numericValue(value) {
    if (typeof value !== 'number' && typeof value !== 'string') return null;
    if (typeof value === 'string' && !value.trim()) return null;
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
}

function thermalConfig(suffix, nativeName, fallback) {
    const state = getState(`${CFG.root}.Config.${suffix}`);
    // A configured but unavailable value is unknown, not permission to replace
    // it with the default. Only an absent configuration uses that default.
    return state ? state.val : nativeConfig[nativeName] === undefined ? fallback : nativeConfig[nativeName];
}

function readNumber(id, fallback = 0) {
    try {
        if (!existsState(id)) return fallback;
        const s = getState(id);
        // Legacy release objects are deliberately consumed numerically by the
        // vehicle manager. Keep explicit booleans there, but reject empties.
        const value = s?.val;
        if (typeof value === 'boolean') return value ? 1 : 0;
        return numericValue(value) ?? fallback;
    } catch (_) {
        return fallback;
    }
}

function readBooleanInput(id) {
    try {
        if (!id || !existsState(id)) return null;
        const value = getState(id)?.val;
        if (value === true || value === 1 || value === '1') return true;
        if (value === false || value === 0 || value === '0') return false;
        return null;
    } catch (_) {
        return null;
    }
}

function realtimeGridMeasurement() {
    // Actual.GridPower_W belongs to the slower observer. Reading it here would
    // repeat an old NVP value for up to refreshSeconds despite a 1-s battery
    // loop. Validate the configured source samples without running the full
    // observer/recommendation pipeline a second time.
    return gridMeasurement.read(getState, CFG.dp.gridImport, CFG.dp.gridExport, Date.now(),
        nativeConfig.gridPairTimestampMode || 'publication');
}

function readFreshNumber(id, invalid, required = true) {
    try {
        if (!existsState(id)) {
            if (required) invalid.push(`${id}: fehlt`);
            return 0;
        }
        const s = getState(id);
        const n = numericValue(s?.val);
        if (n === null || (s.q !== undefined && s.q !== 0)) {
            if (required) invalid.push(`${id}: ungültig`);
            return 0;
        }
        const timestamp = typeof s?.ts === 'number' && Number.isFinite(s.ts) ? s.ts : null;
        const ageMs = timestamp === null ? Infinity : Date.now() - timestamp;
        const maximumAgeMs = [CFG.dp.gridImport, CFG.dp.gridExport].includes(id)
            ? SMA_GRID_MAX_AGE_MS : CFG.dataMaxAgeMs;
        if (timestamp === null || timestamp <= 0 || ageMs < -1000 || ageMs > maximumAgeMs) {
            if (required) invalid.push(`${id}: veraltet`);
        }
        return n;
    } catch (e) {
        if (required) invalid.push(`${id}: Lesefehler`);
        return 0;
    }
}

// Optional generation is diagnostic only. Never add it to the net-meter
// budget: the physical grid measurement already contains its contribution.
function bhkwTelemetry(now = Date.now()) {
    const present = nativeConfig.bhkwPresent === true;
    const sample = (id, maxAgeS, divisor = 1) => {
        let s;
        try { s = id && existsState(id) ? getState(id) : null; } catch (_) { s = null; }
        const ts = numericValue(s?.ts);
        const ageMs = ts === null ? null : now - ts;
        const value = numericValue(s?.val);
        const valid = value !== null && value >= 0 && ts > 0
            && ageMs >= -5000 && ageMs <= maxAgeS * 1000
            && s?.ack === true && (s.q === undefined || s.q === 0);
        const issue = !id ? 'not-configured' : !s ? 'missing'
            : value === null ? 'numeric' : value < 0 ? 'negative'
                : !(ts > 0) ? 'timestamp' : ageMs < -5000 ? 'future'
                    : ageMs > maxAgeS * 1000 ? 'stale' : s.ack !== true ? 'unacknowledged'
                        : s.q !== undefined && s.q !== 0 ? 'quality' : '';
        return {value: valid ? value / divisor : null, rawValue: value, valid, ts,
            ageMs, maxAgeMs: maxAgeS * 1000, ack: s?.ack ?? null, q: s?.q ?? null, issue};
    };
    const powerAge = Number(nativeConfig.bhkwPowerMaxAgeS ?? 120);
    const energyAge = Number(nativeConfig.bhkwEnergyMaxAgeS ?? 86400);
    const unit = nativeConfig.bhkwEnergyUnit ?? 'kWh';
    const divisor = new Map([['kWh', 1], ['Wh', 1000], ['J', 3600000]]).get(unit);
    const power = sample(present ? CFG.dp.bhkwPower : '',
        Number.isFinite(powerAge) && powerAge >= 1 ? powerAge : 120);
    const energy = sample(present && divisor ? CFG.dp.bhkwEnergy : '',
        Number.isFinite(energyAge) && energyAge >= 1 ? energyAge : 86400, divisor || 1);
    const sourceUnit = id => typeof getSourceUnit === 'function' ? getSourceUnit(id) : null;
    power.sourceUnit = sourceUnit(CFG.dp.bhkwPower);
    energy.sourceUnit = sourceUnit(CFG.dp.bhkwEnergy);
    // Tiny positive floating-point values are not a usable cumulative counter.
    // A true zero is valid for a new/reset meter; no energy is inferred here.
    const energyIssue = !divisor ? 'unit-unsupported'
        : energy.sourceUnit && energy.sourceUnit !== unit ? 'unit-mismatch'
            : energy.rawValue > 0 && energy.rawValue < 1e-12 ? 'counter-implausible' : '';
    if (energyIssue) { energy.valid = false; energy.value = null; energy.issue = energyIssue; }
    if (power.sourceUnit && power.sourceUnit !== 'W') {
        power.valid = false; power.value = null; power.issue = 'unit-mismatch';
    }
    return {present, powerW: power.value, energyKWh: energy.value,
        valid: present && power.valid, status: !present ? 'nicht vorhanden/deaktiviert'
            : power.valid ? 'Leistungsmessung gueltig' : 'BHKW-Leistung nicht bewertbar',
        power, energy, energyUnit: unit};
}

function sum(ids, multiplier = 1) {
    return ids.reduce((total, id) => total + readNumber(id, 0) * multiplier, 0);
}

function write(id, value) {
    try {
        const old = getState(id);
        if (!old || old.val !== value) setState(id, value, true);
    } catch (e) {
        log(`EMS observer: write failed ${id}: ${e}`, 'warn');
    }
}

function measuredBatteryFullAt(now) {
    const state = getState(`${CFG.root}.Devices.Battery.LastFullChargeAt`);
    return state?.ack === true && !state.q && Number.isSafeInteger(state.val)
        && state.val > 0 && state.val <= now ? state.val : 0;
}

// Read the current quarter again at dispatch, including deferred output writes.
function currentBatteryOperatingLimits(now = Date.now()) {
    if (nativeConfig.batteryAdaptiveTargetsEnabled === false || typeof freshPlanItem !== 'function'
        || getState(`${CFG.root}.Plan.BatteryForecastValid`)?.val !== true) return null;
    const stage = freshPlanItem('BatteryStage', null, now, 'target_pct');
    const profile = stage?.operatingWindow;
    if (!profile || ![0, 10, 20].includes(profile.offsetPct)
        || ![profile.ceilingPct, profile.supportFloorPct, stage.target_pct].every(v => Number.isFinite(v) && v >= 0 && v <= 100))
        return null;
    const calibrating = stage.target_pct === 100 && Number.isSafeInteger(profile.calibrationStart) && profile.calibrationStart > 0
        && now >= profile.calibrationStart && measuredBatteryFullAt(now) < profile.calibrationStart;
    const gridTarget = Number.isFinite(profile.gridTargetPct) ? Math.min(profile.ceilingPct, profile.gridTargetPct) : 0;
    const chargeCeiling = calibrating ? 100 : Math.min(profile.ceilingPct, Math.max(stage.target_pct, gridTarget));
    return {offset: profile.offsetPct, evening: profile.ceilingPct, supportFloor: profile.supportFloorPct,
        calibrating, chargeCeiling};
}

function batteryOperatingMaximum(configured, now = Date.now()) {
    if (!Number.isFinite(configured)) return configured;
    return Math.min(configured, currentBatteryOperatingLimits(now)?.chargeCeiling ?? configured);
}

// eCharts live JSON updates use numeric millisecond timestamps.
function chartJson(series, value) {
    return JSON.stringify(series.map(item => {
        const raw = value(item);
        const ts = Number(item.timestamp);
        const val = raw === null || raw === undefined ? NaN : Number(raw);
        return {ts, val};
    }).filter(item => Number.isFinite(item.ts) && Number.isFinite(item.val)));
}

function enableOutputHistory() {
    const ids = [
        `${CFG.root}.Actual.PV_W`,
        `${CFG.root}.Actual.BHKW_W`,
        `${CFG.root}.Actual.BHKWEnergy_kWh`,
        `${CFG.root}.Actual.BHKWValid`,
        `${CFG.root}.Actual.TotalGeneration_W`,
        `${CFG.root}.Actual.GridPower_W`,
        `${CFG.root}.Actual.HouseLoad_W`,
        `${CFG.root}.Actual.SubmetersTotal_W`,
        `${CFG.root}.Actual.Baseload_W`,
        `${CFG.root}.Actual.House1_W`,
        `${CFG.root}.Actual.House2_W`,
        `${CFG.root}.Actual.Hall_W`,
        `${CFG.root}.Actual.Apartment_W`,
        `${CFG.root}.Actual.Wallboxes_W`,
        `${CFG.root}.Actual.MyPV_DHW_W`,
        `${CFG.root}.Actual.MyPV_Heating_W`,
        `${CFG.root}.Recommendation.PVBoostAvailable_W`,
        `${CFG.root}.Recommendation.MyPV_DHW_W`,
        `${CFG.root}.Recommendation.MyPV_Heating_W`
    ];
    ids.forEach(id => sendTo(CFG.sqlInstance, 'enableHistory', {
        id,
        options: {
            enabled: true,
            changesOnly: true,
            debounceTime: 0,
            retention: 7776000,
            changesRelogInterval: 900
        }
    }));
}
