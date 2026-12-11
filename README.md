# EMS Optimizer for ioBroker

![EMS Optimizer logo](admin/ems-optimizer.png)

[![Test and Release](https://github.com/fuchs-1978/ioBroker.ems-optimizer/actions/workflows/test-and-release.yml/badge.svg?branch=main)](https://github.com/fuchs-1978/ioBroker.ems-optimizer/actions/workflows/test-and-release.yml) [![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

**[Deutsche Anleitung und Einrichtung](README.de.md)** · [Admin field reference (German)](docs/admin-reference.de.md) · [Changelog](#changelog) · [Roadmap](https://github.com/fuchs-1978/ioBroker.ems-optimizer/issues/36)

EMS Optimizer plans how to use local generation for the home battery, electric vehicles, hot water and appliances. **Development alpha for test installations.** You can inspect the plan and all three grid/PV readings with actuator outputs disabled.

## How it works

The rolling 48-hour plan combines PV and household demand forecasts, vehicle deadlines and electricity prices in 15-minute slots. The live controller reads the grid meter and device feedback to decide how much power each device can use now. The EMS overview shows the request and its reason. Measured power or current shows how the device responded.

## Requirements

Use Node.js 22 or newer, ioBroker js-controller 6.0.11 or newer and Admin 7.8.23 or newer. For a first check, have separate import and export readings from the grid connection and the measured total power of the PV inverters, all in watts. Add the forecast, history and tariff sources as you configure planning. [Runtime requirements](docs/runtime-requirements.md)

## Installation and setup

In ioBroker Admin, open **Adapters** in expert mode and select the custom installation dialog. For the published test channel, enter `iobroker.ems-optimizer@alpha`. For a particular published build, use its full version. The GitHub `main` branch tracks development and can contain changes awaiting publication on npm. [Published npm versions](https://www.npmjs.com/package/iobroker.ems-optimizer?activeTab=versions) · [Changes on main](#changelog)

Create an instance on first installation. After an install or update, check `ems-optimizer.0.System.Version` in **Objects**. In the rest of this guide, state names are relative to `ems-optimizer.0` unless a full ID is shown. Replace `0` with your instance number. [German setup guide](README.de.md#installation-und-aktualisierung)

## From the grid meter to the first device

1. In the instance settings, keep the master output release off. Open **EMS overview → Set up system**. Under **Measurements**, set grid import and export to two separate, non-negative *power* readings from the same meter. If your meter publishes a signed balance, split it into import and export using its documented sign convention. Save and return to **EMS overview → Operating status**. Turning on a load should increase import or reduce export.
2. In **Measurements**, add the current combined PV inverter output. Compare the three readings with the meter and inverters. At night, 0 W is a valid PV reading. An unknown value calls for checking the ID, unit and timestamp. Configure measured CHP output separately if present.
3. Set the actual grid-connection limits per phase and map the phase readings. Add one device with its control release off, including its measured power and feedback. For go-e, the charging power input uses **kW** and the three current inputs use **A**. Check **Devices at a glance** against the physical device.
4. Add the history adapter and the forecast and tariff sources you use. Check `History.Status`, `Plan.Valid` and **Planning and battery preview**. With current measurements, `Control.PlanFallbackActive` can keep ordinary surplus allocation running through a plan outage. Price-based charging and heating wait for a valid plan.
5. Commission one output at a time. Stop competing controllers for that actuator, set a suitable commissioning limit and enable its required device and master releases. Check the command, acknowledgement, measured power and subsequent stop. Each wallbox and configured battery head has a guided grid-phase test. A conclusive test saves the detected phase after the output returns to normal. [Step-by-step setup with expected readings](README.de.md#schritt-für-schritt-vom-netzanschluss-zum-ersten-gerät) · [Output commissioning](README.de.md#admin-allgemein)

## Integrations

| Device | Inputs and control |
| --- | --- |
| Grid and generation | Map grid import, export and phase measurements from a meter such as the SMA Energy Meter. Add measured PV inverter output, optional CHP and operator limits. Monthly PV correction factors apply separately to each forecast array. [Grid and operator limits](README.de.md#admin-netzanschluss--14a--eebus) · [PV correction](README.de.md#admin-pv-korrektur) |
| Up to three go-e wallboxes | Configure connection state, current, power, SoC, charging limits and feedback for each car. Several cars can charge in parallel within the available power and phase limits. Dynamic phase switching uses a separately installed follower script. [Wallbox setup](README.de.md#admin-wallboxen-allgemein) · [Phase follower](docs/phase-follower-v2.md) |
| SunEnergy XT500 battery | Charge and discharge one to three heads. Each head reports a setpoint (`GS`) and measured AC power (`GP`). The EMS can reserve energy for a high-price window, charge during an authorized cheap window or share PV with a vehicle according to the current storage target. [Battery setup and limits](README.de.md#admin-batteriespeicher) |
| my-PV heaters | Domestic hot water and the heating buffer each use a separate power command and feedback. Check tank temperatures, available power and releases before commissioning the heaters. [Hot water](README.de.md#admin-warmwasser-heizstab) · [Heating buffer](README.de.md#admin-heizpuffer) |
| Heat pump | Preview optional Stiebel WPM/ISG comfort setpoints for two heating circuits and hot water. Separate write permission enables tariff and PV shifts. SG Ready stays advisory. [Heat-pump setup](README.de.md#admin-wärmepumpe) |
| Household appliances | Schedule dishwasher and dryer programs with remote start, status and a metered power profile. A compatible refrigerator with a writable temperature setpoint and feedback can pre-cool during surplus or a cheap window. [Device setup](README.de.md#admin-geräte) |

## Energy dashboard and vehicle charging

The standalone dashboard shows live power flows and opens each vehicle’s settings from its card. Upload the example to `0_userdata.0` under **Files** in Admin and open `/0_userdata.0/ems-energiefluss.html` through the ioBroker web adapter. Check the instance and source IDs for your installation. Opening the HTML file locally or adding `?demo` uses sample data. [Dashboard file](examples/ems-energiefluss.html) · [Setup and data access](README.de.md#energiefluss-dashboard)

| Vehicle setting | When it charges |
| --- | --- |
| Mobility reserve | A connected, enabled car below its reserve requests power immediately. |
| Minimum SoC | With morning scheduling enabled for the wallbox, the EMS aims for 06:00 local time. It can spread the required energy across the cheapest feasible slots and use local generation. |
| Maximum SoC | The upper target for ordinary surplus charging. The Mii can also use measured CHP surplus. Above the minimum, buying power in low-price periods requires the wallbox's permission for price-based charging. |
| Departure SoC | A one-off target for a booked date and time. Before departure, the booking survives unplugging. If the car is still connected at departure and below its target, the same charging session can continue until the target is reached or the car is unplugged. Its own grid permission allows a top-up to the trip target, which can exceed the everyday maximum. |

For example, a car arriving at 25% with a 30% reserve and a 50% minimum requests five percentage points immediately, then has twenty points left to schedule before morning. During a scheduled grid charge, local generation covers the running load first. The battery can absorb the surplus left at the meter. [Vehicle charging settings](README.de.md#mobilitätsreserve-morgenminimum-und-abfahrts-soc) · [Power allocation example](docs/release-0.17.0-alpha.354.md)

When three vehicles charge on separate phases, the EMS can coordinate their single-phase currents within one low-price window. If a steady total would miss a target or raise the forecast grid peak, the planner can vary the combined current by 1 A around a common level. It favors quarters with lower household demand and takes other scheduled loads into account. A significant SoC correction can redistribute the remaining energy from the next quarter. The last 15 minutes stay available for recovery when all three morning targets fit. [Three-vehicle charging example](docs/release-0.17.0-alpha.368.md)

During a morning charge, a brief fluctuation around a whole-amp threshold can clear on the next meter reading. The EMS holds the current when there is time to recover and raises it immediately when the remaining window requires it. If the vehicle reports whole percentages and energy-based SoC estimation is enabled, the EMS can use metered wallbox kWh to pace the charge. [Morning charging example](docs/release-0.17.0-alpha.360.md)

## Household appliances

Start in **Observe** with a metered program run. The EMS learns a quarter-hour profile from a complete run. A new program can use the average of known profiles for that appliance. In **Automatic**, the EMS reserves the load of running and dispatched programs before scheduling waiting devices. A manual start also reserves its remaining profile. When the reported time remaining extends past the learned profile, the forecast uses recent measured average power for the extra minutes, falling back to the profile average. [Remaining-time example](docs/release-0.17.0-alpha.357.md)

Use `06:00` for **finish by 06:00** or `+4` for **start within four hours** of enabling remote start. Before dispatch, the EMS checks remote-start permission, readiness and program selection. The configured running status confirms the start. If the device stays ready and its window remains open, the EMS can retry after 15 and 30 minutes. Five minutes after an unconfirmed third attempt it records an error in the `startAttempt` field of `Devices.Programs.N`. [Start confirmation](docs/release-0.17.0-alpha.335.md)

Check `Plan.Appliances_48h_JSON` for the shared plan and `Devices.Programs.N` for an individual scheduled start. In ECharts, select a JSON series such as `Chart.DeviceProgram1_48h_json_chart` for the first row and use watts with a factor of 1. [Program setup](README.de.md#programmplanung-für-haushaltsgeräte) · [ECharts settings](README.de.md#geräteprognosen-in-echarts)

## Configuration

For household demand, start with the historical median per weekday and quarter-hour. To compare it with Lasso, enable forecast comparison. Selecting the **50/50 median–Lasso blend** uses a matching stored forecast pair where available and the median for other slots. The `source` field in `Forecast.Baseload_48h_JSON` identifies the method used. [History and forecast](README.de.md#admin-historie-und-prognose)

Energy prices and grid charges can each be fixed or time-dependent. Configure the energy tariff and any applicable grid-fee windows, then inspect `Forecast.TotalPrice_48h_JSON` in gross ct/kWh. `Forecast.PriceStatus` explains missing price intervals. Each device has its own permission for buying power. [Tariff inputs and calculation](docs/prices-and-tariffs.md) · [All Admin tabs](README.de.md#die-admin-reiter-in-bildschirmreihenfolge) · [Field reference](docs/admin-reference.de.md)

## Diagnostics

In the wallbox state paths below, replace `N` with `0`, `1` or `2`.

| Observation | What to check |
| --- | --- |
| Power flows into the house battery while a connected car waits | Check the current battery target and priority, then `Control.WallboxN.AllocationDiagnostics_JSON` and `Vehicles.WallboxN.StartDelayRemaining_s`. At 230 V a car drawing 6 A on one phase needs 1,380 W. To begin the ordinary PV start countdown, the budget must also cover the configured start reserve. Once the timer runs, the physical minimum is sufficient. The diagnostics show the limiting condition. [Storage priority](README.de.md#kleine-leistungen-pv-vorrang-und-netzladen) |
| A car charges before the expected PV window | Compare its SoC with the immediate reserve, morning minimum and booked trip. Check manual current and low-SoC settings. The effective trip is in `Vehicles.WallboxN.DeparturePlan_JSON`. For a delayed vehicle report, compare `ReportedSoC_pct`, `EstimatedSoC_pct` and `SocEstimateStatus` under the same vehicle. [SoC estimation](docs/release-0.17.0-alpha.355.md) |
| A device is planned but idle | Compare `Plan.Valid`, `Control.Valid`, `Control.Status` and the device's output status. For a battery setpoint conflict, check each head's fresh `GS` and `GP` and `Devices.Battery.OutputStatus`. [Battery feedback and restart](docs/admin-reference.de.md#live-regelung-des-speichers) |
| A daily total is incomplete or SQL confirmation lags | Check time coverage and gaps. Under `Debug.Shadow`, `RecordJournalStatus` reports local storage, `RecordSQLPending` counts records awaiting confirmation and `RecordSQLLastError` reports the latest SQL error. `RecordDeliveryStatus` describes transport and independent readback. [Data quality](docs/admin-reference.de.md#diagnose-sql-und-datenqualität) |
| The adapter process uses more RAM than expected | In **Objects**, compare `system.adapter.ems-optimizer.0.memRss` (resident process memory), `memHeapUsed` (used JavaScript heap) and `memHeapTotal` (allocated heap) over similar intervals. Record the version, uptime, `History.Building` and device activity alongside the readings. Compare startup with startup and steady operation with steady operation. [Memory benchmarks](docs/release-0.17.0-alpha.358.md) |

## Development

```sh
npm ci
npm run lint
npm run check:admin
npm run test:metadata
npm test
npm run test:package
npm run test:artifact
npm run test:equivalence
npm run test:integration
```

Run the equivalence checks in a checkout with the historical comparison commits available. For recorded decisions, the offline comparison accepts two local checkouts and a manifest of the captured inputs. [Recorded replay](docs/recorded-replay.md) · [CI matrix](.github/workflows/test-and-release.yml) · [Admin translations](docs/translations.md)

## Changelog

### 0.17.0-alpha.370 (2026-12-12)

- Preview and optionally adjust WPM comfort temperatures by tariff, measured PV surplus and room temperature. The redesigned heat pump tab shows the target, reason and readback for each circuit. [Release notes](docs/release-0.17.0-alpha.370.md)

### 0.17.0-alpha.369 (2026-12-11)

- Quarantine empty temporary recorder segments during startup. The journal keeps the filename and records that SQL delivery for the interrupted write is unknown. [Release notes](docs/release-0.17.0-alpha.369.md)

### 0.17.0-alpha.368 (2026-12-09)

- Smooth three overnight charges across low-load quarters and recalculate their remaining currents together after a significant SoC correction. [Release notes](docs/release-0.17.0-alpha.368.md)

### 0.17.0-alpha.367 (2026-12-08)

- Coordinate three morning charges on separate phases to smooth the load and keep a 15-minute reserve within the low tariff. [Release notes](docs/release-0.17.0-alpha.367.md)

### 0.17.0-alpha.366 (2026-12-08)

- End a completed morning grid charge when its next valid allocation has no further charging budget. Compare tariff windows to millisecond precision to avoid brief current spikes near the end of the cheap block. [Release notes](docs/release-0.17.0-alpha.366.md)

### 0.17.0-alpha.365 (2026-12-07)

- Adjust overlapping morning charges on separate phases to reduce the modeled peak within the low tariff. [Release notes](docs/release-0.17.0-alpha.365.md)

### 0.17.0-alpha.364 (2026-12-06)

- Use the existing confirmed-zero return after a blocked live storage reversal with persistent opposite AC feedback and an expired feedback deadline. [Release notes](docs/release-0.17.0-alpha.364.md)

### 0.17.0-alpha.363 (2026-12-06)

- Use available phase capacity in the low-price window when several vehicles need their morning minimum. [Release notes](docs/release-0.17.0-alpha.363.md)

### 0.17.0-alpha.362 (2026-12-06)

- Schedule flexible morning charges in vehicle priority order within a shared low-price window when there is time for both vehicles and a reserve. [Release notes](docs/release-0.17.0-alpha.362.md)

### 0.17.0-alpha.361 (2026-12-04)

- Continue an unfinished departure charge while the vehicle remains plugged in. The booking keeps its existing grid permission. Reaching the target or unplugging ends the overdue charge. [Release notes](docs/release-0.17.0-alpha.361.md)

### 0.17.0-alpha.360 (2026-12-04)

- Use the smallest sufficient whole-amp step during a running morning charge. Use measured wallbox energy to pace the charge between rounded vehicle SoC reports. [Release notes](docs/release-0.17.0-alpha.360.md)

### 0.17.0-alpha.359 (2026-12-03)

- Stagger two flexible morning minimum charges within the same cheap tariff block when it lowers the forecast grid peak without changing energy or the deadline fallback. [Release notes](docs/release-0.17.0-alpha.359.md)

### 0.17.0-alpha.358 (2026-12-02)

- Reduce the number of subscribed forecast states and the memory needed for historical load profiles, recorder recovery and shadow previews. [Memory benchmarks and release notes](docs/release-0.17.0-alpha.358.md)

### 0.17.0-alpha.357 (2026-12-02)

- Use the full vehicle SoC for morning charging and keep the granted current through small changes in the remaining energy. Include a running appliance's reported remaining time and measured average power in the 48-hour forecast. [Release notes](docs/release-0.17.0-alpha.357.md)

### 0.17.0-alpha.356 (2026-12-01)

- After a one-amp PV charging reduction, require three grid readings over at least ten seconds before returning to the higher current. [Release notes](docs/release-0.17.0-alpha.356.md)

### 0.17.0-alpha.355 (2026-12-01)

- Keep estimating vehicle SoC from continuously metered charging energy when a delayed vehicle report predates the retained counter samples. [Release notes](docs/release-0.17.0-alpha.355.md)

### 0.17.0-alpha.354 (2026-11-30)

- Use local generation for scheduled EV grid charging first. Storage can absorb the surplus measured after the car draws power. [Release notes](docs/release-0.17.0-alpha.354.md)

### 0.17.0-alpha.353 (2026-11-30)

- Avoid a transient additional EV ramp reservation on a repeated same-current ACK during mandatory PV-rise qualification. [Release notes](docs/release-0.17.0-alpha.353.md)

### 0.17.0-alpha.352 (2026-11-30)

- Set up the grid meter and PV in one place and check all three readings in the EMS overview. [Release notes](docs/release-0.17.0-alpha.352.md)

### 0.17.0-alpha.351 (2026-11-30)

- Keep booked charging continuous across consecutive quarters with the same tariff. Rolling forecasts hold the confirmed current while later quarters still need it. [Release notes](docs/release-0.17.0-alpha.351.md)

### 0.17.0-alpha.350 (2026-11-29)

- Authorized tariff charging starts as soon as the wallbox is ready. A booked departure uses the lowest feasible peak current and spreads the energy across the cheap window in whole-amp steps. The configured start delay still applies to solar surplus. [Release notes](docs/release-0.17.0-alpha.350.md)

### 0.17.0-alpha.349 (2026-11-29)

- A stopped wallbox can start a booked departure charge on the three phases specified by its tariff plan. The EMS checks the remaining current on every house phase and waits for the charger to confirm the phase change. [Release notes](docs/release-0.17.0-alpha.349.md)

### 0.17.0-alpha.348 (2026-11-29)

- When the latest start for the daily minimum is reached, the forecast and wallbox calculate the current from the remaining energy and time. A reserve charge can continue at 6 A and catch up after a delay. [Release notes](docs/release-0.17.0-alpha.348.md)

### 0.17.0-alpha.347 (2026-11-29)

- Spread charging for the daily 06:00 minimum across the cheapest tariff window at the lowest feasible whole-amp current. The forecast and wallbox use the same current and adjust to the remaining charge. [Release notes](docs/release-0.17.0-alpha.347.md)

### 0.17.0-alpha.346 (2026-11-28)

- Pace dated EV charging with metered AC energy and spread equal-price purchases in the last feasible tariff window. An optional Modul 3 discharge block lets the battery hold its charge throughout the low tariff and buy forecast demand alongside a charging vehicle. [Release notes](docs/release-0.17.0-alpha.346.md)

### 0.17.0-alpha.345 (2026-11-28)

- Use the solar allocation before a booked departure and buy the remaining energy in the cheapest feasible quarters when that trip allows grid charging. [Release notes](docs/release-0.17.0-alpha.345.md)

### 0.17.0-alpha.344 (2026-11-27)

- Edit each vehicle’s immediate reserve in the dashboard. Schedule the minimum by 06:00 in cheaper tariff windows and set a separate SoC for a booked departure. [Release notes](docs/release-0.17.0-alpha.344.md)

### 0.17.0-alpha.343 (2026-11-27)

- Keep an established EV charging current through a SunEnergy telemetry outage while current grid measurements and phase limits permit it. [Release notes](docs/release-0.17.0-alpha.343.md)

### 0.17.0-alpha.342 (2026-11-27)

- Let the home battery absorb surplus PV during the wallbox start delay. The car starts when the meter confirms sufficient power. [Release notes](docs/release-0.17.0-alpha.342.md)

### 0.17.0-alpha.341 (2026-11-27)

- Keep a running EQV at 6 A through a forecast PV dip with up to 0.5 kWh of battery support per gap. [Release notes](docs/release-0.17.0-alpha.341.md)

### 0.17.0-alpha.340 (2026-11-27)

- Forecast battery charging from surplus PV left by the house and car after a daily charge target has been reached, including after a later discharge. [Release notes](docs/release-0.17.0-alpha.340.md)

### 0.17.0-alpha.339 (2026-11-26)

- Use less memory to aggregate dense SQL measurements, build multi-day history and record diagnostics. [Release notes](docs/release-0.17.0-alpha.339.md)

### 0.17.0-alpha.338 (2026-11-26)

- Set a one-off departure date, local time and optional charge target in the web dashboard. Allow grid charging to that target for the individual trip. [Release notes](docs/release-0.17.0-alpha.338.md)

### 0.17.0-alpha.337 (2026-11-26)

- When one car is charging to its minimum, qualify multi-amp PV current swings against 45 seconds of sustained surplus. [Release notes](docs/release-0.17.0-alpha.337.md)

Versions between these entries are listed in the [changelog archive](CHANGELOG_OLD.md).

### 0.17.0-alpha.331 (2026-11-25)

- The regular departure charge ends at the vehicle’s minimum SoC. PV can continue charging to the normal target. Charging to that upper target from the grid requires the wallbox’s separate permission. [Release notes](docs/release-0.17.0-alpha.331.md)

[Earlier releases](CHANGELOG_OLD.md) cover the full version history and commissioning limits.

## Support

Report bugs and feature requests through [GitHub Issues](https://github.com/fuchs-1978/ioBroker.ems-optimizer/issues). See [SUPPORT.md](SUPPORT.md) for bounded diagnostic reporting and contact details.

## License

Copyright (c) 2026 Carsten Reineke <ems-optimizer@proton.me>

[MIT License](LICENSE)
