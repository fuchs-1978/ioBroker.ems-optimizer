// Objects and native settings are fully initialized before schedules start.
write(`${CFG.root}.System.Version`, '0.17.1');

// Comparison readiness must never survive a restart without current training.
write(`${CFG.root}.Forecast.LoadComparison.Ready`, false);
write(`${CFG.root}.Forecast.LoadComparison.Forecast_JSON`, '{}');
write(`${CFG.root}.Forecast.LoadComparison.Status`, typeof nativeConfig !== 'undefined' && nativeConfig.loadComparisonEnabled === true
    ? 'Warte auf SQL-Lernbasis fuer Prognosevergleich' : 'Deaktiviert');

// Rebuild all vehicle releases and SoC limits before the productive output
// guard starts. This is especially important after an Admin save: ioBroker
// restarts the adapter, while a running EMS-owned wallbox is intentionally
// kept on for the checked handoff. The output guard must never evaluate stale
// derived MinimumSoC/TargetSoC/Release states from the previous configuration.
updateVehicles();
batteryEffectiveMinimumSoc();
write(`${CFG.root}.System.ActiveScriptAudit_JSON`, JSON.stringify({
    scope: 'Nur aktive Skripte; deaktivierte Altversionen nicht ausgewertet',
    integrated: [
        'PV_Ueberschuss_Verteilung: feste Wallbox-Grundränge, SoC-Freigabe, Benutzerfreigabe, Fahrzeugstatus und Prioritaet',
        'PV_min_max/SoC: Mindest- und Ziel-SoC, Ladebedarf und Abfahrtszeit',
        'PV_Phasen0/1/2: direkte Erkennung aus drei go-e-Phasenströmen',
        'EHZ-Aufteilen_V5: 50/50-Verteilung mit 4/3-kW- und 9/8-kW-Hysterese',
        'EHZ-Leistung_V2: 9-kW-Grenze und Temperaturkennlinie',
        'PV_Ueberschuss_Stufen/Nacht: 1-s-Batterieregler, langsamere Lastregler und ganze Ampere ab 6 A',
        'Werte_schreiben_0/1/2_V2: produktive go-e-Freigabe, Ampere-Rampen, Rueckmeldung und Hausanschlussbegrenzung im ALPHA-Modus'
    ],
    intentionallyLocal: [
        'Phasenumschaltung1/2_V2: reale Phasenumschaltung',
        'RFID1_Freischaltung: lokale RFID-Freigabe',
        'Fehler_5: lokale Fehlerquittierung',
        'EHZ-Pumpe_V2 und EHZ-P2FBH: Pumpe, Räume und FBH-PV-Boost'
    ],
    correctedInAdapter: [
        'Ab 0.17.0-alpha.59: Eine bereits gesendete, gueltige 1P-Mindestladung behaelt waehrend Peer-Abschaltung ihr eigenes begrenztes Budget bis zur festen Befehls-/Fahrzeugreaktionsfrist. Neue ON-Befehle warten weiterhin auf erforderliches AUS und elektrische Ruhe; Schutzgrenzen bleiben wirksam.',
        'Ab 0.17.0-alpha.58: Unbekannte EHZ-Temperaturen und thermische Restkapazitaet bleiben null; Quellendiagnose trennt Rohwert, ts/lc, Alter, ACK und Qualitaet. Schutzfristen und Stellregler bleiben unveraendert.',
        'Ab 0.17.0-alpha.56: Beobachteter Mindest-SoC-Abschluss ohne weiteres PV-/Preisbudget oder Pflichtladebedarf beendet die Netzladung ohne Mindestlaufzeit-/Nachlaufverlaengerung; belegte PV-Fortsetzung behaelt spaeter normale Stopptimer. AUS-ACK und elektrische Ruhe bleiben erforderlich.',
        'Ab 0.17.0-alpha.55: Bestaetigte laufende 1P-Mindestladung bleibt bei Peer-Nachlauf erhalten, solange gemeinsame Schutzgrenzen samt offenen Reservierungen ausreichen; keine Ausnahme fuer neue Starts oder Phasenwechsel.',
        'Ab 0.17.0-alpha.54: go-e-Telemetriestopps und AUS-Timeouts erhalten unabhaengige begrenzte Quellendiagnosen; spaetes AUS mit elektrischer Ruhe entriegelt nicht automatisch.',
        'Ab 0.17.0-alpha.52: Zugeordnete SMA-Gesamt- und Phasen-Netzwerte sowie der Hausanschluss-Stromfallback erhalten einheitlich 30 s Quellenalter in Produktivregelung, Schutzpruefung und Diagnose. Phasenquellen werden bei Fehlern ebenfalls asynchron lesend diagnostiziert; ungueltige Quellen bleiben gesperrt.',
        'Ab 0.17.0-alpha.51: Eine frische, elektrisch ruhende und bestaetigt abgesteckte fremde Wallbox beendet mit allow=1 keine bereits aktive ausgewaehlte EMS-Ladung. Reale Peeraktion, neue Starts und unbekannte Rueckmeldungen bleiben verriegelt.',
        'Ab 0.17.0-alpha.50: Produktive DecisionRecords als rekonstruierbare Vollsnapshots und Deltas; Befehlsereignisse, Rohzeitstempel und 1-s-Heartbeat erhalten. Keine Aenderung von Regelung oder SQL-Einstellungen.',
        'Ab 0.17.0-alpha.49: Schutzdiagnose der Wallbox-Gesamtnetzwerte mit operativen 30 s; unabhaengiger 10-s-EHZ-Vertrag getrennt sichtbar. Unveraenderte zusaetzliche Subsekunden-Snapshots werden ohne Verlust von Ereignissen oder Rohzeitstempeln vermieden.',
        'Ab 0.17.0-alpha.48: SMA-Fehlermeldungen mit ts/lc/ACK/Qualitaet und EMS-Empfang; einmalige begrenzte Direktlesung zur Diagnose ohne operative Cache-Aktualisierung oder Abschaltverzoegerung.',
        'Ab 0.17.0-alpha.47: SMA-Gesamtbezug und -einspeisung bis 30 s Alter; identische Grenze fuer Wallboxausgang, Phasenbudget und produktive Diagnose. Ungueltige Quellen bleiben gesperrt.',
        'Ab 0.17.0-alpha.46: Bestaetigt gestoppte Zielwallbox waehlt vor dem Start die nutzbare Phase nach realem Budget; Modus-ACK, elektrische Ruhe und sichere Leistungsuebergabe bleiben erforderlich.',
        'Ab 0.17.0-alpha.45: Zurueckgenommene offene Stromerhoehung hinterlaesst keine alte elektrische Schrittwartebedingung; neuer Schritt braucht weiterhin gueltiges Budget und frische Antwort.',
        'Ab 0.17.0-alpha.44: Laufende PV-Wallbox erhoeht nach gemessenem Restbudget in einzelnen Ampere-Schritten; weitere Erhoehung erst nach neuer elektrischer Antwort. Harte Grenzen bleiben nominal abgesichert.',
        'Ab 0.17.0-alpha.43: Phasenwahl nach durchgehend gueltigem Echtzeitbudget mit getrennten Verzoegerungen; negative Stromschritte ausserhalb des Totbands werden wirksam. Reale Phasenbestaetigung bleibt erforderlich.',
        'Ab 0.17.0-alpha.42: Heizstab reserviert den naechsten Wallbox-Stromschritt; qualifizierte Uebergabe nach Abstecken bleibt zeitlich begrenzt. Reale AUS- und Budgetpruefung bleiben erforderlich.',
        'Ab 0.17.0-alpha.41: Erwartete EMS-Phasenwechsel mit begrenzter ACK-Wartezeit und frischer elektrischer Antwort; normale Umschaltpause beendet keinen Ladeblock.',
        'Ab 0.17.0-alpha.38: Produktive Entscheidungen und Befehls-/Rueckmeldequellen im vorhandenen Recorder; PV-Summenvertrag und eindeutige Produktivtexte. Phasenfolge-Beispiel bleibt deaktiviert; reale Abnahme offen.',
        'Ab 0.17.0-alpha.37: Plausible Warmwassertemperaturen, gueltige Hysterese und bestaetigter inaktiver Hausanschlussschutz vor sofortigen und wartenden Stellbefehlen; qualitaetsgesicherte Prognosen und vollstaendige SQL-Grundlastbereinigung.',
        'Ab 0.17.0-alpha.37: Die Schattenrechnung verwendet die Zeit der positiven Netzrichtung und prueft zeitversetzte Wallbox-Korrekturen gemeinsam; begrenzte historische Zuordnung und Quellenzeitpunkte bleiben nachvollziehbar.',
        'Phasen werden direkt aus L1/L2/L3 ermittelt; dadurch wirken die Trigger-/L3-Fehler der aktiven Phasenskripte nicht auf den EMS-Plan.',
        'SoC-Zuordnung wird aus den konfigurierten Datenpunkten statt aus fest verdrahteten Fahrzeugnamen gebildet.',
        'Ab 0.13.0 alternativ eine Wallbox im gesicherten Einzeltest: feste Phasen, 6-A-Start und bestaetigte Rueckmeldung; keine automatische Phasenumschaltung.',
        'SoC-Grenzen und Prioritaet optional im Admin; ohne manuelle Auswahl gelten die automatischen SoC-/Fahrplanregeln; zwei Reduktionsstufen je Fahrzeug.',
        'Ab 0.17.0-alpha.36: Eine in dieser Sitzung qualifizierte Fahrzeuguebergabe durch manuelle Auswahl oder bestaetigtes Ziel-SoC-Ende vermeidet den erneuten allgemeinen Starttimer; AUS, elektrische Ruhe, Budget, Phasen, ACK und Fahrzeugantwort bleiben Pflicht.',
        'Ab 0.17.0-alpha.35: Eine gueltige manuelle Prioritaet waehlt das freigegebene Fahrzeug vor laufenden Ladeauftraegen und automatischen SoC-/Abfahrtsregeln; die naechste Wallbox startet erst nach bestaetigtem AUS und elektrischer Abschaltung.',
        'Ab 0.14.0: amin0/1/2 und konfigurierbare Mindeststromstufen bei socfrei=2 in Planung, Echtzeit und Produktivausgang.',
        'Ab 0.14.0: zentraler EHZ-/Wallbox-Verteiler; Wallbox als Ampere-Grobstufe, EHZ als stufenloser NVP-Feinregler. Kombination bleibt bis zur separaten Bestaetigung gesperrt.',
        'Ab 0.15.0: EEBUS-LPC als gemeinsames Leistungsbudget der §14a-Verbraucher; richtungsrichtige HA-Phasenleistung. Reale Phasenumschaltung bleibt im externen Skript.',
        'Ab 0.15.1: §14a-Binaerkontakt mit festem Budget; bei gleichzeitigem EEBUS-LPC gilt automatisch das strengere aktive Limit.',
        'Ab 0.15.2: leere Wallbox-Abfahrtszeit bedeutet keine Abfahrt und laesst den gesamten Prognosehorizont frei.',
        'Ab 0.15.3: Wallboxen starten erst nach stabilem Ueberschuss und halten eine Mindestlaufzeit; nicht nutzbares Wallbox-Budget uebernimmt der EHZ.',
        'Ab 0.15.4: Die produktive Mindestlaufzeit startet erst mit dem bestaetigten realen Ausgang; Countdown-Diagnosen sind je Wallbox sichtbar.',
        'Ab 0.15.5: Eine zuvor vom EMS besessene aktive Wallbox wird nach ungeplantem Neustart nur bei vollstaendig gueltiger Sicherheitspruefung ohne Schaltunterbrechung uebernommen.',
        'Ab 0.16.0-alpha.1: Alle drei Wallboxen koennen freigegeben werden; produktiv laedt immer nur eine. Die naechste startet erst nach bestaetigtem AUS der vorherigen; der EHZ bleibt Feinregler.',
        'Ab 0.16.0-alpha.2: Eine bereits produktiv laufende Wallbox startet keinen neuen Einschalt-Countdown; die Timerobjekte zeigen die reale Mindestlaufzeit.',
        'Ab 0.17.0-alpha.1: AP2-Datenquellen sind explizit im Admin konfigurierbar; JSON bleibt Migrations-Fallback. Wallbox/EHZ folgen gemessener Leistung statt vorweggenommenem Sollwert; schnelle EHZ-Einspeisenachfuehrung und unterbrechungsfreie Restart-Uebergabe.',
        'Ab 0.17.0-alpha.2: 50/50 startet exakt ab der konfigurierten Schwelle; unterhalb der Ausschaltschwelle bleibt die Wallbox vorrangig aktiv. SoC-Ableitungen werden vor einer Restart-Uebergabe aktualisiert.',
        'Ab 0.17.0-alpha.3: Eine erfolgreich uebernommene Wallbox ueberlebt ein kurzzeitiges Null-Soll waehrend der Reglerinitialisierung, ohne die Startverzoegerung neu zu aktivieren.',
        'Ab 0.17.0-alpha.4: Der Produktivausgang folgt der bestaetigten go-e-Phasenstellung und rechnet 6 A dreiphasig als 4.140 W. Nach Restart-Uebergabe beginnt die Mindestlaufzeit neu.',
        'Ab 0.17.0-alpha.5: Ein sinkendes Soll ersetzt einen noch offenen hoeheren Amperebefehl, ohne die Wallboxfreigabe zu entziehen.',
        'Ab 0.17.0-alpha.6: Eine neue Restart-Uebergabe startet auch im Echtzeitregler die produktive Mindestlaufzeit ohne OutputActive-Flanke neu.',
        'Ab 0.17.0-alpha.7: Die Restart-Uebergabe endet erst nach durchgehend stabilen frischen EMS-Daten; Initialisierungs-Nullwerte bleiben geschuetzt.',
        'Ab 0.17.0-alpha.8: Der 50/50-Schalter waehlt nur die Verteilung; AUS laesst die Wallbox mit Vorrang weiterlaufen.',
        'Ab 0.17.0-alpha.9: Eine begonnene Wallbox-Startsequenz bleibt bis zur bestaetigten Ladefreigabe gegen weiche Sollwertspruenge geschuetzt.',
        'Ab 0.17.0-alpha.10: LastStopReason und LastStopAt halten den letzten produktiven Abschaltgrund dauerhaft fest.',
        'Ab 0.17.0-alpha.11: Die Restart-Uebergabe wartet auf einen nach diesem Neustart frisch berechneten Fahrplan und Reglerlauf.',
        'Ab 0.17.0-alpha.12: Produktive Abschaltungen werden einmalig protokolliert und nennen den konkret fehlenden Messwert.',
        'Ab 0.17.0-alpha.13: go-e-Messwerte haben eine konfigurierbare Frischefrist von standardmaessig 30 s statt einer zu knappen 15-s-Grenze.',
        'Ab 0.17.0-alpha.14: Kurze Leistungsdellen reduzieren eine laufende Wallbox auf 6 A; eine eigene konfigurierbare Ausschaltverzoegerung startet bei jeder neuen Unterschreitung.',
        'Ab 0.17.0-alpha.15: Native Freigaben vor Reglerstart; harte Stopps vor Restart-Wartepfaden; geordnete Schreibbestaetigungen; produktive Budgetauswahl ohne simulierte Lasten; schnelle EHZ-Abregelung und Netzueberschuss-Nachfuehrung.',
        'Ab 0.17.0-alpha.16: Eigene passive Debug-Objekte mit Klartext, Ereignishistorie und Leistungsverlauf; keine Aenderung der Stellregeln.',
        'Ab 0.17.0-alpha.17: Ein zentraler Feinregler fuer Sun-Energy-Speicher oder EHZ, zwei getrennte my-PV-Heizkreise mit Kuehlsperre, begrenztes Preisheizen und passive WP-Empfehlung; neue Ausgaenge separat freizugeben.',
        'Ab 0.17.0-alpha.18: Wallboxbegrenzung gibt nur echte PV frei; verworfene Netzladeleistung erhoeht keinen EHZ-/Speicherfahrplan. Plan.Allocation_48h_JSON zeigt PV-/Netzanteile und Warmwassergrund je Intervall.',
        'Ab 0.17.0-alpha.19: Debug.Shadow berechnet bei Master AUS die gemeinsamen Produktiventscheidungen in isolierter Umgebung; eigene Soll-/Ist- und Statusreihen werden mit 24-h-Aufbewahrung in SQL eingerichtet.',
        'Ab 0.17.0-alpha.20: Ein geordneter 1-s-Regeltakt liest frische NVP-Quellen vor dem Speicherausgang; bestaetigte GS-Sollwerte werden zyklisch aufgefrischt, ohne offene Stellauftraege oder deren Rueckmeldefrist zu uebergehen.'
    ]
}));
write(`${CFG.root}.System.ObsoleteObjects_JSON`, JSON.stringify([
    `${CFG.root}.Forecast.PV_24h_JSON`, `${CFG.root}.Forecast.HouseLoad_24h_JSON`,
    `${CFG.root}.Forecast.Price_24h_JSON`, `${CFG.root}.Forecast.Price_48h_JSON`,
    `${CFG.root}.History.GridImportSamples`, `${CFG.root}.History.GridExportSamples`,
    `${CFG.root}.Config.BatteryTargetSoC_pct`
]));
engineTimers.setTimeout(enableOutputHistory, 5000);
engineTimers.setTimeout(buildHistory, 0);
engineTimers.setTimeout(updateVehicles, 9000);
engineTimers.setTimeout(updateDhwSimulation, 9500);
engineTimers.setTimeout(observe, 10000);
// One ordered fast tick: compute from the current source readings first,
// then send the battery demand. Separate cron jobs could use the old target.
function fastControlCycle() {
    try {
        batteryEffectiveMinimumSoc();
        realtimeControl();
    } catch (error) {
        // A failed calculation must not leave yesterday's valid target armed.
        // Still run the battery guard so an owned output gets its safe zero.
        zeroRealtimeTargets(`Echtzeitreglerfehler: ${String(error.message || error)}`);
        log(`EMS real-time controller: ${String(error.message || error)}`, 'error');
    }
    updateBatteryProductionOutput();
}

