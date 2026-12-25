# 0.17.0-beta.15 · Gemeinsame Raumtabelle

Im Reiter **Wärmepumpe** unter **Nur Vorschau** für jeden Heizkreis den Heizflächentyp auswählen. **Alle Räume dieses Kreises** erscheint bei Heizkörpern und Fußbodenheizung. Für Kühlwerte zusätzlich die Vorschau des passenden Kühlkreises wählen. Raumwerte lassen sich bereits ohne angeschlossenes ISG prüfen.

- Jeder Heizraum hat ein eigenes Ziel und eine Obergrenze für die zusätzliche Wärme. Die kleinste Komfortreserve entscheidet über die HT-Absenkung. Die Heizobergrenzen begrenzen PV- und Tarifanhebungen.
- Räume mit Kühlbedarf werden anhand ihrer individuellen Ziele bewertet. Räume mit der Auswahl **Nur Taupunkt** oder **Heizen und Taupunkt** können den Kühlvorlauf begrenzen, ohne selbst eine Absenkung anzufordern.
- Das EMS veröffentlicht pro Kreis die niedrigste Heizraumtemperatur, die höchste Kühlraumtemperatur, den höchsten Taupunkt und die zugehörigen Raumnamen. Ein zusätzliches Skript ist dafür entbehrlich.

Beim Update bleiben bisherige Kühlräume auf **Nur Kühlen**. Bis zur Auswahl eines Heizraums gilt der bisherige Einzelfühler. Die Modbus-Schreibziele bleiben gleich. Regelung und Schutz vor Kondensation müssen auch bei Ausfall des EMS lokal funktionieren.

Vor einem Rückwechsel auf Beta 14 die Kühlung deaktivieren, eigene Aufträge zurückgeben und die Raumzuordnung prüfen. Die alte Version behandelt sämtliche Tabellenzeilen als Kühlräume.

[Raumrollen, Einstellbeispiel und Datenpunkte](heatpump-preparation.md#gemeinsame-raumtabelle)
