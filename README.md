# EMS Optimizer for ioBroker

<img align="right" src="admin/ems-optimizer.png" width="104" alt="EMS Optimizer">

[![Test and Release](https://github.com/fuchs-1978/ioBroker.ems-optimizer/actions/workflows/test-and-release.yml/badge.svg?branch=main)](https://github.com/fuchs-1978/ioBroker.ems-optimizer/actions/workflows/test-and-release.yml) [![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

[![Reported ioBroker installations](https://iobroker.live/badges/ems-optimizer-installed.svg)](https://www.iobroker.dev/api/adapter/ems-optimizer/stats) [![Monthly npm downloads](https://img.shields.io/npm/dm/iobroker.ems-optimizer?label=downloads%2Fmonth)](https://www.npmjs.com/package/iobroker.ems-optimizer) [![Latest npm version](https://img.shields.io/npm/v/iobroker.ems-optimizer/latest)](https://www.npmjs.com/package/iobroker.ems-optimizer?activeTab=versions) [![GitHub stars](https://img.shields.io/github/stars/fuchs-1978/ioBroker.ems-optimizer?style=flat&label=stars)](https://github.com/fuchs-1978/ioBroker.ems-optimizer/stargazers)

**[Deutsche Anleitung](docs/de/README.md)** · [Quick start](#from-the-grid-meter-to-the-first-device) · [Devices](#integrations) · [Diagnostics](#diagnostics) · [Changelog](#changelog)

EMS Optimizer coordinates home battery storage, up to three EVs, heating and appliances. It uses measured power, solar forecasts and electricity prices to decide when to charge, heat or wait.

**Getting started with 0.18.1.** The safest first step is to observe your system without allowing any device commands. You do not need a battery, an electric car, a heat pump, a dynamic tariff or an existing SQL history to begin.

### New to EMS?

- **EMS** means energy management system: the adapter runs inside ioBroker and coordinates devices that your existing adapters can already read or control. It does not replace the device drivers or electrical protection.
- **Start with just the meter and PV.** A grid meter at the house connection tells the EMS whether electricity is being imported or exported; the inverter tells it how much PV is being generated. These are live power readings in watts (W), not energy counters in kWh.
- **Observe first, control later.** Add only equipment you actually own. Leave the master and individual device write releases off until the readings and limits are verified. No sample object IDs, currents or temperatures are universal.
- **Then add a plan.** History, solar forecasts and prices improve scheduling; a fixed electricity price is enough to get started. A new installation may need time to build its history.

[Start the guided setup below](#from-the-grid-meter-to-the-first-device) · [Detailed German walkthrough including expected readings](docs/de/README.md#schritt-für-schritt-vom-netzanschluss-zum-ersten-gerät)

## How it works

| When | What the EMS does | Where to check |
| --- | --- | --- |
| Next 48 hours | Plans in 15-minute slots using PV, household demand, tariff windows and vehicle deadlines. | [Forecast and prices](#configuration) · `Plan.Valid` |
| During operation | Adjusts device power to the grid meter, device limits and current feedback. | [Battery and devices](#integrations) · `Control.Status` |
| After a decision | Records observations, writes a local journal and checks stored originals through independent SQL reads. | [Journal and SQL](#recording-and-sql) · `Debug.Shadow.RecordSQLPending` |

**Recent changes on GitHub** · [0.18.1 (command button metadata)](docs/release-0.18.1.md) · [0.18.0 (building physics and adapter review)](docs/release-0.18.0.md) · [0.17.1 (upgrade from the npm beta)](docs/release-0.17.1.md) · [Beta 33 (optional SQL recorder recovery watchdog)](docs/release-0.17.0-beta.33.md) · [Beta 32 (electric room heating)](docs/release-0.17.0-beta.32.md) · [Beta 31 (heating actuator PWM cycle)](docs/release-0.17.0-beta.31.md) · [Beta 30 (heating rooms and circuits tab)](docs/release-0.17.0-beta.30.md) · [Beta 29 (documented regulator and curve settings)](docs/release-0.17.0-beta.29.md) · [Beta 28 (room temperature forecast)](docs/release-0.17.0-beta.28.md) · [Beta 27 (setpoint transitions)](docs/release-0.17.0-beta.27.md) · [Beta 26 (Modbus heater acknowledgements)](docs/release-0.17.0-beta.26.md) · [Beta 25 (circuit share totals)](docs/release-0.17.0-beta.25.md) · [Beta 24 (room influences)](docs/release-0.17.0-beta.24.md) · [Beta 23 (learning and optimization advice)](docs/release-0.17.0-beta.23.md) · [Beta 22 (heating request scale)](docs/release-0.17.0-beta.22.md) · [Beta 21 (one row per room, learning before heat-pump installation)](docs/release-0.17.0-beta.21.md) · [Beta 20 (multi-circuit room learning)](docs/release-0.17.0-beta.20.md) · [Beta 19 (thermal preview setup and resources)](docs/release-0.17.0-beta.19.md) · [Recorder and history performance](docs/release-0.17.0-alpha.371.md) · [Stiebel WPM preview and control](docs/heatpump-preparation.md) · [Coordinated overnight charging](docs/release-0.17.0-alpha.368.md)

### What can be used today, and what is still being evaluated?

| Use case | Status |
| --- | --- |
| Meter-based PV surplus control, battery, up to three vehicles, heating elements | Implemented control paths with separate permissions and device feedback; commission individually. |
| Price-aware scheduling, morning minimum SoC, departure targets, off-peak load smoothing and appliance programmes | Implemented for the configured sources and enabled devices; a forecast is not a guarantee of available energy or a completed charge. |
| Heat pump WPM/ISG comfort shifts | Optional preview and explicitly enabled setpoint control; local heat-pump protection remains responsible. |
| Learned building response, COP and modulation scenarios | Read-only thermal shadow since Beta 18, configured in Admin since Beta 19, with multi-circuit room mapping since Beta 20; off by default. Model calibration and joint heat-pump/battery optimisation are still open. [Details](docs/release-0.17.0-beta.18.md) |
| Generic hardware support and catalogue admission | Compatibility depends on actual object mappings, hardware and firmware. See [integrations](#integrations) and the [open roadmap](https://github.com/fuchs-1978/ioBroker.ems-optimizer/issues/36). |

## Requirements

Use Node.js 22 or newer, ioBroker js-controller 6.0.11 or newer and Admin 7.8.23 or newer. For a first check, have separate import and export readings from the grid connection and the measured total power of the PV inverters, all in watts. Add the forecast, history and tariff sources as you configure planning. [Runtime requirements](docs/runtime-requirements.md)

## Installation and setup

In ioBroker Admin, open **Adapters** in expert mode and select the custom installation dialog. For the current published version, enter `iobroker.ems-optimizer@latest`. To explicitly follow the beta channel, use `iobroker.ems-optimizer@beta`. For a particular published build, use its full version. The GitHub `main` branch tracks development and can contain changes awaiting publication on npm. This guide covers 0.18.1. The npm channels and the ioBroker Latest and Stable catalogs are managed separately. [Published npm versions](https://www.npmjs.com/package/iobroker.ems-optimizer?activeTab=versions) · [Changes on main](#changelog)

Create an instance on first installation. After an install or update, check `ems-optimizer.0.System.Version` in **Objects**. In the rest of this guide, state names are relative to `ems-optimizer.0` unless a full ID is shown. Replace `0` with your instance number. [German setup guide](docs/de/README.md#installation-und-aktualisierung)

## From the grid meter to the first device

1. In the instance settings, keep the master output release off. Open **EMS overview → Set up system**. Under **Measurements**, set grid import and export to two separate, non-negative *power* readings from the same meter. If your meter publishes a signed balance, split it into import and export using its documented sign convention. Save and return to **EMS overview → Operating status**. Turning on a load should increase import or reduce export.
2. In **Measurements**, add the current combined PV inverter output. Compare the three readings with the meter and inverters. At night, 0 W is a valid PV reading. An unknown value calls for checking the ID, unit and timestamp. Configure measured CHP output separately if present.
3. Set the actual grid-connection limits per phase and map the phase readings. Add one device with its control release off, including its measured power and feedback. For go-e, the charging power input uses **kW** and the three current inputs use **A**. Check **Devices at a glance** against the physical device.
4. Add the history adapter and the forecast and tariff sources you use. Check `History.Status`, `Plan.Valid` and **Planning and battery preview**. With current measurements, `Control.PlanFallbackActive` can keep ordinary surplus allocation running through a plan outage. Price-based charging and heating wait for a valid plan.
5. Commission one output at a time. Stop competing controllers for that actuator, set a suitable commissioning limit and enable its required device and master releases. Check the command, acknowledgement, measured power and subsequent stop. Each wallbox and configured battery head has a guided grid-phase test. A conclusive test saves the detected phase after the output returns to normal. [Step-by-step setup with expected readings](docs/de/README.md#schritt-für-schritt-vom-netzanschluss-zum-ersten-gerät) · [Output commissioning](docs/de/README.md#admin-allgemein)

## Integrations

| Device | Inputs and control |
| --- | --- |
| Grid and generation | Map grid import, export and phase measurements from a meter such as the SMA Energy Meter. Add measured PV inverter output, optional CHP and operator limits. Monthly PV correction factors apply separately to each forecast array. [Grid and operator limits](docs/de/README.md#admin-netzanschluss--14a--eebus) · [PV correction](docs/de/README.md#admin-pv-korrektur) |
| Up to three go-e wallboxes | Configure connection state, current, power, SoC, charging limits and feedback for each car. Several cars can charge in parallel within the available power and phase limits. Dynamic phase switching uses a separately installed follower script. [Wallbox setup](docs/de/README.md#admin-wallboxen-allgemein) · [Phase follower, revision 3](docs/phase-follower-v3.md) |
| SunEnergy XT500 battery | Charge and discharge one to three heads. Each head reports a setpoint (`GS`) and measured AC power (`GP`). The EMS can reserve energy for a high-price window, charge during an authorized cheap window or share PV with a vehicle according to the current storage target. [Battery setup and limits](docs/de/README.md#admin-batteriespeicher) |
| my-PV heaters | Domestic hot water and the heating buffer each use a separate power command and feedback. Check tank temperatures, available power and releases before commissioning the heaters. [Hot water](docs/de/README.md#admin-warmwasser-heizstab) · [Heating buffer](docs/de/README.md#admin-heizpuffer) |
| Heat pump | Preview optional Stiebel WPM/ISG comfort setpoints for up to five heating circuits and hot water. Separate write permission enables tariff and PV shifts. During confirmed cooling, individual floor circuits can lower their flow targets on PV surplus with independent local condensation protection. SG Ready stays advisory. [Heat-pump setup](docs/de/README.md#admin-wärmepumpe) |
| Household appliances | Schedule dishwasher and dryer programs with remote start, status and a metered power profile. A compatible refrigerator with a writable temperature setpoint and feedback can pre-cool during surplus or a cheap window. [Device setup](docs/de/README.md#admin-geräte) |


### Thermal preview (optional)

Open **Heat pump** to map total electrical power and **Heating circuits & rooms** for room sensors, then **Thermal strategy → Thermal preview (read-only)**. Select Admin settings, choose measured thermal output, actual compressor/space-heating status, outdoor and flow temperatures, and enter model parameters including feed-in compensation. Enable the preview explicitly, save and restart. Existing Beta 18 JSON settings remain effective unless Admin settings are selected; the old configuration is shown read-only before switching. The status and learning progress indicate missing sources or incomplete calibration. The preview never writes device commands and never credits the same battery discharge twice. [Setup and limitations](docs/release-0.17.0-beta.19.md).

**Rooms with radiators and floor heating (Beta 22):** In **Heating circuits & rooms → Central room and circuit mapping**, enable central mapping and use **One row per room**. Select up to two circuits, roles, nominal shares and optional heat-request IDs. The advanced mapping remains available for more circuits and actual valve/heat-meter feedback. Shares refer to each circuit (maximum 100%, 0 = unknown). Compatible older rows migrate automatically; complex mappings remain unchanged. **Learn from existing heating (read-only)** observes outdoor temperature, room temperature, optional actual room target and percent requests independently of the heat pump. Select the actual heating request scale: 0–100 percent (default) or 0–255 raw (255 = 100%). Changing the scale resets incompatible learning aggregates. Request-based statistics are not measurements of heat, valve position or COP. The WPM opt-in, cooling coverage and independent protection requirements remain unchanged. [Setup and limitations](docs/release-0.17.0-beta.21.md) · [Scaling](docs/release-0.17.0-beta.22.md).

## Energy dashboard and vehicle charging

The standalone dashboard shows live power flows and opens each vehicle’s settings from its card. Upload the example to `0_userdata.0` under **Files** in Admin and open `/0_userdata.0/ems-energiefluss.html` through the ioBroker web adapter. Check the instance and source IDs for your installation. Opening the HTML file locally or adding `?demo` uses sample data. [Dashboard file](examples/ems-energiefluss.html) · [Setup and data access](docs/de/README.md#energiefluss-dashboard)

| Vehicle setting | When it charges |
| --- | --- |
| Mobility reserve | A connected, enabled car below its reserve requests power immediately. |
| Minimum SoC | With morning scheduling enabled for the wallbox, the EMS aims for 06:00 local time. It can spread the required energy across the cheapest feasible slots and use local generation. |
| Maximum SoC | The upper target for ordinary surplus charging. The Mii can also use measured CHP surplus. Above the minimum, buying power in low-price periods requires the wallbox's permission for price-based charging. |
| Departure SoC | A one-off target for a booked date and time. Before departure, the booking survives unplugging. If the car is still connected at departure and below its target, the same charging session can continue until the target is reached or the car is unplugged. Its own grid permission allows a top-up to the trip target, which can exceed the everyday maximum. |

For example, a car arriving at 25% with a 30% reserve and a 50% minimum requests five percentage points immediately, then has twenty points left to schedule before morning. During a scheduled grid charge, local generation covers the running load first. The battery can absorb the surplus left at the meter. [Vehicle charging settings](docs/de/README.md#mobilitätsreserve-morgenminimum-und-abfahrts-soc) · [Power allocation example](docs/release-0.17.0-alpha.354.md)

When three vehicles charge on separate phases, the EMS can coordinate their single-phase currents within one low-price window. If a steady total would miss a target or raise the forecast grid peak, the planner can vary the combined current by 1 A around a common level. It favors quarters with lower household demand and takes other scheduled loads into account. A significant SoC correction can redistribute the remaining energy from the next quarter. The last 15 minutes stay available for recovery when all three morning targets fit. [Three-vehicle charging example](docs/release-0.17.0-alpha.368.md)

During a morning charge, a brief fluctuation around a whole-amp threshold can clear on the next meter reading. The EMS holds the current when there is time to recover and raises it immediately when the remaining window requires it. If the vehicle reports whole percentages and energy-based SoC estimation is enabled, the EMS can use metered wallbox kWh to pace the charge. [Morning charging example](docs/release-0.17.0-alpha.360.md)

## Household appliances

Start in **Observe** with a metered program run. The EMS learns a quarter-hour profile from a complete run. A new program can use the average of known profiles for that appliance. In **Automatic**, the EMS reserves the load of running and dispatched programs before scheduling waiting devices. A manual start also reserves its remaining profile. When the reported time remaining extends past the learned profile, the forecast uses recent measured average power for the extra minutes, falling back to the profile average. [Remaining-time example](docs/release-0.17.0-alpha.357.md)

Use `06:00` for **finish by 06:00** or `+4` for **start within four hours** of enabling remote start. Before dispatch, the EMS checks remote-start permission, readiness and program selection. The configured running status confirms the start. If the device stays ready and its window remains open, the EMS can retry after 15 and 30 minutes. Five minutes after an unconfirmed third attempt it records an error in the `startAttempt` field of `Devices.Programs.N.Status_JSON`. [Start confirmation](docs/release-0.17.0-alpha.335.md)

Check `Plan.Appliances_48h_JSON` for the shared plan and `Devices.Programs.N.Status_JSON` for an individual scheduled start. In ECharts, select a JSON series such as `Chart.DeviceProgram1_48h_json_chart` for the first row and use watts with a factor of 1. [Program setup](docs/de/README.md#programmplanung-für-haushaltsgeräte) · [ECharts settings](docs/de/README.md#geräteprognosen-in-echarts)

## Configuration

For household demand, start with the historical median per weekday and quarter-hour. To compare it with Lasso, enable forecast comparison. Selecting the **50/50 median–Lasso blend** uses a matching stored forecast pair where available and the median for other slots. The `source` field in `Forecast.Baseload_48h_JSON` identifies the method used. [History and forecast](docs/de/README.md#admin-historie-und-prognose)

Energy prices and grid charges can each be fixed or time-dependent. Configure the energy tariff and any applicable grid-fee windows, then inspect `Forecast.TotalPrice_48h_JSON` in gross ct/kWh. `Forecast.PriceStatus` explains missing price intervals. Each device has its own permission for buying power. [Tariff inputs and calculation](docs/prices-and-tariffs.md) · [All Admin tabs](docs/de/README.md#die-admin-reiter-in-bildschirmreihenfolge) · [Field reference](docs/admin-reference.de.md)

## Diagnostics

In the wallbox state paths below, replace `N` with `0`, `1` or `2`.

| Observation | What to check |
| --- | --- |
| Power flows into the house battery while a connected car waits | Check the current battery target and priority, then `Control.WallboxN.AllocationDiagnostics_JSON` and `Vehicles.WallboxN.StartDelayRemaining_s`. At 230 V a car drawing 6 A on one phase needs 1,380 W. To begin the ordinary PV start countdown, the budget must also cover the configured start reserve. Once the timer runs, the physical minimum is sufficient. The diagnostics show the limiting condition. [Storage priority](docs/de/README.md#kleine-leistungen-pv-vorrang-und-netzladen) |
| A car charges before the expected PV window | Compare its SoC with the immediate reserve, morning minimum and booked trip. Check manual current and low-SoC settings. The effective trip is in `Vehicles.WallboxN.DeparturePlan_JSON`. For a delayed vehicle report, compare `ReportedSoC_pct`, `EstimatedSoC_pct` and `SocEstimateStatus` under the same vehicle. [SoC estimation](docs/release-0.17.0-alpha.355.md) |
| A device is planned but idle | Compare `Plan.Valid`, `Control.Valid`, `Control.Status` and the device's output status. For a battery setpoint conflict, check each head's fresh `GS` and `GP` and `Devices.Battery.OutputStatus`. [Battery feedback and restart](docs/admin-reference.de.md#live-regelung-des-speichers) |
| The heat pump stays at its normal setting | Check preview mode, room temperature, tariff, PV and the actual WPM reading for the selected circuit. [WPM setup](docs/heatpump-preparation.md) |
| The recorded day has a gap | Check the queue, the time of the last successful append and the SQL readback for that interval. [Recording and SQL](#recording-and-sql) |
| RAM or CPU usage rises | Compare `memRss`, `memHeapUsed`, `cpu` and `uptime` under `system.adapter.ems-optimizer.0` with similar device activity and `History.Building`. [Benchmark and limitations](docs/release-0.17.0-alpha.371.md) · [Resource audit](docs/resource-audit-2026-12-27.md) |

### Recording and SQL

All IDs below are under `Debug.Shadow`. Check whether each count changes over time.

| Signal | Interpretation |
| --- | --- |
| `RecordQueueDepth` and `RecordJournalStatus.recorderQueue` | Records waiting for local storage. Check both record count and bytes. The queue holds up to 128 records or 8 MiB, whichever fills first. |
| `RecordJournalRecords` and `RecordJournalBytes` | Local files include records still needed to reconstruct a sequence, even after SQL confirmation. |
| `RecordSQLPending` and `RecordSQLConfirmed` | A small pending count can be normal between checks. If it keeps growing, compare `RecordWriterStatus` and `RecordReaderStatus`. A readback must match the session, sequence and SHA-256 of the original. |
| `RecordDropped` and `RecordWriteErrors` | An increase calls for checking coverage. One failed admission can increment both counters. Keep the affected period marked as incomplete. |

The optional SQL watchdog publishes `Diagnostics.SQLRestartRecommended` and `Diagnostics.SQLRestartRequest_JSON` (read-only) after a persistent 30-minute block. EMS never restarts or modifies another adapter instance. Recommendations expire after two minutes; they are not proof of storage. Restart the affected SQL adapter manually if necessary and allow EMS to independently verify the original records.

For a delay, compare the SQL callback time with the time spent finishing the local journal operation. A late callback can still confirm a stored original. Keep any unverified originals for recovery. [German troubleshooting guide](docs/de/README.md#aufzeichnung-und-sql-prüfen) · [Admin field reference](docs/admin-reference.de.md) · [Open work](https://github.com/fuchs-1978/ioBroker.ems-optimizer/issues/36)

### If the grid meter is unavailable

Unknown or stale measurements are not zero watts. The controller checks source validity and age and refuses unsafe allocations; do not extend timeouts or bypass phase/connection limits to clear a warning. A missing *forecast* is different from a missing *live meter*: ordinary surplus control may continue with valid measurements, but price-dependent authorisation needs a valid plan. Check the operating status and actual device feedback, then restore the configured source.

[Development and testing instructions](DEVELOPMENT.md)

## Support

Report bugs and feature requests through [GitHub Issues](https://github.com/fuchs-1978/ioBroker.ems-optimizer/issues). See [SUPPORT.md](SUPPORT.md) for bounded diagnostic reporting and contact details.


## Changelog

### 0.18.1 (2027-01-02)

- Correct write-only command button metadata for fresh objects and migrate existing objects, preserving stored values, state IDs, custom metadata and command handlers. [Release notes](docs/release-0.18.1.md).

### 0.18.0 (2027-01-02)

- Replace direct SQL adapter restarts with a read-only, time-limited restart recommendation. EMS never modifies foreign adapter instance objects.
- Align object metadata with ioBroker state roles while preserving IDs, values and user-specific custom settings; add English fallback names and a heater reachability indicator.
- Improve asynchronous error handling, logging, Admin translations, and user documentation.
- Optional, default-off, read-only building physics expert view. [Release notes](docs/release-0.18.0.md).

### 0.17.1 (2027-01-01)

- Upgrading from npm beta 17 adds passive room temperature forecasts, heating circuit diagnostics and an optional SQL recorder watchdog. Modbus heater control now accepts matching numeric write acknowledgements.
- Based on beta 33 with `@iobroker/adapter-core` 3.5.0 and `@iobroker/testing` 6.3.6. Device permissions and control defaults are unchanged from beta 33. [Upgrade notes](docs/release-0.17.1.md).

### 0.17.0-beta.33 (2026-12-30)

- Optional SQL recorder recovery watchdog (off by default): one restart of the bound, enabled dedicated MySQL/MariaDB SQL instance after 30 minutes of persistent unknown completion; six-hour cooldown, durable reservation, and unchanged independent storage proof. [Release notes](docs/release-0.17.0-beta.33.md).

### 0.17.0-beta.32 (2026-12-30)

- Optional separate observation of electric radiators and electric floor heating per room with passive temperature forecasts and documented PWM cycles. Existing hydronic learning and WPM remain isolated. [Release notes](docs/release-0.17.0-beta.32.md).

### 0.17.0-beta.31 (2026-12-30)

- Optional documented actuator PWM cycle per heating circuit, independent of the room PI controller, with dated passive comparison epochs. No control changes or assumed defaults. [Release notes](docs/release-0.17.0-beta.31.md).

### 0.17.0-beta.30 (2026-12-30)

- Dedicated **Heating circuits & rooms** Admin tab for shared circuit types, room mapping, documented parameters, learning, room history and diagnostics; WPM control remains on Heat pump. No native settings or control logic changed. [Release notes](docs/release-0.17.0-beta.30.md).

### 0.17.0-beta.29 (2026-12-30)

- Optional PI and heating curve settings with dated, separate observational records; no device writes, old learning remains intact. [Release notes](docs/release-0.17.0-beta.29.md).

### 0.17.0-beta.28 (2026-12-30)

- Passive room-temperature forecasts for unchanged and changed setpoints, with measured future forecast error against a constant-temperature baseline. No heating control. [Release notes](docs/release-0.17.0-beta.28.md).

### 0.17.0-beta.27 (2026-12-29)

- Recognize room setpoint changes and separate settling observations from steady-state room and circuit advice. Existing raw learning is preserved; older unqualified advice is kept as history only. [Release notes](docs/release-0.17.0-beta.27.md).

### 0.17.0-beta.26 (2026-12-28)

- Accept matching numeric acknowledgements for write-only Modbus heater registers so a successful stop can release reserved power after sustained zero readings on all three phases. Legacy null acknowledgements remain supported. Thanks to [@Schimi1983](https://github.com/Schimi1983) for the analysis, reproduction and proposed fix in [#624](https://github.com/fuchs-1978/ioBroker.ems-optimizer/issues/624). [Release notes](docs/release-0.17.0-beta.26.md).

### 0.17.0-beta.25 (2026-12-28)

- Show live totals of nominal room shares per heating circuit in simple and advanced Admin room tables, including unassigned/excess shares and unknown entries. No changes to configured shares or heating control. [Release notes](docs/release-0.17.0-beta.25.md).

### 0.17.0-beta.24 (2026-12-28)

- Optional appliance location selection from saved rooms; passive observation of electrical activity, possible residual heat, window contacts and indirect heating circuit activity. Separate bounded evidence and conservative advice gating; no actuator changes. [Release notes](docs/release-0.17.0-beta.24.md).

### 0.17.0-beta.23 (2026-12-27)

- Read-only room regulator and heating curve advice, optional circuit context, observation-only rooms, bounded comparison of manually changed settings. Learning also works without actual pump feedback; pump requests are indirect evidence, never measured flow. [Release notes](docs/release-0.17.0-beta.23.md).

### 0.17.0-beta.22 (2026-12-27)

- Normalize explicitly selected raw 0–255 heating requests to 0–100% before passive learning; preserve the percent default and invalidate incompatible aggregates. No actuator command changes. [Release notes](docs/release-0.17.0-beta.22.md).

### 0.17.0-beta.21 (2026-12-27)

- One row per room with two heating circuits and optional thermostat demand inputs; advanced mapping remains available. Independent read-only learning from existing heating, with bounded diagnostic aggregates and no actuator changes. [Release notes](docs/release-0.17.0-beta.21.md).

### 0.17.0-beta.20 (2026-12-27)

- Optional central physical rooms with multiple circuit assignments, nominal design shares and optional independent valve and heat-meter feedback. Radiator and floor heating have distinct model response times; passive measured and nominal isolated response learning stays separate. Existing WPM room selection and control permissions remain unchanged unless explicitly selected. [Configuration and limitations](docs/release-0.17.0-beta.20.md).

### 0.17.0-beta.19 (2026-12-27)

- Thermal strategy Admin controls and read-only learning/status display for the optional thermal shadow; legacy JSON remains effective until Admin settings are explicitly selected.
- Avoid repeated identical appliance chart updates (refresh every five minutes and immediately on changes). Reduce allocations and decimal formatting in the thermal scenario search. No change to actuator commands or recorder contracts. [Release notes and verification](docs/release-0.17.0-beta.19.md)

### 0.17.0-beta.18 (2026-12-27)

- Optional read-only thermal shadow with observed room response, measured COP, compressor run statistics and modulation scenarios on the unchanged site plan. No changes to actuator commands. [Release notes](docs/release-0.17.0-beta.18.md)

### 0.17.0-beta.17 (2026-12-27)

- Create missing intermediate folders/channels for existing and newly created EMS objects. Migrate appliance program JSON to `Devices.Programs.N.Status_JSON` and preserve `Devices.Programs.N.Announcement`, logical device IDs and stored run information. No charging/control parameters change. [Release notes](docs/release-0.17.0-beta.17.md)

### 0.17.0-beta.16 (2026-12-25)

- Report queued nonzero commands discarded by the shutdown guard as intentional cancellations, not failed stops. Zero commands and real transport failures retain their error reporting. [Release notes](docs/release-0.17.0-beta.16.md)

### 0.17.0-beta.15 (2026-12-25)

- Configure heating and cooling in one WPM room table per circuit. Individual room targets and upper limits constrain the shared shift. Preview room temperatures and the highest dew point before connecting the WPM. Existing cooling rows and single heating sensors retain their roles. [Release notes](docs/release-0.17.0-beta.15.md)

### 0.17.0-beta.14 (2026-12-24)

- Add optional PV cooling flow shifts for WPM floor circuits KK1–KK5. Each circuit checks paired room temperatures and humidity, measured flow and a local protection permit. Cooling stays off by default. [Release notes](docs/release-0.17.0-beta.14.md)

### 0.17.0-beta.13 (2026-12-24)

- Configure WPM heating circuits HK1 through HK5 independently, including tariff and PV shifts and preheating times. HK3–5 default to off. All circuits and hot water share a single heat pump power reservation. [Release notes](docs/release-0.17.0-beta.13.md)

### 0.17.0-beta.12 (2026-12-24)

- Preserve the ordinary preferred PV wallbox start countdown during short, verified battery/PV budget dips (15 s per interruption, 30 s total). Paused time is not credited; hard limits, source validation and current start power remain binding. [Release notes](docs/release-0.17.0-beta.12.md)

### 0.17.0-beta.11 (2026-12-23)

- Add a read-only joint energy plan comparison, battery GP settling and apparent AC/SoC efficiency learning, and a sampled decision timeline. Offer a separately selected validated adaptive Median/Lasso forecast with fixed 50/50 fallback; default control settings are unchanged. [Release notes](docs/release-0.17.0-beta.11.md)

### 0.17.0-beta.10 (2026-12-20)

- Recover active coordinated one-phase night minima within their cheap block when the combined forecast or a stage is lost; avoid a late phase change for a bounded, recoverable minimum-SoC remainder. [Release notes](docs/release-0.17.0-beta.10.md)

### 0.17.0-beta.9 (2026-12-19)

- Shape the long overnight vehicle duty around staggered short duties in whole amperes, using household and net-grid forecasts while preserving the cheap tariff and minimum SoC. [Release notes](docs/release-0.17.0-beta.9.md)

### 0.17.0-beta.8 (2026-12-19)

- Optimize the low-tariff site peak using the house, EV, heat and storage load plans; redistribute approved battery energy in the same tariff and support replay-proven live deferral. Publish the remaining NT load profile and 5% soft peak goal. [Release notes](docs/release-0.17.0-beta.8.md)

### 0.17.0-beta.7 (2026-12-19)

- Avoid immediate morning recharging after a single delayed whole-percent SoC rollback, and retain an independently tariff-funded running 1P minimum while a finishing peer releases its physical reservation. Hard limits and confirmation gates remain binding. [Release notes](docs/release-0.17.0-beta.7.md)

### 0.17.0-beta.6 (2026-12-19)

- Preserve confirmed wallbox phases during restart adoption and keep the shared handoff active until every retained output has completed or rejected adoption. Update the separately installed [phase follower to revision 3](docs/phase-follower-v3.md). [Release notes](docs/release-0.17.0-beta.6.md)

### 0.17.0-beta.5 (2026-12-19)

- Avoid unnecessary priority handoffs when a returning car and existing independently funded charging loads fit within the shared and electrical budgets. Keep all physical reservations and safety gates. [Release notes](docs/release-0.17.0-beta.5.md)

### 0.17.0-beta.4 (2026-12-18)

- Reduce recorder CPU work by reusing battery source configuration, skipping Debug echoes and copying journal details only for publication. Control behavior is unchanged. [Release notes](docs/release-0.17.0-beta.4.md)

### 0.17.0-beta.3 (2026-12-18)

- Give a manually preferred vehicle with a booked PV-only departure priority over flexible storage targets in live control and planning. Preserve minimum and recovery reserves, device safeguards and the existing grid permissions. [Release notes](docs/release-0.17.0-beta.3.md)

### 0.17.0-beta.2 (2026-12-16)

- Update the npm version badge, beta status and installation instructions. No changes to device control or planning logic. [Release notes](docs/release-0.17.0-beta.2.md)

### 0.17.0-beta.1

- First beta based on alpha.372. This release promotes the existing feature set and does not change control behavior. [Release notes](docs/release-0.17.0-beta.1.md)

### 0.17.0-alpha.372 (2026-12-15)

- Check a sudden drop in reported charge after completing a metered morning charge. A second reading, a break in metering or insufficient time to recharge ends the wait. The maximum wait is 20 minutes.

[Older changes](CHANGELOG_OLD.md)

## License

Copyright (c) 2026-2027 Carsten Reineke <ems-optimizer@proton.me>

[MIT License](LICENSE)

### Optional building physics (expert view)

Enable **Show building physics expert tab** in General to display **Building physics**. It is off by default. This supplements simple hydraulic room learning without changing the existing forecasts, learned history, thermostat settings, heating-curve advice or write releases. The current heating learning feature must be enabled.

Select rooms through their saved temperature sensor IDs. Enter verified floor areas, optional effective heat capacity, outdoor-facing wall/window/door/roof/exposed-floor areas and U-values, window orientations, and optional neighbor-to-neighbor heat conductance. Leave unknown values blank; the outdoor-only table excludes ground-contact surfaces. A connection is symmetric and must be entered only once. Mark the envelope complete only if the outdoor components and relevant room couplings are all recorded. Source notes allow original planning values to be distinguished from verified as-built data.

The read-only building diagnosis reports partial transmission (U × area, W/K; then W at the current measured temperature difference), exposure, neighbor temperature differences and known heat exchange. With explicitly complete data and an effective heat capacity, it also compares a theoretical passive temperature rate with similar observed no-request windows. This is a separate, provisional comparison: air exchange, solar gains, residual heat and actual delivered heat are not inferred. It cannot determine a design heating load or optimal PI parameters by itself. Disable the switch to hide the tab and stop this additional diagnosis without deleting its entries.
