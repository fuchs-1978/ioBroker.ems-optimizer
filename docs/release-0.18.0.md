# EMS Optimizer 0.18.0

2. Januar 2027 · [English](#changes)

## Änderungen

- Optionale Gebäudephysik-Expertenansicht: standardmäßig deaktiviert und rein lesend. Modellwerte und Empfehlungen dienen der Diagnose, nicht der automatischen Änderung von Heizungsparametern.
- SQL-Recorder: Das EMS verändert keine fremden Adapterinstanzen mehr. Es stellt bei Bedarf eine zeitlich begrenzte, schreibgeschützte Neustartempfehlung bereit. Ein Neustart erfolgt nur außerhalb des EMS. Die unabhängige Speicherprüfung bleibt erhalten.
- Korrigierte Datenpunktrollen, lokalisierte Namen und Heizstab-Erreichbarkeitsanzeige; bestehende IDs, Werte und benutzerspezifische Einstellungen bleiben erhalten.
- Verbesserte Fehlerbehandlung, englische Logmeldungen und Admin-Übersetzungen; persistierte Steuer- und Statusschlüssel bleiben kompatibel.

Nach dem Update `ems-optimizer.0.System.Version`, Messwerte, Fahrplan und vorhandene Freigaben kontrollieren. Die praktische Prüfung auf der Zielanlage steht noch aus. CI prüft derzeit Linux und Windows mit Node.js 22, 24 und 26; macOS ist vorübergehend ausgesetzt.

## Changes

- Optional, default-off, read-only building physics expert view. No automatic adjustment of heating parameters.
- SQL recorder recovery emits a time-limited, read-only restart recommendation instead of modifying foreign adapter instances. Independent storage verification is retained.
- Corrected state roles, localized names and heater availability indicator; existing IDs, values and user settings are preserved.
- Improved asynchronous error handling, English logs, Admin translations and documentation. Persisted control and status keys remain compatible.

After updating, check `ems-optimizer.0.System.Version`, live readings, the schedule and existing output permissions. Live validation on the target installation is outstanding. CI currently covers Linux and Windows on Node.js 22, 24 and 26; macOS checks are temporarily suspended.
