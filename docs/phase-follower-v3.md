# Phasenfolger Revision 3

Ab 0.17.0-beta.6. Die Vorlage befindet sich in [examples/ems-phase-follow.js](../examples/ems-phase-follow.js).

Während der Neustart-Übernahme aller vom EMS zuvor betriebenen Wallboxen werden neue Phasenbefehle gesperrt. Ein frischer Regler-Heartbeat allein reicht nicht aus. Nach Abschluss der Übernahme sind ein bestätigter Neustartstatus, eine nach dem aktuellen Neustart liegende gültige Regleraktualisierung und die bisherige Steuerfreigabe erforderlich. Bereits versandte Befehle kann das Skript nicht zurückholen; echte Modus- und elektrische Bestätigung bleiben weiterhin getrennt.

## Vorhandenes ioBroker-Skript aktualisieren

Das Adapter-Update installiert oder aktiviert das separat verwendete JavaScript **nicht**.

1. Bestehendes Phasenfolger-Skript (z. B. `script.js.EMS.Phasenumschaltung_V1`) stoppen und den bisherigen Inhalt sichern.
2. Inhalt durch die neue Vorlage ersetzen, Zuordnung der Wallboxen (`go-e.1`, `go-e.2`) und EMS-Instanz prüfen.
3. In der Vorlage `const ENABLED_AFTER_LOCAL_REVIEW = false;` auf `true` ändern.
4. Speichern und dasselbe Skript starten. Keine zweite Kopie parallel aktivieren.

Die bisherige 60-Sekunden-Wiederholsperre, Quellenprüfung und ACK-Diagnose bleiben erhalten. Wenn das EMS eine echte Schutzabschaltung verlangt, bleibt sie wirksam.

## Tests

`node --test test/phase-follow.test.js test/restart-phase-target.test.js test/parallel-wallbox-output.test.js test/parallel-realtime.test.js`
