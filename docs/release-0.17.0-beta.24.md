# Beta 24 – Raumeinflüsse beobachten (28.12.2026)

Die passive Lernanalyse unterscheidet erstmals konfigurierte Einflüsse durch Haushaltsgeräte, Fensterkontakte und andere Heizkreise. Keine Änderung der Gerätesteuerung oder der Heizungs-/Wärmepumpensollwerte.

## Einrichtung im Admin

- **Wärmepumpe → Zentrale Raum- und Heizkreiszuordnung**: Raumtabelle zunächst speichern. Optional Fensterkontakt-ID (boolescher oder 0/1-Zustand, Polarität über „Fenster offen bei false“) und indirekte Wärmequelle (ein HK oder alle HK) je Raum wählen. Die indirekte Beobachtung verwendet die bereits konfigurierten Pumpenquellen unter Wärmestrategie; sie ist nur ein Hinweis, auch bei Pumpenanforderung Ein.
- **Geräte → Programmplanung/Temperatursollwerte**: In „Raum (mögliche Fremdwärme)“ den Raum auswählen, z. B. Trockner → HWR oder Geschirrspüler → Küche. Das bestehende Leistungsmessobjekt und seine Einheit W/mW/kW werden verwendet. Die Auswahl speichert die Temperatur-ID; Umbenennen oder Verschieben der Raumzeile ändert die Zuordnung nicht. Keine installationsspezifische Vorgabe. Bei Offline-Instanz ist die Temperatur-ID manuell eintragbar. Nicht zugeordnete Geräte beeinflussen das Lernen nicht. Für die passive Bestandsheizungsdiagnose ist die einfache Raumtabelle erforderlich.
- **Wärmestrategie → Raumeinflüsse – Diagnose** zeigt die aktuelle Beobachtung. `Debug.ExistingHeating.Influence_JSON` enthält Geräte/Leistung, Kontaktzustand und mögliche indirekte Quellen, begrenzte Lernaggregate und Konfigurationshinweise. Die bisherige Statusanzeige unterscheidet bekannte Anforderungssignale und tatsächliche Anforderungen über 5 %.

## Bedeutung der Lernwerte

Ab 20 W beobachteter elektrischer Leistung gilt ein Gerät als aktiv. 60 Minuten nach Ende des beobachteten Betriebs werden als mögliche Nachwärme betrachtet; nach einem Start, Leselücke oder ungültigen Werten muss eine durchgehend ruhige Stunde beobachtet werden, bevor ein Fenster als unbeeinflusst gilt. Das Gleiche gilt für konfigurierte indirekte Pumpensignale. Fensterkontakte sind bestätigte zuletzt beobachtete Kontaktzustände, ihr Alter wird ausgewiesen. Fehlende Quellen oder mehrdeutige Zuordnungen sind keine Nullmessung.

Die 30-/60-Minuten-Raumfenster bleiben unverändert. Temperaturtrends werden zusätzlich nach Außentemperaturband, Heizanforderung und Einflusskategorie gruppiert (einschließlich wechselnd/unbekannt). Bekannte Einflüsse sowie unklare Phasen gelangen nicht in neue Regler-/Heizkurvenempfehlungen. Allgemeine Beta-23-Lernaggregate bleiben kompatibel; nach einer Änderung der Einflussquellen werden lediglich alte, nicht vergleichbare Empfehlungshistorien des betroffenen Raums aus der Ratgeberbasis entfernt. Andere Räume bleiben erhalten. Die Einflussaggregate sind quellenspezifisch und auf 64 Gruppen je Raum und 120 fortgeschriebene Fenster pro Gruppe begrenzt. Keine rückwirkende Klassifizierung früherer Lernfenster.

Elektrische Leistung ist **keine gemessene Raumwärme**; auch ein geschlossener Kontakt oder eine Pumpenanforderung beweisen keine Wärmeabgabe. Die Auswertung ist rein beobachtend, kein kausales Gebäudemodell oder eine automatische Parameteranpassung. Alle Zusatzquellen werden nur gelesen, ohne neue Fremdzustands-Schreibbefehle.
