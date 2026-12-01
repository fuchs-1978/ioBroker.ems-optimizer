# Alpha 356 – Ruhigerer Ladestrom bei schwankendem PV-Überschuss

Regelt das EMS eine laufende PV-Ladung beispielsweise von bestätigten 10 auf 9 A herunter, wartet es vor der Rückkehr auf 10 A auf drei aufeinanderfolgende Messwertpaare für Netzbezug und Einspeisung. Zwischen dem ersten und dem letzten Paar müssen mindestens zehn Sekunden liegen. Beide Zählerrichtungen müssen jeweils einen neuen Zeitstempel haben. Reicht das Budget zwischenzeitlich nur für 9 A, beginnt die Beobachtung beim nächsten Anstieg von vorn.

Während der Wartezeit zeigt `Devices.WallboxN.OutputStatus` den gehaltenen Ladestrom an. In `IncreaseBudget_JSON` steht `await-stable-pv-step` mit der Anzahl der gezählten Messwertpaare. Ein größerer Leistungssprung nutzt die normale Stromrampe. Bei sinkendem Budget, einer Netzgrenze oder entzogener Ladefreigabe kann die Wallbox im selben Regeltakt herunterregeln oder abschalten.
