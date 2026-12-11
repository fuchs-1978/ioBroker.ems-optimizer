# Alpha 370 – Wärmepumpe nach Tarif und PV führen

Der neue Modus **Nur Vorschau** zeigt für jeden Heizkreis und das Warmwasser den berechneten Komfortwert, den Grund und die Rücklesung des WPM. **Komfortwerte schreiben** ist eine separate Freigabe. Bestehende Installationen bleiben beim Update ohne aktive WPM-Ausgabe.

- Das EMS verwendet die Tarifzeiten aus dem Jahresplan. Fußbodenheizung und Heizkörper erhalten getrennte Vorheizzeiten. Im HT beendet die Raumtemperaturgrenze die Absenkung.
- Gemessener PV-Überschuss erlaubt eine Anhebung. Genügend erwarteter Überschuss reduziert den Bedarf für das Vorwärmen im NT. Für Netzstrom gelten Preisgrenze, Messumfang und gemeinsames Wärmebudget.
- Das Stiebel-ISG-Profil schreibt ausschließlich die ausgewählten Komfortwerte und prüft die Rücklesung. Das Gerät behält die Kontrolle über Betriebsart, Verdichter und Schutzfunktionen. Manuelle Änderungen haben Vorrang.
- Die Admin-Seite gruppiert Messungen, Heizkreise, Tarifstrategie und optionale Empfehlungen. Erweiterte Grenzen und ungenutzte Funktionen bleiben eingeklappt.

Beim Abschalten versucht das EMS, den vorherigen Normalwert zurückzugeben. Ein ausgefallener Rechner oder eine unterbrochene Verbindung kann die Rückgabe verhindern. Den WPM in diesem Fall vor Ort prüfen.

[Einrichtung und Inbetriebnahme](heatpump-preparation.md) · [Admin-Feldreferenz](admin-reference.de.md#admin-wärmepumpe)
