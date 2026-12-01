# Alpha 355 – Fahrzeug-SoC bei verspäteter Meldung weiterrechnen

Trifft eine Fahrzeugmeldung während des Ladens verspätet ein, sucht das EMS den Wallbox-Zählerstand zu ihrer Messzeit. Liegt diese Zeit vor dem ältesten gespeicherten Zählerstand, aber innerhalb derselben lückenlos gemessenen Ladung, rechnet das EMS vom bisherigen SoC und dessen Zählerstand weiter. Sobald eine neuere Fahrzeugmessung zeitlich zu einem Zählerstand passt, kann sie die Schätzung auch nach unten korrigieren.

Unter `Vehicles.WallboxN.ReportedSoC_pct` bleibt die eingegangene Meldung sichtbar. `EstimatedSoC_pct` zeigt den fortgeschriebenen Wert. Währenddessen steht in `SocEstimateStatus` der Grund `energy-estimate-pending-report`. Ladeplanung und Preisabrechnung erhalten weiterhin die zur Schätzung gehörende Fahrzeugmessung. Bei unterbrochener Zählerfolge endet diese Fortschreibung.
