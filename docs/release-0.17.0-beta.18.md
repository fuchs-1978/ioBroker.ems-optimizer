# 0.17.0-beta.18 · Thermische Flexibilität im Shadow-Modus

[Entwicklungsnotiz zur vollständigen Podcast-Folge](thermal-flexibility-podcast-2026-12-27.md)

## Ziel und Abgrenzung

Angeregt durch die Geladen-Folge vom 27.12.2026 über Wärmepumpen und flexible Tarife: den Wärmepreis statt nur des Strompreises betrachten und möglichst kontinuierliche Modulation statt häufigem Start/Stopp bewerten. Der WPM bleibt verantwortlich für Heizkurve, Hydraulik, Verdichter, Mindestlaufzeiten, Frostschutz, Hygiene und alle Schutzfunktionen.

Die neue Diagnose ist standardmäßig **aus**. Sie hat keinen Zugriff auf Ausgänge, schreibt keine fremden Datenpunkte und verändert weder aktive Sollwerte noch die produktiven Fahrzeug-, Speicher-, Heizstab- oder Haushaltsgerätepläne. Keine automatische Optimierung wird aktiviert.

## Messung und Lernen

Unter `Debug.ThermalShadow.Config_JSON` (write=true) kann die Vorschau nach Installation der Wärmepumpe ausdrücklich freigegeben werden. Vorhandene WPM-Raumtabellen, Heizgrenzen und bestätigte Temperaturdaten werden wiederverwendet. Alle fünf Heizkreise bzw. maximal 20 Heizräume können abgebildet werden. Es werden nur zusammenhängende Intervalle mit plausiblen Werten beobachtet; bei Kommunikationsverlust werden keine fehlenden Beobachtungen interpoliert.

- `thermalPowerId`: aktuelle, gemessene thermische Leistung der WP (W oder kW, `thermalPowerUnit`), kein elektrischer Sollwert. Bestätigter numerischer Wert.
- `compressorId`: bestätigter tatsächlicher Verdichterstatus (Boolean oder 0/1).
- `spaceHeatingId`: bestätigter tatsächlicher Raumheizbetrieb mit Verdichter (Boolean oder 0/1). Nicht mit Warmwasserbetrieb, Abtauung oder bloßer Heizanforderung verwechseln.
- `outsideId`, `flowId`: bestätigte Außentemperatur und gemessene WP-Vorlauftemperatur in °C.
- `heatPumpPowerId` aus der bestehenden WP-Konfiguration muss die gesamte elektrische WP-Aufnahme erfassen, nicht nur den Inverter.
- Alle Quellen müssen eindeutig, getrennt und regelmäßig aktualisiert werden. Die neuen Quellen werden nur gelesen. Raumwerte für die Schätzung müssen mindestens alle zwei Minuten aktualisiert werden; beim WPM-Profil müssen auch dessen Statusregister gültig sein.
- `planningElectricW`: plausibel begrenzte elektrische Szenario-Leistung in W bei 100 % modellierter Modulation. `minimumModulation`: kleinster modellierter Anteil (z. B. 0,3; keine Gerätevorgabe).
- `flowSlope`: angenommene Änderung des Vorlaufs pro Kelvin Außentemperaturänderung, nur für die Vorschau.
- `feedInCt`: tatsächliche entgangene Vergütung in ct/kWh, sofern PV-Strom nicht eingespeist wird.
- `maxSiteImportW`: selbst gewählte Obergrenze für die modellierte Zusatz-Netzlast. Kein Ersatz für die elektrischen und phasenbezogenen Schutzfunktionen.
- `minRunMinutes`, `minPauseMinutes`: modellierte Mindestblöcke in 15-min-Schritten. `peakPenaltyCtPerKW`, `modulationPenaltyCt`: Gewichtung für Lastspitze und Leistungsänderungen im Szenario, keine realen Entgelte.
- Optional `bufferVolumeL`, `bufferUsableDeltaK`: rechnerische nutzbare Wärmekapazität des Heizpuffers. Diese Angabe wird separat ausgewiesen und nicht zusätzlich zur empirisch gemessenen Raumreaktion als Energie gutgeschrieben.

