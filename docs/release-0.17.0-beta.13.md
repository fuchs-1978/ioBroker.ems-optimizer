# 0.17.0-beta.13 – Fünf WPM-Heizkreise und Warmwasser

24.12.2026

Mit einem WPMsystem und passender Erweiterung können jetzt die Komforttemperaturen von HK1 bis HK5 unabhängig geplant und nach Freigabe geschrieben werden. Die Nummern entsprechen den WPM-Kreisen. Bei einem direkten und drei gemischten Kreisen kommen HK1 bis HK4 infrage, bei vier gemischten Kreisen HK2 bis HK5. Die Zuordnung richtet sich nach dem Hydraulikplan.

## Nach dem Update

- Die zusätzlichen Kreise sind aus. Bestehende Einstellungen für HK1, HK2 und Warmwasser bleiben gültig.
- Pro Kreis sind Heizflächentyp, Raumquelle, Normalwert und Mindesttemperatur wählbar. **Eigene Werte für diesen Heizkreis** aktiviert zusätzlich die kreisspezifischen Temperaturverschiebungen und die zum Heizflächentyp passende Vorheizzeit.
- Alle Kreise teilen sich mit Warmwasser eine einzige WP-Netzreserve. Eine tarifbedingte Anhebung erfordert weiterhin die elektrische Gesamtmessung.
- Die Diagnose enthält pro Kanal Ziel, Rücklesung und Begründung. Das EMS gibt einen eigenen Sollwert nur nach eindeutiger Rücklesung zurück. Auch ein abgeschalteter Kreis kann eine ausstehende Rückgabe haben.

## Inbetriebnahme

Regler, Register und reale Raumfühler prüfen. Zunächst einen Kreis in der Vorschau beobachten. Vor einer Schreibfreigabe den Normalwert mit dem WPM abgleichen und konkurrierende Stellskripte ausschließen. Nach einem Ausfall den Sollwert am Gerät kontrollieren. Die Vorschau ersetzt keine Prüfung an der Anlage.

[Register, Grenzwerte und Rückgabe](heatpump-preparation.md) · [Admin-Felder](admin-reference.de.md#admin-wärmepumpe)