// Source changes normally restart the adapter through Admin. Direct own
// Config changes also subscribe the selected read-only forecast, so missing
// data can become available without fabricating a past daily execution.
let batteryTemperatureSubscribedSources = new Set();
function subscribeBatteryTemperatureForecast() {
    const configured = getState(`${CFG.root}.Config.BatteryTemperatureForecastId`)?.val;
    const id = typeof configured === 'string' ? configured.trim() : '';
    if (!id || id.length > 1024 || batteryTemperatureSubscribedSources.has(id)) return;
    // Arbitrary repeated Config edits must not grow listener bookkeeping.
    if (batteryTemperatureSubscribedSources.size >= 32) {
        log('Temperature reserve: restart the adapter after repeated source changes', 'warn');
        return;
    }
    batteryTemperatureSubscribedSources.add(id);
    on({id, change: 'any'}, () => { batteryEffectiveMinimumSoc(); });
}
subscribeBatteryTemperatureForecast();
on({id: `${CFG.root}.Config.BatteryTemperatureForecastId`, change: 'ne'},
    subscribeBatteryTemperatureForecast);

schedule(`*/${CFG.refreshSeconds} * * * * *`, observe);
schedule('*/30 * * * * *', updateVehicles);
schedule('*/10 * * * * *', updateDhwSimulation);
schedule('*/10 * * * * *', updateHeatingSimulation);
schedule('*/10 * * * * *', updateHeatPumpAdvice);
schedule('* * * * * *', fastControlCycle);
schedule('*/5 * * * * *', updateDhwProductionOutput);
schedule('*/5 * * * * *', updateHeatingProductionOutput);
schedule('*/2 * * * * *', updateWallboxProductionOutput);
schedule(`*/${CFG.forecastRefreshMinutes} * * * *`, buildForecast);
schedule('10 0 * * *', buildHistory);
schedule('*/1 * * * *', () => retryStartupHistory());

