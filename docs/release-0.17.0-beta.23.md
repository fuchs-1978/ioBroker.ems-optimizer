# Beta 23 – Lernanalyse und Optimierungsempfehlungen (27.12.2026)

Die passive Bestandsheizungs-Lernfunktion funktioniert bereits ohne Wärmepumpe, Wärmemengenzähler oder Pumpenrückmeldung. Sie verändert weder KNX noch WPM, Heizkurve, Ventile oder Pumpen.

## Einrichtung

1. **Wärmepumpe → Zentrale Raum- und Heizkreiszuordnung**: einfache Raumtabelle, Temperatur-ID, aktuelle Raum-Sollwert-ID und Heizanforderung je Heizkreis eintragen. Die tatsächliche Skalierung (Prozent oder Rohwert) wählen. **Aus bestehender Heizung lernen (nur lesend)** aktivieren.
2. In derselben Raumtabelle **Nur beobachten (keine Empfehlung)** bei Räumen setzen, die aus Empfehlungen ausgeschlossen werden sollen. Die bisherige passive Beobachtung und die WPM-Raumzuordnung bleiben erhalten.
3. **Wärmestrategie → Lernanalyse und Optimierungsempfehlungen → Lernempfehlungen aktivieren (nur lesend)** aktivieren. Optional unter **Heizkreis-Lernquellen** die einzelnen Heizkreise auswählen.
4. Eine **Pumpenanforderung-ID** ist ein Befehl, keine physische Rückmeldung. Für eine belastbarere Heizkurvenprüfung optional echte, unabhängige Pumpenrückmeldung, Ist-Vorlauf, Ist-Rücklauf und die tatsächlich aktiven Kurvenparameter eintragen. Keine simulierten Sollwerte, veraltete Testparameter oder Befehle als Istwert verwenden. Sommerbetrieb und Sonderheizanforderung (z. B. PV-Anhebung) können als boolesche Befehlszustände eingetragen werden. Die letzte beobachtete Befehlsinformation enthält im JSON Alter und ACK, beweist jedoch keinen Anlagenbetrieb.
5. Speichern und neu starten. Die Felder **Raumregler-Empfehlungen** und **Heizkurven-Empfehlungen** zeigen die Auswertung; Details unter `Debug.ExistingHeating.Advice_JSON`. Die bisherige Diagnose `Learning_JSON` bleibt erhalten. Ohne eigene Quellen wird weiterhin aus Raumtemperatur, Sollwert und Heizanforderung gelernt. Alle IDs werden pro Abtastung höchstens einmal gelesen.

## Was wird gelernt?

Abtastung ungefähr jede Minute, lückenlose Fenster von mindestens 30 Minuten (isolierte Heizkörperanforderung) bzw. 60 Minuten (FBH, gemischte oder keine Anforderung). Vergleich nur bei stabilem tatsächlichem Sollwert (16–26 °C für Empfehlungen), gleichem Anforderungsmodus und 5-K-Außenbereich. Fenster mit bekannten Sonderanforderungen bzw. fehlenden konfigurierten Sonderzuständen werden für Empfehlungen verworfen. Unbekannte oder nicht bestätigte Temperatur-/Anforderungswerte ergeben keine Empfehlungen. Mischbetrieb ist keine isolierte Heizkreisreaktion.

- Raumregler: ab sechs vergleichbaren Fenstern (mindestens zwei in einer Gruppe) prüfen, ob wiederholt zu kalt bei hoher Heizanforderung, zu warm trotz Heizanforderung oder zu warm bei geringer Anforderung. Die Empfehlungen sind Prüfhinweise, keine identifizierten PI-Parameter oder verbindlichen Einstellungen. ETS-Parameter werden nicht aus Heizanforderungswerten rekonstruiert.
- Heizkurve ohne Pumpenrückmeldung: wiederkehrende Abweichungen in isolierten Heizkreisen bei beobachteter Pumpenanforderung (mindestens zwei Räume und zwei Außenbereiche mit jeweils mindestens drei Fenstern) sind indirekte Hinweise auf mögliche Versorgungs-, Kurven- oder Hydraulikprobleme. Es lässt sich daraus keine gemessene Wärmeabgabe beweisen.
- Heizkurve mit tatsächlichen Daten: zusätzlich frischer Ist-Vorlauf, unabhängige gültige Pumpenrückmeldung und aktive Kurvenparameter während der Fenster. Nur ausreichend übereinstimmende isolierte Fenster mit denselben Kurvenparametern geben einen vorsichtigen Hinweis auf das Niveau. Keine konkrete automatische Änderung, keine Kausalbehauptung, keine COP-Berechnung.
- Erfolgskontrolle: nach einer **einzelnen manuellen** Änderung eine neue **Vergleichskennung** eintragen und speichern. Die vorherige Auswertung wird als Baseline behalten. Bei mindestens drei Fenstern vor und nach der Änderung in derselben Raum-/Sollwert-/Außenbereich-/Anforderungsgruppe werden mittlere absolute Sollwertabweichungen verglichen. Das ist ein beobachteter Vergleich, kein Wirkungsnachweis. Neue Quellen oder geänderte Raumzuordnungen invalidieren inkompatible Auswertungen.

## Ressourcen

Separate begrenzte Lernaggregate, höchstens 48 Gruppen pro Raum und jeweils maximal 120 gewichtet fortgeschriebene Fenster; Gruppen maximal 14 Tage alt. Eine vorherige Vergleichsbasis, keine Rohwerthistorie. Bestehende Quellen werden weiterverwendet; Zusatzquellen sind optional und werden dedupliziert bzw. Mehrfachbelegungen als Fehler gemeldet. Diagnoseausgabe höchstens alle fünf Minuten, vorhandene Timeout- und Stopplogik. Keine neuen zyklischen Geräte-Schreibbefehle.

Die Empfehlungen sind eine zusätzliche Entscheidungshilfe. Gebäudeeigenschaften, Sonneneinstrahlung, Fremdwärme, Lüftung, hydraulischer Abgleich und aktive Heizungsparameter können die Beobachtungen beeinflussen.
