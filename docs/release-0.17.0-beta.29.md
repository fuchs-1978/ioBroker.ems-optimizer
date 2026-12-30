# Beta 29 – Raumregler- und Heizkurvenparameter dokumentieren

Optionaler Einstieg in den späteren Vergleich manuell geänderter Einstellungen.
Das EMS führt keine ETS-Programmierung aus und schreibt keine Heizkurven,
Regler- oder Stellbefehle.

## Raumtabelle

Unter **Wärmepumpe → Räume und Heizkreise** (einfache Raumtabelle) neben der
jeweiligen Heizanforderung für A und B:

| Feld | Eingabe |
| --- | --- |
| Regler A/B | Nicht erfasst, stetige PI-Regelung, schaltende PI-Regelung (PWM), Zweipunktregelung, anderer Regler |
| Proportionalbereich | 1,0 bis 12,7 K (TS2 Plus); ETS-Zehntelwert 50 als 5 oder 5,0 eintragen |
| Nachstellzeit | 0 bis 255 Minuten; 0 = I-Anteil aus |
| PWM-Zyklus | 1 bis 255 Minuten; nur falls zutreffend |

A/B beziehen sich auf die tatsächliche Heizkreiszuordnung, nicht automatisch
auf Grund-/Zusatzstufe oder Regelkreis 1/2 der ETS. Gleichartige Werte bei
gemeinsamen Einstellungen entsprechend beiden benutzten Zuordnungen dokumentieren.
Nicht benutzte Zuordnungen und unbekannte Werte leer lassen. Dezimalpunkt und
Dezimalkomma sind möglich. Die Bereiche entsprechen der technischen Dokumentation
[Gira TS2 Plus, Seiten 129 und 139](https://partner.gira.de/data3/20523110.pdf).

## Heizkreise

**Wärmestrategie → Aktuelle Heizkurveneinstellungen (manuell)**: je genutztem
HK eine Zeile mit Steigung, Niveau (Parallelverschiebung in K), minimaler und
maximaler Vorlauftemperatur und Heizgrenze (Außentemperatur) erfassen.
Leer = nicht bekannt. Wenn der Regler keine Parallelverschiebung ausweist,
das Niveau leer lassen. Diese Werte sind Dokumentation, keine Betriebsgrenzen
des EMS. Die vorhandenen Heizkreis-Messwert-IDs bleiben davon unabhängig.
Sind aktuelle Steigung und Niveau per Datenpunkt verfügbar, wird eine
abweichende manuelle Angabe als Diskrepanz angezeigt.

## Lernstand und Herkunft

- **Erfasste Heizeinstellungen und Lernstatus** in Wärmestrategie:
  Anzahl erfasster Reglerzuordnungen und Heizkurven, Anzahl qualifizierter
  Lernfenster und vorheriger Einstellstände, Hinweise bei Eingabefehlern.
- `Debug.ExistingHeating.ParameterSettings_JSON`: aktueller Einstellstand
  mit Erfassungszeit, separaten qualifizierten Lernfenstern (Temperaturabweichung,
  mittlere Anforderung und Temperaturänderung nach Sollwertphase, Heizmodus,
  Außentemperaturband und Sollwert) und bis zu drei vorherigen Einstellständen.
  Der Zeitpunkt ist der Erfassungszeitpunkt des EMS, nicht der Nachweis einer
  Änderung im Thermostat.
- Ändert sich eine erfasste Einstellung oder der zugehörige Diagnosekontext,
  beginnt ein neuer Vergleichsstand. Frühere Lernfenster werden nicht
  nachträglich den eingegebenen Einstellungen zugerechnet. Bei ungültigen
  Angaben wird die zusätzliche Parameterdiagnose nicht gewertet.
  Bei einer erkannten Abweichung von aktuellen Kurven-Datenpunkten werden
  betroffene Fenster nicht in die Parameterdiagnose übernommen.
- Die bestehende Bestandsheizungs-Lernfunktion, die Prognose und der
  Wärmepumpen-Regelpfad bleiben unberührt. Für die bisherigen generischen
  Vorher-/Nachher-Empfehlungen gilt weiterhin die separate Vergleichskennung.

Konkrete numerische PI- oder Heizkurvenempfehlungen werden mit dieser Version
noch nicht automatisch berechnet. Die dokumentierten Parameter und
Vergleichsbeobachtungen schaffen dafür eine spätere Datengrundlage.
