# Beta 27 – Sollwertwechsel und Einschwingphasen

Eine Sollwertabsenkung kann einen zunächst deutlich zu warmen Raum erzeugen, obwohl die Heizung bereits keine Wärme mehr anfordert. Gerade Fußbodenheizungen und die thermische Masse des Gebäudes geben noch Wärme ab. Das ist kein Beweis für Fremdwärme, eine falsche Heizkurve oder schlecht eingestellte Raumregler.

## Was ändert sich?

- Die passive Raumlern-Funktion beobachtet bestätigte Sollwertänderungen getrennt von Anforderungs- und Außentemperaturwechseln. Beim Sollwertwechsel sowie am Ende des Übergangs beginnt ein neues Lernfenster.
- Die Mindestwartezeit beträgt bei reinen Heizkörperräumen 90 Minuten, bei Fußbodenheizung bzw. gemischter Zuordnung 240 Minuten. Danach endet der Übergang bei Annäherung an den neuen Sollwert (0,3 K) bzw. Überschreiten in Zielrichtung; spätestens nach 6 bzw. 12 Stunden. Diese konservativen Startwerte sind keine identifizierten Zeitkonstanten; nach Ende des Übergangs sind wieder vergleichbare Messfenster nötig.
- Während des Übergangs werden Raumempfehlungen und Vorher-Nachher-Vergleiche unterdrückt. Aktuell einschwingende Räume liefern keine Heizkurven-Evidenz; andere Räume können weiterhin qualifizierte Hinweise liefern.
- Die Rohbeobachtungen bleiben erhalten. Saubere Abkühlfenster ohne Heizanforderung und Aufwärmfenster mit Heizanforderung werden zusätzlich nach Richtung, Anforderungsmodus und Außentemperaturbereich getrennt zusammengefasst. Sie sind empirische Reaktionsraten in K/h und noch keine belastbare thermische Zeitkonstante oder gemessene Heizleistung.
- Aktive Übergänge bleiben über Neustarts erhalten. Ein kürzlich geänderter KNX-Sollwert ohne bekannten vorherigen Sollwert wird konservativ als Übergang unbekannter Richtung behandelt. Falls die Beta-26-Historie keine verlässliche Änderungszeit enthält, wird bei einer Abweichung ebenfalls eine Einschwingphase beobachtet.

## Daten und Admin

Die bestehenden `Learning_JSON`-Rohaggregate und kompatiblen Einflussdaten bleiben erhalten. Alte Empfehlungsaggregate werden für ihre bisherige Gültigkeitsdauer als `legacy` in `Advice_JSON` aufbewahrt, aber nicht mehr für neue Hinweise bzw. Vergleiche verwendet: Es lässt sich rückwirkend nicht feststellen, welche Fenster Übergänge enthielten. Die gezielt qualifizierten Empfehlungsfenster werden neu aufgebaut.

Keine neue Konfiguration und keine Schreibfreigabe erforderlich. Im Lernstatus wird die Zahl der Sollwertübergänge angezeigt, in `AdviceSummary` der jeweilige Beobachtungsgrund. `Learning_JSON.rooms[].setpointTransition` enthält Richtung, Alter und Wartezeit eines aktiven Übergangs; `Learning_JSON.setpointTransitions.stats` enthält die getrennten Reaktionsaggregate. `Advice_JSON.report.circuits[].transitioningRooms` nennt die Anzahl ausgeschlossener Übergangsräume.

Die Funktion bleibt vollständig passiv; weder Raumregler noch Ventile, Pumpen oder Heizkurven werden verändert. Auch Heizanforderungen bleiben nur Befehle, keine Messung der tatsächlich abgegebenen Wärme.
