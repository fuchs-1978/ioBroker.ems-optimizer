# 0.17.0-beta.19 · Thermische Vorschau im Admin und Ressourcenoptimierung

## Einstellungen in ioBroker Admin

Im vorhandenen Reiter **Wärmestrategie → Thermische Vorschau (nur lesend)** sind alle Modellparameter aus Beta 18 als normale Felder verfügbar. Die fünf Messquellen lassen sich über die Objektauswahl festlegen. Status und Lernfortschritt werden getrennt angezeigt. Die vorhandene WP-Raumtabelle und elektrische Gesamtleistungsmessung bleiben Voraussetzung.

- **Admin-Einstellungen für thermische Vorschau verwenden**: standardmäßig AUS. Dadurch bleiben bereits gesetzte Werte unter `Debug.ThermalShadow.Config_JSON` unverändert wirksam. Die bisherige Konfiguration ist im Reiter lesbar. Vor einem Wechsel bestehende Werte übernehmen; es erfolgt keine automatische Übertragung in die Instanzkonfiguration. Das alte JSON bleibt erhalten, wird im Admin-Modus aber ignoriert. Keine Rückkehr zum alten JSON bei ungültigen Admin-Werten.
- **Passive thermische Vorschau aktivieren**: separat und standardmäßig AUS. Konfiguration speichern und Adapter neu starten. Die Einspeisevergütung startet mit -1 (nicht gesetzt); Planungsleistung und Netzgrenze mit 0 W. Ohne gültige Werte und aktuelle Messungen bleibt die Vorschau ungültig. Auch eingeschaltet schreibt sie keine Geräte- oder Wärmepumpenbefehle.
- `Debug.ThermalShadow.LearningProgress` meldet kalibrierte Räume und gelernte COP-Bereiche; bei fehlenden Messwerten oder ausgeschalteter Vorschau steht die Anzeige auf „–“. Mindestanforderungen: drei gültige Abkühl- und Heizintervalle pro Raum, fünf passende COP-Messintervalle pro Bereich. Ein gelernter Bereich garantiert noch keinen vollständig planbaren Horizont.
- Bestehende Datenpunkte, die Lernaggregate und das Zusatzlast-Szenario bleiben kompatibel. Die Vorschau berücksichtigt vorhandene Speicherentladung im Netzplan nur einmal; gemeinsame WP-/Batterie-Steuerung ist noch nicht produktiv umgesetzt.

[Schritt-für-Schritt-Anleitung](../README.de.md#thermische-vorschau-einrichten-beta-19) · [Feldreferenz](admin-reference.de.md#thermische-vorschau-beta-19) · [Modellannahmen und Grenzen Beta 18](release-0.17.0-beta.18.md).

## Ressourcen- und Schreiblastverbesserung

1. Geräteprogramm-Diagrammreihen werden nur bei verändertem JSON, bei Neustart oder spätestens nach fünf Minuten erneut geschrieben. Die periodische Aktualisierung stellt versehentlich entfernte Blattobjekte und Zustandswerte wieder her; fehlgeschlagene Schreibvorgänge werden beim nächsten Tick wiederholt. Stopps, ungültige Serien und neue Zeitfenster ändern die Nutzlast und werden sofort veröffentlicht. Dies betrifft nur `Chart.DeviceProgramN_48h_json_chart`, nicht den 15-s-Gerätezyklus, den eigentlichen Fahrplan, Startabsichten, Profile, Reservierungen oder Ansagen. Verbraucher dieser Diagramme sollen die Zeitstempel der enthaltenen Punkte statt des Zustandszeitstempels für die Kurve verwenden.
2. Die Summenreihe der Haushaltsgeräte filtert geplante Geräte einmal statt je Viertelstunde.
3. Die thermische Modellrechnung prüft Raumtemperaturen und Komfort in einem Durchgang und baut die formatierten Ergebniszeilen erst für die gewählte Trajektorie auf. Bei doppelten Suchzuständen wird nicht jedes verworfene Ergebnisobjekt erzeugt. Die COP-Suche verwendet eine stabile Minimumsuche ohne Sortierung. Auswahl, Bewertung und Reihenfolge der Kandidaten bleiben unverändert.

### Reproduzierbare lokale Prüfung

| Test | Beta 18 | Beta 19 |
| --- | ---: | ---: |
| 100 unveränderte Geräte-Ticks in 25 min: Diagramm-Schreibaufrufe | 100 | 5 |
| Blattobjekt-Aufrufe für diese Diagrammreihe | 100 | 5 |
| Veröffentlichungen des eigentlichen Geräteplans | 100 | 100 |
| Thermisches 48-h-Szenario, 20 Räume, je Preis- und Komfortlauf | 233,3 ms | 123,5 ms |

Die ersten drei Werte stammen aus einem deterministischen Test mit einem beobachteten Gerät und gültigem Plan. Entferntes Objekt, Schreibfehler und Neustart sind zusätzliche Prüffälle. Die Zeitwerte sind Mediane aus sieben lokalen, abwechselnden Durchläufen unter Node 24 (synthetische Eingaben, kein Anlagenbenchmark); Preis- und Komfortergebnisse stimmen vollständig mit dem alten Modul überein. Laufzeitstreuung und Hostlast sind relevant. Das ist kein gemessener RSS-, SQL- oder Tagesenergiegewinn im Livebetrieb.

Wiederholung mit zwei lokalen Checkouts:

```sh
node tools/benchmark-thermal-shadow.js /pfad/zu/beta18 /pfad/zu/beta19
node --test test/device-program-coordination.test.js test/thermal-shadow.test.js test/admin-config.test.js test/admin-i18n.test.js test/admin-object-id-schema.test.js
npm run check:admin
npm run test:metadata
```

[Vorhandene Ressourcenprüfung](resource-audit-2026-12-27.md) · [Offene Ressourcenmessungen #26](https://github.com/fuchs-1978/ioBroker.ems-optimizer/issues/26). Noch offen sind die vollständigen 24–72-h-Anlagenmessungen, große Allokations-JSON-Ausgaben, Cache-Wachstum und SQL-/Journal-Korrelation. Keine pauschale Drosselung von Messungen, ACKs, Ereignissen, Befehlen oder Recorder-Daten.
