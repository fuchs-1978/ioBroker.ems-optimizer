# 0.17.0-beta.14 · PV-Kühlung je Fußbodenkreis

Das Update ergänzt im Reiter **Wärmepumpe** für jeden als Fußbodenheizung eingerichteten Kreis eine eigene Auswahl für die Kühlung. Alle neuen Kühlkreise sind aus. Bestehende Heiz- und Warmwasserfreigaben bleiben erhalten. Die bisherige Kühl-Empfehlung erteilt keine Schreibfreigabe.

Bei bestätigter WPM-Kühlung und gemessener PV-Einspeisung kann das EMS den Kühlvorlauf je Kreis absenken. Es prüft die Raumtemperatur und Feuchte jedes eingetragenen Raums, den gemessenen Kreisvorlauf und die lokale Freigabe. Der höchste Taupunkt plus mindestens 2 K und die Untergrenze von 18 °C begrenzen die Absenkung. Der WPM behält die Betriebsartenwahl.

## Inbetriebnahme

Erst mit **Nur Vorschau** beginnen. Für die aktive Nutzung sind die tatsächlichen Register, die Hydraulik, alle Sensoren und ein unabhängiger lokaler Kondensationsschutz zu prüfen. Bei einem Ausfall kann der letzte Sollwert im WPM bestehen bleiben. Vor einem Downgrade alle offenen KK-Aufträge zurückgeben und die Normalwerte vor Ort prüfen. Beta 13 kennt diese Aufträge noch nicht.

[Zuordnung, Einstellungen und Ausfallverhalten](heatpump-preparation.md#pv-kühlung-je-fußbodenkreis)
