# 0.17.0-beta.17 · Vollständiger ioBroker-Objektbaum

## Fehlende Zwischenobjekte

Der EMS Optimizer legt beim Erzeugen eigener Datenpunkte alle fehlenden übergeordneten Ordner an. Vorhandene Ordner, Kanäle, Geräte und deren Metadaten bleiben erhalten. Zusätzlich prüft er beim Start den bereits vorhandenen Objektbestand der eigenen Instanz und ergänzt fehlende Zwischenobjekte, auch für historische Datenpunkte oder inzwischen deaktivierte Funktionen.

Damit werden unter anderem die Bereiche Actual, Capacity, Chart, Config, Control, Debug (einschließlich Shadow), Devices (einschließlich Batterie-Heads und Wärmepumpen-Sollwerten), Diagnostics, Evaluation, Forecast, History, Market, Plan, Recommendation, System, Vehicles und info erfasst. Das statische Instanzobjekt info ist bei Neuinstallationen explizit als Kanal definiert. Fremde Adapter bleiben unberührt.

## Gerätestatus ohne Kinder unter einem Datenpunkt

Bisher war `Devices.Programs.N` selbst ein JSON-Datenpunkt, obwohl darunter `Announcement` liegen konnte. Die neue Struktur ist:

- `Devices.Programs.N` – Kanal (oder bereits vorhandener Ordner)
- `Devices.Programs.N.Status_JSON` – JSON-Status
- `Devices.Programs.N.Announcement` – unveränderte Ansage-ID

Beim Start werden vorhandene Statuswerte inklusive Beobachtungszeit, Startversuchen und Reservierungen in den neuen Datenpunkt kopiert, bevor der alte Zustandswert entfernt und das alte Statusobjekt zum Kanal wird. Ein neuerer bereits vorhandener Status wird nicht überschrieben; die Ansage und ihre Objekt-ID bleiben erhalten. Die Migration umfasst auch entfernte und abgeschaltete Programmzeilen. Die logischen Geräte-IDs in Forecast-JSON bleiben gleich.

**Kompatibilität:** Eigene Skripte oder Visualisierungen, die vorher direkt den JSON-Wert unter `Devices.Programs.N` gelesen haben, müssen stattdessen `Devices.Programs.N.Status_JSON` verwenden. Das Beispiel-Dashboard und die Dokumentation sind angepasst. Ansage-Skripte, die auf `Announcement` hören, benötigen keine Umstellung. Historische Daten extern angeschlossener History-/SQL-Adapter werden nicht verschoben; vorhandene Einstellungen werden auf dem neuen Statusobjekt übernommen.

## Frühes Beenden

Der abschließende SQL-Diagnose-Checkpoint erhält auch dann ein Objekt und seine übergeordneten Ordner, wenn die asynchrone Schattenregler-Initialisierung beim Beenden noch nicht abgeschlossen ist. Wenn die Objektanlage fehlschlägt, wird der Zustandswert nicht ohne Objekt geschrieben.

## Betrieb und Prüfung

Keine neuen Admin-Schalter und keine Änderungen an Fahrplan, Ladeprioritäten, Tariflogik, Sollwerten oder Schutzgrenzen. Die Reparatur erfolgt beim normalen Adapterstart; neue Datenpunkte erhalten ihre Eltern unmittelbar bei der Anlage. Die Prüfung umfasst Altbestand, Neuinstallation, parallele Anlage, Wiederholung, fehlgeschlagene Migrationen sowie unveränderte Ansage- und Gerätestartlogik. Nach Installation kann die Objektprüfung der Instanz erneut ausgeführt werden. Warnungen über andere Adapter werden durch dieses Update nicht beseitigt.
