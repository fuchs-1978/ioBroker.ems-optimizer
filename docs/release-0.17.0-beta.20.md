# 0.17.0-beta.20 · Mehrere Heizkreise pro Raum

## Einrichtung

Beta 20 trennt den physischen Raum und seine Beziehungen zu hydraulischen Heizkreisen. Ein Mischraum wird bei der thermischen 48-h-Vorschau nicht doppelt gezählt. Je Raum gelten dieselben Komfortziele; bei mehreren Heizkreisen wird die strengste zulässige Absenkgrenze benutzt. Die bisherige Betriebsweise bleibt mit ausgeschalteter zentraler Zuordnung unverändert.

1. Unter **Wärmepumpe → Zentrale Raum- und Heizkreiszuordnung** die zentrale Raumzuordnung aktivieren. Vorhandene Kreistypen (HK1–HK5, Heizkörper/FBH) und normale Komfort-/Absenkgrenzen prüfen. Sie sind auch ohne aktivierte WPM-Regelung sichtbar.
2. Unter **Physische Räume** jeden Raum einmal mit eindeutiger Temperatur-ID, optionaler Feuchte-ID, Heizsollwert, Heizobergrenze und Kühlziel eintragen. Für jede Kühl-/Taupunktrolle ist ein Feuchtefühler erforderlich. Maximal 20 physische Räume.
3. **Raumzuordnung zu Heizkreisen**: pro Raum und Kreis eine Zeile. Beispiel (rein illustrative Zuordnung, keine Vorgabe für eine konkrete Anlage):

| Raum | Heizkreis | Rolle | Nennanteil am Kreis |
|---|---|---|---:|
| Bad | HK1 (Heizkörper) | Heizen | 30 % |
| Bad | HK2 (FBH) | Heizen und Taupunkt | 20 % |
| Wohnen | HK1 (Heizkörper) | Heizen | 70 % |
| Wohnen | HK2 (FBH) | Heizen und Kühlen | 80 % |

Die Summen gelten **je Kreis**, nicht je Raum. 0 bedeutet unbekannt, nicht tatsächliche Leistung null. Nicht belegte Restanteile werden nicht auf andere Räume umverteilt. Alle tatsächlichen Heizräume der aktiven Kreise ergänzen, relevante Kühlflächen vollständig erfassen. Jede Zuordnung darf eine echte Ventilrückmeldung (numerisch 0–100 %) und eine gemessene Raum-Wärmeleistung in W oder kW enthalten. Kein Sollwert-/Befehlsobjekt als Rückmeldung verwenden.

4. Unter **Wärmestrategie → Thermische Vorschau (nur lesend)** die vorgeschriebenen Messquellen aus [Beta 19](release-0.17.0-beta.19.md) konfigurieren, aktivieren und speichern. Optional je Kreis einen eigenen Wärmeleistungs-Datenpunkt (nicht kumulierte kWh, nicht elektrischer Strom) zuordnen und die Modell-Reaktionszeit festlegen. 0 = Standard: 15 min Heizkörper, 60 min FBH; alternativ 1–240 min. Maximal 5 Kreise.
5. Die bisherigen WPM-Raumtabellen bleiben gespeichert und wirksam, bis **Zentrale Räume auch für WPM-Regelung nutzen** separat gesetzt wird. Vorher WPM in Vorschau schalten. Prüfen, dass alle Komfort-, Kühl- und Taupunkträume korrekt erscheinen; erst anschließend die bereits vorhandenen Schreibfreigaben bewusst wählen. Kein automatischer Wechsel, keine neue Ventilsteuerung. Unabhängiger Kondensationsschutz ist weiterhin erforderlich.

## Was wird gelernt?

- Die bisherige Raumabkühlung und Reaktion auf die gesamte WP-Wärmeleistung, pro physischem Raum (einmal). Messdaten, COP und Gesamtmodell bleiben Voraussetzung.
- Eine tatsächliche beobachtete Wärmequote am Kreis nur aus frisch bestätigter Raum- und Kreis-Wärmeleistung. Sie ist eine beobachtete mittlere Quote, keine dauerhafte hydraulische Konstante. Sie ersetzt nicht den konfigurierten Nennanteil.
- Ohne Raumwärmemessung kann bei vorhandenem Kreis-Wärmemesser der eingetragene Anteil zur **nominalen** Schätzung dienen. Bei einem zugeordneten Ventil gilt dies nur bei nahezu offenem Ventil (ab 95 %); bei nahezu geschlossenem Ventil (bis 5 %) wird nominal 0 W neuer Wärmeeintrag modelliert. Teilöffnung, ungültige oder veraltete Rückmeldungen bleiben unbekannt. Eine Ventilstellung ist keine Durchfluss- oder Leistungsmessung. Ohne Ventilrückmeldung ist die nominale Schätzung ungeprüft. Ein konfigurierter, aber fehlender Raummesser wird nicht durch eine Schätzung ersetzt.
- Zeitfilter je Heizkreis modellieren die unterschiedliche Wärmeabgabe. Die Reaktionszeit ist eine konfigurierbare Annahme, kein automatisch bestimmter Estrichparameter. Nach Unterbrechungen oder Wechsel der Messbasis muss der Filter erneut über zwei Reaktionszeiten aufgebaut werden.
- Ein separater Zusammenhang zwischen Wärmeeintrag und Temperaturänderung wird nur in isolierten Heizabschnitten mit ausreichend gelerntem Raumverlust geschätzt. Wenn beide Kreise gleichzeitig nennenswert heizen oder eine Zuordnung unbekannt ist, wird keine isolierte Reaktion gelernt. Messbasierte (isolatedGain) und nur nominale (nominalGain) Statistiken in °C/h/kW bleiben getrennt. Auch gemessene Zusammenhänge sind empirisch: Sonneneinstrahlung, interne Gewinne, Lüftung und Wärme benachbarter Räume können sie beeinflussen.
- Ohne passende Kreismessung kann das übergeordnete Raummodell weiterhin lernen; die unabhängige Kreisleistung bleibt unbekannt. Keine tatsächliche Optimierung einzelner Heizkreise aus diesen neuen Diagnosen, keine Änderung an der produktiven Batterieplanung.

## Diagnose und Ressourcen

Debug.ThermalShadow.RoomCircuitStatus und Debug.ThermalShadow.RoomCircuitLearning_JSON sind im Reiter Wärmestrategie lesbar. Das JSON enthält Raumname, Temperatur, Sollwert, HK, Typ, Nennanteil, Ventilstellung, tatsächliche Kreisleistung, Raumleistung, Messbasis (measured, nominal, unknown, inconsistent), gefilterte Leistung, konfigurierte Reaktionszeit und begrenzte Lernaggregate. Nullwerte bedeuten unbekannt. Die letzten Lernwerte sind mit Konfigurationsschlüssel und Kalibrierungsdatum versehen; bei Neustart werden nur kompatible Aggregate wieder übernommen (maximal 30 Tage alt). Keine rohen Verlaufsdaten.

Messdaten werden mit ACK, Qualität und Alter geprüft (bis 120 s im Thermal Shadow). Zusätzliche optionale Messquellen werden nur bei aktivierter Vorschau und gültiger zentraler Zuordnung gelesen, je eindeutiger ID höchstens einmal pro Beobachtung, mit maximal acht gleichzeitigen Anfragen und einer begrenzten Wartezeit. Das Diagnose-JSON wird bei Statuswechsel oder spätestens nach fünf Minuten aktualisiert. Keine zusätzlichen Geräte-Schreibzugriffe oder SQL-Historien. Die bestehenden Sicherheits- und Stellfreigaben bleiben unverändert.
