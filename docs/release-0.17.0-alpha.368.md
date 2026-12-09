# Alpha 368 – Drei Nachtladungen gleichmäßiger verteilen

Für die Nacht vom 9. auf den 10. Dezember 2026 braucht der Mii eine Ladung von 38 auf 75 %, der EQV von 45 auf 50 % und der EQE von 34 auf 50 %. Der Test mit der Hauslastprognose dieses Abends ergibt bei gleicher Ladeenergie von rund 34,39 kWh eine niedrigere Netzspitze.

| Viertelstundenprognose | Alpha 367 | Alpha 368 |
| --- | ---: | ---: |
| Netzspitze einschließlich Hauslast | 7,144 kW | 6,849 kW |
| Ladeleistung vor dem Zuschalten des EQV um 01:15 Uhr | 5,06 kW | 5,98 kW |
| Ladeleistung direkt danach | 6,44 kW | 5,98 kW |
| Letzte Viertelstunde von 04:45 bis 05:00 Uhr | teilweise belegt | frei |

## Fahrplan im Test

| Uhrzeit | Mii | EQV | EQE | Gemeinsame Leistung bei 230 V |
| --- | ---: | ---: | ---: | ---: |
| 23:00–23:15 | 10 A | 0 A | 15 A | 5,75 kW |
| 23:15–01:15 | 12 A | 0 A | 14 A | 5,98 kW |
| 01:15–03:00 | 9 A | 6 A | 11 A | 5,98 kW |
| 03:00–03:45 | 9 A | 7 A | 11 A | 6,21 kW |
| 03:45 bis zum jeweiligen Mindestziel | 9 A | 6 A | 11 A | bis zu 5,98 kW |

Ein durchgehender Gesamtstrom von 26 A reicht bis 04:45 Uhr knapp nicht aus. Bei 27 A würde die hohe Hauslast um 23:00 Uhr die Netzspitze erhöhen. Deshalb startet das EMS mit 25 A und legt drei Viertelstunden mit 27 A in die Zeit mit geringerer Last. Die prognostizierte Netzspitze sinkt so um 295 W oder rund 4,1 %. Sobald ein Fahrzeug sein Ziel erreicht, endet seine Mindestladung.

## Wenn sich ein Ladestand ändert

Bei einer deutlichen Abweichung kann das EMS den Restbedarf aller drei Fahrzeuge ab der nächsten vollen Viertelstunde neu verteilen. Kleine Messabweichungen lösen keine ständige Änderung der Sollwerte aus. Bei einem größeren Rückstand kann das EMS die letzte günstige Viertelstunde zum Aufholen nutzen. Reicht auch das nicht aus, kann es die laufende Viertelstunde sofort anpassen. Die Tests mit den Ladeständen von 03:30 und 04:00 Uhr aus der Nacht zuvor prüfen beide Fälle. Wenn eine gemeinsame Verteilung nicht mehr möglich ist, haben die individuellen Mindestziele Vorrang.

Die gemeinsame Planung setzt drei unterschiedliche Hausphasen, eine vollständige aktuelle Nachtprognose ohne PV-Ertrag und ein gemeinsames günstiges Tarifzeitfenster voraus. Bei einem aktuellen Netzfahrplan berücksichtigt sie auch Speicher und weitere Verbraucher. Die Stromgrenzen der Fahrzeuge, Wallboxen und Hausphasen bleiben wirksam. Eine aktive Begrenzung durch den Netzbetreiber hat Vorrang.

Alle Zahlen sind Ergebnisse der Fahrplansimulation. Der tatsächliche Netzbezug hängt unter anderem von der Hauslast, den gemeldeten Ladeständen und der Leistungsaufnahme der Fahrzeuge ab.
