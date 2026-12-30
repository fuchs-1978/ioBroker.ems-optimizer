# Beta 33 – optionaler SQL-Recorder-Watchdog (30.12.2026)

## Motivation
Ein tatsächlich versendeter SQL-Verifikationsauftrag ohne beobachteten Callback kann das lokale Journal bis zur Kapazitätsgrenze füllen. Die Regelung bleibt aktiv; neue Recorder-Originale können danach aber nicht mehr aufgenommen werden. Der Betriebsbefund ist in [#26](https://github.com/fuchs-1978/ioBroker.ems-optimizer/issues/26#issuecomment-8231679838) dokumentiert.

## Einrichtung
**Historie & Prognose → Automatische SQL-Recorder-Wiederherstellung (Neustart nach 30 Minuten)** einschalten, wenn die zeitweilige Unterbrechung der Historisierung auf genau der konfigurierten SQL-Instanz ausdrücklich gewünscht ist. Standard: aus. Nur neue, eindeutig an diese SQL-Instanz gebundene Fence-Originale sind automatisch behandelbar; ältere ungebundene Fälle bleiben manuell.

- Nach 15 Minuten anhaltender Blockade Warnung. Ab 30 Minuten höchstens eine persistiert reservierte Neustartanforderung pro Original-Fence; mindestens sechs Stunden Abstand zu einer weiteren automatischen Anforderung, auch nach EMS-Neustart. Verlorene/verspätete Anforderungsbestätigung verbraucht den Versuch ebenfalls.
- Voraussetzungen: ursprüngliche SQL-Instanz unverändert, aktiviert, separat laufender MySQL-/MariaDB-Daemon, dieselbe frische stabile Prozessgeneration, kein laufender EMS-Historienaufbau, kein unbekannter Fence oder offene Recovery-Inspektion. Bei bereits neuer Generation keine zusätzliche Neustartanforderung. Keine Aktivierung gestoppter Instanzen und keine Änderung von SQL-Einstellungen, Zugangsdaten, Berechtigungen oder Timeouts.
- Es wird nur eine ioBroker-Fremdobjekt-Aktualisierung ohne Änderung von `common.enabled` oder Native-Daten angefordert; der Controller verwaltet Stop/Start. Das betrifft kurz die gesamte Historisierung der ausgewählten SQL-Instanz, nicht nur EMS. Kein Shell-Befehl, kein Neustart des EMS oder js-controllers.
- Danach gilt die bestehende Lesediagnose: tatsächlich beobachteter SQL-Prozesswechsel, mindestens 60 Sekunden stabil, globale Prozesssicht und keine andere aktive Datenbankarbeit. Ein Neustart allein ist kein Speicherbeweis. Nur exakte unabhängige SQL-Originaltreffer bestätigen Records. Offene Originale bleiben im begrenzten Journal; kein Verdrängen, Rechteändern oder Umgehen der Fence-/Callback-Logik.
- Wird der Versuch nicht angenommen oder bleibt der Fence offen, Diagnose/Alarm statt Neustartschleife. Bereits verworfene Records lassen sich nicht rekonstruieren.

Status: `Debug.Shadow.RecordSQLRecoveryStatus`, `RecordJournalStatus` (persistierte Reservierung), `RecordDeliveryStatus`, `RecordSQLPending`, `RecordDropped`. Die neue Option verändert keine Wallbox-, Speicher-, Heizungs- oder Schutzreglerzuständigkeit. Reale Wirksamkeit nach Installation und ausdrücklicher Aktivierung separat nachweisen; keine Live-Freigabe aus der Softwareprüfung.
