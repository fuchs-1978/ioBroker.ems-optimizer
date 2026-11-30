# 0.17.0-alpha.353 – PV-Restüberschuss bei Pflichtladung halten

Am 30.11.2026 blieb eine einphasig ladende Wallbox während der PV-Anstiegsqualifikation bei bestätigten 6 A. Ein erneut veröffentlichter 6-A-ACK traf kurz vor den nächsten Strom- und Leistungsmesswerten ein. Der vorhandene Schutz hielt den Strom korrekt bei 6 A, aber der Diagnosegrund wechselte von `minimum-pv-rise-delay` zu `current-limit`. Dadurch wurde vorübergehend ein zusätzlicher Rampenbedarf von 1.380 W reserviert, obwohl noch keine höhere Stufe freigegeben war. Der Speicher reduzierte seinen Sollwert, bis der nächste physische Messwert eintraf.

Die Korrektur lässt diese zusätzliche Rampenreservierung nur in genau diesem bestätigten Haltefall während der Pflichtlade-PV-Qualifikation entfallen. Sie verändert weder die gültige Stromgrenze noch die Qualifikationsdauer oder die Schutz- und Rückmeldebedingungen. Die reale Speicherwirkung ist nach Installation separat zu prüfen.
