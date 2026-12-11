# Stiebel-Wärmepumpe im EMS einrichten

Ab Alpha 370 kann der Adapter die Komfortwerte von zwei Heizkreisen und Warmwasser getrennt verändern. Der WPM regelt die Heizkurve, die Leistung des Verdichters und die Geräteschutzfunktionen. **Nach dem Update bleibt die Sollwertsteuerung aus.** Die bisherigen Schalter für Empfehlungen allein erlauben keine Schreibbefehle.

## Vor dem ersten Schreibzugriff

1. Prüfe an der Anlage WPM-Typ, Firmware, Betriebsart, Zuordnung der Heizkreise und die tatsächlich unterstützten Register. Das Profil erwartet den unten beschriebenen Import mit Geräte-ID 1, zyklischem Lesen und aktualisierten Zeitstempeln auch bei unverändertem Wert. Wähle den festen Komfortbetrieb am WPM nur, wenn er zum Heiz- und Warmwasserkonzept passt. Prüfe auch die lokale Fernbedienung und bisherige Zeitprogramme.
2. Unter **Wärmepumpe** trägst du die elektrische Leistungsquelle, Einheit und Messumfang ein. Eine Invertermessung wie ISG 3680 in kW erfasst nur einen Teil. Für Netzvorwärmung und das gemeinsame Leistungsbudget braucht das EMS die gesamte elektrische Aufnahme samt Zusatzheizung. Aktiviere **Wärmepumpe vorhanden** erst mit gültiger Leistungsmessung. Fehlende Messwerte können sonst auch die übrige EMS-Regelung sperren.
3. Wähle **Nur Vorschau** und trage die ISG-Instanz ein. Beispielsweise bedeutet `modbus.6` genau diese Instanz. Wähle zunächst einen Heizkreis und ordne seinen realen Raumfühler zu. Bei mehreren Räumen sollte die Messung den Komfort in den empfindlichsten Räumen abbilden. Für den zweiten Kreis lässt sich der Heizflächentyp unabhängig einstellen. Warmwasser hat eine separate Freigabe.
4. Übernimm den unveränderten Komfortwert am WPM als **Normalwert**. Vergleiche nach dem Speichern die WPM-Rücklesung mit diesem Wert und dem errechneten Ziel. Beobachte mindestens einen Tarifwechsel. Bei aktiver Abweichung vom Normalwert startet keine neue Verstellung. Die Vorschau braucht keine globale Schreibfreigabe.
5. Lege unter **Preise & Tarife** den vollständigen Jahreszeitplan an und aktiviere die zeitvariablen Netzentgelte. Für eine Anhebung mit Netzstrom müssen unter **Wärmestrategie** die Preisfreigabe, die Obergrenze des Gesamtpreises und ein ausreichendes Netzbudget gesetzt sein. Diese Einstellungen betreffen auch die Heizstäbe. Prüfe deren Freigaben vorab.
6. Erst für den begleiteten Test **Komfortwerte schreiben**, **Teilnahme am EMS freigeben** und die globale Schreibfreigabe verwenden. Prüfe einen einzelnen Kreis auf Übernahme am WPM, Raumtemperatur, Verdichterleistung und Rückgabe auf den Normalwert. Beende konkurrierende Stellskripte für diese Register. Prüfe danach weitere Kreise einzeln.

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

**Netzbudget.** Die WP teilt sich das freigegebene thermische Budget mit den Heizstäben. Beispiel mit 3.000 W Gesamtbudget und 2.500 W WP-Anteil. Vor dem Anheben muss der zugeteilte Netzanteil der Heizstäbe auf höchstens 500 W fallen. Der WP-Anteil gilt für alle drei Kanäle gemeinsam. Überschreitet die gemessene WP-Gesamtleistung diesen Anteil, entfällt die tarifbedingte Anhebung. Der WPM kann unabhängig vom EMS Wärme anfordern. Das Budget ist daher keine physikalische Leistungsbegrenzung.

**Temperaturen.** Das EMS beendet zusätzliche Raumwärme bei erreichtem Raum- oder Pufferziel, ab 18 °C Außentemperatur oder ab der eingestellten gemessenen Vorlauftemperatur von maximal 55 °C. Die Begrenzung am WPM selbst bleibt erforderlich. Für Warmwasser begrenzen der eingestellte Zielwert und 55 °C die zusätzliche Anhebung. Ein bereits höherer Normalwert bleibt unberührt. Bei aktivem Warmwasser-Heizstab entfällt der zusätzliche Warmwasserwunsch.

## Geprüftes Adressschema

