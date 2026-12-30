# Beta 28 – Passive Raumtemperaturprognose

Die bereits vorhandene Bestandsheizungs-Lernfunktion ergänzt ihre Beobachtungen
um eine bedingte Temperaturprognose pro Raum. Keine Änderung von KNX,
Raumtemperaturreglern, Vorlaufkurven, Heizkreisen oder anderen Stellbefehlen.

## Im Admin

Unter **Wärmestrategie** erscheinen bei aktivierter Bestandsheizungs-Lernfunktion
zwei neue lesende Anzeigen:

- **Raumtemperaturprognose (nur lesend)**: erwartete Temperatur in 1, 2, 4 und 6
  Stunden, Anzahl vergleichbarer Fenster und Phase des Sollwertübergangs.
- **Genauigkeit der Raumtemperaturprognose**: Anzahl geprüfter, verworfener und
  noch offener Prognosen, mittlerer absoluter Fehler (MAE) und Vergleich mit
  einer unveränderten Raumtemperatur als einfacher Referenzprognose.

Die Zustände `Debug.ExistingHeating.ForecastSummary`, `ForecastQuality` und
`Forecast_JSON` sind nur lesend. Der JSON-Zustand enthält den datierten
aktuellen Bericht, begrenzte Lernfenster und Fehlerstatistiken je Raum, Horizont
und Datenquelle. Bestehende Lernstände bleiben unabhängig davon erhalten.

## Modell und Validierung

- Ausschließlich qualifizierte Temperaturverläufe bei vergleichbarer
  Außentemperatur, Raumtemperatur, aktuellem Sollwert und Heizanforderung.
- Unterscheidung zwischen stabilem Sollwert, Anhebung und Absenkung;
  unterschiedliche Heizkreise bzw. gemischte Anforderungen werden nicht
  zusammengelegt. Bekannte/konfigurierte aktive oder unklare Störeinflüsse
  schließen die Prognose aus. Unbekannte, nicht erfasste Einflüsse bleiben möglich.
- Ab drei passenden neuen Lernfenstern (30/60 Minuten je nach Raum) bedingte
  lineare Projektion für 1–2 Stunden; ab sechs auch für 4–6 Stunden.
  Qualifizierte ältere Aggregate aus Beta 27 können bis zu 2 Stunden eine klar
  gekennzeichnete vorläufige Projektion stützen. Auch sechs Fenster garantieren
  keine belastbare Langzeitvorhersage.
- Bei Sollwertwechsel, geänderter Anforderung, geändertem Betriebszustand,
  relevant veränderter Außentemperatur oder Datenlücken werden offene
  Prognosen verworfen statt als Modellfehler gewertet.
  Nach Neustart werden offene Prognosen ebenfalls verworfen.
- Der Prognosefehler wird erst nach Ablauf der jeweiligen Prognosedauer anhand
  des tatsächlich beobachteten Istwerts berechnet. Die Referenzannahme
  „Temperatur bleibt gleich“ wird auf denselben Fällen geprüft.
- Bei fehlender Anforderung: rechnerische Zeit bis zum aktuellen Sollwert minus
  0,5 K, sofern daraus eine Zeit innerhalb des Prognosehorizonts folgt.
  Bei Heizanforderung: rechnerische Zeit bis zum Sollwert, sofern er erreichbar
  erscheint. 0,5 K ist nur ein expliziter Diagnoseabstand, keine
  Komfortuntergrenze oder Schaltanweisung.

## Grenzen und nächster Schritt

Es handelt sich um eine lineare, bedingte Projektion unter unverändert
angenommener Heizanforderung, Außentemperatur, Sollwert und Einflusslage;
keine Vorhersage zukünftiger Sollwertprogramme, kein physikalisch
identifiziertes Gebäudemodell und keine Messung der tatsächlichen Wärmeleistung.
Der Vergleich gilt nur für die nicht unterbrochenen Prognosen.
Eine hohe Quote verworfener Prognosen ist deshalb ebenfalls zu beachten.

Erst nach ausreichenden realen Vergleichsmessungen lassen sich daraus
belastbare Hinweise auf Aufheizzeiten oder manuell zu prüfende
Raumreglereinstellungen ableiten. Die PI-Parameter eines Gira Tastsensor 2 Plus
(Proportionalbereich, Nachstellzeit) werden in Beta 28 weder verändert noch
numerisch aus den Temperaturverläufen identifiziert.
