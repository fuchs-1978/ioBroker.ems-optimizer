# Alpha 347 – Gleichmäßige Ladung zum Morgenminimum

Beim täglichen Mindest-SoC bis 06:00 Uhr berücksichtigen Fahrplan und Wallbox die Dauer des günstigen Tarifblocks. Das EMS wählt den kleinsten Ladestrom in ganzen Ampere, mit dem der verbleibende Energiebedarf in die günstigsten benötigten Zeitfenster passt. Es rechnet mit der Phasenzahl, den Stromgrenzen des Fahrzeugs, der Anlaufzeit und der verfügbaren Anschlussleistung. Reicht die Zeit bei diesem Strom nach einer Unterbrechung nicht mehr aus, passt es die Anforderung an den aktuellen Ladestand an.

Ein Fahrzeug mit 32,3 kWh Kapazität benötigt bei 90 % Ladewirkungsgrad für den Weg von 40 auf 50 % rund 3,59 kWh an der Wallbox. In einem Niedertariffenster von 23:00 bis 05:00 Uhr reichen dafür einphasig 6 A über rund 2 Stunden und 36 Minuten. Bei fünf Minuten eingeplanter Anlaufzeit beginnt das Zeitfenster um 02:15 Uhr. Sobald der Mindest-SoC erreicht ist, endet diese Netzladung.

Unterhalb der Mobilitätsreserve fordert das Fahrzeug sofort Leistung an. Sind für das Morgenminimum auch teurere Viertelstunden erforderlich, nutzt das EMS die günstigen Viertelstunden mit der verfügbaren Ladeleistung. Fehlen Tarifdaten, sichert die bisherige Berechnung des spätesten Starts das Morgenziel ab.