on({id: [
    `${CFG.root}.Config.DynamicEnergyPriceEnabled`,
    `${CFG.root}.Config.DynamicGridFeeEnabled`,
    `${CFG.root}.Config.FixedEnergyComponent_ct_kWh`,
    `${CFG.root}.Config.FixedGridFee_ct_kWh`,
    `${CFG.root}.Config.DynamicEnergyAdders_ct_kWh`,
    `${CFG.root}.Config.FixedTotalPrice_ct_kWh`,
    `${CFG.root}.Config.ReferenceGridFee_ct_kWh`,
    `${CFG.root}.Config.WallboxParallelChargingEnabled`,
    `${CFG.root}.Config.DHWParallelDistributionEnabled`,
    `${CFG.root}.Config.DHWParallelMinimum_W`,
    `${CFG.root}.Config.DHWParallelStartPower1P_W`,
    `${CFG.root}.Config.DHWParallelStopPower1P_W`,
    `${CFG.root}.Config.DHWParallelStartPower3P_W`,
    `${CFG.root}.Config.DHWParallelStopPower3P_W`,
    `${CFG.root}.Config.DHWParallelShare_pct`,
    `${CFG.root}.Config.SlowControlCycle_s`,
    `${CFG.root}.Config.WallboxNominalVoltage_V`,
    `${CFG.root}.Config.WallboxMaxStep_A`,
    `${CFG.root}.Config.WallboxCombinedMaxStep_A`,
    `${CFG.root}.Config.WallboxStartReserve_W`,
    `${CFG.root}.Config.WallboxStartDelay_s`,
    `${CFG.root}.Config.WallboxMinimumRunTime_s`,
    `${CFG.root}.Config.DHWMaxStep_W`,
    `${CFG.root}.Config.WallboxPlanWithoutSoC`,
    `${CFG.root}.Config.BatteryCapacity_kWh`,
    `${CFG.root}.Config.BatteryCapacitySource`,
    `${CFG.root}.Config.BatteryPackCapacity_kWh`,
    `${CFG.root}.Config.BatteryMaxCharge_W`,
    `${CFG.root}.Config.BatteryMaxDischarge_W`,
    `${CFG.root}.Config.BatteryMinSoC_pct`,
    `${CFG.root}.Config.BatteryTemperatureMinSoCEnabled`,
    `${CFG.root}.Config.BatteryTemperatureForecastId`,
    `${CFG.root}.Config.BatteryTemperatureLowerThreshold_C`,
    `${CFG.root}.Config.BatteryTemperatureUpperThreshold_C`,
    `${CFG.root}.Config.BatteryTemperatureColdMinSoC_pct`,
    `${CFG.root}.Config.BatteryTemperatureCoolMinSoC_pct`,
    `${CFG.root}.Config.BatteryTemperatureWarmMinSoC_pct`,
    `${CFG.root}.Config.BatteryTemperatureForecastMaxAge_h`,
    `${CFG.root}.Config.BatteryMaxSoC_pct`,
    `${CFG.root}.Config.BatteryMorningTargetSoC_pct`,
    `${CFG.root}.Config.BatteryAfternoonTargetSoC_pct`,
    `${CFG.root}.Config.BatteryLateTargetSoC_pct`,
    `${CFG.root}.Config.BatteryFinalChargeReserve_min`,
    `${CFG.root}.Config.BatteryForecastSafetyFactor_pct`,
    `${CFG.root}.Config.BatteryManualSoC_pct`,
    `${CFG.root}.Config.BatteryEfficiency_pct`,
    `${CFG.root}.Config.BatterySelfConsumptionEnabled`,
    `${CFG.root}.Config.MinArbitrageSpread_ct_kWh`,
    `${CFG.root}.Config.DHWDailyDemand_kWh`,
    `${CFG.root}.Config.DHWStandingLoss_kWh_day`,
    `${CFG.root}.Config.DHWForecastReserve_kWh`,
    `${CFG.root}.Config.DHWTemperatureMaxAge_min`,
    `${CFG.root}.Config.DHWControllerMaxPower_W`,
    `${CFG.root}.Config.DHWVolume_l`,
    `${CFG.root}.Config.DHWMinTemperature_C`,
    `${CFG.root}.Config.DHWTargetTemperature_C`,
    `${CFG.root}.Config.HeatingBufferVolume_l`,
    `${CFG.root}.Config.HeatingBufferTemperature_C`,
    `${CFG.root}.Config.HeatingBufferMinTemperature_C`,
    `${CFG.root}.Config.HeatingBufferTargetTemperature_C`,
    `${CFG.root}.Config.Wallbox0MaxPower_W`,
    `${CFG.root}.Config.Wallbox1MaxPower_W`,
    `${CFG.root}.Config.Wallbox2MaxPower_W`,
    `${CFG.root}.Config.Wallbox0VehicleCapacity_kWh`,
    `${CFG.root}.Config.Wallbox1VehicleCapacity_kWh`,
    `${CFG.root}.Config.Wallbox2VehicleCapacity_kWh`,
    `${CFG.root}.Config.VehicleChargingEfficiency_pct`
], change: 'ne'}, buildForecast);

