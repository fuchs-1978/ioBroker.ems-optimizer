# Beta 25 – Nennanteile je Heizkreis im Admin

Im Reiter **Wärmepumpe** zeigt die Raumtabelle jetzt direkt darunter die Summe der nominalen Wärmeanteile für jeden zugeordneten Heizkreis. In der einfachen Tabelle sind A und B nur zwei Zuordnungsplätze: erscheint HK2 in beiden Spalten, werden alle seine Heizungsanteile zusammengezählt. Dieselbe Auswertung steht in der erweiterten Zuordnung zur Verfügung.

Die Anzeige übernimmt beim laufenden Adapter die aktuell bearbeiteten Tabellenwerte schon vor dem Speichern. Sie zeigt Summe/100 %, den nicht zugeordneten Anteil (Minus), eine Überschreitung (Plus und Warnsymbol) und die Anzahl der Heizungszuordnungen mit unbekanntem Anteil (0 %). Reine Kühl- und Taupunktzuordnungen tragen keine Heizleistung bei. Unvollständige oder ungültige Zeilen werden gekennzeichnet. Die bestehende serverseitige Grenze von maximal 100 % pro Heizkreis bleibt unverändert. Weniger als 100 % sind zulässig; fehlende Räume oder Wärmeanteile werden nicht auf die verbleibenden Räume umverteilt.

Die Anzeige ist rein lesend: keine Änderung von Nennanteilen, Raumkonfiguration, Lernspeicher, Heizkurven oder Aktoren. Nennanteile sind keine gemessenen momentanen Leistungsanteile.

Tests prüfen beide Tabellenmodi, unterschiedliche A/B-Zuordnungen, 0 %, Teilbelegung, exakte 100 %, Überschreitungen, ungültige Eingaben und die aktualisierte Vorschau aus noch nicht gespeicherten Tabellenwerten.
