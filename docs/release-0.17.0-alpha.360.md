# Alpha 360 – Ruhigerer Ladestrom bis zum Morgenminimum

## Wenn der Bedarf zwischen zwei Ampere-Stufen liegt

Bei drei Fahrzeugen und einem gemeinsamen Budget von 46 A standen im untersuchten Fall je Fahrzeug bis zu 15 A zur Verfügung. Schon ein rechnerischer Bedarf von 12,0004 A ließ die bisherige Planung ein teureres Reserveviertel einplanen und im laufenden Niedertarif auf 15 A springen. Jetzt prüft das EMS, welche ganze Ampere-Stufe die fehlende Energie im günstigen Block liefern kann. Die reservierten Viertelstunden und der mit 20 % Leistungsreserve berechnete späteste Start bleiben verfügbar.

Ist eine Erhöhung um genau 1 A rechnerisch nötig und die bisherige Stromstufe weiterhin vom EMS zugeteilt, kann das Fahrzeug diesen Strom bis zu 30 Sekunden halten. Das gilt, wenn die bisherige Stufe das Fensterende um höchstens 20 Sekunden verfehlen würde und bei voller zulässiger Leistung mehr als eine Minute zum Aufholen bleibt. Verschwindet der kleine Rückstand beim nächsten Zählerstand, entfällt die Erhöhung. Bleibt er bestehen, schaltet das EMS auf die ausreichende Stufe. Bei größerem Rückstand oder knappem Zeitfenster fordert es den benötigten Strom sofort an.

## Wenn das Fahrzeug nur ganze Prozent meldet

Bei aktivierter SoC-Schätzung kann die Morgenladung zwischen passenden ganzzahligen Fahrzeugmeldungen mit der gemessenen AC-Ladeenergie weiterrechnen. Dafür müssen die Zählerstände derselben Ladesitzung zeitlich zusammenpassen und plausibel sein. Der so berechnete Zwischenstand bestimmt den Strom im laufenden Tariffenster. Das Fahrzeug kann den Mindest-SoC weiterhin direkt bestätigen. Genauere Fahrzeugmeldungen und deutliche Korrekturen gehen in die nächste Berechnung ein. Für diese Funktion ist kein neuer Datenpunkt erforderlich.

## Prüfung

In einer Nachrechnung mit aufgezeichneten Eingängen blieb der Planer über 87 aufeinanderfolgende Zuteilungen bei 12 A. Die aufgezeichnete Version hatte im selben Ausschnitt 12 → 15 → 12 → 15 A angefordert. In einer gesonderten Grenzprüfung mit fünf Minuten Restzeit und einem Bedarf von 14,4 A forderte der neue Planer sofort 15 A an.

Bei einem zweiten Fahrzeug hatte eine Meldung von 47 % bei einem bis dahin aus Ladeenergie berechneten Stand von 47,7 % eine Erhöhung von 10 auf 15 A ausgelöst. Im zusammenhängenden Ausschnitt über rund 24 Minuten forderte der frühere Planer 10 → 15 → 10 → 9 → 12 A an. Bei denselben Fahrzeug- und Zählertelegrammen ergab die Nachrechnung über 1.425 Zuteilungen durchgehend 10 A. Beide Vergleiche verwenden die tatsächlich aufgezeichnete Ladeenergie. Die Wirkung der neuen Stromvorgaben auf die geladene Energie über eine ganze Nacht lässt sich nach der Installation messen.

Später meldete das Fahrzeug 50 %, während die Schätzung bei 49,61 % lag. Diese Meldung erfüllte in der Nachrechnung das Morgenminimum sofort. Der Anlagentest prüft für diesen Fall auch den quittierten Stopp der simulierten Wallbox.