on({id: [
    ...CFG.dp.wallboxCar,
    ...CFG.dp.wallboxSoc,
    ...CFG.dp.wallboxSocTarget,
    ...CFG.dp.wallboxSocRelease,
    ...CFG.dp.wallboxManualMinCurrent,
    ...CFG.dp.wallboxMinSoc,
    ...CFG.dp.wallboxAllow,
    ...CFG.dp.wallboxPhases,
    ...CFG.dp.wallboxPhaseModes,
    ...CFG.dp.wallboxPhaseCurrents.flat(),
    CFG.dp.wallboxPriority,
    CFG.dp.dhwParallelRelease,
    // Head-mode profile changes have their own bounded invalidation path.
    // Adapter total SOC changes on every poll must not rebuild a 48-h plan.
    ...(typeof batteryHeadsMode === 'function' && batteryHeadsMode() ? [] : [CFG.dp.batterySoc]),
    ...CFG.dp.dhwTemps,
    CFG.dp.energyPriceSeries,
    `${CFG.root}.Market.EnergyPrice_JSON`,
    CFG.dp.gridFeeSeries,
    CFG.dp.dynamicEnergyPriceEnabled,
    CFG.dp.dynamicGridFeeEnabled
], change: 'ne'}, () => {
    updateVehicles();
    requestForecastRebuild();
});

