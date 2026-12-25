# 0.17.0-beta.16 · Eindeutige Ausgabemeldungen beim Beenden

Beim Neustart oder Beenden kann ein noch wartender Stellbefehl nach Entzug der Schreibfreigabe bewusst verworfen werden. Beta 15 meldete diesen Fall als Ausgabefehler und zusätzlich, wenn der Beendigungspfad auf den Auftrag wartete, als möglichen Stoppfehler.

Beta 16 unterscheidet:

- `Discarded queued nonzero production output … on unload before dispatch` (Info): Ein Nichtnull-Auftrag wurde vom lokalen Beendigungsschutz vor der Ausgabe abgewiesen. Es wurde kein neuer Stellbefehl gesendet.
- `Cannot write production output … (zero/stop command)` (Error): Ein Nullauftrag ist fehlgeschlagen. Andere echte Schreibfehler und fehlgeschlagene unabhängige Stopps bleiben ebenfalls Fehler.

Die Reihenfolge der Befehle, die Schutz- und Freigabeprüfungen, die Rückmeldung an den Regler und die unabhängigen Stopps bleiben unverändert. Ein verworfener Auftrag ist weder eine Gerätebestätigung noch ein Nachweis für die elektrische Abschaltung oder eine erfolgte Übergabe.

Die Regressionstests verwenden einen wartenden SunEnergy-Auftrag, einen vorher begonnenen Schreibvorgang und einen anschließenden Nullauftrag. Fehler des bereits gestarteten Schreibvorgangs und des Nullauftrags mit identischem Meldungstext bleiben sichtbar. Die im laufenden Betrieb entzogene Schreibfreigabe bleibt ein Fehler.

Beim nächsten natürlichen Neustart in der Anlage die Meldung und die tatsächliche Sollwert-/Leistungsrückmeldung getrennt beurteilen. Keine Änderung der Konfiguration oder automatischer Neustart erforderlich.
