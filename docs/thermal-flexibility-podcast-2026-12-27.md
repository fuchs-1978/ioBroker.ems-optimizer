# Wärmepumpen, Flexibilität und EMS – Entwicklungsnotiz

Quelle: [Geladen, Folge 276, 27.12.2026](https://geladen.podigee.io/276-heizungsbauer-spricht-klartext) mit Michael Hoppe und Michael Geers (evcc). [Blogbeitrag von evcc](https://docs.evcc.io/de/blog/2026/12/27/geladen-podcast/) und [zeitcodiertes Transkript](https://main.podigee-cdn.net/uploads/u15055/085578d4-eeac-4f46-9ca5-2271803bbfe8.vtt). Die folgenden Ableitungen beruhen auf der gesamten Transkriptfassung; die Aussagen werden sinngemäß wiedergegeben.

| Folge (ca.) | Thema | Ableitung für den EMS Optimizer |
|---|---|---|
| 02–05 min | Sondertarif, Zählerkosten und PV-Eigenverbrauch | Tarifvarianten inklusive Fixkosten und vermiedenem Netzbezug vergleichen; kein pauschales Optimum. |
| 08–10, 12–16 min | Langlauf, Modulation und Pufferspeicher | Wärmebedarf und Komfort führend lassen, möglichst wenige Starts; günstige Zeitfenster für moderate Leistungserhöhung statt erzwungenem Stop/Start. |
| 16–19 min | Steuerbarkeit und variable Netzentgelte | NT, ST, HT und Börsenpreis gemeinsam bewerten; §14a-Leistungsgrenzen und Netzanschluss unverändert beachten. |
| 24–28 min | Anlagenauslegung und Schnittstelle | Regelung des Verdichters bleibt im WPM; EMS liefert begrenzte Sollwertangebote, keine Erzwingung von Starts. |
| 29–30 min | Einsparungen schwer kausal zu trennen | Eine Vergleichsrechnung muss Wetter, Komfort, thermischen Endzustand, PV und Batterie berücksichtigen. Keine fiktive Einsparung als Messwert ausgeben. |
| 31–35 min | Flächentemperierung und Taupunkt | Raumfeuchte und Taupunktgrenze berücksichtigen; Kühlung nicht mit Entfeuchtung verwechseln. Unabhängiger Kondensationsschutz ist weiterhin erforderlich. |
| 38–42 min | Positive Anreize zur Lastverschiebung | Gesamte NT-Spitze glätten, flexible Fahrzeuge und thermische Verbraucher gemeinsam bewerten. Der HT-Speicher kann einen Teil der niedrigen WP-Aufnahme decken; bereits verplante Entladung nicht doppelt zählen. |

## Strategie

- Die bestehende PV-, Tarif-, Lade- und Batteriekoordination bleibt produktiv. Das WPM-Interface kann bei ausdrücklicher Freigabe allgemeine und individuelle Komfortwerte sowie sichere Kühlvorlauf-Sollwerte anpassen. SG Ready bleibt eine **Empfehlung**, nicht aktive Kontaktsteuerung.
- Der marginale Wärmepreis ergibt sich näherungsweise aus dem vollständigen Strompreis dividiert durch den COP; bei PV gilt die entgangene Vergütung bzw. alternative Nutzung. Beispiel: 18 ct/kWh bei COP 3 und 24 ct/kWh bei COP 4 entsprechen beide 6 ct/kWh Wärme. Thermische Verluste, Raumkomfort und Endzustand bleiben relevant.
- Beim Pufferspeicher liefert Wasser ungefähr 1,163 Wh/(Liter·K). 500 Liter und 5 K nutzbarer Temperaturhub ergeben rund 2,9 kWh Wärme. Das ist keine zusätzliche frei verfügbare Wärme, falls der Speicher schon warm ist. Heizungs- und Warmwasserspeicher sind getrennt zu behandeln. Die erforderliche Pufferauslegung ist hydraulisch und anlagenspezifisch abzuklären.
- Bei knappen thermischen Reserven in HT nicht pauschal absenken. Niedrige Modulation darf weiterlaufen; der vorhandene Batterie-Fahrplan berücksichtigt HT-Reserve, Mindest-SoC und Verbrauch. Ein separater Mehrverbrauch darf nicht einfach eine bereits anderweitig geplante Entladung noch einmal beanspruchen.
- In der neuen [Beta-18-Vorschau](release-0.17.0-beta.18.md) lernt das EMS aus echten, validierten Messpaaren. Diagnosen simulieren Leistungsstufen, Raumgrenzen, HT/NT, Netzlast und Wärmepreis auf dem bestehenden Plan. Die Vorschau verändert keine produktiven Stellwerte.
- Nächste Schritte nach Inbetriebnahme: echte thermische und elektrische Messung verifizieren; Raum- und COP-Modelle bei unterschiedlichen Wetterlagen validieren; separaten WP-Anteil der Grundlast bestimmen; freies Batterie-Energiebudget/Phasenlimits gemeinsam modellieren; anschließend dokumentierten kontrollierten Versuch und Vergleich mit gleichwertigem Komfort durchführen.

Diese Notiz ist eine fachliche Entwicklungsableitung, keine Übernahme von evcc-Code, kein Nachweis erzielter Einsparungen und keine Anlagenfreigabe.
