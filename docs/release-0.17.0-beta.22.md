# 0.17.0-beta.22 · Skalierung der Heizanforderungen

In **Wärmepumpe → Zentrale Raum- und Heizkreiszuordnung** bei aktivem **Aus bestehender Heizung lernen (nur lesend)** die **Skalierung der Heizanforderung** wählen:

- **0–100 % (Prozentwert)**: Standard wie Beta 21, bestätigt gelesene Werte unverändert.
- **0–255 (255 = 100 %) · KNX-Rohwert**: nur wählen, wenn der tatsächliche Rohwertbereich aller zugeordneten Heizanforderungen so codiert ist. EMS rechnet intern Rohwert × 100 / 255. Beispielsweise bedeutet 138 rund 54,1 % und 255 genau 100 %.

Die Auswahl gilt für alle Anforderungs-IDs der einfachen Raumtabelle. Gemischte Codierungen müssen vor der Zuordnung einheitlich normalisiert werden. Werte außerhalb des gewählten Bereichs, veraltete, unbestätigte oder qualitätsungültige Zustände bleiben unbekannt; es wird nicht auf 100 % begrenzt. Die Diagnose zeigt den gelesenen gültigen/frischen Rohwert (`demandRaw`) getrennt von der normierten Anforderung (`demandPct`).

Die 5-%-Schwelle für Einzel- oder Mischanforderungen und die Mittelwerte der Lernfenster verwenden die normierten Prozentwerte. Bei Änderung der Skalierung werden inkompatible Aggregate nicht wiederhergestellt. Bestehende unveränderte Prozent-Konfigurationen können kompatible Beta-21-Aggregate übernehmen. Nominalanteile, WPM-Freigaben, Ventile und produktive Stellbefehle bleiben unverändert. Kein Schreibzugriff auf die fremden Heizanforderungs-IDs.
