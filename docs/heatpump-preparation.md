# Stiebel-Wärmepumpe im EMS einrichten

Ab Beta 15 teilen sich Heizen und Kühlen eine [Raumtabelle je Kreis](#gemeinsame-raumtabelle). Der WPM regelt die Heizkurve, die Leistung des Verdichters und die Geräteschutzfunktionen. Der Adapter kann die Komfortwerte von bis zu fünf Heizkreisen und Warmwasser getrennt verändern. Bei laufender WPM-Kühlung kann jeder Fußbodenkreis einen eigenen PV-Vorlaufsollwert erhalten. Die Betriebsart bleibt am WPM.

Beim Update bleiben bisherige Freigaben, Einzelfühler und Kühlräume erhalten. Neue Kreise sind standardmäßig aus. Die Schalter für Empfehlungen allein erlauben keine Schreibbefehle.

## Vor dem ersten Schreibzugriff

1. Prüfe an der Anlage WPM-Typ, Firmware, Betriebsart, Zuordnung der Heizkreise und die tatsächlich unterstützten Register. Das Profil erwartet den unten beschriebenen Import mit Geräte-ID 1, zyklischem Lesen und aktualisierten Zeitstempeln auch bei unverändertem Wert. Wähle den festen Komfortbetrieb am WPM nur, wenn er zum Heiz- und Warmwasserkonzept passt. Prüfe auch die lokale Fernbedienung und bisherige Zeitprogramme.
2. Unter **Wärmepumpe** trägst du die elektrische Leistungsquelle, Einheit und Messumfang ein. Eine Invertermessung wie ISG 3680 in kW erfasst nur einen Teil. Für Netzvorwärmung und das gemeinsame Leistungsbudget braucht das EMS die gesamte elektrische Aufnahme samt Zusatzheizung. Aktiviere **Wärmepumpe vorhanden** erst mit gültiger Leistungsmessung. Fehlende Messwerte können sonst auch die übrige EMS-Regelung sperren.
3. Wähle **Nur Vorschau** und trage die ISG-Instanz ein. Beispielsweise bedeutet `modbus.6` genau diese Instanz. Wähle zunächst einen Heizkreis und ordne den Heizflächentyp sowie den Einzelfühler oder die Räume aus der Tabelle zu. Warmwasser hat eine separate Freigabe.
4. Übernimm den unveränderten Komfortwert am WPM als **Normalwert**. Vergleiche nach dem Speichern die WPM-Rücklesung mit diesem Wert und dem errechneten Ziel. Beobachte mindestens einen Tarifwechsel. Bei aktiver Abweichung vom Normalwert startet keine neue Verstellung. Die Vorschau braucht keine globale Schreibfreigabe.
5. Lege unter **Preise & Tarife** den vollständigen Jahreszeitplan an und aktiviere die zeitvariablen Netzentgelte. Für eine Anhebung mit Netzstrom müssen unter **Wärmestrategie** die Preisfreigabe, die Obergrenze des Gesamtpreises und ein ausreichendes Netzbudget gesetzt sein. Diese Einstellungen betreffen auch die Heizstäbe. Prüfe deren Freigaben vorab.
6. Erst für den begleiteten Test **Freigegebene WPM-Sollwerte schreiben**, **Teilnahme am EMS freigeben** und die globale Schreibfreigabe verwenden. Prüfe einen einzelnen Kreis auf Übernahme am WPM, Raumtemperatur, Verdichterleistung und Rückgabe auf den Normalwert. Beende konkurrierende Stellskripte für diese Register. Prüfe danach weitere Kreise einzeln.

## Welche Einstellungen gelten je Heizkreis?

Die Nummer im EMS entspricht der Nummer am Regler. Bei vier gemischten Kreisen können beispielsweise HK2 bis HK5 aktiv sein, während HK1 ausgeschaltet bleibt. Prüfe die WPM- und WPE-Belegung einschließlich Pumpen, Mischer und Fühler. Ein importierter Datenpunkt allein bestätigt keinen vorhandenen Kreis. Wenn verfügbar, zeigen die Stiebel-Eingangsregister 780 bis 784 die vorhandenen Heizkreise an. Das EMS schaltet keinen Kreis automatisch ein.

Ohne **Eigene Werte für diesen Heizkreis** gelten die gemeinsamen Werte. Mit dem Schalter gelten die im Kreis hinterlegten Werte. Prüfe diese vor dem Speichern, besonders wenn du die gemeinsamen Werte angepasst hast. Eine Änderung der gemeinsamen Werte ändert dann diesen Kreis nicht. Ein Wechsel des Heizflächentyps verwendet die zu diesem Typ gespeicherte Vorheizzeit.

| Einstellung pro Heizkreis | Bereich | Startwert |
| --- | --- | --- |
| NT-Anhebung und Vorheizen vor HT | 0 bis 1 K | 0,5 K |
| HT-Absenkung | 0 bis 1 K | 0,5 K |
| PV-Anhebung | 0 bis 1,5 K | 1 K |
| Zeit vor HT bei Fußbodenheizung | 0 bis 240 Minuten | 180 Minuten |
| Zeit vor HT bei Heizkörpern | 0 bis 120 Minuten | 45 Minuten |

0 K deaktiviert die jeweilige Verschiebung. 0 Minuten deaktiviert nur das Vorheizen vor HT. Jede Zone benötigt bei aktiver Sollwertsteuerung einen gültigen Raum-Istwert, Normalwert und Mindestwert. Die Vorlauf- und Puffergrenzen des EMS gelten für die gesamte Anlage. Die Begrenzung einzelner Mischerkreise bleibt am Regler erforderlich.

## Gemeinsame Raumtabelle

Im Reiter **Wärmepumpe** die WPM-Sollwertsteuerung auf **Nur Vorschau** stellen und unter **Heizkreise & Räume** für den jeweiligen Heizkreis **Heizkörper** oder **Fußbodenheizung** wählen. Unter **Alle Räume dieses Kreises** lässt sich eine Zeile pro Raum anlegen. Für den Taupunkt zusätzlich im jeweiligen Fußbodenkreis **Kühlkreis → Nur Vorschau** wählen. Speichern und die angezeigten **Raumwerte** prüfen. Dafür können Wärmepumpe, Modbus und Schreibfreigabe ausgeschaltet bleiben. Erst die Berechnung eines WPM-Stellwerts braucht gültige Anlagen- und Leistungsdaten.

| Modus pro Raum | Heizbedarf und Komfort | Kühlbedarf | Taupunkt |
| --- | --- | --- | --- |
| Nur Heizen | ja | nein | nein |
| Nur Kühlen | nein | ja | ja |
| Heizen und Kühlen | ja | ja | ja |
| Nur Taupunkt | nein | nein | ja |
| Heizen und Taupunkt | ja | nein | ja |
| Aus | nein | nein | nein |

Für Heizkörper **Nur Heizen** wählen. Kühlung steht nur bei Fußbodenheizung zur Verfügung. Jeder hydraulisch mitgekühlte Raum braucht eine Rolle mit Taupunktprüfung. **Nur Heizen** oder **Aus** schließt kein Ventil. Jede Zeile mit Taupunkt braucht die Temperatur und die relative Feuchte aus demselben Raum. Ein einzelner Raum mit hoher Feuchte kann auch dann die Absenkung begrenzen, wenn er selbst keinen Kühlbedarf hat.

### Beispiel für einen Fußbodenkreis

| Raum | Modus | Temperatur-ID | Feuchte-ID | Heizen °C | Heizgrenze °C | Kühlen °C |
| --- | --- | --- | --- | ---: | ---: | ---: |
| Wohnzimmer | Heizen und Kühlen | `knx.0.wohnen.temp` | `knx.0.wohnen.rh` | 21 | 22,5 | 25 |
| Schlafzimmer | Heizen und Kühlen | `knx.0.schlafen.temp` | `knx.0.schlafen.rh` | 19 | 20 | 24 |
| Bad | Heizen und Taupunkt | `knx.0.bad.temp` | `knx.0.bad.rh` | 23 | 24 | 0 |

Die Objekt-IDs und Werte sind Beispiele. Temperaturen in °C und relative Feuchte in Prozent als Zahlen liefern. Die Raumziele gelten nur für die Bewertung im EMS. Es gibt weiterhin einen gemeinsamen WPM-Sollwert pro Kreis. Eine Einzelraumregelung über Ventile bleibt Aufgabe der lokalen Regelung.

- **Heizen** ist das normale Raumziel von 16 bis 26 °C. 0 übernimmt den Normalwert des Heizkreises. Für die Komfortuntergrenze gilt die gleiche Differenz wie am Kreis, mindestens 15 °C. Bei 21 °C normal und 20,5 °C Untergrenze ergeben sich im Beispiel 18,5 °C fürs Schlafzimmer und 22,5 °C fürs Bad. Im HT beendet bereits ein Raum an seiner Grenze die Absenkung. Zum erneuten Start braucht jeder mehr als 0,2 K Reserve.
- **Heizgrenze** ist die Obergrenze für zusätzliche Wärme im Raum. Sie muss mindestens dem Raumziel entsprechen und darf höchstens 26 °C betragen. 0 verwendet 26 °C. Die kleinste Differenz zwischen Raumziel und Obergrenze begrenzt die Anhebung des gesamten Kreises. Mindestens ein Raum muss noch Wärme aufnehmen können. Erreicht ein Raum seine Obergrenze, endet die Anhebung. Zum Start sind 0,2 K Abstand zu berücksichtigen. Gleiche Werte für Raumziel und Obergrenze sperren die Anhebung.
- **Kühlen** ist das Raumziel von 20 bis 30 °C. 0 verwendet die Grenze des Kühlkreises. Die größte Überschreitung eines individuellen Ziels bestimmt den Bedarf. Bei gleichen Zielen entscheidet der wärmste Raum. Für den Taupunkt zählt immer das kritischste Temperatur-Feuchte-Paar einschließlich der reinen Überwachungsräume.
- **Bestehende Einstellungen** bleiben erhalten. Zeilen aus Beta 14 ohne Modus gelten als **Nur Kühlen**. Auch bei neuen Zeilen den Modus bewusst auswählen. Solange keine Heizzeile ausgewählt ist, gilt der bisherige Einzelfühler. Sobald ein Heizraum ausgewählt ist, verwendet das EMS nur die Heizzeilen. Beim Entfernen der letzten Heizzeile wird ein noch eingetragener Einzelfühler wieder wirksam.
- **Fehlende Daten** sperren die betreffende Funktion des Kreises. Ein ausgefallener ausgewählter Heizfühler führt zu keiner Ersatzregelung über den Einzelfühler. Eine fehlende Feuchte sperrt die Kühlabsenkung, während die Heizbewertung mit gültiger Temperatur möglich bleibt. Die maximale Messwertdauer beträgt 3.600 s beim Heizen und 300 s für Kühlräume. Kürzere konfigurierte Fristen bleiben wirksam.

### Raumwerte in ioBroker

Die Datenpunkte unter `Devices.HeatPump.Setpoints` zeigen die Messwerte für den jeweiligen Kreis. Beispiel für Kreis 2 mit aktiver Vorschau.

| Datenpunkt | Inhalt |
| --- | --- |
| `HK2.ColdestRoom_C` | Niedrigste Temperatur aller ausgewählten Heizräume |
| `HK2.RoomsStatus` | Raumbezeichnungen für Minimum, Maximum und Taupunkt oder Hinweis auf fehlende Messwerte |
| `KK2.HottestRoom_C` | Höchste Temperatur der Räume, die Kühlbedarf melden dürfen |
| `KK2.MaxDewPoint_C` | Höchster berechneter Taupunkt einschließlich der überwachten Räume, ohne Sicherheitsabstand |

Unbekannte Werte erscheinen als `null`. Der Versatz eines Raumziels kann dazu führen, dass der im Stellwertstatus angezeigte Raum vom Raum mit der höchsten oder niedrigsten Temperatur abweicht.

## Wann verändert sich der Sollwert?

Das EMS wertet die aktuellen Daten alle zehn Sekunden aus. Die Preisberechnung verwendet die in Europa/Berlin gültige Viertelstunde mit Tarifjahr und Quartal. NT, ST und HT entsprechen `low`, `standard` und `high` im Netzentgelt-Zeitplan. Bei fehlender gültiger Tarifstufe entfällt die tarifabhängige Verschiebung. Ein günstiger Börsenpreis allein löst keine WPM-Verstellung aus.

| Situation | Beispiel mit Normalwert 21 °C | Voraussetzung |
| --- | --- | --- |
| Niedertarif | 21,5 °C | Wärmebedarf, Preis- und Netzfreigabe, keine ausreichende PV-Prognose |
| Standardtarif | 21 °C | Außerhalb der Vorheizzeit |
| Vor dem HT | 21,5 °C | Aktueller ST-Gesamtpreis günstiger als die erste HT-Viertelstunde und innerhalb der Preisgrenze. Fußbodenheizung ab 180 Minuten vorher, Heizkörper ab 45 Minuten |
| Hochtarif | 20,5 °C | Raum hat Reserve. Am eingestellten Minimum endet die Absenkung sofort. Zum erneuten Absenken sind mehr als 0,2 K Reserve nötig |
| PV-Überschuss | 22 °C | Reale Erzeugung und verfügbarer Überschuss. PV hat Vorrang vor den Tarifstufen |
| Warmwasser | Beispiel 50 auf 53 °C | Nur bei zusätzlicher Freigabe im NT oder mit PV. Keine HT-Absenkung und keine Änderung der Hygieneparameter |

**Prognose.** Im NT addiert der Adapter den positiven Unterschied aus PV und Grundlast für die folgenden vollen Viertelstunden bis zum nächsten HT, höchstens 16 Stunden. Bei mindestens 4 kWh entfällt die Nachtanhebung für Heizung und Warmwasser. 0 kWh deaktiviert diese Funktion. Lücken, doppelte Zeitstempel, ein Alter über 20 Minuten oder weniger als 75 % Prognosevertrauen verwerfen die Schätzung. Die Prognose ist keine Reservierung gegenüber Auto und Speicher.

**PV.** Die voreingestellten Schwellen betragen 2.500 W zum Starten und 1.200 W zum Beenden. Berücksichtigt werden der gemessene Netzfluss und der tatsächlich genutzte, umverteilbare PV-Anteil der EMS-Heizstäbe, höchstens die reale PV-Erzeugung. Damit ein laufender Kreis seinen eigenen Überschuss nicht verdrängt, kann die bestätigte WP-Mehrleistung beim Weiterbetrieb angerechnet werden. Netzbezug über 100 W nach dieser Heizstabverrechnung beendet die PV-Freigabe. Die Mindestpause nach der Rückgabe beträgt standardmäßig 300 Sekunden.

**Netzbudget.** Die WP teilt sich das freigegebene thermische Budget mit den Heizstäben. Beispiel mit 3.000 W Gesamtbudget und 2.500 W WP-Anteil. Vor dem Anheben muss der zugeteilte Netzanteil der Heizstäbe auf höchstens 500 W fallen. Der WP-Anteil gilt für alle Heizkreise und Warmwasser gemeinsam. Überschreitet die gemessene WP-Gesamtleistung diesen Anteil, entfällt die tarifbedingte Anhebung. Der WPM kann unabhängig vom EMS Wärme anfordern. Das Budget ist daher keine physikalische Leistungsbegrenzung.

**Temperaturen.** Das EMS beendet zusätzliche Raumwärme bei erreichtem Raum- oder Pufferziel, ab 18 °C Außentemperatur oder ab der eingestellten gemessenen Vorlauftemperatur von maximal 55 °C. Die Begrenzung am WPM selbst bleibt erforderlich. Für Warmwasser begrenzen der eingestellte Zielwert und 55 °C die zusätzliche Anhebung. Ein bereits höherer Normalwert bleibt unberührt. Bei aktivem Warmwasser-Heizstab entfällt der zusätzliche Warmwasserwunsch.

## Geprüftes Adressschema

Die Herstelleradressen zählen ab 1. Die linke Zahl im ioBroker-Objekt zählt ab 0. Das Profil erwartet die importierten Namen, z. B. `modbus.6.holdingRegisters.1501_1501_Systemparameter_comfort_temperature_hk_1_rw`. Prüfe die für deine Anlage geltenden Tabellen der [Stiebel-Modbus-Anleitung](https://www.stiebel-eltron.com/content/dam/ste/cdbassets/current/commissioning_manual/commissioning_manual_doc-00081716.pdf), insbesondere die Systemparameter und Kapitel 10.3.

| ioBroker-Adresse | Herstelleradresse | Bedeutung |
| --- | --- | --- |
| 1500 | 1501 | Betriebsart, nur Lesen. Erwartet wird Komfortbetrieb 3 |
| 1501 / 1504 | 1502 / 1505 | HK1 / HK2 Komfort-Raumsoll in °C |
| 1550 / 1553 / 1556 | 1551 / 1554 / 1557 | HK3 / HK4 / HK5 Komfort-Raumsoll in °C |
| 1509 | 1510 | Komfort-Warmwasser in °C |
| 1703 bis 1707 | 1704 bis 1708 | Kühlvorlauf KK1 bis KK5 in °C, einzeln freizugeben |
| 506 / 514 / 517 / 521 | 507 / 515 / 518 / 522 | Außenluft, Vorlauf, Puffer und Warmwasser |
| 2503 / 2504 / 2505 / 2519 | 2504 / 2505 / 2506 / 2520 | Störung, Busstatus, Abtauung und Kühlung |
| 2524 / 2525 / 2526 | 2525 / 2526 / 2527 | Elektrische Zusatzheizung NHZ |

Die Schreibziele sind auf sechs Komfortwerte und fünf Kühlvorlaufwerte begrenzt. Für HK4 lautet der erwartete Name z. B. `modbus.6.holdingRegisters.1553_1553_Systemparameter_comfort_temperature_hk_4_rw`. Der Treiber prüft vor der Ausgabe Adresse, Gerät, Datenformat, Lesbarkeit, Schreibrecht, Skalierung und Polling. Der Modbus-Adapter skaliert Temperaturen mit Faktor 0,1. Das EMS sendet direkt °C. Falsche oder fehlende Register erfordern eine Prüfung vor Ort. Bei leerem Puffersensor oder Warmwasserfühler liest die Sollwertsteuerung die ISG-Quelle. Manuell zugeordnete Quellen haben Vorrang. Der separate SG-Ready-Pfad verwendet weiterhin seine bisherige Sensorzuordnung.

## PV-Kühlung je Fußbodenkreis

Im Reiter **Wärmepumpe** zuerst die WPM-Sollwertsteuerung auf **Nur Vorschau** stellen und für den passenden Heizkreis **Fußbodenheizung** auswählen. Unter diesem Kreis erscheint der gleich nummerierte Kühlkreis. Die Nummer muss vor Ort zum realen WPM-/WPE-Kreis passen. Für Heizkörper bleibt diese Funktion gesperrt.

| Kreis | Stiebel-Vorlaufsoll | Adresse im ioBroker-Import |
| --- | --- | --- |
| KK1 | 1704 | 1703 |
| KK2 | 1705 | 1704 |
| KK3 | 1706 | 1705 |
| KK4 | 1707 | 1706 |
| KK5 | 1708 | 1707 |

1. Prüfe für das konkrete WPMsystem die Geräteversion, Unterstützung der Einzelregister und den Abgleich von °C und Skalierung am Display. Das Profil erwartet z. B. `modbus.6.holdingRegisters.1704_1704_Erweiterte_Systemparameter_set_flow_temperature_cc_2_hk_2_rw` für KK2, `int16be` mit Faktor 0,1. Diese Importannahme vor Ort bestätigen. Das globale Register 1514 dient nicht als Ersatz. Betriebsart 1501 und Status 2520 liest das EMS nur. Die Raum-Kühlsollwerte 1604 bis 1608 bleiben unverändert.
2. Wähle **Nur Vorschau** im Kühlkreis. Trage den am WPM abgelesenen normalen Kühlvorlauf (18–25 °C), das gewünschte PV-Ziel (mindestens 18 °C, höchstens Normalwert), die Raumgrenze (20–30 °C) und den Taupunktabstand (2–10 K) ein. Die voreingestellten 22 / 20 / 24 °C und 2 K sind Beispiele. Für den gemessenen Kreisvorlauf den tatsächlichen Vorlauffühler nach dem Mischer verwenden. Ein Sollwert ist kein Fühler.
3. Trage in der [Raumtabelle](#gemeinsame-raumtabelle) alle hydraulisch mitgekühlten Räume mit Taupunktprüfung ein. Je Kühlraum zwei vollständige ioBroker-IDs als Text, etwa `knx.0.raum1.temperatur` in °C und `knx.0.raum1.feuchte` in Prozent. Ein fehlender Raum in der Planung ist für das EMS nicht erkennbar. Jedes eingetragene Paar muss aktuell sein (maximal 300 s). Für Kreisvorlauf und Schutzfreigabe gelten höchstens 120 s. Kürzer konfigurierte Fristen bleiben wirksam.
4. Der WPM muss Komfortbetrieb 3 und Kühlung 1 melden. Ein zusätzlich zugeordneter Kühlstatus muss übereinstimmen. Bei Kühlung startet keine neue Komfortverschiebung für Heizkreise oder Warmwasser. Vor einem Wechsel gibt das EMS eigene Aufträge der bisherigen Richtung zurück und wartet auf Bestätigung.
5. Mindestens ein Kühlbedarfsraum muss sein Ziel um mehr als 0,3 K überschreiten. Bei laufender Verschiebung genügt eine Überschreitung des Raumziels. Das EMS verwendet das Minimum aus gemessener PV-Erzeugung und Einspeisung. Die PV-Schwellen gelten ohne Heizstabgutschrift, Netzbudget oder Tarifstart.
6. Das EMS berechnet je Wertepaar den Taupunkt nach Magnus. Der höchste Taupunkt plus Abstand, auf das nächste Zehntel aufgerundet, begrenzt den Vorlauf zusammen mit der festen Untergrenze von 18 °C. Bei 25 °C und 68 % relativer Feuchte ergibt das mit 2 K Abstand mindestens 20,7 °C. Liegt der gemessene Vorlauf oder der Normalwert unter der Grenze, entfällt die Absenkung. Bei einer Zieländerung geht ein eigener Auftrag zuerst zum Normalwert zurück. Die Mindestpause gilt vor der nächsten Absenkung.
7. Erst nach fachlicher Prüfung auf **Vorlaufsollwert schreiben** und **Freigegebene WPM-Sollwerte schreiben** wechseln. Dafür muss ein unabhängiger lokaler Kondensationsschutz die Kühlung bei Gefahr auch ohne EMS unterbinden. Sein zyklisch bestätigter Freigabedatenpunkt muss `true` oder die Zahl `1` liefern. Alle weiteren Anlagen- und Schreibfreigaben gelten weiterhin. Vor dem Aktivieren die Heiz- und Warmwasserfreigaben mitprüfen, weil der übergeordnete Modus auch diese betrifft.

**Ausfallgrenze.** Bei ungültigen Werten, fehlender Freigabe oder fehlendem Überschuss nimmt das EMS nur seine eigene Absenkung zurück, sobald deren Rücklesung bestätigt ist. Ein Rücksetzen beendet den Kühlbetrieb nicht. Bei fehlender Verbindung kann ein alter Wert bestehen bleiben. Auch der normale WPM-Wert kann bei hoher Feuchte zu kalt sein. Die 18 °C und die Softwareberechnung allein garantieren keinen Kondensationsschutz.

## Diagnose und Rückgabe

Die Angaben unter `Devices.HeatPump.Setpoints` trennen das gewünschte Ziel `Target_C` von der Rücklesung `Readback_C` und der Erklärung `Status` je Kanal `HK1` bis `HK5`, `DHW` und `KK1` bis `KK5`. `GridReserve_W` und `ForecastSurplus_kWh` zeigen Budget und erwarteten Überschuss. Ein bestätigter Komfortwert belegt noch keinen Verdichterstart und keine Einsparung.

- Nur aktuelle, bestätigte Daten mit guter Qualität sind verwendbar. Die Standardfristen betragen 30 Sekunden für die Leistung, 120 Sekunden für das ISG und höchstens eine Stunde für den Raumfühler. Bei zugeordneter Verbindung muss diese aktuell online sein. Eine optionale SG-Ready-Rückmeldung muss den Normalzustand 2 zeigen.
- Fehler, Abtauung, aktive elektrische Nachheizung, unklarer Kühlstatus, ungültige Netzdaten, §14a-/LPC-Begrenzung oder eine entzogene Freigabe beenden die automatische Verschiebung. Der WPM bleibt für Schutz, Mindestlaufzeiten und Nachheizung zuständig. Auch eine moderate Anhebung kann die Nachheizung auslösen.
- Vor der Ausgabe speichert der Adapter Normalwert und Auftrag in `Claim_JSON`. Erst eine spätere bestätigte Rücklesung vom Modbus-Adapter zählt als aktiver Wert. Bleibt die Rückmeldung aus, folgt keine blinde Wiederholung. Bei einem abweichenden lokalen Wert gibt das EMS die Regelung für diesen Kanal ab. Prüfe die Einstellung und starte nach Klärung neu.
- Bei Abschaltung oder Neustart wird ein noch eigener, eindeutig zurückgelesener Wert auf den gespeicherten Normalwert zurückgestellt. Das kann auch im Modus **Aus** oder **Nur Vorschau** einen ausstehenden Rückgabebefehl auslösen. Vor einem Wechsel der ISG-Instanz die Rückgabe am alten Ziel prüfen. `OutputOwned` bleibt bis zur Klärung eines offenen Auftrags gesetzt.
- Bei Strom-, Bus- oder Rechnerausfall kann der letzte Sollwert im WPM bestehen bleiben. Kontrolliere ihn vor Ort. Eine automatische Rückgabe setzt einen laufenden Adapter und eindeutige Rückmeldungen voraus.

## SG Ready und Kühlung

Die optionalen Empfehlungen bleiben intern. NORMAL und REDUCED stehen für SG Ready 2, BOOST für 3 und MAX für 4. Stufe 1, die Eingangsbits und das Leistungsregister 4259 werden nicht angesteuert. Die HT-Absenkung erfolgt ausschließlich über den Komfortwert.

Die getrennte Kühl-Empfehlung braucht bestätigten Kühlbetrieb, elektrische Leistung, gemessenen PV-Überschuss, Raum-, Vorlauf- und Taupunktmessung. Der vorgeschlagene Vorlauf liegt mindestens beim Taupunkt plus Sicherheitsabstand. Die Feuchte- und Taupunktüberwachung der Anlage bleibt maßgeblich. Weitere Angaben stehen in der [ISG-Installationsanleitung](https://www.stiebel-eltron.com/static/ste/docportal/manual/DM0000117548-gxg.pdf).


## Passive thermische Flexibilität ab Beta 19

Nach der Inbetriebnahme mit verifizierten Strom-, Wärme-, Vorlauf-, Außen- und Raummesswerten lässt sich im Reiter **Wärmestrategie** die rein lesende thermische Vorschau einrichten. Sie nutzt die gemeinsame Raumtabelle aus **Heizkreise & Räume** bzw. die ältere WPM-Raumtabelle und betrachtet COP, Modulation und Wärmekosten zusätzlich zum unveränderten Fahrplan. Sie bleibt standardmäßig aus und erteilt keine WP-/Speicherbefehle. [Einrichtung und Grenzen](release-0.17.0-beta.19.md).


## Lernanalyse und Optimierungsempfehlungen (Beta 23)

**Heizkreise & Räume → Lernanalyse und Optimierungsempfehlungen** zeigt Raumregler- und Heizkurven-Prüfhinweise. Die Lernfunktion arbeitet ohne Pumpenrückmeldung; Pumpenbefehle sind nur Indizien. Für stärkere Heizkurvenhinweise echte unabhängige Rückmeldung, Ist-Vorlauf und aktive Kurvenparameter wählen. **Nur beobachten (keine Empfehlung)** in der einfachen Raumtabelle schließt Räume von Vorschlägen aus. **Vergleichskennung** nach manueller Änderung wechseln. Keine Anlagensteuerung. [Einrichtung und Kriterien](release-0.17.0-beta.23.md).

## Zentrale Räume mit Heizkörper und FBH (Beta 22)

Unter **Heizkreise & Räume → Zentrale Raum- und Heizkreiszuordnung** einen Raum einmal mit bis zu zwei Heizkreisen erfassen. Beide Kreise haben eigene Rolle, Nennanteil und optionale Heizanforderung. Für zusätzliche Kreise oder gemessene Ventilstellungen/Wärmeleistungen steht die erweiterte Zuordnung bereit. Vor dem WPM-Anschluss kann **Aus bestehender Heizung lernen (nur lesend)** unabhängig von Modbus und Wärmepumpe genutzt werden. Die **Skalierung der Heizanforderung** auf den tatsächlichen Eingangswertbereich einstellen: 0–100 % (Standard) oder 0–255 (255 = 100 %). Die beobachteten Temperaturänderungen sind keine kausalen Wärmeleistungs- oder COP-Messungen. Bestehende WPM-Raumtabellen bleiben erhalten; vor Übernahme in die WPM-Regelung Nummern und Typen der realen Kreise sowie Kühlflächen, Feuchtefühler und unabhängigen lokalen Kondensationsschutz prüfen. [Einrichtung und Lernmodell](release-0.17.0-beta.21.md).
