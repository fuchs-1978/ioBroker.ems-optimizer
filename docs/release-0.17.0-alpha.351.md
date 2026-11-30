# Alpha 351 – Gebuchte Tarifladung über Viertelstundengrenzen fortsetzen

Erreicht der Ladezähler die für eine Viertelstunde geplante Energiemenge einige Sekunden früher, kann die Wallbox bis zur Viertelstundengrenze mit ihrem freigegebenen Strom weiterladen. Voraussetzung ist, dass für denselben Abfahrtstermin unmittelbar danach weitere Netzenergie zum gleichen Preis eingeplant ist. Nur diese bereits eingeplanten Netz-kWh stehen dafür zur Verfügung. Das EMS berücksichtigt den Platz für spätere PV-Ladung und die Strombegrenzung des Fahrzeugs bei hohem SoC.

Eine laufende Ladung kann den für den verbleibenden Tarifblock benötigten Spitzenstrom halten. Würde das EMS beispielsweise um 04:41 Uhr von 7 auf 6 A reduzieren und um 04:45 Uhr wieder 7 A benötigen, lädt die Wallbox mit 7 A durch. Reicht der niedrigere Strom für den Rest des Fensters, kann das EMS auf 6 A wechseln. Verändern sich der Bedarf, der Tarif oder die verfügbare Leistung, rechnet es den Fahrplan neu.

Jede Viertelstunde behält ihre eigene Freigabe für Zeit und Leistung. Eine verkürzte Schlussladung endet zur berechneten Zeit. Das Erreichen des Ladeziels, eine aufgehobene Buchung und die Begrenzungen am Hausanschluss greifen auch während der laufenden Ladung.
