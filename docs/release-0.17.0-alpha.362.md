# Alpha 362 – Nachtladung nach Fahrzeugpriorität

Brauchen mehrere angeschlossene Fahrzeuge bis zum Morgen noch Energie, prüft das EMS ihre Ladefenster gemeinsam. Passen die flexiblen Mindestladungen bei ihrem jeweiligen Mindeststrom in denselben günstigen Nachtblock, plant es sie nacheinander. Eine manuell bevorzugte Wallbox kommt zuerst. Die geplanten Zeitfenster lassen eine Viertelstunde Reserve am Ende des Tarifblocks. Die Hauslastprognose geht in den Vergleich ein.

Im Regressionstest fehlen einem Fahrzeug rund 1,08 kWh für den Schritt von 72 auf 75 % und dem anderen 2,00 kWh für den Schritt von 48 auf 50 %. Bei 230 V und einphasig 6 A braucht jedes Auto 1,38 kW. Das erste braucht rund 47 Minuten, das zweite rund 87 Minuten. Durch die Staffelung sinkt die gemeinsame Wallboxspitze im Test von 2,76 auf 1,38 kW. Der Steckvorgang, der verbleibende Energiebedarf und der Tarif bestimmen, ob die reservierten Fenster bei der nächsten Berechnung noch passen.

Ein erledigter, noch gespeicherter Abfahrtstermin lässt die nächste Morgenladung zu. Für eine offene Terminladung gilt weiterhin der gebuchte Bedarf. Wird die Zeit knapp, kann das EMS Fahrzeuge mit Parallelfreigabe gleichzeitig laden.

Bei PV-Überschuss berücksichtigt die Regelung die Aufnahmegrenze der bevorzugten Wallbox. Während deren Startverzögerung kann eine zweite stehende Wallbox ihre eigene Startverzögerung beginnen, wenn dafür genügend zusätzlicher Überschuss vorhanden ist. Im Test mit einphasig 16 A an der ersten Wallbox bleiben von 4,83 kW nur 1,15 kW für die zweite. Bei 5,06 kW reicht der Rest für deren Mindeststrom von 6 A.
