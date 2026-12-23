# 0.17.0-beta.11 – Lernende Optimierungsdiagnose und adaptive Lastprognose

## Umfang und Aktivierung

Beta 10 bleibt der Referenzregler. Es gibt keine automatische Änderung an
Speicher-, Heizungs- oder Wallboxausgängen, Schutzgrenzen oder Freigaben.

- **Gemeinsamer Fahrplanvergleich:** `Diagnostics.Optimization_JSON` vergleicht
  den bereits vorhandenen, zeitlich ausgerichteten Netzfahrplan mit einer
  Modellalternative. Hauslast, PV, Fahrzeug-, Heizstab- und Geräteverpflichtungen
  bleiben fest. Optionale, bereits eingeplante Batterie-Netzladung darf im
  Modell nur früher in ebenfalls bereits tariflich zugelassene Ladeviertel
  verschoben werden. Ladeenergie und End-SoC bleiben gleich; Ziel-/SoC- und
  Ladeleistungsgrenzen, Reserven, Kosten und modellierte Spitze werden geprüft.
  Nur vollständige zukünftige Viertelstunden mit gültigem Preis werden
  verglichen; fehlende Preise begrenzen den Horizont. Eine separate
  Wärmepumpen-Flexibilitätsplanung, reale Phasenmachbarkeit, thermische
  Komfortwirkung und Einsparungen sind noch nicht nachgewiesen. Keine
  zusätzliche Netzladeerlaubnis. Die Kaufkosten sind Modellwerte, nicht
  tatsächlich eingesparte Kosten. HEMS-Gesamtoptimierung ist hier ein
  schrittweiser Kandidatenvergleich, kein neuer produktiver Mehrgeräteplaner.
- **Speicherreaktion:** `Diagnostics.BatteryLearning_JSON` übernimmt echte
  GS-/GP-Rückmeldungen aus demselben SunEnergy-Kopf und verlangt einen
  ausreichend großen, zuordenbaren Sprung und zwei frische eingeschwungene
  Gerätebeobachtungen. P50/P90 und ab fünf qualifizierten Vorgängen eine
  vorgeschlagene Wartezeit werden getrennt angezeigt. Die Reaktion am SMA
  Netzverknüpfungspunkt ist damit nicht kausal bewiesen. Reglerintervalle
  bleiben unverändert.
- **Wirkungsgrad:** Für stabile Lade-/Entladeabschnitte je Leistungsbereich
  und Zahl aktiver Köpfe werden integrierte AC-Energie und nominale
  SoC-Energieänderung verglichen (mindestens 10 Prozentpunkte, 30 Minuten,
  frische durchgehende Meldungen; ±2 Prozentpunkte Endpunktunsicherheit).
  Implausible Messungen werden verworfen. Ein scheinbarer konservativer
  Roundtrip-Kostenvergleich ist erst mit mindestens drei Abschnitten je
  Richtung und gleichem Leistungsbereich verfügbar. Weitere Energiepfade,
  Temperatur und nominale Kapazität begrenzen die Aussage. Keine automatische
  Änderung der Wirkungsgrade oder Dispatch-Parameter.
- **Historie:** `Diagnostics.DecisionHistory_JSON` hält einen begrenzten
  Verlauf beobachteter Änderungen mit Soll, Befehl, SoC, Netzleistung,
  zeitgleichem Zuteilungsgrund, Gültigkeit und Beobachtungslücken. Einträge sind
  aus dem 5-s-Cache abgeleitet und nicht identisch mit lückenlosen Originalen;
  bestehende DecisionRecords bleiben die maßgebliche Originalquelle.
  Verdrängte Einträge sind gezählt. Lernwerte und Verlauf sind sitzungsbezogen.
- **Adaptive Lastprognose:** Neuer expliziter Admin-Auswahlwert
  `median-lasso-adaptive`, der weiterhin den aktivierten Median/Lasso-
  Vergleich voraussetzt. Die begrenzten Lasso-Gewichte 20/35/50/65/80 %
  werden aus fünf vollständigen, vorab eingefrorenen Tagen bestimmt und auf
  mindestens drei anschließenden nicht zur jeweiligen Auswahl verwendeten
  Tagen geprüft; ein Lerntag muss bereits vor Ausgabe der jeweiligen Prognose
  vollständig abgeschlossen gewesen sein. Erst ab 5 % relativer MAE-Verbesserung gegenüber 50/50
  wird ein Gewicht für die nächste Tagesprognose eingefroren. Bei fehlender
  Qualifikation gilt 50/50, bei fehlenden eingefrorenen Paaren der Median.
  Keine Änderung vorhandener Einstellungen; wechselndes Wetter und Saison
  erfordern weitere reale Validierung.

## Abnahme vor weitergehender Automatisierung

Die Vorschauen sind auf einer realen Installation über mehrere vollständige
Fenster zu vergleichen: Mindest-SoCs, Strom-/Phasengrenzen, thermischer Komfort,
Viertelstundenmaximum, Kosten bei gleicher Endenergie sowie Aufzeichnungsgüte.
Bei unveränderten Konfigurationen darf sich die produktive Steuerung durch
diese Auswertung nicht verändern. Eine produktive gemeinsame Wärme-/Speicher-
Optimierung oder automatische Anpassung der Speicherparameter benötigt einen
gesonderten Nachweis und eine eigene Freigabe.
