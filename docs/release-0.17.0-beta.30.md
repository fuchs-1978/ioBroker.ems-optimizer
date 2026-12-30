# Beta 30 – Eigener Reiter Heizkreise & Räume

Die allgemeine Raum- und Heizkreisverwaltung ist ab dieser Version unabhängig
von der Wärmepumpe im Admin zu finden. Der Reiter **Heizkreise & Räume** steht
direkt vor **Wärmepumpe**.

## Wo befinden sich die Einstellungen?

| Reiter | Einstellungen |
| --- | --- |
| Heizkreise & Räume | Name und Typ HK1–HK5, zentrale Raumtabelle, A/B-Anteile mit Live-Summe, erweiterte Zuordnung, Heizkreis-Wärmemessung, TS2-/PI-Werte, manuelle Heizkurven, Bestandsheizungslernen, Hinweise und Prognosegüte, Raumhistorie. |
| Wärmepumpe | WP-Anbindung und Messwerte, WPM-Betriebsmodus und Übernahme der zentralen Räume, WPM-spezifische Normalwerte und Komfortgrenzen, ältere WPM-Raumtabellen, PV-/Tarifverschiebung, Kühlung, SG Ready, Stellfreigaben. |
| Wärmestrategie | Gemeinsamer Kühlstatus, Günstigpreisheizen, passive thermische WP-/COP-Vorschau. |
| Historie und Prognose | Allgemeine Historie, Wetter-/PV-Prognose, Lastprognose und Wetterarchiv. |

Die drei bisherigen Reiter verlinken auf die neue zentrale Seite. Es gibt
keine doppelten Editoren. Auch wenn keine Wärmepumpe vorhanden ist oder
die WPM-Sollwertsteuerung deaktiviert ist, lassen sich die Heizkreise
und das Bestandsheizungslernen konfigurieren.

## Kompatibilität

Die Änderung betrifft die Admin-Navigation, Feldplatzierung,
Anzeige-Bedingungen und die Dokumentation. Technische Native-Schlüssel,
Standardwerte, Datenpunkt-IDs, gespeicherte Zuordnungen, Lernsignaturen und
Stellfreigaben bleiben unverändert. Kein Eingriff in die Regelung.
Keine erneute Eingabe oder Migration der Raum- oder Heizkreisdaten nötig.
WPM-spezifische Normalwerte und Komfortuntergrenzen werden nur noch bei
gewählter WPM-Sollwertsteuerung angezeigt.

[PI- und Heizkurvenparameter](release-0.17.0-beta.29.md) ·
[Raumtemperaturprognose](release-0.17.0-beta.28.md)
