# Beta 26 – Modbus-Quittierungen am Heizstab

Danke an [@Schimi1983](https://github.com/Schimi1983) für die Fehleranalyse, die Reproduktion mit simuliertem Gerät und den Lösungsvorschlag in [#624](https://github.com/fuchs-1978/ioBroker.ems-optimizer/issues/624).

Seit Version 7.12.1 meldet die Bibliothek `@iobroker/modbus` bei einem nur schreibbaren Holdingregister ohne Polling den zuletzt angenommenen Wert zurück. Bisher konnte bereits die erste numerische Quittierung die Freigabe einer Heizstabreserve dauerhaft für den laufenden EMS-Prozess blockieren.

Beta 26 akzeptiert einen numerischen Wert nur dann, wenn er exakt zum Auftrag passt. Bei Wiederholungen derselben Quittierung müssen Wert, Zeitstempel und Absender übereinstimmen. Sobald ein Register numerisch quittiert hat, akzeptiert das EMS dafür bis zum Prozessende keinen Wechsel zurück auf `null`. Überlappende Aufträge bleiben gesperrt, wenn sich die Quittierung nicht eindeutig zuordnen lässt.

## Wann die Reserve sinkt

Für die Freigabe über den Nullbefehl prüft das EMS weiterhin den abgeschlossenen Schreibtransport und mindestens drei frische, bestätigte Nullmessreihen auf allen drei Phasen über mindestens 15 Sekunden. Eine längere konfigurierte Reaktionszeit gilt weiterhin. Die Phasengrenzen und die separate Freigabe über gemessene Stellwirkung und anschließende Reduktion bleiben unverändert.

Ältere Bibliotheken bis 7.12.0 können auch abgelehnte Schreibversuche mit `null` quittieren. In der Simulation blieb der Sollwert dabei auf 3.000 W, obwohl die drei Messausgänge durchgehend 0 W meldeten und die Reserve nach Ablauf der Messfrist sank. Bei neueren Bibliotheken kann auch eine abgelehnte Wiederholung den bereits zuvor angenommenen Wert zurückmelden. Eine Quittierung allein belegt daher weder die Annahme jedes einzelnen Befehls noch den elektrischen Stillstand.
