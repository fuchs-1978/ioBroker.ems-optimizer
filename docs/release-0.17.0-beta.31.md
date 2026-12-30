# Beta 31 – Heizungsaktor-PWM getrennt vom Raumregler

Unter **Heizkreise & Räume → Heizkreise** kann für jeden aktiven HK optional die tatsächliche PWM-Zykluszeit am Heizungsaktorausgang in Minuten eingetragen werden. Unbekannte Werte und uneinheitliche Kanalwerte bleiben leer. Die Angabe ist einheitlich für den gesamten jeweiligen Heizkreis, nicht pro Ventil.

Ein Raumregler kann eine stetige PI-Stellgröße (0–100 %) liefern und sein Heizungsaktor daraus am Ventilausgang ein zeitproportionales PWM-Signal erzeugen. Das sind zwei unabhängige Parameter. Die bisherige Raumregler-PWM-Spalte A/B bleibt nur für den entsprechenden Raumregler bestimmt.

- Neue optionale Felder `heatPumpHk1ActuatorPwmMin` bis `heatPumpHk5ActuatorPwmMin`. Keine pauschalen Voreinstellungen; Eingabe in Minuten, Dezimalwerte sind zulässig (0,01–255).
- `Debug.ExistingHeating.ParameterSettings_JSON` dokumentiert konfigurierte Werte unter `current.snapshot.actuators`. Die Zusammenfassung zählt gültige Aktor-PWM-Zyklen getrennt von Reglerzuordnungen und Heizkurven.
- Änderungen beginnen einen neuen datierten Vergleich; die bis zu drei vorherigen Einstellstände werden archiviert. Ohne neue Werte bleiben die bisherigen Vergleichssignaturen identisch.
- Keine Berechnung aus dem PWM-Wert als vermeintlicher Ventilmesswert; keine KNX-, WPM- oder sonstigen Stellbefehle. Die allgemeine thermische Lernstatistik und ihre Kalibrierung bleiben unverändert.

Beispiel: Ein Anlagenbetreiber kann 30 min für FBH und 10 min für Heizkörper dokumentieren, sofern die Einstellungen der zugehörigen Aktorausgänge tatsächlich übereinstimmen. Das ist keine allgemeine Herstellerempfehlung oder automatische Einstellung.
