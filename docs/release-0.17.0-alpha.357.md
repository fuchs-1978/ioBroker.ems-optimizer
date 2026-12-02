# Alpha 357 – Ruhigere Morgenladung und Restlaufzeit in der Geräteprognose

## Mii und EQV im Niedertarif

Am 2. Dezember wechselte der Mii vor Ende seiner Morgenladung wiederholt zwischen 9 und 10 A. Beim EQV folgten gegen 04:54 Uhr auf 19 A zunächst 23 A, kurz darauf 15 A. Die Regelaufzeichnung weist für beide Fahrzeuge eine einphasige Morgenladung aus. Besonders kurz vor Ende des Niedertarifs fällt eine Rundung um 0,1 Prozentpunkte ins Gewicht. Bei einem 90-kWh-Akku und 90 % Ladewirkungsgrad entsprechen 0,1 Prozentpunkte am Ladepunkt 100 Wh.

Die Morgenplanung und die Stromzuteilung verwenden jetzt den ungerundeten, vom EMS geprüften Ladezustand. Beim langsamen Rückgang des Bedarfs wird die bereits zugeteilte Leistung im laufenden günstigen Tarifblock erst gesenkt, wenn die kleinere Stufe noch mindestens eine Minute Zeitreserve lässt. Steigt der Bedarf, kann die Zuteilung sofort nachziehen. Tarifwechsel, erreichte Ladeziele, Fahrzeuggrenzen und Begrenzungen am Netzanschluss gelten in jedem Regelzyklus.

## Trockner und Geschirrspüler

Für ein laufendes Gerät übernimmt das EMS die gemeldete Restzeit. Bis zum Ende des gelernten Profils verwendet es dessen Leistungswerte. Für zusätzliche Minuten nutzt es den geglätteten Mittelwert der jüngsten Messungen am Gerätestecker. Fehlen frische Leistungsmessungen, verwendet es den Mittelwert des vorhandenen Profils. Das Geräte-ECharts, die Hauslast und die gemeinsame Startplanung berücksichtigen auch angebrochene Viertelstunden bis zur gemeldeten Endzeit.

Meldet der Trockner um 14:05 Uhr nach Profilende noch 35 Minuten und beträgt die mittlere Leistung 463 W, plant das EMS bis 14:40 Uhr rund 0,27 kWh zusätzlich ein. Eine geänderte Restzeit korrigiert die Prognose. Die Fertigmeldung entfernt die Restlast.

Bei AEG/Electrolux und Home Connect erkennt das EMS den Restzeit-Datenpunkt anhand des konfigurierten Programmstatus. Für andere Geräte kann in der Programmtabelle ein Datenpunkt mit der Restlaufzeit in Sekunden eingetragen werden.
