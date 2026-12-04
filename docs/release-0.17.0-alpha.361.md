# Alpha 361 – Weiterladen nach der Abfahrtszeit

Eine Abfahrt um 15 Uhr mit 80 % Ziel-SoC kann zu knapp geplant sein. Steht das Fahrzeug um 15 Uhr erst bei 78,4 % und ist noch angeschlossen, kann die Wallbox den fehlenden Anteil weiterladen. Eine Netzfreigabe bis 80 % gilt auch für diesen Rest. Ohne diese Freigabe kann das Fahrzeug oberhalb seines Mindest-SoC verfügbaren Überschuss nutzen.

Der Auftrag endet, sobald das Fahrzeug das Ziel erreicht oder abgesteckt wird. Wer nach dem Termin wieder einsteckt, beginnt einen neuen Steckvorgang. Die verpasste Buchung löst dabei keine erneute Ladung aus. Ein bestätigter Zielabschluss beendet nur die Ladeanforderung der Abfahrt. Andere freigegebene Ladeaufträge gelten nach ihren eigenen Regeln.

Auch im Modus **Abfahrtszeit** kann eine regelmäßig eingestellte Uhrzeit während des laufenden Steckvorgangs überschritten werden. Ist Netzladen bis zum oberen Ziel erlaubt, darf die Wallbox den Rest nachladen. Gilt die Netzfreigabe nur bis zum Mindest-SoC, deckt sie den Rückstand bis zu diesem Minimum. Nach dem Abschluss gilt wieder die nächste reguläre Uhrzeit.

Das EMS meldet eine offene Abfahrt in `Vehicles.WallboxN.DeparturePlan_JSON` mit `overdue: true`. Das mitgelieferte Energiefluss-Dashboard zeigt den offenen Termin an. Eine datierte Buchung lässt sich im Fahrzeugdialog weiterhin löschen.
