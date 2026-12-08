# Alpha 367 – Drei Fahrzeuge im günstigen Nachtfenster laden

Für die Nacht vom 8. auf den 9. Dezember 2026 waren drei tägliche Mindestladungen im Niedertarif von 23:00 bis 05:00 Uhr eingeplant. Der Mii benötigte 7,17 kWh (55 auf 75 % SoC), für den EQV 15,00 kWh (35 auf 50 %) und für den EQE 12,08 kWh (38 auf 50 %). Zusammen waren das 34,25 kWh an den Wallboxen. Im bisherigen Fahrplan stieg die gemeinsame Ladeleistung beim Start des Mii um 23:45 Uhr von 4,60 auf 5,98 kW. Der EQV hätte sein Mindestziel erst wenige Sekunden vor dem Tarifwechsel erreicht.

Wenn drei Fahrzeuge einphasig auf unterschiedlichen Hausphasen laden, kann der Planer ihre Stromstufen im selben günstigen Zeitfenster aufeinander abstimmen. Zwei Fahrzeuge können früher mit höherem Strom anfangen und beim Zuschalten des dritten Leistung freigeben. In beiden Abschnitten ergibt sich dadurch dieselbe gemeinsame Ladeleistung, bis das erste Fahrzeug sein Ziel erreicht. Der Planer übernimmt diese Aufteilung bei einer vollständigen Nachtprognose ohne PV-Ertrag und ohne aktive Leistungsbegrenzung des Netzbetreibers, wenn sich die prognostizierte Netzspitze dabei nicht erhöht. Er berücksichtigt die prognostizierte Hauslast, den Energiebedarf bis zum Mindest-SoC jedes Fahrzeugs sowie die Grenzen von Fahrzeug, Wallbox und Hausanschluss. Die letzte Viertelstunde des günstigen Zeitfensters bleibt bei dieser Planung als Reserve für Verzögerungen frei.

Im Test mit den Ladeständen und der Hauslastprognose dieses Abends ergab sich folgender Fahrplan.

| Zeitraum | Mii | EQV | EQE | Summe an den Wallboxen |
| --- | ---: | ---: | ---: | ---: |
| 23:00–23:30 Uhr | 0 A | 15 A | 11 A | 5,98 kW |
| Ab 23:30 Uhr bis zum jeweiligen Mindestziel | 6 A | 11 A | 9 A | 5,98 kW bis zum ersten Ladeende |

Der Viertelstundenplan deckt weiterhin 34,25 kWh ab. Seine Netzspitze einschließlich Hauslast liegt bei 6,75 kW. Das letzte der drei Fahrzeuge erreicht das geplante Ziel gegen 04:45 Uhr. Vor dem Start prüft der Regler die Verteilung mit der aktuellen Prognose erneut. Liegt ein vollständiger, frischer Netzfahrplan vor, berücksichtigt er dabei auch andere geplante Verbraucher und den Speicher.

Die Zeitreserve bezieht sich auf den Fahrplan. Den tatsächlichen Ladestrom und den erreichten SoC zeigen die Fahrzeug- und Wallboxdaten im Betrieb.
