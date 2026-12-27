# Ressourcen- und Schreiblastprüfung – 27.12.2026

Geprüfter Code: [Beta 18, main](https://github.com/fuchs-1978/ioBroker.ems-optimizer/tree/7568ecb80777e604f31fd3722da621440d40c0a7).
Die Prüfung ist lesend. Sie verändert weder Stelllogik noch Historieneinstellungen, Freigaben, Retention oder SQL-Schema.

## Was bereits optimiert ist

- `lib/engine/core.js: write()` schreibt nur veränderte Werte. `main.js: setCompatState()` unterdrückt zusätzlich identische Wallbox-Anzeigestatus; `lib/latest-state-writer.js` bündelt wartende JSON-Ausgaben. Das ist keine allgemeine Freigabe zur Unterdrückung von Messungen, ACKs, Ereignissen oder Befehlen.
- `lib/engine/realtime.js: parsePlanSeries()` speichert den dekodierten Plan pro ID und nutzt bei regelmäßigen 15-Minuten-Zeitreihen einen direkten Indexzugriff. Keine erneute JSON-Dekodierung bei gleichem Inhalt.
- Der Recorder nutzt begrenzte Warteschlangen, kodierte Voll-/Delta-Datensätze, lokale Wiederherstellung und unabhängige SQL-Bestätigung. [Messvergleich Alpha 371](release-0.17.0-alpha.371.md). Der Historiencache nutzt eine Prüfsumme, eine atomare Dateiersetzung und eine 32-MiB-Dateigrenze.
- Die thermische Vorschau Beta 18 ist optional, ohne Timer im ausgeschalteten Zustand und mit begrenzten Lernaggregaten. Keine Speicherung vollständiger Messhistorien in diesem Modul.

## Stichprobe im laufenden Betrieb

Zwei lesende Stichproben einer Beta-18-Instanz mit abgeschlossenem Historienaufbau, rund 91–93 Minuten nach Neustart: RSS 497,30 → 492,13 MB, belegter Heap 114,59 → 94,85 MB, angezeigte CPU 31,07 → 27,58 %. Zum ersten Zeitpunkt: Recorderqueue, Verluste und Schreibfehler jeweils 0. Die Stichproben sind **kein** Lecknachweis, kein Vorher-/Nachher-Benchmark und keine Aussage über Langzeitlast.

Tatsächliche UTF-8-Länge ausgewählter Zustandswerte (ohne Benachrichtigungsprotokoll, Datenbank- und Historienoverhead):

| Relativer Datenpunkt | Bytes (erste Stichprobe) | Beobachtung |
| --- | ---: | --- |
| `Plan.Allocation_48h_JSON` | 227.350 | Größter der ausgewählten Werte; in zweiter Stichprobe 227.418 Bytes und 110 s neuerer Zeitstempel. |
| `Plan.Wallbox0_48h_JSON` | 49.732 | Im Vergleich unverändert. |
| `Forecast.TotalPrice_48h_JSON` | 32.566 | Im Vergleich unverändert. |
| `Plan.Appliances_48h_JSON` | 21.424 | Erneute Veröffentlichung mit 123 s neuerem Zeitstempel. |
| `Forecast.Baseload_48h_JSON` | 20.067 | Im Vergleich unverändert. |
| `Forecast.HouseLoad_48h_JSON` | 15.031 | Erneute Veröffentlichung. |
| `Forecast.PV_48h_JSON` | 14.279 | Im Vergleich unverändert. |
| `Plan.GridPower_48h_JSON` | 11.134 | Erneute Veröffentlichung. |
| `Chart.GridPower_48h_json_chart` | 5.977 | Erneute Veröffentlichung. |
| `Devices.Programs.1.Status_JSON` | 1.701 | Erneute Veröffentlichung. |
| `Debug.ThermalShadow.Learning_JSON` / `Plan_48h_JSON` | 2 / 66 | Unverändert; thermische Vorschau nicht aktiv. |

Ein 227-KB-Wert würde bei 96 vollständigen Veröffentlichungen pro Tag bereits rund 21,8 MB Rohpayload erzeugen, bei einer Veröffentlichung pro Minute rund 327 MB. Das sind **Rechenbeispiele**, keine gemessenen Tagesübertragungen oder SQL-Schreibmengen. Der Zustandszeitstempel allein liefert keine Anzahl zwischenliegender Publikationen; Ausgaben können zusammengefasst werden. Die Auswahl ist keine vollständige Inventur.

## Priorisierte nächste Schritte

| Priorität | Befund | Vorschlag und Abnahme |
| --- | --- | --- |
| P1 | `lib/device-programs.js: tick(), publish(), publishCharts()` läuft bei eingerichteten Geräten nach jedem Abschluss erneut in 15 s. Die Diagrammserie wird unabhängig von Änderungen gesetzt; `createOwnObject()` prüft das Blatt erneut. `applianceForecast()` fügt immer `updatedAt` ein. | Zunächst reine Diagrammwerte bytegleich deduplizieren und bekannte Objektmetadaten nur bei erster Erstellung/Konfigurationsänderung prüfen, mit Retry bei Fehler/Objektverlust. Keine Änderung der Startabsicht, Reservation, Ankündigung oder Aktualität. Test: 100 unveränderte Ticks, exakte Schreib-/Objektaufrufzahlen; Start/Stopp, ungültige Daten, Neustart und Fehler → sofort neue Ausgabe. Danach ggf. Zeitstempel und große Nutzlast trennen; Leser und Statusvertrag prüfen. 21,4 KB alle 15 s entsprächen isoliert etwa 123 MB/Tag bei idealem Takt, nicht real gemessener Last. |
| P1 | `lib/engine/planner.js: buildDevicePlan()` veröffentlicht zahlreiche 192-Slot-Reihen und zusätzlich das vollständige Allokations-JSON. Die produktive Regelung greift auf spezifische Planreihen zu; die große Allokation ist auch Diagnose-/Testvertrag. | Schreibhäufigkeit und Bytes **je ID** mit identischen Eingaben messen; Anzeige/Export ggf. kompakt bzw. opt-in zusätzlich anbieten. Bestehende Felder/IDs nicht unangekündigt ändern oder entfernen; externe ECharts-/Admin-/Skriptleser prüfen. Keine Verlangsamung der Planung für Deadline-/SoC-/Tarifänderungen; `Plan.Valid`/`Plan.LastUpdate` erhalten. |
| P2 | `main.js: preloadStates()` und `lib/input-state-cache.js` halten eigene und konfigurierte Fremdquellen plus Eingangsmetadaten; die geparsten Planwerte werden bewusst zusätzlich gehalten. | Größen nach Quelle, Zeichen-/Bytezahl, Anzahl Einträge und Wachstum über 24–72 h instrumentieren. Erst bei belegtem Wachstum gezielt aufräumen. Zeitstempel-Watermarks, vergangene Besitz-/Quellenbelege und Echo-Ordnung niemals pauschal wegwerfen. |
| P2 | SQL-Callbacks wurden in früheren Betriebsberichten trotz später bestätigter Originale verspätet. Die einmalige aktuelle leere Queue beweist keine Beseitigung der Ursache. | Lokalen Append/fsync, SQL-Transport, Fence, unabhängigen Readback und DB-Sperrsicht zeitlich korrelieren. Keine Änderung von MyISAM/InnoDB, Timeouts oder Aufbewahrung ohne getrennten Nachweis. |
| P3 | Lokaler npm-Pack-Trockenlauf Beta 18: 532 Dateien, 2.040.665 Byte komprimiert, 6.727.722 Byte entpackt (ohne Dependencies); davon ca. 2,60 MB lib, 1,66 MB Admin, 1,59 MB Dokumentation. | Laufzeitdateien von optionalen Entwicklungsbelegen unterscheiden. Dokumentation und Offline-Diagnose sind nützlich; nicht entfernen, solange Support-/Paketvertrag davon abhängt. Große Module erst nach Profiling und mit identischem Aktortrace refaktorieren. Paketgröße ist nicht RSS. |

### Prüfkriterien vor einer Codeänderung

1. Reproduzierbarer Test mit identischen Inputs und gleichem Startzustand: Laufzeit/CPU, RSS/Heap, Zahl und UTF-8-Bytes der Zustands- und Objektaufrufe, Journalbytes, Verluste, bestätigte Originale und Queue-Spitzen.
2. Unveränderte echte Aktorbefehle einschließlich Reihenfolge, Zeit-/Quellenvertrag, Stopps, Phasen- und Hausanschlussgrenzen, ACK-/Besitzkette, Schutz- und Fallbackverhalten. Keine pauschale Drosselung aller States.
3. Bestehende Admin-, Portal-, ECharts-, Recorder- und Fremdskriptschnittstellen prüfen; Neustart, Verbindungsverlust sowie Write-Fehler testen. Geänderte Formate nur versioniert und rückwärtskompatibel.
4. Über 24–72 Stunden vergleichbare Anlagenaktivität und Historienstatus beobachten. Ein einzelner geringer Heap nach Garbage Collection ist kein dauerhafter Gewinn.

Weiterführung: [Qualitäts-/Ressourcen-Issue #26](https://github.com/fuchs-1978/ioBroker.ems-optimizer/issues/26). Die Prüfung begründet noch keine neue Adapterversion und behauptet keine real erzielte Schreiblastreduktion.

## Nachtrag Beta 19

Die niedrig riskante P1-Diagrammoptimierung ist umgesetzt: bei 100 unveränderten 15-s-Ticks sinken Diagramm-Schreib- und Blattobjekt-Aufrufe von 100 auf 5, während der Gerätefahrplan 100-mal veröffentlicht wird. Bei Änderung der Nutzlast wird sofort geschrieben, unverändert spätestens nach fünf Minuten; Fehler/Neustart werden erneut verarbeitet. Die thermische Suche vermeidet verworfene Ergebniszeilen und wiederholte Sortierung. Im synthetischen 20-Raum-/48-h-Vergleich bleiben beide Trajektorien vollständig gleich. [Messverfahren, Zahlen und Grenzen](release-0.17.0-beta.19.md). Die übrigen P1–P3-Punkte bleiben offen und erfordern Messdaten; insbesondere weder Speicherleck noch reale tägliche Schreibleistung aus den Stichproben ableiten.