// Recompute sessions before the forecast when price-charging settings change.
on({id: [
    `${CFG.root}.Config.PriceChargingHorizon_h`,
    `${CFG.root}.Config.PriceChargingMinBlock_min`,
    `${CFG.root}.Config.BatteryPriceChargingEnabled`,
    `${CFG.root}.Config.BatteryHighTariffReserveEnabled`,
    `${CFG.root}.Config.BatteryLowTariffDischargeBlockEnabled`,
    `${CFG.root}.Config.BatteryPriceMax_ct_kWh`,
    `${CFG.root}.Config.BatteryPriceMinSavings_ct_kWh`,
    `${CFG.root}.Config.BatteryPriceReserve_pct`,
    `${CFG.root}.Config.BatteryPriceMaxSoC_pct`,
    `${CFG.root}.Config.BatteryRoundTripEfficiency_pct`,
    `${CFG.root}.Config.Wallbox0PriceChargingEnabled`,
    `${CFG.root}.Config.Wallbox0PriceMax_ct_kWh`,
    `${CFG.root}.Config.Wallbox0PriceEnergy_kWh`,
    `${CFG.root}.Config.Wallbox1PriceChargingEnabled`,
    `${CFG.root}.Config.Wallbox1PriceMax_ct_kWh`,
    `${CFG.root}.Config.Wallbox1PriceEnergy_kWh`,
    `${CFG.root}.Config.Wallbox2PriceChargingEnabled`,
    `${CFG.root}.Config.Wallbox2PriceMax_ct_kWh`,
    `${CFG.root}.Config.Wallbox2PriceEnergy_kWh`
], change: 'ne'}, () => {
    updateVehicles();
    requestForecastRebuild();
});

