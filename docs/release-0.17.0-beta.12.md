# 0.17.0-beta.12 – Robuster PV-Einschaltzähler

24.12.2026

## Anlass

Bei schwankendem verfügbarem PV-Budget im Zusammenspiel mit dem Speicher kann ein Fahrzeug trotz wiederholt ausreichender Leistung lange auf seinen Start warten. Der bisherige Einschaltzähler begann nach jedem Unterschreiten der Mindestleistung erneut bei null.

## Änderung

- Die normale Startqualifikation des bevorrechtigten, abgestellten Fahrzeugs wird bei gültiger PV-/Speicher-Koordination und bestätigter Topologie für kurze weiche Leistungsdefizite pausiert.
- Je Einbruch sind höchstens 15 Sekunden und je Startversuch insgesamt höchstens 30 Sekunden Pause zulässig. Die Zeit zwischen dem letzten guten und dem ersten wieder guten Mess-/Regelzyklus wird konservativ nicht angerechnet.
- Während der Pause bleibt der Ladezielstrom bei null. Nach Rückkehr ausreichender Leistung läuft der Zähler mit der verbleibenden Zeit weiter. Nach Überschreiten eines Zeitlimits muss erneut der normale Start einschließlich Leistungsreserve qualifiziert werden.
- Die Regelung verlangt weiterhin freie harte Kapazität, gültige Messungen, Freigabe, unveränderte Topologie und eine nachweislich inaktive Wallbox. Bei konkurrierenden Reservierungen, Übergaben, Speichertransfer, Pflichtladung, tariflicher Freigabe oder erforderlicher Heizleistung greift diese Ausnahme nicht.
- Keine Änderung am Mindest-SoC, NT-Fahrplan, Schieflastschutz, Anschlusslimit, Startreserve, eingestellten Startverzögerungen oder übrigen Laderegeln.

## Diagnose

In `Control.WallboxN.AllocationDiagnostics_JSON` zeigt `start.reason = start-delay-paused-soft-budget` die aktive Pause. `start.softPause` enthält die Dauer (`totalMs`, `episodeMs`) und die Höchstgrenzen. Die verbleibende Zeit in `Vehicles.WallboxN.StartDelayRemaining_s` wird während eines beobachteten Einbruchs nicht abgebaut.

Die Verbesserung ist automatisch aktiv, wenn ihre Voraussetzungen erfüllt sind. Neue Einstellungen sind nicht erforderlich. Die Tests simulieren keine produktive Schaltfreigabe; die produktive Ausgangssteuerung hat unverändert alle eigenen Schutzprüfungen.

## Grenzen

Längere oder wiederholt anhaltende PV-Defizite starten die Qualifikation weiterhin neu. Dieses Verhalten kann eine windige bzw. wolkige Versorgung nicht beliebig überbrücken und erzwingt keine Ladung aus dem Netz. Die Änderung ist nicht als Ausnahme von harten Grenzen vorgesehen.
