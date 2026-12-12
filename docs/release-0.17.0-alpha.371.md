# Alpha 371 – Aufzeichnung, SQL und Historie

Die Warteschlange für die lokale Aufzeichnung braucht bei vielen großen Entscheidungen weniger Speicher. Das EMS komprimiert passende SQL-Pakete in einem Durchgang und aktualisiert geordnete Historien gezielt. Batterie-, Lade- und Wärmevorgaben bleiben unverändert. Für das Update sind weder eine Datenbankmigration noch neue Einstellungen nötig.

## Was sich im Betrieb ändert

- **Kurzer Neustart.** Beim Beenden vor der ersten gültigen Messung bleibt die gespeicherte Tagesbilanz erhalten. Zuvor konnte ein Stopp während der Initialisierung einen leeren Zwischenstand schreiben.
- **Lokale Aufzeichnung.** Beim Einreihen entsteht ein unabhängiger UTF-8-Datensatz. Erst beim Schreiben ergänzt der Recorder den aktuellen Journalstatus. Für die Warteschlange gelten weiterhin 128 Einträge und 8 MiB. Bei einem langen Ausfall des Datenträgers kann sie sich weiterhin füllen.
- **SQL-Versand.** Bis zu 16 Originale werden gemeinsam komprimiert. Bei Überschreitung der Paket- oder Bytegrenze prüft der Adapter kleinere Gruppen. Die Grenzen bleiben bei 60 KiB je Paket und höchstens vier Schreibvorgängen je regulärem Versandzyklus. Originale, die auf die unabhängige Bestätigung warten, belegen im nächsten Durchlauf keine erneuten Dateileseplätze. Eine gezielte Wiederholung oder ein Neustart liest sie erneut.
- **SQL-Nachweis.** Der Adapter prüft das vollständige Paket, bevor er ein einzelnes Mitglied berücksichtigt. Er verwendet die bereits gelesene Identität und vergleicht den SHA-256-Wert des unveränderten Originals. Bei einer offenen Anfrage bleibt die Sperre gegen parallele Prüfungen erhalten. Eine späte Antwort kann die zugehörigen Originale weiterhin bestätigen.
- **Diagnose.** Die Ereignis- und Leistungshistorie verwendet den JSON-Text unveränderter Zeilen erneut. Ein nachgereichter Stoppgrund aktualisiert die betroffene Zeile. Die UTF-8-Grenze von 2 MiB je exportiertem Verlauf gilt auch nach einem Neustart.
- **Historie.** Bei einer geordneten Zeitreihe sucht der Adapter Anfang und Ende des erneuerten Abschnitts per Binärsuche. Bei doppelten oder ungeordneten Zeitstempeln gilt die bisherige Zusammenführung. Eine leere Antwort löscht keine vorhandenen Messwerte.

## Messungen gegenüber Alpha 370

Linux, Node.js 24.24.0, jeweils sieben frische Prozesse pro Fassung und Messfall in wechselnder Reihenfolge. Die Tabelle zeigt Mediane. Grundlage ist [Alpha 370](https://github.com/fuchs-1978/ioBroker.ems-optimizer/commit/817cb3a1a5a8a7586e2ae4ec65a06d7889f5af5e).

| Test | Messgröße | Alpha 370 | Alpha 371 |
| --- | --- | ---: | ---: |
| 86 wartende Entscheidungen mit 8.365.686 Byte | Zusätzlicher Heap und ArrayBuffer zusammen | 13,38 MiB | 8,08 MiB |
| Dieselbe Warteschlange | Aufnahme der 86 Entscheidungen | 99,5 ms | 38,2 ms |
| Dieselbe Warteschlange | Kodieren und Leeren ohne Datenträger | 142,8 ms | 133,7 ms |
| 2.560 Originale in 160 SQL-Paketen | Versandvorbereitung und lokaler Rücklesevergleich | 1.675 ms | 527 ms |
| 1.000 wechselnde Diagnoseverläufe mit bis zu 100 Zeilen | Export | 1.585 ms | 255 ms |
| 84 Tage mit 8.064 Viertelstunden je Zeitreihe | 96 aufeinanderfolgende Aktualisierungen | 497 ms | 158 ms |
| 900 Sekunden simulierte Regelung mit Batterie, Heizung, Wallbox und Mii | CPU-Zeit des Testprozesses | 5.521 ms | 5.169 ms |
| Dieselbe Simulation | Laufzeit | 4.788 ms | 4.607 ms |

Für jeden Testfall stimmten die verglichenen SHA-256-Prüfsummen überein. Verglichen wurden die kodierten Journalinhalte, alle Transportpakete, jeder 50. Diagnoseexport, der letzte Historienstand sowie die simulierten Leistungswerte und Stellbefehle. Beide Fassungen lieferten 2.560 exakte Treffer bei 160 Veröffentlichungen, 96 simulierte Historienabrufe und 1.043 Diagnoseausgaben in der Anlagensimulation.

### Speicherbedarf und Grenzen des Vergleichs

| Spitzen-RSS des gesamten Testprozesses | Alpha 370 | Alpha 371 |
| --- | ---: | ---: |
| Warteschlange | 95,77 MiB | 74,59 MiB |
| Paketversand mit Vergleich | 88,91 MiB | 69,84 MiB |
| Diagnoseexport | 69,87 MiB | 75,85 MiB |
| Historienaktualisierung | 65,23 MiB | 50,32 MiB |
| Simulierte Regelung | 186,82 MiB | 190,82 MiB |

Der schnellere Verlaufsexport hält die Texte der aktuellen Zeilen im Speicher. Beim Export und in der Anlagensimulation lag der gemessene Spitzen-RSS höher. Die Speicherwerte der Testfälle lassen sich nicht addieren. Für die Warteschlange wurden nach der Speicherbereinigung sowohl der belegte JavaScript-Heap als auch die separat erfassten ArrayBuffer gemessen. In Alpha 371 entfielen rund 7,98 MiB auf diese Puffer.

Die Tests verwenden erzeugte Daten, lokale Ersatzfunktionen für die Datenbank und eine simulierte Anlage. Die Zeiten enthalten keine reale Datenbankwartezeit, Dateisynchronisierung oder Gerätekommunikation. Aus dem Vergleich lässt sich keine feste RAM- oder CPU-Ersparnis für eine bestimmte Installation ableiten. [RAM und CPU im Betrieb vergleichen](../README.de.md#arbeitsspeicher-der-instanz-vergleichen) · [Lokalen Schreibstau und SQL unterscheiden](../README.de.md#aufzeichnung-und-sql-prüfen)

## Messungen wiederholen

Benutze ein vollständiges Repository mit installierten Testabhängigkeiten und einen separaten Checkout von Alpha 370. Die Anlagensimulation verwendet die Testdateien des jeweiligen Checkouts. Das folgende Beispiel setzt den Ordner `../alpha370` voraus.

```sh
for scenario in queue transport history refresh control
do
  node --expose-gc tools/benchmark-recorder.js ../alpha370 "$scenario"
  node --expose-gc tools/benchmark-recorder.js . "$scenario"
done
```

Vergleiche je Messfall zuerst `sha256` sowie die Mengenangaben. Wechsle bei der nächsten Serie die Reihenfolge der beiden Aufrufe. Die [Tests zum Recorder](../test/recorder-drain.test.js) prüfen zusätzlich den Umgang mit blockierten Lesevorgängen, ausstehenden Bestätigungen, Wiederholung und Neustart anhand echter temporärer Dateien.
