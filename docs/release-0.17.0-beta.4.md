# 0.17.0-beta.4 – Weniger Recorder-CPU-Last

Der Recorder überspringt eigene Debug-Rückmeldungen vor der Quellenprüfung, verwendet unveränderte SunEnergy-Quellenkonfigurationen wieder und kopiert ausführliche Journaldiagnosen nur für die bestehende Veröffentlichung im Sekundentakt. Zähler und Konfigurationsänderungen bleiben aktuell. Regelzyklen und Stelllogik bleiben unverändert.

Im isolierten Recorder-Belastungstest sank die CPU-Zeit um rund 61 %. Dies ist keine Zusage für die gesamte EMS-Last im laufenden Betrieb. Vor dem Versionsschritt bestanden alle 4.560 Tests; der 900-Tick-Anlagenvergleich lieferte identische Stellbefehle und Verläufe. [Messverfahren und Grenzen](recorder-performance.md)

## English summary

Reduce recorder CPU work by reusing unchanged SunEnergy source configuration, rejecting own Debug echoes early and copying detailed journal health only for its existing once-per-second publication. Counters and configuration edits stay current; control cadence and actuator logic are unchanged. The focused microbenchmark used approximately 61% less CPU time, which does not predict total live EMS savings.
