# ioBroker EMS Optimizer 0.17.0-beta.1

Erste Beta für den breiteren Test des Funktionsumfangs aus Alpha.372.

- Die Bestätigungsprüfung aus [PR #591](https://github.com/fuchs-1978/ioBroker.ems-optimizer/pull/591) ist enthalten. Ein einzelner niedriger SoC-Wert nach abgeschlossener Morgenladung löst unter den dort definierten Bedingungen erst nach Bestätigung oder Ende der Prüfphase einen Wiederanlauf aus.
- Die Regelung, Schutzgrenzen und Ausgangsfreigaben entsprechen Alpha.372.
- Einzelne produktive SQL-Prüfungen können ihre lokale Frist überschreiten. In der [Tagesauswertung vom 15.12.2026](https://github.com/fuchs-1978/ioBroker.ems-optimizer/issues/592) schloss die Prüfung nach der verspäteten Antwort ab. Die Ursache der Transportwartezeit blieb offen.
- Der Median-/Lasso-Vergleich bleibt ein Schattenvergleich. Die Gütebewertung benötigt ausreichend vorab gespeicherte Prognosen mit vollständigen Ist-Messpaaren.