Die Herstelleradressen zählen ab 1. Die linke Zahl im ioBroker-Objekt zählt ab 0. Das Profil erwartet die importierten Namen, z. B. `modbus.6.holdingRegisters.1501_1501_Systemparameter_comfort_temperature_hk_1_rw`. Prüfe die für deine Anlage geltenden Tabellen der [Stiebel-Modbus-Anleitung](https://www.stiebel-eltron.com/content/dam/ste/cdbassets/current/commissioning_manual/commissioning_manual_doc-00081716.pdf), insbesondere die Systemparameter und Kapitel 10.3.

| ioBroker-Adresse | Herstelleradresse | Bedeutung |
| --- | --- | --- |
| 1500 | 1501 | Betriebsart, nur Lesen. Erwartet wird Komfortbetrieb 3 |
| 1501 / 1504 | 1502 / 1505 | HK1 / HK2 Komfort-Raumsoll in °C |
| 1509 | 1510 | Komfort-Warmwasser in °C |
| 506 / 514 / 517 / 521 | 507 / 515 / 518 / 522 | Außenluft, Vorlauf, Puffer und Warmwasser |
| 2503 / 2504 / 2505 / 2519 | 2504 / 2505 / 2506 / 2520 | Störung, Busstatus, Abtauung und Kühlung |
| 2524 / 2525 / 2526 | 2525 / 2526 / 2527 | Elektrische Zusatzheizung NHZ |

Nur die drei Komfortregister sind Schreibziele. Der Treiber prüft vor der Ausgabe Adresse, Gerät, Datenformat, Lesbarkeit, Schreibrecht, Skalierung und Polling. Der Modbus-Adapter skaliert Temperaturen mit Faktor 0,1. Das EMS sendet direkt °C. Falsche oder fehlende Register erfordern eine Prüfung vor Ort. Bei leerem Puffersensor oder Warmwasserfühler liest die Sollwertsteuerung die ISG-Quelle. Manuell zugeordnete Quellen haben Vorrang. Der separate SG-Ready-Pfad verwendet weiterhin seine bisherige Sensorzuordnung.

## Diagnose und Rückgabe

Die Angaben unter `Devices.HeatPump.Setpoints` trennen das gewünschte Ziel `Target_C` von der Rücklesung `Readback_C` und der Erklärung `Status` je `HK1`, `HK2` und `DHW`. `GridReserve_W` und `ForecastSurplus_kWh` zeigen Budget und erwarteten Überschuss. Ein bestätigter Komfortwert belegt noch keinen Verdichterstart und keine Einsparung.

- Nur aktuelle, bestätigte Daten mit guter Qualität sind verwendbar. Die Standardfristen betragen 30 Sekunden für die Leistung, 120 Sekunden für das ISG und höchstens eine Stunde für den Raumfühler. Bei zugeordneter Verbindung muss diese aktuell online sein. Eine optionale SG-Ready-Rückmeldung muss den Normalzustand 2 zeigen.
- Fehler, Abtauung, aktive elektrische Nachheizung, Kühlung, ungültige Netzdaten, §14a-/LPC-Begrenzung oder eine entzogene Freigabe beenden die automatische Verschiebung. Der WPM bleibt für Schutz, Mindestlaufzeiten und Nachheizung zuständig. Auch eine moderate Anhebung kann die Nachheizung auslösen.
- Vor der Ausgabe speichert der Adapter Normalwert und Auftrag in `Claim_JSON`. Erst eine spätere bestätigte Rücklesung vom Modbus-Adapter zählt als aktiver Wert. Bleibt die Rückmeldung aus, folgt keine blinde Wiederholung. Bei einem abweichenden lokalen Wert gibt das EMS die Regelung für diesen Kanal ab. Prüfe die Einstellung und starte nach Klärung neu.
- Bei Abschaltung oder Neustart wird ein noch eigener, eindeutig zurückgelesener Wert auf den gespeicherten Normalwert zurückgestellt. Das kann auch im Modus **Aus** oder **Nur Vorschau** einen ausstehenden Rückgabebefehl auslösen. Vor einem Wechsel der ISG-Instanz die Rückgabe am alten Ziel prüfen. `OutputOwned` bleibt bis zur Klärung eines offenen Auftrags gesetzt.
- Bei Strom-, Bus- oder Rechnerausfall kann der letzte Sollwert im WPM bestehen bleiben. Kontrolliere ihn vor Ort. Eine automatische Rückgabe setzt einen laufenden Adapter und eindeutige Rückmeldungen voraus.

## SG Ready und Kühlung

Die optionalen Empfehlungen bleiben intern. NORMAL und REDUCED stehen für SG Ready 2, BOOST für 3 und MAX für 4. Stufe 1, die Eingangsbits und das Leistungsregister 4259 werden nicht angesteuert. Die HT-Absenkung erfolgt ausschließlich über den Komfortwert.

Die getrennte Kühl-Empfehlung braucht bestätigten Kühlbetrieb, elektrische Leistung, gemessenen PV-Überschuss, Raum-, Vorlauf- und Taupunktmessung. Der vorgeschlagene Vorlauf liegt mindestens beim Taupunkt plus Sicherheitsabstand. Die Feuchte- und Taupunktüberwachung der Anlage bleibt maßgeblich. Weitere Angaben stehen in der [ISG-Installationsanleitung](https://www.stiebel-eltron.com/static/ste/docportal/manual/DM0000117548-gxg.pdf).