on({id: [
    ...[0, 1, 2].map(wb => `${CFG.root}.Vehicles.Wallbox${wb}.DepartureTrip_JSON`),
    ...[0, 1, 2].map(wb => `${CFG.root}.Vehicles.Wallbox${wb}.MobilityReserve_pct`),
    `${CFG.root}.Vehicles.Wallbox0.DepartureTime`,
    `${CFG.root}.Vehicles.Wallbox1.DepartureTime`,
    `${CFG.root}.Vehicles.Wallbox2.DepartureTime`,
    `${CFG.root}.Vehicles.Wallbox0.Priority`,
    `${CFG.root}.Vehicles.Wallbox1.Priority`,
    `${CFG.root}.Vehicles.Wallbox2.Priority`
], change: 'ne'}, () => {
    updateVehicles();
    requestForecastRebuild();
});

on({id: [
    `${CFG.root}.Config.WallboxesIncludedInSubmeters`,
    `${CFG.root}.Config.MyPV_DHW_IncludedInSubmeters`,
    `${CFG.root}.Config.MyPV_Heating_IncludedInSubmeters`
], change: 'ne'}, buildHistory);

on({id: `${CFG.root}.Config.MinimumBaseload_W`, change: 'ne'}, buildForecast);

on({id: [
    ...CFG.dp.dhwTemps,
    CFG.dp.myPvDhwOutletTemp,
    CFG.dp.myPvDhwConnection,
    CFG.dp.myPvDhwRelease,
    `${CFG.root}.Config.DHWControllerMaxPower_W`,
    `${CFG.root}.Config.DHWControllerStopTemperature_C`,
    `${CFG.root}.Config.DHWControllerResumeTemperature_C`,
    `${CFG.root}.Config.DHWControllerOutletDerating_C`,
    `${CFG.root}.Config.DHWControllerOutletProtection_C`,
    `${CFG.root}.Config.DHWControllerTopEmergencyStop_C`
], change: 'ne'}, updateDhwSimulation);

log('EMS started with 1-second storage control, isolated shadow operation and 24-hour SQL diagnostics', 'info');




[0, 1, 2].forEach(wb => {
    on({id: `${CFG.root}.Vehicles.Wallbox${wb}.SoCCorrection_pct`, change: 'any'},
        ({state}) => applyVehicleSocCorrection(wb, state));
});
