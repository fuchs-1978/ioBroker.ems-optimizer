# EMS Optimizer 0.17.1

1. Januar 2027 · [English](#upgrading-from-the-npm-beta)

## Wechsel von der npm-Beta

Wer von `0.17.0-beta.17` wechselt, findet die Heizkreise und Räume in einem eigenen Admin-Reiter. Die Raumtemperaturprognose beobachtet die vorhandene Heizung. Sie verändert keine Sollwerte. Beim Heizstab kann das EMS jetzt auch passende numerische Modbus-Schreibbestätigungen auswerten. Die Prüfung der tatsächlichen Leistung bleibt erhalten.

Der optionale [SQL-Recorder-Watchdog](release-0.17.0-beta.33.md) bleibt standardmäßig aus. Er ist nur für eine dedizierte, vom EMS verwendete SQL-Instanz mit MySQL oder MariaDB vorgesehen. Prüfe vor dem Einschalten die Voraussetzungen in der verlinkten Anleitung.

Wer bereits Beta 33 einsetzt, behält die bisherige Steuerlogik und die Freigaben. Diese Fassung aktualisiert `@iobroker/adapter-core` auf 3.5.0 und die Testabhängigkeit `@iobroker/testing` auf 6.3.6.

Nach dem Update sollte `ems-optimizer.0.System.Version` den Wert `0.17.1` anzeigen. Passe die Instanznummer bei Bedarf an. Kontrolliere die Messwerte und den Fahrplan, bevor du neue Geräte zur Steuerung freigibst.

## Upgrading from the npm beta

From `0.17.0-beta.17`, open **Heating circuits & rooms** to review passive room temperature forecasts. These forecasts leave setpoints unchanged. Heater control accepts matching numeric Modbus write acknowledgements and still checks measured power.

The optional SQL recorder watchdog is off by default. Only enable it for a dedicated MySQL or MariaDB SQL instance after reviewing the [watchdog requirements](release-0.17.0-beta.33.md).

Compared with beta 33, the control logic and permissions are unchanged. This release updates `@iobroker/adapter-core` to 3.5.0 and the development dependency `@iobroker/testing` to 6.3.6.

After updating, check that `ems-optimizer.0.System.Version` reports `0.17.1`. Substitute your own instance number. Check readings and the schedule before enabling new device commands.
