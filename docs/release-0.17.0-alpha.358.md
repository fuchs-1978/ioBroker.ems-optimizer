# Alpha 358 – Speicherbedarf bei Prognose und Diagnose

Der Adapter abonniert einzelne Messwerte direkt. Bei Wetter und PV überwacht er die Prognosefelder für Stunden und Viertelstunden, die konfigurierten PV-Flächen und die Wetter-Ersatzquelle Carport. Das Wetterarchiv ruft seine zusätzlichen Felder weiterhin beim Archivieren ab. Für Prognosebäume unter `alias.*` verwendet der Adapter ein Abonnement pro Zweig, weil der ioBroker-Controller sonst dasselbe Alias-Ziel mehrfach registrieren kann.

Beim Aufbau des historischen Lastprofils ordnet das EMS jede Viertelstunde einmal ihrem Wochentag oder Feiertag zu. Die Beiträge der Zähler werden je Viertelstunde zusammengeführt. Bei mehrfach gemeldeten Werten zählt weiterhin die letzte gültige Messung der jeweiligen Quelle. Die Vollständigkeitsprüfung und die Zuordnung geschätzter Messlücken gelten auch beim gewichteten Profil.

Für unbestätigte DecisionRecords hält der Adapter einen kleineren Index im Arbeitsspeicher. Er prüft Sequenz, Identität und Prüfsumme der gespeicherten Originale auch bei der Wiederaufnahme. Der Eingangscache speichert Empfangszeit, Meldeweg und Zeitstempelprüfung gemeinsam. Im aktiven Schattenbetrieb kann die Simulation unveränderliche JSON-Zeichenketten mit dem Produktionszustand teilen. Veränderliche Zustandsobjekte bleiben voneinander isoliert. Beim Beenden der Vorschau wird deren Zustand freigegeben.

## Messungen gegenüber Alpha 357

Linux, Node.js 24.22.3, jeweils frische Prozesse und identische Eingaben für beide Stände. Die Werte sind Mediane. Spitzen-RSS bezeichnet den höchsten residenten Speicher des gesamten jeweiligen Testprozesses. Zusätzlicher Heap bezeichnet den im jeweiligen Test nach erzwungener Speicherbereinigung zusätzlich belegten V8-Heap. Die Zeilen messen verschiedene Betriebszustände und lassen sich nicht zu einer Einsparung für die laufende Instanz addieren.

| Messfall | Messgröße | Alpha 357 | Alpha 358 | Läufe je Version |
| --- | --- | ---: | ---: | ---: |
| 84 Tage, Medianprofil | Spitzen-RSS / Rechenzeit | 87,35 MiB / 566 ms | 71,29 MiB / 240 ms | 7 |
| 84 Tage, zeitlich gewichtetes Profil | Spitzen-RSS / Rechenzeit | 93,34 MiB / 492 ms | 70,48 MiB / 309 ms | 3 |
| 365 Tage, Medianprofil | Spitzen-RSS / Rechenzeit | 227,39 MiB / 2.072 ms | 156,90 MiB / 1.007 ms | 3 |
| Journal nach Neustart mit 16.384 unbestätigten Originalen | Zusätzlicher Heap | 19,73 MiB | 7,88 MiB | 3 |
| Eingangscache mit 8.192 IDs und 1.048.576 Folgemeldungen | Zusätzlicher Heap | 2,37 MiB | 1,84 MiB | 3 |
| Aktive Schattenvorschau mit 2.000 Zuständen | Zusätzlicher Heap | 4,37 MiB | 0,37 MiB | 7 |

Die Historientests verwenden zehn generierte Zeitreihen mit je 96 Viertelstunden pro Tag. Der SHA-256-Vergleich der berechneten Profile, Abdeckung und Lastwerte ergab in jedem Versuch identische Ergebnisse. Der Journaltest verwendet die mitgelieferte gekürzte Aufzeichnung aus Issue 123 in 2.048 Segmenten mit zusammen 15,78 MiB auf dem Datenträger. Die Schattenvorschau enthält 64 unterschiedliche Zeichenketten mit je rund 64 KiB.

Für den Vergleich an einer Anlage sind Prozesswerte bei vergleichbarer Laufzeit und Aktivität entscheidend. Ein Historienaufbau, ein SQL-Rückstau und eine aktive Schattenvorschau verursachen unterschiedliche Last. [Prozessmesswerte in ioBroker](../README.de.md#arbeitsspeicher-der-instanz-vergleichen)

## Messungen wiederholen

Für die Historien-, Journal- und Schattenmessungen kannst du denselben Benchmark gegen zwei lokale Checkouts ausführen. Die folgenden Befehle setzen voraus, dass Alpha 357 im Nachbarordner `../alpha357` und Alpha 358 im aktuellen Verzeichnis liegt. Das Journal entsteht in einem temporären Verzeichnis. Der Benchmark benötigt keine Verbindung zu einer ioBroker-Instanz.

```sh
node --expose-gc tools/benchmark-memory.js ../alpha357 history 84 median
node --expose-gc tools/benchmark-memory.js . history 84 median
node --expose-gc tools/benchmark-memory.js ../alpha357 journal 2048
node --expose-gc tools/benchmark-memory.js . journal 2048
node --expose-gc tools/benchmark-memory.js ../alpha357 shadow
node --expose-gc tools/benchmark-memory.js . shadow
```

Für das gewichtete Profil wähle `history 84 recent-weighted`, für ein Jahr `history 365 median`. Wiederhole die Messpaare mit wechselnder Reihenfolge und vergleiche bei der Historie auch die ausgegebenen SHA-256-Werte.
