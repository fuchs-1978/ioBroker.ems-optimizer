# EMS Optimizer – Anleitung für ioBroker

<img align="right" src="admin/ems-optimizer.png" width="104" alt="EMS Optimizer">

[![Gemeldete ioBroker-Installationen](https://iobroker.live/badges/ems-optimizer-installed.svg)](https://www.iobroker.dev/api/adapter/ems-optimizer/stats) [![npm-Downloads pro Monat](https://img.shields.io/npm/dm/iobroker.ems-optimizer?label=Downloads%2FMonat)](https://www.npmjs.com/package/iobroker.ems-optimizer) [![Aktuelle npm-Version](https://img.shields.io/npm/v/iobroker.ems-optimizer/latest)](https://www.npmjs.com/package/iobroker.ems-optimizer?activeTab=versions) [![GitHub-Sterne](https://img.shields.io/github/stars/fuchs-1978/ioBroker.ems-optimizer?style=flat&label=Sterne)](https://github.com/fuchs-1978/ioBroker.ems-optimizer/stargazers)

[English overview](README.md) · [Admin-Feldreferenz](docs/admin-reference.de.md) · [Versionsänderungen](README.md#changelog) · [Roadmap](https://github.com/fuchs-1978/ioBroker.ems-optimizer/issues/36)

**Erste Schritte mit 0.17.1.** Lass bei der ersten Einrichtung die Stellfreigaben ausgeschaltet. So kannst du Messwerte und Fahrplan prüfen, bevor das EMS Geräte steuert.

## Einstieg ohne Vorkenntnisse

Ein EMS (Energiemanagementsystem) verbindet die vorhandenen Geräte in ioBroker und entscheidet, wann es sinnvoll ist, Strom zu verbrauchen, zu speichern oder einzuspeisen. Du musst nicht alle Funktionen benutzen. Der Adapter ersetzt weder die Geräteadapter noch die Schutzfunktionen deiner Anlage.

**Für den Anfang reichen:** eine funktionierende ioBroker-Installation, ein Stromzähler am Hausanschluss mit Bezug und Einspeisung sowie die aktuelle PV-Leistung in Watt (W). Du brauchst zunächst weder Batterie noch Elektroauto, Wärmepumpe, dynamischen Tarif oder SQL-Historie.

| Reihenfolge | Was du tun musst | Woran du erkennst, dass es funktioniert |
| --- | --- | --- |
| 1. Installieren | Über den benutzerdefinierten Installationsdialog das npm-Paket wählen. | Instanz läuft; `System.Version` zeigt die gestartete Version. |
| 2. Nur messen | Netzbezug, Einspeisung und PV zuordnen. Alle Stellfreigaben bleiben aus. | Die Werte stimmen mit Zähler und Wechselrichter überein. |
| 3. Ein Gerät hinzufügen | Nur bei einem vorhandenen Gerät Messwerte, Status und echte elektrische Grenzen hinterlegen. | Die Istwerte stimmen; es werden noch keine EMS-Befehle ausgelöst. |
| 4. Fahrplan ergänzen | Historie, Wetter/PV-Prognose und zunächst einen Festpreis oder deinen tatsächlichen Tarif einrichten. | `Plan.Valid` und die Plananzeige geben den nachvollziehbaren Status an. |
| 5. Kontrolliert freigeben | Nur einen Ausgang freigeben, bestehende konkurrierende Regler für diesen Ausgang beenden und anschließend Auftrag, Bestätigung, Istleistung sowie Stopp prüfen. | Der reale Verbraucher reagiert erwartungsgemäß; erst dann weitere Geräte ergänzen. |

[Zur ausführlichen Schritt-für-Schritt-Anleitung mit Beispielwerten](#schritt-für-schritt-vom-netzanschluss-zum-ersten-gerät) · [Begriffe und Einheiten](#so-liest-man-die-admin-anleitung)


Der **Fahrplan** verteilt den voraussichtlichen Bedarf von Batterie, bis zu drei Fahrzeugen, Wärme und Haushaltsgeräten auf die nächsten 48 Stunden. Jede Viertelstunde hat eine PV-Prognose, eine erwartete Hauslast und bei eingerichteten Tarifen einen Preis. Die **Echtzeitregelung** prüft am Netzanschluss, welche Leistung jetzt verfügbar ist. Zieht eine Wolke vor die PV-Anlage, kann ein geplanter Ladevorgang deshalb mit weniger Strom weiterlaufen.

### Was möchtest du tun?

| Aufgabe | Hier geht es weiter |
| --- | --- |
| Zum ersten Mal einrichten | [Installieren](#installation-und-aktualisierung) · [Erste Messwerte und Freigaben](#schritt-für-schritt-vom-netzanschluss-zum-ersten-gerät) · [Alle 20 Admin-Reiter](#die-admin-reiter-in-bildschirmreihenfolge) |
| Strombezug und Preise verstehen | [Historie und Prognose](#admin-historie-und-prognose) · [Tarifzeiten und Modul 3](#admin-preise-und-tarife) · [Energiefluss-Dashboard](#energiefluss-dashboard) |
| Auto und Batteriespeicher abstimmen | [Ladeziele](#mobilitätsreserve-morgenminimum-und-abfahrts-soc) · [Warum wartet mein Auto?](#start-stopp-übergabe-und-phasenwechsel) · [Speicherreserve](#entladegrenzen-und-fahrzeugvorrang) |
| Wärme und Haushaltsgeräte planen | [Wärmepumpe](#admin-wärmepumpe) · [Warmwasser](#admin-warmwasser-heizstab) · [Heizpuffer](#admin-heizpuffer) · [Geräteprogramme](#programmplanung-für-haushaltsgeräte) |
| Eine Auffälligkeit prüfen | [Fehlersuche](#typische-einrichtung-und-fehlersuche) · [RAM und CPU](#arbeitsspeicher-der-instanz-vergleichen) · [Journal und SQL](#aufzeichnung-und-sql-prüfen) |

**Neu auf GitHub** · [0.17.1 – Wechsel von der npm-Beta](docs/release-0.17.1.md) · [Beta 33 – SQL-Recorder-Watchdog](docs/release-0.17.0-beta.33.md) · [Beta 32 – Elektrische Raumheizung](docs/release-0.17.0-beta.32.md) · [Beta 31 – Heizungsaktor-PWM](docs/release-0.17.0-beta.31.md) · [Beta 30 – Heizkreise & Räume](docs/release-0.17.0-beta.30.md) · [Beta 29 – TS2- und Heizkurvenparameter](docs/release-0.17.0-beta.29.md) · [Beta 28 – Raumtemperaturprognose](docs/release-0.17.0-beta.28.md) · [Beta 27 – Sollwertwechsel und Einschwingphasen](docs/release-0.17.0-beta.27.md) · [Beta 26 – Modbus-Quittierungen am Heizstab](docs/release-0.17.0-beta.26.md) · [Beta 25 – Wärmeanteile je Heizkreis](docs/release-0.17.0-beta.25.md) · [Beta 24 – Raumeinflüsse beobachten](docs/release-0.17.0-beta.24.md) · [Beta 23 – Lernanalyse und Optimierungsempfehlungen](docs/release-0.17.0-beta.23.md) · [Beta 22 – KNX-Heizanforderung skalieren](docs/release-0.17.0-beta.22.md) · [Beta 21 – eine Raumzeile, Lernen mit der Bestandsheizung](docs/release-0.17.0-beta.21.md) · [Beta 20 – Räume mit mehreren Heizkreisen](docs/release-0.17.0-beta.20.md) · [Beta 19 – Wärmestrategie und Ressourcen](docs/release-0.17.0-beta.19.md) · [Phasenfolger aktualisieren](docs/phase-follower-v3.md) · [Alpha 371 mit Messvergleich für Speicher und Laufzeit](docs/release-0.17.0-alpha.371.md) · [WPM-Vorschau und Komfortwerte](docs/heatpump-preparation.md) · [Drei Nachtladungen verteilen](docs/release-0.17.0-alpha.368.md)

## Was das EMS kann – und was noch in Entwicklung ist

| Bereich | Derzeitiger Funktionsstand |
| --- | --- |
| PV, Speicher, bis zu drei Fahrzeuge und Heizstäbe | Messwertbasierte Leistungszuteilung mit separaten Freigaben, Rückmeldungen und Anlagen-/Phasengrenzen. |
| Zeitvariable Strompreise und Netzentgelte | 48-Stunden-Fahrplan, Mindest- und Abfahrts-SoC, Verteilung der notwendigen Nachtladung im NT (Niedertarif) unter Berücksichtigung anderer geplanter Lasten. Ein nicht erreichbares Ziel bleibt ein Engpass, kein Versprechen. |
| Haushaltsgeräte | Beobachten und Lernen von Programmlasten, optionaler zeitgesteuerter Start geeigneter Geräte und Berücksichtigung ihrer Last im Plan. |
| Wärmepumpe WPM/ISG | Vorschau und separat freigegebene Komfort-/Sollwertverschiebung für Heizkreise und Warmwasser; die Wärmepumpe behält ihre eigene Regelung und Schutzfunktionen. |
| Thermisches Lernen und gemeinsame WP-/Batterieoptimierung | Seit Beta 18 gibt es eine rein passive Modellvorschau; Beta 19 ergänzt die Einrichtung im Admin, Beta 20 die Mehrfachzuordnung realer Räume zu Heizkreisen. Kalibrierung anhand echter Messdaten und eine gemeinsame produktive Optimierung sind noch offen. |

Nicht jedes Gerät ist automatisch kompatibel. Die vorhandenen unterstützten Steuerpfade benötigen passende Datenpunkte, bestätigte Rückmeldungen und eine Inbetriebnahme vor Ort. [Geräte und Schnittstellen](README.md#integrations) · [Offene Arbeiten](https://github.com/fuchs-1978/ioBroker.ems-optimizer/issues/36)

## Thermische Vorschau (Beta 19)

Die optionale, rein passive [thermische Vorschau](docs/release-0.17.0-beta.18.md) lernt aus echten WP- und Raummesswerten. Sie bewertet Wärmekosten, Modulation und mögliche Zusatzlast im bestehenden Fahrzeug-, Speicher- und Haushaltsplan. Sie verändert keine Sollwerte. Die geplante Batterieentladung im Hochtarif wird aus dem bestehenden Netzplan übernommen und nicht ein zweites Mal für die WP gutgeschrieben. Die Vorschau ist standardmäßig aus und erfordert gültige gekoppelte Strom-, Wärme-, Temperatur- und Betriebsdaten. [Einrichtung im Reiter Wärmestrategie](#admin-wärmestrategie) · [Messquellen und Freigabe](docs/release-0.17.0-beta.18.md#messung-und-lernen) · [Fachlicher Hintergrund](docs/thermal-flexibility-podcast-2026-12-27.md).

## Installation und Aktualisierung

Vorausgesetzt werden Node.js ab 22, ioBroker js-controller ab 6.0.11 und Admin ab 7.8.23.

**Versionsstand auf GitHub** · 0.17.1. Eine GitHub-Version ist nicht automatisch auf npm veröffentlicht. Die aktuellen npm-Tags findest du in der [Paketliste](https://www.npmjs.com/package/iobroker.ems-optimizer?activeTab=versions). Die ioBroker-Kataloge Latest und Stable werden unabhängig von den npm-Kanälen verwaltet.

| Gewünschter Stand | Wo du die Version findest |
| --- | --- |
| Veröffentlichte Version | `latest` zeigt auf die aktuelle npm-Standardversion. `beta` zeigt auf die aktuelle Beta. [Veröffentlichte Versionen](https://www.npmjs.com/package/iobroker.ems-optimizer?activeTab=versions) |
| Entwicklung auf GitHub | Die Paketversion auf `main` kann dem npm-Kanal voraus sein. Die Versionshinweise beschreiben die Änderungen dieses Stands. [Paketversion](package.json) · [Changelog](README.md#changelog) |
| Auf deiner Anlage aktiv | Unter **Objekte → ems-optimizer.0 → System → Version** steht die Version des zuletzt gestarteten Adapters. Prüfe dazu den aktuellen Instanzstatus und das Startprotokoll. |

1. Öffne im ioBroker-Admin unter **Adapter** im Expertenmodus den Installationsdialog und wähle **Benutzerdefiniert**. Trage `iobroker.ems-optimizer@latest` ein. Mit `iobroker.ems-optimizer@beta` folgst du ausdrücklich dem Beta-Kanal. Für eine bestimmte Fassung ersetze den Kanal durch die exakte Versionsnummer aus der Liste der veröffentlichten Pakete. Lege bei der Erstinstallation eine Instanz an, falls der Dialog das nicht bereits erledigt hat.
2. Öffne **Instanzen → ems-optimizer.0 → Einstellungen**. Bei einer weiteren Instanz lautet die Nummer entsprechend anders.
3. Öffne **EMS-Übersicht → Anlage einrichten**. Wähle unter **Messwerte** zuerst Netzbezug und Einspeisung am Hausanschluss und anschließend die gemessene Gesamtleistung deiner PV-Anlage. Alle drei Werte sind Leistungen in W. Bei einer PV-Anlage ohne BHKW bleibt **BHKW vorhanden** ausgeschaltet. Lass die Master-Freigabe beim Einrichten aus.
4. Prüfe unter **Netzanschluss / §14a / EEBUS** die Hausanschlussgrenzen und lege in den Gerätereitern fest, welche Geräte vorhanden sind. Ergänze **Historie und Prognose** sowie **Preise & Tarife**, wenn du einen Fahrplan nutzen willst. Richte anschließend einen realen Ausgang ein, etwa eine Wallbox mit einer bewusst niedrigen Inbetriebnahmegrenze.
5. Speichere und prüfe unter **EMS-Übersicht** die Messwerte, Hinweise und Gerätezuordnung. Erst danach folgt die [Freigabe des einzelnen Ausgangs](#admin-allgemein).
6. Prüfe nach einem Update `ems-optimizer.0.System.Version` und die wirksamen Einstellungen. Zeigt der Prozess noch die alte Version, starte die Instanz neu und prüfe erneut. [Laufzeitvoraussetzungen](docs/runtime-requirements.md)

## Schritt für Schritt: vom Netzanschluss zum ersten Gerät

Diese Anleitung beginnt mit einer neuen Testinstanz ohne aktive EMS-Ausgänge. Nach jedem Schritt speicherst du und kontrollierst das Ergebnis in **EMS-Übersicht → Betriebszustand**. Erst wenn die jeweilige Kontrolle passt, gehst du weiter. Die Beispielwerte sind keine Vorgaben für deine Anlage.

### Schritt 1: Nur den Netzanschluss einrichten

**Zunächst die Häkchen entfernen:**

| Reiter | Einstellung für den Einstieg |
| --- | --- |
| Allgemein | **Master-Freigabe für konfigurierte reale Ausgänge** und **ALPHA-Regelung für freigegebene Wallboxen und Warmwasser aktivieren …** aus |
| Wallbox 0, 1 und 2 | Jeweils **Wallbox … vorhanden / in Planung berücksichtigen** und **Regelfreigabe Wallbox …** aus |
| Warmwasser-Heizstab | **Warmwasser-Heizstab vorhanden / in Planung berücksichtigen** und **Regelfreigabe Warmwasser-Heizstab** aus |
| Heizpuffer | **Heizpuffer-Heizstab vorhanden / in Planung berücksichtigen** und die Regelfreigabe aus |
| Batteriespeicher | **Batteriespeicher vorhanden / in Planung berücksichtigen** und die Regelfreigabe aus |
| Wärmepumpe | **Wärmepumpe vorhanden**, **WPM-Sollwertsteuerung** und **Teilnahme am EMS** aus |
| Messwerte | **BHKW vorhanden** aus, wenn du kein BHKW hast |
| Geräte | Noch keine Temperatur-Sollwertoptimierung einrichten; Programmzeilen leer lassen oder auf **Aus** stellen |

Bei einer bereits laufenden EMS-Installation ist dies kein Verfahren zum Abschalten: zuerst die [Ausgänge kontrolliert außer Betrieb nehmen](#admin-allgemein) und deren tatsächlichen Stopp prüfen. Ein anderer vorhandener Anlagenregler darf beim reinen Einlesen weiterlaufen.

Öffne **EMS-Übersicht → Anlage einrichten → Messwerte**:

1. Wähle bei **Netzbezugsleistung** den aktuellen Bezug am Hausanschluss in **W**.
2. Wähle bei **Netzeinspeiseleistung** die aktuelle Einspeisung desselben Zählers in **W**.
3. Verwende getrennte, jeweils positive oder null betragende Leistungswerte. Tageszähler in kWh gehören hier nicht hinein. Liefert dein Zähler nur einen vorzeichenbehafteten Saldo, stelle daraus zuerst getrennte Quellen bereit: bei positivem Bezug etwa `Bezug = max(Saldo, 0)` und `Einspeisung = max(-Saldo, 0)`. Prüfe das tatsächliche Vorzeichen deines Zählers. Dieselbe Saldo-ID gehört nicht unverändert in beide Felder.
4. Speichere und öffne die EMS-Übersicht.

**Das solltest du jetzt sehen:** Bezug und Einspeisung entsprechen ungefähr den gleichzeitig abgelesenen Werten deines Zählers. Beispielsweise ergeben 800 W Bezug und 0 W Einspeisung einen Netzsaldo von +800 W. Eine noch fehlende PV-Quelle kann weiterhin **unbekannt** melden; auch der Fahrplan muss jetzt noch nicht gültig sein.

**Gegenprobe:** Schalte einen bekannten Verbraucher im normalen Betrieb ein. Der Bezug muss steigen oder die Einspeisung sinken. Bleibt ein Netzfeld unbekannt, prüfe Objekt-ID, Einheit und regelmäßige Aktualisierung der Quelle. Erst bei plausiblen Netzmesswerten weiter zu Schritt 2.

### Schritt 2: Die gemessene PV-Erzeugung ergänzen

1. Wähle unter **Messwerte → PV-Erzeugung** die **aktuelle gemessene Gesamtleistung aller PV-Wechselrichter in W** (`pvPowerId`). Bei mehreren Wechselrichtern brauchst du einen passenden Summenwert.
2. Keine PV-Prognose und keinen Tagesertrag in kWh auswählen. Die Prognose kommt erst in Schritt 5.
3. Speichere und vergleiche die Anzeige mit den Wechselrichterwerten.

**Das solltest du jetzt sehen:** Im Betriebszustand stehen drei aktuelle Werte: Netzbezug, Einspeisung und PV-Erzeugung. Nachts sind 0 W PV plausibel, **unbekannt** dagegen bedeutet keine bestätigte Null.

**Rechenprobe:** Erzeugt die PV 3.000 W und werden 2.200 W eingespeist, bleiben ohne weitere Erzeuger 800 W für Verbraucher und gegebenenfalls Batterieladung im Haus. Bei einem vorhandenen Speicher kann sich dessen Lade-/Entladeleistung verändern. Deshalb ist die Differenz nicht automatisch der reine Haushaltsverbrauch.

Wenn die drei Werte passen, weiter zu Schritt 3.

### Schritt 3: Messgrenzen und zusätzliche Quellen prüfen

1. Prüfe unter **Netzanschluss / §14a / EEBUS** die tatsächliche **Hausanschlusssicherung je Phase** und die vorgesehene Regelreserve. Übernimm keine Beispielgrenzen.
2. Ordne unter **Messwerte** vorhandene Messungen für L1, L2 und L3 zu. Kontrolliere Einheit, Vorzeichen und Phasenzuordnung. Die Summenleistung ersetzt diese Prüfung nicht.
3. Haus-/Unterzähler sind optional und unabhängig vom BHKW. Lasse sie zunächst leer, wenn ihre Messgrenze unklar ist. Notiere, ob sie etwa Wallbox oder Heizstab mitmessen, damit später keine Leistung doppelt abgezogen wird.
4. Nur bei vorhandenem BHKW: **BHKW vorhanden** einschalten und seine gemessene Erzeugung zuordnen. Seine Wirkung steckt bereits im Netzanschlusszähler.

**Das solltest du jetzt sehen:** Die ergänzten Werte passen zu den Quellen; nicht vorhandene Geräte werden nicht als eigene aktive Verbraucher eingeplant. Eine fehlende Prognose ist weiterhin ein eigener Hinweis und kein Beweis für einen fehlerhaften Netzanschluss.

### Schritt 4: Ein einziges Gerät lesend hinzufügen

Beginne beispielsweise mit einer Wallbox:

1. Aktiviere nur bei dieser Wallbox **vorhanden / in Planung berücksichtigen**. **Regelfreigabe** und **Master-Freigabe** bleiben aus.
2. Trage ihre Mess- und Statusquellen nach der [Wallbox-Anleitung](#admin-wallbox-0--miie-up) ein: insbesondere Ladeleistung, Phasenströme, Verbindungsstatus und Fahrzeug-SoC. Beachte: Die go-e-Ladeleistung wird dort in **kW**, Phasenströme werden in **A** zugeordnet.
3. Prüfe Fahrzeugname, Kapazität, Ladegrenzen und tatsächliche Anschlussphase.
4. Speichere und vergleiche die Geräteanzeige mit Wallbox und Fahrzeug.

**Das solltest du jetzt sehen:** Genau dieses Gerät mit plausibler Leistung, Status und SoC. Es erhält durch diesen Schritt noch keine EMS-Stellfreigabe. Ein angezeigter Wunsch oder eine Simulation ist kein Nachweis eines real gesendeten Befehls. Bei einem anderen ersten Gerät verwendest du dessen eigenen Einrichtungsabschnitt und lässt ebenfalls die Ausgänge gesperrt.

### Schritt 5: Erst jetzt Prognose und Preise ergänzen

1. Unter **Historie und Prognose** die vorhandene Historien-/SQL-Instanz und unterstützte Wetter-/PV-Prognosebäume zuordnen. Beginne für die Haushaltslast mit **Median**. Eine neue Installation hat möglicherweise noch zu wenig Historie.
2. Vergleiche Zeitstempel, Fläche und Einheit einer zukünftigen PV-Prognosestunde mit der Quelle.
3. Unter **Preise & Tarife** deinen tatsächlichen Vertrag abbilden. Für den Einstieg genügt ein korrekt hinterlegter Festpreis. Dynamische Reihen erst hinzufügen, wenn Format, Zeitbezug und Preisbestandteile geprüft sind.
4. Prüfe den Fahrplan und bei Preisen `Forecast.TotalPrice_48h_JSON`. Netzladen bleibt eine gesonderte Gerätefreigabe.

**Das solltest du jetzt sehen:** Bei ausreichenden gültigen Quellen erscheint eine nachvollziehbare Vorschau. Fehlende Historie, unbekannte Preise oder Prognoselücken zunächst anhand der Hinweise beheben. Ein fehlender gültiger Fahrplan lässt sich nicht durch Einschalten der Master-Freigabe reparieren.

### Schritt 6: Den ersten Ausgang kontrolliert freigeben

Folge jetzt der [Ausgangsinbetriebnahme unter Allgemein](#admin-allgemein): konkurrierende Stellskripte dieses Ausgangs beenden, Geräte- und gegebenenfalls gemeinsame Freigaben gezielt setzen, eine niedrige Inbetriebnahmegrenze wählen und erst dann die Master-Freigabe aktivieren. Vorhandene Schutz- und Hilfsfunktionen entsprechend ihrer Aufgabe beibehalten.

**Die Kontrolle ist erst vollständig, wenn du Auftrag, Gerätebestätigung, gemessene Wirkung und anschließenden Stopp geprüft hast.** Danach das nächste Gerät einzeln ergänzen. Bei der Wärmepumpe zuerst die WPM-Vorschau prüfen. SG Ready bleibt eine separate Empfehlung.


## Energiefluss-Dashboard

1. Lade die HTML-Datei aus dem Paketordner `examples` im ioBroker-Admin unter **Dateien → 0_userdata.0** hoch. Ruf sie über deinen Webadapter unter `/0_userdata.0/ems-energiefluss.html` auf. Lokal geöffnete Dateien und die Option `?demo` zeigen Beispieldaten. [Dashboard-Datei](examples/ems-energiefluss.html)
2. Das Beispiel verwendet `ems-optimizer.0` und eine konkrete Fahrzeug- und Quellenzuordnung. Prüfe die IDs in der Datei für deine Anlage. Die Seite liest aktuelle Zustände gesammelt über den Webadapter und einzelne Werte über dessen HTTP-Schnittstelle. Beim Speichern schreibt sie die geänderten Einstellungen mit `ack: false` und liest sie zur Kontrolle zurück.
3. Tippe auf eine Fahrzeugkachel. Oben unter **Geplante Abfahrt** stehen Datum, Uhrzeit, Abfahrts-SoC und Netzfreigabe. Unter **Ladegrenzen** stehen Mobilitätsreserve, Mindest- und Maximal-SoC. Min und Max sind im Beispiel bearbeitbar, wenn das EMS dieselben externen Grenzwert-Datenpunkte verwendet. [Wann das Fahrzeug lädt](#mobilitätsreserve-morgenminimum-und-abfahrts-soc)

## So liest man die Admin-Anleitung

| Begriff | Bedeutung beim Einrichten |
| --- | --- |
| Datenpunkt oder Objekt-ID | Vollständige Adresse unter **Objekte**, etwa `zaehler.0.netz.bezug_W` als Beispiel. Kopiere die ID deiner Anlage. Ein Basisdatenpunkt ist der gemeinsame Anfang mehrerer Objekt-IDs in einem Baum. |
| Sollwert und Istwert | Der Sollwert ist der Auftrag, etwa 6 A. Der Istwert ist die gemessene Reaktion. Eine Gerätebestätigung (ACK) und der tatsächliche Strom sind zwei eigene Prüfungen. |
| Leistung und Energie | W und kW geben an, wie viel Leistung gerade fließt. Eine Stunde mit 2 kW ergibt 2 kWh Energie. 1 kW entspricht 1.000 W. |
| SoC | Füllstand eines Akkus in Prozent. Bei 20 % Mindest-SoC darf eine 15-kWh-Batterie für den normalen Betrieb nur den Bereich oberhalb von ungefähr 3 kWh nutzen. |
| Netzverknüpfungspunkt (NVP) | Stelle, an der dein Haus Strom aus dem öffentlichen Netz bezieht oder dorthin abgibt. Das EMS rechnet mit positivem Saldo bei Bezug und negativem bei Einspeisung. |
| Hysterese | Abstand zwischen zwei Umschaltgrenzen. Sie verhindert häufiges Hin- und Herschalten in der Nähe einer Grenze. |

In **Objekte** kannst du Einheiten, Zustände und Zeitstempel ansehen. Ein als optional gekennzeichnetes Feld kannst du leer lassen, wenn die Funktion für deine Anlage entbehrlich ist. Bei einem Update kann für ein leeres Feld noch eine alte [Datenpunktzuordnung](#admin-erweiterte-datenpunkte) greifen. Die Feldreferenz nennt Vorgaben für neue Installationen und die technischen Schlüsselnamen. Verwende für Leistungen, Ströme und Temperaturen die Grenzen deiner Geräte und Anlage.

### Die Admin-Reiter in Bildschirmreihenfolge

| Reiter | Wann du ihn brauchst |
| --- | --- |
| [EMS-Übersicht](#admin-ems-übersicht) | Messwerte, Gründe und Gerätestatus kontrollieren |
| [Allgemein](#admin-allgemein) | Reale Ausgänge freigeben |
| [Netzanschluss / §14a / EEBUS](#admin-netzanschluss--14a--eebus) | Hausanschluss und vorhandene Netzbetreibersignale abbilden |
| [Messwerte](#admin-messwerte) | PV, Bezug und Einspeisung zuordnen |
| [Historie und Prognose](#admin-historie-und-prognose) | Verbrauch und Erzeugung vorausschätzen |
| [PV-Korrektur](#admin-pv-korrektur) | Wiederkehrende Prognoseabweichungen je PV-Fläche ausgleichen |
| [Preise & Tarife](#admin-preise-und-tarife) | Strompreis und gegebenenfalls zeitvariable Netzentgelte hinterlegen |
| [Wallboxen allgemein](#admin-wallboxen-allgemein) | Priorität, Parallelbetrieb und Wartezeiten festlegen |
| [Wallbox 0 – Mii/e-Up](#admin-wallbox-0--miie-up) | Erste Wallbox einrichten und gemeinsame Fahrzeugfelder verstehen |
| [Wallbox 1 – EQV](#admin-wallbox-1--eqv) | Zweite Wallbox einrichten |
| [Wallbox 2 – EQE](#admin-wallbox-2--eqe) | Dritte Wallbox einrichten |
| [Warmwasser-Heizstab](#admin-warmwasser-heizstab) | Trinkwarmwasser mit einem my-PV-Heizstab einplanen oder regeln |
| [Heizpuffer](#admin-heizpuffer) | Einen separaten Heizstab für den Heizkreis einrichten |
| [Batteriespeicher](#admin-batteriespeicher) | Stationären Speicher einrichten und seine Strategie festlegen |
| [Heizkreise & Räume](#admin-heizkreise--räume) | Heizkreise, Raumregler, Heizkurven, Raumhistorie und Bestandsheizung lernen |
| [Wärmepumpe](#admin-wärmepumpe) | WPM-Komfortwerte nach Tarif und PV planen und prüfen |
| [Wärmestrategie](#admin-wärmestrategie) | Kühlstatus und optionales Heizen bei günstigen Preisen einrichten |
| [Echtzeitregelung](#admin-echtzeitregelung) | Netzsollwert und Toleranzen einstellen |
| [Erweiterte Datenpunkte](#admin-erweiterte-datenpunkte) | Alte Zuordnungen bei einem Update prüfen |
| [Geräte](#admin-geräte) | Haushaltsprogramme oder Temperatur-Sollwerte einrichten |

## Admin: EMS-Übersicht

Hier siehst du die Ergebnisse und die Gründe für die aktuelle Zuteilung. Einstellungen änderst du im jeweiligen Gerätereiter.

| Anzeige | Was du dort prüfst |
| --- | --- |
| **Betriebszustand** und **Aktuelle Hinweise** | Sind die aktuellen Messwerte nutzbar? Liegt ein Konflikt oder eine fehlende Freigabe vor? |
| **Geräte auf einen Blick** | Welches Gerät ist verfügbar? Welche Leistung wird verlangt und welche gemessen? |
| **Fahrplan und Batterie-Vorschau** | Welche Abfahrt ist rechnerisch erreichbar und welche Speicherreserve zeigt der Plan an? |
| **Tagesbilanzen** | Netzbezug, Einspeisung und weitere Leistungsintegrale für die jeweilige Periode. Die Bilanzperiode wechselt um 20:00 Uhr (Europe/Berlin). Die Werte sind Schätzungen aus aufgezeichneten Messungen. Prüfe die Zeitabdeckung mit. |
| **Technische Diagnose** | Quellenqualität, Aufzeichnung, SQL-Speicherbestätigung, Reaktionszeiten und Gründe der Regelung. |

Unter **Objekte** ergänzen `Plan.Valid` und `Control.Valid` die Übersicht. Bei gültigen Istwerten kann die normale Leistungszuteilung mit `Control.PlanFallbackActive` weiterlaufen, wenn der Fahrplan fehlt. Preisgeführtes Laden, günstiger Netzstrom für Wärme und geplanter PV-Boost warten dann auf einen gültigen Fahrplan. [Übersicht und Zustände](docs/admin-reference.de.md#admin-ems-übersicht) · [Fahrplan-Ersatzbetrieb](docs/release-0.17.0-alpha.198.md)

## Admin: Allgemein

Die **Master-Freigabe für konfigurierte reale Ausgänge** erlaubt grundsätzlich Stellbefehle. Die Schalter **vorhanden**, **Regelfreigabe** und **Ausgang freigeben** geben zusätzlich das jeweilige Gerät und seinen Steuerpfad frei. Für die gemeinsame Wallbox-/Warmwasserregelung gibt es die **ALPHA-Regelung** und beim Heizstab eine **gemeinsame Produktivfreigabe**. Für WPM-Schreibzugriffe gelten zusätzlich die separaten Freigaben im Reiter Wärmepumpe.

1. Prüfe die Messung des betroffenen Geräts bei ausgeschaltetem Master. Der Schattenbetrieb modelliert eine Wallboxreaktion für die Diagnose.
2. Kläre, wer den Strom-, Leistungs- oder Startdatenpunkt schreibt. Beende konkurrierende Stellskripte des betreffenden Ausgangs. Getrennte Mess-, Schutz- und gegebenenfalls Phasen- oder Pumpenfunktionen bleiben entsprechend ihrer Zuordnung in Betrieb.
3. Setze die nötigen Freigaben für **einen** Ausgang und beobachte bei niedriger Inbetriebnahmegrenze Auftrag, Bestätigung und gemessene Wirkung. Prüfe auch den Stopp und die elektrische Ruhe.
4. Soll ein anderer Regler übernehmen, nimm die EMS-Freigabe zurück und deaktiviere gegebenenfalls den EMS-Phasenfolger gemäß seiner Anleitung. Gib den Folgeregler erst nach bestätigtem Stopp frei. `OutputOwned` beschreibt die Zuständigkeit im EMS. Für die Abschaltung brauchst du die Geräterückmeldung und die elektrische Messung. [Freigaben](docs/admin-reference.de.md#admin-allgemein) · [Phasenfolger](docs/phase-follower-v3.md)

## Admin: Netzanschluss / §14a / EEBUS

Trage bei **Physische Hausanschlusssicherung je Phase** den Anlagenwert ein. Die **Regelreserve unterhalb des Sicherungsnennstroms** lässt Abstand für wechselnde Hauslasten. Rechnerisch ergeben 50 A je Phase und 4 A Reserve eine Betriebsgrenze von 46 A je Phase. Das ist ein Rechenbeispiel. Reale Phasenmesswerte ordnest du unter **Messwerte** zu. Prüfe auch, auf welcher Netzphase eine einphasig ladende Wallbox tatsächlich liegt.

| Vorhandener Eingang | Einstellung und Kontrolle |
| --- | --- |
| §14a-Binärkontakt | Datenpunkt, Schaltlogik und Budgetquelle passend zur Anlage zuordnen. Das Signal und das gemeinsame Limit müssen in der Diagnose im erwarteten Zustand erscheinen. |
| EEBUS | Zusammengehörige Datenpunkte für **LPC.state** und **LPC.limit** verwenden. Die optionalen LPP-Datenpunkte gehören zur getrennten Erzeugungsseite. Sobald ein LPC-Eingang konfiguriert ist, sperrt der aktuelle Adapter die zusätzliche Gruppen-Netzbezugsbilanz (`groupNet`). |
| Deklarierte Gruppen-Netzbezugsbilanz | Benötigt eine erklärte gemeinsame AC-Messgrenze, vollständige zeitlich passende Quellen für die Gruppe und die konfigurierte Erfassung von Speichern. Die Felder gehören zur Inbetriebnahme einer solchen Gruppe. |

**Preise & Tarife** bestimmt den Kostenvergleich. Dieser Reiter bestimmt die im Betrieb einzuhaltenden elektrischen Budgets. Prüfe vor Stellfreigabe das Verhalten im Normalbetrieb und bei aktivem Begrenzungssignal. [Budgetquellen, Phasen und Messgrenzen](docs/admin-reference.de.md#admin-netzanschluss--14a--eebus) · [LPC-Integration #166](https://github.com/fuchs-1978/ioBroker.ems-optimizer/issues/166)

## Admin: Messwerte

Über **Anlage einrichten** in der EMS-Übersicht kommst du zu den drei Pflichtfeldern. Wähle zuerst **Netzbezugsleistung** und **Netzeinspeiseleistung** am Hausanschluss. Unter **PV-Erzeugung** wählst du die aktuelle gemessene Leistung aller Wechselrichter zusammen, etwa 3200 W. Nach dem Speichern zeigt der **Betriebszustand** alle drei Messwerte. Eine fehlende oder veraltete Quelle erscheint als „unbekannt“. Für die getrennten Netzfelder verwendest du positive oder null betragende Werte. Liefert dein Zähler nur einen gemeinsamen Wert mit Vorzeichen, stelle passende getrennte Quellen bereit und prüfe die Zuordnung. Das EMS bildet aus diesen beiden Werten das Saldo Bezug minus Einspeisung.

- Schalte einen bekannten Verbraucher im normalen Betrieb ein. Der Bezug sollte steigen oder die Einspeisung sinken. Prüfe bei PV-Überschuss die Gegenrichtung.
- Ergänze Außentemperatur, Haus-/Unterzähler und BHKW je nach Anlage. Ein Unterzähler zählt für die Lastprognose nur mit seiner tatsächlichen Messgrenze. Ziehe beispielsweise eine Wallboxleistung aus der gemessenen Hauslast nur ab, wenn der Hauszähler sie mitmisst. Das BHKW lässt sich separat anzeigen. Der Netzanschlusszähler enthält seine Wirkung bereits.
- Für die elektrische Begrenzung ordnest du vorhandene Messwerte auf L1, L2 und L3 zu. Eine Gesamtleistung kann eine hohe Belastung auf einer einzelnen Phase verdecken.
- Lass den normalen **Zeitstempelvertrag der Netzquelle** bei **Veröffentlichungszeiten**, solange dein Treiber keine gemeinsame Telegramm-Empfangszeit für Bezug und Einspeisung nachweislich liefert. Prüfe, dass die Quellen auch gleichbleibende Werte regelmäßig als aktuell bestätigen. [Messquellen, Zeitgrenzen und Datenqualität](docs/admin-reference.de.md#admin-messwerte)

## Admin: Historie und Prognose

Die Historie schätzt die typische Last deines Haushalts. PV- und Wetterprognose beschreiben die nächsten Stunden. Damit kann der Plan zum Beispiel Platz im Batteriespeicher für erwartete PV-Erzeugung vorsehen.

1. Trage bei **Instanz des Historien-/SQL-Adapters** die vorhandene Instanz ein, etwa `sql.0`. Prüfe unter **Objekte**, ob die genutzten Leistungsquellen tatsächlich historisiert werden. Der standardmäßige Rückblick von 84 Tagen nutzt die vorhandenen Werte.
2. Weise bei **Wetterprognose** und **PV-Prognose** jeweils den Basisdatenpunkt des unterstützten Baums zu. Vergleiche mindestens eine künftige Stunde mit Datum, Einheit und Leistung der Quelle. PV-Leistung wird in W für die jeweilige Fläche erwartet. Ordne die Namen der Flächen im [JSON-Feld für die Prognose](#pv-flächen-im-prognosebaum) zu.
3. Beginne beim **Verfahren für historische Lastprofile** mit **Median**. Es verwendet typische gemessene Werte nach Wochentag und Uhrzeit. Die aktuelle Gewichtung räumt jüngeren Tagen mehr Einfluss ein.
4. Für **50/50 Median + Lasso** aktiviere zusätzlich **Prognosevergleich Median / Lasso**. Lasso lernt Zusammenhänge aus der Historie. Die Mischung gilt je Viertelstunde, sobald ein gültiges, vorab gespeichertes Paar passt. In den übrigen Viertelstunden verwendet der Fahrplan den Median. Das Feld `source` in `Forecast.Baseload_48h_JSON` zeigt die verwendete Methode. Zum Zurückstellen wählst du **Median**.

Der Prognosevergleich kann auch bei produktivem Median mitlaufen. Vergleiche Modelle für dieselben gemessenen Viertelstunden und prüfe Abdeckung, Leistungsfehler und Energieabweichung. Das Wetterarchiv und die optionale Raumhistorie im Reiter **Heizkreise & Räume** sammeln Daten für spätere Auswertungen. [Quellformate, Cache und Vergleich](docs/admin-reference.de.md#admin-historie-und-prognose) · [50/50-Fahrplan](docs/release-0.17.0-alpha.293.md)

## Admin: PV-Korrektur

Unter **Monatliche PV-Korrekturfaktoren** kannst du für jede Fläche eine Zeile anlegen. Kopiere deren genauen Namen aus dem PV-Prognosebaum. **0,80** übernimmt 80 % der prognostizierten Leistung. **1,20** erhöht die Prognose um 20 %. Ohne gültigen Monatsfaktor verwendet das EMS 1,00.

Wenn eine Fläche im November an vergleichbaren Tagen regelmäßig etwa 8 kWh aus erwarteten 10 kWh erzeugt, ist 0,80 ein prüfbarer Ansatz für diesen Monat. Vergleiche danach mehrere Tage. Die Korrektur ändert die Vorausschau, während die Live-Regelung weiterhin die aktuelle Messung verwendet. [Zuordnung und Geltungsbereich](docs/admin-reference.de.md#admin-pv-korrektur)

<a name="admin-preise-und-tarife"></a>

## Admin: Preise & Tarife

Das EMS vergleicht den **gesamten Brutto-Arbeitspreis in ct/kWh** je Viertelstunde. 0,29 €/kWh entsprechen 29 ct/kWh. Der monatliche Grundpreis gehört nicht in dieses Feld. Beginne mit der für deinen Vertrag zutreffenden Preisart.

| Vertrag oder Datenquelle | Was du einträgst |
| --- | --- |
| Fester Arbeitspreis als Gesamtbetrag | Wähle **Vertragspreis gesamt mit Referenz-Netzentgelt**. Hinterlege den gesamten Vertragspreis brutto und das darin enthaltene Referenz-Netzentgelt. Für den Festbetrieb trägst du im Feld **Festes Netzentgelt** das geltende Entgelt mit der gewählten Brutto-/Nettobasis ein. Beispiel bei durchgehend brutto: 29 − 7 + 7 = 29 ct/kWh. |
| Getrennte Preisbestandteile | Wähle **Energieanteil plus Netzentgelt** und gib beide Beträge in ihrer korrekt gewählten Brutto-/Nettobasis an. |
| Dynamischer Energiepreis | Aktiviere ihn und wähle **Energy-Charts: DE-LU Day-Ahead** oder eine unterstützte externe Reihe. Ergänze die tatsächlich anfallenden Aufschläge. Bei externer Reihe kontrollierst du Einheit und Brutto-/Nettobasis. |
| Zeitabhängiges Netzentgelt | Aktiviere es für den anzuwendenden Tarif. Wähle die zeitbezogene externe Reihe oder **Jahrestarif mit Zeitfenstern**. Trage Tarifjahr, Standard-, Hoch- und Niedrigtarif sowie für alle vier Quartale lückenlose Tage im 15-Minuten-Raster ein. |

Ein zugeordneter externer Freigabeschalter bestimmt, ob die dynamische Quelle verwendet wird. Kontrolliere in `Forecast.TotalPrice_48h_JSON` den Preis vor und nach einem Tarifwechsel und vergleiche ihn mit deinem Vertrag. **Netzladen** wird gesondert im Reiter des Fahrzeugs oder der Batterie freigegeben. **Günstigpreisheizen** hat ebenfalls eine eigene Freigabe. [Preise, Reihen und Beispiele](docs/prices-and-tariffs.md) · [Admin-Felder](docs/admin-reference.de.md#admin-preise-und-tarife)

## Admin: Wallboxen allgemein

- **Wallboxen parallel laden** erlaubt mehrere gleichzeitige Ladevorgänge, sofern Mindestströme und das gemeinsame Budget zusammenpassen. Die **bevorzugte Wallbox** erhält bei knappem Budget Vorrang nach den geltenden Lade- und Schutzregeln. Für die manuelle Auswahl im Admin stellst du die Prioritätsquelle passend auf **Auswahl im Admin**.
- **Zusätzlicher Überschuss vor dem Start** und **Dauer des stabilen Überschusses vor dem Start** helfen bei wechselnder PV. Eine einphasige Wallbox benötigt bei 6 A und 230 V rund 1.380 W. Bei 300 W zusätzlichem Startüberschuss ergibt das im einfachen PV-Fall rund 1.680 W. Dreiphasig sind 6 A je Phase rund 4.140 W vor Startreserve. Weitere Lasten und Schutzreserven können die Freigabe beeinflussen.
- **Mindestlaufzeit** und **Ausschaltverzögerung** begrenzen Wechsel bei kurzen Wolken. Schutzbedingungen und ausdrückliche Stopps gelten auch während der Wartezeiten. Zeiteinheiten beachten, etwa 120 s = 2 min.
- Ändere Stromschritte, Rückmeldefristen und Phasenwechselzeiten erst anhand einer beobachteten Reaktion. Prüfe in der Übersicht, ob ein Fahrzeug auf Überschuss, die Startzeit, ein anderes Fahrzeug oder eine Gerätebestätigung wartet. [Gemeinsame Timer und Prioritäten](docs/admin-reference.de.md#admin-wallboxen-allgemein)

<a name="admin-wallbox-0-1-und-2"></a>

## Admin: Wallbox 0 – Mii/e-Up

Die drei Wallbox-Reiter haben dieselbe Vorgehensweise. Die Reiternamen sind vorgegeben. Mit **Fahrzeugname** gibst du deine tatsächliche Zuordnung an. Richte die erste tatsächlich vorhandene Wallbox ein. Die Nummer kann auch 1 oder 2 sein.

### Datenpunkte und elektrische Grenzen

| Bereich | Einrichten und prüfen |
| --- | --- |
| Fahrzeug und Verbindung | **SoC-Datenpunkt** des Fahrzeugs in %, **Fahrzeug-Verbindungsstatus** der Wallbox und gegebenenfalls **Ladefreigabe durch Benutzer** zuordnen. An- und Abstecken muss in der Diagnose erkennbar sein. |
| Messung | Für `wbNPowerId` erwartet das EMS die go-e-Ladeleistung in **kW**, etwa `go-e.N.energy.power`. Die Phasenströme werden in **A** zugeordnet. Prüfe beide bei einer laufenden Ladung. |
| Stromgrenzen | Tatsächliche 1P-/3P-Minima und -Maxima sowie Leistungslimit von Wallbox, Fahrzeug und Installation eintragen. **Von Wallbox L1 verwendete Netzphase** und **Feste Phasen im Produktivbetrieb** prüfen. |
| go-e-Ausgang | **Beschreibbarer go-e-Strom (amperePV)** und **beschreibbare go-e-Freigabe (allow_charging, 0/1)** getrennt von **bestätigtem go-e-Strom (ampere)**, Verbindung und Fehlercode zuordnen. Die Rückmeldung und die elektrische Reaktion beim Start und Stopp ablesen. |
| Phasenumschaltung | Für einen festen Betrieb **Dynamischen 1-/3-Phasenbetrieb** aus lassen. Beim dynamischen Betrieb schaltet ein geeignetes externes Skript entweder nach eigener Führung oder nach EMS-Vorgabe. Nur eine Instanz führt den Phasenwechsel. Prüfe bestätigten go-e-Phasenmodus und realen Strom je Phase. |

### Fahrzeug-SoC und Sitzungswechsel

Wähle bei **Quelle der SoC-Grenzen**, ob die Werte im Admin stehen oder aus zugeordneten Datenpunkten kommen. Der **Ziel-SoC** im Admin entspricht dem normalen **Maximal-SoC** im Dashboard. Wann das Fahrzeug sein Minimum erreichen soll, legt die aktivierte Mindest-SoC-Planung fest.

Bei eingetragener Abfahrt kann das EMS einen Teil der Ladung für die erwartete PV-Erzeugung freihalten. Entfällt ein PV-Fenster nach Erreichen des Zwischen-SoC, zeigt der Fahrzeugstatus den abgesicherten Beginn der Nachladung an. [Rechenbeispiel](docs/release-0.17.0-alpha.315.md)

Bei verzögerten Fahrzeugmeldungen kann **SoC aus gemessener Ladeenergie schätzen** den Ladestand zwischen zwei Fahrzeugmessungen fortschreiben. Dafür braucht das EMS einen echten Fahrzeug-SoC, die nutzbare Akkukapazität und einen zugeordneten AC-Ladeenergiezähler in kWh. Unter `Vehicles.WallboxN` zeigt `ReportedSoC_pct` den eingegangenen Fahrzeugwert, `EstimatedSoC_pct` die Schätzung und `SoC_pct` den wirksamen Ladestand. Beginnt die gespeicherte Zählerhistorie erst nach dem Messzeitpunkt einer verspäteten Fahrzeugmeldung, kann das EMS während derselben lückenlos gemessenen Ladung die Schätzung fortschreiben. In `SocEstimateStatus` steht dann `energy-estimate-pending-report`. Eine zeitlich zuordenbare neuere Fahrzeugmessung kann die Schätzung auch nach unten korrigieren. [Beispiel mit verspätetem SoC](docs/release-0.17.0-alpha.355.md)

Für Fahrzeugmeldung und manuelle Korrektur zählt der **Messzeitpunkt**. Ohne separates Messzeitobjekt verwendet das EMS das native `ts` der SoC-Quelle. Der Treiber muss dort die Fahrzeugmesszeit liefern. Bei gleicher Zeit hat die manuelle Korrektur Vorrang. Ein neuerer Fahrzeugwert kann sie auch mit niedrigerem SoC ablösen. Abstecken beendet die Fortschreibung aus der bisherigen Ladeenergie. Der letzte maßgebliche SoC bleibt über Abstecken und Neustart hinweg vor älteren Meldungen geschützt. [Zeitstempel, Zähler und manuelle Korrektur](docs/admin-reference.de.md#optionale-soc-schätzung-aus-ladeenergie-alle-drei-fahrzeuge)

<a name="mobilitätsreserve-und-vorhandene-abfahrtszeit"></a>

### Mobilitätsreserve, Morgenminimum und Abfahrts-SoC

Unter **Wallboxen allgemein → Zeitpunkt für den geplanten Mindest-SoC** ist **Täglich um 06:00 Uhr** voreingestellt. Aktiviere **Mindest-SoC des Fahrzeugs einplanen** an der jeweiligen Wallbox. Dieser Schalter ist bei einer neuen Instanz zunächst aus. In der Fahrzeugkachel des Energiefluss-Dashboards kannst du die Mobilitätsreserve zwischen 0 % und dem Mindest-SoC einstellen.

| Ladeziel | Verhalten |
| --- | --- |
| Mobilitätsreserve | Sobald das freigegebene Fahrzeug angeschlossen ist und unter der Reserve liegt, fordert es Ladeleistung an. |
| Mindest-SoC | Bis 06:00 Uhr Ortszeit nutzt das EMS verfügbaren PV-Überschuss und günstige Tarifviertelstunden, einschließlich Modul 3. Passt der Restbedarf in die günstigsten Zeitfenster, wählt es dafür den kleinsten ausreichenden Ladestrom in ganzen Ampere. Am spätesten Start berechnet es aus dem dann noch fehlenden Energiebedarf, ob eine laufende Reserveladung mehr Strom braucht. [Tarifplanung](docs/release-0.17.0-alpha.347.md) · [Reserveladung](docs/release-0.17.0-alpha.348.md) |
| Maximal-SoC | Bis zu dieser Grenze kann das Fahrzeug überschüssigen Eigenstrom laden, etwa aus der PV oder beim Mii auch aus dem BHKW. Günstigen Netzstrom darf das EMS oberhalb des Minimums einplanen, wenn die Preisladung für diese Wallbox eingeschaltet ist. |
| Abfahrts-SoC | Ein eigenes einmaliges Ziel mit Datum und Uhrzeit. Vor der gebuchten Abfahrtszeit bleibt der Termin beim Abstecken erhalten. Mit Netzfreigabe rechnet das EMS eingeplanten PV-Überschuss an und verteilt den Rest auf günstige Viertelstunden vor der Abfahrt. Bei gleichem Preis bevorzugt das EMS das spätere Fenster. Innerhalb des Fensters wählt es die niedrigste ausreichende Stromstärke und verteilt den Bedarf möglichst gleichmäßig auf ganze Ampere. Sobald die Wallbox bereit ist, kann eine freigegebene Tarifladung sofort beginnen. Das funktioniert auch bei ausgeschalteter freiwilliger Preisladung. Bei geplantem Dreiphasenstart prüft das EMS den freien Strom auf jeder Hausphase. [Terminladung](docs/release-0.17.0-alpha.345.md) · [Phasenwahl beim Start](docs/release-0.17.0-alpha.349.md) · [Ladestrom im Tariffenster](docs/release-0.17.0-alpha.350.md) · [Durchladen über Viertelstundengrenzen](docs/release-0.17.0-alpha.351.md) |

Kommt ein Fahrzeug mit 25 % zurück, fordert es bei 30 % Reserve sofort die ersten fünf Prozentpunkte an. Bei 50 % Minimum lassen sich die weiteren 20 Prozentpunkte bis 06:00 Uhr einplanen, auch bei ausgeschalteter optionaler Preisladung. Stehen Reserve und Minimum beide auf 50 %, fordert das Fahrzeug den gesamten Bedarf bis 50 % sofort an. Bleibt es über 06:00 Uhr angeschlossen, holt es einen offenen Mindestbedarf nach. [Beispiele und Einstellungen](docs/release-0.17.0-alpha.344.md)

Ist das Fahrzeug zur Abfahrtszeit noch angeschlossen und fehlt Energie zum gebuchten Ziel, gilt das Ziel für diesen Steckvorgang weiter. Mit Netzfreigabe kann die Wallbox bis zum gebuchten SoC nachladen. Ohne diese Freigabe nutzt sie oberhalb des Mindest-SoC verfügbaren Überschuss. Ziel erreicht, abgesteckt oder Buchung gelöscht – damit endet die Nachladung für diesen Termin. [Nachladen nach der Abfahrtszeit](docs/release-0.17.0-alpha.361.md)

Wenn mehrere Fahrzeuge ihr tägliches Minimum im selben günstigen Nachtfenster erreichen können, prüft das EMS eine Staffelung nach Fahrzeugpriorität. Es plant eine Viertelstunde Reserve am Ende des Tarifblocks ein. Bei knappem Zeitbudget können sich die Ladefenster überschneiden. Der Planer prüft den möglichen Ladestrom auf den zugeordneten Hausphasen, bevor er teurere Viertelstunden belegt. [Günstiges Fenster bei höherem Ladebedarf](docs/release-0.17.0-alpha.363.md) · [Beispiel für zwei Fahrzeuge](docs/release-0.17.0-alpha.362.md)

Laden drei Fahrzeuge einphasig auf getrennten Hausphasen, kann das EMS die Ströme im selben günstigen Nachtfenster gemeinsam planen. Reicht eine gleichmäßige Verteilung nicht aus oder würde sie die prognostizierte Netzspitze erhöhen, darf der Gesamtstrom um 1 A vom gemeinsamen Sollwert abweichen. Das EMS bevorzugt Viertelstunden mit wenig Hauslast und berücksichtigt weitere geplante Verbraucher. Ändert sich der Restbedarf deutlich, kann es die Ströme ab der nächsten Viertelstunde gemeinsam anpassen. Bei ausreichender Zeit bleibt die letzte Tarifviertelstunde als Reserve frei. [Nachtladung mit drei Fahrzeugen](docs/release-0.17.0-alpha.368.md)

**Ab Alpha 372** prüft das EMS zwischen 5 und 6 Uhr einen einzelnen SoC-Rückgang um mindestens zwei Prozentpunkte unter die bereits erreichte Mindestladung. Das gilt bei stehender Ladung, durchgehender Energiemessung und fehlendem separatem Messzeitpunkt. Der gemeldete Wert bleibt sichtbar. Im Status steht während der Prüfung `morning-drop-pending`.

Das EMS wartet höchstens 20 Minuten auf eine weitere Messung. Eine neue Meldung, eine Messlücke oder knappe Ladezeit beendet die Prüfung. Für die Nachladung rechnet das EMS mit der verfügbaren Ladeleistung einschließlich Leistungsabschlag und zehn Minuten Zeitreserve. Bei aktiver Fahrtbuchung oder unterschrittener Mobilitätsreserve greift die Wartezeit nicht.

Während der Morgenladung wählt das EMS im laufenden günstigen Tarifblock die kleinste ausreichende ganze Ampere-Stufe. Liegt der Bedarf nur kurz knapp über dem bereits freigegebenen Strom, wartet das EMS mit der Erhöhung, solange genug Zeit zum Aufholen bleibt. Für eine Absenkung muss die kleinere Stufe mindestens eine Minute bis zum Fensterende übrig lassen. Wird die Zeit knapp, erhöht das EMS den Strom sofort im Rahmen der Fahrzeug- und Anschlussgrenzen. Für die Auswahl der Tarifviertelstunden vergleicht es die benötigte und verfügbare Zeit in ganzen Millisekunden. [Stromwahl am Ende des günstigen Fensters](docs/release-0.17.0-alpha.366.md)

Ist **SoC aus gemessener Ladeenergie schätzen** aktiviert, kann das EMS für die Stromwahl die an der Wallbox gemessenen kWh weiterzählen, wenn das Fahrzeug seinen Ladestand in ganzen Prozent meldet. Eine bestätigte Zielmeldung oder ein bis zum Mindest-SoC fortgeschriebener Ladestand beendet die morgendliche Netzanforderung. Fehlt im nächsten gültigen Ladebudget die Leistung zum Weiterladen, schaltet die Wallbox direkt ab. Bei einer laufenden Überschussladung überbrückt die eingestellte Ausschaltverzögerung weiterhin kurze Leistungseinbrüche. [Stromwahl](docs/release-0.17.0-alpha.360.md) · [Ladeende am Mindest-SoC](docs/release-0.17.0-alpha.366.md)

### Alternative mit eingestellter Abfahrtszeit

Die folgenden Einstellungen gelten bei **Zeitpunkt für den geplanten Mindest-SoC → Eingestellte Abfahrtszeit**.

In diesem Modus kannst du auch eine Uhrzeit ohne Datum für das nächste Vorkommen verwenden. Bei einem datierten Termin ist der Abfahrts-SoC hier optional. [Abfahrtsregel und Datenpunkte](docs/release-0.17.0-alpha.338.md)

Bei aktivierter Abfahrt reserviert das EMS die Leistung, die das Fahrzeug für seinen Mindest-SoC zum eingestellten Zeitpunkt benötigt. Reicht die PV-Leistung dafür nicht aus, darf es die Differenz aus dem Netz beziehen. Das gilt auch für eine Wallbox ohne Fahrzeugvorrang im Parallelbetrieb. Die Rechnung zielt auf den Abschluss 15 Minuten vor Abfahrt und berücksichtigt die eingestellten Stromgrenzen am Ladeende.

Ab Alpha 331 beendet der erreichte Mindest-SoC die reguläre Abfahrtsladung. Bei 75 % Minimum und 100 % Ziel kann das Fahrzeug oberhalb von 75 % weiter mit PV-Überschuss laden. Wer zur Abfahrt auch den oberen Zielwert aus dem Netz anstrebt, aktiviert an der gewünschten Wallbox **Zusätzlich bis zum Ziel-SoC aus dem Netz laden**. Beim Update ist dieser Schalter aus.

**PV vor Abfahrt bei ausgeschalteter Preisladung.** Bei geeignetem Fahrplan lädt das Auto nachts nur bis zum nötigen Zwischenstand. Das EMS rechnet höchstens 80 % der bis zur Abfahrt nutzbaren PV an und prüft, ob das Mindestziel auch bei vollständigem PV-Ausfall mit der verbleibenden Netzladezeit erreichbar wäre. Den Zwischenstand und den Beginn des PV-Fensters findest du in `Plan.WallboxN_48h_JSON` unter `departurePv.reservePct` und `departurePv.releaseAt`. Manuelle Mindestströme und Ladestufen bei tiefem SoC können unmittelbar Leistung anfordern. [Abfahrtsladung](docs/release-0.17.0-alpha.306.md) · [PV-Fenster und Rückfall](docs/release-0.17.0-alpha.310.md)

Mit **Mindest-SoC des Fahrzeugs einplanen** kannst du die Ladung oberhalb der Mobilitätsreserve bis zur Abfahrt verschieben. Dafür braucht das EMS eine aktive Abfahrtsfreigabe, eine Uhrzeit in `Vehicles.WallboxN.DepartureTime` und eine positive `MobilityReserve_pct` unter dem Mindest-SoC. Bei ausgeschalteter Preisladung bekommt ein Auto ohne Termin bis zu seinem Minimum zuerst Leistung. Das Auto mit Termin kann übrigen PV-Überschuss nutzen. Der Fahrplan reserviert genug Zeit, um seinen Mindest-SoC auch ohne Sonne zu erreichen. Bei eingeschalteter Preisladung plant das EMS den Mindestbedarf in geeigneten Preisfenstern. [Einstellungen und Rückfallbedingungen](docs/admin-reference.de.md#mobilitätsreserve-und-vorhandene-abfahrtszeit)

### Start, Stopp, Übergabe und Phasenwechsel

**Die Batterie lädt mit 1,9 kW und das Auto wartet.** Prüfe zuerst, wie viel Leistung nach dem reservierten Speicheranteil für einen Fahrzeugstart übrig bleibt. Bei 230 V und 6 A braucht eine einphasige Wallbox 1.380 W. Sind 150 W zusätzliche Startreserve eingestellt, beginnt die normale PV-Startwartezeit ab 1.530 W. Während des Countdowns genügen 1.380 W. Fällt das Budget darunter, beginnt die Prüfung erneut. Solange die Batterie mit PV-Vorrang ihre aktuelle Zielstufe anstrebt, kann sie einen Teil des Überschusses binden. Auch Hausanschlussphasen und andere freigegebene Verbraucher können den Start begrenzen.

**Ab Beta 3:** Ist das Fahrzeug manuell bevorzugt und hat es eine noch nicht erreichte, bevorstehende gebuchte Abfahrt ohne Netzladefreigabe, erhält es den verfügbaren PV-Überschuss vor flexiblen Speicherzielen. Der Speicher nimmt den verbleibenden Überschuss auf. Mindest- und notwendige Prognosereserven, Kalibrierung, Startwartezeit und Geräteschutz bleiben bestehen. Die Abfahrt allein erlaubt keine zusätzliche Netzladung.

1. Vergleiche die Istleistung am Netzanschluss mit `Control.BatteryPVReserve_W` und dem aktuellen Viertelstunden-Ziel in `Plan.BatteryTargetSoC_48h_JSON`.
2. Lies unter `Control.WallboxN.AllocationDiagnostics_JSON` den Startgrund und unter `Vehicles.WallboxN.StartDelayRemaining_s` die Restzeit. `N` steht hier für 0, 1 oder 2. `Devices.WallboxN.OutputStatus` zeigt, worauf der Ausgang wartet.
3. Bei einem einzelnen SunEnergy-Kopf gibt es eine zusätzliche Übergabe an die bevorzugte PV-Wallbox. Dafür muss der Speicher zwei Minuten innerhalb von 50 W seiner verfügbaren Ladegrenze arbeiten. Hinzu kommen gemessene Einspeisung oberhalb des Speichertotbands sowie ausreichend Leistung für Mindeststrom und Startreserve. [Bedingungen und Leistungsbeispiele](docs/release-0.17.0-alpha.279.md)

Nach einer Reduktion um 1 A braucht die laufende PV-Ladung für die Rückkehr zur vorherigen Stromstufe drei neue Messwertpaare für Bezug und Einspeisung über mindestens zehn Sekunden. Den Grund `await-stable-pv-step` findest du in `Devices.WallboxN.IncreaseBudget_JSON`. [Rückkehr zur höheren Stromstufe](docs/release-0.17.0-alpha.356.md)

Lädt im Parallelbetrieb ein Auto allein bis zum Mindest-SoC und schwankt der verfügbare Strom um mehrere Ampere, braucht jede zusätzliche PV-Stufe nach einem Rückgang 45 Sekunden durchgehenden Überschuss. Bei sinkendem Überschuss kann das EMS den Strom sofort wieder senken. [Prüffall EQE](docs/release-0.17.0-alpha.337.md)

Bei einer Lücke in den Leistungsmeldungen der go-e-Wallboxen kann ein bereits ladendes Fahrzeug mit seinem bestätigten Strom weiterladen. Das EMS reserviert die Leistung und prüft Netzbezug, Einspeisung, jede Hausanschlussphase und die Netzbetreibergrenzen. Sind diese Prüfungen erfolgreich, hält die Wallbox den Strom bis zur nächsten gültigen Zuteilung. [Beispiel mit dem EQV bei 6 A](docs/release-0.17.0-alpha.333.md)

Aktiviere nach dem Zuordnen **Regelfreigabe Wallbox N** und **Wallboxausgang freigeben** mit passender **Stromgrenze für die produktive Inbetriebnahme**. Prüfe unter `Devices.WallboxN` den Auftrag und die Bestätigung und am Messwert den tatsächlichen Ladestrom. Wartet das nächste Fahrzeug, muss die bisherige Leistung zuerst physisch reduziert oder beendet und das Budget freigegeben sein. [Wallbox-Felder und Abnahmeschritte](docs/admin-reference.de.md#admin-wallbox-0-1-und-2) · [Phasenfolger](docs/phase-follower-v3.md)

## Admin: Wallbox 1 – EQV

Übernimm die [Einrichtungsschritte von Wallbox 0](#admin-wallbox-0--miie-up) mit den IDs der **zweiten** Wallbox und des dazugehörigen Fahrzeugs. Prüfe insbesondere echte 1P-/3P-Stromgrenzen und die Netzphase bei 1P. Unter **Objekte** findest du die Ergebnisse unter `Vehicles.Wallbox1` und `Devices.Wallbox1`. [Feldreferenz](docs/admin-reference.de.md#admin-wallbox-0-1-und-2)

## Admin: Wallbox 2 – EQE

Verwende für die **dritte** Wallbox die [Einrichtungsschritte von Wallbox 0](#admin-wallbox-0--miie-up) mit eigener Geräteinstanz, eigenem SoC und eigenen Grenzen. Prüfe die Messung unter `Vehicles.Wallbox2` und `Devices.Wallbox2`. Teste einen tatsächlichen Parallel- oder Übergabefall erst nach Prüfung der beteiligten Einzelausgänge. [Feldreferenz](docs/admin-reference.de.md#admin-wallbox-0-1-und-2)

## Admin: Warmwasser-Heizstab

Der Warmwasser-Heizstab erwärmt Trinkwasser im Speicher. Die **Mindesttemperatur** und der angenommene Tagesverbrauch bestimmen die modellierte Pflichtwärme. Die **Zieltemperatur** beschreibt den weiteren geplanten Wärmebedarf. Schutz- und Abschalttemperaturen gehören zur konkreten Anlage.

1. Aktiviere **Warmwasser-Heizstab vorhanden** und trage Speichervolumen, Leistungsgrenzen und die betrieblich vorgesehenen Mindest-, Ziel- und Schutztemperaturen ein. Gib Tagesbedarf und Verluste in kWh pro 24 h als Planungsannahmen an.
2. Ordne den beschreibbaren Leistungssollwert, die gemessenen Ausgangsleistungen, Verbindung, Freigabe sowie die vorgesehenen Speicher- und Austrittsfühler zu. Prüfe die Reihenfolge der Fühler von unten nach oben.
3. Wenn **Gemeinsamen Verteiler für Wallbox und Warmwasser verwenden** aktiv ist, gilt der **Warmwasseranteil** im gemeinsamen Leistungsbereich. Bei 50 % hängen die tatsächlichen Watt weiter von Wallbox-Mindeststrom, den Ein-/Ausschaltschwellen und dem nutzbaren Heizbudget ab. Eine laufende Mindestladung und Pflichtwärme können bei ausreichender Leistung und geeigneter oberer Warmwassertemperatur zusammenlaufen.
4. Prüfe den ersten Stelltest mit niedriger **Leistungsgrenze für die produktive Inbetriebnahme**. Vergleiche Sollwert, drei Ist-Ausgänge, Freigabe und Fühler. Ein eingeplanter Heizblock im Tarifplan benötigt eine tatsächliche Leistungsfreigabe.

In jeder Viertelstunde zeigt `Plan.Allocation_48h_JSON` die zulässige Netzleistung für Wärme (`thermalGridLimitW`) und den tatsächlich eingeplanten Netzanteil für Warmwasser (`dhwGridW`). Bei 0 W kann der Heizstab weiter PV-Überschuss nutzen. Ein ungedeckter Bedarf bleibt in der Wärmebilanz sichtbar.

Eine Spitze im Warmwasserfahrplan lässt sich in `Plan.DHWThermalDiagnostics_JSON` nachvollziehen. Unter `gridHeatShift` steht, wie viel bereits geplante Netzheizung in frühere, günstigere Heizviertelstunden verschoben wurde. Tankvolumen, Mindestwärmereserve, Batteriereserve und verfügbare Anschlussleistung begrenzen die Verschiebung. Ob der Heizstab tatsächlich Netzstrom nutzen darf, stellst du unter **Wärmestrategie** ein. [Beispiel mit Netz- und PV-Anteil](docs/release-0.17.0-alpha.313.md)

Der optionale Notbetrieb braucht einen passenden separaten Sensor und eine bewusst konfigurierte Einschalttemperatur. [Heizstab-Felder, Temperaturkennlinie und Rückmeldung](docs/admin-reference.de.md#admin-warmwasser-heizstab)

## Admin: Heizpuffer

Ein eigener Heizstab kann Wasser im Puffer des Heizkreises erwärmen. Verwende einen **separaten** my-PV-Aktor mit eigenem Sollwert, Verbindung und gemessenen Leistungen für L1 bis L3. Weise die reale Puffertemperatur zu und kontrolliere Volumen, Min-/Ziel-/Stopp-Temperatur und Maximalleistung. Der manuelle Temperatur-Ersatzwert dient der Planung.

Die **Heizpuffer-Sperre** und der gemeinsame [Kühlstatus](#admin-wärmestrategie) können die Freigabe begrenzen. Nach der einzelnen Ausgangsfreigabe prüfst du Sollwert, Leistung pro Phase, Temperatur und Sperrgrund des Heizpuffers. [Heizpuffer-Felder und Schutzbedingungen](docs/admin-reference.de.md#admin-heizpuffer)

## Admin: Batteriespeicher

### Anschließen und prüfen

1. Aktiviere **Batteriespeicher vorhanden / in Planung berücksichtigen**. Wähle bei **Verteilung des Speicherausgangs** für die aktuelle SunEnergy-Anbindung **SunEnergy-Standardadapter: 1–3 Köpfe mit SoC-Ausgleich** und gib die Treiberinstanz sowie Kopfanzahl an. Ein Kopf ist die Leistungselektronik eines Batterieturms. Ein Turm kann mehrere Akkupacks haben.
2. Am SunEnergy-Standardadapter steht **Steuermodus Aus** für einen deaktivierten Eigenregler. Jeder zugeordnete Kopf muss den lokalen Modus `LM=1` und den deaktivierten manuellen Modus `MM=0` bestätigen. Unter **Bisherige Einzelkopf-Zuordnung** werden Sollwert, AC-Rückmeldung, SoC, Treiberstatus und Modusdatenpunkte ausdrücklich zugeordnet. Die vorhandene Zuordnung kannst du in der Feldreferenz nachvollziehen.
3. Trage die bestätigte **Kapazität** der gesamten Batterie manuell ein oder wähle die Summe der online gemeldeten, gleich großen Packs und gib die bestätigte Kapazität pro Pack vor. Setze **maximale Ladeleistung** und **maximale Entladeleistung** als **Gesamtgrenzen**. Bei Kopfverteilung setzt du zusätzlich die Grenze je Kopf. Beispiel für zwei Köpfe mit je 2.400 W erlaubter Entladung: Eine Gesamtgrenze von 2.400 W hält beide zusammen bei höchstens 2.400 W. Bis zu 4.800 W sind erst mit entsprechender Gesamtgrenze, passenden Gerätegrenzen und freiem Anlagenbudget möglich.
4. Prüfe unter `Devices.Battery.Profile` gültigen SoC, Kapazität und Istleistung. Schalte **Regelfreigabe Batteriespeicher** und den **begleiteten Speicherausgang** für den Stelltest ein. Der SunEnergy-Sollwert `control.GS` und die AC-Leistung `grid.GP` sind positiv beim Entladen und negativ beim Laden. Im EMS ist das Batterievorzeichen umgekehrt. Kontrolliere beim Test die Änderung am Netzzähler. [Anbindung, Feldtabellen und Vorzeichen](docs/admin-reference.de.md#admin-batteriespeicher)

### Entladegrenzen und Fahrzeugvorrang

| Grenze oder Regel | Was sie bewirkt |
| --- | --- |
| **Mindest-SoC** im EMS | Grundwert für die Entladung. Neue Installationen starten bei 15 %. Passe ihn an die gewünschte Nutzung und die Batteriegrenzen an. |
| Mindest-SoC am SunEnergy-Gerät (`SI`) | Eigene Entladegrenze des Speichers. Die Kopfverteilung berücksichtigt sie zusätzlich. Die Gerätehysterese `SI1` beeinflusst, bei welchem SoC ein Kopf nach einem Stopp wieder entladen darf. |
| **Temperaturprognose für den Mindest-SoC verwenden** | Optional. Mit gültiger Wetterquelle wählt das EMS den eingestellten Mindestwert des passenden Temperaturbereichs für seine Tagesperiode ab 20:00 Uhr. |
| Prognosereserve | Bei mehr als sechs zusammenhängenden Stunden erwarteten Füllstands unter 20 % hebt das EMS die wirksame Grenze auf mindestens 20 %. Maßgeblich ist die 48-Stunden-Prognose vor der zusätzlichen Reserve. |
| Aktive Fahrzeug-Pflichtladung | Die Pflichtladung hat Vorrang. Sobald die Fahrzeuge nachweislich laden, kann der Speicher den am Netzzähler gemessenen Restüberschuss aufnehmen. Ausstehende Leistungsanstiege bleiben für die Verbraucher reserviert. Die Entladung für die Pflichtladung bleibt gesperrt. Die optionale Speicherhilfe außerhalb der Pflichtladung setzt mindestens 80 % Speicher-SoC und die Geräte- und Leistungsfreigaben voraus. [Beispiel und Messbedingungen](docs/release-0.17.0-alpha.316.md) |

Auch bei geplanter Fahrzeug-Netzladung decken PV und BHKW zuerst die aktuelle Last einschließlich Fahrzeug. Beispiel bei 4.140 W tatsächlicher Fahrzeugladung und 208 W freiem Eigenstrom nach Hausverbrauch: Es bleiben 3.932 W Netzbezug. Bei stattdessen 4.540 W freiem Eigenstrom sind noch 400 W Speicherladung möglich. Ausstehende Lastanstiege und eine separat freigegebene Speicher-Netzladung berücksichtigt das EMS zusätzlich. [Verteilung bei geplanter Netzladung](docs/release-0.17.0-alpha.354.md)

Beispiel mit **10 %** am Speicher und einem EMS-Grundwert von **10 %**. Bei aktiver Prognosereserve beendet das EMS die Entladung bei **20 %** über den Leistungssollwert. Die 10 % sind als Gerätegrenze in `SI` hinterlegt. Den wirksamen EMS-Wert siehst du in `Devices.Battery.EffectiveMinimumSoC_pct`. Ein einzelner Kopf kann durch seine eigene Geräte- oder Wiederanlaufgrenze früher gesperrt sein.

Liegt der gemessene SoC bei aktiver Prognosereserve unter 20 %, lädt das EMS bei verfügbarer Leistung nach. Freier PV-Überschuss darf bis zur zulässigen Ladeleistung genutzt werden. Netzstrom ergänzt im freigegebenen Fenster den fehlenden Anteil bis 1.000 W Gesamtladung. Bei 600 W freiem PV-Überschuss sind das bis zu 400 W Netzanteil. Bei genügend PV kann die Gesamtladung über 1.000 W liegen. Für den Netzanteil sucht das EMS ein rechtzeitig nutzbares günstiges Zeitfenster. Die Nachladung darf neben Fahrzeug-Pflichtladung laufen, soweit Netz-, Phasen- und Gerätegrenzen es zulassen. [Prognosereserve](docs/release-0.17.0-alpha.288.md) · [Nachladung mit PV](docs/release-0.17.0-alpha.292.md)

### Kleine Leistungen, PV-Vorrang und Netzladen

- **Netzphase von Kopf 1/2/3** ordnet jeden Speicherkopf L1, L2 oder L3 zu. **Unbekannt** verwendet eine vorsichtige Reserve auf allen Phasen. Mit **Phasenlage testen** misst das EMS die Zuordnung. Nach bestätigter elektrischer Rücknahme übernimmt es eine eindeutig erkannte Phase automatisch, auch wenn zuvor eine andere eingestellt war. Bei uneindeutiger Messung bleibt die bisherige Zuordnung erhalten. Derselbe Button steht bei jeder Wallbox. Während eines Wallboxtests pausiert der Speicher nach bestätigtem Stillstand. [Voraussetzungen und Ablauf](docs/release-0.17.0-alpha.296.md)
- **Bis zu dieser Gesamtleistung einen Speicherkopf verwenden** bündelt kleine Aufträge ab zwei Köpfen. Bei der Vorgabe **500 W** gehen auch 100 W an einen geeigneten Kopf. Beim Laden werden Köpfe mit niedrigerem, beim Entladen mit höherem SoC bevorzugt. Die **SoC-Hysterese für die Kopfauswahl** hält einen laufenden Kopf innerhalb der vorgegebenen **5 Prozentpunkte** im Einsatz. Neue Starts rotieren unter passenden Köpfen. Oberhalb der Schwelle verteilt das EMS nach SoC und Online-Packzahl. [Verteilung und Rückmeldung](docs/release-0.17.0-alpha.285.md)
- **Speicher vor PV-Autoladung laden und kleine Wallbox-Leistungssprünge puffern** und **Wallbox-Stromschritte nach dem Ziel-SoC des Speichers abstimmen** beeinflussen die optionale PV-Zuteilung. Die Tagesziele bestimmen, wie viel Kapazität für spätere PV und wie viel Ladebudget für Autos vorgesehen sind.
- **Speicherentladung im Niedertarif sperren** hält den Speicher während aller als Niedertarif eingetragenen Viertelstunden. Mit eingeschalteter Speicher-Netzladung lädt er nach erwartetem Hausbedarf, PV-Ertrag und Gesamtpreis. Eine bestätigte Fahrzeugpflichtladung kann gleichzeitig laufen, wenn Leistung frei ist. [Modul 3 und Terminladung](docs/release-0.17.0-alpha.346.md)
- **Speicherenergie für das nächste Hochtariffenster reservieren** hält gespeicherte Energie für die erwartete Hauslast im nächsten eingestellten Hochfenster zurück. Bei gleichem Preis bevorzugt der Fahrplan Viertelstunden mit höherer erwarteter Last nach PV. Der Regler entlädt nach dem gemessenen Bedarf. Aktiviere die Option, wenn die zeitabhängigen Netzentgelte für deinen Anschluss gelten. [Beispiel und Diagnose](docs/release-0.17.0-alpha.295.md)
- **Speicher-Netzladen in ausgewählten günstigen Zeiten erlauben** steuert die optionale Preisladung und lässt sich separat einschalten. Prüfe Preisobergrenze, Preis-Ziel-SoC und Mindestersparnis nach Speicherverlusten. Die Schutz-Nachladung der Prognosereserve folgt der oben beschriebenen eigenen Freigabelogik.
- **Totband der Speicher-Netzregelung**, Schrittweite und Rückmeldefrist bestimmen das Verhalten bei kleinen Änderungen. Prüfe zunächst die Geschwindigkeit deiner Netz- und Gerätemessung. Das Totband ist eine Toleranz in W. Die Kopfauswahl und der Geräte-Wiederanlauf verwenden eigene SoC-Abstände in Prozentpunkten.

Bei vorgehender Gerätezeit nutzt die koordinierte Einzelkopfregelung zwei fortlaufende Originalmeldungen. Für Leistungen über 100 W darf der Vorlauf beider Messungen jeweils höchstens zehn Sekunden betragen. Zusätzlich braucht das EMS aktuelle Messwerte für Netzbezug und Einspeisung. [Beispiel mit 2,4 kW Entladung](docs/release-0.17.0-alpha.332.md)

**Wiederanlauf nach GS-Konflikt.** Nach dem gesendeten Nullbefehl muss jeder konfigurierte Kopf in einer frischen Originalmeldung zugleich `GS = 0 W` und `GP = 0 W` bestätigen. Sobald alle Köpfe den Stillstand bestätigt haben, kann das EMS den nächsten Auftrag aus der aktuellen Netzleistung und den wirksamen Grenzen berechnen. `Devices.Battery.OutputStatus` zeigt den Grund, falls der Speicher weiter wartet. [Zeitfolge am Speicherkopf](docs/release-0.17.0-alpha.314.md)

Zur Diagnose zeigen `Plan.BatteryForecastReserve_JSON` die erwartete Unterschreitungsdauer und `Control.BatteryForecastReserveCharge_W` sowie `Control.BatteryForecastReserveGridCharge_W` die zugeteilte Gesamt- und Netzladeleistung. [Speicher-Nullregelung und Diagnose](docs/admin-reference.de.md#live-regelung-des-speichers)

## Admin: Heizkreise & Räume

Dieser Reiter funktioniert auch ohne angeschlossene Wärmepumpe. Hier werden HK1–HK5 mit Name und Heizkörper/FBH eingerichtet, Räume und A/B-Anteile zugeordnet, TS2-/PI-Parameter und manuelle Heizkurven dokumentiert sowie Raumhistorie und Bestandsheizungslernen eingerichtet. Prognosen, Prognosegüte, Raumeinflüsse und Optimierungshinweise stehen im selben Reiter. Die vorhandenen Felder und gespeicherten Werte sind unverändert; die WPM-Übernahme wird weiterhin separat unter **Wärmepumpe** gewählt. [Feldreferenz](docs/admin-reference.de.md#admin-heizkreise--räume).

## Admin: Wärmepumpe

Das EMS kann die WPM-Komfortwerte für bis zu fünf Heizkreise und Warmwasser getrennt verschieben. Ab Beta 15 gibt es je Heizkreis eine [gemeinsame Raumtabelle](docs/heatpump-preparation.md#gemeinsame-raumtabelle) mit individuellen Zielen und Heizobergrenzen. Bestehende Kühlräume behalten ihre Funktion. Die Vorschau zeigt Raumwerte bereits ohne angeschlossenen WPM.

1. Ordne die gemessene elektrische WP-Leistung mit Einheit und Messumfang zu. Aktiviere **Wärmepumpe vorhanden** erst, wenn die Messung läuft.
2. Wähle **Nur Vorschau** und trage die ISG-Instanz ein. Lege den Heizflächentyp unter **Heizkreise & Räume** fest und ordne bei WPM-Betrieb einen Einzelfühler oder mehrere Räume zu. Wähle in der Raumtabelle den Modus je Raum. Eine ausgewählte Heizzeile ersetzt den Einzelfühler. Übernimm den Komfortwert vom WPM als Normalwert und setze die Komfortuntergrenze.
3. Prüfe Ziel, Grund und WPM-Rücklesung. Mit **Eigene Werte für diesen Heizkreis** legst du Anhebung, Absenkung und Vorheizzeit individuell fest. Unter **Grenzen und Zeiten anzeigen** kannst du Vorheizzeiten, PV-Schwellen und Netzanteil anpassen. Tarifzeiten kommen aus **Preise & Tarife**, Preisgrenze und Netzbudget aus **Wärmestrategie**.
4. Zum begleiteten Test eines Kreises wähle **Freigegebene WPM-Sollwerte schreiben** und prüfe die EMS-Teilnahme sowie die globale Freigabe. Kontrolliere Übernahme und Rückgabe am WPM. Bei Strom- oder Verbindungsausfall kann der zuletzt geschriebene Wert bestehen bleiben.

Bei bereits laufender WPM-Kühlung kann das EMS mit PV-Überschuss den Kühlvorlauf senken. Für die Berechnung des Kühlvorlaufs braucht es den gemessenen Kreisvorlauf und je Raum die beiden Objekt-IDs für Temperatur und relative Feuchte. Vor dem Schreiben die Kreiszuordnung und einen unabhängig wirksamen lokalen Kondensationsschutz mit Freigabesignal prüfen.

[Inbetriebnahme und Register](docs/heatpump-preparation.md) · [Felder und optionale SG-Ready-Empfehlungen](docs/admin-reference.de.md#admin-wärmepumpe)

## Admin: Wärmestrategie

Ordne den **gemeinsamen Kühlstatus** zu, wenn der Heizpuffer-Kreis auch kühlt. Ein bestätigtes `true` beziehungsweise `1` meldet Kühlung. Prüfe bei einem konstanten Signal, ob der Treiber oder ein echter Quell-Heartbeat seine Aktualität nachweist. Während der Kühlung sperrt das EMS den Heizpuffer-Heizstab. Die Trinkwarmwasserbereitung hat einen eigenen Pfad.

Für bewusstes **Günstigpreisheizen** setzt du die gemeinsame Freigabe, den maximal akzeptierten Gesamtpreis in ct/kWh und das maximale gesamte Netzleistungsbudget in W. 0 W erlaubt kein preisgeführtes Netzheizen. Beim vorgesehenen Festtarif ist eine zusätzliche Zustimmung erforderlich. Prüfe im Fahrplan Zeitfenster und Wärmebedarf sowie im Livebetrieb Temperatur, Freigabe und gemessene Leistung. [Wärmefreigaben und Kühlstatus](docs/admin-reference.de.md#admin-wärmestrategie)


### Thermische Vorschau einrichten (Beta 19)

Dieser Abschnitt ist optional und nur sinnvoll, wenn eine Wärmepumpe mit passenden Messdaten vorhanden ist. Die Vorschau beobachtet und rechnet; sie steuert weder die Wärmepumpe noch den Speicher.

1. Im Reiter **Wärmepumpe** tatsächliche elektrische Gesamtleistung der WP (nicht nur den Inverter) und unter **Heizkreise & Räume** die Raumtemperaturen mit Komfortgrenzen hinterlegen. Die thermische Vorschau benötigt dafür keine Stellfreigabe.
2. In **Wärmestrategie → Thermische Vorschau (nur lesend)** das Häkchen **Admin-Einstellungen für thermische Vorschau verwenden** setzen. Wer Beta 18 bereits per JSON konfiguriert hat, kann die bisherigen Werte im Reiter einsehen und vor dem Wechsel in die Felder übernehmen. Ohne Häkchen bleibt die bisherige Objektkonfiguration unverändert wirksam.
3. Die fünf unterschiedlichen, bestätigten Messdatenpunkte auswählen: tatsächliche Wärmeleistung (W oder kW), Verdichterbetrieb (Boolean oder 0/1), tatsächlicher Raumheizbetrieb (Boolean oder 0/1, nicht Warmwasser/Abtauung), Außen- und gemessene WP-Vorlauftemperatur (°C). Die Quellen müssen aktuell sein.
4. Modellparameter eintragen: elektrische Planungsleistung bei voller Modulation, kleinster Modulationsanteil (0,3 = 30 %), Vorlaufsteigung, Einspeisevergütung und Netzbezugsgrenze. Mindestlauf- und Pausenzeiten sind Modellannahmen in 15-min-Schritten, keine Vorgaben an den Verdichter. Spitzen-/Modulationsgewichtungen sind Rechenstrafen, keine Gebühren. Puffervolumen und nutzbare Temperaturdifferenz sind optional; die Kapazität wird separat ausgewiesen.
5. **Passive thermische Vorschau aktivieren**, speichern und neu starten. Die Status-/Lernanzeige zeigt, ob Daten fehlen und wie viele Räume bzw. COP-Temperaturbereiche bereits ausreichend gelernt sind. Erst nach gültigen Messungen und ausreichender Kalibrierung entsteht ein Modellfahrplan. Die Einspeisevergütung ist zunächst -1 (nicht gesetzt); 0 W Planungsleistung/Netzgrenze verhindert ebenfalls eine versehentliche Aktivierung.

Die geplante Batterieentladung im Hochtarif wird nur einmal berücksichtigt. Eine gemeinsame, reale WP-/Batterieoptimierung bleibt ein späterer Arbeitsschritt. [Alle Modellgrenzen und Feldreferenz](docs/release-0.17.0-beta.19.md) · [Fachliche Grundlagen Beta 18](docs/release-0.17.0-beta.18.md).

### Lernanalyse und Optimierungsempfehlungen (Beta 23)

Unter **Heizkreise & Räume → Lernanalyse und Optimierungsempfehlungen** können Raumregler- und Heizkurven-Prüfhinweise aktiviert werden. Die Raumlern-Funktion benötigt keine Pumpenrückmeldung. Pumpenanforderungen ermöglichen ergänzende indirekte Heizkreis-Hinweise; echte Messwerte und aktive Kurvenparameter liefern bessere Evidenz. Mit **Nur beobachten (keine Empfehlung)** in der Raumtabelle einzelne Räume ausschließen. Nach einer manuellen Änderung eine neue Vergleichskennung wählen, um vergleichbare Vorher-/Nachher-Fenster auszuwerten. Das EMS ändert weder KNX noch Heizkurven. [Einrichtung und Grenzen](docs/release-0.17.0-beta.23.md).

### Zentrale Raum- und Heizkreiszuordnung (Beta 22)

Unter **Heizkreise & Räume → Zentrale Raum- und Heizkreiszuordnung** die zentrale Raumzuordnung aktivieren. Bei **Raumeingabe → Eine Zeile je Raum** je Raum Temperatur, optional Feuchte, Komfortwerte und bis zu zwei Heizkreise (A/B) mit Rolle und Nennanteil angeben. 0 % bedeutet unbekannt, die Summe je Kreis darf höchstens 100 % sein. Für zusätzliche Kreise oder echte Ventil-/Wärmemessungen gibt es die erweiterte Zuordnung. Kompatible bisherige Zuordnungen werden automatisch übernommen; komplexe bleiben unverändert.

**Aus bestehender Heizung lernen (nur lesend)** kann ohne Wärmepumpe, Modbus oder Wärmezähler eingeschaltet werden. Dazu die optionalen KNX-Raum-Sollwerte und Heizanforderungen in Prozent zuordnen und den vorhandenen Außentemperaturfühler verwenden. Unter **Skalierung der Heizanforderung** den tatsächlichen Wertebereich aller zugeordneten Anforderungen wählen: 0–100 % (Standard) oder 0–255 (255 = 100 %). Beim Wechsel werden inkompatible Lernstatistiken verworfen. Das EMS beobachtet getrennt nach Heizanforderung, Außentemperatur und Raum Temperaturänderungen. Die Anforderung ist keine gemessene Leistung oder Ventilposition; das Lernmodell gibt keine Stellbefehle und beeinflusst den produktiven Plan nicht.

Die thermische WP-Vorschau mit gemessener Wärmeleistung bleibt ein separater Schritt. **Wärmepumpe → Zentrale Räume auch für WPM-Regelung nutzen** erst nach bestätigter Heizkreiszuordnung, vollständiger Kühl-/Taupunktabdeckung und WPM-Vorschau einschalten. [Einrichtung, Lernstatus und Grenzen](docs/release-0.17.0-beta.21.md).

## Admin: Echtzeitregelung

Der **Netzsollwert** gibt das gewünschte Saldo vor. `0 W` bedeutet Ausgleich am Netzanschluss. `−100 W` zielt auf 100 W Einspeisung. `+100 W` zielt auf 100 W Bezug. Wähle den Sollwert, den du am Zähler prüfen willst.

Das **Totband** toleriert kleine Abweichungen. Die **gemeinsame Netzbezugstoleranz für PV-Wallboxen** betrifft die PV-Fahrzeugladung. Der Speicher besitzt zusätzlich sein eigenes Totband. **Simulation aktivieren** schaltet die gemeinsame Berechnung ein. Reale Befehle hängen weiterhin von den passenden Freigaben ab. Vergleiche `Control.ActualGridPower_W` und `Control.TargetGridPower_W` über mehrere Messzyklen. [Regelzyklus und Toleranzen](docs/admin-reference.de.md#admin-echtzeitregelung)

## Admin: Erweiterte Datenpunkte

Verwende für Mess- und Gerätedatenpunkte die beschrifteten Felder ihrer Reiter. Hier stehen zusätzlich die alte JSON-Zuordnung, die Namen der PV-Prognoseflächen und frühere Datenpunkte für freien Phasenstrom.

Bei einem Update kann ein vorhandener JSON-Eintrag für ein leeres normales Feld weiterwirken. Ein ausdrücklich ausgefülltes Feld hat Vorrang. Übertrage alte Zuordnungen einzeln und prüfe danach Quelle und Diagnose. [Migration und Priorität](docs/admin-reference.de.md#admin-erweiterte-datenpunkte)

### PV-Flächen im Prognosebaum

Für den direkten PV-Prognosepfad wertet der aktuelle Stand fünf Flächenplätze aus. Trage die tatsächlichen Namen der Unterordner im Feld **Bisherige Datenpunktzuordnung als JSON** ein. Beispiel für fünf bereits im Prognoseadapter eingerichtete Flächen

```json
{
  "PV_AREA1_NAME": "Ost",
  "PV_AREA2_NAME": "Sued",
  "PV_AREA3_NAME": "West",
  "PV_AREA4_NAME": "Carport",
  "PV_AREA5_NAME": "Garage"
}
```

Übernimm vorhandene JSON-Einträge in dasselbe Objekt. Prüfe `Forecast.PV_48h_JSON` gegen die Summe der zugeordneten Flächen für dieselbe Stunde. Der direkte Pfad braucht gültige Werte für alle fünf Plätze. Mit weniger Flächen kannst du die aktuelle PV-Messung und die Istwertregelung einrichten. Für den direkten PV-Fahrplan braucht der Prognosepfad eine passende Quellenstruktur. [Prognosequellen](docs/admin-reference.de.md#prognosequellen)

## Admin: Geräte

Die beiden Tabellen nutzen vorhandene ioBroker-Geräteobjekte. Art und Werte der Datenpunkte hängen vom Geräteadapter ab.

**Netzphasen der Hausgeräte im Betrieb erkennen** beobachtet die gemessene Leistung der eingetragenen Geräte und die Änderungen von L1–L3 am Netzanschluss. Nach mindestens drei passenden Lastwechseln mit Anstieg und Abfall zeigt die Übersicht die erkannte Phase. Wechselnde Speicher-, PV- oder andere gemessene Leistungen verwerfen die Messung. Eine Master-Freigabe ist dafür nicht nötig. Ergebnisse und Messnachweise bleiben je Leistungsmesspunkt gespeichert. Kleine oder uneindeutige Lastwechsel bleiben unbekannt. Für Kühlschränke kann auch in der Temperaturtabelle ein Leistungsobjekt mit Einheit eingetragen werden. Unter **Geräte → Erkannte Netzphasen der Hausgeräte** siehst du das Ergebnis. Für Geschirrspüler, Trockner und andere Hausgeräte ist die Phase schreibgeschützt. Einen eigenen Button **Phasenlage testen** gibt es bei jeder Wallbox und jedem eingerichteten Speicherkopf. [Messung der Hausgeräte](docs/release-0.17.0-alpha.297.md) · [Test für Wallbox und Speicher](docs/release-0.17.0-alpha.296.md)

### Programmplanung für Haushaltsgeräte

1. Lege für Geschirrspüler oder Trockner eine Zeile im Modus **Beobachten** an. Ordne das Objekt für die Fernstartfreigabe samt Wert, das Statusobjekt und dessen genaue Werte für bereit, läuft und fertig zu. Der JSON-Freigabewert kann zum Beispiel `true`, `1` oder `"Ready"` sein. Prüfe Wert und Typ im Objektbaum.
2. Für **Gewähltes Programm starten** ordnest du das Objekt der Programmauswahl und das passende beschreibbare Startobjekt zu. Ein vorhandenes Objekt für das aktive Programm unterstützt die Zuordnung zur tatsächlichen Ausführung. Aktivierte Fernstartfunktion am Gerät, bestätigter Bereitstatus und Programmauswahl müssen zusammenpassen.
3. Ordne eine historisierte Geräte-Leistungsmessung mit der passenden Einheit **W**, **mW** oder **kW** zu. Hat das Gerät noch kein gemessenes Programmprofil, starte ein beliebiges Programm einmal manuell und lass es vollständig durchlaufen. Danach kann das EMS auch ein erstmals gewähltes Programm per Fernstart einplanen. Dafür nutzt es je Viertelstunde den Mittelwert der bekannten Programmprofile dieses Geräts. Den tatsächlichen Verbrauch lernt es unter der ausgeführten Programmkennung. Schon beim nächsten Fernstart verwendet es das eigene Profil, sobald eine vollständige Messung vorliegt. Unter `Devices.ProgramProfiles` prüfst du Programm, Anzahl der gemessenen Läufe und Energie. Bei einer Zeile ohne Programmauswahl kannst du ein festes Viertelstundenprofil vorgeben, zum Beispiel `[1000, 500, 100, 0]`. Dieses Beispiel steht für eine Stunde mit etwa 0,4 kWh.
4. Wähle bei Bedarf ein Zeitfenster. `06:00` bedeutet **bis 06:00 Uhr fertig** (Ortszeit des ioBroker-Hosts). `+4` bedeutet **innerhalb von vier Stunden nach der Fernstartfreigabe starten**. Dieses Fenster läuft auch bei Neuplanung, Programmwechsel und Neustart ab der ursprünglichen Freigabe. Unter `Devices.Programs.N.Status_JSON` stehen der geplante Start und die geschätzten Kosten gegenüber dem Sofortstart.
5. Setze **Automatisch** erst nach dem Zuordnungs- und Profiltest. Mit Master und aktiver Echtzeitregelung prüft das EMS bei der Planung und unmittelbar vor dem Start die zugehörige Fernstartfreigabe, den Status und das gewählte Programm. Das EMS bestätigt den Start über die konfigurierte Betriebsrückmeldung. Am Leistungsmesspunkt kannst du unabhängig sehen, wann die Maschine tatsächlich Leistung aufgenommen hat. `Devices.Programs.N.Announcement` liefert in diesem Modus Ansagedaten, die ein eigenes Skript etwa für Alexa ausgeben kann.

Bleibt das Gerät bereit, darf das EMS nach 15 und nach weiteren 15 Minuten erneut starten. Vor jedem Versuch prüft es Freigabe, Bereitschaft, Programm und Zeitfenster. Fehlt fünf Minuten nach dem dritten Versuch die Laufmeldung, findest du den Fehler im Feld `startAttempt` des JSON-Zustands `Devices.Programs.N.Status_JSON`. [Zeitfolge und Fehleranzeige](docs/release-0.17.0-alpha.335.md)

Alle freigegebenen Geräte der Programmtabelle teilen sich denselben prognostizierten Überschuss. Das EMS berücksichtigt zuerst laufende Programme und bereits gesendete Starts mit ihrem verbleibenden Lastprofil. Unter den wartenden Automatikgeräten hat die frühere Fernstartfreigabe Vorrang. Bei Gleichstand entscheidet die Tabellenreihenfolge. Die Startzeiten werden im 15-Sekunden-Zyklus anhand der aktuellen Prognose neu berechnet. Zwei Geräte können gleichzeitig laufen, wenn der Überschuss für beide reicht oder das gemeinsame Zeitfenster günstiger ist. Ein bereits laufendes Gerät im Modus **Beobachten** zählt ebenfalls mit. Unter `Devices.Programs.N.Status_JSON` findest du den neuen Start in `plan.plannedStartAt` und den verwendeten Prognosestand in `plan.forecastUpdatedAt`. [Gemeinsame Planung und Startprüfung](docs/release-0.17.0-alpha.298.md)

<a name="geräte-relatives-startfenster-und-diagrammkurven-alpha301"></a>

Für ein Diagramm liefert `Plan.Appliances_48h_JSON` je Gerät den stabilen `deviceKey`, Programm, Start, Ende und eine Viertelstundenreihe mit mittlerer Leistung (`valueW`) und Energie (`energy_kWh`). Die Summenreihe umfasst eingeplante, gestartete und laufende Geräte. Vorschauen tragen `scheduled: false`. Unter `unresolvedDevices` stehen laufende Geräte ohne verwertbares Restprofil. Wenn der Hauszähler ein Gerät mitmisst, ist seine Last in der gemessenen Hauslast schon enthalten. [Gerätekurven und Zeitfenster](docs/release-0.17.0-alpha.301.md)

Startest du ein Programm direkt am Gerät, übernimmt der 48-Stunden-Fahrplan sein Restprofil mit der gemeldeten Startzeit. So berechnen Speicher, Wallboxen und Warmwasser den verfügbaren PV-Überschuss neu. Unter `Plan.Allocation_48h_JSON` zeigt `applianceW` den bereits in `baseW` enthaltenen Programmanteil. Misst ein konfigurierter Haus-Unterzähler das Gerät mit, kannst du das in der Programmzeile bestätigen. Dann zieht das EMS vollständig gemessene Programmlast beim Lernen der Grundlast ab. [Rechenbeispiel und Messzuordnung](docs/release-0.17.0-alpha.318.md)

Meldet das laufende Gerät eine Restlaufzeit, endet seine Prognose zur gemeldeten Endzeit. Für die Dauer des gelernten Profils verwendet das EMS dessen Leistungen. Für zusätzliche Minuten nutzt es die geglättete Leistung des Gerätesteckers oder, bei fehlender frischer Messung, die mittlere Profilleistung. Bei den unterstützten Statuspfaden von AEG/Electrolux und Home Connect erkennt es die Restzeitquelle automatisch. Für andere Quellen trägst du die Restlaufzeit in **Sekunden** in der Programmzeile ein. Die Fertigmeldung beendet die Reservierung für das laufende Programm. [Beispiel mit 35 Minuten Restlaufzeit](docs/release-0.17.0-alpha.357.md)

<a name="einzelne-geräteprognosen-in-echarts-alpha323"></a>

### Geräteprognosen in ECharts

Wähle beim Anlegen der Datenreihe **JSON** als Datenquelle. Für die erste Zeile der Geräteplanung verwendest du `ems-optimizer.0.Chart.DeviceProgram1_48h_json_chart`, für die zweite `ems-optimizer.0.Chart.DeviceProgram2_48h_json_chart`. Wähle **W**, Faktor **1** und eine Linie oder Stufenlinie. Werden die Gerätezeilen umsortiert, ändert sich die Zuordnung der Nummern. [Datenformat und Beispiele](docs/release-0.17.0-alpha.323.md)

### Temperatur-Sollwertoptimierung

Ordne die aktuelle Temperatur und den **beschreibbaren Sollwert** eines geeigneten Geräts zu, etwa bei einem Kühlschrank mit dafür vorgesehener Schnittstelle. Trage die vom Gerät erlaubte niedrigere Optimierungstemperatur und die normale Temperatur ein. Bei stabilen Bedingungen kann das EMS einen niedrigeren Wert in ein günstiges Preisfenster oder in verfügbaren Überschuss legen. Ohne geeigneten Anlass wählt es die Normaltemperatur. Starte die Prüfung mit Master aus und kontrolliere `Devices.Setpoints.N`. Ein realer Schreibbefehl erfordert beide gültigen Rückmeldungen und passende Objektgrenzen. [Gerätefelder und Statuswerte](docs/admin-reference.de.md#admin-geräte)

## Typische Einrichtung und Fehlersuche

| Was du beobachtest | Wo du zuerst nachsiehst |
| --- | --- |
| Die Übersicht meldet fehlende Daten | **Messwerte**, richtige Instanz, Einheit, Aktualität und Bestätigung. Bei verbundenen Quellen den zugehörigen Originalstatus prüfen. |
| Ein Gerät steht im Fahrplan und bleibt aus | **Allgemein** und Gerätereiter, dann Geräte-, Benutzer- oder Fernstartfreigabe, aktuelle Begrenzungen und vorhandene Leistung prüfen. |
| Das Auto lädt aus dem Netz, obwohl wenig PV da ist | Fahrzeug-SoC mit der Sofortreserve vergleichen. Danach Morgenminimum, Freigabe für den gebuchten Termin, manuelle Stromvorgabe und Preisladung prüfen. [Ladeziele](#mobilitätsreserve-morgenminimum-und-abfahrts-soc) |
| Der Speicher entlädt nicht | **Batteriespeicher** und `Devices.Battery.EffectiveMinimumSoC_pct` prüfen. Dazu kommen eine mögliche Fahrzeug-Pflichtladung, Geräte-SoC, Wiederanlaufgrenze und Rückmeldung. |
| Der Speicher lädt und eine PV-Wallbox wartet | Vergleiche Speicherreserve, freie Startleistung und Restwartezeit desselben Regelzyklus. [Beispiel mit 1,9 kW Speicherladung](#start-stopp-übergabe-und-phasenwechsel) |
| Das Hausgerät läuft länger als im gelernten Programm | Vergleiche die Restzeit des Geräts in Sekunden, die aktuelle Leistung und die Endzeit in `Plan.Appliances_48h_JSON`. [Geräteprognose](#programmplanung-für-haushaltsgeräte) |
| In der Tagesauswertung fehlen Daten | Kontrolliere Zeitabdeckung, Verlustzähler und unabhängige SQL-Bestätigung. Ein lokaler Eintrag in `Debug.Shadow.RecordJournalStatus` kann noch auf SQL warten. `Debug.Shadow.RecordSQLPending` zeigt den Rückstand und `Debug.Shadow.RecordSQLLastError` den letzten Fehler. [Aufzeichnung und SQL](docs/admin-reference.de.md#diagnose-sql-und-datenqualität) |

Bei einem Störungsbericht helfen laufende Version, Uhrzeit mit Zeitzone, Gerät, erwartetes Verhalten und ein kleiner passender Ausschnitt von Auftrag, Bestätigung und Messwert. [Diagnose und SQL](docs/admin-reference.de.md#diagnose-sql-und-datenqualität) · [Support](SUPPORT.md)

### Arbeitsspeicher der Instanz vergleichen

Öffne unter **Objekte → system.adapter.ems-optimizer.0** die folgenden ioBroker-Zustände. Bei einer anderen Instanz ersetzt du die `0` durch ihre Nummer.

| Datenpunkt | Bedeutung |
| --- | --- |
| `memRss` (MB) | Vom Prozess im Arbeitsspeicher belegte Seiten, einschließlich V8, Code und nativer Speicherbereiche. Im Kompaktmodus teilen sich mehrere Adapter einen Prozess. |
| `memHeapUsed` und `memHeapTotal` (MB) | Von JavaScript-Objekten belegter Heap und von V8 aktuell bereitgestellter Heap. Der belegte Heap ist Teil des bereitgestellten Heaps. Für den Vergleich mit RSS betrachte die Werte einzeln. |
| `cpu` und `eventLoopLag` | CPU-Auslastung und Verzögerung bei der Verarbeitung von Ereignissen. Vergleiche mehrere Messpunkte bei gleicher Geräteaktivität. |
| `uptime` (s), `compactMode` | Laufzeit seit dem letzten Start und Information darüber, ob der Adapter in einem gemeinsamen Prozess läuft. |

Für einen Versionsvergleich erfasse mehrere Messungen unter ähnlichen Bedingungen, etwa nach abgeschlossenem Historienaufbau bei vergleichbarer Wallboxaktivität. Ein Neustart unterbricht die Messreihe. Für einen Rückblick brauchst du bereits aufgezeichnete Prozesswerte. Die Byte-Angaben in `ems-optimizer.0.Debug.Shadow.RecordJournalStatus` beschreiben die Journaldateien auf dem Datenträger. [Historienaufbau und Recorder-Diagnose](docs/admin-reference.de.md#diagnose-sql-und-datenqualität) · [Speichervergleich für Alpha 358](docs/release-0.17.0-alpha.358.md) · [Aktuelle Ressourcenprüfung und Optimierungsansätze](docs/resource-audit-2026-12-27.md)

### Aufzeichnung und SQL prüfen

Das EMS legt die Entscheidungen zuerst lokal ab. Danach veröffentlicht es Pakete über ioBroker. Für die SQL-Bestätigung muss der Adapter das Original aus der Datenbank zurücklesen und Sitzung, Sequenznummer sowie SHA-256-Prüfsumme abgleichen. Du findest die folgenden Datenpunkte unter `ems-optimizer.0.Debug.Shadow`.

| Was fällt auf? | Was du prüfen kannst |
| --- | --- |
| Die Warteschlange wächst | Öffne `RecordJournalStatus`. Unter `recorderQueue` stehen Anzahl und Bytes der wartenden Einträge. Schon vor 128 Einträgen können 8 MiB erreicht sein. Vergleiche `activeOperation` und `lastAppendBatch` mit der Uhrzeit des Vorfalls. |
| Es liegen noch Dateien auf dem Datenträger | `RecordJournalRecords` und `RecordJournalBytes` zählen auch bestätigte Einträge, die zur Rekonstruktion einer Folge noch gebraucht werden. Für offene Bestätigungen ist `RecordSQLPending` maßgeblich. |
| Die Zahl offener Bestätigungen steigt | Prüfe zuerst `RecordWriterStatus` und danach `RecordReaderStatus`. Steigt `RecordSQLConfirmed` weiter und sinkt der Rückstand wieder, arbeitet der Adapter die offenen Einträge ab. |
| Ein Fehler liegt länger zurück | In `RecordSQLFailures_JSON` stehen die zuletzt erfassten Fehler. Vergleiche die Zeitpunkte derselben Anfrage. Eine frühe SQL-Antwort mit langem `journal-complete` deutet auf den lokalen Abschluss hin. Bei `transport` wartet der Adapter auf die Antwort. |
| `RecordDropped` oder `RecordWriteErrors` steigen | Beide Zähler können denselben Verlust erfassen. Addiere sie daher nicht. Markiere den Zeitraum als lückenhaft und prüfe `RecordJournalStatus` auf die damalige Warteschlange und die Schreibdauer. |

**Beispiel** · Sind 11 Bestätigungen offen, die lokale Warteschlange leer und die Verlustzähler unverändert, vergleiche die Werte nach einigen weiteren Prüfzyklen. Eine verspätete SQL-Antwort kann Originale noch bestätigen. Ein früherer Verlust bleibt auch bei später leerer Warteschlange eine Lücke.

[Aufzeichnung und Datenqualität](docs/admin-reference.de.md#diagnose-sql-und-datenqualität) · [Wiederherstellung](docs/admin-reference.de.md#sql-wiederherstellung-und-historische-lücken) · [Messverfahren und Grenzen](docs/release-0.17.0-alpha.371.md)

## Aktuelle Änderungen

Die jüngsten Änderungen stehen mit Datum und Link zum jeweiligen Versionshinweis im englischen Changelog. Die Versionshinweise erläutern die Betriebsbedingungen und enthalten Rechen- oder Messbeispiele. [Aktuelles Changelog](README.md#changelog) · [Ältere Versionshinweise](CHANGELOG_OLD.md#deutsche-versionshistorie)

## Offene Arbeiten

Die [Ressourcenprüfung vom 27.12.2026](docs/resource-audit-2026-12-27.md) dokumentiert Datenpunktgrößen, vorhandene Schreiboptimierungen und priorisierte nächste Verbesserungen. Sie ist keine neue Regelungsfreigabe.

Die Roadmap ordnet offene Funktionen und Anlagenprüfungen den zuständigen Issues zu und verlinkt die abgeschlossenen Tagesberichte. Die Einrichtung im Browser und die Diagnoseanzeigen werden in der Admin-Abnahme verfolgt. [Roadmap #36](https://github.com/fuchs-1978/ioBroker.ems-optimizer/issues/36) · [Admin-Abnahme #26](https://github.com/fuchs-1978/ioBroker.ems-optimizer/issues/26)

### Lernende Optimierungsdiagnose (Beta 11)

Kurze, nachgewiesene PV-/Speicher-Leistungseinbrüche können den Einschaltzähler des bevorrechtigten Fahrzeugs begrenzt pausieren. Die Pausenzeit zählt nicht als Freigabezeit. [Beta 12](docs/release-0.17.0-beta.12.md).

In der EMS-Übersicht zeigen die neuen Vorschauen einen gemeinsamen Fahrplanvergleich, beobachtete Speicherreaktionen, scheinbare AC/SoC-Wirkungsgrade und die letzten beobachteten Entscheidungen. Sie ändern keine Stellbefehle. Die adaptive Median/Lasso-Lastprognose ist separat auswählbar und fällt ohne qualifizierten Nachweis auf 50/50 bzw. bei fehlenden Prognosepaaren auf Median zurück. [Details und Grenzen](docs/release-0.17.0-beta.11.md).

### Optionale Bauphysik (Expertenansicht)

Unter **Allgemein → Expertenreiter Bauphysik anzeigen** lässt sich der standardmäßig ausgeblendete Reiter **Bauphysik** einschalten. Die bestehende Raumtemperaturprognose, Lernhistorie, Heizkurvenbewertung, Reglereinstellungen und sämtliche Schreibfreigaben bleiben unverändert. Voraussetzung ist das Lernen der Bestandsheizung mit einfacher hydraulischer Raumzuordnung.

Räume über ihre hinterlegte Temperatur-ID auswählen. Geprüfte Raumflächen, optional die wirksame Wärmekapazität, Flächen und U-Werte der Bauteile gegen Außenluft, Fensterausrichtungen sowie gegebenenfalls den Wärmeübergang zu Nachbarräumen eintragen. Unbekannte Werte leer lassen; erdberührte Bauteile gehören nicht in die Außenluft-Tabelle. Raumkopplungen sind symmetrisch und werden nur einmal eingetragen. Die Vollständigkeit nur bestätigen, wenn die Außenbauteile und relevanten Raumkopplungen erfasst sind. Quellenbemerkungen unterscheiden Planungs- und geprüfte Bestandswerte.

Die passive Auswertung berechnet bekannte Transmissionsanteile (U × Fläche in W/K und Wärmeleistung bei aktueller Temperaturdifferenz), Fensterorientierungen sowie Temperaturdifferenzen und bekannte Wärmeübertragung zwischen Räumen. Bei ausdrücklich vollständigen Angaben und bekannter Wärmekapazität wird zusätzlich eine theoretische passive Temperaturänderung mit ähnlichen beobachteten Fenstern ohne Heizanforderung verglichen. Lüftung, Sonneneinstrahlung, Restwärme und tatsächlich gelieferte Heizwärme werden dabei nicht aus der Anforderung abgeleitet. Die Auswertung ist keine Heizlastberechnung und ändert keine Gira-Parameter. Der Schalter blendet den Reiter wieder aus und beendet die zusätzliche Diagnose, ohne die Eingaben zu löschen.
