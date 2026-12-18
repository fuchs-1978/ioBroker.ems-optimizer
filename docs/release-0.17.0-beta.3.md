# 0.17.0-beta.3 – PV-Vorrang für gebuchte Abfahrten

## Korrektur

Ein manuell bevorzugtes, angeschlossenes und freigegebenes Fahrzeug mit einer bevorstehenden gebuchten Abfahrt ohne Netzladefreigabe kann den verfügbaren PV-Überschuss vor flexiblen Speicherzielen nutzen. Die Regel gilt bis zum Erreichen des gebuchten SoC. Der Speicher erhält den Überschuss, den die übrige Lastverteilung und die Wallbox nicht nutzen.

Mindest- und notwendige Prognosereserven des Speichers, Kalibrierung, laufende Netzladeverträge, Mindeststrom, Startwartezeit, Messwertprüfung, Phasen- und Hausanschlussgrenzen bleiben erhalten. Die bestehende Freigabe zur Netzladung wird nicht erweitert. Ohne manuelle Fahrzeugpriorität bleibt die bisherige Speicherpriorität bestehen.

## Beispiel und Test

Bei 1.934 W verfügbarem Überschuss, 40 % Speicher-SoC, 72 % Fahrzeug-SoC und einer Abfahrt mit 90 % Ziel-SoC reservierte der bisherige Regler den gesamten Überschuss für den Speicher. Der korrigierte Regler kann das Fahrzeug nach der normalen Startwartezeit laden und den Rest dem Speicher zuweisen.

Regressionstests bilden diesen Fall im simulierten Anlagenmodell nach, einschließlich steigender PV-Leistung, Zielerreichung, automatischer Priorität, Speicherreserve und unzureichendem Überschuss. Auch die 48-Stunden-Planung berücksichtigt die neue Priorität.

## English summary

A manually preferred vehicle with an upcoming, unmet PV-only departure booking can use the available PV surplus before flexible battery targets. Remaining surplus is available for storage. Mandatory reserve recovery, calibration, existing grid permissions, start qualification and electrical safeguards remain unchanged. The forecast follows the same priority.