`enabled: true` setzt alle Pflichtmessungen und sinnvolle Planungswerte voraus. Default-Leistung/Netzlimit 0 sowie fehlender Einspeisepreis verhindern eine versehentliche Vorschau. Nach dem Speichern der gültigen Konfiguration den EMS-Adapter neu starten; im deaktivierten Zustand läuft kein zusätzlicher Timer. Die Lernphase braucht mindestens drei gültige 15–30-minütige Abkühl- und Heizintervalle je Raum sowie ausreichend paired WP-Messungen pro COP-Temperaturbereich. Andere Wärmequellen, solare Gewinne, Fensterlüftung, Ventile und hydraulische Verzögerungen können das empirische Modell verzerren. Ohne genügend Messwerte bleibt die Diagnose unkalibriert. Die Temperatur-/COP-Modelle sind schlichte lokale Näherungen, keine bauphysikalische Identifikation.

`Learning_JSON` enthält begrenzte Mittelwerte (keine Messwert-Historie), beobachtete Verdichterstarts und Laufzeit, integrierte elektrische/thermische Energie in gültigen Messintervallen sowie COP-Bins nach Außen- und Vorlauftemperatur. Bei gleicher Konfiguration können geprüfte Aggregate bis 30 Tage nach dem letzten Beobachtungscheckpoint übernommen werden. Laufzeit-/Startzähler sind sitzungsbezogen und erfassen keine Ereignisse zwischen Abtastungen. Ausgefallene Intervalle bleiben unbekannt.

## Zusatzlast-Szenarien

`Plan_48h_JSON` bewertet bis zu 192 zusammenhängende vollständige Viertelstunden mit gültiger Preis-, Netzleistungs-, Wetter- und COP-Prognose. Bei fehlenden späteren Preisen/Wetter/COP wird der Horizont transparent gekürzt, nie mit erfundenen Daten verlängert. Modelliert werden aus, Mindestmodulation, 50/75/100 % (über der konfigurierten Mindestmodulation), Mindestlauf/Pause, Raumgrenzen, Kosten der zusätzlichen Netzenergie, entgangene Einspeisevergütung und Netzlastspitzen. Ein begrenzter Suchalgorithmus kann keine globale Optimalität garantieren. Ein modelliertes Ergebnis ist keine Steuerempfehlung oder garantierte physische Machbarkeit.

Der vorhandene Netzleistungsplan enthält Hauslast, PV, Fahrzeugladung, Heizung/WW, Haushaltsgeräte und Batterie; er bleibt unverändert. Geplante Speicherentladung wird im HT bereits durch den bestehenden Netzplan berücksichtigt; `highTariff` weist diese aus. Sie wird **nicht erneut** für eine zusätzliche WP-Last verplant. Wenn WP-Strom bereits in der prognostizierten Grundlast enthalten ist, kann das Zusatzlast-Szenario ihn konservativ doppelt enthalten. Ein spezifisches gemeinsam neu optimiertes Batterie-/WP-Modell (inkl. validierter freier SoC-Reserve und Phasenlimits) ist erst nach Messkalibrierung sinnvoll.

Der Komfort-Referenzlauf ist ein reines zweites Modell mit denselben Grenzen, ohne Strompreisoptimierung. Unterschiedliche Endtemperaturen und Verluste können die Kosten beeinflussen. Die Diagnose behauptet daher keine real erzielten Einsparungen. Eine spätere belastbare Gegenfaktik benötigt vergleichbare Wetter-, Komfort- und Endspeicherzustände sowie geeichte bzw. verifizierte thermische/elektrische Messungen.

## Tests und Inbetriebnahme

Unit-Tests prüfen die Vorschau, Datenlücken, Konfigurationsgrenzen, Kosten, Mindestblöcke, Mindestmodulation, vorhandene Speicherentladung, Lernaggregate und die Trennung von Schreibpfaden. Keine Live-Freigabe vor Vor-Ort-Kalibrierung. Siehe auch [WPM-Anbindung](heatpump-preparation.md).
