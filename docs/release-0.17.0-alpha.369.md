# Alpha 369 – Leere temporäre Journaldateien beim Start sichern

Ein unterbrochener Schreibvorgang kann im Recorder-Journal eine leere `.segment-tmp` hinterlassen. Beim nächsten Start verschiebt der Adapter diese Datei im selben Verzeichnis unter die Endung `.segment-tmp.quarantined`. Ist das übrige Journal intakt, kann die Aufzeichnung wieder „arbeitsfähig“ melden.

Der Adapter protokolliert neue Funde beim Start. Im Journalstatus bleiben der letzte Dateiname, der Beobachtungszeitpunkt und die ungeklärte SQL-Zustellung des damaligen Schreibversuchs sichtbar. Bei beschädigten Dateien mit Inhalt oder beschädigten fertigen Segmenten meldet die Integritätsprüfung weiter „gestört“. [Recorder-Diagnose](admin-reference.de.md#diagnose-sql-und-datenqualität)
