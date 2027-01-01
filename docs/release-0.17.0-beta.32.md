# Beta 32 – elektrische Raumheizung

**Heizkreise & Räume → Elektrische Raumheizung (separate Beobachtung)** bietet ein eigenständiges, standardmäßig inaktives Lernmodell für direkt elektrisch beheizte Räume. Pro Raum können Elektro-Heizkörper, elektrische Fußbodenheizung oder beide erfasst werden.

- Isttemperatur, Sollwert, tatsächliche Anforderung (0–100 % oder 0–255 je Konfiguration), optionaler Fensterkontakt und dokumentierte PWM-Zykluszeiten je Heizungsart.
- Eigene Lernfenster und Sollwertübergänge, bedingte 1-/2-/4-/6-Stunden-Temperaturprognose und Prüfung gegen gemessene Isttemperaturen. Eine Prognose entsteht erst bei geeigneter Evidenz.
- Eigene Zustände `Debug.ElectricHeating.Status`, `Learning_JSON`, `ForecastSummary`, `ForecastQuality`, `Forecast_JSON`, `ParameterSettingsSummary`, `ParameterSettings_JSON`, `InfluenceSummary` und `Influence_JSON`. Elektrische Ausgänge EL1 (Heizkörper) und EL2 (FBH) sind raumbezogene Beobachtungs-IDs und keine hydraulischen HKs.
- Dokumentierte PWM-Werte (0,01–255 Minuten, optional) beginnen bei Änderungen einen neuen elektrischen Parametervergleich; etablierte Daten der wassergeführten Räume werden weder umgebucht noch neu initialisiert.
- Keine Ventil-/Leistungsmessung aus Stellgrößen, keine erfundenen Energieverbräuche, keine COP- oder Heizkurvenempfehlungen aus elektrischen Räumen. Keine KNX-, WPM- oder sonstigen Steuerbefehle.

Die optionale Geräte-Raumzuordnung kann auch konfigurierte elektrische Räume auswählen. Für Stromverbrauch der Heizungen ist eine separate echte Messung erforderlich.
