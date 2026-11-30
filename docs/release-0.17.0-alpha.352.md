# 0.17.0-alpha.352 – Netzzähler und PV im Admin einrichten

Öffne in der **EMS-Übersicht** den Button **Anlage einrichten**. Er führt direkt zum Reiter **Messwerte** derselben Instanz. Wähle dort nacheinander die Bezugsleistung am Hausanschluss, die Einspeiseleistung desselben Zählers und die aktuelle Gesamtleistung aller PV-Wechselrichter. Die drei Felder erwarten Watt. Geräte mit einem gemeinsamen vorzeichenbehafteten Netzwert benötigen weiterhin zwei getrennte Leistungsquellen.

Speichere und öffne erneut die **EMS-Übersicht**. Im **Betriebszustand** stehen die drei Messwerte mit dem Stand der Diagnose. Gültige Nullwerte erscheinen als 0 W, fehlende oder veraltete Einzelmessungen als „unbekannt“. Für die Kontrolle können die Stellfreigaben ausgeschaltet bleiben.

Optionale Haus- und Unterzähler haben einen eigenen Abschnitt. Die zusätzlichen BHKW-Felder erscheinen beim Aktivieren von **BHKW vorhanden**. Bereits eingetragene Datenpunkt-IDs und bisherige JSON-Zuordnungen gelten weiter. [Einrichtung](../README.de.md#admin-messwerte) · [Issue #552](https://github.com/fuchs-1978/ioBroker.ems-optimizer/issues/552)
