# Changelog archive

Older release summaries for EMS Optimizer. See [README.md](README.md#changelog) for the current release.

## 0.17.0-beta.25 (2026-12-29)

- Live room heat-share totals per hydraulic circuit. [Release notes](docs/release-0.17.0-beta.25.md).

## 0.17.0-beta.24 (2026-12-28)

- Optional appliance room mapping and passive observations of window contacts, appliance heat and indirect heating. [Release notes](docs/release-0.17.0-beta.24.md).

## 0.17.0-alpha.371 (2026-12-12)

- Reduce queue memory, reuse unchanged diagnostic rows and refresh ordered history in place. Compress fitting SQL bundles once and skip repeat reads of files awaiting confirmation. Preserve the last daily summary when startup is interrupted. [Measurements and release notes](docs/release-0.17.0-alpha.371.md)

## 0.17.0-alpha.370 (2026-12-12)

- Preview and optionally adjust WPM comfort temperatures by tariff, measured PV surplus and room temperature. The redesigned heat pump tab shows the target, reason and readback for each circuit. [Release notes](docs/release-0.17.0-alpha.370.md)

## 0.17.0-alpha.369 (2026-12-11)

- Quarantine empty temporary recorder segments during startup. The journal keeps the filename and records that SQL delivery for the interrupted write is unknown. [Release notes](docs/release-0.17.0-alpha.369.md)

## 0.17.0-alpha.368 (2026-12-09)

- Smooth three overnight charges across low-load quarters and recalculate their remaining currents together after a significant SoC correction. [Release notes](docs/release-0.17.0-alpha.368.md)

## 0.17.0-alpha.367 (2026-12-08)

- Coordinate three morning charges on separate phases to smooth the load and keep a 15-minute reserve within the low tariff. [Release notes](docs/release-0.17.0-alpha.367.md)

## 0.17.0-alpha.366 (2026-12-08)

- End a completed morning grid charge when its next valid allocation has no further charging budget. Compare tariff windows to millisecond precision to avoid brief current spikes near the end of the cheap block. [Release notes](docs/release-0.17.0-alpha.366.md)

[Changes from Alpha 365 through earlier versions](CHANGELOG_OLD.md) · [Alpha 351](docs/release-0.17.0-alpha.351.md) · [Published versions](https://www.npmjs.com/package/iobroker.ems-optimizer?activeTab=versions)

## 0.17.0-alpha.365 (2026-12-07)

- Adjust overlapping morning charges on separate phases to reduce the modeled peak within the low tariff. [Release notes](docs/release-0.17.0-alpha.365.md)

## 0.17.0-alpha.364 (2026-12-06)

- Use the existing confirmed-zero return after a blocked live storage reversal with persistent opposite AC feedback and an expired feedback deadline. [Release notes](docs/release-0.17.0-alpha.364.md)

## 0.17.0-alpha.363 (2026-12-06)

- Use available phase capacity in the low-price window when several vehicles need their morning minimum. [Release notes](docs/release-0.17.0-alpha.363.md)

## 0.17.0-alpha.362 (2026-12-06)

- Schedule flexible morning charges in vehicle priority order within a shared low-price window when there is time for both vehicles and a reserve. [Release notes](docs/release-0.17.0-alpha.362.md)

## 0.17.0-alpha.361 (2026-12-04)

- Continue an unfinished departure charge while the vehicle remains plugged in. The booking keeps its existing grid permission. Reaching the target or unplugging ends the overdue charge. [Release notes](docs/release-0.17.0-alpha.361.md)

## 0.17.0-alpha.360 (2026-12-04)

- Use the smallest sufficient whole-amp step during a running morning charge. Use measured wallbox energy to pace the charge between rounded vehicle SoC reports. [Release notes](docs/release-0.17.0-alpha.360.md)

## 0.17.0-alpha.359 (2026-12-03)

- Stagger two flexible morning minimum charges within the same cheap tariff block when it lowers the forecast grid peak without changing energy or the deadline fallback. [Release notes](docs/release-0.17.0-alpha.359.md)

## 0.17.0-alpha.358 (2026-12-02)

- Reduce the number of subscribed forecast states and the memory needed for historical load profiles, recorder recovery and shadow previews. [Memory benchmarks and release notes](docs/release-0.17.0-alpha.358.md)

## 0.17.0-alpha.357 (2026-12-02)

- Use the full vehicle SoC for morning charging and keep the granted current through small changes in the remaining energy. Include a running appliance's reported remaining time and measured average power in the 48-hour forecast. [Release notes](docs/release-0.17.0-alpha.357.md)

## 0.17.0-alpha.356 (2026-12-01)

- After a one-amp PV charging reduction, require three grid readings over at least ten seconds before returning to the higher current. [Release notes](docs/release-0.17.0-alpha.356.md)

## 0.17.0-alpha.355 (2026-12-01)

- Keep estimating vehicle SoC from continuously metered charging energy when a delayed vehicle report predates the retained counter samples. [Release notes](docs/release-0.17.0-alpha.355.md)

## 0.17.0-alpha.354 (2026-11-30)

- Use local generation for scheduled EV grid charging first. Storage can absorb the surplus measured after the car draws power. [Release notes](docs/release-0.17.0-alpha.354.md)

## 0.17.0-alpha.353 (2026-11-30)

- Avoid a transient additional EV ramp reservation on a repeated same-current ACK during mandatory PV-rise qualification. [Release notes](docs/release-0.17.0-alpha.353.md)

## 0.17.0-alpha.352 (2026-11-30)

- Set up the grid meter and PV in one place and check all three readings in the EMS overview. [Release notes](docs/release-0.17.0-alpha.352.md)

## 0.17.0-alpha.351 (2026-11-30)

- Keep booked charging continuous across consecutive quarters with the same tariff. Rolling forecasts hold the confirmed current while later quarters still need it. [Release notes](docs/release-0.17.0-alpha.351.md)

## 0.17.0-alpha.350 (2026-11-29)

- Authorized tariff charging starts as soon as the wallbox is ready. A booked departure uses the lowest feasible peak current and spreads the energy across the cheap window in whole-amp steps. The configured start delay still applies to solar surplus. [Release notes](docs/release-0.17.0-alpha.350.md)

## 0.17.0-alpha.349 (2026-11-29)

- A stopped wallbox can start a booked departure charge on the three phases specified by its tariff plan. The EMS checks the remaining current on every house phase and waits for the charger to confirm the phase change. [Release notes](docs/release-0.17.0-alpha.349.md)

## 0.17.0-alpha.348 (2026-11-29)

- When the latest start for the daily minimum is reached, the forecast and wallbox calculate the current from the remaining energy and time. A reserve charge can continue at 6 A and catch up after a delay. [Release notes](docs/release-0.17.0-alpha.348.md)

## 0.17.0-alpha.347 (2026-11-29)

- Spread charging for the daily 06:00 minimum across the cheapest tariff window at the lowest feasible whole-amp current. The forecast and wallbox use the same current and adjust to the remaining charge. [Release notes](docs/release-0.17.0-alpha.347.md)

## 0.17.0-alpha.346 (2026-11-28)

- Pace dated EV charging with metered AC energy and spread equal-price purchases in the last feasible tariff window. An optional Modul 3 discharge block lets the battery hold its charge throughout the low tariff and buy forecast demand alongside a charging vehicle. [Release notes](docs/release-0.17.0-alpha.346.md)

## 0.17.0-alpha.345 (2026-11-28)

- Use the solar allocation before a booked departure and buy the remaining energy in the cheapest feasible quarters when that trip allows grid charging. [Release notes](docs/release-0.17.0-alpha.345.md)

## 0.17.0-alpha.344 (2026-11-27)

- Edit each vehicle’s immediate reserve in the dashboard. Schedule the minimum by 06:00 in cheaper tariff windows and set a separate SoC for a booked departure. [Release notes](docs/release-0.17.0-alpha.344.md)

## 0.17.0-alpha.343 (2026-11-27)

- Keep an established EV charging current through a SunEnergy telemetry outage while current grid measurements and phase limits permit it. [Release notes](docs/release-0.17.0-alpha.343.md)

## 0.17.0-alpha.342 (2026-11-27)

- Let the home battery absorb surplus PV during the wallbox start delay. The car starts when the meter confirms sufficient power. [Release notes](docs/release-0.17.0-alpha.342.md)

## 0.17.0-alpha.341 (2026-11-27)

- Keep a running EQV at 6 A through a forecast PV dip with up to 0.5 kWh of battery support per gap. [Release notes](docs/release-0.17.0-alpha.341.md)

## 0.17.0-alpha.340 (2026-11-27)

- Forecast battery charging from surplus PV left by the house and car after a daily charge target has been reached, including after a later discharge. [Release notes](docs/release-0.17.0-alpha.340.md)

## 0.17.0-alpha.339 (2026-11-26)

- Use less memory to aggregate dense SQL measurements, build multi-day history and record diagnostics. [Release notes](docs/release-0.17.0-alpha.339.md)

## 0.17.0-alpha.338 (2026-11-26)

- Set a one-off departure date, local time and optional charge target in the web dashboard. Allow grid charging to that target for the individual trip. [Release notes](docs/release-0.17.0-alpha.338.md)

## 0.17.0-alpha.337 (2026-11-26)

- When one car is charging to its minimum, qualify multi-amp PV current swings against 45 seconds of sustained surplus. [Release notes](docs/release-0.17.0-alpha.337.md)

## 0.17.0-alpha.336 (2026-11-26)

- With price charging off, schedule the departure minimum against a PV-independent grid slot. Give untimed cars priority up to their minimum and use surplus PV whenever available. [Release notes](docs/release-0.17.0-alpha.336.md)

## 0.17.0-alpha.335 (2026-11-25)

- Confirm appliance starts with retries after 15 and 30 minutes and an error after another five minutes. Persist confirmation state across restarts. [Release notes](docs/release-0.17.0-alpha.335.md)

## 0.17.0-alpha.334 (2026-11-25)

- Respect the thermal grid budget in each forecast quarter and when shifting hot-water heating. Plan residual PV charging after an intermediate SunEnergy target when the battery has spare capacity. [Release notes](docs/release-0.17.0-alpha.334.md)

## 0.17.0-alpha.333 (2026-11-25)

- Hold an established EV charging current through a gap in wallbox readings while the grid meter and operating limits permit it. [Release notes](docs/release-0.17.0-alpha.333.md)

## 0.17.0-alpha.332 (2026-11-25)

- Regulate a single SunEnergy head with up to ten seconds of clock lead using successive device readings and a fresh grid measurement. [Release notes](docs/release-0.17.0-alpha.332.md)

## 0.17.0-alpha.331 (2026-11-25)

- Limit departure grid charging to the vehicle minimum. Each wallbox can explicitly allow grid charging to the upper target. [Release notes](docs/release-0.17.0-alpha.331.md)

## 0.17.0-alpha.330 (2026-11-24)

- Keep surplus hot-water heating running when measured battery charging power dips. Reserve enough power for full storage charging and use the remaining measured surplus for domestic hot water. [Release notes](docs/release-0.17.0-alpha.330.md)

## 0.17.0-alpha.329 (2026-11-24)

- Use surplus power for domestic hot water when every car is unplugged and the battery is charging at its AC limit. Include the usable heat in the forecast. [Release notes](docs/release-0.17.0-alpha.329.md)

## 0.17.0-alpha.328 (2026-11-24)

- Keep a running PV charge at its minimum current when later export can replenish the home battery before the current stage ends. Use remaining export for whole-amp increases. [Release notes](docs/release-0.17.0-alpha.328.md)

## 0.17.0-alpha.327 (2026-11-23)

- Plan an earlier minimum-current EV start when later otherwise exported PV can fully replenish the displaced battery charge. Keep live qualification and protection unchanged. [Release notes](docs/release-0.17.0-alpha.327.md)

## 0.17.0-alpha.326 (2026-11-23)

- Hand an exclusive charging allocation to a below-minimum EV after confirmed shutdown of its peer. Show live start, minimum-run and stop countdowns in the dashboard. [Release notes](docs/release-0.17.0-alpha.326.md)

## 0.17.0-alpha.325 (2026-11-23)

- Keep a running PV charge at minimum current while measured surplus covers it. Give the home battery the remaining power. [Release notes](docs/release-0.17.0-alpha.325.md)

## 0.17.0-alpha.324 (2026-11-23)

- Raise a running EV by further whole-amp steps when the first pass leaves PV export at a full battery. Verify each step against live measurements and vehicle feedback. [Release notes](docs/release-0.17.0-alpha.324.md)

## 0.17.0-alpha.323 (2026-11-23)

- Add per-appliance ECharts JSON forecast data points. [Release notes](docs/release-0.17.0-alpha.323.md)

## 0.17.0-alpha.322 (2026-11-23)

- Reserve battery capacity for later PV surplus by raising current on a running EV. Use leftover PV at the battery power limit for active hot-water heating. [Release notes](docs/release-0.17.0-alpha.322.md)

## 0.17.0-alpha.321 (2026-11-23)

- Test the adapter across Linux, Windows and macOS. Prepare the npm package and document the current alpha test status. [Release notes](docs/release-0.17.0-alpha.321.md)

## 0.17.0-alpha.320 (2026-11-22)

- In the coordinated SunEnergy forecast, share otherwise exported PV with an eligible car in whole-amp steps; retain hard battery, thermal and connection reserves. [Release notes](docs/release-0.17.0-alpha.320.md)

## 0.17.0-alpha.319 (2026-11-22)

- Redistribute planned grid heat to a proven contiguous idle window when thermal, connection and battery reserves permit. [Release notes](docs/release-0.17.0-alpha.319.md)

## 0.17.0-alpha.318 (2026-11-22)

- Account for the remaining program load of directly started and scheduled household appliances in the house, battery, EV, hot-water and grid forecasts. [Release notes](docs/release-0.17.0-alpha.318.md)

## 0.17.0-alpha.317 (2026-11-22)

- Lower battery charge targets when the 48-hour plan covers the night and car departures. Use late PV for a monthly full charge. [Release notes](docs/release-0.17.0-alpha.317.md)

## 0.17.0-alpha.315 (2026-11-22)

- Keep an earned departure charging pause through gaps in the PV forecast. Recalculate the latest grid slot that can still deliver the minimum before departure. [Release notes](docs/release-0.17.0-alpha.315.md)

## 0.17.0-alpha.314 (2026-11-22)

- Resume normal battery dispatch after a GS conflict on the first fresh SunEnergy report confirming zero setpoint and AC power per head. Recheck current demand and limits before the next command. [Release notes](docs/release-0.17.0-alpha.314.md)

## 0.17.0-alpha.313 (2026-11-21)

- Move remaining planned hot-water grid imports to cheaper heater slots while retaining direct PV, the battery reserve and the existing connection limits. [Release notes](docs/release-0.17.0-alpha.313.md)

## 0.17.0-alpha.312 (2026-11-21)

- Select vehicle SoC by the measurement timestamp, retaining newer manual corrections and observations across delayed imports and restarts. Share that observation with price planning. [Release notes](docs/release-0.17.0-alpha.312.md)

## 0.17.0-alpha.311 (2026-11-21)

- Include already planned minimum-reserve grid heat in the bounded price-bridge reconciliation, retaining PV allocation, battery reserve and heater limits. [Release notes](docs/release-0.17.0-alpha.311.md)

## 0.17.0-alpha.310 (2026-11-21)

- Leave room for direct PV charging before departure when the finished plan also covers a zero-PV fallback. [Release notes](docs/release-0.17.0-alpha.310.md)

## 0.17.0-alpha.309 (2026-11-21)

- Settle the battery on the surplus left by a running PV wallbox when SunEnergy and grid readings arrive at different rates. Retain a confirmed one-amp vehicle increase when the meter covers the full step within the configured tolerance. [Release notes](docs/release-0.17.0-alpha.309.md)

## 0.17.0-alpha.308 (2026-11-21)

- Use the SunEnergy head’s measured reporting interval to recognize two minutes of near-maximum PV charging. The wallbox checks the available export before starting. [Release notes](docs/release-0.17.0-alpha.308.md)

## 0.17.0-alpha.307 (2026-11-21)

- Reduce cycling between adjacent departure charging currents. Increase immediately when required and release the higher step once the lower current supplies five extra minutes of headroom. [Release notes](docs/release-0.17.0-alpha.307.md)

## 0.17.0-alpha.306 (2026-11-21)

- Reserve the charging power needed to reach the vehicle minimum SoC by departure, including parallel charging without PV. Recheck the reservation at the wallbox output. [Release notes](docs/release-0.17.0-alpha.306.md)

## 0.17.0-alpha.305 (2026-11-20)

- Reconcile planned hot-water grid heat during a forecast battery reserve only if the reserve charge trajectory and deadline capacity remain unchanged. [Release notes](docs/release-0.17.0-alpha.305.md)

## 0.17.0-alpha.304 (2026-11-19)

- Reduce peak memory when formatting diagnostic reports and verifying SQL history packets. [Release notes](docs/release-0.17.0-alpha.304.md)

## 0.17.0-alpha.303 (2026-11-19)

- Reconcile planned hot-water grid heat with the finished PV allocation, moving existing heat to cheaper slots without changing battery or vehicle energy. [Release notes](docs/release-0.17.0-alpha.303.md)

## 0.17.0-alpha.302 (2026-11-19)

- Continue single-head SunEnergy regulation up to 100 W when the device clock leads and original measurements keep advancing. [Release notes](docs/release-0.17.0-alpha.302.md)

## 0.17.0-alpha.301 (2026-11-18)

- Fixed start windows from remote release and appliance forecast curves. [Release notes](docs/release-0.17.0-alpha.301.md)

## 0.17.0-alpha.300 (2026-11-18)

- Read the current quarter-hour directly from regular plans, reuse data point field names and daily calendar results, and reuse the compressed SQL payload when publishing a batch. [Release notes](docs/release-0.17.0-alpha.300.md)

## 0.17.0-alpha.299 (2026-11-18)

- Schedule a newly selected program with the average measured load profile of the same appliance. After its first fully metered run, use the program’s own profile for subsequent starts. [Release notes](docs/release-0.17.0-alpha.299.md)

## 0.17.0-alpha.298 (2026-11-17)

- Coordinate every released appliance against running and already planned program loads. Recalculate waiting starts on each forecast and verify the forecast and device feedback immediately before dispatch. [Release notes](docs/release-0.17.0-alpha.298.md)

## 0.17.0-alpha.297 (2026-11-17)

- Passively learn household appliance grid phases from repeated measured on/off changes. Persist per-meter evidence and display the phase and rejection reasons in Admin. Includes the battery and wallbox phase tests from alpha.296. [Release notes](docs/release-0.17.0-alpha.297.md)

## 0.17.0-alpha.296 (2026-11-17)

- Configure the grid phase of each SunEnergy head. Test all three heads and wallboxes from Admin and save a clearly detected phase after confirmed electrical return. [Release notes](docs/release-0.17.0-alpha.296.md)

## 0.17.0-alpha.295 (2026-11-17)

- Optionally reserve stored energy for the next configured high tariff period. At equal prices, the plan assigns scarce energy to quarters with higher expected household demand after PV. [Release notes](docs/release-0.17.0-alpha.295.md)

## 0.17.0-alpha.294 (2026-11-17)

- Select the appliance power meter’s unit in Admin. Readings in W, mW or kW are converted to watts for program learning. [Power units](https://github.com/fuchs-1978/ioBroker.ems-optimizer/pull/465) · [SI symbols](https://github.com/fuchs-1978/ioBroker.ems-optimizer/pull/466)

## 0.17.0-alpha.293 (2026-11-16)

- Add an optional 50/50 Median and Lasso load forecast for planning. Each slot falls back to Median when the saved forecast pair is unavailable. [Release notes](docs/release-0.17.0-alpha.293.md)

## 0.17.0-alpha.292 (2026-11-16)

- Use free PV up to the battery charge limit when restoring the 20% reserve. When grid charging is authorized, buy only the power needed to reach a total of 1,000 W. [Release notes](docs/release-0.17.0-alpha.292.md)

## 0.17.0-alpha.291

- Publish appliance start and savings announcements.

## 0.17.0-alpha.290

- Learn household appliance profiles by selected program.

## 0.17.0-alpha.289

- Optional appliance program scheduling

## 0.17.0-alpha.288 (2026-11-16)

- Prioritize minimum-SoC charging on all wallboxes. Protect the storage reserve during forecast periods longer than six hours below 20%, with price-aware recovery within the available grid budget. [Release notes](docs/release-0.17.0-alpha.288.md)

## 0.17.0-alpha.287

- Drive device temperature bounds from central EMS power and price data.

## 0.17.0-alpha.286

- Add configurable temperature setpoint optimization for household devices.

## 0.17.0-alpha.285 (2026-11-15)

- Use one SunEnergy head at low combined power and rotate new starts among similarly charged heads. The Admin defaults are 500 W and a five-percentage-point SoC band. [Release notes](docs/release-0.17.0-alpha.285.md)

## 0.17.0-alpha.284 (2026-11-15)

- Spread forecast hot-water demand across a recurring cheap overnight tariff block while preserving the modeled heat reserve. [Release notes](docs/release-0.17.0-alpha.284.md)

## 0.17.0-alpha.283 (2026-11-15)

- Replan a queued battery direction change when the current grid measurement no longer calls for it. Keep observing the last issued setpoint while it fits the current protection limits. [Release notes](docs/release-0.17.0-alpha.283.md)

## 0.17.0-alpha.282 (2026-11-15)

- Start single-phase WB1 charging at 6 A from at least 800 W of measured daytime surplus, with up to 600 W from a nearly full SunEnergy store. Use later surplus for storage charging. [Release notes](docs/release-0.17.0-alpha.282.md)

## 0.17.0-alpha.281 (2026-11-15)

- Roll back battery setpoints rejected before dispatch. The controller replans from the last issued setpoint or confirmed idle state. [Release notes](docs/release-0.17.0-alpha.281.md)

## 0.17.0-alpha.280 (2026-11-15)

- Use fresh GS echoes to count consecutive unacknowledged single-head setpoints. GP continues to verify electrical response and reserved power. [Release notes](docs/release-0.17.0-alpha.280.md)

## 0.17.0-alpha.279 (2026-11-15)

- After two minutes of measured near-limit charging at a single SunEnergy head, use real PV export to qualify a wallbox start and let the battery absorb the remaining surplus. [Release notes](docs/release-0.17.0-alpha.279.md)

## 0.17.0-alpha.278 (2026-11-15)

- Continue sending valid single-head setpoints during pending feedback. Ten consecutive independent head readings without a matching response trigger a stop. [Release notes](docs/release-0.17.0-alpha.278.md)

## 0.17.0-alpha.277 (2026-11-15)

- A fresh SunEnergy echo of a direct direction change ends the short switching wait once AC power has left the old direction. Normal AC feedback handling takes over. [Release notes](docs/release-0.17.0-alpha.277.md)

## 0.17.0-alpha.276 (2026-11-15)

- Reduce single-head SunEnergy charging without waiting for the previous setpoint echo and switch directly in either direction when the meter supports the opposite demand. [Release notes](docs/release-0.17.0-alpha.276.md)

## 0.17.0-alpha.275 (2026-11-15)

- A single battery head switches directly from charging to household discharge when the meter shows enough residual import. [Release notes](docs/release-0.17.0-alpha.275.md)

## 0.17.0-alpha.274 (2026-11-15)

- Subtract small grid imports from the active battery charge setpoint. A result at the configured minimum still charges. [Release notes](docs/release-0.17.0-alpha.274.md)

## 0.17.0-alpha.273 (2026-11-14)

- Keep live battery control active for leftover grid export after a scheduled charge stage is complete. A charge request at the configured deadband is eligible. [Release notes](docs/release-0.17.0-alpha.273.md)

## 0.17.0-alpha.272 (2026-11-14)

- Apply the next single-head SunEnergy household discharge command directly while device feedback is pending. [Release notes](docs/release-0.17.0-alpha.272.md)

## 0.17.0-alpha.271 (2026-11-14)

- Keep a verified SunEnergy household discharge reduction active while awaiting the next SMA reading. Hold adjustments within the deadband when the meter and inverter report at different times. [Release notes](docs/release-0.17.0-alpha.271.md)

## 0.17.0-alpha.270 (2026-11-14)

- Use measured AC power for single-head household discharge within a 100 W tracking tolerance and stop on ten consecutive fresh mismatched pairs. [Release notes](docs/release-0.17.0-alpha.270.md)

## 0.17.0-alpha.269 (2026-11-14)

- Assess an in-flight household discharge reduction against measured load before interrupting SunEnergy output. [Release notes](docs/release-0.17.0-alpha.269.md)

## 0.17.0-alpha.268 (2026-11-14)

- Keep SunEnergy household discharge active through small load corrections while the matching inverter or grid feedback is pending. [Release notes](docs/release-0.17.0-alpha.268.md)

## 0.17.0-alpha.267 (2026-11-14)

- Supplement the Mii's 6 A charge with up to 500 W from the battery during the day, then restore the battery with measured surplus after the vehicle stops. [Release notes](docs/release-0.17.0-alpha.267.md)

## 0.17.0-alpha.266 (2026-11-14)

- Pause optional vehicle charging at the scheduled handover if the battery can absorb PV and the remaining measured surplus cannot sustain the wallbox minimum. [Release notes](docs/release-0.17.0-alpha.266.md)

## 0.17.0-alpha.265 (2026-11-14)

- Apply the existing go-e zero-power tolerance to the shared consumption and phase budgets so a small signed reading during startup keeps the charging allocation valid. [Release notes](docs/release-0.17.0-alpha.265.md)

## 0.17.0-alpha.264 (2026-11-14)

- Reduce the current of a running single-phase wallbox after a measured 1 A PV step rolls back, when fresh go-e feedback and electrical measurements agree. [Release notes](docs/release-0.17.0-alpha.264.md)

## 0.17.0-alpha.263 (2026-11-14)

- Let SunEnergy reduce grid import while an active solar wallbox reduces current or its stop delay runs, down to a 70% battery reserve. [Release notes](docs/release-0.17.0-alpha.263.md)

## 0.17.0-alpha.262 (2026-11-14)

- Pause PV battery charging at the measured SoC target and make surplus available to the wallboxes until a higher target is due. [Release notes](docs/release-0.17.0-alpha.262.md)

## 0.17.0-alpha.261 (2026-11-14)

- Apply battery SoC targets and wallbox handoff to the 48-hour plan. Configure monthly PV forecast factors per area. [Release notes](docs/release-0.17.0-alpha.261.md)

## 0.17.0-alpha.260 (2026-11-14)

- Reuse measured SunEnergy charging and grid power to qualify a wallbox start. Give battery and EV charging priority over optional PV heating. [Release notes](docs/release-0.17.0-alpha.260.md)

## 0.17.0-alpha.259 (2026-11-14)

- Suppress verified SunEnergy discharge trims within the grid deadband, and follow measured AC power at a single head's discharge ceiling. Share PV with a wallbox sooner under the SoC-based priority rule. [Release notes](docs/release-0.17.0-alpha.259.md)

## 0.17.0-alpha.258 (2026-11-14)

- Record SunEnergy setpoint echo and measured AC response delays per head, with original device and ioBroker timestamps. [Release notes](docs/release-0.17.0-alpha.258.md)

## 0.17.0-alpha.257 (2026-11-13)

- Resume SunEnergy regulation after an attributable delayed response and confirmed AC standstill. Renew an ineffective small charge in single-head PV observation mode when measured surplus rises. [Release notes](docs/release-0.17.0-alpha.257.md)

## 0.17.0-alpha.256 (2026-11-13)

- Handle staggered SunEnergy household discharge feedback and recalculate corrections superseded before dispatch. [Release notes](docs/release-0.17.0-alpha.256.md)

## 0.17.0-alpha.255 (2026-11-13)

- Reduce acknowledged SunEnergy household discharge through brief export when measured demand still supports a lower output. [Release notes](docs/release-0.17.0-alpha.255.md)

## 0.17.0-alpha.254 (2026-11-13)

- Hold acknowledged SunEnergy discharge at its ceiling when AC power falls slightly short. [Release notes](docs/release-0.17.0-alpha.254.md)

## 0.17.0-alpha.253 (2026-11-13)

- Restore the SunEnergy reserve at up to 1,000 W when SoC drops below the effective minimum. [Release notes](docs/release-0.17.0-alpha.253.md)

## 0.17.0-alpha.252 (2026-11-13)

- Optionally use CHP surplus and a battery SoC band to charge the Mii at night. [Release notes](docs/release-0.17.0-alpha.252.md)

## 0.17.0-alpha.251 (2026-11-13)

- Resume a SunEnergy direction change after a driver-confirmed zero command and measured AC rundown to standstill. [Release notes](docs/release-0.17.0-alpha.251.md)

## 0.17.0-alpha.250 (2026-11-13)

- Reduce an acknowledged SunEnergy household discharge while AC power is still settling. [Release notes](docs/release-0.17.0-alpha.250.md)

## 0.17.0-alpha.249 (2026-11-13)

- Reduce an acknowledged SunEnergy discharge while buffering a wallbox, even while AC power is still settling. [Release notes](docs/release-0.17.0-alpha.249.md)

## 0.17.0-alpha.248 (2026-11-13)

- Release stale SunEnergy commands automatically after a successful zero write and sustained fresh zero feedback. [Release notes](docs/release-0.17.0-alpha.248.md)

## 0.17.0-alpha.247 (2026-11-13)

- Let SunEnergy bridge a PV shortfall during an active wallbox stop delay while the timer continues to use the PV-only budget. [Release notes](docs/release-0.17.0-alpha.247.md)

## 0.17.0-alpha.246 (2026-11-13)

- Preserve confirmed SunEnergy charging or discharging during a routine restart when the current configuration and device feedback allow takeover. [Release notes](docs/release-0.17.0-alpha.246.md)

## 0.17.0-alpha.245 (2026-11-13)

- Give an outstanding SunEnergy discharge time to confirm before applying a reduced target or stopping during a restart. [Release notes](docs/release-0.17.0-alpha.245.md)

## 0.17.0-alpha.244 (2026-11-13)

- Automatically return a stopped SunEnergy discharge when the device echoes the previous command and subsequently confirms zero. [Release notes](docs/release-0.17.0-alpha.244.md)

## 0.17.0-alpha.243 (2026-11-13)

- Correct the SunEnergy charge against the measured grid error after confirmed feedback in observation mode. [Release notes](docs/release-0.17.0-alpha.243.md)

## 0.17.0-alpha.242 (2026-11-13)

- Give pending SunEnergy feedback up to 2.5 seconds before issuing the stop during a normal restart. [Release notes](docs/release-0.17.0-alpha.242.md)

## 0.17.0-alpha.241 (2026-11-13)

- Hold the issued charging step while waiting for feedback and retain SunEnergy setpoint confirmation across restart. [Release notes](docs/release-0.17.0-alpha.241.md)

## 0.17.0-alpha.240 (2026-11-13)

- Automatically resume SunEnergy control after a verified zero response when the persisted output has no unresolved command. [Release notes](docs/release-0.17.0-alpha.240.md)

## 0.17.0-alpha.239 (2026-11-13)

- In SunEnergy observation mode, use the configured charging step above the learned limit when the previous command is confirmed and fresh grid export covers the increase. [Release notes](docs/release-0.17.0-alpha.239.md)

## 0.17.0-alpha.238 (2026-11-13)

- In SunEnergy observation mode, a drop in grid export is logged while an outstanding charging request is held. [Release notes](docs/release-0.17.0-alpha.238.md)

## 0.17.0-alpha.237 (2026-11-13)

- Add optional warning-only observation of pending SunEnergy PV charge feedback with verified export and protection limits. [Release notes](docs/release-0.17.0-alpha.237.md)

## 0.17.0-alpha.236 (2026-11-13)

- Allow a brief wait for the SunEnergy charge-start echo when PV surplus drops. [Release notes](docs/release-0.17.0-alpha.236.md)

## 0.17.0-alpha.235 (2026-11-13)

- Reduce single-head SunEnergy PV charging once the previous setpoint is echoed, even if measured power still lags. Ramp up from measured charging power and retain the prior reservation through confirmation. [Release notes](docs/release-0.17.0-alpha.235.md)

## 0.17.0-alpha.234 (2026-11-13)

- Preserve the learned SunEnergy charging ceiling when PV surplus temporarily falls, so a recovery can use the previously confirmed charging range. [Release notes](docs/release-0.17.0-alpha.234.md)

## 0.17.0-alpha.233 (2026-11-13)

- Release the SunEnergy reservation for a command canceled before dispatch after a fresh zero confirmation. [Release notes](docs/release-0.17.0-alpha.233.md)

## 0.17.0-alpha.232 (2026-11-13)

- For a single SunEnergy head with an echoed PV charging setpoint and stable lower measured power, reduce the setpoint and hold the previous power reservation until the reduction is confirmed. Probe again in steps of up to 50 W after 60 seconds when PV surplus allows. [Release notes](docs/release-0.17.0-alpha.232.md)

## 0.17.0-alpha.231 (2026-11-13)

- Allow a PV charge target drop of up to 200 W while a single SunEnergy head is already charging and its command is still being confirmed. The existing electrical limits and feedback deadline still apply. [Release notes](docs/release-0.17.0-alpha.231.md)

## 0.17.0-alpha.230 (2026-11-13)

- For a single SunEnergy head, wait for outstanding charging feedback when the PV target drops within the existing power tolerance and all limits still allow the previous request. [Release notes](docs/release-0.17.0-alpha.230.md)

## 0.17.0-alpha.229 (2026-11-13)

- Recover a blocked SunEnergy head by disabling only battery control and confirming that each head is stopped and the old command cannot execute. Other EMS outputs can remain enabled. [Release notes](docs/release-0.17.0-alpha.229.md)

## 0.17.0-alpha.228 (2026-11-12)

- Include a running wallbox's stop-delay draw in the shared budget when PV and electrical limits cover it alongside the other targets. Another vehicle can then use the available PV surplus during the delay. [Release notes](docs/release-0.17.0-alpha.228.md)

## 0.17.0-alpha.227 (2026-11-11)

- Apply the configured Mii/e-Up SoC current steps in parallel charging when grid capacity remains after the other vehicles' minimum currents. [Release notes](docs/release-0.17.0-alpha.227.md)

## 0.17.0-alpha.226 (2026-11-10)

- Log a minimum-SoC stop as information. Log confirmation after the wallbox acknowledges OFF and fresh measurements confirm that charging has stopped. Warn if either confirmation misses its deadline. [Release notes](docs/release-0.17.0-alpha.226.md)

## 0.17.0-alpha.225 (2026-11-09)

- Keep validated history available on successive restarts when the rolling SQL window drops the oldest part of an empty interval. [Release notes](docs/release-0.17.0-alpha.225.md)

## 0.17.0-alpha.224 (2026-11-09)

- Count metered energy toward the minimum SoC, replan explicit departure changes within the active plug session, and allocate shared price windows to earlier departures first unless a vehicle has explicit priority. [Release notes](docs/release-0.17.0-alpha.224.md)

## 0.17.0-alpha.223 (2026-11-09)

- Spread forecast hot-water heating across an equal-price block before a tariff increase when no later supply window is visible. The forecast still checks the tank reserve, available capacity and heater power. [Release notes](docs/release-0.17.0-alpha.223.md)

## 0.17.0-alpha.222 (2026-11-09)

- Optional vehicle readiness planning keeps an immediate mobility reserve and schedules the minimum SoC by departure using total energy prices. Disabled by default for every vehicle. [Release notes](docs/release-0.17.0-alpha.222.md)

## 0.17.0-alpha.221 (2026-11-09)

- Remember a manual vehicle SoC correction entered while unplugged for the next connection within 30 minutes. The value applies to the first charging decision. Energy tracking begins with the new session's first fresh meter reading. [Release notes](docs/release-0.17.0-alpha.221.md)

## 0.17.0-alpha.220 (2026-11-09)

- Optional battery coordination uses the live SoC and the battery target in the current plan. Above the target, the battery can support half of the running wallbox's next current step, with separate limits for single- and three-phase charging. In the battery-first band, surplus above the battery charge ceiling can start the preferred wallbox at its minimum, while retaining at least half of that ceiling for storage. The battery then gets priority up to its full charge power before the wallbox increases its current.

## 0.17.0-alpha.219 (2026-11-08)

- Compare recorder source settings directly and reuse mapped IDs for unindexed source lookup. Changed device IDs, meter units and command observations are picked up on the next notification. [Verification and live measurements](docs/release-0.17.0-alpha.219.md)

## 0.17.0-alpha.218 (2026-11-08)

- Reuse recorder data point mappings and pick up configuration changes on the next notification.

## 0.17.0-alpha.217 (2026-11-08)

- Apply recording rules directly to indexed sources and retain the fallback lookup for other notifications.

## 0.17.0-alpha.216 (2026-11-08)

- Reuse the recorder source index across state notifications and rebuild it immediately when source assignments change.

## 0.17.0-alpha.215 (2026-11-08)

- Build full recorder snapshots only for recorded frames. Command and protection events and raw observations keep their existing capture rules.

## 0.17.0-alpha.214 (2026-11-08)

- Reuse measured UTF-8 sample sizes in routine and pre-event recorder batches. Samples, batch limits and electrical control logic are unchanged.

## 0.17.0-alpha.213 (2026-11-08)

- Restore validated SQL quarter-hours after a restart, avoid unchanged wallbox display writes, and reuse decoded schedules. [Release notes](docs/release-0.17.0-alpha.213.md).

## 0.17.0-alpha.212 (2026-11-08)

- Add independent emergency grid heating for both heating rods. [Release notes](docs/release-0.17.0-alpha.212.md).

## 0.17.0-alpha.211 (2026-11-08)

- When the manually preferred vehicle is unplugged, rank replacement vehicles by the gap to their target charge level and keep the active choice until charging stops. [Release notes](docs/release-0.17.0-alpha.211.md).

## 0.17.0-alpha.210 (2026-11-08)

- Publish numeric timestamps for eCharts forecast and schedule updates. [Release notes](docs/release-0.17.0-alpha.210.md).

## 0.17.0-alpha.209 (2026-11-07)

- Freeze a separate Lasso forecast when a single missing quarter-hour can be interpolated between its neighbors. [Scoring and limits](docs/release-0.17.0-alpha.209.md).

## 0.17.0-alpha.208 (2026-11-07)

- Prefer valid Open-Meteo quarter-hour weather and PV values for the first four hours of the plan. Archive the available quarter-hour weather series alongside the hourly series. [Sources and coverage](docs/release-0.17.0-alpha.208.md).

## 0.17.0-alpha.207 (2026-11-06)

- Spread the combined forecast hot-water reserve for the next PV supply and the dearer tariff block when the modeled reserve, heater power and storage limits permit. [Scope and model assumptions](docs/release-0.17.0-alpha.207.md).

## 0.17.0-alpha.206 (2026-11-05)

- Spread forecast hot-water heating within the equal-price night block before a tariff rise when the thermal reserve and heater limits permit. [Scope and model assumptions](docs/release-0.17.0-alpha.206.md).

## 0.17.0-alpha.205 (2026-11-05)

- Take back control once after a physically confirmed one-amp rollback in an active single-phase charge, subject to the current budget and fresh acknowledgements. [Policy and limits](docs/release-0.17.0-alpha.205.md).

## 0.17.0-alpha.204 (2026-11-05)

- Accept one early lower arrival report after an observed unplug when the current estimate still starts from the pre-trip value. Continue counting at the first aligned charge-counter sample. [Policy and limits](docs/release-0.17.0-alpha.204.md).

## 0.17.0-alpha.203 (2026-11-05)

- Spread necessary hot-water heating at constant power across a contiguous equal-price window ahead of a cheaper tariff. The forecast retains the minimum reserve, heater and storage limits, and priority for acute demand.
- Resume vehicle SoC estimation from the latest app value and new measured charge after reconnect. Flag app reports that disagree with the estimate when their measurement time is unknown.

## 0.17.0-alpha.202 (2026-11-04)

- (fuchs-1978) Build the required hot-water reserve before a dearer price block using the latest feasible cheaper slots. Account for bounded future PV, heater power, storage capacity and partial slots; preserve live permissions. [Method and limits](docs/release-0.17.0-alpha.202.md).

## 0.17.0-alpha.201 (2026-11-04)

- (fuchs-1978) Share usable mandatory hot-water power with a confirmed preferred 1P minimum; enforce explicit current reduction. Retain a bounded thermal-pause qualification for the same charge with 15 seconds of fresh budget evidence and all physical safety gates. [Policy and limits](docs/release-0.17.0-alpha.201.md).

## 0.17.0-alpha.200 (2026-11-04)

- (fuchs-1978) Build quarter-hour power histories from time-weighted raw values instead of sample-count means. Keep missing/invalid intervals unknown, bound dense SQL queries, and preserve issued forecasts while correcting training and actual evaluation. [Method and limits](docs/release-0.17.0-alpha.200.md).

## 0.17.0-alpha.199 (2026-11-04)

- (fuchs-1978) Let the optional EHZ use the reserved countdown budget of additional waiting vehicles. Preserve physical heater reservations until measured reduction permits starting. Keep a running mandatory 3P charge when its electrical minimum is funded; apply the configured reserve only to stopped starts. [Details and limits](docs/release-0.17.0-alpha.199.md).

## 0.17.0-alpha.198 (2026-11-04)

- (fuchs-1978) Continue measured live vehicle/heater distribution when the plan is missing or stale, retaining all source and electrical protections. Re-read provisional empty history days and retry incomplete profiles after SQL recovery. Forecast-based price permissions remain disabled in fallback. [Details and limits](docs/release-0.17.0-alpha.198.md).

## 0.17.0-alpha.197 (2026-11-03)

- (fuchs-1978) Discard calculated SoC and manual correction on confirmed unplug; retain cloud authority across reconnects and restarts until a new manual basis is supplied. Recover old blocked-session ledgers without retaining a stale full-charge estimate. [Details and limits](docs/release-0.17.0-alpha.197.md).

## 0.17.0-alpha.196 (2026-11-03)

- (fuchs-1978) Attribute passive current-response diagnostics to the sent target instead of the previous ACK; distinguish superseded commands from pending evidence. Keep charging control and timing unchanged. [Details and limits](docs/release-0.17.0-alpha.196.md).

## 0.17.0-alpha.195 (2026-11-03)

- (fuchs-1978) Redistribute PV budget during sustained vehicle uptake limits using a confirmed lower current command, while retaining nominal reservations until ACK. Preserve measured SoC progress against delayed lower cloud reports and observed charge/Finish transitions. [Details and limits](docs/release-0.17.0-alpha.195.md).

## 0.17.0-alpha.194 (2026-11-03)

- (fuchs-1978) Recognize charger Finish after ten seconds of confirmed electrical quiet, yield to the next vehicle after confirmed OFF, and show a possible-full-charge warning without changing SoC. Keep witnessed handoff and all electrical and budget guards. [Details and limits](docs/release-0.17.0-alpha.194.md).

## 0.17.0-alpha.193 (2026-11-03)

- (fuchs-1978) Allow one bounded measured PV ampere retry after sustained export can fund the step plus 50 W. Coordinate allocator and output using an expiring command-bound nomination; retain the two-attempt limit and all electrical and hard capacity checks. [Details and limits](docs/release-0.17.0-alpha.193.md).

## 0.17.0-alpha.192 (2026-11-03)

- (fuchs-1978) Follow observed wallbox stops across bounded delayed OFF and electrical confirmations. Add common-slot 7/14-calendar-day forecast errors and complete-day energy comparisons; charging control is unchanged. [Details and limits](docs/release-0.17.0-alpha.192.md).

## 0.17.0-alpha.191 (2026-11-02)

- (fuchs-1978) Show active vehicle SoC plausibility warnings in the overview, attention, device and live diagnostics; mark affected SoC estimates as uncertain without changing charging control or the calculation. [Details and limits](docs/release-0.17.0-alpha.191.md).

## 0.17.0-alpha.190 (2026-11-02)

- (fuchs-1978) Recognize SQL host blocks and connect timeouts/refusals, pause recorder traffic with bounded retries, and retain canonical query failure codes and clear diagnostics. Keep pure read timeouts independent of publication and require exact storage proof for recovery. [Recovery policy](docs/release-0.17.0-alpha.190.md).

## 0.17.0-alpha.189 (2026-11-02)

- (fuchs-1978) Transfer a witnessed running charge to the manually preferred vehicle without a repeated start delay or reserve; retain the bounded qualification through short PV dips while preserving confirmed stop, minimum power and safety gates. [Policy and limits](docs/release-0.17.0-alpha.189.md).

## 0.17.0-alpha.188 (2026-11-02)

- (fuchs-1978) Separate bounded recorder publication from SQL verification timeouts with independent writer/reader diagnostics and backoffs. Retain unconfirmed local originals without age expiry; only exact SQL proof permits cleanup. [Diagnosis and limits](docs/release-0.17.0-alpha.188.md).

## 0.17.0-alpha.187 (2026-11-01)

- (fuchs-1978) Avoid overlapping identical heater refreshes during a bounded pending Modbus reset; retain fixed-one-phase charging minima without optional phase-mode feedback; exclude verified external battery discharge from legacy surplus budgets. [Details and limits](docs/release-0.17.0-alpha.187.md).

## 0.17.0-alpha.186 (2026-11-01)

- (fuchs-1978) Preserve metered SoC progress across unchanged cloud publications; hold witnessed follow-up charging through link loss before the ACK deadline. Bound MariaDB recorder history statements and allow paced recovery after transient database activity. [Details and recovery](docs/release-0.17.0-alpha.186.md).

## 0.17.0-alpha.185 (2026-11-01)

- (fuchs-1978) Fix false feedback faults while confirmed OFF waits for start budget. Resume a proven charging episode after cleared device error 5 without a repeated start delay, retaining fresh electrical, budget and safety checks. [Details](docs/release-0.17.0-alpha.185.md).

## 0.17.0-alpha.184 (2026-11-01)

- (fuchs-1978) Fix optional-follower budget cycling when a preferred fixed-one-phase car waits for its start budget without phase-mode feedback. Preserve electrical reservations and safety limits. [Details](docs/release-0.17.0-alpha.184.md).

## 0.17.0-alpha.183 (2026-11-01)

- (fuchs-1978) Allow a witnessed preferred-car replug to prepare one bounded handoff without repeating the start delay; retain electrical stop and budget proofs. [Policy](docs/release-0.17.0-alpha.183.md).

## 0.17.0-alpha.182 (2026-10-31)

- (fuchs-1978) Estimate missing spring clock-hour Lasso lags from both measured neighboring hours, with explicit estimate markers. Never fill measured gaps or actuals. [Policy](docs/release-0.17.0-alpha.182.md).

## 0.17.0-alpha.181 (2026-10-31)

- (fuchs-1978) Retain DST-day measurements for calendar lags; average both recorded fall-back intervals without filling gaps. [Policy and limits](docs/release-0.17.0-alpha.181.md).

## 0.17.0-alpha.180 (2026-10-31)

- (fuchs-1978) Extend retention of mapped original room-temperature SQL histories without copying samples or changing other recording options. [Setup and limits](docs/release-0.17.0-alpha.180.md).

## 0.17.0-alpha.179 (2026-10-31)

- (fuchs-1978) Add passive fixed 50/50 and Lasso-energy/Median-shape ensemble forecasts, persisted before delivery and scored against the same measured slots. Existing predictions remain unchanged. [Details](docs/release-0.17.0-alpha.179.md).

## 0.17.0-alpha.178 (2026-10-30)

- (fuchs-1978) Archive available Meteo forecast vintages and current estimates in SQL for future load-learning comparisons, preserving capture/target/source times, units and unknowns. Production control is unchanged. [Setup](docs/release-0.17.0-alpha.178.md).

## 0.17.0-alpha.177 (2026-10-30)

- (fuchs-1978) Align SQL temperature interval-center averages with cleaned load quarter-hours for Lasso training; ignore synthetic boundary anchors and preserve unknown/conflict guards. [Details](docs/release-0.17.0-alpha.177.md).

## 0.17.0-alpha.176 (2026-10-30)

- (fuchs-1978) Add an opt-in day-ahead Median/Lasso comparison with cleaned load, calendar lags and SQL outside temperature. Persist forecasts before delivery and evaluate paired actuals; production planning is unchanged. [Setup and limits](docs/release-0.17.0-alpha.176.md).

## 0.17.0-alpha.175 (2026-10-30)

- (fuchs-1978) Recover fast wallbox handoff after a brief source outage using bounded same-session proof and fresh stable electrical measurements. Preserve donor OFF, quiet-load and budget guards. [Details](docs/release-0.17.0-alpha.175.md).

## 0.17.0-alpha.174 (2026-10-30)

- (fuchs-1978) Preserve vehicle SoC across cumulative AC counter rounding dips up to 1 Wh using a fixed high-water mark; never count rebounds twice. [Details](docs/release-0.17.0-alpha.174.md).

## 0.17.0-alpha.173 (2026-10-30)

- (fuchs-1978) Preserve manual SoC across older cycle timestamps and fail closed on invalid manual evidence. [Details](docs/release-0.17.0-alpha.173.md).

## 0.17.0-alpha.172 (2026-10-30)

- (fuchs-1978) Automatically release manual SoC corrections when a changed cloud report matches the time-aligned charging estimate within one percentage point. [Details](docs/release-0.17.0-alpha.172.md).

## 0.17.0-alpha.171 (2026-10-30)

- (fuchs-1978) Add persistent manual SoC correction commands for each vehicle; protect against cloud republishing and qualify energy/session continuity. [Usage](docs/release-0.17.0-alpha.171.md).

## 0.17.0-alpha.170 (2026-10-30)

- (fuchs-1978) Guard foreign cache ordering and asynchronous reads; validate grid-pair timestamps with bounded conservative continuation and input diagnostics. [Details](docs/release-0.17.0-alpha.170.md).

## 0.17.0-alpha.169 (2026-10-29)

- (fuchs-1978) Preserve established charging through missing follow-up current ACKs with independent fresh grid protection and worst-case reservations. Keep start, phase and unsafe-condition protections. [Details](docs/release-0.17.0-alpha.169.md).

## 0.17.0-alpha.168 (2026-10-29)

- (fuchs-1978) Continue vehicle SoC interpolation beyond two hours with persisted continuous valid energy-counter evidence. Preserve reset, gap and correction guards; do not invent progress for expired legacy anchors. [Details](docs/release-0.17.0-alpha.168.md).

## 0.17.0-alpha.167 (2026-10-29)

- (fuchs-1978) Add persistent per-vehicle mobility-reserve inputs with a default of 0% (disabled). Show their bounded energy subset and existing departure in the read-only strategy preview; production charging is unchanged. [Details](docs/release-0.17.0-alpha.167.md).

## 0.17.0-alpha.166 (2026-10-29)

- (fuchs-1978) Simplify the EMS overview into compact status, current notices and devices. Group planning, daily balances and full technical diagnostics in collapsable panels. Preserve all existing read-only details and unchanged control/SQL behavior. [Details](docs/release-0.17.0-alpha.166.md).

## 0.17.0-alpha.165 (2026-10-29)

- (fuchs-1978) Prepare the staged battery-buffer strategy as a read-only preview with real device limits, vehicle-minimum priority and bounded optional vehicle support. Reuse staged evening targets and estimate the shared night energy gap without changing production allocation or granting hardware permission. [Details and limits](docs/release-0.17.0-alpha.165.md).

## 0.17.0-alpha.164 (2026-10-29)

Add departure feasibility, configuration explanations, bounded transition/response analysis, regulation and forecast diagnostics, opt-in recent-weighted load profiles and a general offline version comparison. Existing energy allocation and SQL behavior remain unchanged by default. [Details and limits](docs/release-0.17.0-alpha.164.md).

## 0.17.0-alpha.163 (2026-10-28)

Add standard ioBroker CI, shared ESLint correctness checks, adapter-owned runtime timers, a complete responsive Admin audit and reproducible npm ci installations from the committed lockfile. Preserve bounded shutdown deadlines; npm and Latest publication remain excluded. [Details](docs/release-0.17.0-alpha.163.md).

## 0.17.0-alpha.162 (2026-10-28)

Add an EMS overview with read-only live explanations, independent recorder/SQL/history quality and current/previous daily reviews. Reuse existing observations without extra SQL queries or control changes; unknown historical goals, costs and external audit coverage remain explicit. [Details and acceptance limits](docs/release-0.17.0-alpha.162.md).

## 0.17.0-alpha.161 (2026-10-28)

Resolve the SQL datapoint ID once per bounded metadata-cache period and verify originals with a literal numeric ID and inclusive time range. Retain an exact name/type guard against ID reassignment; preserve durable query fences and late results. Operator EXPLAIN changed from `ref` / 4 key bytes / 4,587 estimated rows with the ID subquery to `range` / 12 bytes / 2 estimated rows with a literal ID. The existing `(id,ts)` primary key needs no new index. The operator enabled a 32-thread cache and observed 4,969 connections with only 173 new threads (approximately 96.5% reuse); this is separate database tuning, not an adapter setting or a measured cure of the SQL delay. [Full SQL findings and release details](docs/release-0.17.0-alpha.161.md).

## 0.17.0-alpha.160 (2026-10-28)

Store compact journal batches in dependency-aligned immutable segments, preserving original hashes and independent SQL proofs. Verified offline storage relocation, legacy export and bounded host SQL/storage inspection are available. Older binaries require offline legacy export before downgrade. [Release and maintenance instructions](docs/release-0.17.0-alpha.160.md).

## 0.17.0-alpha.159 (2026-10-27)

Distinguish record writes, file sync, links and directory commit/cleanup barriers in bounded journal loss diagnostics. This identifies future stalls; it is not a proven fix of the storage or SQL latency cause. [Release details](docs/release-0.17.0-alpha.159.md).

## 0.17.0-alpha.158

- Preserve observed recorder-loss counter increments across same-period sampling gaps without inventing energy coverage.

## 0.17.0-alpha.157

- Retain confirmed charging through telemetry gaps with fresh SMA protection; capture current acknowledgements immediately and preserve peer reserves and confirmed phase topology.

## 0.17.0-alpha.156

- Let the optional EHZ use the preferred car’s protected share during its start countdown, while retaining that claim against other vehicles.
- Keep physical heater reservations binding for charger commands; qualify against a prospective heater reduction without restarting the completed countdown.
- Cover the Mii five-minute case, delayed heater response, PV fluctuations, hard limits, release withdrawal and manual minimum charging in regression tests.

## 0.17.0-alpha.155

- Retain valid aged vehicle SoC for control; show age and unknown data explicitly rather than a false zero.
- Pause a confirmed charging session after 15 continuous minutes without electrical uptake; preserve its reservation until OFF and electrical quiet are proven.
- Persist the pause across restarts and retry after at least 15 minutes only when other vehicles are no longer charging, or on a new explicit user/plug request.

## 0.17.0-alpha.154

- Keep cold-start phase choice stable until ON; allow a safe 3P-to-1P fallback on real funding loss without bouncing back before start.
- Preserve known bounded phase command echoes and planned startup/ramp demand instead of donating that budget to the optional heater.
- Honor fresh controller withdrawal of an optional donor during restart adoption; absent/stale planning still retains startup continuity.
- Add full allocator/output/heater simulations with delayed phase ACKs, PV changes, release withdrawal and restart donation.

## 0.17.0-alpha.153

- Reclaim a preferred idle vehicle's budget when optional peer/heater reservations prevent arming its start countdown. Withdraw an optional follower with no usable remainder instead of waiting on its stop-delay floor.
- Keep physical reserves, mandatory charging floors, normal start delay and alpha.151 output response logic unchanged.

## 0.17.0-alpha.152

- Preserve a qualifying parallel start's minimum budget before redistributing surplus to followers and the optional heater.
- Prevent follower targets repeatedly collapsing when the preferred car reclaims its start budget. Keep physical reservations, hard limits and alpha.151 response handling unchanged.

## 0.17.0-alpha.151

- Fruehen 1-A-Nachregelversuch nach zehn Sekunden anhaltender Einspeisung auch fuer gemessenes PV-Budget freigeben; bisher wartete dieser Pfad trotzdem bis zum vollen Antworttimeout.
- Maximal zwei unbeantwortete Versuche, frische Messwerte, ACK und alle Schutzgrenzen bleiben erforderlich. Reale Abnahme nach Installation offen.

## 0.17.0-alpha.150

- SQL-Lernhistorie: Tagesabschnitte, inkrementelles Nachladen mit zwei Viertelstunden Ueberlappung und Wiederaufnahme abgeschlossener Abschnitte.
- Bis zu drei Wiederholungen mit 60 Sekunden Abstand auch bei Hintergrundfehlern. Ungeklaerte SQL-Abschluesse sperren weitere Historienlaeufe; spaete Antworten erlauben anschliessend Wiederholung.
- Letzte abgeschlossene Profile bleiben bei Abruffehlern erhalten. Cache gilt nur im laufenden Prozess; Neustart laedt SQL erneut. Bereits abgeschlossene alte Intervalle werden nicht auf nachtraegliche SQL-Korrekturen abgefragt.

### 0.17.0-alpha.149

Die kompakte Tagesbilanz schuetzt je Periode die sechs juengsten Wallboxstopps und zwei Recorderfehler-Beobachtungen innerhalb der unveraenderten 64-kB-Grenze. Sollstrom-Konfliktstopps nennen die erste gescheiterte Korrekturbedingung; Quellwerte/Zeiten/ACK/q bleiben getrennt vom Reglerverhalten dokumentiert. [Vertrag, Grenzen und reale Abnahme](docs/release-0.17.0-alpha.149.md).

### 0.17.0-alpha.148

Recorder-Speichernachweise lesen direkt aus der Datenbank statt aus dem moeglichen SQL-Adaptercache. Eine begrenzte SELECT-Anfrage je bisherigem Prueffenster, ohne Historien-Randwertabfragen; exakte Originalpruefung und Sperren bleiben bestehen. Die Ursache einer langen Transportantwort ist damit nicht bewiesen oder sicher behoben. [Befund, Grenzen und reale Abnahme](docs/release-0.17.0-alpha.148.md).

### 0.17.0-alpha.147

Langsame lokale Journal-Lesungen blockieren nicht mehr die dauerhaften Recorder-Appends. Unveraenderliche Originale bleiben gegen Bereinigung gepinnt; Leseparallelitaet, Dateipruefungen, SQL-Nachweise und Kapazitaeten bleiben begrenzt. [Befund, Softwaretests und reale Abnahme](docs/release-0.17.0-alpha.147.md).

### 0.17.0-alpha.146

Kommunikationswarnung auch waehrend der elektrischen Antwort auf einen bereits bestaetigten Stromschritt; volle Reserve und unabhaengiger SMA-Schutz bleiben bestehen. [Befund und Grenzen](docs/release-0.17.0-alpha.146.md).

### 0.17.0-alpha.145

Qualifizierte Absteck-Uebergabe jetzt auch im Parallelbetrieb, mit bestaetigtem Spender-AUS und elektrischer Ruhe. [Ablauf und Grenzen](docs/release-0.17.0-alpha.145.md).

### 0.17.0-alpha.144

Verspaetete SQL-Antworten werden nach denselben Paket-/Sitzungs-/Sequenz-/Hashpruefungen weiterverarbeitet. Damit belegte Originale benoetigen keine erneute Nachweisabfrage; der urspruengliche Fristfehler bleibt dokumentiert. Keine Lockerung der SQL-Sperren oder Schutzgrenzen. [Befund, Grenzen und reale Abnahme](docs/release-0.17.0-alpha.144.md).

### 0.17.0-alpha.143

Phasenwahl vor der Ladefreigabe auch bei manueller/Pflicht-Mindestladung aus dem aktuell belegten eigenen Fahrzeugbudget. Kein vermeidbarer1P-Start mit anschliessender3P-Qualifikation bei bereits ausreichendem Startbudget; reale Phasenbestaetigung und Schutzgrenzen bleiben erforderlich. [Umfang, Regression und Grenzen](docs/release-0.17.0-alpha.143.md).

### 0.17.0-alpha.142 (2026-10-25)

Recorder-Schreibvorrang fair begrenzen, Journalbereinigung in kleine Schritte teilen und Sammelschreiben wirksamer nutzen; SQL-Nachweise und Regelgrenzen bleiben erhalten. [Details](docs/release-0.17.0-alpha.142.md).

### 0.17.0-alpha.141 (2026-10-25)

Begrenzten SQL-Prueffehlerverlauf ueber Erfolge und Adapterneustarts erhalten; Journal-, Transport- und spaete Antwortzeiten trennen, ohne Zusatzabfragen oder gelockerte Recoverygrenzen. [Details](docs/release-0.17.0-alpha.141.md).

### 0.17.0-alpha.140 (2026-10-25)

Rundungsrauschen an exakt15 K Heizstab-Schichtung korrigieren; Netzleistung und Sollwert mit Vorzeichen am Diagnosepeak erhalten, Altdaten unbekannt lassen.

### 0.17.0-alpha.139 (2026-10-24)

Bestaetigten Strom mit begrenzter Fahrzeugabweichung bei neuerer Leistung gegen alte Parallelzuteilung halten; strenge Gleichproben-Bestaetigung, volle Reserven und Schutzgrenzen erhalten.

### 0.17.0-alpha.138 (2026-10-24)

Einspeisung unter dem bestehenden Heizstab-Schichtungsminimum erklaeren; wirksame Mindestleistung in Entscheidungen und Episodenkontext speichern, ohne Einspeisung auszublenden oder Regelgrenzen zu aendern.

### 0.17.0-alpha.137 (2026-10-24)

Begrenzter frueher1-A-Pruefschritt nach zehn Sekunden anhaltender Einspeisung bei bestaetigter Fahrzeugantwort; ACK-, Quellen-, Budget- und Schutzpruefungen bleiben wirksam. [Details](docs/release-0.17.0-alpha.137.md).

### 0.17.0-alpha.136 (2026-10-24)

Getrennte begrenzte Kontingente schuetzen Export-/Abweichungs-/Quellenluecken-/Samplingepisoden vor gegenseitiger Verdraengung. Alte unbekannte Verluste bleiben unbekannt. [Details](docs/release-0.17.0-alpha.136.md).

### 0.17.0-alpha.135 (2026-10-24)

Manueller Wallbox-Mindeststrom bleibt ohne gueltigen Fahrplan verfuegbar; SoC-, Freigabe- und Schutzpruefungen bleiben wirksam. [Details](docs/release-0.17.0-alpha.135.md).

### 0.17.0-alpha.134 (2026-10-24)

Bestaetigte Ladung bei frischer Rueckmeldung vor Erneuerung einer allein altersbedingt ungueltigen Parallelzuteilung halten; Schutzpruefungen und Reserven bleiben erhalten.

### 0.17.0-alpha.133 (2026-10-24)

Zeitlich markierte Export-, Abweichungs- und Lueckenepisoden mit begrenzten Untersuchungsfenstern; historische Erfassung bleibt begrenzt.

### 0.17.0-alpha.132 (2026-10-24)

Kompakte passive Tagesbilanzen mit Energie, Datenabdeckung und neustartfestem Pruefstand; keine SQL-Vollabrufe oder Aktoraenderungen.

### 0.17.0-alpha.131 (2026-10-23)

Zusammenpassende verspaetete go-e-Sollstrommeldungen bis zu 10 Sekunden beruhigen lassen; laufende Schutzpruefungen und volle Reserven bleiben aktiv.

### 0.17.0-alpha.130 (2026-10-23)

Kleinen Netzbezug bevorzugen: neutralen Sollwert einmalig auf 50 W umstellen und messtechnisch gedeckte 1-A-PV-Schritte trotz nominaler Umrechnung zulassen; harte Leistungsreserven bleiben erhalten.

### 0.17.0-alpha.128 (2026-10-23)

Feste einphasige Wallboxen wie der Mii benötigen keine Phasenmodus-Rückmeldung für bestätigte leistungsbasierte PV-Stromschritte. Eine fehlende psm-Quelle wird nicht mehr als laufender Phasenwechsel behandelt. Harte Strom-/Leistungsreserven bleiben nominal; echte offene Phasenwechsel und unbestätigte elektrische Antworten bleiben geschützt. [Details](docs/release-0.17.0-alpha.128.md).

### 0.17.0-alpha.127 (2026-10-23)

Bestaetigte laufende Ladung bleibt bei Nichterreichbarkeit der Wallbox oder ausbleibenden Poll-Rueckmeldungen mit voller Leistungsreserve bestehen, solange frische SMA-Gesamt-/Phasenmessungen und alle weiteren Schutzpruefungen passen. Dauerhafte Statuswarnung ohne neue Stellbefehle oder rein altersbedingtes AUS; nach frischer Wiederverbindung normale Regelung ohne erzwungenen Zwischenstopp. Gilt auch fuer Mii mit SoC-Stromreduzierung und manueller Mindestladung. [Details und Grenzen](docs/release-0.17.0-alpha.127.md).

### 0.17.0-alpha.126 (2026-10-23)

Manuelle Wallbox-Mindestladung richtet sich in Live-Regelung und Fahrplan nach dem gültigen EMS-SoC und Ladeziel. Ein veraltetes oder fehlendes externes socfrei kann sie nicht mehr blockieren oder bei ungültigem EMS-SoC freigeben. Das alte Skript PV_Ueberschuss_SOCmin ist für die EMS-Ladesteuerung nicht mehr erforderlich. [Details](docs/release-0.17.0-alpha.126.md).

### 0.17.0-alpha.125 (2026-10-23)

Bereits aktivierte SQL-Historien der konfigurierten PV- und drei Wallbox-Leistungsquellen behalten Wertänderungen einschließlich 0 ↔ Leistung; unveränderte Werte werden nur alle zehn Minuten wiederholt. Delta-, Block- und Entprellfilter dieser Quellen werden aufgehoben, Aufbewahrung und andere Historien bleiben erhalten. [Details](docs/release-0.17.0-alpha.125.md).

### 0.17.0-alpha.124 (2026-10-22)

Die begrenzte Telemetrieueberbrueckung bestaetigt laufender Wallboxen gilt jetzt auch im groupNet-Modus, wenn die Gruppenbegrenzung gueltig und ausdruecklich inaktiv ist. Aktive oder unklare Begrenzungen bleiben ausgeschlossen. Frische SMA-Werte, volle Leistungsreserven, unveraenderte Strom-/Phasenstellung und maximal 60 Sekunden Quellenalter bleiben Voraussetzung; keine neuen Ladebefehle. [Details](docs/release-0.17.0-alpha.124.md).

### 0.17.0-alpha.123 (2026-10-22)

Bestaetigt laufende Wallboxen koennen kurze Messluecken bis maximal 60 Sekunden Messwertalter ohne neue Schaltbefehle ueberbruecken. Aktuelle SMA-Werte und konservativ nachgewiesene Leistungsreserven bleiben Voraussetzung. [Details](docs/release-0.17.0-alpha.123.md).

### 0.17.0-alpha.122 (2026-10-22)

Eine beobachtete Ziel-SoC-Uebergabe geht bei noch aktivem Phasen-Nachlauf des abgebenden Fahrzeugs nicht mehr verloren. Der Nachfolger wartet auf bestaetigtes AUS, elektrische Ruhe und freigegebenes Budget, statt allein wegen dieser Ueberlappung erneut die Startverzoegerung zu durchlaufen. [Details](docs/release-0.17.0-alpha.122.md).

### 0.17.0-alpha.121 (2026-10-22)

Bei einer in derselben Sitzung beobachteten, laufenden EMS-Phasenumschaltung wartet der Ausgang begrenzt auf die automatische Wiederfreigabe der Wallbox, wenn diese vorübergehend `allow=0` meldet. Ein zusätzlicher AUS-Befehl und ein dadurch verursachter neuer Startfall werden vermieden. Kein automatischer EIN-Befehl; Stopps, Datenprüfung und Leistungsgrenzen bleiben wirksam. [Details](docs/release-0.17.0-alpha.121.md).

### 0.17.0-alpha.120 (2026-10-22)

Wartende Wallboxen geben aktuell ungenutzte PV-Anteile an weitere ladebereite Fahrzeuge weiter, bevor der optionale Heizstab den Rest erhält. Eine manuelle Priorisierung des bereits ladenden Fahrzeugs ist dafür nicht erforderlich. Startverzögerungen, notwendige Lastreduktionen, physische Reservierungen und gemeinsame Leistungsgrenzen bleiben wirksam. Die Diagnose zeigt den weitergereichten Anteil als `redistributedW`. [Details](docs/release-0.17.0-alpha.120.md).

### 0.17.0-alpha.119 (2026-10-22)

Pro Teilnehmer trennt `budgetIncluded` die lokale Budgetberechnung von der vollständigen Gruppenmessung und gemeinsamen Budgetverteilung. Fehlender Hakenwert erhält bestehendes Verhalten; explizit `false` nimmt nur die Berechnungsgrundlage heraus. Externe Budgets bleiben unverändert, LPC-Sperre und Ausgangsschutz bleiben bestehen. Die Liste muss weiterhin die vereinbarte Gruppe abbilden; keine automatische Anmeldung oder reale Abnahme.

### 0.17.0-alpha.118 (2026-10-22)

Zeitversetzte, weiterhin frische und gültige Originalmessungen führen im ausdrücklich eingerichteten Gruppenmodus bei aktiver Binärkontakt-Begrenzung zu einer gemeinsamen konservativen Bruttogrenze ohne Eigenstromzuschlag. Der Regler erfindet keine synchronen Zeitstempel oder Netzbezugsnachweise. Ungültige Quellen, offene Stellwirkungen und Ausgangsprüfungen behalten ihre Schutzwirkung. Bestehender Bruttomodus unverändert; keine automatische Aktivierung oder Installation. [Details](docs/release-0.17.0-alpha.118.md).

### 0.17.0-alpha.117 (2026-10-21)

Bindet die ausdrücklich konfigurierte Gruppen-Netz-/Eigenstrombilanz an den produktiven Regler, die gemeinsame Leistungsverteilung sowie Wallbox-, EHZ-, Heizpuffer- und Speicherausgänge an. Vollständige AC-Messgrenzen, Originalqualität und gemeinsame ausstehende Stellwirkungen begrenzen jede Freigabe; wartende Befehle werden vor dem Schreiben erneut geprüft. Standard und bestehende Konfiguration bleiben im bisherigen Bruttomodus. Der neue Modus unterstützt vorhandene Binärkontakt-Budgets aus Festwert, EMS-Berechnung oder externer Gesamtbudgetquelle; konfigurierte LPC-Eingänge sperren ihn bis zum verifizierten Schnittstellenvertrag. Keine automatische Aktivierung oder Installation; reale Abnahme bleibt offen. [Releasehinweise](docs/release-0.17.0-alpha.117.md).


## Deutsche Versionshistorie

- **Alpha.278** sendet dem einzelnen SunEnergy-Kopf in der Live-Regelung den nächsten gültigen Sollwert bei offener Rückmeldung. Zehn frische Messungen in Folge ohne passende GS/GP-Antwort lösen einen Stopp aus. [Versionshinweise](docs/release-0.17.0-alpha.278.md)
- **Alpha.276** sendet kleinere Ladeaufträge bei offener Rückmeldung direkt und wechselt bei ausreichender gemessener Restleistung in beide Richtungen ohne Zwischenstopp. [Versionshinweise](docs/release-0.17.0-alpha.276.md)
- **Alpha.275** schaltet einen Speicherkopf bei ausreichendem Haushaltsbezug direkt vom Laden auf Entladen. Bei 25 W Laden und 107 W Netzbezug sind das 82 W Entladen. [Versionshinweise](docs/release-0.17.0-alpha.275.md)
- **Alpha.274** zieht kleinen Netzbezug vom laufenden Ladeauftrag ab. Bei 10 W Mindestleistung werden aus 11 W Ladeauftrag und 1 W Netzbezug 10 W. [Versionshinweise](docs/release-0.17.0-alpha.274.md)
- **Alpha.273** lässt den Speicher nach Erreichen des Fahrplanziels weiterhin auf den Netzsollwert regeln. Ladeleistung ist ab dem eingestellten Totband möglich. [Versionshinweise](docs/release-0.17.0-alpha.273.md)
- **Alpha.272** schickt bei laufender SunEnergy-Haushaltsentladung den nächsten Sollwert direkt, auch wenn die Geräterückmeldung aussteht. [Versionshinweise](docs/release-0.17.0-alpha.272.md)
- **Alpha.271** hält eine bestätigte SunEnergy-Entladesenkung bei ausstehendem SMA-Telegramm und vermeidet kleine Stellschritte im Netztotband. [Versionshinweise](docs/release-0.17.0-alpha.271.md)
- **Alpha.270** toleriert bei laufender SunEnergy-Haushaltsentladung bis zu 100 W Differenz zwischen Soll- und Istleistung. Ein anhaltender Rückmeldefehler löst nach zehn frischen abweichenden Messpaaren einen Stopp aus. [Versionshinweise](docs/release-0.17.0-alpha.270.md)
- **Alpha.269** prüft bei einer laufenden Senkung der SunEnergy-Haushaltsentladung, wie viel Netzleistung nach dem bereits gesendeten Sollwert zu erwarten ist. [Versionshinweise](docs/release-0.17.0-alpha.269.md)
- **Alpha.268** hält die SunEnergy-Haushaltsentladung bei kleinen Laständerungen, während die passende Geräte- oder Netzmessung noch aussteht. [Versionshinweise](docs/release-0.17.0-alpha.268.md)
- **Alpha.267** ergänzt die 6-A-Ladung des Mii tagsüber mit bis zu 500 W aus dem Speicher. Nach dem Abschalten lädt der Speicher aus dem verbleibenden Überschuss nach. [Versionshinweise](docs/release-0.17.0-alpha.267.md)
- **Alpha.266** pausiert freiwillige Autoladung bei der geplanten PV-Schlussladung sofort, wenn der ladebereite Speicher den gemessenen Überschuss beansprucht und für die Wallbox zu wenig übrig bleibt. [Versionshinweise](docs/release-0.17.0-alpha.266.md)
- **Alpha.265** nutzt die bestehende Nulltoleranz für go-e auch im gemeinsamen Verbrauchs- und Phasenbudget. Ein Messwert von −10 W beim Anlauf entzieht der Wallbox dadurch nicht mehr die Ladefreigabe. [Versionshinweise](docs/release-0.17.0-alpha.265.md)
- **Alpha.264** regelt eine laufende einphasige Wallbox bei einem belegten Rücksprung nach einem PV-Schritt um 1 A herunter und lässt die Ladefreigabe aktiv. [Versionshinweise](docs/release-0.17.0-alpha.264.md)
- **Alpha.263** puffert Netzbezug beim Abregeln einer laufenden PV-Wallbox und während ihrer Ausschaltverzögerung. Für diese Entladung gilt eine SoC-Untergrenze von 70 %. [Versionshinweise](docs/release-0.17.0-alpha.263.md)
- **Alpha.262** pausiert die PV-Speicherladung am erreichten SoC-Ziel. Bis zum nächsten höheren Fahrplanziel steht der Überschuss den Wallboxen zur Verfügung. [Versionshinweise](docs/release-0.17.0-alpha.262.md)
- **Alpha.261** bildet die SoC-Stufen und die Übergabe ans Auto im Fahrplan ab. Im Reiter PV-Korrektur lassen sich zwölf Faktoren pro Anlage pflegen. [Versionshinweise](docs/release-0.17.0-alpha.261.md)
- **Alpha.260** zählt stabil gemessenen Speicherüberschuss für den Wallboxstart und priorisiert Speicher und Auto vor optionaler PV-Wärme. [Versionshinweise](docs/release-0.17.0-alpha.260.md)
- **Alpha.259** hält bestätigte SunEnergy-Entladeaufträge bei kleinen Netzabweichungen, führt die Entladegrenze bei belegter Minderleistung nach und teilt PV-Überschuss früher mit der Wallbox. [Versionshinweise](docs/release-0.17.0-alpha.259.md)
- **Alpha.258** erfasst im Recorder je SunEnergy-Kopf die Zeit bis zum Sollwert-Echo und bis zur gemessenen AC-Reaktion. [Versionshinweise](docs/release-0.17.0-alpha.258.md)
- **Alpha.257** setzt die SunEnergy-Regelung nach einer eindeutig verspäteten Rückmeldung und bestätigtem Stillstand fort. Im PV-Beobachtungsmodus kann steigender Überschuss einen wirkungslosen Kleinladeauftrag ablösen. [Versionshinweise](docs/release-0.17.0-alpha.257.md)
- **Alpha.256** berücksichtigt bei der SunEnergy-Haushaltsentladung kurzzeitig versetzte Rückmeldungen und berechnet überholte Entladekorrekturen erneut. [Versionshinweise](docs/release-0.17.0-alpha.256.md)
- **Alpha.255** reduziert bestätigte SunEnergy-Entladeaufträge bei kurzer Einspeisung direkt, wenn weiter Haushaltsbedarf besteht. [Versionshinweise](docs/release-0.17.0-alpha.255.md)
- **Alpha.254** hält bestätigte SunEnergy-Entladeaufträge bei kleiner AC-Minderleistung an der Entladegrenze. [Versionshinweise](docs/release-0.17.0-alpha.254.md)
- **Alpha.253** lädt SunEnergy bei unterschrittenem Mindest-SoC mit bis zu 1.000 W nach. [Versionshinweise](docs/release-0.17.0-alpha.253.md)
- **Alpha.252** ergänzt optional die nächtliche Mii-Ladung mit BHKW-Überschuss und Speicherpuffer. [Versionshinweise](docs/release-0.17.0-alpha.252.md)
- **Alpha.251** setzt einen SunEnergy-Richtungswechsel nach bestätigtem Nullbefehl und gemessenem Stillstand früher fort. [Versionshinweise](docs/release-0.17.0-alpha.251.md)
- **Alpha.250** senkt den bestätigten SunEnergy-Entladeauftrag auch bei der Haushaltsentladung direkt. [Versionshinweise](docs/release-0.17.0-alpha.250.md)
- **Alpha.249** senkt beim Wallbox-Puffern den bestätigten SunEnergy-Entladeauftrag direkt. [Versionshinweise](docs/release-0.17.0-alpha.249.md)
- **Alpha.248** gibt SunEnergy-Altaufträge nach mehreren frischen Nullrückmeldungen automatisch frei. [Versionshinweise](docs/release-0.17.0-alpha.248.md)
- **Alpha.247** überbrückt einen PV-Fehlbetrag während der Wallbox-Ausschaltverzögerung aus dem SunEnergy-Speicher. [Versionshinweise](docs/release-0.17.0-alpha.247.md)
- **Alpha.246** übernimmt bei einem regulären Neustart bestätigte SunEnergy-Lade- und Entladeaufträge. [Versionshinweise](docs/release-0.17.0-alpha.246.md)
- **Alpha.245** wartet bei sinkendem Entladeziel oder Neustart kurz auf eine ausstehende SunEnergy-Bestätigung. [Versionshinweise](docs/release-0.17.0-alpha.245.md)
- **Alpha.244** gibt bestätigte SunEnergy-Entladeaufträge nach frischer Nullrückmeldung automatisch frei. [Versionshinweise](docs/release-0.17.0-alpha.244.md)
- **Alpha.243** korrigiert den SunEnergy-Ladeauftrag im Beobachtungsmodus anhand der gemessenen Abweichung am Netzanschlusspunkt. [Versionshinweise](docs/release-0.17.0-alpha.243.md)
- **Alpha.242** gibt einer ausstehenden SunEnergy-Laderückmeldung bei regulärem Neustart kurz Zeit vor dem Nullbefehl. [Versionshinweise](docs/release-0.17.0-alpha.242.md)
- **Alpha.241** hält laufende Ladeschritte bis zur Rückmeldung und speichert die GS-Bestätigung für den Wiederanlauf. [Versionshinweise](docs/release-0.17.0-alpha.241.md)
- **Alpha.240** nimmt die SunEnergy-Regelung nach einem Neustart automatisch wieder auf, sobald die Rückgabe des bekannten Auftrags bestätigt ist. [Versionshinweise](docs/release-0.17.0-alpha.240.md)
- **Alpha.239** nutzt im SunEnergy-Beobachtungsmodus nach bestätigter Ladeleistung wieder die eingestellte Schrittweite, begrenzt durch die aktuelle Einspeisung. [Versionshinweise](docs/release-0.17.0-alpha.239.md)
- **Alpha.238** hält im SunEnergy-Beobachtungsmodus einen offenen Ladeauftrag auch bei vorübergehendem Netzbezug. [Versionshinweise](docs/release-0.17.0-alpha.238.md)
- **Alpha.237** ergänzt einen optionalen Beobachtungsmodus für die SunEnergy-PV-Laderückmeldung. [Versionshinweise](docs/release-0.17.0-alpha.237.md)
- **Alpha.236** wartet beim XT500 bei einem PV-Einbruch kurz auf die Bestätigung des gerade gesendeten Ladestarts. [Versionshinweise](docs/release-0.17.0-alpha.236.md)
- **Alpha.235** senkt beim einzelnen SunEnergy-Kopf einen bestätigten PV-Ladeauftrag auch bei nachlaufender Istleistung. Beim Hochregeln geht jeder Schritt von der gemessenen Leistung aus. [Versionshinweise](docs/release-0.17.0-alpha.235.md)
- **Alpha.234** behält die gelernte SunEnergy-Ladegrenze bei vorübergehend geringerem PV-Überschuss. [Versionshinweise](docs/release-0.17.0-alpha.234.md)
- **Alpha.233** gibt die Leistungsreserve für einen vor der Ausgabe verworfenen SunEnergy-Auftrag nach frischer Nullbestätigung frei. [Versionshinweise](docs/release-0.17.0-alpha.233.md)
- **Alpha.232** senkt beim einzelnen SunEnergy-Kopf den bestätigten PV-Ladeauftrag, wenn die gemessene Leistung stabil darunter bleibt. Bei genügend PV-Überschuss prüft es nach 60 Sekunden bis zu 50 W mehr. [Versionshinweise](docs/release-0.17.0-alpha.232.md)
- **Alpha.231** lässt bei einem bereits ladenden SunEnergy-Kopf eine PV-Sollwertsenkung um bis zu 200 W zu, während die Rückmeldung zum laufenden Auftrag aussteht. [Versionshinweise](docs/release-0.17.0-alpha.231.md)
- **Alpha.230** wartet bei einem einzelnen SunEnergy-Kopf und einer kleinen PV-Sollwertsenkung innerhalb der Leistungstoleranz auf die ausstehende Laderückmeldung. [Versionshinweise](docs/release-0.17.0-alpha.230.md)
- **Alpha.229** ermöglicht die Rückgabe eines blockierten SunEnergy-Speicherausgangs bei deaktivierter Speicher-Steuerfreigabe. Wallboxen und Heizstäbe können weiter geregelt werden. [Versionshinweise](docs/release-0.17.0-alpha.229.md)
- **Alpha.228** berücksichtigt die Leistung einer nachlaufenden Wallbox im gemeinsamen Ladebudget. Bei ausreichendem PV-Überschuss kann ein anderes Fahrzeug schon während der Abschaltverzögerung hochregeln. [Versionshinweise](docs/release-0.17.0-alpha.228.md)
- **Alpha.227** nutzt die SoC-Stromstufen des Mii/e-Up im Parallelbetrieb, sobald nach den Mindestströmen der anderen Fahrzeuge Netzreserve verfügbar ist. [Versionshinweise](docs/release-0.17.0-alpha.227.md)
- **Alpha.226** protokolliert den Stopp am Mindest-SoC als Info und meldet Anforderung und Bestätigung getrennt. [Versionshinweise](docs/release-0.17.0-alpha.226.md)
- **Alpha.225** hält den SQL-Startcache nutzbar, wenn das rollierende Historienfenster über ältere Datenlücken hinauswandert. [Versionshinweise](docs/release-0.17.0-alpha.225.md)
- **Alpha.224** berücksichtigt gemessene Ladeenergie beim Mindest-SoC, übernimmt geänderte Abfahrtszeiten und plant bei konkurrierenden Fahrzeugen frühere Abfahrten zuerst. [Versionshinweise](docs/release-0.17.0-alpha.224.md)
- **Alpha.223** verteilt die geplante Warmwasserladung vor einem Preisanstieg auch dann im gleich teuren Tarifblock, wenn bis zum Ende des Fahrplans kein weiteres Versorgungsfenster sichtbar ist. [Versionshinweise](docs/release-0.17.0-alpha.223.md)
- **Alpha.222** ergänzt je Fahrzeug die optionale Planung des Mindest-SoC bis zur Abfahrt. Die Vorgabe bleibt die Sofortladung. [Mobilitätsreserve und Ladefenster](docs/de/README.md#mobilitätsreserve-und-vorhandene-abfahrtszeit)
- **Alpha.221** merkt eine manuelle SoC-Korrektur bis zu 30 Minuten für das nächste Anstecken vor. Der Wert gilt ab der ersten Ladeentscheidung. [Versionshinweise](docs/release-0.17.0-alpha.221.md)
- **Alpha.220** ergänzt die optionale PV-Abstimmung zwischen Speicher und Wallbox anhand des geplanten Speicher-Ziel-SoC. [Batteriespeicher](docs/de/README.md#admin-batteriespeicher)

## Frühere README-Versionseinträge

### 0.17.0-alpha.116 (2026-10-21)

Veröffentlicht die bereits in main enthaltenen Laufzeitkorrekturen aus alpha.111–115 und ergänzt für #166 einen unabhängig getesteten Gruppen-Netz-/Eigenstrom-Bilanzkern. Dieser neue Kern ist an keinen produktiven Regler, Ausgang oder Admin-Vertrag angebunden; Eigenstromgutschrift und neue LPC-Auslegung werden damit nicht aktiviert. Bestehende Bruttogrenzen, Regelabläufe und Konfigurationen bleiben erhalten. #166 ist erst teilweise umgesetzt; EEBUS-/LPC-Vertrag und zusammenhängende Runtime-Integration bleiben offen. [Releasehinweise](docs/release-0.17.0-alpha.116.md).

### 0.17.0-alpha.115 (2026-10-20)

Der nächste ausgeschaltete EMS-geführte Empfänger kann bereits vor dem Ladeende des laufenden Fahrzeugs 1P vorbereiten, wenn das hypothetische Ersatzbudget dafür samt Startreserve reicht, für 3P aber nicht. Das ist ausschließlich Phasenvorbereitung: keine neue Ladefreigabe, kein vorweggenommenes Startbudget und keine Änderung der Fahrzeugreihenfolge. Eigene Fristen und unabhängiger Phasen-ACK bleiben erhalten; vor Übernahme muss der Geber AUS und elektrisch ruhig sein. Eine kalte Phasenbestätigung beendet die 90-s-Markierung für Lastwechsel erst nach neuen AUS-/Nullproben. [Releasehinweise](docs/release-0.17.0-alpha.115.md).

### 0.17.0-alpha.114 (2026-10-20)

Frische, bestätigte Wallbox-Messwerte bis −30 W werden intern als 0 W mit gedrosselter Warnung behandelt. Vor einem Pflichtladestart in 3P gibt der optionale EHZ die benötigte Leistung samt Startreserve frei; reale Reservierungen bleiben bis zum Nachweis erhalten. Bei einer einzelnen qualifizierten ±1-A-Sollstromabweichung ist pro eigenem Ladezyklus genau ein begrenzter Korrekturversuch ohne EIN oder Stromerhöhung möglich. Wiederholter Widerspruch, fehlender ACK und Schutzgrenzen führen weiterhin zum Stopp. Die 600-s-Stoppverzögerung bleibt unverändert. [Releasehinweise](docs/release-0.17.0-alpha.114.md).

### 0.17.0-alpha.113 (2026-10-20)

Während der Stromabsenkung vor einer bereits qualifizierten 3P-Umschaltung den aktuellen Beobachtungszeitpunkt erhalten. Zwei reguläre Reglerzyklen dürfen nicht als künstliche Beobachtungslücke den 300-s-Countdown neu starten. Ursprünglicher Qualifikationsbeginn, echte Lückenprüfung, physischer Stromnachweis und Schutzgrenzen bleiben erhalten. [Releasehinweise](docs/release-0.17.0-alpha.113.md).

### 0.17.0-alpha.112 (2026-10-20)

Bei einer geprüften Neustart-Übernahme laufender EMS-Wallboxen die vorhandene Phasenvorgabe erhalten. Das vorläufige Nullsetzen von Leistungs- und Strombudgets darf keine künstliche 1P-Umschaltung auslösen. Echte Phasenrückmeldung, Umschaltfristen, Datenqualität und Schutzabschaltungen bleiben verbindlich. Bereits vorhandene Sperren nicht pauschal aufheben. [Releasehinweise](docs/release-0.17.0-alpha.112.md).


### 0.17.0-alpha.111 (2026-10-20)

Begrenzte 1-A-Nachregelversuche nach rechtzeitig bestätigter, aber nur teilweiser Fahrzeugaufnahme dürfen die gemessene Aufnahme plus eine volle Ampere-Stufe verwenden. Beispiel: 19 A Vorgabe, 4.100 W Aufnahme und rund 410 W Export können einen Versuch mit 20 A erlauben. Harte Grenzen reservieren weiterhin nominal 4.600 W; die elektrische Antwortfrist und maximal zwei erfolglose Versuche bleiben erhalten. Kein pauschales Anheben der Toleranz, keine Änderung der 600-s-Stoppverzögerung. Reale Folgeabnahme offen. [Releasehinweise](docs/release-0.17.0-alpha.111.md).


### 0.17.0-alpha.110 (2026-10-19)

Beim einphasigen Antwortnachweis lokale go-e-Kanäle unabhängig von der Hausphasenzuordnung prüfen. Bestätigten Strom mit passender Befehls-/Messwertkette auch bei Zuteilung und Bestätigung in derselben Millisekunde halten. Ein unveränderter frischer ACK-Poll darf bereits belegte Aufnahme nicht entwerten, weil sein Pollzeitpunkt neuer als die weiterhin frischen Strom-/Leistungsproben ist; der zugehörige ursprüngliche ACK bleibt maßgeblich. Keine erneuerten Antwortfristen oder höhere Toleranz. Kontrollierte integrierte Replays prüfen die zu Issue #211 passende 6-/7-A-Folge; sie ersetzen keine vollständige SQL-Rohdatenrekonstruktion oder reale Folgeabnahme. Separat nach Journalabschluss keine neue Health-Dateiarbeit starten. Score bleibt 71/100, Änderung 0; keine garantierte Energieeinsparung. [Releasehinweise](docs/release-0.17.0-alpha.110.md).


### 0.17.0-alpha.109 (2026-10-19)

Vor dem Journalabschluss bei geordnetem EMS-Neustart bis zu zwei Sekunden auf tatsächliche SQL-Historienantwort samt dauerhaftem Sperrenabschluss warten. Aktor-Abschaltungen erfolgen vorher. Bei unbekanntem Abschluss bleibt die Sperre erhalten und wird deutlich gemeldet; keine größere Queue, kein Löschen unbestätigter Daten und keine erhöhte SQL-Parallelität. Bereits verwaiste Anfragen benötigen weiterhin den nachgewiesenen SQL-Adapter-Neustart und die vorhandenen lesenden Wiederanlaufprüfungen. [Releasehinweise](docs/release-0.17.0-alpha.109.md).

## Archived package news (repository checker cleanup)

### 0.17.0-alpha.97

- **en:** Retain an admitted acknowledged current increase during bounded SMA/go-e measurement skew; keep response deadlines, peer reservations and protection limits.
- **de:** Bereits zugelassene und bestaetigte Stromerhoehung bei begrenztem SMA/go-e-Messversatz halten; Antwortfristen, Fremdlastreserven und Schutzgrenzen bleiben wirksam.

### 0.17.0-alpha.96

- **en:** Retain bounded historical recorder queue-loss episodes with session, limits, rejected scope and separate local wait/append context; preserve recording contents, durability and capacity limits.
- **de:** Begrenzte historische Recorder-Verlustepisoden mit Sitzung, getroffener Grenze, abgelehntem Umfang und getrenntem lokalem Warte-/Appendkontext erhalten; Originalinhalte, Haltbarkeit und Kapazitaetsgrenzen bleiben erhalten.

### 0.17.0-alpha.95

- **en:** Use the configured PV import tolerance as the shared hold ceiling with a fixed 20 W admission margin, including running minimum-SoC charging; keep mandatory floors from funding discretionary extra steps.
- **de:** Eingestellte PV-Bezugstoleranz als gemeinsame Haltegrenze mit 20 W Zuschaltabstand verwenden, auch bei laufender Mindest-SoC-Ladung; Pflichtladebudgets erzeugen keine zusaetzlichen PV-Schrittfreigaben.

### 0.17.0-alpha.94

- **en:** Reject unusable stratified-DHW shares before parallel wallbox allocation so surplus reaches charging vehicles instead of being reserved for a heater target that becomes zero; expose requested/usable heater budgets.
- **de:** Wegen Pufferschichtung unbrauchbare EHZ-Anteile vor der Wallboxverteilung freigeben statt fuer einen spaeter auf null gesetzten Heizstab zu reservieren; angefordertes und nutzbares Heizbudget anzeigen.

### 0.17.0-alpha.93

- **en:** Preserve fractional energy-based SoC progress when a whole-percent vehicle report agrees with its rounded estimate at report time; retain authoritative corrections including lower arrival SoC and existing reset/freshness guards.
- **de:** Nachkommafortschritt der SoC-Schaetzung bei passender gerundeter Fahrzeugmeldung erhalten; abweichende Meldungen einschliesslich niedrigerem Ankunfts-SoC sowie Reset- und Frischeschutz bleiben wirksam.

### 0.17.0-alpha.92

- **en:** Optional per-vehicle charging-energy SoC estimates with retained aligned anchors, separate reported/estimated diagnostics, reset/session guards and independent output checks; preserve raw price-energy accounting.
- **de:** Optionale SoC-Schaetzung je Fahrzeug aus Ladeenergie mit persistenter zeitlich zugeordneter Basis, getrennten Diagnosewerten, Reset-/Sitzungsschutz und unabhaengiger Ausgangspruefung; Preis-Energiebilanz bleibt auf echten Meldungen.

### 0.17.0-alpha.91

- **en:** Prevent nominal PV ceiling down-up cycles during minimum-SoC charging by retaining proven measured current in planner and output; preserve nominal hard caps and immediate reduction on actual deficits.
- **de:** Pendeln an der nominellen PV-Grenze auch waehrend Mindest-SoC-Ladung verhindern: nachgewiesenen real gedeckten Strom in Zuteilung und Ausgang halten; harte Grenzen und Absenkung bei realem Defizit erhalten.

### 0.17.0-alpha.90

- **en:** Add a dedicated grid/section-14a/EEBUS tab, opt-in configured EMS simultaneity calculation and external binary budget source; preserve fixed migration and conservative gross protection, without double-scaling LPC.
- **de:** Eigener Reiter Netzanschluss/Paragraph14a/EEBUS, optionale EMS-Gleichzeitigkeitsberechnung und externes Binaerbudget; bisherige Festlimits und konservativer Bruttoschutz bleiben erhalten, LPC wird nicht doppelt skaliert.

### 0.17.0-alpha.89

- **en:** Allow one measured PV wallbox step with a shared configurable import tolerance and admission/hold hysteresis; retain nominal safety reservations and wait for physical uptake before another step.
- **de:** Einen gemessenen PV-Wallboxschritt mit gemeinsamer einstellbarer Bezugstoleranz und Zuschalt-/Haltehysterese erlauben; nominale Schutzreserven erhalten und vor weiterem Schritt elektrische Aufnahme abwarten.

### 0.17.0-alpha.88

- **en:** Hold confirmed measured wallbox current across a one-amp nominal PV soft-cap mismatch; preserve full peer reservations, hard limits and nominal admission budgets for increases.
- **de:** Bestaetigten real gedeckten Wallboxstrom bei hoechstens einem Ampere Abweichung zur nominellen PV-Softgrenze halten; volle Fremdreserven, Schutzgrenzen und nominale Budgets fuer Erhoehungen erhalten.

### 0.17.0-alpha.87

- **en:** Bounded durable recorder group commits and parallel immutable reads reduce journal queue contention; expose queue peaks and batch timings while preserving exact SQL proofs and capacity limits.
- **de:** Begrenzte dauerhafte Recorder-Schreibpakete und paralleles Lesen unveraenderlicher Originale entlasten die Journal-Warteschlange; Warteschlangenspitzen und Paketzeiten anzeigen, exakte SQL-Nachweise und Kapazitaetsgrenzen erhalten.

### 0.17.0-alpha.86

- **en:** Revalidate smaller queued DHW setpoints after allocation changes instead of treating a stale increase as a transport failure; preserve safety guards and actual command tracking.
- **de:** Kleinere wartende EHZ-Sollwerte nach Budgetwechsel erneut vollstaendig pruefen statt ueberholte Erhoehungen als Transportfehler zu behandeln; Schutzpruefungen und reale Befehlsnachfuehrung erhalten.

### 0.17.0-alpha.85

- **en:** Preserve an uninterrupted heater zero-proof episode across correlated completed repeat commands; require the latest reset and transport plus fresh three-phase standstill before release, and expose proof blockers.
- **de:** Ununterbrochenen EHZ-Nullnachweis ueber zugeordnete abgeschlossene Wiederholungsauftraege erhalten; vor Freigabe neuesten Reset und Transport sowie frischen Dreiphasenstillstand verlangen und Sperrgruende anzeigen.

### 0.17.0-alpha.84

- **en:** Associate write-only Modbus command resets with heater zero commands and verify sustained three-phase electrical standstill before releasing unseen reservations.
- **de:** Write-only-Modbus-Befehlsresets dem EHZ-Nullauftrag zuordnen und vor Freigabe unbeobachteter Reserven anhaltenden elektrischen Stillstand aller drei Phasen nachweisen.

### 0.17.0-alpha.83

- **en:** Lossless compact age deltas and bounded recorder-health publication reduce diagnostic overhead without dropping original events.
- **de:** Verlustfreie kompakte Altersdeltas und begrenzte Recorder-Statusausgabe reduzieren Diagnose-Overhead ohne Weglassen von Originalereignissen.

### 0.17.0-alpha.82

- **en:** Coalesce bounded exact SQL proof windows and local journal confirmation maintenance without reducing observation fidelity.
- **de:** Begrenzte SQL-Prueffenster und lokale Journal-Bestaetigung buendeln; exakte Nachweise und Originalereignisse bleiben erhalten.

### 0.17.0-alpha.81

- **en:** Use up to four bounded original bundles per delivery cycle; separate local work and encoded SQL budgets while preserving exact storage proof.
- **de:** Bis zu vier begrenzte Originalpakete pro Versandzyklus; lokales Arbeitsbudget und kodierte SQL-Datenmenge getrennt, exakter Speichernachweis bleibt Pflicht.

### 0.17.0-alpha.80

- **en:** Recover SQL diagnostic backoff with timely fresh exact storage proof without increasing query budgets.
- **de:** SQL-Drosselung durch rechtzeitig geprüften frischen exakten Speichernachweis beenden; Abfragegrenzen bleiben erhalten.

### 0.17.0-alpha.79

- **en:** SQL-safe lossless encoded record transport below TEXT limits; exact storage proof remains mandatory.
- **de:** Verlustfreier SQL-sicherer Recordtransport unter TEXT-Grenzen; exakter Speichernachweis bleibt erforderlich.

### 0.17.0-alpha.78

- **de:** SQL-Wiederaufnahme ohne NAS-Zugriff nach belegtem Adapterprozesswechsel und lesender globaler Ruheprüfung; begrenzter Historien-Startup-Wiederanlauf nach bestätigtem Fehlerabschluss.
- **en:** Recover orphan SQL verification without NAS access after observed adapter generation change and read-only global quiescence proof; bound startup history retries after confirmed error completion.

### 0.17.0-alpha.77

- **de:** Unveränderte Diagnoseoriginale in begrenzten SQL-Transportpaketen bündeln, ohne mehr Schreibaufrufe oder parallele Abfragen; EHZ-Besitzanzeige vereinheitlichen und Transportfortschritt sichtbar machen.
- **en:** Bundle unchanged diagnostic originals into bounded SQL transport packets without more write calls or parallel queries; align heater ownership mode and expose delivery progress.

### 0.17.0-alpha.76

- **de:** NVP-Reglermodus separat anzeigen, künstliche Recorder-Moduswechsel vermeiden und SQL-Nachweisfenster für begrenzte Erholung fair abarbeiten.
- **en:** Separate NVP diagnostic mode from output ownership, avoid synthetic recorder mode edges and fairly schedule bounded SQL recovery verification.

### 0.17.0-alpha.75

- **en:** Back off diagnostic SQL traffic after observed database errors; bound recovery probes and slow shadow scalar publication without changing live control.
- **de:** SQL-Diagnoseverkehr bei beobachteten Datenbankfehlern pausieren; Wiederanlauf begrenzen und Schatten-Skalarpublikation verlangsamen, ohne Live-Regelung zu ändern.

### 0.17.0-alpha.74

- **de:** EHZ-Leistungsreservierungen werden nach stabil belegter begrenzter Heizstababweichung und späterer Reduktion freigegeben; alternative Nullfreigabe benötigt frischen Soll-ACK und wiederholten elektrischen Stillstand.
- **en:** Release heater reservations after stable bounded resistive underresponse and later physical reduction; alternative zero release requires fresh setpoint ACK and repeated electrical standstill.

### 0.17.0-alpha.73

- **de:** Lokale Diagnosepuffer-Frist von 24 Stunden mit dauerhaften Verlustmarkierungen, vollständiger Kettenbereinigung und Alters-/Abbaudiagnose.
- **en:** Bound local diagnostic retention to 24 hours with durable explicit loss markers, whole-chain cleanup and age/progress diagnostics.

### 0.17.0-alpha.72

- **en:** Avoid false recorder quality edges from absent versus zero q, pause futile writes at journal capacity with explicit batched loss counters and a fresh recovery snapshot, and narrow failed SQL verification windows only after observed backend completion. Unknown SQL completion remains fenced; no actuator changes.
- **de:** Falsche Diagnose-Qualitätswechsel zwischen fehlendem q und q=0 vermeiden; aussichtslose Schreibversuche bei vollem Journal mit expliziten Verlustzählern pausieren und mit neuem Snapshot fortsetzen. Fehlgeschlagene SQL-Nachweisfenster nur nach beobachtetem Backendabschluss verkleinern. Unbekannter SQL-Abschluss bleibt gesperrt; keine Regleränderung.

### 0.17.0-alpha.71

- **en:** Record selected original source observations continuously, retain complete checkpoint chains in a bounded durable journal until closed and independently confirmed in SQL, and use sequential bounded history reads. Unknown backend completion stays blocked across restart. Optional pump source IDs remain unconfigured and read-only; operational acceptance remains open.
- **de:** Ausgewählte Originalquellen kontinuierlich aufzeichnen, vollständige Checkpointketten bis zum Abschluss und unabhängigen SQL-Nachweis in einem begrenzten dauerhaften Journal erhalten und Historie sequenziell begrenzt lesen. Unbekannter Backendabschluss bleibt über Neustarts gesperrt. Optionale Pumpenquellen bleiben unkonfiguriert und rein lesend; die reale Abnahme bleibt offen.

### 0.17.0-alpha.70

- **en:** Use coherent SunEnergy head data automatically for planning, expose effective device limits, and optionally derive capacity from online packs with an explicit pack size. Unknown data no longer falls back to a fictitious battery SOC in head mode.
- **de:** Zusammenhaengende SunEnergy-Kopfdaten automatisch in der Prognose nutzen, wirksame Geraetegrenzen anzeigen und Kapazitaet optional aus Online-Packs mit ausdruecklicher Packgroesse ableiten. Unbekannte Kopfdaten ergeben keinen erfundenen Ersatz-SoC.

### 0.17.0-alpha.69

- **en:** Add explicit standard SunEnergy adapter dispatch for one to three heads with capacity/SoC weighted balancing, individual coherent AC/GS response checks and retained stop ownership; preserve global budgets and disabled output defaults.
- **de:** Explizite Anbindung des SunEnergy-Standardadapters für ein bis drei Köpfe mit kapazitäts-/SoC-gewichteter Verteilung, zusammengehöriger AC-/GS-Rückmeldung je Kopf und erhaltener Stoppverantwortung; Gesamtbudgets und ausgeschaltete Ausgangsfreigaben bleiben erhalten.

### 0.17.0-alpha.68

- **en:** Add an optional configurable forecast-temperature minimum battery SoC reserve shared by planning and control, with Berlin 20:00 selection periods, qualified restart/hold diagnostics and no invented reserve energy; preserve maximum SoC, late targets and output gates.
- **de:** Optionale einstellbare Mindest-SoC-Reserve nach Temperaturprognose für Planung und Regelung; Berliner 20-Uhr-Auswahlperioden, geprüfte Neustart-/Haltenachweise und keine erfundene Reserveenergie. Maximal-SoC, späte Tagesziele und Ausgangsfreigaben bleiben erhalten.

### 0.17.0-alpha.67

- **en:** Extend confirmed parallel handoffs to target-SoC completion and independently verified current-process adoption; accept existing wallbox idle-power noise tolerance in central budget validation while preserving source quality and safety limits.
- **de:** Bestätigte Parallelübergabe auch nach Ziel-SoC-Ende und unabhängig geprüfter Übernahme im aktuellen Prozess; bestehende Leerlauf-Messtoleranz der Wallbox auch im zentralen Budget prüfen, Quellenqualität und Schutzgrenzen erhalten.

### 0.17.0-alpha.66

- **en:** Confirm OFF for unused wallboxes in parallel operation to prevent charging on replug without an EMS budget; preserve active peers, OFF confirmation and electrical-rest checks.
- **de:** Ungenutzte Wallboxen im Parallelbetrieb bestätigt ausschalten, damit Anstecken ohne EMS-Budget keine Ladung auslöst; laufende Fahrzeuge sowie AUS-Bestätigung und elektrische Ruhe weiterhin prüfen.

# Ältere Änderungen und historische Detaildokumentation

[Zur aktuellen Bedienungsanleitung und neuesten Änderung](docs/de/README.md#aktuelle-änderungen)

Diese Datei archiviert die bisherigen Versionshinweise und historischen Detailbeschreibungen unverändert. Sie beschreiben den jeweiligen damaligen Stand; für aktuelle Einstellungen und Betriebsgrenzen gilt die [README](README.md).

### 0.17.0-alpha.108 (2026-10-19)

Bestätigte Ladeleistung über den Übergang zwischen Zuteilung und elektrischer Fahrzeugbestätigung erhalten, wenn beide denselben Messwert zeitversetzt verarbeiten. Auch die noch nicht übernommene Bestätigung eines einzelnen Ampere-Schritts wird berücksichtigt. Der Halteschutz verlangt ausdrücklich die ältere ausstehende Antwort, frische Strombestätigung, volle Reservierung und ein gedecktes aktuelles Netzbudget; er erlaubt keine zusätzliche Erhöhung. [Releasehinweise](docs/release-0.17.0-alpha.108.md).

### 0.17.0-alpha.107 (2026-10-19)

Kleine reale Netzdefizite auch zwischen Strom-ACK und erster nachfolgender Leistungsmessung relativ zurückregeln. Ein bereits bestätigter und reservierter Ein-Ampere-Befehl darf dabei passend reduziert werden, ohne auf eine zu niedrige nominelle Softgrenze durchzufallen. Keine zusätzliche Erhöhung, keine Aufweichung harter Grenzen, keine Änderung der Abschaltverzögerung. [Releasehinweise](docs/release-0.17.0-alpha.107.md).

### 0.17.0-alpha.106 (2026-10-19)

Einen bereits zugelassenen gemessenen 1-A-PV-Schritt während seiner ursprünglichen Fahrzeugantwortfrist halten, solange aktuelle Netzdaten innerhalb der Bezugstoleranz liegen und keine Fremdreserve wächst. Nachlaufende oder zunächst unveränderte Wallboxmessungen lösen dadurch keine vorzeitige Rücknahme aus. Keine weitere Erhöhung ohne elektrische Antwort; Schutzgrenzen, ACK-Prüfung und Abschaltverzögerung bleiben erhalten. [Releasehinweise](docs/release-0.17.0-alpha.106.md).

### 0.17.0-alpha.105 (2026-10-19)

Bestätigte reale Ladeleistung bei älterer Zuteilung auch unterhalb pauschaler 230-V-Nennleistung halten. Kleine reale Netzdefizite führen zu einer passenden relativen Stromrücknahme statt zu mehreren unnötigen Ampere. Volle Schutzreserven, harte Grenzen, ACK-/Messwertprüfungen und die eingestellte Abschaltverzögerung bleiben erhalten. [Releasehinweise](docs/release-0.17.0-alpha.105.md).

### 0.17.0-alpha.104 (2026-10-19)

Eine bestätigte Stromvorgabe ohne ausreichenden gemessenen Anstieg blockiert die PV-Nachregelung nicht mehr dauerhaft. Nach Ablauf der Antwortzeit sind bis zu zwei vollständig aus dem aktuellen Budget gedeckte 1-A-Nachregelversuche möglich. Jeder Versuch benötigt ACK und eigene Antwortzeit; echter Strom-/Leistungsfortschritt setzt die normale Regelung fort. Fehlende Messwerte, offene Phasenwechsel und Schutzgrenzen bleiben gesperrt. [Releasehinweise](docs/release-0.17.0-alpha.104.md).

### 0.17.0-alpha.103 (2026-10-19)

Neustart-Übernahme mit mindestens 15 Minuten Anlaufreserve, auch bei gespeicherten alten 180-s-Einstellungen. Eine innerhalb der Frist begonnene Stabilisierung darf mit eigener begrenzter Prüftaktreserve fertig werden. Kein Rücksetzen oder unbegrenztes Verlängern des ursprünglichen Zeitfensters; elektrische, Geräte- und Schutzprüfungen bleiben wirksam. [Releasehinweise](docs/release-0.17.0-alpha.103.md).

### 0.17.0-alpha.102 (2026-10-19)

Der SQL-Historienaufbau zeigt im Info-Log Start, Quelle X/N mit Datenpunkt-ID und verstrichener Zeit sowie den Abschluss mit Dauer und Ergebnis. Unvollständige Historie und Abbruch bleiben Warnungen; automatische Start-Wiederholungen werden ausdrücklich genannt. Abfrageintervalle, SQL-Parallelität und Regelung bleiben unverändert. [Releasehinweise](docs/release-0.17.0-alpha.102.md).

### 0.17.0-alpha.101 (2026-10-19)

Ein bereits reservierter und elektrisch bestätigter Ladestrom wird nicht wegen einer Zuteilung reduziert, deren Wallboxmessung noch vor der neuesten Fahrzeugantwort liegt. Halten ist nur bei aktuellem Leistungsnachweis, weiterhin gedecktem Strom und ohne neue Fremdlastzusagen möglich. Die aktualisierte Zuteilung, echte Defizite, entfallene Freigaben und Schutzgrenzen bleiben maßgeblich. Keine Änderung der Geräte-Abfrageintervalle. [Releasehinweise](docs/release-0.17.0-alpha.101.md).

### 0.17.0-alpha.100 (2026-10-19)

Reine Abrufverzögerungen einer ungenutzten Wallbox mit zuletzt bestätigtem AUS und elektrischer Ruhe blockieren andere laufende Ladungen nicht mehr pauschal. Die betroffene Wallbox bleibt bis zu gültigen aktuellen Quellen vom Start ausgeschlossen; alte Werte erzeugen kein Ladebudget. Offene Aufträge, Lastreservierungen, positive Last oder widersprüchliche Quellen behalten ihre Schutzwirkung. [Releasehinweise](docs/release-0.17.0-alpha.100.md).

### 0.17.0-alpha.99 (2026-10-19)

Sperren wegen verspäteter AUS- oder elektrischer Abschaltbestätigung lösen sich nach frischer, bestätigter Abschaltung automatisch. AUS-ACK, Leistung und alle Phasenströme sowie Verbindungs-, Fehler- und gegebenenfalls Phasenstatus müssen gültig sein. Andere Fehler bleiben verriegelt; jeder Neustart der Ladung durchläuft die regulären Freigaben und Schutzgrenzen. [Releasehinweise](docs/release-0.17.0-alpha.99.md).

### 0.17.0-alpha.98 (2026-10-19)

Eine frische Wallboxmessung auf dem alten Stromniveau bestätigt keine Stromerhöhung mehr allein aufgrund der 3-A-Toleranz. Nach einer zugelassenen Erhöhung müssen Leistung und die verwendeten Phasenströme einen Anstieg oder das erreichte neue Stromniveau belegen. Die bestehende Antwortfrist und Schutzgrenzen bleiben erhalten; nach Ablauf verhindert fehlende Antwort weiteres Hochregeln, bis echte Messwerte vorliegen. [Releasehinweise](docs/release-0.17.0-alpha.98.md).

### 0.17.0-alpha.97 (2026-10-19)

Bereits zugelassene Stromerhöhungen bei nachlaufender Wallboxmessung begrenzt halten: Die SMA-Messung kann die zusätzliche Ladung bereits enthalten, während go-e noch den vorherigen Strom meldet. Passendes ACK, unveränderte Fremdlastreserven, gültige Quellen und bestehende Antwortfrist bleiben erforderlich; echte Netzbezugsüberschreitungen und Schutzgrenzen reduzieren weiterhin. [Releasehinweise](docs/release-0.17.0-alpha.97.md).

### 0.17.0-alpha.96 (2026-10-18)

Begrenzte historische Recorder-Verlustepisoden im nächsten erhaltenen Original: Sitzung, Ereigniszeit, getroffene Anzahl-/Bytegrenze, abgelehnter Umfang sowie Queue-, Warte- und Appendkontext getrennt sichern. Vorhandenes Batch-Append und Kapazitätsgrenzen bleiben erhalten. Keine behauptete Performancekorrektur oder reale Verlustfreiheit. [Diagnose und Folgeprüfpunkte](docs/issue181-recorder-loss-episodes.md), [Releasehinweise](docs/release-0.17.0-alpha.96.md).

### 0.17.0-alpha.95 (2026-10-18)

PV-Bezugstoleranz gilt auch bei laufender Mindest-SoC-Ladung. Die Einstellung ist die gemeinsame Haltegrenze; Zuschalten mit 20 W Abstand statt halber Toleranz. Bei 100 W Einstellung kann 160 W Einspeisung durch einen 230-W-Schritt zu rechnerisch 70 W Bezug werden. Reale PV-Budgets, gemeinsamer Besitzer und Schutzgrenzen bleiben erforderlich. [Releasehinweise](docs/release-0.17.0-alpha.95.md).

### 0.17.0-alpha.94 (2026-10-18)

EHZ-Schichtungsgrenzen vor der gemeinsamen Wallboxzuteilung anwenden: nicht nutzbare kleine Heizanteile blockieren keinen Ladestrom mehr. Nutzbare Pflichtwaerme, reale Reserven und Schutzgrenzen bleiben erhalten. Neue Budgetdiagnose fuer angeforderten/nutzbaren Heizanteil. [Releasehinweise](docs/release-0.17.0-alpha.94.md).

### 0.17.0-alpha.93 (2026-10-18)

Nachkommafortschritt bei gerundet passender Fahrzeugmeldung erhalten statt ihn bei jedem Abruf zu verlieren. Vergleich zum Messzeitpunkt; bei Abweichung bleibt auch eine Abwärtskorrektur nach der Fahrt möglich. Keine neue Einstellung. [Releasehinweise](docs/release-0.17.0-alpha.93.md).

### 0.17.0-alpha.92 (2026-10-18)

Optionale SoC-Fortschreibung aus gemessenen Lade-kWh für jedes Fahrzeug, mit getrennten Diagnosewerten, persistenter zeitlich zugeordneter Basis und konservativer Behandlung von Neustarts, Abstecken und Zählerresets. Preisbilanz bleibt getrennt; Ausgang prüft die Schätzung unabhängig. [Releasehinweise](docs/release-0.17.0-alpha.92.md).

### 0.17.0-alpha.91 (2026-10-18)

Bestaetigten, real durch das Leistungsbudget gedeckten Wallboxstrom auch waehrend Mindest-SoC-Ladung halten. Verhindert das Absenken und erneute Anheben an der nominellen 1-A-Grenze. Harte Grenzen bleiben nominell, reale Defizite reduzieren weiterhin; keine zusaetzliche Bezugstoleranz fuer Pflichtladung. [Releasehinweise](docs/release-0.17.0-alpha.91.md).

### 0.17.0-alpha.90 (2026-10-18)

Neuer Admin-Reiter „Netzanschluss / §14a / EEBUS“ mit opt-in GZF-Berechnung aus fester Teilnehmertabelle, WP-/Klima-Zusammenfassung und >11-kW-Sonderformel. Erweiterte Faktorabweichungen und externe Binärkontakt-Budgets mit expliziter Einheit; LPC-Gesamtwerte bleiben unskaliert. Bestehende Festlimits und konservativer Bruttoschutz bleiben unverändert. Eigenstrom-/Netzbezugsbilanz aus #166 bleibt offen. [Releasehinweise](docs/release-0.17.0-alpha.90.md).

### 0.17.0-alpha.89 (2026-10-18)

Gemeinsame einstellbare PV-Bezugstoleranz im Reiter Echtzeitregelung: 50 W voreingestellt, 0–200 W. Ein einzelner laufender PV-Ladepunkt darf anhand frischer Messwerte um ein Ampere erhoehen, wenn die erwartete Abweichung oberhalb des Netzsollwerts innerhalb der halben Toleranz liegt. Zum Halten gilt die volle Toleranz. Alle Fahrzeuge und Heizstaebe behalten ihre nominalen Schutzreserven; keine neue Erhoehung ohne elektrische Antwort. [Releasehinweise](docs/release-0.17.0-alpha.89.md).

### 0.17.0-alpha.88 (2026-10-18)

Bestaetigten Ladestrom in der produktiven Mehrfahrzeugregelung bei frischer, vollstaendig durch das PV-Budget gedeckter realer Aufnahme halten, statt allein wegen der nominellen Softgrenze unnoetig zu reduzieren. Die Ausnahme ist auf Halten und hoechstens ein Ampere nominale Differenz begrenzt; Erhoehungen, neue Starts, gemeinsame Schutzgrenzen und volle Reserven fuer andere Verbraucher bleiben unveraendert. Fuer alle drei Wallboxen bei 1P/3P; keine neue Einstellung. [Releasehinweise](docs/release-0.17.0-alpha.88.md).

### 0.17.0-alpha.87 (2026-10-18)

Der lokale Recorder schreibt bis zu 16 Originale in einem begrenzten dauerhaften Paket. Datei-Synchronisation pro Original bleibt erhalten; Verzeichnis-Synchronisationen werden geteilt. Lesen erfolgt geordnet mit maximal vier gleichzeitigen Dateizugriffen. Die bisherigen RAM-/Journalgrenzen, SQL-Speichernachweise und Delta-Rekonstruktion bleiben erhalten. Statusdiagnose ergaenzt Recorder-Warteschlangenspitzen und letzte Schreib-/Lese-Paketzeiten. Bereits fehlende Records werden dadurch nicht wiederhergestellt. [Releasehinweise](docs/release-0.17.0-alpha.87.md).

### 0.17.0-alpha.86 (2026-10-18)

Sinkt das EHZ-Budget waehrend ein positiver Stellauftrag auf die Ausgabe wartet, kann der Adapter einen kleineren positiven Sollwert auf 100 W abgerundet erneut gegen alle aktuellen Grenzen pruefen und ausgeben. Der verworfene groessere Auftrag wird nicht gesendet; Sollanzeige und Reaktionsfrist folgen der tatsaechlich ausgegebenen Leistung. Ohne gueltigen positiven Ersatz oder bei Schutz-/Transportfehlern bleibt der bisherige sichere Fehlerpfad erhalten. Leistungsreserven werden nicht pauschal geloescht. Keine Aenderung von SQL, Regeltakten, §14a-Konfiguration oder Installation. [Releasehinweise](docs/release-0.17.0-alpha.86.md).

### 0.17.0-alpha.85 (2026-10-17)

Der produktive etwa 5-s-Schreibtakt setzt den EHZ-Stillstandsnachweis bei eindeutig zugeordneten, vollständig abgeschlossenen Nullwiederholungen nicht mehr ständig zurück. Eine ununterbrochene Nullbefehlsfolge erhält ihr elektrisches Plateau; eine Freigabe verlangt weiterhin den neuesten gültigen Reset und Transportabschluss sowie danach neue echte Nullproben aller drei Phasen, insgesamt mindestens drei unabhängige Probensätze über mindestens 15 s bzw. die längere konfigurierte Frist. Offene Wiederholungen pausieren die Freigabe; positive Befehle/Wirkung, unklare Herkunft, Fehler und ungültige Quellen bleiben gesperrt. `zeroProofStatus` unterscheidet Warten, Plateauaufbau und tatsächliche Sperrgründe. Keine Schreibunterdrückung und keine automatische Reservelöschung. Die lokale Recorder-Sättigung ist reproduziert, die produktive Ursache zwischen Quellenburst und lokaler Abarbeitungsverzögerung bleibt offen; keine Recorder-Kapazitäts- oder SQL-Änderung. [Releasehinweise und nächste SQL-Prüfpunkte](docs/release-0.17.0-alpha.85.md).

### 0.17.0-alpha.84 (2026-10-16)

Bei nur schreibbaren Modbus-EHZ-Sollregistern ist der anschliessende NULL-Reset erwartetes Schnittstellenverhalten. Der Ersatzweg fuer unbeobachtete Leistungsreserven kann einen eindeutig zugeordneten eigenen Nullbefehlsreset zusammen mit wiederholtem frischem elektrischen Stillstand aller drei Istregister verwenden. Mindestens drei Probensaetze ueber mindestens 15 s bzw. die laengere Settle-Zeit; Schreibcallback oder NULL allein reichen nicht. Ueberlappende/unklare Befehle, Fremdschreiber und ungueltige Messwerte halten die Reserve. Keine zusaetzlichen Aktor-/SQL-Aufrufe. [Nachweise und Grenzen](docs/release-0.17.0-alpha.84.md).

### 0.17.0-alpha.83 (2026-10-15)

Wiederholte numerische Altersfelder werden im kompakten Delta verlustfrei als `age-shifts` statt vieler langer Pfadoperationen gespeichert. Der aktuelle Decoder rekonstruiert exakt aus der vorherigen Basis, ohne aktuelle Uhrzeit oder Schaetzung. Alte Decoder erkennen diese Operation nicht und muessen solche Deltas als unbekannt behandeln; fuer neue Aufzeichnungen aktuellen Decoder verwenden. Quellenzeiten, NULL/ACK/q, Originalereignisse, Checkpoints und Verlustmarker bleiben erhalten. Die sofortige Quellenprobe wird nicht zusaetzlich in den Vorlauf kopiert; fruehere Proben bleiben erhalten. Grosse Recorder-Status-JSONs samt Delivery-Gesundheitsberechnung werden maximal einmal pro Sekunde veroeffentlicht; unveraenderte Diagnose-Skalare werden nicht nochmals geschrieben. Keine Aenderung von SQL-Grenzen, Schutzregelung oder Journal-Dauerhaftigkeit. [Releasehinweise](docs/release-0.17.0-alpha.83.md).

### 0.17.0-alpha.82 (2026-10-15)

Die exakte SQL-Bestaetigung fasst faellige benachbarte Prueffenster begrenzt auf zehn Sekunden, acht Aufgaben und 1.024 erwartete Identitaeten zusammen. Zeilen-/Antwortbytegrenzen und eine sequenzielle Abfrage je Durchlauf bleiben erhalten; bei Abschneidung oder Fehler werden die Fenster verkleinert und nicht erneut vergroessert. Das Journal validiert bis zu 512 exakte Einzelnachweise einer Antwort vollstaendig und fuehrt Gruppenbereinigung/Gesundheitsschreiben gemeinsam aus. Keine pauschale Speicherquittung, kein Weglassen von Originalereignissen. Neue Laufzeitfelder trennen Antwortbeobachtung inklusive lokaler Sperrverwaltung von anschliessender Nachweis-/Bereinigungsarbeit; sie messen keine reine Datenbanklaufzeit. [Releasehinweise](docs/release-0.17.0-alpha.82.md).

### 0.17.0-alpha.81 (2026-10-15)

Der SQL-Versand kann die bereits erlaubten vier State-Schreibaufrufe je fünf Sekunden mit jeweils höchstens 16 Originalen nutzen: maximal 64 Originalrecords statt insgesamt 16. Das lokale Lese-/Arbeitsbudget beträgt begrenzt 2 MiB, getrennt vom unveränderten Transportbudget von 512 KiB; jede kodierte Hülle bleibt unter 60 KiB. Eine sequenzielle Abfrage je Durchlauf, exakte SQL-Nachweise, Fehlerdrosselung und Sperren bleiben erhalten. Quellen, Befehle, Qualität und Ereignisse werden nicht ausgedünnt. Die reale nachhaltige Entlastung ist nach Installation separat nachzuweisen. [Releasehinweise](docs/release-0.17.0-alpha.81.md).

### 0.17.0-alpha.80 (2026-10-15)

Die SQL-Diagnose prüft im Fehlerbetrieb abwechselnd ein frisches Veröffentlichungsfenster und die bestehende Warteschlange. So kann ein nach dem Fehler neu gespeichertes Original rechtzeitig den unveränderten exakten Recovery-Nachweis liefern, bevor es hinter Altlasten veraltet. Asynchrone Speicherung erhält einen kurzen Settle-Spielraum. Alte Fenster werden weiter bedient; Frische-/Hash-/Session-/Sequenzprüfung, Backend-Sperren und Schreib-/Abfragegrenzen bleiben unverändert. Keine Änderung der Anlagenregelung. [Releasehinweise](docs/release-0.17.0-alpha.80.md).

### 0.17.0-alpha.79 (2026-10-14)

SQL-Transportframes enthalten verlustfrei komprimierte, Base64-kodierte Originalrecords und bleiben unter 60 KiB. Dadurch benötigen Nutzdaten keine verschachtelten JSON-Escape-Zeichen und unterschreiten die beobachtete 65.535-Zeichen-Grenze. Legacy-Records bleiben lesbar; beschädigte SQL-Einträge bleiben unbekannt. Ein Speichernachweis bestätigt weiterhin ausschließlich bytegenau rekonstruierte Originale mit Hash, Sitzung und Sequenz. Grenzen für Schreib-/Abfragezahl bleiben erhalten. [Releasehinweise](docs/release-0.17.0-alpha.79.md).

### 0.17.0-alpha.78 (2026-10-14)

Ein während eines SQL-Adapterupdates verwaister Diagnoseauftrag kann ohne NAS-Zugriff wieder aufgenommen werden: Nach belegtem Prozesswechsel prüft der EMS über den SQL-Adapter ausschließlich bestehende globale Prozesssicht und aktuelle Datenbankruhe. Fehlende Rechte, aktive Abfragen oder unbekannte Abschlussantworten bleiben gesperrt und werden in `Debug.Shadow.RecordSQLRecoveryStatus` erklärt. Keine Rechte-/Datenbankänderung, kein behaupteter Speichernachweis. Fehlgeschlagener Historienaufbau beim Start wird nach bestätigtem Fehlerabschluss höchstens dreimal mit mindestens 60 Sekunden Abstand erneut versucht; unbekannte laufende Abfragen verhindern Wiederholungen. [Releasehinweise](docs/release-0.17.0-alpha.78.md).

### 0.17.0-alpha.77 (2026-10-14)

Diagnoseoriginale werden verlustfrei in begrenzten SQL-Transportpaketen gebündelt. Bis zu 16 Originalrecords pro Versandrunde werden mit höchstens vier Schreibaufrufen alle fünf Sekunden übertragen; Abfragen bleiben sequenziell und der Fehler-Wiederanlauf gedrosselt. Die EHZ-Modusanzeige nutzt denselben Besitzvertrag wie der Wallboxtreiber, damit ein ausgeschalteter, noch verantworteter EHZ keine künstlichen Wechsel erzeugt. `Debug.Shadow.RecordDeliveryStatus` trennt Originalrecords, Transportaufrufe und SQL-Nachweise. Das bisherige Journal wird übernommen; Altersverluste bleiben unbekannt. [Releasehinweise](docs/release-0.17.0-alpha.77.md).

### 0.17.0-alpha.76 (2026-10-13)

`Control.RegulatorMode` zeigt die NVP-Freigabe getrennt vom Ausgangsbesitz in `Control.Mode`. Dies vermeidet künstliche Recorder-Moduswechsel. SQL-Nachweisfenster werden nach beobachtetem Abschluss fair weitergereicht, damit alte leere Fenster frische Recovery-Nachweise nicht verdrängen. Schutzgrenzen und Gerätebefehle bleiben unverändert. [Releasehinweise](docs/release-0.17.0-alpha.76.md).

### 0.17.0-alpha.75 (2026-10-11)

Bei frischen Fehlerlogs der konfigurierten SQL-Instanz wird eigener Diagnoseverkehr begrenzt: 60–300 Sekunden Pause, danach kleine sequenzielle Wiederanlaufversuche. Schatten-Skalarwerte werden während der Störung höchstens alle 30 Sekunden veröffentlicht; produktive Geräte- und Schutzregelung bleiben unverändert. Eine erfolgreiche Verbindung oder ein alter SQL-Datensatz beweist keine Erholung. Erst ein seit dem Fehler frisch und unabhängig nachgewiesener Originalrecord beendet die Drosselung. `Debug.Shadow.RecordSQLLastError` enthält dazu JSON `{error, backoff}`. Bereits bestehende lokale Puffer- und Aufzeichnungslücken bleiben ausdrücklich unbekannt. Die Änderung behebt keine Dateihandlegrenze des Datenbankservers und begrenzt nicht sämtliche anderen SQL-Quellen.

Details: [Releasehinweise alpha.75](docs/release-0.17.0-alpha.75.md).

### 0.17.0-alpha.74 (2026-10-11)

- EHZ-Reservierungen verlangen nicht mehr zwingend exakt die nominelle elektrische Stufenleistung: mindestens drei frische Messungen einer stabilen positiven Stellwirkung über mindestens 15 Sekunden (oder die längere konfigurierte Rückmeldefrist) dürfen eine begrenzte Unterantwort belegen. Toleranz je Phase höchstens konfigurierte Toleranz, 300 W und 15 % des reservierten Auftrags. Einzelwerte, starke Unterantwort, Schwankungen, Zeitlücken und ungültige Qualität reichen nicht. Die nominelle Reserve bleibt bis zur später belegten Rücknahme bestehen.
- Eine alte, zuvor nicht elektrisch bestätigte Reserve kann alternativ mit frischem bestätigtem Null-Sollwert nach abgeschlossenem Nulltransport und mindestens drei neuen Nullmessungen auf allen drei Phasen über dieselbe Mindestfrist freigegeben werden. NULL, bloßer Schreibabschluss und Zeitablauf allein reichen weiterhin nicht. Neuauftrag, Zuordnungswechsel, Neustart und ungültige Quellen verwerfen den neuen Nachweis.
- `OutputReservationState_JSON` unterscheidet nominell gemessene Stellwirkung, stabil begrenzte Unterantwort und die alternative Nullfreigabe samt Zeitgrenzen. Diese Prüfung sendet selbst keine Aktorbefehle. HA-/§14a-/Temperatur-/9-kW-Grenzen bleiben bestehen.
- Der beobachtete Altbestand von 3.000 W mit `seenAt=[0,0,0]` wird nicht pauschal gelöscht: bei NULL-Sollrückmeldung fehlt weiterhin ein automatischer Rücknahmenachweis. Ziel ist mehr nutzbarer Eigenverbrauch nach belastbarer Rückmeldung, keine Garantie von 100 % Eigenverbrauch. [Releasehinweise](docs/release-0.17.0-alpha.74.md).

### 0.17.0-alpha.73 (2026-10-11)

- Der lokale Diagnosepuffer hat jetzt eine Frist von 24 Stunden ab lokaler Speicherung. Bei Neustart wird dafür die unveränderte Dateizeit verwendet. Die gesamte Kette muss alt sein; aktuelle Delta-Basen bleiben erhalten. Die Wartung entfernt höchstens eine alte Kette pro Minute, der Abbau kann daher schrittweise erfolgen.
- Nicht bestätigte Altbestände dürfen nach Ablauf entfernt werden, aber ausschließlich mit zuvor dauerhaft geschriebener Verlustmarkierung. Dies ist kein SQL-Speichernachweis. Session, Sequenz- und Ereignisgrenzen, Umfang und unbekannte SQL-Abdeckung bleiben im letzten Bereinigungsnachweis sichtbar; kumulative Zähler überleben Neustarts.
- `Debug.Shadow.RecordJournalOldestAge_s`, `RecordJournalExpired` und `RecordJournalLastExpiry` zeigen Alter und Bereinigung. `RecordJournalStatus` enthält außerdem die Frist und den kumulativen unbestätigten Anteil. Leeres Journal hat kein fiktives Alter.
- SQL-Historie und produktive Steuerung bleiben unverändert. Ein unbekannter SQL-Abschluss bleibt auch nach Altersbereinigung gesperrt. Beschädigte Dateien werden nicht automatisch gelöscht. [Releasehinweise](docs/release-0.17.0-alpha.73.md).

### 0.17.0-alpha.72 (2026-10-11)

- Gleichwertige gültige Qualitätswerte (fehlendes `q` und `q=0`) lösen keine künstlichen Ereignisfenster aus; originale Quellenmetadaten bleiben erhalten.
- Bei voller lokaler Journal-Kapazität pausieren aussichtslose Append-/Encode-Versuche. `Debug.Shadow.RecordBackpressure` zeigt die Pause; fehlende Records bleiben durch Sequenz-/Verlustzähler unbekannt. Verlustmeldungen werden gebündelt. Nach unabhängig freigewordenem Platz startet die Aufzeichnung mit einem neuen Snapshot.
- Ein abgeschlossener SQL-Fehler verkleinert das nächste Nachweisfenster und Limit. Eine bloße Zeitüberschreitung ohne Backend-Abschluss erlaubt weiterhin keine neue Abfrage, auch nicht nach Neustart.
- Keine Änderung von Leistungsregelung, Freigaben, SQL-Konfiguration oder Journalgröße. Bereits fehlende Historie wird nicht rekonstruiert oder als beobachtet ausgegeben. [Releasehinweise](docs/release-0.17.0-alpha.72.md).

### 0.17.0-alpha.71 (2026-10-10)

- Ausgewählte Originalquellen auch in ruhigen Abschnitten kontinuierlich in begrenzten Batches aufzeichnen; Quellenvertrag, NULL, Rohzeiten und ACK/q erhalten. Vollcacheframes und Intervallstatistiken bleiben von einzelnen Rohproben getrennt.
- Dauerhaftes privates Journal mit begrenzter Kapazität und Neustart-Replay; vollständige Checkpointketten erst geschlossen und nach unabhängigen SQL-Identitäts-/Hashnachweisen entfernen. State-Veröffentlichung, lokaler Abschluss, SQL-Speicherung und reale Aktorwirkung getrennt ausweisen.
- Kleine sequenzielle Historyfenster, begrenzte Teilung und vollständige Abrufdiagnose; unbekannter Backendabschluss sperrt weitere Anfragen auch nach Neustart. Optionale passive Pumpenquellen beginnen mit leerer Liste. Grenzen und offene Betriebsabnahme: [Releasehinweise](docs/release-0.17.0-alpha.71.md).

### 0.17.0-alpha.70 (2026-10-10)

- SunEnergy-Mehrkopfmodus nutzt zusammenhaengende Original-Kopfdaten automatisch fuer SoC, AC-Leistung und wirksame Leistungs-/SoC-Grenzen in der Prognose. Alte manuelle SOC-/Leistungszuordnungen werden in diesem Modus ausgeblendet.
- Optionale Kapazitaetsberechnung aus Online-Packanzahl und ausdruecklich bestaetigter kWh-Packgroesse; manuelle Kapazitaet bleibt als bestehende Voreinstellung erhalten. Fehlende Werte erzeugen keinen Ersatz-SoC und keine erfundene Kapazitaet.
- Begrenzte Profil-Diagnosen und eigener Gueltigkeitsstatus der Speicherprognose ergaenzt. Freigaben, EMS-Ziele und zusaetzliche Leistungsgrenzen bleiben erhalten. Details: [Releasehinweise](docs/releases/0.17.0-alpha.70.md).

### 0.17.0-alpha.69 (2026-10-10)

- Optionale Anbindung von einem, zwei oder drei Köpfen über den unveränderten SunEnergy-Standardadapter; SoC- und Kapazitätsausgleich bei Laden und Entladen.
- Zusammengehörige GS-/AC-GP-Rückmeldung je Kopf, gemeinsame Leistungsgrenzen und sichere schrittweise Umverteilung; unbekannte Quellen und offene Stopps behalten ihre Verantwortung und Reserve.
- Admin-Einrichtung und begrenzte Kopfdiagnosen ergänzt; bestehende Einzelkopfzuordnung und ausgeschaltete Freigaben bleiben erhalten. Details: [Releasehinweise](docs/releases/0.17.0-alpha.69.md).


Die folgenden Abschnitte bleiben als Entwicklungsgeschichte erhalten. Angaben wie „ausschließlich nacheinander“, alte Timer, damalige Defaultwerte oder „nur Simulation“ beschreiben **den jeweiligen Versionsstand**, nicht pauschal alpha.67. Für aktuelle Bedienung gilt die Admin-Anleitung oben. Historische Detailbeispiele sind vor Verwendung mit aktuellem Code und eigenen Objekten abzugleichen.

## Neu in 0.17.0-alpha.67 – Ziel-SoC-Übergabe und Wallbox-Leerlauftoleranz

Ein reguläres Ladeende durch Ziel-SoC kann im Parallelbetrieb die qualifizierte Übergabe an das nächste berechtigte Fahrzeug vorbereiten. Ein zweiter vollständiger Starttimer entfällt nur nach unabhängig bestätigtem AUS und danach bestätigter elektrischer Ruhe des bisherigen Fahrzeugs sowie gültigem realem Startbudget und bestätigter Phase des Empfängers. Die tatsächliche Leistungsreserve wird nicht vorzeitig freigegeben. Gewöhnliche Starts behalten ihre eingestellte Verzögerung.

Eine abgeschlossene Ausgangsübernahme nach Neustart erhält einen begrenzten Nachweis für den aktuellen Prozess. Der Regler revalidiert diesen anhand der frischen Befehls- und elektrischen Antwort; gespeicherte Aktivflags allein qualifizieren keine verkürzte Übergabe. Der Nachweis wird in der produktiven Diagnose mitgeführt.

Beim EQE führte am 10.10.2026 ein gültiger Leerlaufwert von −0,01 kW um 10:46:29.623 zur ungültigen zentralen Zuteilung und zum EMS-AUS um 10:46:32.034 (Europe/Berlin). Der Wallbox-Ausgang akzeptierte die bereits bestehende −20-W-Toleranz, die zentrale Phasenbudgetprüfung dagegen nicht. Diese Prüfung verwendet jetzt dieselbe Wallbox-Normierung; Rohwert, Quellenqualität und Altersgrenzen bleiben erhalten, größere negative Werte bleiben ungültig. Die qualifizierte Übergabe hält ihr notwendiges logisches Mindestbudget auch während einer begrenzten Phasenvorbereitung. Ein passendes Modbus-Schreibecho ist keine Phasenbestätigung; EIN setzt weiterhin einen unabhängigen Phasen-ACK voraus. [Releasehinweise und Prüfpunkte](docs/releases/0.17.0-alpha.67.md).

## Neu in 0.17.0-alpha.66 – Ungenutzte Wallbox im Parallelbetrieb bestätigt AUS

Eine alte Leerlaufausnahme für den sequenziellen Betrieb war auch im Parallelmodus wirksam: Während ein ausgewähltes Fahrzeug bereits lud, konnte eine nachweislich abgesteckte andere Wallbox ihre physische Freigabe behalten. Beim späteren Anstecken konnte das Auto dadurch vor der nächsten Rückmeldung kurz laden, obwohl Benutzerfreigabe und EMS-Ziel AUS waren. Im Parallelbetrieb erhält diese ungenutzte Wallbox jetzt den vorhandenen bestätigten AUS-Ablauf; die laufende Ladung wird durch dessen vorübergehenden Besitz allein nicht gestoppt. Leistungsreserven bleiben bis zum frischen unabhängigen AUS-ACK und zur danach bestätigten elektrischen Ruhe erhalten.

Anlass war der Mii am 10.10.2026: erste positive Messung um 09:39:40 mit 1,32 kW, EMS-AUS um 09:39:42.145, unabhängiger AUS-ACK um 09:39:42.302 und erste aufgezeichnete elektrische Ruhe um 09:39:55.389/411 (Europe/Berlin). Die etwa 15-s-Pollauflösung belegt keine exakte physische Ladedauer. Der Ursprung der älteren physischen EIN-Freigabe ist weiterhin unbekannt; im untersuchten Ereignisfenster wurde kein EMS-EIN-Befehl gefunden.

Die Regressionen prüfen den vollständigen Parallel-Tick mit der ungenutzten Wallbox vor und nach dem aktiven Fahrzeug in der Geräteliste, verzögerte Bestätigung/Ruhe, erneutes Anstecken sowie Schreib- und Betriebsgrenzen. Die sequenzielle Ausnahme bleibt unverändert. Reale Abnahme erst nach manueller Installation anhand der Befehls-, ACK- und Leistungskette; keine zugesagten Scorepunkte. [Releasehinweise und Prüfpunkte](docs/releases/0.17.0-alpha.66.md).

## Neu in 0.17.0-alpha.65 – Direkte Prioritätsübergabe im Parallelbetrieb

Eine gültige manuelle Priorität kann bei knappem realem Budget eine optionale laufende Ladung kontrolliert an das bevorzugte berechtigte Fahrzeug übergeben. Der bisherige Ausgang erhält AUS, ohne erst Mindestlaufzeit oder PV-Mangel-Ausschaltverzögerung abzuwarten; seine gemessene bzw. reservierte Leistung bleibt jedoch bis zum frischen AUS-ACK und zur bestätigten elektrischen Ruhe gebunden. Bestehende Mindest-SoC-, Abfahrts- und manuelle Mindestbedarfe bleiben geschützt. Wenn das aktuelle gemeinsame Budget beide Fahrzeuge versorgen kann, wird keine zusätzliche Abschaltung allein für die Prioritätsänderung erzwungen.

Eine in dieser Sitzung mit realer Antwort vom inaktiven zum aktiven Zustand beobachtete EMS-Ladung kann ihre Startqualifikation für diesen begrenzten Wechsel übertragen. Das nächste Fahrzeug benötigt dann keinen zweiten vollständigen Start-Countdown; tatsächliches Budget, Startreserve, Quellenqualität, Freigabe und bestätigte Phase bleiben Voraussetzung. Ein laufender Cachewert nach Neustart liefert keine solche Qualifikation. Eine bereits gesetzte manuelle Priorität darf nach sicherer Übernahme des bisherigen Ausgangs trotzdem einen kontrollierten Wechsel anfordern; ohne beobachtete Startfolge gilt danach die volle Startverzögerung. Die Anforderung ist auf höchstens fünf Minuten begrenzt und wird bei unverändert gescheiterter Auswahl nicht ständig erneuert. Geänderte Priorität, fehlende oder veraltete Belege und verlorenes Budget widerrufen die Vorbereitung. Nach bestätigtem AUS wird die nächste Startphase mit dem freien realen Budget gewählt; ein erforderlicher 3P-/1P-Wechsel benötigt vor EIN seinen Modus-ACK. Die vorhandene Abschalt-/Fehlerverriegelung bleibt wirksam.

Diese Änderung bedeutet keine reale Übergabe-Abnahme und keine zugesagten Scorepunkte. Softwaretests prüfen den Ablauf mit verzögerten Rückmeldungen in der vorhandenen WB2-Testanlage; die reale EQV-Übergabe mit dieser Version bleibt offen. Nach manueller Installation muss die reale Befehls-, ACK-, Leistungs- und Phasenfolge erneut geprüft werden. [Releasehinweise und Prüfpunkte](docs/releases/0.17.0-alpha.65.md).

## Neu in 0.17.0-alpha.64 – Rohquellen bündeln, Recorder-Warteschlange entlasten

Dichte Live-Diagnose erstellt nicht mehr für jedes einzelne SMA-/go-e-Pollsignal einen vollständigen Cache-Datensatz. `recording.sources` bündelt originale Quellenproben bis etwa eine Sekunde oder eine Puffergrenze erreicht ist. Zeitstempel (`ts`, `lc`), Empfangszeit, ACK/q, NULL und Sample-Sequenz bleiben erhalten. Stellbefehle, wichtige Quellen-/Qualitätswechsel und Ausgangsbestätigungen bleiben unmittelbar. Vorereignisse verwenden ebenfalls größere begrenzte Gruppen, damit ein gültiger voller 4096-Proben-/1-MiB-Vorpuffer nicht bereits durch seine Aufteilung die 128er-Record-Warteschlange überfüllt. Zielgröße je Gruppe: 128 Proben oder 32 KiB Rohproben; eine einzelne größere Probe kann darüber liegen, der Vorpuffer bleibt insgesamt begrenzt.

Bereits als Rohgruppe abgegebene Proben werden bei überlappenden Ereignisfenstern nicht erneut als Vorlauf kopiert. Für den Vergleich von Stoppgründen werden veränderliche Zahlen ausgeblendet; die vollständigen Originalgründe bleiben in den Datensätzen erhalten. Semantische Gründe, Zustände, Frische-/Schutzwechsel und Timergrenzen bleiben erkennbar. Unversendete Rohgruppen werden beim Beenden als diagnostischer Pufferverlust gezählt; ein Neustart garantiert keinen gespeicherten Restpuffer. Persistierungs-/Queueverluste bleiben explizit. Diese Korrektur ändert keine Regelung, Schutzfristen, Stellbefehle oder SQL-Einstellungen. Reale RAM-Ersparnis und SQL-Abdeckung müssen nach Installation neu gemessen werden.

## Neu in 0.17.0-alpha.63 – langsame Diagnosequellen

Normale minuetliche Temperaturupdates loesen kein dauerhaftes dichtes Fenster aus. Reine Diagnose-Gap-Trigger unterscheiden schnelle Leistung-/Stellsignale (10 s) von sonstigen analogen Quellen (120 s); dies aendert keine operative Frist, Quellenvalidierung oder Schutzregel. ACK/q-/NULL-Wechsel und operative Frischegrenzen bleiben sofort sichtbar.

## Neu in 0.17.0-alpha.62 – ereignisorientierte Live-Diagnose

Produktive DecisionRecords werden im ruhigen Betrieb alle 30 Sekunden statt bei jedem Messupdate geschrieben. Befehle, Freigaben, ACK-/Qualitaetswechsel, Schutz- und Timergrenzen bleiben sofort sichtbar. Ein diagnostischer Ringpuffer (maximal 1 MiB / 4096 Samples) sichert bei Ereignissen bis zu 60 Sekunden vorherige rohe Quellenupdates; danach wird fuer 120 Sekunden dicht aufgezeichnet. Ueberlappende Vorlaeufe werden nach Sample-Sequenz dedupliziert. Neustarts erfinden keinen Vorlauf; Kapazitaetsverluste sind explizit markiert.

`recording.interval` enthaelt pro beobachteter Quelle Anzahl, ACK-/q-/Wert-gueltige und ungueltige Samples, numerisches Minimum/Maximum/Mittel, Originalzeitgrenzen und interne sowie Rand-Messluecken. Diese Stichprobenstatistik ist keine kontinuierliche Gueltigkeitsquote und keine Energieintegration. `recording.pre_event` enthaelt rohe Quellenbeobachtungen mit originalem `state.ts`, `lc`, ACK/q und Empfangszeit; es sind keine nachtraeglich beobachteten vollstaendigen Reglerentscheidungen. `sampling` beschreibt Aufloesung, Zeitfenster und Pufferverluste im Record. Alte Recordformate bleiben dekodierbar.

Regelung, Aktorbefehle, Schattenmodell und SQL-Einstellungen bleiben unveraendert. Aktive Regelvorgaenge mit vielen Befehlen koennen weiterhin dicht sein. Die Aenderung reduziert neue ruhige Aufzeichnungen; sie entfernt keine alten Daten und beweist weder die Ursache der Connector-Abbrueche noch eine reale Betriebsabnahme. Die bisherigen SQL-Skalarhistorien werden nicht umkonfiguriert.

## Neu in 0.17.0-alpha.61 – begrenzte Anzeige-Schreiblast

Grosse abgeleitete Forecast-/Plan-/Chart-JSONs behalten bei langsamer Persistierung nur einen laufenden Schreibvorgang und den neuesten wartenden Wert. Stellbefehle, Schutz-/Freigabewechsel, Reservierungen und DecisionRecords bleiben geordnet. Unveraenderte Diagnoseverlaeufe werden nicht erneut vollstaendig serialisiert; neue Ereignisse, ergaenzte Stoppgruende und Leistungspunkte bleiben erhalten. Die reale RSS-Ersparnis muss nach Installation gemessen werden; kein Nachweis eines behobenen Speicherlecks oder vollstaendigen 24-h-SQL-Abrufs.

## Neu in 0.17.0-alpha.60 – Stromantwort und sichere Ausgangsreservierung

Auch bei paralleler Mindestladung verwendet die laufende PV-Zuteilung die gemessene Fahrzeugleistung. Im Parallelbetrieb benötigen neue Stromerhöhungen ein frisches, ausreichendes Netzbudget und eine neue elektrische Antwort beziehungsweise einen ausdrücklich abgelaufenen Antwortzustand. Während einer offenen parallelen Antwort bleibt ein bereits gesendeter Befehl nur innerhalb der gemessenen Budget- und Schutzgrenzen erhalten. Echte Leistungsdefizite im Parallelbetrieb und sämtliche Hausanschluss-/§14a-/Gerätegrenzen reduzieren sofort. Quellenzeiten, Budgetbetrag und feste Antwortfrist stehen in der bestehenden Stromdiagnose und den DecisionRecords.

Die EHZ erhält den ersten Transportabschluss einer unveränderten Nullfolge; zyklische Nullbefehle verschieben ihn nicht. Eine Ausgangsreserve sinkt weiterhin erst nach unabhängig belegter voller Stellwirkung und späterer physischer Reduktion. Die historische, nie voll bestätigte 3-kW-Reserve wird durch einen NULL-Sollwert oder bloße Nullmessungen nicht automatisch freigegeben. Der Status nennt den fehlenden Nachweis. Das lesende Abrufwerkzeug archiviert begrenzte SQL-Fenster und prüft Sitzung, Sequenz, Vollbasis und Duplikate; unbekannte Daten bleiben unbekannt.

Die 117 historischen EQE-Befehle aus alpha.58 sind einzeln aufgearbeitet; der betroffene alpha.59-Codepfad wurde unverändert reproduziert. Vollständige Tageslesbarkeit, echte Regelruhe nach Installation und die reale alpha.59-Peer-Wechselabnahme bleiben offen. [Stromregelung](docs/issue123-current-response.md), [EHZ-Sicherheitsvertrag](docs/issue123-ehz-reservation.md), [SQL-Abrufgrenzen](docs/issue123-recorder-access.md). Keine automatische Installation oder Livefreigabe; Score unverändert 69/100.

## Neu in 0.17.0-alpha.59 – Begonnene Mindestladung erhalten

Eine bereits autorisierte, begonnene einphasige Mindest-SoC-Ladung behält ihr eigenes Mindestbudget, wenn ein anderes Fahrzeug seinen Mindest-SoC erreicht und noch Leistung während der Abschaltung reserviert. Die Reservierung gilt nur innerhalb der festen Befehls- und Fahrzeugreaktionsfristen. Sie verhindert den zusätzlichen Startabbruch durch diese weiche Budgetänderung. Ein neuer ON-Befehl oder eine Erhöhung wartet weiterhin auf die erforderlichen unabhängigen AUS- und elektrischen Rückmeldungen; Hausanschluss-, §14a-/Geräte- und Quellenprüfungen bleiben wirksam.

`Devices.Wallbox0/1/2.OutputStartReservation_JSON` und die produktiven DecisionRecords zeigen Startstufe und ursprüngliche Frist. Eine Reservierung beweist keine reale Ladeleistung. [Belegtes Ereignis, Regressionen und nächste SQL-Prüfung](docs/pending-minimum-start.md). Installation und reale Abnahme erfolgen getrennt.

## Neu in 0.17.0-alpha.58 – Temperaturquellen nachvollziehbar bewerten

Fehlende, veraltete, unbestätigte oder unplausible EHZ-Temperaturen werden als `null` statt als scheinbare 0 °C angezeigt. Ein bestätigter gültiger 0-°C-Wert bleibt 0. `Devices.MyPV_DHW.TemperatureValid` und `TemperatureSources_JSON` nennen die betroffene Quelle, Rohwert, Quellen- und Änderungszeit (`ts`/`lc`), Alter, ACK, Qualität und Fehlergrund. Die produktiven DecisionRecords erhalten die vollständige strukturierte Diagnose und unbekannte Werte auch im kompakten Replay. Reine Altersfortschreibung wird höchstens minütlich veröffentlicht; echte Quellen- und Qualitätswechsel sofort.

Ein unveränderter Sensorwert mit echter neuer Quellenbestätigung bleibt gültig. Der Adapter erneuert keine fremden Zeitstempel. Die vorhandenen Temperatur-, Verbindungs-, Hausanschluss- und §14a-Grenzen sowie Wallboxtimer bleiben maßgeblich. [Diagnosevertrag, Regressionen und nächste Betriebsprüfung](docs/temperature-source-diagnostics.md).

## Neu in 0.17.0-alpha.57 – Wärmepumpe und Admin vorbereiten

Der Reiter **Wärmepumpe** trennt normierte W-/kW-Leistungsmessung mit Messumfang, optionale Verbindungs-/dekodierte SG-Ready-Rückmeldung, passive SG-Ready-2/3/4-Empfehlungen und getrennte Heiz-/Kühlboostwünsche. MAX benötigt eine eigene Freigabe und höhere PV-Hysterese. REDUCED ist weiterhin keine Abschaltung; eine automatische Preissperre in Zustand 1 ist noch nicht implementiert. Unbekannte Messwerte bleiben null, nur bestätigte gültige Nullmessungen sind 0 W.

SG Ready 4 beeinflusst den Stiebel-Kühlbetrieb nicht. Ein eigener Kühlwunsch benötigt bestätigten Kühlbetrieb, frische Raum-/Taupunkt-/Vorlaufdaten, tatsächlichen PV-Spielraum und eine Taupunktgrenze. Boostwünsche verfallen bei ungültigen Daten, Master AUS oder aktiver/ungültiger Netzbetreiberbegrenzung. Für das gemeinsame §14a-/LPC-Restbudget ist eine gültige vollständige WP-Messung erforderlich; eine reine Invertermessung reicht nicht. Der gewöhnliche SMA-Netzfluss enthält den WP-Verbrauch bereits.

Alle WP-Ausgaben bleiben **interne Empfehlungen**; es wird kein ISG-/Modbus-/KNX-Ausgang geschrieben. Alle neuen Freigaben sind standardmäßig AUS. Ungeklärte Einheit und Kodierung von Register 4259 werden nicht geraten. [Admin, Diagnoseobjekte, Registergrenzen und nächste Betriebsprüfung](docs/heatpump-preparation.md). Softwaretests ersetzen keine reale WP-Abnahme.

## Neu in 0.17.0-alpha.56 – Netz-Mindestladung ohne Nachlauf beenden

Erreicht eine beobachtete Mindest-SoC-Ladung ihren Mindestwert und besteht kein weiteres nutzbares PV-/Preisbudget oder anderer Pflichtladebedarf, sendet der Produktivausgang AUS ohne die eingestellte Mindestlaufzeit oder Ausschaltverzögerung abzuwarten. Im Parallelbetrieb wird dafür der unabhängig ausgewiesene PV-Anteil verwendet; Pflichtnetzladung anderer Fahrzeuge ist kein PV-Nachweis. Eine vor der SoC-Kante berechnete Zuteilung wird erst nach dem nächsten normalen Budgettakt beurteilt.

Bei genügend PV oder einer anderen gültigen Ladepflicht wird weitergeladen. Nach belegter PV-Fortsetzung oberhalb Mindest-SoC behalten spätere Leistungsdellen die normalen Timer, beispielsweise 600 s. Ziel-SoC, Schutzgrenzen, AUS-Rückmeldung und elektrische Ruhe bleiben maßgeblich. Ein Neustart oberhalb Mindest-SoC erfindet keinen früheren Mindestabschluss. [Verhalten, Regressionen und nächste SQL-Prüfung](docs/minimum-grid-charge-end.md).

## Neu in 0.17.0-alpha.55 – Mindestladung während des Peer-Nachlaufs

Eine bereits bestätigte, laufende einphasige Mindest-SoC-Ladung behält ihr Mindestbudget, wenn ein anderes Fahrzeug seinen Mindest-SoC erreicht und während der Ausschaltverzögerung noch Leistung reserviert. Die auslaufende Wallbox darf ihre eingestellte Verzögerung durchlaufen; die weiterhin benötigte Mindestladung wird dadurch nicht ebenfalls zum Stopp gezwungen. Reale Hausanschluss-/§14a-/Gerätegrenzen und sämtliche offenen Leistungsreservierungen bleiben maßgeblich. Die Ausnahme gilt weder für neue Starts noch für unbestätigte Rückmeldungen oder Phasenwechsel. [Belegtes Nacht-Ereignis, Regressionen und nächste Betriebsprüfung](docs/parallel-minimum-retention.md). Keine automatische Installation oder zugesagten Scorepunkte.

## Neu in 0.17.0-alpha.54 – go-e-Stoppdiagnose und bleibende Sperre

Unabhängige, auf fünf Sekunden begrenzte Direktlesungen ergänzen go-e-Telemetriestopps und AUS-Timeouts im bestehenden Diagnosezustand und DecisionRecord. Quellenzeit, EMS-Empfang und Direktleseuhr bleiben getrennt; der Schutzstopp wartet nicht und der operative Cache wird nicht aufgefrischt. Spät bestätigtes AUS mit elektrischer Ruhe wird ausdrücklich als weiterhin gesperrt angezeigt. Keine automatische Entriegelung oder Fristverlängerung. [Prüfbericht und SQL-Abnahme](docs/issue116-goe-stop-diagnostics.md).

## Neu in 0.17.0-alpha.53 – Parallele Mindestladung und Prioritätsverteilung

Mehrere angeschlossene, freigegebene Fahrzeuge unter ihrem gültigen Mindest-SoC erhalten gemeinsam eine Grundladung, grundsätzlich 6 A einphasig. Danach bekommt das bevorzugte Fahrzeug die verfügbare Mehrleistung bis zu seiner wirksamen Grenze; nutzbarer Rest geht an die nächsten Fahrzeuge. Auch oberhalb des Mindest-SoC sind parallele PV-Ladungen bis zum jeweiligen Ziel-SoC möglich. Ohne Wärmebedarf kann das Fahrzeugbudget vollständig für die Autos verwendet werden. Explizite manuelle Mindestströme bleiben wirksam; die alten automatischen 10-/16-/25-A-SoC-Stufen werden in dieser Parallelpolitik nicht als gemeinsame Grundladung erzwungen.

Die neue Admin-Option **Wallboxen allgemein → Wallboxen parallel laden** ist im Paketstandard aktiviert. Bei ausgeschalteter Option gilt weiterhin der sequenzielle Betrieb. Eine alte Konfiguration ohne den neuen Wert verwendet den sequenziellen Fallback; den tatsächlich angezeigten Wert nach einer manuellen Installation prüfen. Master Control und Gerätefreigaben werden dadurch nicht aktiviert.

Gemeinsame Hausanschluss-/§14a-/Gerätegrenzen, offene Befehlsreserven und reale Phasen-/Fahrzeugantworten begrenzen jede Zuteilung. Eine Stromreduzierung gibt Leistung erst nach bestätigter elektrischer Antwort frei. Vor 1P→3P wird erforderlichenfalls zuerst der Strom gesenkt; eine noch zurückgehaltene Phasenanforderung startet keine neue Phasenhaltezeit. Heizstab-Eigenreserven und koordinierte Batterieanteile werden nicht doppelt vom gemeinsamen Budget abgezogen.

Prognose, isoliertes Schattenmodell und kompakte produktive DecisionRecords enthalten die gemeinsame Teilnehmerliste und Zuteilung. Positive Ziele sind kein Nachweis realer Ladung. [Einstellung, Beispiele, Diagnose und nächste Betriebsprüfung](docs/parallel-wallbox-charging.md). Keine automatische Installation; Softwaretests ersetzen keine reale Mehrfahrzeugabnahme und begründen keine Scorepunkte.

## Neu in 0.17.0-alpha.52 – Einheitlich 30 s für SMA-Netzquellen

Gesamtbezug/-einspeisung, die getrennten Bezugs-/Einspeiseleistungen von L1–L3 und der Hausanschluss-Stromfallback verwenden jetzt durchgehend höchstens 30 s Quellenalter. Wallbox-, EHZ- und Echtzeitregelung sowie die entsprechenden Produktiv-, Schutz- und Schattendiagnosen verwenden denselben Vertrag. Die optionale Speicher-/Heizpufferregelung und passive Wärmepumpenempfehlung verwenden für diese Netzquellen ebenfalls 30 s. Bisher galten für den Wallbox-Gesamtnetzwert bereits 30 s, für dessen Hausphasen jedoch 15 s und für den direkten EHZ-Netzregler 10 s; andere Verbraucher hatten wiederum eigene Grenzen. [Der Vertragsvergleich](docs/sma-source-freshness.md) weist diese getrennt aus.

Anlass war der belegte EQV-Stopp unter alpha.51 am 08.10.2026 um 10:21:04: L3-Bezug und -einspeisung waren laut EMS etwa 16 s alt und überschritten deren bisherige 15-s-Grenze. Die neue Grenze vermeidet ausschließlich diesen widersprüchlichen Frischevertrag. Fehlende, nichtnumerische, unbestätigte, qualitätsungültige, unplausible oder mehr als 30 s alte Netzquellen bleiben gesperrt; Quellenzeiten und bestehende Uhrtoleranzen werden nicht verändert. Geräte-, Phasen-ACK-, Fahrzeugreaktions- und Regeltaktfristen bleiben separat.

Bei Hausphasen-Quellenfehlern ergänzt der Wallboxausgang jetzt ebenfalls die vorhandene asynchrone ioBroker-Direktlesung. Sie dokumentiert Quellenzeit, ACK, Qualität und EMS-Empfang, ohne den operativen Cache zu erneuern oder eine Schutzentscheidung zu verzögern. Der Ursprung ausbleibender Updates bleibt offen; weder SMA-Sendestopp noch tatsächliche Überlast sind durch das Ereignis belegt. [Frischevertrag, Ereignis und nächste reale Prüfung](docs/sma-source-freshness.md). Keine automatische Installation oder Anlagenänderung; Softwaretests ersetzen keine Betriebsabnahme.

## Neu in 0.17.0-alpha.51 – Keine Ladepause durch eine belegbar abgesteckte Wallbox

Eine fremde Ladefreigabe einer abgesteckten Wallbox beendet eine bereits aktive, ausgewählte EMS-eigene Ladung nicht mehr, wenn frische reale Rückmeldungen eindeutig „kein Fahrzeug“ und elektrische Ruhe bestätigen. Die Ausnahme erfordert ACK und gültige Qualität, eine gültige Verbindung, Gerätefehlerstatus 0, höchstens 20 W Leistung und auf jeder Phase höchstens 0,5 A. Fahrzeugstatus, Leistung und alle Phasenströme müssen nach der tatsächlichen ON-Kante der fremden Freigabe beobachtet worden sein. Eine bloß modellierte Nullantwort genügt nicht.

Die abgesteckte Wallbox erhält in diesem eng begrenzten Fall auch keinen administrativen Abschaltauftrag, der die laufende Ladung anschließend über eine vorübergehende Eigentümerschaft sperren würde. Bei weiterhin bestätigter Freigabe und Anstecken, gemessener Last, veralteten oder unbekannten Ruhebelegen sowie offenen Peeraktionen gilt wieder die normale Sequenzverriegelung. Neue Starts benötigen weiterhin bestätigtes AUS und elektrische Ruhe der anderen Wallboxen. Start-, Stopp- und Mindestlaufzeiten sowie Schutzgrenzen bleiben erhalten.

Anlass war der reale EQV-Stopp am 08.10.2026 um 08:50:32 nach einer EQE-Freigabemeldung bei bereits bestätigtem „kein Fahrzeug“ und 0 W. Der Ursprung dieser Freigabemeldung ist weiterhin ungeklärt. [Ereignis, Prüfkriterien und Grenzen](docs/wallbox-idle-peer-release.md). Softwaretests ersetzen keine Betriebsabnahme; kein zugesagter Score-Anstieg und keine automatische Installation.

## Neu in 0.17.0-alpha.50 – Rekonstruierbare kompakte SQL-Diagnose

Der produktive DecisionRecord verwendet Schema 3: Ein vollständiger Snapshot eröffnet jede Aufzeichnungssitzung; während laufender Aufzeichnung liefert der nächste Record nach Ablauf des 30-s-Intervalls wieder eine vollständige Basis. Dazwischen tragen kompakte Deltas die Änderungen. Befehlsversuche, Transportabschlüsse und Quellenereignisse werden weiterhin einzeln aufgezeichnet; der 1-s-Heartbeat bleibt erhalten. Quellenzeitstempel, ACK, Qualität, NULL-Werte, Timer und Masterwechsel bleiben rekonstruierbar. Die Zahl der Records wird dadurch nicht pauschal reduziert; das Ziel sind kleinere Nutzdaten pro Zwischenrecord.

Die Auswertung muss die Records in Sitzungs- und Sequenzfolge rekonstruieren. Eine Sequenzlücke oder fehlende Basis macht die betroffenen Deltas unbekannt, bis der nächste vollständige Snapshot eine neue Basis liefert. Nach Queueverlust oder Schreibfehler erzwingt der Recorder einen neuen vollständigen Snapshot. Das Schattenformat Schema 1 bleibt unverändert; bestehende volle Schema-2-Records bleiben lesbar.

Das lesende Werkzeug `npm run decode:records -- <export.json>` rekonstruiert einen vorhandenen JSON-Export in vollständige Schema-2-Records und kennzeichnet nicht rekonstruierbare Stellen. Es öffnet keine Datenbank und verändert keine SQL-Einstellungen. [Format, Replay und nächste SQL-Prüfung](docs/compact-decision-records.md). Die Ursache der bisherigen SQL-Zugriffsfehler ist damit nicht bewiesen oder behoben; Softwaretests ersetzen keine reale Abnahme und begründen keine Scorepunkte. Keine automatische Installation oder Änderung der Anlagensteuerung.

## Neu in 0.17.0-alpha.49 – Quellenverträge und produktive Aufzeichnung

`protectionFeedback.gridImport/gridExport` verwendet jetzt denselben 30-s-Vertrag wie der operative Wallboxausgang und die produktive Messwertdiagnose. Die unabhängigen Felder `dhwGridImport/dhwGridExport` benennen den weiterhin geltenden 10-s-Vertrag des direkten EHZ-Netzreglers samt seiner Abschaltfolge. Hausphasen-, Geräte- und Anschlussgrenzen bleiben erhalten. Aus der alten Schutzdiagnose folgt keine reale 10-s-Wallboxabschaltung unter alpha.48.

Der Vergleich unveränderter Produktivsnapshots ignoriert nur die Snapshotuhr und aus Quellenzeitstempeln ableitbare Alter. Der vollständige Record enthält diese Felder weiterhin. Quellenzeitstempel, Timeränderungen, Gültigkeitswechsel und alle Befehls-/Rückmeldeereignisse bleiben erhalten; unveränderte Frames werden weiterhin mindestens einmal pro Sekunde aufgezeichnet. Keine neue Delta-Datenstruktur und keine Unterdrückung zyklischer Nullbefehle.

Die lesende Diagnose zu [#110](https://github.com/fuchs-1978/ioBroker.ems-optimizer/issues/110) hat 15 Records von zusammen 512.990 UTF-8-Bytes mit begrenzter Pagination erneut gelesen. Die Ursache der früheren SQL-Zugriffsfehler bleibt offen. Die EHZ-Restreserve mit unbeobachteter Stellwirkung wurde reproduziert und nicht spekulativ gelöscht. [Belege, Regressionen, Grenzen und nächste Tagesprüfung](docs/issue110-recorder-source-contracts.md). Keine Installation oder Änderung produktiver Einstellungen; Softwaretests ersetzen keine reale Abnahme.

## Neu in 0.17.0-alpha.48 – SMA-Quellendiagnose beim Messwertfehler

Beim Verwerfen von Gesamt-Netzbezug/-einspeisung ergänzt der reale Wallboxausgang die Fehlermeldung um Objekt-ID, Wert, Quellenzeit `ts`, letzte Wertänderung `lc`, ACK, Qualität, Alter und den im EMS beobachteten Empfangszeitpunkt. Pro zusammenhängendem Fehlerereignis wird jede betroffene Quelle einmal zusätzlich direkt aus ioBroker gelesen, mit maximal 5 s Wartezeit außerhalb der Steuerungssequenz. Ergebnis und Dauer erscheinen anschließend in einer ergänzenden Logmeldung und dem zugehörigen Abschaltgrund. Eine verspätete Antwort überschreibt kein späteres Ereignis.

`Devices.WallboxN.LastStopSourceDiagnostics_JSON` enthält den ursprünglichen Cache-Snapshot, Empfangsart (`stateChange` oder initiales Einlesen), Prüfuhrzeit, direkte Antwort sowie den Cache-Stand bei Abschluss. Die Diagnose steht auch im produktiven DecisionRecord. Die Zusatzlesung fragt ioBroker ab, nicht den SMA-Sender, und erneuert keine operative Cache-Frische. Schutzabschaltung und 30-s-Altersgrenze bleiben erhalten. [Datenweg, Interpretation und reale Prüfpunkte](docs/sma-source-diagnostics.md). Keine automatische Installation oder Änderung produktiver Einstellungen.

## Neu in 0.17.0-alpha.47 – SMA-Netzwerte mit 30-s-Altersgrenze

Der reale Wallboxausgang akzeptiert Gesamt-Netzbezug und -einspeisung bis einschließlich 30 s Quellenalter statt 10 s. Phasenbudgetprüfung und produktive Diagnose verwenden dieselbe Grenze. Anlass war am 07.10.2026 um 15:14:22 ein EQV-Schutzstopp wegen 12 s altem SMA-Einspeisewert. Auf ausdrücklichen Nutzerauftrag wird eine solche kurze Aktualisierungslücke toleriert; die Ursache des ausgebliebenen Updates ist damit nicht behoben. Nach mehr als 30 s bleiben die Werte ungültig. ACK-false, schlechte Qualität, fehlende/nichtnumerische oder zukünftige Werte erhalten keine neue Freigabe.

Geändert wird ausschließlich die Altersgrenze der zwei Gesamtnetzquellen. Die unabhängigen Hausanschluss-Phasenprüfungen, Wallboxmessungen, Regelzyklus- und Kommunikationsfristen bleiben erhalten. Kein nachträgliches Erfinden von Daten und keine Änderung der SQL-Historie. Mit einem älteren Wert kann das Momentanbudget inzwischen abweichen; nächste reale Prüfung: Aktualisierungslücken, Quellenalter und zugehörige Befehls-/Netzantwort zeitlich vergleichen. Keine automatische Installation.

## Neu in 0.17.0-alpha.46 – Startphase vor der Leistungsübergabe wählen

Eine ausgewählte, angeschlossene und freigegebene EMS-Wallbox mit bestätigtem AUS, elektrischer Ruhe und abgeschlossenem Ausgangsbesitz wählt vor dem Start die nutzbare Phase nach gültigem Echtzeitbudget. Reicht es für 1P samt Startreserve, aber nicht für die 3P-Mindestleistung samt Reserve, wird unmittelbar 1P angefordert. Die 120-s-Abwärtsqualifikation und die Mindesthaltezeit für laufende Phasenwechsel verzögern diesen vorbereiteten Start nicht. Die reale Modus-ACK bleibt erforderlich; ein Schreibecho startet kein Auto. Bei hohem Budget über der nutzbaren 1P-Kapazität plus Reserve darf 3P vorbereitet werden.

Eine qualifizierte Fahrzeugübergabe kann weiterhin die allgemeine Startverzögerung umgehen, braucht aber bestätigtes AUS und elektrische Ruhe des bisherigen Fahrzeugs. Ein Kaltstart behält seine normale Einschaltverzögerung. Pflicht-/Preisfreigaben, feste bzw. externe Phasenführung und laufende Wechsel behalten ihre bisherigen Regeln. [Grenzen und reale Prüfpunkte](docs/wallbox-start-phase-preparation.md). Keine automatische Installation oder Aktorschaltung.

## Neu in 0.17.0-alpha.45 – Zurückgenommene Stromschritte blockieren nicht dauerhaft

Wird eine noch offene Stromerhöhung durch einen niedrigeren Befehl ersetzt, wird ihr alter elektrischer Schrittnachweis jetzt sofort verworfen. In alpha.44 konnte beispielsweise ein zurückgenommener 10-A-Schritt weitere Erhöhungen bei bestätigten 9 A blockieren. Nach ACK und frischer elektrischer Antwort des Ersatzbefehls darf der EMS bei ausreichendem gemessenem Budget wieder einen einzelnen Schritt versuchen. Eine unveränderte Aufnahme nach diesem neuen Schritt erlaubt weiterhin keine wiederholten Erhöhungen; Schutzgrenzen und Antwortfristen bleiben erhalten.

Regressionen reproduzieren die Befehlsersetzung während der ACK-Verarbeitung und eine harte Begrenzung vor der ACK. [Reale Prüfpunkte](docs/wallbox-measured-current-step.md#korrektur-in-alpha45). Keine automatische Installation oder Änderung produktiver Einstellungen.

## Neu in 0.17.0-alpha.44 – Gemessener Überschuss für laufende Wallboxen

Eine laufende PV-Ladung kann bei gültigen realen Rückmeldungen einen zusätzlichen Ampere-Schritt erhalten, wenn das gemessene Restbudget diesen Schritt deckt, aber die bisherige vollständige Nennleistungsprüfung ihn blockiert. Bei 1P werden 230 W, bei 3P 690 W zusätzlich zur gemessenen laufenden Leistung reserviert. Der Verteiler berücksichtigt diese Reserve auch beim EHZ-Restbudget. Weitere Erhöhungen brauchen eine frische Strom-ACK und eine danach gemessene elektrische Zunahme; eine unveränderte Fahrzeugaufnahme erlaubt kein wiederholtes Hochregeln. Normale Rampen bei ausreichend nominal gedecktem Budget bleiben erhalten.

Hausanschluss-, Geräte- und gemeinsame §14a-/LPC-Grenzen bleiben nominal abgesichert. Starts, Preis-/Pflichtladung, unbestätigte Phasenwechsel und idealisierte Schattenantworten erhalten keine neue Messwertausnahme. `Devices.WallboxN.IncreaseBudget_JSON` und der produktive DecisionRecord zeigen Rechenbasis und offene Schrittantwort. [Befund, Grenzen und nächste reale Prüfung](docs/wallbox-measured-current-step.md). Keine automatische Installation; Softwaretests ersetzen keine reale Abnahme.

## Neu in 0.17.0-alpha.43 – Phasenwahl mit Echtzeitbudget

Im EMS-Phasenmodus berücksichtigt die ausgewählte Wallbox das gültige reale Leistungsbudget einschließlich der bereits laufenden Ladung. Ein ausreichend nutzbares 1P-Budget unter der 3P-Mindestleistung muss durchgehend bestehen, bevor 1P angefordert wird. Für 3P muss das Budget über der nutzbaren 1P-Kapazität plus Reserve liegen. Die getrennten Admin-Verzögerungen betragen standardmäßig 120 s abwärts und 300 s aufwärts; die vorhandene Mindesthaltezeit bleibt zusätzlich wirksam. Datenlücken und offene Phasenübergänge setzen den Nachweis zurück. Eine qualifizierte Echtzeitentscheidung hat im Livebetrieb Vorrang vor der Prognose; feste Phasen und externe Skriptführung behalten ihre Zuständigkeit.

`Control.WallboxN.PhaseDecision_JSON`, `PhaseDecisionStatus` und `PhaseDecisionRemaining_s` erklären Budget, Schwellen und Wartezeiten. Die Entscheidung steht außerdem im bestehenden `AllocationDiagnostics_JSON` für den DecisionRecord. Während eines Topologiewechsels wird die alte gemessene Last weiter reserviert; ein 3P-Messwert wird nicht als Antwort auf einen noch unbestätigten 1P-Befehl gerechnet. Negative Stromschritte außerhalb des Totbands führen nun bereits bei weniger als einem ganzen Ampere Leistungsdefizit zu einer passenden Reduktion.

[Reproduktion und reale Prüfpunkte](docs/wallbox-real-phase-budget.md). Keine automatische Installation oder produktive Einstellungsänderung. Die konservative Nennleistungsprüfung des realen Wallboxausgangs bleibt bestehen; verfügbare Nettoeinspeisung allein garantiert deshalb keinen zusätzlichen Ampere-Schritt.

## Neu in 0.17.0-alpha.42 – Leistungsübergabe und Abstecken

Im 50/50-Kombibetrieb reserviert der Verteiler die nächste erlaubte Wallbox-Ampere-Stufe vor der Erhöhung. Der EHZ erhält ein entsprechend kleineres Restbudget und reduziert zuerst; die Wallbox erhöht erst nach ausreichend gemessenem Netzbudget. Eine geplante Reduktion ersetzt keine gemessene Stellwirkung. Bei Rücknahme eines Wallboxbefehls bleibt ihre reale Last weiter reserviert. `Control.WallboxN.AllocationDiagnostics_JSON` enthält `increaseReserveW` und `increaseNextA`.

Ein frisch bestätigtes Abstecken eines in derselben Sitzung qualifiziert beobachteten Ladeauftrags kann die Startbereitschaft an die nächste zulässige Wallbox weitergeben, auch über die kurze leere Auswahl während der Abschaltung. Bestätigtes AUS, elektrische Ruhe, gültige Quellen und ausreichendes Budget bleiben erforderlich. Die Bereitschaft hat eine feste, aus ACK-/Reaktionsfristen begrenzte Laufzeit; Lücken, ungültige Quellen, erneutes Anstecken oder Neustart verwerfen sie. Normale Erststarts behalten ihren Timer. Die letzte Phasenstellung wird beim Abstecken nicht automatisch zurückgesetzt.

Softwaretests ersetzen keine reale Abnahme. Keine produktive Konfiguration oder Installation wird automatisch geändert.

## Neu in 0.17.0-alpha.41 – Erwartete go-e-Phasenpause

Während eines angeforderten EMS-Phasenwechsels gilt das passende `ack=false`-Schreibecho innerhalb der bestehenden Bestätigungsfrist als Übergang. Die letzte bestätigte Phasenstellung bleibt getrennt von der angeforderten Stellung. Der bestehende Ladeblock und seine Laufzeit bleiben während der normalen Nullleistungspause erhalten; ein zusätzlicher Fehlerstopp und eine dadurch neu gestartete Einschaltverzögerung entfallen.

Die Berechnung schützt konservativ beide möglichen Phasenstellungen und deren kleinere Stromgrenze. Nach einer echten Modus-ACK werden frische Strom-/Leistungsmessungen separat geprüft. Fehlende unabhängige Strombefehls-ACKs, Gerätefehler, Freigabeentzug, Zeitüberschreitungen und harte Grenzen bleiben wirksam. Ein Modus-ACK beweist keinen abgeschlossenen elektrischen Phasenwechsel. Details: [Phasenübergang](docs/wallbox-phase-transition.md).

## Neu in 0.17.0-alpha.40 – Wallboxstart anhand gemessenen Netzbudgets

Eine EHZ-Soll-Ist-Abweichung allein sperrt Wallboxstart und Stromerhöhung nicht mehr. Im Kombibetrieb werden gültige reale Heizstabmessungen und das gemessene verbleibende Netzbudget geprüft; explizite Pflicht-/Preisfreigaben sowie Hausanschluss-, Phasenreserve- und Netzbetreibergrenzen bleiben wirksam. Das Budget wird auch während der Startsequenz vor der Ladefreigabe erneut geprüft. Die Änderung bestätigt weder einen Heizstab-Stellbefehl noch dessen Abschaltung.

## Neu in 0.17.0-alpha.39 – EHZ-Wiederaufnahme bei stabiler Leistungsabweichung

Am 07.10.2026 blieb der EHZ trotz Einspeisung bei 3.394 W Befehl stehen: Die gültige Ausgangssumme lag stabil rund 335–351 W darüber und überschritt die normale 300-W-Toleranz. Nach dem Timeout hielt der Regler bisher unbegrenzt denselben Befehl.

Die Wiederaufnahme verlangt mindestens drei neue gültige Messsätze über mindestens 15 Sekunden (oder die längere konfigurierte Rückmeldefrist). Nur positive Abweichungen bis 15 % des Befehls, maximal 600 W, kommen infrage; die normale Toleranz bleibt unverändert. Messwerte müssen innerhalb 100 W des ersten Werts bleiben, Messlücken über 30 Sekunden setzen den Nachweis zurück. Jede Änderung des Befehls verlangt neue Evidenz. Die Erhöhung bleibt auf die normale Rampe begrenzt und ist keine Stell- oder Stillstandsbestätigung. Budget, Temperatur, Hausanschluss, §14a und Rückgabeprüfungen gelten weiterhin.

[Reproduktion und reale Abnahmepunkte](docs/ehz-stable-deviation.md). Die Ursache der Geräteabweichung ist weiterhin offen. Keine automatische Installation und keine zugesagten Scorepunkte.

## Neu in 0.17.0-alpha.38 – Produktive Diagnose und prüfbarer Phasenvertrag

Diese Alpha übernimmt [PR #99](https://github.com/fuchs-1978/ioBroker.ems-optimizer/pull/99) zu Tages-Issue #98:

- Der vorhandene DecisionRecord erfasst bei produktiver Freigabe Sitzung/Sequenz, Budget und Timer, Befehls-ID/-zeit, Transportergebnis, ACK/q/Quellenzeit sowie Fahrzeug- und elektrische Rückmeldungen. Die beabsichtigte Schattenmodellpause bleibt von fehlender Realtelemetrie getrennt; unbekannte Werte bleiben unbekannt.
- Die Diagnose der skriptgenerierten PV-Summe folgt deren Quellenvertrag und zeigt ACK=false ausdrücklich. Andere Quellenprüfungen bleiben wirksam. Statusmeldungen benennen eine aktive Produktivfreigabe.
- Ein standardmäßig deaktiviertes Phasenfolge-Beispiel prüft den Master und verlangt frische ACK=true/q=0-Rückmeldung nach dem Befehl. Es ersetzt oder aktiviert kein laufendes Skript. Bis zur geprüften lokalen Umsetzung gilt: zuerst Phasenskript AUS, danach Master AUS.
- Regressionen reproduzieren die alpha.37-Zeitprüfung und parallel laufende Mindestlauf-/Stoppzeit. Reglerstrategie, Timer und Schutzgrenzen bleiben unverändert.

[Belege, Reproduktion, Aufnahmegrenzen und SQL-Prüfpunkte](docs/issue98-live-diagnostics.md) beschreiben die nächste Tagesanalyse. Mehr Records verursachen zusätzliche SQL-Last; dauerhafte Speicherung und reale Lade-, Heiz-, Übergabe- und Phasenabnahme sind noch nachzuweisen. Softwaretests versprechen keine Scorepunkte. Ein Update aktiviert keine Freigaben.

## Neu in 0.17.0-alpha.37 – Schutzprüfungen und nachvollziehbare Schatten-Zeitzuordnung

Diese Alpha bündelt die Korrekturen aus [PR #93](https://github.com/fuchs-1978/ioBroker.ems-optimizer/pull/93)
und [PR #96](https://github.com/fuchs-1978/ioBroker.ems-optimizer/pull/96):

- Warmwasser benötigt plausible Temperaturen, eine gültige Hysterese und einen bestätigten inaktiven Hausanschlussschutz. Die Prüfungen greifen auch vor wartenden positiven Stellbefehlen.
- Wetter-/PV-Quellen werden auf Bestätigung, Qualität und Veröffentlichungsalter geprüft. PV-Flächen werden nach Lieferzeit zugeordnet. Fehlende SQL-Subtraktionswerte bleiben unbekannt; Hauslast und bereinigte Grundlast werden getrennt auf ausreichende Daten geprüft.
- Die Schatten-Netzzeit folgt der positiven Netzrichtung. Mehrere zeitversetzte Wallbox-Korrekturen werden gemeinsam geprüft; Quellenzeitpunkte und Korrekturbeträge stehen im DecisionRecord.

Für den nächsten täglichen Probelauf sind die Vergleichskriterien in
[Schatten-Zeitzuordnung und Tagesauswertung](docs/shadow-timing-daily-review.md)
beschrieben. Die Versionsanzeige wird beim Start auf alpha.37 aktualisiert.
Die praktische Fahrzeugübergabe, Phasenprüfung und Liveabnahme bleiben offen;
Softwaretests erhöhen den Tages-Score nicht automatisch. Produktive Freigaben
werden durch das Update nicht aktiviert.

## Neu in 0.17.0-alpha.36 – Qualifizierte Fahrzeugübergabe ohne zweiten Starttimer

Wechselt eine in dieser Adapter-Sitzung bestätigte EMS-Ladung durch eine gültige manuelle Priorität oder das erreichte Ziel-SoC auf das nächste geeignete Fahrzeug, kann dessen erneuter allgemeiner Einschalt-Countdown entfallen. Bei der Vorbereitung muss das Budget Mindestleistung plus Startreserve decken; anschließend müssen Mindestleistung, gültige Quellen und unveränderte Phasen-/Preisberechtigung durchgehend bestehen. Die Vorbereitung läuft nach höchstens fünf Minuten ab und verfällt bei Daten-, Budget- oder Auswahlverlust. Ein Neustart oder eine fremde Bestandsladung liefert keine solche Startqualifikation. Normale Erststarts behalten die eingestellte Verzögerung.

Die neue Wallbox startet weiterhin erst nach bestätigtem AUS und frischer elektrischer Ruhe der alten, mit bestätigter Phasenstellung und der regulären 6-A-/Freigabe-/Fahrzeugantwort-Sequenz. Die Totzeit der Rückmeldungen und die Reaktion des Autos wird dadurch nicht übersprungen. Das Schattenmodell verwendet für die Qualifikation ausschließlich seine ausdrücklich gültige private Antwort des aktuellen Zyklus. Eine unbekannte Modellantwort wird in der Ausgangsdiagnose als solche benannt und nicht als reale Restlast ausgegeben.

`allocation.WallboxN.start.vehicleHandoff` im DecisionRecord erklärt Vorbereitung, Ablehnung, Ziel und feste Frist. Softwaretests und modellierte Antworten ersetzen keine Liveabnahme oder neue SQL-Betriebsbelege für den Score. Details: [Fahrzeugübergabe in alpha.36](docs/wallbox-handoff-alpha36.md).

## Neu in 0.17.0-alpha.35 – Manuelle Priorität wechselt das Fahrzeug

Eine gültige manuelle Auswahl `prio = 0 / 1 / 2` wählt das freigegebene Fahrzeug Mii / EQV / EQE auch dann aus, wenn eine andere Wallbox bereits vom EMS geladen wird. Sie steht vor der automatischen Mindest-SoC-/Abfahrtsreihenfolge und der Mindestlaufzeit der bisherigen Ladung. Ohne gültige manuelle Auswahl bleibt die automatische Auswahl mit ihrem Schutz gegen unnötige Wechsel erhalten.

Die Übergabe bleibt sequenziell: Die alte Wallbox erhält AUS; die neue startet erst nach frischer AUS-Rückmeldung und bestätigter elektrischer Abschaltung. Alle Budget-, Quellen-, Phasen-, Preis- und Sicherheitsprüfungen gelten weiterhin. Ab alpha.36 entfällt die erneute allgemeine Einschaltverzögerung ausschließlich bei einer gültig qualifizierten Fahrzeugübergabe. Eine abgesteckte, nicht freigegebene oder fertige bevorzugte Wallbox verdrängt keinen gültigen Ladeauftrag. Leere, fehlerhafte oder ungültige Prioritätswerte wählen nicht versehentlich WB0.

`Control.WallboxSelectionReason` und `selectionReason` im Schatten-DecisionRecord erklären die Auswahl und einen laufenden Wechsel. Eine bewusst angeforderte Übergabe ist damit von einer internen Budgetpause unterscheidbar. Details: [Manuelle Priorität und Übergabe](docs/wallbox-priority-alpha35.md).

## Neu in 0.17.0-alpha.34 – Bestätigte Wallbox-Abschaltung und kurze Sequenzsperren

- Eine bereits bestätigte virtuelle Abschaltung wird noch im selben Zyklus abgeschlossen. Eine kurze Freigabe der abgesteckten Mii löst dadurch bei gültiger Nullantwort keine unnötige EQE-Unterbrechung mehr aus.
- Im realen Ausgang sind AUS-Bestätigung und elektrische Abschaltung getrennt: Erst frische Leistung bis 20 W und Phasenströme bis 0,5 A bestätigen das Ende der Last. Bis dahin bleiben Verriegelung und Leistungsreserve bestehen; ein bestätigter AUS-Befehl wird nicht ständig wiederholt.
- Nach einer kurzen Peer-Sequenzsperre kann dieselbe zuvor aktive, durchgehend budgetbereite Ladung ohne erneute vollständige Einschaltverzögerung fortgesetzt werden. Die Bereitschaft ist zeitlich begrenzt und verfällt bei Daten-/Budgetlücken, anderer Auswahl, Phasen- oder Preisänderung und Fehlern. Normale Erststarts behalten ihre Startbedingungen; alpha.36 ergänzt eine begrenzte Ausnahme vom allgemeinen Starttimer für qualifizierte Fahrzeugwechsel.
- `SequenceResumePending`, `SequenceResumeUntil`, `StopConfirmedAt` und `StopPowerPending` erklären die Übergabe in den Diagnoseobjekten; das DecisionRecord enthält die entsprechenden modellierten Felder. Modellbestätigungen bleiben ausdrücklich angenommen, ungültige Schattenantworten bleiben unbekannt.
- Eine explizite `.npmignore` beseitigt `gitignore-fallback` und schließt Entwicklungstests sowie lokale private Dateien aus dem Installationspaket aus. Andere npm-Warnungen zu Git-Integrität oder Installationsskripten werden dadurch nicht behoben.

Es bleibt bei einer aktiven Wallbox im Sequenzbetrieb. Diese Version ergänzt keine überlappende Zwei-Fahrzeug-Ladung, aktiviert keine Freigaben und ersetzt keine begleitete reale Abnahme. Details: [Übergabe und Wiederaufnahme](docs/wallbox-handoff-alpha34.md).

## Neu in 0.17.0-alpha.33 – Wärmebedarf und Wallbox gemeinsam planen

Eine notwendige Nachheizung reserviert im 48-Stunden-Fahrplan jetzt den tatsächlich benötigten Wärmeanteil. Verbleibende PV kann im selben Viertelstundenfenster eine freigegebene Wallbox versorgen. Bisher konnte ein kleiner Fehlbetrag an der Warmwasserreserve den gesamten PV-Anteil dem Heizstab zuordnen und die Wallbox im Plan auf null setzen.

Der Plan baut zusätzlich aus PV eine begrenzte Reserve für den angenommenen Wärmeverbrauch der nächsten Stunde auf. Dieser zusätzliche Anteil erhält bei ausreichender Leistung die Mindestladeleistung der ausgewählten Wallbox und verursacht keinen zusätzlichen Netzbezug. Eine wirklich kalte obere Speicherschicht und die benötigte Mindestreserve bleiben vorrangig. Reicht die verbleibende PV nicht für die bestätigte Phasenzahl und den Mindeststrom, bleibt eine Ladepause weiterhin möglich und erklärbar.

Die Zuteilungsdiagnose unterscheidet benötigte Wärme, deren PV-/Netzanteile, zusätzlichen PV-Reserveaufbau und das danach verfügbare Wallboxbudget. Fehlende Strompreise erlauben keine Netz-Nachheizung; gültige Speicherwerte können trotzdem den notwendigen PV-Wärmevorrang begründen. Speichergrenzen, Ampere-Stufen, Ziel-SoC und Preisfenster bleiben berücksichtigt.

Die Änderung betrifft die Prognose. Einstellungen, Gerätefreigaben und Echtzeit-Start-/Stoppzeiten werden nicht geändert. Die thermischen Annahmen bleiben ein vereinfachtes Modell; ein höherer Abnahmescore setzt neue nachvollziehbare Betriebsdaten voraus. Details: [Wärmeplanung und Prüfkriterien](docs/thermal-plan-alpha33.md).

## Neu in 0.17.0-alpha.32 – Wallbox-Rückmeldung und erklärbare Schattenläufe

Ein bestätigter Ampere- oder Startbefehl ist noch keine bestätigte Fahrzeugreaktion. Nach der vorhandenen Befehlsbestätigungsfrist wartet der Ausgang auf neue, gültige Leistungs- und Stromwerte ab der Bestätigung, bevor er weiter erhöht oder eine normale PV-Regelung umkehrt. Die zusätzliche Fahrzeug-Reaktionsfrist ist im Reiter **Wallboxen allgemein** einstellbar: `wallboxResponseSettleTimeoutS` (Standard 45 s, 5–120 s) und `wallboxResponseCurrentToleranceA` (Standard 1,5 A, 0,5–3 A). Ein Fahrzeug, das wenig abnimmt, erhält eine begrenzte Diagnose ohne weitere Aufregelung. Bleibt die gemessene Stromaufnahme nach der Frist oberhalb der bestätigten Vorgabe, wird gestoppt und ein Fehler gemeldet. Echte go-e-Fehler einschließlich Fehler 5, ungültige Schutzquellen, Benutzerfreigaben und harte Leistungsgrenzen wirken weiterhin sofort; es gibt keine automatische Fehlerquittierung.

Die Schattenantwort kann bei versetzten Polls eine vollständig zugeordnete historische Messbasis bis höchstens 20 s verwenden, begrenzt durch das konfigurierte Quellenalter. Es werden nur belegte, nahezu konstante Wallbox-Messpaare interpoliert: maximal 20 s Abstand, maximal 100 W Änderung je Wallbox und maximal 500 W Netzänderung zur aktuellen Messung. Fehlende Messpaare, Lastsprünge und schlechte Quellen bleiben unbekannt. Die aktuelle Netz-Schutzprüfung bleibt bei 10 s. `Response.TimingState`, `Reason`, `InputTimestamp` und `InputAge_ms` erklären die Bewertbarkeit; Zeitstempel werden nicht künstlich verjüngt.

Die zusammengehörigen DecisionRecords unterscheiden jetzt Befehlsbestätigung, Fahrzeug-Wartephase und ausdrücklich angenommene Modellantwort mit Befehl, Zeitpunkten und elektrischer Rückmeldung. Reale Leistung aus dem Bestandsskript ist keine Bestätigung eines virtuellen Befehls. Das Schattenmodell bleibt eine ideale elektrische Wallboxantwort; Fahrzeugdynamik, Speicher, EHZ und thermische Anlage sind damit nicht real abgenommen.

Außerdem verwenden die Heizpuffer-/Speicher-Sollwertauswahlen einen vom Admin-Schema unterstützten Filter für schreibbare numerische Zustände. Die bisherige `customFilter.common.write`-Warnung wird behoben; die strenge Ausgangsprüfung bleibt erhalten.

Die Version dient nachvollziehbaren Schattenläufen und einem späteren begleiteten Test. Sie aktiviert keine Ausgänge und ändert keine vorhandenen Start-, Stopp- oder Mindestlaufzeiten. Ein Score-Anstieg setzt neue Betriebsbelege voraus. Details: [Wallbox-Zeitverhalten und Prüfkriterien](docs/wallbox-timing-alpha32.md).

## Neu in 0.17.0-alpha.31 – Admin-Übersetzungen

Alle Admin-Beschriftungen, Auswahleinträge und Hilfetexte verwenden zentrale Übersetzungsdateien unter `admin/i18n/en/translations.json` und `admin/i18n/de/translations.json`. Die Admin-Sprache bestimmt die Anzeige. Der Warmwasser-Reiter heißt auf Deutsch **Warmwasser-Heizstab**. Konfigurationsschlüssel, Optionswerte und Datenpunkt-IDs bleiben erhalten.

## Neu in 0.17.0-alpha.30 – Warmwasserbedarf und günstige Wärmefenster

Der Warmwasserplan berücksichtigt vier gültige Speichersensoren mit der konfigurierten Quellenaltersgrenze statt eines einzelnen Temperatur-Ersatzwerts. Eine kalte untere Schicht löst bei ausreichender warmer Reserve keine sofortige Vollaufheizung aus. Fehlende, unbestätigte, veraltete oder ungültige Sensorwerte machen die thermische Prognose ausdrücklich nicht bewertbar.

Drei neue Annahmen sind im Warmwasser-Tab einstellbar: täglicher Wärmebedarf (Standard **20 kWh**), Speicherverluste (Standard **2 kWh/Tag**) und zusätzliche Prognosereserve (Standard **0,5 kWh**). Dies sind konfigurierbare Schätzwerte, keine aus SQL gemessenen Größen. Der Plan verteilt Bedarf und Verluste gleichmäßig über die tatsächlichen Stunden des Prognosezeitraums und führt den Wärmebedarf am Folgetag weiter.

Bei ausreichender Reserve wartet Netz-Nachheizen auf einen günstigeren erreichbaren Viertelstundenpreis. Geplant wird eine Wärmebrücke bis zur nächsten günstigeren oder ausreichend starken PV-Gelegenheit, höchstens 24 Stunden voraus, statt pauschal bis zum maximalen Ziel aufzuheizen. Eine notwendige sofortige Nachheizung stellt zunächst die Mindestreserve her. Verfügbare PV wird weiterhin vorrangig zur Aufnahme nutzbarer Wärme eingeplant.

`Plan.DHWForecastValid` und `Plan.DHWForecastStatus` zeigen die thermische Bewertbarkeit unabhängig vom übrigen Fahrplan. `Plan.DHWThermalDiagnostics_JSON` zeigt Sensorqualität und Quellenalter, anfängliche Reserve und Speicherkapazität, angenommene Verbräuche und Verluste, geplante Netz-/PV-Wärme sowie nicht gedeckte Mengen. Das Modell gewichtet vier Schichten gleich und ersetzt keine Schichtenspeicher-Simulation; BHKW-, Kessel- und WP-Wärme werden nicht als gesicherter zukünftiger Ertrag angerechnet. Die verfügbaren PV-Fenster sind Prognosen und können durch andere Verbraucher eingeschränkt werden.

Dies ist eine Fahrplanverbesserung. Preisheiz-, Geräte-, Master- und Produktivfreigaben werden nicht automatisch aktiviert. Der Fahrplan allein autorisiert keinen realen Netzladevorgang; vorhandene Sicherheits- und Übergabekriterien bleiben erforderlich.

## Neu in 0.17.0-alpha.29 – Schatten-Quellenalter und Speicherplanung nach Modul 3

- Historische Netzwerte bleiben die Grundlage der modellierten Antwort. Für die Schutzprüfung der Schatten-Wallboxausgänge werden dagegen Qualität, ACK und Alter der aktuellen Original-Netzquelle verwendet. So verursacht eine gültige historische Basis am Alterslimit keinen künstlichen Stopp im nächsten Ausgangszyklus. Ungültige oder tatsächlich veraltete Originalquellen sperren weiterhin.
- Issue #75: Bei knappen günstigen Ladefenstern bekommt späterer HT-Verbrauch Vorrang vor weniger wertvollem ST-Verbrauch. Gleich teure Netzladungen werden bis zum letzten noch geeigneten Fenster verschoben; bereits geplante PV-Aufnahme wird durch einen neuen Netzladevorschlag nicht reduziert.
- `BatteryRoundTripEfficiency_pct` beschreibt optional den gesamten Lade-/Entladezyklus (z. B. 85 %). Der Wert 0 übernimmt unverändert die bisherige Effizienz pro Richtung; 92 % pro Richtung entsprechen 84,64 % für den Gesamtzyklus.
- `BatteryPriceMaxSoC_pct` begrenzt separat den SoC für preisoptimiertes Netzladen. PV-Laden darf darüber hinaus bis zur allgemeinen Speichergrenze erfolgen. Eine abgesenkte Netzladegrenze wird auch vor der Ausführung eines bereits bestehenden Preisplans geprüft.
- Neue Plan-Diagnosen: Netzladeenergie, Netzladeziel-SoC, Ladefenster, prognostizierte Kosteneinsparung und für die nächste PV-Phase eingeplante freie Speicherkapazität. Die Einsparung vergleicht Prognose-Netzbezugskosten mit derselben PV- und Ausgangsreserve ohne zusätzliche Netzladung; sie ist keine gemessene Abrechnung und berücksichtigt weder Verschleiß noch Einspeisevergütung.

Bestehende Installationen erhalten keine automatische Preisladefreigabe: Gesamtzyklus-Effizienz startet mit 0 (bisheriges Verhalten), die zusätzliche Netzlade-SoC-Grenze mit 100 %. Die Änderungen sind durch reproduzierbare Tests geprüft, ersetzen aber keine begleitete Liveabnahme. Details und Diagnosefelder: [Issue #75](https://github.com/fuchs-1978/ioBroker.ems-optimizer/issues/75).

## Neu in 0.17.0-alpha.28 – nachvollziehbare Schattenstopps und SQL-Diagnose

- Der Masterstatus gültiger DecisionRecords wird jetzt aus den echten Freigaben gelesen.
  Alpha.27 ließ das Feld bei gültigen Entscheidungen weg und speicherte dadurch im kompakten
  Record immer false. Der Schattenregler pausiert schon vor der Berechnung bei Master EIN;
  diese Schutzprüfung bleibt bestehen. Das neue Feld erfasst auch Änderungen während eines
  laufenden Berechnungsschritts. Frühere false-Werte sind keine unabhängige Statusmessung;
  separate damalige Statusquellen beachten. `controlState` trennt globale und reale Freigabe.
- DecisionRecord enthält jetzt die Adapterversion und die echten Netz-/Hausanschlussquellen
  mit Wert, Zeitstempel, Alter, maximal zulässigem Alter, ACK, Qualität und Fehlerkategorie.
  Hausanschluss-Stopps erklären getrennt Bezug/Einspeisung beziehungsweise Stromquelle.
  Ein global gültiger Schattenrecord ersetzt keine gültige Sicherheitsquelle.
- Startdiagnosen zeigen Mindest- und Reservefehlbetrag, Countdownbeginn, Anzahl der
  Startversuche und Budget-/Auswahl-/Steuerungsresets mit Zeitpunkt und Ursache.
  Mindestlaufzeit, Startreserve, Stoppverzögerung und harte Schutzgrenzen bleiben erhalten.
  Lange budgetbedingte Wartezeiten werden damit nachvollziehbarer; ein pauschaler
  Regelungsfix oder bestandener Livebetrieb wird daraus nicht behauptet.
- Skalare Schattenwerte werden aus einem vollständigen finalen Zyklus veröffentlicht.
  `Debug.Shadow.ScalarCycleId` bestätigt erst nach allen skalaren Schreibbestätigungen
  dessen Abschluss. Bei langsamer Speicherung werden ganze skalare Zyklen zusammengefasst,
  gezählt in `ScalarSkippedCycles`; Fehler stehen in `ScalarPublishErrors`.
  Es gibt keine atomare Mehr-State-SQL-Transaktion: für Ereignisse bleibt der separat
  serialisierte DecisionRecord mit Sitzung/Sequenz maßgeblich. Während einer Veröffentlichung
  können einzelne UI-Werte noch unterschiedlichen Zyklen angehören.
- SQL-Historienabfragen prüfen die aktive Aufzeichnung in der tatsächlich konfigurierten
  SQL-Instanz, bevor `getHistory` gesendet wird. Fehlende Aufzeichnung, Metadatenfehler und
  Timeout werden offen gemeldet; sie sind keine leere oder erfolgreiche Historie.
- BHKW-Quelleneinheiten werden beim Adapterstart gelesen und mit der Konfiguration
  verglichen. Einheitenwiderspruch und winzige positive unplausible Zählerstände
  (kleiner 1e-12 Quelleinheiten) bleiben unbekannt; ein echter Zählerstand 0 ist zulässig.
  Rohwert und Fehlergrund bleiben in der Qualitätsdiagnose sichtbar. Nicht gelieferte
  Einheitenmetadaten bleiben unbekannt; die konfigurierte Einheit wird nicht umgeschrieben.
  Nach einer Änderung der Quelleneinheit den Adapter neu starten.

Die Tagesauswertung #73 bleibt Referenz. Der beobachtete KNX-BHKW-Zähler muss außerhalb
dieser Adapterversion auf Datentyp/Decodierung geprüft werden; das vorhandene Reset-Skript
für go-e-Fehler 5 und externe SQL-Schreibfehler werden nicht automatisch verändert.
Keine Aktivierung von Master, Skripten oder Aktoren; BHKW-Quellen nur nach bewusster
Zuordnung. Kein BHKW-Prognoseertrag und keine doppelte Addition zum Netzbudget.

## Neu in 0.17.0-alpha.27 – PV-Regelruhe, Startdiagnose und BHKW

- Eine eingeschaltete Preisoption ohne laufendes Netzladefenster löst bei einer
  PV-Delle keinen sofortigen Wallbox-Stopp mehr aus. Mindestlaufzeit und
  Stoppverzögerung gelten weiter. Eine tatsächlich genutzte Netzladefreigabe
  wird bei Ablauf oder ungültigen Preisdaten weiterhin sofort entzogen.
- `Control.WallboxN.AllocationDiagnostics_JSON` erklärt Startschwelle,
  Mindestleistung, Reserve, Countdown, Budget und EHZ-Priorität. Ein real
  ladendes Auto beweist kein ausreichendes EMS-Startbudget; die Reserve bleibt erhalten.
- Optionale BHKW-Leistung und kumulierter Erzeugungszähler stehen unter
  `Actual.BHKW*` und `Debug.Shadow.BHKW.*` beziehungsweise `Actuals.BHKW_W`.
  Der Zähler unterstützt kWh, Wh und Joule (1 kWh = 3.600.000 J).
  ACK, Qualität und Quellenalter werden geprüft; unbekannte Werte bleiben null.
- In **Messwerte** BHKW vorhanden, Leistungs-/Zählerquelle und deren tatsächliche
  Einheit einstellen. BHKW bleibt getrennt von PV und wird nicht nochmals zum
  Netzbudget oder als Prognose addiert. Es gibt keinen BHKW-Stellausgang.
  Nach Stilllegung (hier vorgesehen Ende 2026) „BHKW vorhanden“ deaktivieren.
- Updates aktivieren keine Ausgänge. Softwaretests ersetzen keine begleitete Liveabnahme.

## Neu in 0.17.0-alpha.26 – Morgen-PV vor unnötiger Nachtladung

- Fahrzeuge ohne feste Abfahrt berücksichtigen die nutzbare PV der kommenden
  48 Stunden. Reicht sie für das Ladeziel, entfällt zusätzliche Preis-Netzladung;
  bei einer Lücke wird nur die fehlende Energie günstig nachgeladen.
- Das Preisfenster (Vorgabe 24 Stunden) begrenzt mögliche Netzladeblöcke und
  erzeugt keine künstliche Fertigstellungsfrist mehr. Mindest-SoC und echte
  Abfahrtszeiten bleiben verbindlich.
- Bereits angeschlossene Autos übernehmen die Änderung automatisch. Sitzung,
  gemessene Lademengen und Messwertprüfungen bleiben über Updates und Neustarts
  erhalten; auch manuelle kWh-Budgets werden nicht erneuert.
- Admin-Texte und Diagnosen unterscheiden PV-Vorschau und Netzladefenster.

Details: [Preisoptimiertes Netzladen](docs/price-charging.md).

## Neu in 0.17.0-alpha.25 – Preisoptimiertes Laden von Speicher und Autos

- Separate Netzladefreigaben für Speicher und jede Wallbox. Grundlage ist der
  Brutto-Gesamtpreis einschließlich zeitabhängiger Netzentgelte; ein fester
  Energiepreis bleibt nutzbar.
- Viertelstundenplanung berücksichtigt PV, verbleibenden Energiebedarf,
  verfügbare Ladefenster und Fahrzeugprioritäten. Die Autos laden nacheinander.
- Speicherplanung berücksichtigt Hausverbrauch, Reserven und Verluste. Nur
  wirtschaftlich nutzbare fehlende Energie wird aus günstigen Fenstern nachgeladen.
- Fahrzeuge ohne SoC können eine gemessene AC-Energiemenge je Steckvorgang nutzen.
  Adapterneustarts und Neuplanungen erneuern dieses Budget nicht.
- Preisaufträge erreichen die tatsächliche Regelung. Aktuelle Preise,
  Freigaben, SoC, Hausanschluss und §14a/LPC werden weiterhin geprüft.
  Absichtliche Netzladung wird nicht als freier PV-Überschuss verteilt.
- Neue Freigaben sind zunächst aus. Bestehende Ausgangsfreigaben bleiben erhalten.

Einrichtung und Verhalten: [Preisoptimiertes Netzladen](docs/price-charging.md).

## Neu in 0.17.0-alpha.24 – Tarife und Viertelstundenpreise

- Eigener Admin-Reiter **Preise & Tarife** mit Jahresgültigkeit, drei
  Netzentgeltstufen und einer editierbaren Tabelle der Zeitfenster je Quartal.
  Der Netzfahrplan entsteht unabhängig vom Veröffentlichungszeitraum der Börse.
- Optionale direkte Viertelstundenpreise für DE-LU von **Energy-Charts.info**.
  Externe Preis-Datenpunkte bleiben als alternative Quelle verwendbar.
- Gemeinsame Preisberechnung für Prognose und thermische Preisfreigabe;
  explizite Netto-/Bruttobasis und ein Festtarifmodus mit Gesamtarbeitspreis
  und darin enthaltenem Referenz-Netzentgelt.
- Fehlende Preise erscheinen als Lücken und berechtigen nicht zu
  preisbedingtem Netzladen. Tarifwechsel um 16:30, Mitternacht, Quartalswechsel
  und die Zeitumstellung werden anhand gültiger Intervalle ausgewertet.
- Der Fahrplan bleibt viertelstündlich, die Leistungsregelung im Sekundenbereich.
  Bestehende Quellen und Ausgangsfreigaben werden beim Update beibehalten.

Einrichtung, Einheiten und Datenquellen: [Tarife und Preisquellen](docs/prices-and-tariffs.md).

## Neu in 0.17.0-alpha.23 – begrenzte Messwertpaarung aus #66

- Ausschließlich das isolierte Schattenmodell puffert 30 s reale Netz-/WB-Messungen.
  Bei Zeitversatz wird eine gemeinsame Netzaufnahme von höchstens 10 s Alter
  gesucht. WB-Leistung darf nur zwischen zwei gültigen Messungen interpoliert
  werden: höchstens 20 s Abstand und 100 W Differenz je Wallbox. Keine
  Extrapolation, keine pauschale Lockerung der 2-s-Prüfung bei Lastsprüngen.
- Historische Paarung ist ausdrücklich als `bracketed-historical-input` mit
  Zeitgrenze, Alter, Quellzeitpunkten und begrenzter beobachteter WB-Streuung ausgewiesen.
  Aktuelle WB-Werte dürfen höchstens 100 W vom gepaarten Wert abweichen;
  aktuelle Netzleistung höchstens 500 W von der gepaarten Netzaufnahme.
  Unbeobachtete Zwischenereignisse bleiben möglich, diese Grenzen sind kein
  garantierter physischer Fehlerbereich.
  Die Netzbilanz ist eine begrenzte Näherung, keine synchrone Live-Messung.
- Fehlende, veraltete, unbestätigte oder qualitativ ungültige aktuelle Quellen
  bleiben Sperrgründe. Reale Schutz-, Fahrzeug-, Phasen- und ACK-Daten werden
  nicht ersetzt. Eine unvollständige Gesamtbilanz bleibt ungültig; unabhängige
  WB-Telemetrie und Korrekturgültigkeit werden separat dokumentiert.
- `response.coverage` zählt gültige/ungültige Zeit der aktuellen Modellsitzung;
  Zykluslücken über 65 s werden unbekannt. Keine rückwirkende Rohdatenrekonstruktion.
- SQL-Entscheidungsrecords behalten auch bei ungültiger Antwort Modell-, Fehler-,
  Freigabe- und Phasenwechsel. Nur wechselnde Zeitversatzbeträge und numerische
  Countdown-/Watt-Details erzeugen keine eigenen Ereignisse; 60-s-Heartbeat bleibt.
- Produktive Regelung, Schutzgrenzen, Konfiguration und Aktoren unverändert.
  Fehlercode 5 an WB0 bleibt ein Untersuchungsauftrag, keine automatische Reparatur.

## Neu in 0.17.0-alpha.22 – Messzeitpunkte und Diagnose aus #64

- Große virtuelle Wallboxkorrekturen werden bei mehr als zwei Sekunden Abstand
  zwischen Netz- und Wallboxmessung nicht auf die Schattenbilanz angewendet.
  `Response.Valid` und der Entscheidungsdatensatz nennen die Abweichung; kleine
  Korrekturen tolerieren übliches Abfragejitter. Der produktive Regler bleibt
  davon unberührt.
- `System.Version` und die Startmeldung zeigen die neue Version. Dauerhafte
  Benutzerfreigabe und SoC-Grenzen werden bei gültiger Qualität nicht allein
  wegen altem Zeitstempel oder `ack=false` als gestört markiert.
- Die Ursache der realen WB1-Delle, die Übergabe zwischen WB1 und WB2 sowie
  ein praktischer 1P/3P-Test bleiben gesondert zu prüfen. Dieses Update
  aktiviert weder Master noch Ausgänge.

## Neu in 0.17.0-alpha.21 – SQL-Befunde aus #62

- **Toleranz für kleine negative Messwerte:** Frische gültige Wallbox-Leistungswerte
  zwischen −20 W und 0 W gelten für die Regelung als 0 W. Der Rohwert bleibt
  sichtbar; größere negative Werte, ungültige Qualität und veraltete Rückmeldungen
  lösen weiterhin die Schutzprüfung aus.
- **Zusammenpassende Schattenwerte:** Eine ausdrücklich angenommene elektrische
  Wallbox-Antwort verbindet den virtuellen Strom mit virtueller Leistung und
  entsprechend korrigierter Netzleistung. Reale Messungen bleiben getrennt
  erhalten. Phasenbestätigungen, Gerätefehler, SoC und Schutzwerte bleiben real.
- **Nachvollziehbare Ladeentscheidungen:** Budget vor der Stromberechnung,
  verwendeter vorheriger Strom, Leistungsantwort und Rechenschritt stehen als
  Diagnose bereit. Der Entscheidungsdatensatz enthält außerdem Fehlercode und
  Verbindungsstatus einschließlich Quellenqualität.
- **Verlässlichere Auswertung:** Ein nur lesendes Werkzeug wertet exportierte
  Entscheidungsdatensätze aus, trennt Modellpausen von gemessenen Leistungseinbrüchen
  und kennzeichnet Datenlücken. Netzenergie stammt bevorzugt aus vollständigen
  Zählerdifferenzen, ersatzweise aus einer ausreichend dichten Nettoleistungsreihe.

Details und Aussagegrenzen: [Änderungen aus Issue #62](docs/issue62-alpha21.md).
Ein Update schaltet keine zusätzliche Geräte- oder Masterfreigabe ein.

## Neu in 0.17.0-alpha.20 – Verbesserungen aus #57 bis #60

- **Mehrere Fahrzeuge im 48-h-Plan:** Kleine Restladebedarfe blockieren die
  nachfolgenden Fahrzeuge nicht mehr. Die Schlussladung darf einen Teil des
  Viertelstunden-Slots belegen; Prioritäten und Mindest-SoC werden fortlaufend
  berücksichtigt. Plan und Diagramm verwenden dieselbe Energiezuweisung.
- **Speicher jede Sekunde:** Ein gemeinsamer Takt liest die frische Netzleistung,
  berechnet den Bedarf und aktualisiert den Speicherauftrag. Offene Befehle
  warten weiterhin auf echte Rückmeldung. Der bisherige Standard von 2 s wird
  beim Update einmalig auf 1 s übernommen; andere eigene Intervalle bleiben.
- **Phasenführung ausdrücklich wählbar:** Standard ist jetzt `script`: Das EMS
  rechnet mit der vom go-e bestätigten Phase des vorhandenen Skripts. `ems`
  setzt ein externes Skript voraus, das dem EMS-Phasensoll folgt. Fehlende
  Bestätigung führt nach konfigurierbarer Frist zu einer klaren Sperre.
- **Aussagekräftiger Schattenbetrieb:** Angefordertes Budget, modellierter
  Wallbox-Ausgang und echte Messung sind getrennt. Das Ausgangsmodell verwendet
  die produktive Start-, Rampen-, Mindestlaufzeit- und Abschaltlogik mit rein
  privaten Befehlsbestätigungen. Reale Phasenwechsel werden nicht erfunden.
- **Bessere SQL-Diagnose:** Frische PV-Skriptwerte mit `ack=false` sind sichtbar.
  Sollwertwechsel erhalten keine Zehn-Sekunden-Sperre mehr. `DecisionRecord`
  speichert zusammengehörige Zustände einschließlich realer Rückmeldungen und
  Quellzeitpunkten. Die Aufbewahrung bleibt auf 24 h eingestellt.

Änderungen, Betriebsarten und verbleibende Live-Prüfungen stehen in der
[Auswertung und Testgrundlage für alpha.20](docs/issues57-60-alpha20.md).

## Neu in 0.17.0-alpha.19 – Schattenbetrieb und 24 Stunden SQL

`Debug.Shadow` zeigt bei ausgeschaltetem Master die Entscheidungen der gemeinsamen
Produktivregellogik: Wallboxauswahl und Strom, beide Heizkreise, Speicher und
WP-Empfehlung. Eine getrennte Rechenumgebung verwendet die aktuellen Messwerte
und Gerätefreigaben; sie erhält keinen Zugriff auf reale Ausgänge. So lässt sich
der Vorschlag des EMS mit den Leistungen der laufenden Skripte vergleichen.

Die neue Version richtet ihre eigenen skalaren Schatten-Sollwerte, Istwerte und
Gründe automatisch in der konfigurierten SQL-Instanz mit **24 Stunden
Aufbewahrung** ein. `Debug.Shadow.SQL.Status` meldet die bestätigte Einrichtung
oder einen Fehler. Bestehende Verbrauchshistorien behalten ihre Einstellungen.
Die SQL-Version kann intern einen zusätzlichen Löschpuffer verwenden.

Bedienung, Datenpunkte und Grenzen stehen in der
[Anleitung zum Schattenbetrieb](docs/shadow-mode.md).

## Neu in 0.17.0-alpha.18 – PV-Bilanz im Fahrplan (Issue #54)

- Nach Begrenzung der Wallbox wird der PV-Rest aus PV, Grundlast und tatsächlich
  geplanter Wallbox-/Warmwasserleistung neu berechnet. Verworfene Netzladeleistung
  kann keinen zusätzlichen Heizstab-, Speicher- oder PV-Boost-Bedarf mehr speisen.
- Mindest-SoC-/Abfahrtsladen, Mindesttemperatur-Nachheizen und echte PV-Reste durch
  Ampere-Rundung bleiben erhalten. Bereits zugewiesenes Warmwasser im
  Parallelbetrieb wird genau einmal berücksichtigt.
- `Plan.Allocation_48h_JSON` erklärt die Leistungszuweisung je Viertelstunde;
  `Plan.AllocationSource` benennt die Grundlastquelle. Netzplan und Diagramme
  bilanzieren dieselben veröffentlichten Wattwerte.

Fehlerfall, Diagnosefelder und Prüfung stehen in der
[Anleitung zur Fahrplanbilanz](docs/issue54-plan-budget.md).

## Neu in 0.17.0-alpha.17 – Speicher und zwei getrennte Heizkreise

- **Ein Feinregler:** Der Sun-Energy-Speicher regelt in kleinen Schritten,
  Heizstäbe übernehmen größere Leistungsanteile und die Wallbox ganze Ampere.
  Ist der Speicher aus, gesperrt oder an seiner wirksamen Grenze, übernimmt ein
  verfügbarer EHZ wieder die schnelle Netznachführung. Kein paralleles Aufaddieren
  unabhängiger Netzregler.
- **Sun Energy 500XT:** Direkter, im Admin wählbarer GS-Leistungsdatenpunkt;
  eigene Lade-/Entladegrenzen, SoC-Reserve, Schrittweite, Totband und Rückmeldefrist.
  Bestätigter externer Betriebsmodus und frische zusammengehörige Telemetrie sind
  Voraussetzung. Positive GS-Watt bedeuten Entladen, negative Laden.
- **Zwei my-PV:** Trinkwasser und Heizpuffer besitzen getrennte Ziele, Messungen
  und Freigaben. Beide dürfen bei ausreichendem Budget und Temperaturspielraum
  heizen. Aktive oder unbekannte WP-Kühlung sperrt den Heizpuffer-EHZ.
- **Preisheizen:** Optionaler, ausdrücklich begrenzter Netzbezug berücksichtigt
  den Gesamtpreis einschließlich Zuschlägen und Netzentgelt. Die Batterie darf
  diesen absichtlichen Bezug nicht durch Entladen ausgleichen.
- **WP-Vorbereitung:** `Devices.HeatPump.RequestedMode` liefert `REDUCED`,
  `NORMAL` oder `BOOST` mit Hysterese und Haltezeit. Keine direkte Ansteuerung
  eines Verdichters oder unbekannter Herstellerregister.
- **Gemeinsame Schutzgrenzen und Diagnose:** Auch noch nicht vollständig
  ausgeführte Leistungsbefehle werden reserviert. Debug ergänzt Speicher,
  Heizpuffer, WP und den aktuell zuständigen Feinregler.

Konfiguration, Grenzen und begleitete Tests stehen in der
[Speicher-/Wärme-Anleitung](docs/alpha17-storage-thermal.md).
Die Softwaretests sind keine Freigabe für unbeaufsichtigten Betrieb:
insbesondere ein Strom-/Prozessausfall lässt sich ohne geräteseitigen Watchdog
nicht durch einen ioBroker-Nullbefehl absichern. Bestehende Geräteschutzfunktionen
und lokale WP-Regelung bleiben zwingend aktiv.

## Neu in 0.17.0-alpha.16 – eigene Debug-Aufzeichnung

Unter `ems-optimizer.0.Debug` stehen verständliche Zustände für WB0, WB1, WB2
und den Trinkwasser-EHZ, ein aktueller Diagnose-Snapshot, die letzten 100
Ereignisse und ein begrenzter Leistungsverlauf zur Verfügung. Die Aufzeichnung
ist standardmäßig aktiv, bleibt vom produktiven Hauptschalter unabhängig und
ändert keine Stellbefehle oder Schutzgrenzen. Kein globaler Debug-Loglevel und
keine zusätzliche SQL-Aufzeichnung sind notwendig.

`Debug.Enabled=false` pausiert die Aufzeichnung. `Debug.Clear=true` leert die
Diagnosehistorie, ohne Regler, Timer oder Freigaben zurückzusetzen. Details und
die für einen Fehlerbericht hilfreichen Objekte stehen in der
[Debug-Anleitung](docs/debug-diagnostics.md). Der begleitete
[Regelungstestplan](docs/alpha15-testplan.md) gilt weiterhin.

## Neu in 0.17.0-alpha.15 – umfassende Regelungs- und Übergabeprüfung

- **Start und Rückgabe:** Native Einstellungen werden vollständig übernommen,
  bevor Regelzyklen starten. Alte Gültigkeitswerte gelten nicht als neuer
  Fahrplan. Hauptfreigabe AUS und harte Schutzbedingungen haben Vorrang vor der
  Neustart-Wartephase; ein fehlgeschlagener Start löst die Abschaltung erkannter
  eigener Ausgänge aus. Ausstehende Schreibvorgänge werden geordnet abgeschlossen.
- **Wallbox-Rückmeldungen:** Eigene noch unbestätigte go-e-Befehle lösen keinen
  falschen Messwert-Stopp aus. Stopps warten auf bestätigtes AUS und behalten
  eine begrenzte Wiederholungs-/Fehlerdiagnose. Verzögerte Befehle und Antworten
  dürfen eine neuere Abschaltung nicht rückgängig machen.
- **Produktive Verteilung:** Nur tatsächlich freigegebene und bestätigte
  Ausgänge erhalten reales Budget. Simulierte Wallboxen, Batterie und Heizpuffer
  blockieren weder die aktive Wallbox noch den EHZ. Reale Restleistung während
  des Starts oder Stopps wird weiterhin berücksichtigt.
- **EHZ:** Die doppelte Hochlaufbegrenzung entfällt; Einspeisung kann im Rahmen
  der eingestellten Schrittgrenze schneller aufgenommen werden. Reduzierte
  Budgets und Netzbezug senken das Soll sofort. Ein nicht folgender Aktor wird
  nicht durch immer höhere Befehle überfahren. Der externe 50/50-Schalter
  ändert nur die Verteilung und sperrt den EHZ nicht mehr.
- **Wallbox-Haltezeiten:** Mindestlaufzeit und Ausschaltverzögerung werden nicht
  versehentlich hintereinandergeschaltet. Der produktive Ausgang entscheidet
  über das Halten am wirksamen Mindeststrom. `Devices.WallboxX.StopDelayActive`
  und `StopDelayRemaining_s` machen die separate Ausschaltverzögerung sichtbar.
  Ein abgelaufener Starttimer bleibt während der nötigen EHZ-Abregelung bereit,
  statt erneut 120 Sekunden zu beginnen.
- **SoC und Planung:** Eine alte externe `socfrei=2`-Meldung erzwingt oberhalb
  des aktuellen Mindest-SoC keine weitere Pflichtladung. Manuelle Mindestströme
  bleiben wirksam. Historienlücken, doppelte SQL-Grenzwerte, fehlende Preise,
  Restwärmekapazität und ausdrücklich aktivierte Abfahrtsfristen sind korrigiert.
- **Gemeinsame Grenzen:** EHZ und Wallbox berücksichtigen bei einer aktiven
  Netzbetreiberbegrenzung auch die tatsächliche Leistung des jeweils anderen
  Verbrauchers; Schutzgrenzen werden nicht durch Haltezeiten aufgehoben.

Die Tests ersetzen keine reale Inbetriebnahme. Für den nächsten begleiteten
Test gilt der [Prüfplan](docs/alpha15-testplan.md). Beim Kaltstart wartet die
Regelung weiterhin auf eine vollständige Historie und einen gültigen Fahrplan;
eine einzelne SQL-Abfrage bricht nach 30 Sekunden ohne Antwort mit Diagnose ab.
Bei frühen Datenbank-/Konfigurationsfehlern können zuvor eigene Ausgänge noch
nicht sicher erkannt werden: Diagnose beachten und den realen Zustand prüfen.

## Neu in 0.17.0-alpha.14 – Ausschaltverzögerung bei Leistungsdellen

- Eine laufende Wallbox bleibt bei kurzem Netzbezug oder vorübergehend zu wenig
  Überschuss für standardmäßig 120 Sekunden mit 6 A aktiv.
- `wallboxStopDelayS` ist im Admin einstellbar. Sobald wieder genügend Leistung
  vorhanden ist, wird der Ausschalt-Timer zurückgesetzt.
- Harte Sicherheitsgründe bleiben von der Verzögerung ausgenommen.

## Neu in 0.17.0-alpha.13 – robuste go-e-Messwertfrist

- go-e-Leistung, Phasenströme, Ladefreigabe, Ampere-Rückmeldung,
  Fahrzeugstatus und Fehlercode dürfen standardmäßig 30 statt 15 Sekunden alt
  sein. Normales Polling-Jitter führt damit nicht mehr zur Abschaltung.
- Die Frist ist über `wallboxMeasurementMaxAgeS` von 5 bis 120 Sekunden
  einstellbar; empfohlen und voreingestellt sind 30 Sekunden.
- Netz- und Hausanschlussmessungen sowie echte Sicherheitsgrenzen bleiben von
  dieser Anpassung unberührt.

## Neu in 0.17.0-alpha.12 – eindeutige Abschaltmeldung

- Ein produktiver Stopp wird nur einmal protokolliert, auch wenn die
  `allow=0`-Rückmeldung erst im folgenden Reglerzyklus eintrifft.
- Bei fehlenden oder veralteten Rückmeldungen nennt `LastStopReason` jetzt den
  konkreten Eingang, etwa `Wallbox-Leistung`, `L1-Strom` oder `Netzbezug`.

## Neu in 0.17.0-alpha.11 – frischer Fahrplan vor Restart-Übergabe

- Eine gespeicherte alte `Plan.Valid=true`-Rückmeldung reicht nicht mehr für die
  Übernahme einer laufenden Wallbox.
- Systemupdate, Reglerupdate und gültiger Fahrplan müssen nach Beginn des
  aktuellen Neustarts neu erzeugt worden sein.
- Erst danach startet die zehnsekündige Stabilitätszeit; die Wallbox bleibt bis
  dahin unverändert aktiv, sofern keine externe harte Sicherheitsgrenze fällt.

## Neu in 0.17.0-alpha.10 – dauerhafte Abschaltdiagnose

- `Devices.WallboxX.LastStopReason` speichert den letzten Grund, aus dem ein
  besessener oder aktiver Wallboxausgang abgeschaltet wurde.
- `Devices.WallboxX.LastStopAt` speichert den zugehörigen Zeitpunkt.
- Normale Wartestatus überschreiben diese Diagnose nicht; zusätzlich wird der
  Abschaltgrund als Warnung protokolliert.

## Neu in 0.17.0-alpha.9 – geschützte Wallbox-Startsequenz

- Eine bereits begonnene Startsequenz bleibt bis zur bestätigten
  `allow=1`-Rückmeldung gegen kurzzeitige weiche Sollwertsprünge geschützt.
- Der EHZ kann die Wallbox dadurch beim Übergang nicht mehr unmittelbar nach
  der Freigabe wieder ausschalten und den Starttimer erneut auslösen.
- Harte Sicherheitsgrenzen und echte Freigabeentzüge stoppen weiterhin sofort.

## Neu in 0.17.0-alpha.8 – 50/50-Schalter ohne Wallbox-Abschaltung

- Der externe 50/50-Schalter steuert nur noch die Leistungsverteilung.
- Wird er ausgeschaltet, bleibt eine laufende Wallbox aktiv und erhaelt Vorrang;
  der EHZ uebernimmt nur die verbleibende Leistung.
- Die produktiven Sicherheitsfreigaben fuer Wallbox, EHZ und gemeinsamen Betrieb
  bleiben davon unabhaengig wirksam.

## Neu in 0.17.0-alpha.7 – stabilisierte Restart-Übergabe

- Eine laufende Wallbox bleibt nach dem Neustart zunächst im geschützten
  Übergabestatus.
- Die Übernahme wird erst abgeschlossen, wenn EMS-Regler und Messwerte
  standardmäßig zehn Sekunden durchgehend gültig waren.
- Wird der Regler während der Initialisierung nochmals ungültig oder schreibt
  Null-Sollwerte, beginnt die Stabilitätszeit neu und die Wallbox bleibt aktiv.

## Neu in 0.17.0-alpha.6 – synchronisierte Restart-Mindestlaufzeit

- Eine erfolgreiche Restart-Übergabe startet die Mindestlaufzeit jetzt sowohl
  im Produktivausgang als auch im vorgeschalteten Echtzeitverteiler neu.
- Dafür wird die neue Übergabegeneration `RestartHandoffSince` ausgewertet;
  eine Zustandsflanke von `OutputActive` ist nicht mehr erforderlich.
- Damit kann der Echtzeitverteiler nicht zwei Sekunden nach der Übernahme ein
  Null-Soll erzeugen und die Wallbox erneut in den Starttimer schicken.

## Neu in 0.17.0-alpha.5 – stabile WB/EHZ-Stromübergabe

- Sinkt das Wallbox-Soll, während eine vorherige Ampereerhöhung noch auf die
  go-e-Rückmeldung wartet, wird der offene Befehl durch den niedrigeren sicheren
  Amperewert ersetzt.
- Die Ladefreigabe bleibt dabei aktiv; die Wallbox fällt nicht auf 0 und startet
  keinen neuen 120-s-Countdown.
- Harte Sicherheitsgrenzen stoppen weiterhin unmittelbar.

## Neu in 0.17.0-alpha.4 – produktive 1-/3-Phasenregelung

- Das vorhandene externe Script schaltet weiterhin `go-e.*.phaseSwitchMode`.
- Der Adapter wartet auf den bestätigten Modus (`1 = 1P`, `2 = 3P`) und verwendet
  erst danach die zugehörigen Strom-, Leistungs- und Hausanschlussgrenzen.
- Der go-e-eigene Ladestopp während der Umschaltung wird für standardmäßig
  90 Sekunden toleriert; harte Sicherheitsbedingungen bleiben wirksam.
- Nach einer sicheren Restart-Übergabe beginnt die konfigurierte Mindestlaufzeit
  neu, statt einen alten persistenten Zeitstempel zu übernehmen.

## Neu in 0.17.0-alpha.3 – geschützte Restart-Übergabe

- Nach einer bestätigten Wiederübernahme bleibt die Wallbox standardmäßig für
  30 Sekunden gegen ein vorübergehendes Null-Soll des noch anlaufenden Reglers
  geschützt. Sie fällt dadurch nicht erneut in die Einschaltverzögerung.
- Fehler, fehlende Freigaben, Hausanschlussgrenzen und §14a/LPC bleiben während
  dieser Schutzzeit uneingeschränkt wirksam.
- Die Schutzzeit ist unter **Wallbox general** zwischen 10 und 120 Sekunden
  einstellbar (`wallboxRestartHandoffGraceS`, Standard 30 Sekunden).

## Neu in 0.17.0-alpha.2 – stabile 50/50- und SoC-Übergabe

- Die 50/50-Hysterese schaltet jetzt exakt **ab 4.000 W** ein und erst
  **unter 3.000 W** aus.
- Nach dem Ausschalten der 50/50-Verteilung bleibt die Wallbox vorrangig aktiv.
  Der EHZ gleicht nur den Rest unterhalb einer ganzen Wallbox-Ampere-Stufe aus.
- Eine Änderung des Mindest-SoC oder eine Erhöhung des Ziel-SoC unterbricht eine
  laufende Ladung nicht. Ein bereits erreichtes Ziel-SoC beendet sie weiterhin.
- Nach einem Admin-Speichern werden die abgeleiteten SoC- und Freigabewerte vor
  der geprüften Übernahme einer laufenden Wallbox aktualisiert.

## Neu in 0.17.0-alpha.1 – AP2 Admin/Konfiguration

- Eigene Reiter strukturieren Messwerte, Historie/Prognose und allgemeine
  Wallbox-Einstellungen. PV, Netzbezug/-einspeisung, Außentemperatur,
  Teilzähler, Fahrzeug-/SoC-Werte, Preisreihen und externe Freigaben können ohne
  JSON direkt eingetragen werden.
- Explizite Felder haben Vorrang. `dataPointMapJson` bleibt als kompatibler
  Migrations-Fallback erhalten; leere neue Felder löschen daher keine bestehende
  Zuordnung. `System.MappingStatus_JSON` zeigt explizite, übernommene und fehlende
  Zuordnungen.
- Für Wallboxen und EHZ gilt eine zentrale Hausanschlusssicherung mit gemeinsamer
  Reserve. Die Arbeitsgrenze ist Sicherung minus Reserve. Alte getrennte Grenzen
  bleiben ausschließlich zur Migration lesbar.
- Wallbox-Priorität kann automatisch, im Admin oder über ein externes Objekt
  bezogen werden. Dynamische Energiepreis- und Netzentgelt-Freigaben können
  ebenfalls aus externen Bool-Objekten kommen; ungültige externe Werte schalten
  die jeweilige Dynamik sicher aus und erzeugen einen Diagnosestatus.
- Die Außentemperatur erwartet °C. Ungültige oder fehlende Werte werden verworfen;
  die Prognose arbeitet dann mit ihrem konservativen Rückfall weiter. Der
  Historienzeitraum ist zwischen 7 und 365 Tagen konfigurierbar.
- Im gemeinsamen Betrieb steigt eine Wallbox standardmäßig nur noch um 1 A pro
  langsamem Zyklus. Der EHZ bekommt den Rest zur **gemessenen** Wallboxleistung,
  nicht zu einer vorweggenommenen Sollleistung. So wird die Einspeisung während
  einer trägen Fahrzeugreaktion unmittelbar nachgeregelt und die 50/50-Verteilung
  nähert sich kontrolliert an.
- Ein bereits EMS-eigener, bestätigter Wallbox-Ausgang bleibt bei einem normalen
  Adapterneustart oder GitHub-Update eingeschaltet. Die neue Instanz prüft alle
  Schutzbedingungen erneut und übernimmt den Auftrag ohne AUS/EIN-Unterbrechung.
  Beim Deaktivieren oder Entfernen der Instanz sowie bei ungültiger Übergabe wird
  weiterhin sicher abgeschaltet. Status: `Control.RestartHandoffActive`.
- Der EHZ darf bei bestätigter Rückmeldung Einspeisung mit einem größeren
  Aufwärtsschritt aufnehmen (Standard maximal 3.000 W). Bei −2.000 W NVP und
  6.500 W Istleistung ergibt sich beim Ziel −100 W direkt etwa 8.400 W statt nur
  der bisherigen 1-kW-Stufe. Temperatur-, Zuweisungs- und Hausanschlussgrenzen
  bleiben bindend.

Ein Update übernimmt bestehende Freigaben unverändert, setzt aber keinen bisher
deaktivierten produktiven Ausgang selbsttätig auf aktiv.

Hinweis für den ersten Wechsel von 0.16: Dessen bereits laufender Prozess kennt
die neue Restart-Übergabe noch nicht und kann die Wallbox bei genau diesem einen
Upgrade weiterhin kurz stoppen. Sobald 0.17.0-alpha.1 läuft, verwenden folgende
Restarts und GitHub-Updates die unterbrechungsfreie Übergabe.

## Neu in 0.16.0-alpha.2 – konsistente Wallbox-Timer

- Eine bereits produktiv laufende Wallbox wird unabhängig von einem kurzzeitig
  auf null fallenden internen Sollwert als laufend behandelt.
- Während ihrer Mindestlaufzeit startet deshalb kein neuer Einschalt-Countdown.
- `MinimumRunTimeActive` und `MinimumRunTimeRemaining_s` folgen dem bestätigten
  produktiven Ausgang und stimmen mit dem Countdown im Ausgangsstatus überein.

## Neu in 0.16.0-alpha.1 – Alpha-Gesamtsteuerung

- WB0, WB1 und WB2 dürfen gleichzeitig zur Adaptersteuerung freigegeben werden.
  Der neue Schalter **Arm ALPHA control for all released wallboxes + DHW** muss
  dafür zusätzlich ausdrücklich gesetzt sein.
- Produktiv lädt immer nur **eine** Wallbox. Seit alpha35 steht eine gültige
  manuelle Fahrzeugwahl vor dem laufenden EMS-Auftrag und der automatischen
  SoC-/Fahrplanreihenfolge. Die nächste Wallbox erhält erst nach bestätigtem
  `allow_charging = 0` und elektrischer Abschaltung der vorherigen eine Startfreigabe.
- Fahrplan und Echtzeitregler erzeugen ebenfalls nie parallele Wallbox-Sollwerte.
  Der EHZ bleibt parallel zulässig und regelt den nach der Ganzampere-Stufe
  verbleibenden Überschuss stufenlos aus.
- Erkennt der Alpha-Modus beim Übergang eine laufende, noch nicht dem EMS gehörende
  Wallbox, übernimmt er deren unbekannten Auftrag nicht. Er setzt sie zuerst
  kontrolliert auf AUS und startet sie bei vorhandenem Budget über die bestätigte
  Sequenz AUS → Mindeststrom → EIN neu.
- Eigentümerschaft, sichere Wiederübernahme nach ungeplantem Neustart,
  Startverzögerung, Mindestlaufzeit, Hausanschlussgrenzen, §14a/LPC sowie alle
  Geräte-, Messwert- und SoC-Sperren bleiben wirksam.
- Reale Phasenumschaltung ist weiterhin nicht Bestandteil dieses Alpha-Tests.
  Jede Wallbox arbeitet mit der im Admin bestätigten festen Phasenzahl.

Für den Alpha-Test werden alle drei Wallbox-Schreiber
`Werte_schreiben_0_V2`, `Werte_schreiben_1_V2`, `Werte_schreiben_2_V2` sowie die
konkurrierenden EHZ-Leistungsschreiber deaktiviert. Mess-, SoC-, Benutzer-/RFID-,
Hausanschluss-, §14a-/EEBUS-, Pumpen-, Temperatur- und Geräteschutzfunktionen
bleiben aktiv. Danach werden je Wallbox **Control release** und **Arm wallbox
output**, für den EHZ dessen Steuerfreigabe und die Kombinationsfreigabe sowie
zuletzt Alpha- und globale Schreibfreigabe gesetzt.

Die Rückkehr zum Skriptbetrieb erfolgt umgekehrt: zuerst die Gerätefreigaben
entziehen, auf `OutputOwned=false`, alle `OutputActive=false`, alle go-e-
Freigaben `0` und EHZ-Sollwert `0 W` warten, dann Alpha-/globale Freigabe aus
und erst anschließend die alten Ausgangsschreiber wieder starten.

## Neu in 0.15.5 – sichere Wiederübernahme nach Neustart

- War eine Wallbox vor einem ungeplanten Adapterneustart nachweislich im Besitz des
  EMS (`OutputOwned=true`) und produktiv aktiv (`OutputActive=true`), kann der neue
  Prozess den laufenden Auftrag ohne Abschaltimpuls wieder übernehmen.
- Vor der Übernahme werden erneut alle Freigaben und Sicherheitsbedingungen geprüft,
  darunter Verbindung, Gerätefehler, Fahrzeug/SoC, Hausanschlussschutz, §14a/LPC,
  feste Phasentopologie sowie bestätigter Ladestrom.
- Ist eine Bedingung ungültig oder fehlt die frühere EMS-Eigentümerschaft, erfolgt
  keine Übernahme. Ein noch eigener Ausgang wird dann wie bisher sicher gestoppt.
- Dies war in 0.15.5 auf ungeplante Prozessabbrüche begrenzt. Ab 0.17.0-alpha.1
  nutzt auch ein normaler Restart oder GitHub-Update die geprüfte Übergabe;
  Deaktivieren oder Entfernen der Instanz sendet weiterhin einen Stoppbefehl.

Version 0.15.5 ergänzt keine Objekte, entfernt keine Objekte und aktiviert keine
zusätzlichen produktiven Ausgänge.

## Neu in 0.15.4 – reale Mindestlaufzeit und Countdown-Diagnose

- Bei einer produktiv gesteuerten Wallbox beginnt die Mindestlaufzeit erst, wenn
  `Devices.WallboxX.OutputActive` den realen Start bestätigt. Ein bereits länger
  vorhandener Simulationssollwert kann die Mindestlaufzeit nicht mehr vorzeitig
  ablaufen lassen.
- Je Wallbox zeigen vier neue Diagnoseobjekte die aktive Einschaltverzögerung und
  Mindestlaufzeit sowie die jeweils verbleibenden Sekunden an:
  `StartDelayActive`, `StartDelayRemaining_s`, `MinimumRunTimeActive` und
  `MinimumRunTimeRemaining_s` unter `Vehicles.WallboxX`.
- Sicherheitsgrenzen, Gerätefehler, ungültige Daten, Hausanschlussschutz und §14a
  dürfen die Mindestlaufzeit weiterhin sofort übersteuern.

Version 0.15.4 ergänzt zwölf Diagnoseobjekte, entfernt keine Objekte und aktiviert
keine zusätzlichen produktiven Ausgänge.

## Neu in 0.15.3 – stabiler Wallbox-/EHZ-Betrieb

- Eine PV-geführte Wallbox startet erst, wenn ihre Mindestleistung zuzüglich
  **300 W Startreserve** mindestens **30 Sekunden** stabil verfügbar ist.
- Nach dem Start hält der Regler die Wallbox standardmäßig mindestens
  **120 Sekunden** auf ihrem Mindeststrom. Harte Sicherheitsgrenzen,
  Gerätefehler, ungültige Daten, Hausanschlussschutz und §14a bleiben vorrangig.
- Reicht ein Überschuss nicht für den Wallbox-Mindeststrom oder bleibt wegen der
  Ganzampere-Stufen Leistung übrig, übernimmt der EHZ diesen Rest als stufenloser
  Feinregler.
- Während einer laufenden Ladung berücksichtigt die Nachregelung die tatsächlich
  aufgenommene Wallboxleistung. Zieht ein Fahrzeug weniger Strom als der go-e-
  Sollwert erwarten lässt, können verbleibende 1-A-Stufen kontrolliert nachgeführt
  werden, ohne den Sollwert bei einem nicht ladenden Fahrzeug hochzuschrauben.
- Unter 4.000 W startet keine neue 50/50-Aufteilung. Wurde sie zuvor oberhalb
  von 4.000 W aktiviert, bleibt sie entsprechend der vorhandenen Hysterese bis
  unter 3.000 W aktiv.
- Meldungen unterscheiden jetzt unter anderem ein nicht angeschlossenes Fahrzeug,
  einen veralteten Fahrzeugstatus, einen unbestätigten SoC-Datenpunkt und einen
  erreichten Ziel-SoC.

Die drei Parameter liegen ab 0.17 unter **Wallbox general**:

- `Additional surplus before wallbox start`: 300 W
- `Stable surplus time before wallbox start`: 30 s
- `Wallbox minimum run time`: 120 s

Version 0.15.3 ergänzt drei Konfigurationsobjekte, entfernt keine Objekte und
aktiviert keine zusätzlichen produktiven Ausgänge. Die reale Phasenumschaltung
bleibt weiterhin extern.

## Neu in 0.15.2 – optionale Abfahrtszeit

- Ein leerer Wert in `ems-optimizer.0.Vehicles.WallboxX.DepartureTime` bedeutet
  jetzt **keine hinterlegte Abfahrt**.
- Das Fahrzeug bleibt dann im gesamten 48-Stunden-Horizont für die PV-geführte
  Planung verfügbar.
- Ohne Abfahrtszeit wird keine Deadline-Ladung ausgelöst, auch wenn deren
  Admin-Schalter aktiviert ist.
- Eine gesetzte Uhrzeit bleibt unverändert die harte Planungsgrenze.

**In Version 0.15.2 werden keine Objekte angelegt oder entfernt.** Die
Admin-Oberfläche und sämtliche produktiven Ausgänge bleiben unverändert.

## Neu in 0.15.1 – Issue #8

### Automatische Auswahl der §14a-Quelle

- Ist nur der optionale Binärkontakt konfiguriert, bedeutet der aktive Zustand
  ein festes gemeinsames Leistungsbudget. Standard sind **4.200 W**.
- Ist nur EEBUS-LPC konfiguriert, bestimmt weiterhin `LPC.state` zusammen mit
  `LPC.limit` das Budget.
- Sind beide Quellen konfiguriert, werden sie unabhängig ausgewertet. Begrenzen
  beide gleichzeitig, gilt automatisch das kleinere und damit strengere Limit.
- Ein unveränderter Binärkontakt bleibt gültig und wird nicht allein aufgrund
  seines alten Zeitstempels verworfen. Wert, Bestätigung und Qualität müssen
  weiterhin gültig sein. Dynamische EEBUS-Werte bleiben zeitüberwacht.
- Die Wirkrichtung des Kontakts und das feste Limit sind im Reiter **General**
  unter **§14a / EEBUS LPC** einstellbar. Voreinstellung: `true/1` ist aktiv,
  festes Limit 4.200 W.
- Mindeststrom und Pflichtladung können auch das feste Binärlimit nicht übersteuern.

**In Version 0.15.1 werden keine Objekte angelegt oder entfernt.** Produktive
Ausgänge bleiben nach dem Update ausgeschaltet; vorhandene Skripte werden nicht verändert.

## Neu in 0.15.0 – Issues #8 und #27

### §14a / EEBUS LPC

- `LPC.state = limited` aktiviert `LPC.limit` als gemeinsames Leistungsbudget der
  §14a-Verbraucher. Die aktuell gemessene elektrische Wärmepumpenleistung wird
  zuerst abgezogen; nur der Rest steht den Wallboxen zur Verfügung.
- `unlimitedAutonomous` und `unlimitedControlled` bedeuten kein aktives Limit.
  Fehlende, veraltete oder unbekannte dynamische LPC-Signale sowie `failsafe`
  sperren die Wallboxleistung sicher auf null.
- Solange die Wärmepumpe als nicht vorhanden konfiguriert ist, wird nichts für sie
  abgezogen. Wird sie als vorhanden markiert, ist ihr Leistungsdatenpunkt für ein
  aktives LPC-Limit verpflichtend.
- Mindeststrom und Pflichtladung dürfen das Budget nicht übersteuern.

Die Datenpunkte werden im Reiter **General** unter **§14a / EEBUS LPC** eingetragen.
Der optionale §14a-Binärkontakt darf leer bleiben, wenn allein `LPC.state` und
`LPC.limit` verwendet werden. Umgekehrt dürfen die LPC-Felder leer bleiben,
wenn nur der Binärkontakt mit festem Limit verwendet wird.

Neue Diagnoseobjekte:

- `ems-optimizer.0.Control.GridOperatorLimitActive`
- `ems-optimizer.0.Control.GridOperatorBudget_W` (`-1` bedeutet unbegrenzt)
- `ems-optimizer.0.Control.GridOperatorStatus`
- `ems-optimizer.0.Actual.HeatPump_W`

### Hausanschluss und Admin-Struktur

Die vollständige Konfiguration **House-connection protection** liegt nun im Reiter
**General**. Für eine richtungsrichtige Prüfung können Bezug und Einspeisung je
Phase als sechs SMA-Leistungsdatenpunkte angegeben werden. Nur ein vollständiger
Satz wird akzeptiert. Bleiben alle sechs Felder leer, verwendet der Adapter weiter
die drei Strombeträge als konservativen Rückfall. Dadurch ändert ein Update keine
bisherige Schutzkonfiguration; mit den Richtungswerten wird hohe Einspeisung aber
nicht mehr fälschlich als Bezug begrenzt.

### Phasenumschaltung

Der Adapter beschreibt weiterhin keinen Phasenumschalter. Er liefert
`Vehicles.WallboxX.RecommendedPhases` und das stabilisierte Ziel
`Control.Targets.WallboxX_Phases`. Die reale Umschaltung bleibt beim externen
Skript. Ab 0.17.0-alpha.4 liest der Produktivausgang zusätzlich den bestätigten
go-e-Modus und rechnet erst danach mit der neuen Phasenzahl.

**In Version 0.15.0 entfallen keine Objekte.** Produktive Ausgänge und
Phasenumschaltung bleiben nach dem Update unverändert bzw. ausgeschaltet.

## Neu in 0.14.0 – Issues #6 und #7

### Mindestströme aus den aktiven Wallboxskripten

- Die vorhandenen Objekte `javascript.0.ev.amin0`, `javascript.0.ev.amin1` und
  `javascript.0.ev.amin2` werden als manuelle Mindestströme gelesen. Ihre IDs sind
  pro Wallbox in der Admin-Oberfläche einstellbar; der Adapter beschreibt sie nicht.
- Nur bei `socfrei == 2` gelten zusätzlich die konfigurierbaren niedrigen SoC-Stufen:
  Mii standardmäßig bis 30 % mindestens 10 A und bis 10 % mindestens 16 A;
  EQV/EQE bis 50 % mindestens 10 A, bis 30 % mindestens 16 A und bis 10 %
  mindestens 25 A.
- Fahrzeug-, Phasen-, Leistungs-, Taper-, Hausanschluss- und
  Inbetriebnahmegrenzen bleiben vorrangig. Eine Forderung von 25 A wird zum Beispiel
  bei einer dreiphasig auf 16 A begrenzten EQV-Ladung sicher auf 16 A begrenzt.
- Die Regeln wirken konsistent in 48-h-Fahrplan, Echtzeitverteilung und
  Produktivausgang. Reale Befehle bleiben ganzzahlig und niemals zwischen 1 und 5 A.

### Ein zentraler NVP-Regler für Wallbox und EHZ

Zwei unabhängige Nullregler sind ausdrücklich ausgeschlossen. Der Echtzeitregler
berechnet zuerst die gesamte flexible Leistung und verteilt sie anschließend:

- Wallbox: grobe Leistungsstufe in ganzen Ampere
- Trinkwasser-EHZ: stufenloser Feinregler auf den NVP-Sollwert
- Standardverteilung: 50 % EHZ / 50 % Wallbox
- einphasig EIN oberhalb 4.000 W, AUS unterhalb 3.000 W
- dreiphasig EIN oberhalb 9.000 W, AUS unterhalb 8.000 W
- nicht nutzbare oder durch Ampere-Rundung verbleibende Leistung geht an das andere Gerät

Vor einer Erhöhung der Wallbox wartet der Produktivausgang, bis der EHZ seinen
neuen niedrigeren Anteil erreicht hat. Dadurch entsteht beim Umschichten kein
zusätzlicher Netzbezug; eine kurze zusätzliche Einspeisung ist sicherer und zulässig.
Bei einer notwendigen Reduzierung wird die Wallbox sofort zurückgenommen, der EHZ
füllt den verbleibenden Überschuss anschließend stufenlos auf.

Als Laufzeitschalter dient ausschließlich das vorhandene Objekt
`javascript.0.ehz.aufteilen`. Das Admin-Feld **Existing distribution switch data
point** ist mit dieser ID vorbelegt und kann auf eine andere ID gelegt werden.
Akzeptiert werden `true`/`false` sowie `1`/`0`; fehlende oder ungültige Werte
deaktivieren die gemeinsame Verteilung. Der Adapter beschreibt dieses Objekt nicht.

Für einen gemeinsamen Produktivtest müssen zusätzlich alle folgenden Sperren
bewusst freigegeben sein:

1. globale Schreibfreigabe,
2. eine oder mehrere Wallbox-Steuerfreigaben,
3. **Arm wallbox output** jeder freigegebenen Wallbox,
4. bei mehreren Wallboxen die **ALPHA-Mehrgerätefreigabe**,
5. EHZ-Steuerfreigabe,
6. **Arm combined wallbox + DHW production**,
7. gültiges und eingeschaltetes Aufteilungsobjekt.

Der zusätzliche Kombinationsschalter ist nach jedem Update standardmäßig aus.
Für den ersten Wallbox-Einzeltest bleibt die EHZ-Steuerfreigabe aus; dann arbeitet
die Wallbox wie in 0.13.0 allein gegen den NVP. Der Kombinationsbetrieb ist
softwareseitig vorbereitet, aber noch nicht an der realen Anlage abgenommen.

### Vorbereitung des Wallbox-Einzeltests

Vor dem ersten Test wird genau eine Wallbox ausgewählt. Für diese Wallbox sind
in der Admin-Oberfläche mindestens feste Phasenzahl, tatsächlich belegte
Netzphase bei einphasigem Laden, Strom-/Freigabeausgang sowie bestätigter Strom,
Verbindung und Fehlerstatus zu prüfen. Die sichere Startkonfiguration ist:

- globale Schreibfreigabe zunächst aus,
- nur die ausgewählte Wallbox vorhanden und zur Steuerung freigegeben,
- **Arm SINGLE wallbox test** nur für diese Wallbox an,
- Inbetriebnahmegrenze 6 A,
- EHZ-Steuerfreigabe und **Arm COMBINED wallbox + DHW production test** aus,
- automatische Phasenumschaltung aus und feste Phasenzahl am Gerät verifiziert.

Unmittelbar vor der Übernahme wird nur der vollständige aktive Schreiber der
ausgewählten Wallbox ausgeschaltet:

| Wallbox | Fahrzeug | auszuschaltender Schreiber |
|---|---|---|
| 0 | Mii/e-Up | `script.js.EV-Charge.Werte_schreiben_0_V2` |
| 1 | EQV | `script.js.EV-Charge.Werte_schreiben_1_V2` |
| 2 | EQE | `script.js.EV-Charge.Werte_schreiben_2_V2` |

Eine zugehörige automatische Phasenumschaltung muss ebenfalls aus sein.
Messwert-, SoC-, RFID-/Benutzerfreigabe-, `PV_Sicherung`-, §14a-/EEBUS- und
Geräteschutzskripte bleiben eingeschaltet. Erst danach wird die globale
Schreibfreigabe als letzter Schritt gesetzt.

Für die Rückkehr zum Skriptbetrieb zuerst die Wallbox-Steuerfreigabe entziehen
und auf bestätigte Ladefreigabe 0 sowie `OutputOwned=false` warten. Danach
**Arm SINGLE wallbox test** und die globale Schreibfreigabe ausschalten und erst
dann den oben genannten Schreiber wieder aktivieren. Der Adapter schaltet bei
Installation oder Update weder Skripte noch Produktivausgänge selbst um.

Der gemeinsame Test mit EHZ ist eine eigene zweite Inbetriebnahmestufe. Dann
müssen neben dem ausgewählten Wallbox-Schreiber auch die aktiven konkurrierenden
EHZ-Leistungsschreiber, insbesondere `script.js.E-Heizer.EHZ-Leistung_V2` und
`script.js.E-Heizer.EHZ-Aufteilen_V5`, anhand ihrer tatsächlichen vollständigen
IDs geprüft und ausgeschaltet sein. Schutz-, Pumpen-, Temperatur- und
Messskripte bleiben aktiv. Diese Umschaltung darf erst nach erfolgreichem
Wallbox-Einzeltest erfolgen.

### Neue Diagnoseobjekte in 0.14.0

Für die Wallboxen werden ergänzt:

- `ems-optimizer.0.Vehicles.Wallbox0.ManualMinimumCurrent_A`
- `ems-optimizer.0.Vehicles.Wallbox0.LowSocMinimumCurrent_A`
- `ems-optimizer.0.Vehicles.Wallbox0.RequestedMinimumCurrent_A`
- `ems-optimizer.0.Vehicles.Wallbox0.CurrentConstraintStatus`
- `ems-optimizer.0.Vehicles.Wallbox1.ManualMinimumCurrent_A`
- `ems-optimizer.0.Vehicles.Wallbox1.LowSocMinimumCurrent_A`
- `ems-optimizer.0.Vehicles.Wallbox1.RequestedMinimumCurrent_A`
- `ems-optimizer.0.Vehicles.Wallbox1.CurrentConstraintStatus`
- `ems-optimizer.0.Vehicles.Wallbox2.ManualMinimumCurrent_A`
- `ems-optimizer.0.Vehicles.Wallbox2.LowSocMinimumCurrent_A`
- `ems-optimizer.0.Vehicles.Wallbox2.RequestedMinimumCurrent_A`
- `ems-optimizer.0.Vehicles.Wallbox2.CurrentConstraintStatus`

Für die gemeinsame Verteilung werden ergänzt:

- `ems-optimizer.0.Control.ParallelDistributionReleased`
- `ems-optimizer.0.Control.ParallelDistributionReleaseStatus`
- `ems-optimizer.0.Control.CombinedProductionArmed`

**In Version 0.14.0 entfallen keine Objekte.** Bestehende Diagramme und die
bisherigen Freigabeobjekte bleiben erhalten.

## Neu in 0.13.0 – Issue #4

### Fahrzeugbedarf und Admin-Konfiguration

- Jede Wallbox lässt sich mit **Wallbox … present / include in planning** abwählen.
  Ihr Fahrplan und ihre Freigabe bleiben dann null; die bisherigen Objekte bleiben erhalten.
- **SoC limits source** legt pro Fahrzeug fest, ob die bisherigen gemappten
  Min-/Max-Datenpunkte oder die neuen Admin-Felder gelten. Standard bleibt
  **Existing mapped data points**; das vorhandene JSON kann unverändert bleiben.
- **Minimum SoC**: sofortiger Ladebedarf, auch ohne PV. **Target SoC**: darüber
  nur PV-Laden bis zum Ziel. Netzladung bis zum Ziel aufgrund einer Abfahrtszeit
  erfordert jetzt ausdrücklich **Allow grid charging to target before departure**
  (standardmäßig aus). Diese Änderung betrifft auch die Simulation.
- **Preferred wallbox**: externes Prioritätsobjekt, automatisch oder Wallbox 0/1/2.
  Seit alpha35 hat eine gültige manuelle Auswahl Vorrang vor laufenden Ladeaufträgen
  und der automatischen SoC-/Abfahrtsreihenfolge. Ohne manuelle Auswahl gelten
  weiterhin die automatischen Laderegeln. Sicherheitsgrenzen, Ziel-SoC und
  Geräte-/Benutzerfreigaben gelten bei jeder Auswahl.
- **Reduce current near target SoC** aktiviert zwei Stufen je Fahrzeug.
  Abstand zum Ziel wird in Prozentpunkten, die Stromgrenze in A je Phase eingegeben.
  Beispiel aus dem aktiven Mii-Skript: Ziel minus 5 Punkte → höchstens 13 A;
  Ziel minus 2 Punkte → höchstens 8 A. Für EQV/EQE separat einstellbar;
  standardmäßig bei allen aus, damit keine Fahrzeuggrenze ungefragt geändert wird.
  Beide Stufen wirken in Prognose, Echtzeitsimulation und Produktivausgang.
  Der Fahrplan berechnet sie aus dem fortgeschriebenen Fahrzeug-SoC.

Bei einer kurzen Restladung ist `valueW` im Fahrplan die mittlere Leistung des
15-Minuten-Fensters. `currentA` und `chargingMinutes` beschreiben den dazugehörigen
Ladestrom und die Dauer; real werden niemals 1–5 A angefordert.
Eine nicht vorhandene Hausbatterie gleicht in der Echtzeitsimulation keine Last mehr aus.

### Gesicherter Wallbox-Einzeltest

Die neue Ausgangsstufe benötigt **globale Schreibfreigabe**, **Wallbox vorhanden**,
**Wallbox control release** und die zusätzliche Bestätigung **Arm SINGLE wallbox test**.
Die zusätzliche Bestätigung ist standardmäßig aus, auch bei bestehenden Installationen.
Das anfängliche Produktionslimit beträgt **6 A**. Alle Ausgangs- und Rückmelde-IDs
werden pro Wallbox in der Admin-Oberfläche eingegeben; es gibt keine fest verdrahteten Geräte-IDs.

| Admin-Feld | Wallbox 0 / Mii | Wallbox 1 / EQV | Wallbox 2 / EQE |
|---|---|---|---|
| Writable go-e current | `go-e.0.amperePV` | `go-e.1.amperePV` | `go-e.2.amperePV` |
| Writable go-e release | `go-e.0.allow_charging` | `go-e.1.allow_charging` | `go-e.2.allow_charging` |
| Confirmed go-e current | `go-e.0.ampere` | `go-e.1.ampere` | `go-e.2.ampere` |
| go-e connection state | `go-e.0.info.connection` | `go-e.1.info.connection` | `go-e.2.info.connection` |
| go-e error code | `go-e.0.error` | `go-e.1.error` | `go-e.2.error` |

**Optional available current** bleibt leer, solange `go-e.0.avail_ampere`,
`go-e.1.avail_ampere` beziehungsweise `go-e.2.avail_ampere` keine gültigen Werte
liefern. Wird das Feld belegt, ist der Wert verpflichtend und begrenzt den Strom;
fehlende/veraltete Werte sperren dann den Ausgang. Die Fehlercodes werden gelesen,
aber niemals automatisch quittiert. Eine Stromreduktion lässt sich nicht allein
aus geringer Stromaufnahme eindeutig als Temperaturproblem erkennen.

Die Schreibfolge lautet: Ladefreigabe 0 bestätigen lassen, Mindeststrom schreiben,
bestätigte Ampere-Rückmeldung abwarten, erst dann Ladefreigabe 1. Ein eigener
Schreibauftrag (`ack=false`) zählt nicht als Rückmeldung. Bei Schreibfehler oder
Rückmelde-Timeout wird abgeschaltet und bis zum Adapter-Neustart gesperrt.
Der Regler erhöht nicht weiter, wenn das Auto den angeforderten Strom noch nicht
abnimmt. Er nutzt direkte NVP-Werte und ganze Ampere; normale Erhöhungen beachten
Regelintervall und Rampe, Abschaltungen und kleinere Schutzgrenzen wirken sofort
beim nächsten 2-Sekunden-Prüflauf.

Die Hausanschlussprüfung verwendet bevorzugt die phasenweisen SMA-Leistungen für
Bezug und Einspeisung. Ohne diese optionalen Richtungswerte werden die drei
konfigurierten SMA-Phasenströme weiterhin konservativ ausgewertet. Wallbox-Grenze:
standardmäßig 50 A, keine Erhöhung oberhalb 46 A. Die Zuordnung **Grid phase used
by wallbox L1** muss der tatsächlichen Verdrahtung entsprechen. Ein gültiges
begrenztes LPC-Signal reduziert die Wallbox auf das verbleibende §14a-Budget;
ungültige oder veraltete Signale stoppen sie.

**Bewusste Grenze der damaligen Version 0.13.0:** genau eine Wallbox produktiv und die
EHZ-Steuerfreigabe im Adapter aus. Die Phasenzahl wird für den Test physisch fest
eingestellt und unter **Verified fixed phases** bestätigt. Der Adapter schaltet
keine Phasenschütze. Seine 1-/3-Phasen-Prognose bleibt eine Empfehlung; der Ausgang
rechnet das Wattbudget auf die feste Test-Phasenzahl um. Der kombinierte Test
mit EHZ folgt nach erfolgreichem Einzeltest. Reale Phasenwechsel verbleiben
dauerhaft beim externen Skript und nutzen nur die EMS-Empfehlungen.

Vor dem Test müssen die aktiven Ampere-/Freigabe-Schreibskripte **der ausgewählten
Wallbox** und deren automatische Phasenumschaltung aus sein. Für den Mii ist der
geprüfte Schreiber `script.js.EV-Charge.Werte_schreiben_0_V2`; für die anderen
Wallboxen vor dem Umschalten die tatsächlichen aktiven Schreiber prüfen.
RFID-/Benutzerfreigabe, SoC-Zulieferung, `PV_Sicherung` und Netzbetreibersignale
bleiben erforderlich. Der EHZ bleibt während des isolierten Tests ebenfalls
aus bzw. ohne Leistungsanforderung, damit die NVP-Reaktion eindeutig messbar ist.
Das Update selbst schaltet kein Skript ab.

Zur Rückgabe an das alte Skript zuerst die Wallbox-Steuerfreigabe entziehen und
auf bestätigte Ladefreigabe 0 sowie `OutputOwned=false` warten. Erst danach den
alten Schreiber einschalten. Bei Kommunikationsverlust kann der Adapter eine
Abschaltung anfordern, aber deren physische Ausführung nicht garantieren;
Geräteschutz und lokale Schutzfunktionen bleiben notwendig.

### Neue Diagnoseobjekte (vollständige IDs)

| Zweck | Wallbox 0 | Wallbox 1 | Wallbox 2 |
|---|---|---|---|
| Bestätigter Produktionsstrom | `ems-optimizer.0.Devices.Wallbox0.OutputCommand_A` | `ems-optimizer.0.Devices.Wallbox1.OutputCommand_A` | `ems-optimizer.0.Devices.Wallbox2.OutputCommand_A` |
| Begründung / Wartezustand | `ems-optimizer.0.Devices.Wallbox0.OutputStatus` | `ems-optimizer.0.Devices.Wallbox1.OutputStatus` | `ems-optimizer.0.Devices.Wallbox2.OutputStatus` |
| Ausgang aktiv | `ems-optimizer.0.Devices.Wallbox0.OutputActive` | `ems-optimizer.0.Devices.Wallbox1.OutputActive` | `ems-optimizer.0.Devices.Wallbox2.OutputActive` |
| Steuerung noch übernommen | `ems-optimizer.0.Devices.Wallbox0.OutputOwned` | `ems-optimizer.0.Devices.Wallbox1.OutputOwned` | `ems-optimizer.0.Devices.Wallbox2.OutputOwned` |
| Schreib-/Rückmeldefehler | `ems-optimizer.0.Devices.Wallbox0.OutputFault` | `ems-optimizer.0.Devices.Wallbox1.OutputFault` | `ems-optimizer.0.Devices.Wallbox2.OutputFault` |
| Unter Mindest-SoC | `ems-optimizer.0.Vehicles.Wallbox0.BelowMinimum` | `ems-optimizer.0.Vehicles.Wallbox1.BelowMinimum` | `ems-optimizer.0.Vehicles.Wallbox2.BelowMinimum` |
| SoC-bedingte Stromgrenze | `ems-optimizer.0.Vehicles.Wallbox0.TaperCurrentLimit_A` | `ems-optimizer.0.Vehicles.Wallbox1.TaperCurrentLimit_A` | `ems-optimizer.0.Vehicles.Wallbox2.TaperCurrentLimit_A` |

Weitere neue Diagnosefelder je Wallbox: `OutputPhases`, `OutputLastWrite`,
`FeedbackCurrent_A`, `AvailableCurrent_A` sowie beim Fahrzeug `SocLimitsSource`.
**Keine Objekte entfallen in 0.13.0. Bestehende Diagramme funktionieren weiter.**

## Funktionen

### Simulierter my-PV-Trinkwasser-Controller (ab 0.6.0)

Der Trinkwasser-Heizstab wird als erstes Geraet mit seiner realen
Leistungskennlinie simuliert. Im Beobachtermodus schreibt der Adapter weder
`modbus.4.holdingRegisters.1000_Power` noch `javascript.0.ehz.power_vorgabe`
oder einen anderen Aktorwert.

Aus dem vorhandenen Skript wurden folgende Grenzen uebernommen:

- maximal 9.000 W
- Abschaltung ab 76,0 °C am unteren Speichersensor
- Wiedereinschaltung unterhalb 75,5 °C
- maximal 7.500 W von 70 bis 71 °C
- maximal 6.000 W von 71 bis 73 °C
- maximal 4.000 W von 73 bis 74 °C
- maximal 3.000 W von 74 bis 76 °C
- die temperaturabhaengigen Stufen greifen wie bisher bei mehr als 60 °C
  AC-THOR-Ausgangstemperatur
- maximal 3.000 W ab 76 °C AC-THOR-Ausgangstemperatur
- Sicherheitsabschaltung bei 82 °C am oberen Speichersensor
- Schichtungsgrenzen von 900 beziehungsweise 500 W
- simulierte Aenderungsbegrenzung von 1.000 W je zehn Sekunden

Die wichtigsten vollstaendigen Diagnoseobjekte sind:

- `ems-optimizer.0.Devices.MyPV_DHW.Available`
- `ems-optimizer.0.Devices.MyPV_DHW.Release`
- `ems-optimizer.0.Devices.MyPV_DHW.MustHeat`
- `ems-optimizer.0.Devices.MyPV_DHW.BottomTemperature_C`
- `ems-optimizer.0.Devices.MyPV_DHW.MiddleLowerTemperature_C`
- `ems-optimizer.0.Devices.MyPV_DHW.MiddleUpperTemperature_C`
- `ems-optimizer.0.Devices.MyPV_DHW.TopTemperature_C`
- `ems-optimizer.0.Devices.MyPV_DHW.OutletTemperature_C`
- `ems-optimizer.0.Devices.MyPV_DHW.RemainingCapacity_kWh`
- `ems-optimizer.0.Devices.MyPV_DHW.ActualPower_W`
- `ems-optimizer.0.Devices.MyPV_DHW.PlannedPower_W`
- `ems-optimizer.0.Devices.MyPV_DHW.TemperaturePowerLimit_W`
- `ems-optimizer.0.Devices.MyPV_DHW.SimulatedTargetPower_W`
- `ems-optimizer.0.Devices.MyPV_DHW.Status`

### SoC-, Phasen- und Fahrzeugverwaltung (ab 0.5.0)

Der `vehicle-manager` verwaltet alle drei Wallboxen getrennt. Er uebernimmt die
Semantik der vorhandenen EV-Skripte: Ziel-SoC erreicht bedeutet Sperre,
zwischen Mindest- und Ziel-SoC ist das Fahrzeug PV-flexibel und unterhalb des
Mindest-SoC besteht Pflichtladebedarf. Zusaetzlich werden `alw0…2`,
`socmin0…2`, `socmax0…2`, die
go-e-Anschlusszustaende und die konfigurierten SoC-Quellen ausgewertet. Beim Mii
kann damit der vorhandene geschaetzte SoC verwendet werden. `socfrei0…2` wird
als Vergleichswert angezeigt, die EMS-Freigabe jedoch aus den korrekt gemappten
SoC-Quellen neu berechnet. Damit wird die alte, teilweise nicht mehr passende
Fahrzeugzuordnung nicht ungeprueft uebernommen.

Pro Wallbox werden fehlende Fahrzeugenergie, Ladeenergie inklusive Verlusten,
naechste Abfahrt und spaetester sicherer Ladebeginn berechnet. Vor diesem
Zeitpunkt bleibt das Fahrzeug PV-flexibel. Danach plant der Adapter bei Bedarf
eine Pflichtladung bis zum Ziel-SoC. Pflichtladung, frueheste Deadline und
Prioritaet bestimmen die Reihenfolge. Seit Version 0.9.0 kann verbleibender
PV-Ueberschuss danach an weitere angeschlossene Fahrzeuge verteilt werden.
Damit bleibt die Prioritaet erhalten, ohne ungenutzte Leistung nur wegen einer
bereits ausgereizten ersten Wallbox einzuspeisen.

Die Fahrzeugdaten werden direkt auf der Konfigurationsseite eingestellt. Pro
Wallbox stehen Fahrzeugname, SoC-Datenpunkt, Batteriekapazitaet, maximale
Ladeleistung sowie die Stromgrenzen fuer ein- und dreiphasiges Laden bereit.
Der Haken **1-/3-phasige Umschaltung erlauben** entscheidet, ob der Planer
ueberhaupt dreiphasiges Laden empfehlen darf. Ohne Haken werden die
dreiphasigen Felder ignoriert.

Beispiel einer moeglichen Zuordnung:

| Wallbox | Fahrzeug | Phasenumschaltung | 1-phasig | 3-phasig |
|---|---|---:|---:|---:|
| 0 | Vehicle 0 | nein | 6–16 A | wird ignoriert |
| 1 | Vehicle 1 | ja | 6–16 A | 6–16 A |
| 2 | Vehicle 2 | ja | 6–16 A | 6–16 A |

Der Planer bevorzugt einphasiges Laden, wenn die benoetigte Energie bis zur
Abfahrt damit sicher erreicht werden kann. Bei grossem PV-Fenster oder wenn die
einphasige Leistung zeitlich nicht ausreicht, empfiehlt er fuer freigegebene
Fahrzeuge dreiphasiges Laden. Die eigentliche Umschaltung bleibt in dieser
Version simuliert.

Die Abfahrtszeit wird hier eingestellt:

- `ems-optimizer.0.Vehicles.Wallbox0.DepartureTime`
- `ems-optimizer.0.Vehicles.Wallbox1.DepartureTime`
- `ems-optimizer.0.Vehicles.Wallbox2.DepartureTime`

Format: `HH:MM`, Standard `06:00`. Die Prioritaet steht in:

- `ems-optimizer.0.Vehicles.Wallbox0.Priority`
- `ems-optimizer.0.Vehicles.Wallbox1.Priority`
- `ems-optimizer.0.Vehicles.Wallbox2.Priority`

Je Fahrzeug sind unter anderem folgende vollstaendige Objekte vorhanden
(entsprechend auch fuer `Wallbox1` und `Wallbox2`):

- `ems-optimizer.0.Vehicles.Wallbox0.Connected`
- `ems-optimizer.0.Vehicles.Wallbox0.SoC_pct`
- `ems-optimizer.0.Vehicles.Wallbox0.MinimumSoC_pct`
- `ems-optimizer.0.Vehicles.Wallbox0.TargetSoC_pct`
- `ems-optimizer.0.Vehicles.Wallbox0.Release`
- `ems-optimizer.0.Vehicles.Wallbox0.MustCharge`
- `ems-optimizer.0.Vehicles.Wallbox0.EnergyRequired_kWh`
- `ems-optimizer.0.Vehicles.Wallbox0.GridEnergyRequired_kWh`
- `ems-optimizer.0.Vehicles.Wallbox0.DepartureTimestamp`
- `ems-optimizer.0.Vehicles.Wallbox0.LatestStartTimestamp`
- `ems-optimizer.0.Vehicles.Wallbox0.PhaseSwitchEnabled`
- `ems-optimizer.0.Vehicles.Wallbox0.RecommendedPhases`
- `ems-optimizer.0.Vehicles.Wallbox0.Status`

### Simulierte NVP-Echtzeitregelung (ab 0.4.0)

Zusätzlich zum rollierenden 15-Minuten-Fahrplan berechnet der Adapter alle zwei
Sekunden eine schnelle Ausregelung am Netzverknüpfungspunkt (NVP). Der Fahrplan
entscheidet, welche Verbraucher im aktuellen Zeitfenster freigegeben sind und
welche Leistung sie höchstens erhalten. Die Echtzeitebene reduziert diese
Sollwerte bei einer Wolke und verteilt realen Überschuss innerhalb der
Fahrplangrenzen. Mehrere freigegebene Verbraucher bleiben dabei parallel aktiv;
die Batterie übernimmt die schnelle verbleibende Differenz.

Version 0.4.0 arbeitet ausschließlich als Simulation. Alle Ergebnisse werden
nur unter `ems-optimizer.0.Control` ausgegeben. Es wird kein Datenpunkt einer
Batterie, Wallbox, eines my-PV oder einer Wärmepumpe beschrieben.

Wichtige vollständige Objekte:

- `ems-optimizer.0.Control.Enabled`
- `ems-optimizer.0.Control.TargetGridPower_W`
- `ems-optimizer.0.Control.Deadband_W`
- `ems-optimizer.0.Control.ActualGridPower_W`
- `ems-optimizer.0.Control.PredictedGridPower_W`
- `ems-optimizer.0.Control.RemainingError_W`
- `ems-optimizer.0.Control.Targets.Battery_W`
- `ems-optimizer.0.Control.Targets.MyPV_DHW_W`
- `ems-optimizer.0.Control.Targets.MyPV_Heating_W`
- `ems-optimizer.0.Control.Targets.Wallbox0_W`
- `ems-optimizer.0.Control.Targets.Wallbox1_W`
- `ems-optimizer.0.Control.Targets.Wallbox2_W`
- `ems-optimizer.0.Control.Targets.Wallbox0_A`
- `ems-optimizer.0.Control.Targets.Wallbox1_A`
- `ems-optimizer.0.Control.Targets.Wallbox2_A`
- `ems-optimizer.0.Control.Targets.Wallbox0_Phases`
- `ems-optimizer.0.Control.Targets.Wallbox1_Phases`
- `ems-optimizer.0.Control.Targets.Wallbox2_Phases`
- `ems-optimizer.0.Control.Targets.PVBoostRelease`

Vorzeichen: `ems-optimizer.0.Control.TargetGridPower_W` ist bei Netzbezug
positiv und bei Einspeisung negativ. Der Standardwert `-100 W` hält eine kleine
Einspeisereserve. Für `ems-optimizer.0.Control.Targets.Battery_W` bedeutet ein
positiver Wert Laden und ein negativer Wert Entladen.

- rollierende 48-Stunden-Prognose in 15-Minuten-Schritten
- PV-Prognose für bis zu fünf getrennte PV-Flächen
- Hauslast- und bereinigte Grundlastprognose
- Lernprofile aus SQL-Historie nach Wochentag und Feiertag
- Energiepreis und dynamisches Netzentgelt getrennt aktivierbar
- Fahrpläne für Batterie, drei Wallboxen und zwei my-PV-Heizstäbe
- reine Freigabe- und Budgetplanung für Wärmepumpen-PV-Boost
- Trinkwassertemperatur und thermische Speicherkapazität in der Planung
- dreistufige Batterieladung mit Morgen-, Nachmittags- und Spätziel
- zeitlich möglichst späte, aber sichere Batterieladung
- Batterieentladung für Eigenverbrauch oder Preisverschiebung
- ECharts-kompatible `json_chart`-Datenpunkte
- Datenqualitäts-, Alters- und Plausibilitätskontrolle
- keinerlei Schreibzugriff auf reale Geräteausgänge

Wetter- und PV-Prognosen benötigen bestätigte Quellenwerte (`ack=true`), gültige
Qualität und einen Veröffentlichungszeitstempel, der höchstens sechs Stunden
alt ist. Der zukünftige Lieferzeitpunkt ist davon unabhängig. Wetter und alle
PV-Flächen werden über diesen Lieferzeitpunkt zusammengeführt; verschobene
`hourN`-Indizes werden nicht gleichgesetzt. `Forecast.WeatherValid` erfordert
Abdeckung von mindestens 36 Stunden im aktuellen 48-Stunden-Horizont.

Bei der Grundlastbereinigung muss für jeden eingeschlossenen flexiblen
Verbraucher ein gültiger SQL-Wert derselben Viertelstunde vorliegen. Fehlende
Werte bleiben unbekannt; ein aufgezeichneter Nullwert ist gültig. Die Hauslast
bleibt bei fehlenden Subtraktionswerten erhalten, die Grundlast nicht.
`History.Ready` benötigt ausreichende Hauslast- und Grundlastdaten sowie
vollständige Wochentagsprofile.

## Grundprinzip

> Historie vor Prognose vor Empfehlung.

1. Historische Messwerte bilden typische 15-Minuten-Profile.
2. Wetter, PV-Erwartung, Preise und bekannte Gerätezustände erzeugen eine
   rollierende Prognose.
3. Der Planer verteilt die erwartete Energie auf flexible Verbraucher.
4. Ein schneller Beobachter berechnet alle zehn Sekunden Empfehlungen aus den
   aktuellen Messwerten.
5. Sicherheitsfunktionen und reale Gerätecontroller verbleiben außerhalb des
   Adapters.

## Berücksichtigte Ressourcen

- PV-Erzeugung und Netzanschlusspunkt
- vier getrennte Gebäude- beziehungsweise Bereichszähler
- AC-gekoppelter Batteriespeicher
- bis zu drei Wallboxen
- my-PV Trinkwasser-Heizstab
- my-PV Heizpuffer-Heizstab
- Wärmepumpen-PV-Boost als Freigabeempfehlung
- Hausanschlussreserve
- §14a-, LPC- und LPP-Signale
- dynamische oder feste Energiepreise
- dynamische oder feste Netzentgelte

## Installation

In ioBroker unter **Adapter aus eigener URL installieren** folgende URL
verwenden:

```text
https://github.com/fuchs-1978/ioBroker.ems-optimizer
```

Danach eine Instanz `ems-optimizer.0` anlegen beziehungsweise die vorhandene
Instanz neu starten.

## Konfiguration

### Strukturierte AP2-Konfiguration ab 0.17.0-alpha.1

Die wichtigsten Einstellungen werden nicht mehr nur ueber EMS-Objekte oder das
erweiterte JSON gepflegt. Die Adapterseite ist in folgende Bereiche gegliedert:

- Allgemeine Freigaben, zentrale Hausanschlussgrenze und §14a/LPC
- Messwerte und optionale Teil-/Phasenmessungen
- Historie und Wetter-/PV-Prognose
- Preise & Tarife: Preisquellen, Steuerbasis und jährliche Netzentgelt-Zeitfenster
- allgemeine Wallbox-Regelung und Prioritätsquelle
- Wallbox 0, Wallbox 1 und Wallbox 2
- my-PV Trinkwasser
- my-PV Heizpuffer
- Hausspeicher
- NVP-Echtzeitsimulation
- erweiterte Migrationszuordnung

Je Fahrzeug werden Name, SoC-Datenpunkt, Kapazitaet, maximale Ladeleistung,
Freigabe der 1-/3-phasigen Umschaltung und die getrennten Stromgrenzen
eingestellt. Beim Trinkwasser-Heizstab sind die Temperaturdatenpunkte,
Speichergrenzen, Leistungskennlinie und Leistungsrampe sichtbar. Fuer Batterie
und Heizpuffer stehen Kapazitaet, Leistung und relevante Zielwerte bereit.

Sichtbare Datenpunktfelder überschreiben den entsprechenden Eintrag aus dem
Legacy-JSON. Bleibt ein sichtbares Datenpunktfeld leer, wird die vorhandene
JSON-Zuordnung weiterverwendet. Alle externen Objekt-IDs werden aus der
Adapterkonfiguration gelesen; die Auslieferung enthaelt keine anlagenspezifischen
Zuordnungen.

`dataPointMapJson` ist ab AP2 nicht mehr der normale Konfigurationsweg. Es bleibt
im Reiter **Advanced data points** nur erhalten, damit bestehende Installationen
ohne Datenverlust migrieren. Die wirksame Herkunft ist unter
`ems-optimizer.0.System.MappingStatus_JSON` nachvollziehbar.

Beispiel:

```json
{
  "DP_PV_POWER": "javascript.0.energy.pvPower",
  "DP_GRID_IMPORT": "meter.0.grid.importPower",
  "DP_GRID_EXPORT": "meter.0.grid.exportPower",
  "DP_HOUSE1": "meter.0.house1.power",
  "DP_HOUSE2": "meter.0.house2.power",
  "DP_HALL": "meter.0.hall.power",
  "DP_APARTMENT": "meter.0.apartment.power",
  "DP_BATTERY_SOC": "battery.0.soc",
  "DP_BATTERY_POWER": "battery.0.power"
}
```

Die Beispiel-IDs müssen vollständig durch die Datenpunkte der eigenen Anlage
ersetzt werden. Persönliche Anlagen- und Gerätekennungen sind nicht Bestandteil
dieses öffentlichen Repositorys.

## Historische Lernbasis

Der Adapter verwendet standardmäßig die letzten **84 Tage**; der Wert ist im
Reiter **History & forecast** zwischen 7 und 365 Tagen einstellbar. Die
SQL-Aufbewahrung sollte den gewählten Zeitraum mit Reserve abdecken. Für den
Standardwert werden mindestens 90 Tage empfohlen:

```text
Nur Änderungen speichern:     aktiviert
Entprellzeit:                  5 Sekunden
Minimales Speicherintervall:  60 Sekunden
Relog-Intervall:              900 Sekunden
Aufbewahrung:                 90 Tage
```

Benötigt werden insbesondere Historien für:

- PV-Gesamtleistung
- alle vier Bereichs- beziehungsweise Gebäudezähler
- Gesamtleistung jeder Wallbox
- Gesamtleistung des Trinkwasser-Heizstabs
- später die Gesamtleistung des Heizpuffer-Heizstabs

Die Abfragen erfolgen seit Version 0.2.9 speicherschonend nacheinander und in
Sieben-Tage-Blöcken. Die EMS-eigenen Ergebniswerte werden seit Version 0.2.10
maximal 90 Tage aufbewahrt.

Der Zustand der Lernbasis ist unter folgenden Objekten sichtbar:

```text
ems-optimizer.0.History.Building
ems-optimizer.0.History.Ready
ems-optimizer.0.History.Status
ems-optimizer.0.History.PVSamples
ems-optimizer.0.History.SubmeterSamples
ems-optimizer.0.History.LastBuild
```

## Zentrale Ergebnisobjekte

Seit alpha.52 gilt für die zugeordneten SMA-Gesamt-/Phasen-Netzquellen und den
Hausanschluss-Stromfallback eine einheitliche Frischegrenze von 30 s. Produktive
Steuerung, Schutz- und Messwertdiagnose zeigen denselben Vertrag. Andere
Quellentypen und Kommunikationsfristen behalten ihre eigenen Grenzen.
[Gültigkeitsregeln und Quellenfehlerdiagnose](docs/sma-source-freshness.md).

Aktuelle, normierte Messwerte:

```text
ems-optimizer.0.Actual.PV_W
ems-optimizer.0.Actual.GridPower_W
ems-optimizer.0.Actual.HouseLoad_W
ems-optimizer.0.Actual.Baseload_W
ems-optimizer.0.Actual.Wallboxes_W
ems-optimizer.0.Actual.MyPV_DHW_W
ems-optimizer.0.Actual.MyPV_Heating_W
```

Fahrplan und Status:

```text
ems-optimizer.0.Plan.Valid
ems-optimizer.0.Plan.Status
ems-optimizer.0.Plan.BatteryPower_48h_JSON
ems-optimizer.0.Plan.BatterySoC_48h_JSON
ems-optimizer.0.Plan.MyPV_DHW_48h_JSON
ems-optimizer.0.Plan.MyPV_Heating_48h_JSON
ems-optimizer.0.Plan.Wallbox0_48h_JSON
ems-optimizer.0.Plan.Wallbox1_48h_JSON
ems-optimizer.0.Plan.Wallbox2_48h_JSON
```

Kurzfristige Empfehlungen:

```text
ems-optimizer.0.Recommendation.Valid
ems-optimizer.0.Recommendation.PVBoostRelease
ems-optimizer.0.Recommendation.PVBoostAvailable_W
ems-optimizer.0.Recommendation.MyPV_DHW_W
ems-optimizer.0.Recommendation.MyPV_Heating_W
ems-optimizer.0.Recommendation.Reason
```

## ECharts

Die `json_chart`-Objekte entsprechen dem von ECharts und Open-Meteo
verwendbaren Format `[{"ts":"...","val":...}]`.

Leistungsdiagramm:

```text
ems-optimizer.0.Chart.PV_48h_json_chart
ems-optimizer.0.Chart.HouseLoad_48h_json_chart
ems-optimizer.0.Chart.Baseload_48h_json_chart
ems-optimizer.0.Chart.BatteryPower_48h_json_chart
ems-optimizer.0.Chart.MyPV_DHW_48h_json_chart
ems-optimizer.0.Chart.MyPV_Heating_48h_json_chart
ems-optimizer.0.Chart.PVBoostBudget_48h_json_chart
ems-optimizer.0.Chart.Wallbox0_48h_json_chart
ems-optimizer.0.Chart.Wallbox1_48h_json_chart
ems-optimizer.0.Chart.Wallbox2_48h_json_chart
ems-optimizer.0.Chart.GridPower_48h_json_chart
```

Preisdiagramm:

```text
ems-optimizer.0.Chart.EnergyPrice_48h_json_chart
ems-optimizer.0.Chart.GridFee_48h_json_chart
ems-optimizer.0.Chart.TotalPrice_48h_json_chart
```

Batteriediagramm:

```text
ems-optimizer.0.Chart.BatteryPower_48h_json_chart
ems-optimizer.0.Chart.BatterySoC_48h_json_chart
ems-optimizer.0.Chart.BatteryTargetSoC_48h_json_chart
```

## Vorzeichen

- `Actual.GridPower_W`: positive Werte bedeuten Netzbezug.
- `Plan.BatteryPower_48h_JSON`: positive Werte bedeuten Laden, negative Werte
  bedeuten Entladen.

## Sicherheit

Der Adapter ist kein Schutz- oder Sicherheitsgerät. Hausanschlussschutz,
Temperaturgrenzen, §14a-Vorgaben, Geräteschutz, Schütze und Notabschaltungen
müssen weiterhin durch geeignete lokale und deterministische Funktionen
gewährleistet werden.

Nichtnull-Stellbefehle erfordern ausdrückliche globale und gerätespezifische
Freigaben sowie gültige Schutz- und Messwerte. Sicherheits-Nullbefehle an zuvor
übernommene Ausgänge können auch bei ausgeschalteter Freigabe erforderlich sein.
Die konfigurierbaren Fremdausgänge sind Trinkwasser-Sollwert und optionaler
Istwert-Spiegel, die freigegebenen Wallbox-Ausgänge sowie ab alpha17 der
separat scharfgeschaltete Speicher-GS- und Heizpuffer-Sollwert. Die WP-Erweiterung
schreibt weiterhin nur eigene Empfehlungsobjekte. Details zur physisch
bestätigten Rückgabe und den Geräte-/Watchdog-Grenzen stehen in der
[alpha17-Anleitung](docs/alpha17-storage-thermal.md).

## Gerätefreigaben ab 0.11.0

Jedes geplante Gerät besitzt zwei getrennte Schalter auf der
Konfigurationsseite:

- **Vorhanden / in Planung berücksichtigen** nimmt das Gerät in Fahrplan und
  Simulation auf. Ist der Schalter aus, bleibt seine geplante Leistung null.
- **Steuerfreigabe** erlaubt beim Trinkwasser-EHZ zusammen mit dem globalen
  Hauptschalter die produktive Ansteuerung. Ab 0.16.0-alpha.1 können alle drei
  einzeln bestätigten Wallboxen freigegeben werden; die harte Verriegelung lässt
  weiterhin nur eine Wallbox gleichzeitig laden. Ab alpha17 können Batterie
  und Heizpuffer mit zusätzlichen getrennten Produktivfreigaben angebunden
  werden. Die Wärmepumpe bleibt zunächst eine reine Betriebs-Empfehlung ohne
  fremde Stellbefehle.

Darüber liegt die globale Freigabe **Master release for configured real outputs**.
Sie ist standardmäßig aus. Der EHZ-Ausgang wird erst freigegeben, wenn
alle drei Bedingungen gleichzeitig erfüllt sind: globaler Schalter,
gerätespezifische Steuerfreigabe und gültige Sicherheits-/Messwerte vorliegen.

Für den ersten Ausbau sollten nur Wallbox 0, Wallbox 1, Wallbox 2 und der
Trinkwasser-Heizstab als vorhanden markiert sein. Heizpuffer-Heizstab,
Hausbatterie und Wärmepumpe bleiben bis zur realen Inbetriebnahme ausgeschaltet.
Die vier Punkte der Trinkwasser-Temperaturkennlinie bestehen nun jeweils aus
einer frei einstellbaren Temperatur und der dazugehörigen maximalen Leistung.

### Produktiver Trinkwasser-EHZ ab 0.12.0

Der Ausgang ist im Auslieferungszustand gesperrt und zunächst auf 1.000 W
begrenzt. Vor jedem Schreiben prüft der Adapter die drei Freigaben, EMS- und
Reglergültigkeit, AC-THOR-Verbindung, vier Speichertemperaturen,
Ausgangstemperatur, Temperaturkennlinie, Hausanschlussschutz und die freie
Stromstärke jeder Phase. Die harten Stufen 2 und 3 besitzen wie im bisherigen
Skript eine Wiederzuschaltverzögerung von 30 Sekunden. Bei Verlust einer
Freigabe oder eines gültigen Messwerts sowie beim Adapterstopp wird ein zuvor
aktiver Ausgang auf 0 W gesetzt.

Alle fünf Temperaturwerte müssen zwischen 0 und 100 °C liegen. Für die
Temperaturkonfiguration gilt: Wiederanlauf < Abschaltung ≤ Notabschaltung und
Kennlinienbeginn < Leitungsschutz, jeweils innerhalb von 0–100 °C. Ungültige
Einstellungen sperren die Heizfreigabe. Eine konfigurierte Hausanschluss-
Schutzquelle muss einen bestätigten, qualitätsgültigen inaktiven Wert liefern;
ein älterer, unveränderter Schutzstatus bleibt gültig. Diese Prüfungen werden
auch nach Wartezeiten unmittelbar vor einem positiven Stellbefehl wiederholt.

```text
ems-optimizer.0.System.RealOutputsEnabled
ems-optimizer.0.Devices.MyPV_DHW.ControlEnabled
ems-optimizer.0.Devices.MyPV_DHW.OutputActive
ems-optimizer.0.Devices.MyPV_DHW.OutputCommand_W
ems-optimizer.0.Devices.MyPV_DHW.OutputStatus
ems-optimizer.0.Devices.MyPV_DHW.OutputLastWrite
ems-optimizer.0.Devices.MyPV_DHW.DirectGridPower_W
ems-optimizer.0.Devices.MyPV_DHW.ActuatorSettled
ems-optimizer.0.Devices.MyPV_DHW.ActuatorDifference_W
ems-optimizer.0.Devices.MyPV_DHW.CommandAge_s
ems-optimizer.0.Devices.MyPV_DHW.EffectiveStep_W
ems-optimizer.0.Devices.MyPV_DHW.ProductionRemainingError_W
ems-optimizer.0.Devices.MyPV_DHW.ControlReason
```

Seit Version 0.12.4 nutzt der produktive EHZ-Regler die aktuellen Import- und
Exportwerte direkt vom Netzverknüpfungspunkt. Nach einer Leistungserhöhung
wartet er, bis die gemessene AC-THOR-Leistung höchstens 300 W vom letzten
Befehl abweicht; nach spätestens 15 Sekunden darf er vorsichtig erneut
erhöhen. Bei Netzbezug reduziert er ohne diese Wartezeit. Die Schrittweite
wird nahe dem NVP-Ziel automatisch von maximal 1.000 W auf 500 W bzw. 200 W
verkleinert. Dadurch werden mehrere noch nicht umgesetzte Erhöhungen und das
beim Inbetriebnahmetest beobachtete Pendeln vermieden.

## Zweistufige Echtzeit-Simulation ab 0.8.0

Der 48-Stunden-Fahrplan ist eine strategische Freigabe und kein starrer
Leistungsdeckel. Wenn real mehr PV als prognostiziert zur Verfügung steht,
duerfen freigegebene Wallboxen und der Trinkwasser-Heizstab bis zu ihren
technischen, SoC- und Temperaturgrenzen mehr Leistung aufnehmen.

- Ab alpha.20 berechnet die Batterie die NVP-Abweichung jede Sekunde neu; Stellbefehle beachten weiterhin die konfigurierte Taktung und echte Rückmeldungen.
- Wallboxen und Heizstäbe ändern ihre Sollwerte standardmäßig alle 5 Sekunden. Damit kann der Trinkwasser-Heizstab den NVP ohne vorhandene Batterie zeitnah ausregeln.
- Wallboxen arbeiten nur mit ganzen Ampere und mindestens dem je Fahrzeug
  konfigurierten Mindeststrom.
- Wallboxänderungen sind auf 6 A je langsamem Zyklus begrenzt.
- Der Trinkwasser-Heizstab ändert sich um höchstens 1.000 W je langsamem Zyklus.
- Bei der Ampere-Abrundung freie Leistung wird dem stufenlosen Heizstab angeboten.
- Nach gedecktem Bedarf werden im Fahrplan weitere freigegebene Fahrzeuge
  nacheinander eingeplant. Produktiv startet die nächste Wallbox erst nach
  bestätigtem AUS der vorherigen.
- Die 1-/3-phasige Empfehlung beachtet den Umschalthaken und die getrennten
  Stromgrenzen jedes Fahrzeugs.
- Erreicht ein Gerät seine SoC-, Temperatur- oder Sicherheitsgrenze, bleibt es
  auch bei zusätzlicher PV-Leistung gesperrt.

Die unmittelbar simulierten Werte stehen vollständig unter:

```text
ems-optimizer.0.Control.Targets.Battery_W
ems-optimizer.0.Control.Targets.MyPV_DHW_W
ems-optimizer.0.Control.Targets.Wallbox0_W
ems-optimizer.0.Control.Targets.Wallbox0_A
ems-optimizer.0.Control.Targets.Wallbox1_W
ems-optimizer.0.Control.Targets.Wallbox1_A
ems-optimizer.0.Control.Targets.Wallbox2_W
ems-optimizer.0.Control.Targets.Wallbox2_A
ems-optimizer.0.Control.Targets.Wallbox0_Phases
ems-optimizer.0.Control.Targets.Wallbox1_Phases
ems-optimizer.0.Control.Targets.Wallbox2_Phases
```

## Abgleich der aktiven Wallbox- und E-Heizer-Skripte

Version 0.7.0 berücksichtigt ausschließlich die aktuell aktiven Skripte;
deaktivierte Altversionen wurden nicht übernommen.

| Funktion | Umsetzung im Adapter | Zuständigkeit bis zur Produktivfreigabe |
|---|---|---|
| Fahrzeugpriorität | Grundrang Wallbox 0/1/2, `socfrei`, `alw`, Fahrzeugstatus und `javascript.0.ev.prio` | Erst priorisiertes Fahrzeug, danach weitere Fahrzeuge mit Restueberschuss |
| SoC-Verwaltung | Mindest-/Ziel-SoC, `amin0..2` und die von `socfrei == 2` abhängigen Stromstufen | Fahrplan, Echtzeitverteilung und Produktivausgang |
| Phasenerkennung | Direkte Auswertung von L1/L2/L3 mit mehr als 5 A; alter Phasenwert nur als Rückfall | Adapter-Simulation |
| Wallbox + Trinkwasser | 50/50-Verteilung, Wallbox in ganzen Ampere, ungenutzter Anteil und Rundungsrest an den EHZ | Prognose und zentraler 2-s-Regler; produktiver Kombitest ab 0.14.0 separat gesperrt |
| Hysterese einphasig | EIN über 4.000 W, AUS unter 3.000 W | Konfigurierbar unter `Config.DHWParallelStartPower1P_W` und `Config.DHWParallelStopPower1P_W` |
| Hysterese dreiphasig | EIN über 9.000 W, AUS unter 8.000 W | Konfigurierbar unter `Config.DHWParallelStartPower3P_W` und `Config.DHWParallelStopPower3P_W` |
| E-Heizer-Schutz | 9-kW-Maximum und bestehende Temperaturkennlinie | Adapter simuliert den sicheren Sollwert |
| NVP-Ausregelung | Ein gemeinsamer Regler: Wallbox grob, stufenloser EHZ als Feinregler; später Batterie für den verbleibenden Fehler | Simulation; produktiv einzeln ab 0.12/0.13, Kombination ab 0.14.0 zur Abnahme vorbereitet |
| Ampere-/Freigabeschreiben, Hausanschlussschutz | Gesicherter Einzeltest mit Rückmeldung; ab 0.14.0 sichere gemeinsame Freigabekette | Je Aktor genau ein Schreiber; niemals Adapter und Bestandsskript gleichzeitig |
| Phasenumschaltung | rohe und stabilisierte 1-/3-phasige Empfehlung mit fahrzeugspezifischen Grenzen; kein Aktorzugriff | Ausschließlich bestehende lokale Skripte schalten real |
| RFID und Fehlerquittierung | Nicht doppelt implementiert | Bestehende lokale Skripte |
| EHZ-Pumpe und Raum-PV-Boost | Nicht doppelt implementiert | `EHZ-Pumpe_V2` und `EHZ-P2FBH` |

Der aktuelle Abgleich ist außerdem maschinenlesbar unter
`ems-optimizer.0.System.ActiveScriptAudit_JSON` abgelegt. Es werden mit dieser
Version keine Adapter-Objekte entfernt.

### Skriptumschaltung

Solange alle produktiven Gerätefreigaben ausgeschaltet sind, bleiben
**alle derzeit aktiven Wallbox- und E-Heizer-Skripte eingeschaltet**. Insbesondere
bleiben `PV_Sicherung`, `Werte_schreiben_0_V2`, `Werte_schreiben_1_V2`,
`Werte_schreiben_2_V2`, `EHZ-Pumpe_V2` und `EHZ-P2FBH` aktiv. Ein Abschalten der
Schreibskripte wäre ohne gezielte Übernahme falsch. Für den Wallbox-Einzeltest
und die spätere gemeinsame Inbetriebnahme gilt die konkrete Übergabeanleitung
oben. Version 0.15.1 schaltet kein Skript automatisch ab. Bei einer ausdrücklich
produktiv freigegebenen Übernahme werden wegen doppelter Entscheidungslogik
schrittweise folgende Skripte abgelöst:

- `PV_Fahrplan`
- `PV_Nacht`
- `PV_Ueberschuss_Freigabe`
- `PV_Ueberschuss_Stufen`
- `PV_Ueberschuss_Verteilung`
- `EHZ-Aufteilen_V5`
- `EHZ-Leistung_V2`

Die drei Skripte `Werte_schreiben_0_V2`, `Werte_schreiben_1_V2` und
`Werte_schreiben_2_V2` dürfen erst abgeschaltet werden, wenn der Adapter die
go-e-Ausgänge einschließlich Hausanschlussgrenze, §14a, Rampen und Rückmeldung
nachweislich selbst übernimmt. `PV_Sicherung`, die übergeordneten
§14a-/EEBUS-Funktionen, `EHZ-Pumpe_V2`, `EHZ-P2FBH`, Geräte- und
Temperaturschutz sowie Notabschaltungen bleiben auch dann als unabhängige
Sicherheitsebene aktiv. `PV_Ueberschuss_SOCmin` und `PV_min_max` bleiben in der
ersten Übergangsstufe ebenfalls aktiv, solange ihre Zustände noch Eingänge des
Adapters sind.

## Entwicklungshistorie

| Version | Änderung |
|---|---|
| 0.17.0-alpha.68 | Optionale temperaturabhängige Batterie-Mindestreserve mit variablen Schwellen, Prozentwerten und Prognosequelle; tägliche Auswahlperiode ab 20 Uhr Europe/Berlin, gleiche wirksame Untergrenze in Planung/Live, transparente Halte-/Ersatzdiagnose. Maximum und bestehende Tagesziele bleiben erhalten; keine neue Netzladefreigabe oder zusätzlicher SI-Schreiber. |
| 0.17.0-alpha.67 | Qualifizierte Parallelübergabe nach Ziel-SoC-Ende und unabhängig geprüfter Übernahme im aktuellen Prozess; bestehende −20-W-Wallboxtoleranz auch im zentralen Phasenbudget, Rohwerte und Schutzgrenzen erhalten. |
| 0.17.0-alpha.66 | Ungenutzte physisch freigegebene Wallboxen im Parallelbetrieb bestätigt AUS halten; bestehende Ladung erhalten, AUS-ACK und elektrische Ruhe abwarten, sequenzielle Leerlaufausnahme begrenzen. |
| 0.17.0-alpha.65 | Kontrollierte manuelle Prioritätsübergabe optionaler Ladungen im Parallelbetrieb; Reservierung bis frischem AUS-ACK und elektrischer Ruhe, geschützte Pflichtladungen, qualifizierter Start ohne zweiten vollständigen Countdown. |
| 0.17.0-alpha.60 | Laufende parallele Mindestladung mit gemessener Antwort und frischem Erhöhungsbudget; unveränderte EHZ-Nullfolge behält ihren Abschluss, unbeobachtete Reserven bleiben gesperrt; begrenzter lesender SQL-Abruf mit Sequenz-/Replaynachweis. |
| 0.17.0-alpha.59 | Bereits autorisierter 1P-Mindestladestart bleibt während Peer-Abschaltung innerhalb fester Befehls-/Fahrzeugfristen reserviert; zusätzliche Startabbrüche vermeiden, neue ON-/Erhöhungsbefehle und sämtliche Schutzbudgets bleiben geprüft. |
| 0.17.0-alpha.58 | Unbekannte EHZ-Temperaturen bleiben null; vollständige begrenzte Quellen-/Qualitätsdiagnose in Anzeige und produktiven Records, echte konstante Bestätigungen gültig, Schutzgrenzen unverändert. |
| 0.17.0-alpha.57 | Passive WP-Mess-/SG-Ready-Vorbereitung, getrennte Heiz-/Kühlboostwünsche mit Taupunktgrenze und übersetzter Admin; normierte vollständige WP-Messung für §14a, keine externen WP-Schreibausgänge. |
| 0.17.0-alpha.56 | Beobachtete Netz-Mindestladung endet ohne Nachlauf; PV-Fortsetzung erhält normale Timer, andere Mindestladungen und bestätigte Leistungsreservierungen bleiben geschützt. |
| 0.17.0-alpha.55 | Bereits bestätigte laufende 1P-Mindestladung bleibt beim Nachlauf einer anderen Wallbox erhalten; neue Starts, Phasenwechsel und reale Schutzbudgets bleiben begrenzt. |
| 0.17.0-alpha.54 | Begrenzte unabhängige go-e-Quellendiagnose, erhaltener AUS-Timeoutbefund und klare Anzeige der bleibenden Sperre nach spätem AUS; Schutzvertrag unverändert. |
| 0.17.0-alpha.53 | Parallele Mindest-SoC-Grundladung, Mehrleistung nach bestehender Priorität, sichere gemeinsame Last-/Phasenreservierung und passende Prognose-/SQL-Diagnose; sequenzieller Fallback bleibt einstellbar. |
| 0.17.0-alpha.52 | Einheitlich 30 s Quellenalter für zugeordnete SMA-Gesamt-/Phasen-Netzwerte und Hausanschluss-Stromfallback in Regelung, Schutz und Diagnose; asynchrone Quellenfehlerdiagnose auch für Hausphasen. |
| 0.17.0-alpha.51 | Eine frische, belegbar abgesteckte und elektrisch ruhende fremde Wallbox mit allow=1 unterbricht keine bereits aktive ausgewählte EMS-Ladung; neue Starts und offene Peeraktionen bleiben verriegelt. |
| 0.17.0-alpha.50 | Kompakte produktive Schema-3-Snapshots/Deltas mit verlustfreiem Replay, 30-s-Vollbasis und lesendem JSON-Decoder; Regelung und SQL-Einstellungen unverändert. |
| 0.17.0-alpha.49 | Wallbox-Netzdiagnose mit operativen 30 s, unabhängigen EHZ-Vertrag getrennt ausweisen; unveränderte zusätzliche Subsekunden-Snapshots vermeiden, Ereignisse und volle Rohframes erhalten. |
| 0.17.0-alpha.48 | SMA-Fehler mit Quellen- und Empfangszeit sowie einmaliger asynchroner ioBroker-Direktlesung diagnostizieren; Schutzpfad unverändert. |
| 0.17.0-alpha.47 | Gesamtnetzbezug/-einspeisung bis 30 s Alter; passende Ausgangs-, Phasenbudget- und Diagnoseprüfung. |
| 0.17.0-alpha.46 | Nutzbare Startphase für bestätigte gestoppte Zielwallbox vor Ladefreigabe nach Echtzeitbudget anfordern; laufende Phasenwechsel behalten ihre Timer. |
| 0.17.0-alpha.45 | Alte elektrische Schrittwartebedingung beim Ersetzen einer offenen Stromerhöhung entfernen; neue Schritte bleiben rückmelde- und budgetgebunden. |
| 0.17.0-alpha.44 | Gemessene Ein-Ampere-Nachführung laufender PV-Ladung mit elektrischer Schrittbestätigung und passenden EHZ-Reserven. |
| 0.17.0-alpha.43 | Verzögerte Echtzeit-Phasenentscheidung mit gültigem Budget; Topologieübergänge getrennt reserviert und negative Stromschritte korrigiert. |
| 0.17.0-alpha.42 | Gemessene Leistungsübergabe vom EHZ zur nächsten Wallboxstufe; qualifizierte Weitergabe nach Abstecken ohne erneuten vollständigen Starttimer. |
| 0.17.0-alpha.41 | Erwartete Phasen-Schreibechos und Ladepause als begrenzter Übergang; Ladeblock erhalten, Modus-ACK und elektrische Antwort getrennt. |
| 0.17.0-alpha.40 | Wallboxstart und Erhöhung nach realem Netzbudget statt nominaler EHZ-Sollabweichung; Startsequenz prüft Restleistung erneut. |
| 0.17.0-alpha.39 | Begrenzte EHZ-Wiederaufnahme nach frischer stabiler positiver Leistungsabweichung; Schutz- und ACK-Prüfungen bleiben erhalten. |
| 0.17.0-alpha.38 | Issue #98: produktive Ereigniskette im vorhandenen Recorder, PV-Quellenvertrag und klare Produktivtexte; deaktiviertes Master-gekoppeltes Phasenbeispiel und Asynchronie-/Timerregressionen. Reale Abnahme bleibt offen. |
| 0.17.0-alpha.37 | Issues #87–#92 und #94–#95: Warmwasserschutz, gültige Hysterese, bestätigte Schutzquelle, qualitätsgesicherte und zeitlich passende Prognosen, vollständige SQL-Grundlastbereinigung und gemeinsame Schatten-Zeitprüfung. Vergleichskriterien für die täglichen Probeläufe ergänzt. |
| 0.17.0-alpha.24 | Jahrestarife im Admin, direkte Viertelstundenpreise von Energy-Charts, gemeinsame Brutto-Preisberechnung und ausdrückliche Datenlücken ohne günstigen Ersatzpreis. |
| 0.17.0-alpha.23 | Issue #66: begrenzte historische Messwertpaarung im Schattenmodell, getrennte Telemetrie-/Korrekturgültigkeit, Sitzungsabdeckung und ereignistreue Recordverdichtung. |
| 0.17.0-alpha.22 | Issue #64: Plausibilitätsgrenze für zeitversetzte Netz-/WB-Messungen im Schattenmodell, aktuelle Versionsanzeige und korrekte Diagnose dauerhafter Benutzervorgaben. |
| 0.17.0-alpha.21 | Issue #62: −20-W-Toleranz für gültige Wallbox-Leistung, präzise Fehlerdiagnose, konsistente elektrische Schattenantwort, Budgetdiagnose und SQL-Auswertung mit Datenqualitätsprüfung. |
| 0.17.0-alpha.20 | Issues #57–#60: sekündlicher Speicher, Restladebedarf und Mehrfahrzeugplan, bestätigte Skriptphasen und begrenztes EMS-Phasenwarten, isoliertes Wallbox-Ausgangsmodell sowie zusammengehörige SQL-Ereignisdaten. |
| 0.17.0-alpha.15 | Start-/Stopp-Lifecycle, asynchrone go-e-Rückmeldungen, produktive Budgetauswahl, EHZ-Nachführung, SoC-Pflichtladung und Daten-/Planvalidierung geprüft und mit Regressionstests abgesichert. |
| 0.17.0-alpha.14 | Eigene konfigurierbare Wallbox-Ausschaltverzögerung bei vorübergehend zu wenig Überschuss. |
| 0.17.0-alpha.13 | Die Frischefrist der go-e-Messwerte beträgt konfigurierbar standardmäßig 30 Sekunden. Normales Abfragejitter knapp oberhalb von 15 Sekunden schaltet die Wallbox nicht mehr ab. |
| 0.17.0-alpha.12 | Produktive Abschaltungen werden nur einmal protokolliert. Fehlende oder veraltete Rückmeldungen nennen jetzt den konkreten betroffenen Messwert. |
| 0.17.0-alpha.11 | Die Restart-Übergabe akzeptiert nur System-, Regler- und Fahrplandaten, die nach Beginn des aktuellen Neustarts neu erzeugt wurden. Ein alter gespeicherter `Plan.Valid`-Wert kann die Übergabe nicht mehr vorzeitig beenden. |
| 0.17.0-alpha.10 | Dauerhafte Diagnoseobjekte `LastStopReason` und `LastStopAt` halten den letzten produktiven Abschaltgrund fest, auch wenn der normale Status bereits wieder einen Starttimer oder Wartestatus zeigt. |
| 0.17.0-alpha.9 | Eine begonnene Wallbox-Startsequenz bleibt bis zur bestätigten Ladefreigabe gegen weiche Sollwertsprünge geschützt. Dadurch führt der noch nachlaufende EHZ nicht mehr unmittelbar nach `allow=1` zu `allow=0` und einem neuen Starttimer. |
| 0.17.0-alpha.8 | Der externe 50/50-Schalter steuert nur noch die Verteilung. Beim Ausschalten bleibt die Wallbox aktiv und erhält Vorrang; die produktiven Sicherheitsfreigaben bleiben bestehen. |
| 0.17.0-alpha.7 | Restart-Übernahme endet erst nach zehn Sekunden durchgehend stabiler EMS-/Messdaten. Späte Initialisierungs-Nullwerte können die laufende Wallbox dadurch nicht mehr unmittelbar nach der Übernahme abschalten. |
| 0.17.0-alpha.6 | Eine neue Restart-Übergabe startet die produktive Mindestlaufzeit ausdrücklich auch im Echtzeitverteiler neu, selbst wenn `OutputActive=true` den Neustart ohne Zustandsflanke überlebt hat. |
| 0.17.0-alpha.5 | Ein sinkendes Wallbox-Soll ersetzt einen noch offenen höheren Amperebefehl, ohne `allow=0` auszulösen. Dadurch bleibt die Wallbox bei schnellen WB/EHZ-Neuverteilungen aktiv und fällt nicht erneut in die Einschaltverzögerung. |
| 0.17.0-alpha.4 | Produktive Wallboxregelung folgt dem bestätigten go-e-Phasenmodus: 1 = einphasig, 2 = dreiphasig. Während der geräteeigenen Umschaltung gilt eine Übergangstoleranz; 6 A werden dreiphasig als 4.140 W berechnet. Nach Restart-Übergabe beginnt die Mindestlaufzeit neu. |
| 0.17.0-alpha.3 | Erfolgreich übernommene Wallbox gegen kurzzeitiges Null-Soll während der Reglerinitialisierung geschützt; harte Sicherheitsgrenzen bleiben wirksam und die Einschaltverzögerung wird nicht neu aktiviert. |
| 0.17.0-alpha.2 | 50/50 startet exakt an der Einschaltschwelle; unterhalb der Ausschaltschwelle bleibt die Wallbox vorrangig aktiv und der EHZ schließt nur den Ampere-Rest. SoC-Ableitungen werden vor der Restart-Übergabe aktualisiert; Min-SoC- und höhere Ziel-SoC-Änderungen stoppen eine laufende Wallbox nicht. |
| 0.17.0-alpha.1 | Gemeinsame AP2-Umsetzung der Issues #5 und #28–#32: explizite Admin-Datenquellen mit JSON-Migration, zentrale Hausanschlussgrenze, eigene Wallbox-/Historien-/Prognosebereiche, externe Prioritäts- und Preisschalter sowie Diagnose. Kombiregelung nutzt gemessene Wallboxleistung und begrenzt Erhöhungen auf standardmäßig 1 A je Zyklus; EHZ-Einspeisenachführung bis 3 kW je bestätigtem Schritt. Laufende EMS-eigene Wallbox bleibt bei Restart/GitHub-Update aktiv und wird geprüft übernommen. Keine neue Ausgangsfreigabe wird aktiviert. |
| 0.16.0-alpha.2 | Zeitführung laufender Produktiv-Wallboxen korrigiert: kein erneuter Einschalt-Countdown bei kurzzeitigem internem Null-Sollwert; separate Diagnoseobjekte folgen der realen Mindestlaufzeit. |
| 0.16.0-alpha.1 | Alpha-Gesamtsteuerung für WB0, WB1, WB2 und Trinkwasser-EHZ. Harte Sequenzverriegelung: nie mehr als eine Wallbox gleichzeitig, bestätigtes AUS vor Übergabe, unbekannte laufende Fremdfreigaben werden zuerst kontrolliert gestoppt. EHZ bleibt während der Startverzögerung und parallel zur aktiven Wallbox Feinregler. Startreserve arbeitet nach Beginn des Countdowns als Hysterese; zusätzliche produktive Mindestlaufzeit-Sicherung direkt am Wallbox-Ausgang. Neue standardmäßig ausgeschaltete Alpha-Freigabe; reale Phasenumschaltung bleibt extern. |
| 0.15.5 | Sichere Wiederübernahme eines zuvor EMS-eigenen und weiterhin aktiven Wallbox-Auftrags nach ungeplantem Prozessneustart. Vollständige Live-Sicherheitsprüfung vor der Übernahme; bei fehlender Eigentümerschaft oder ungültigen Bedingungen wird nicht übernommen. Keine Objekte ergänzt oder entfernt und keine zusätzlichen Ausgänge aktiviert. |
| 0.15.4 | Produktive Wallbox-Mindestlaufzeit beginnt erst mit dem bestätigten realen Ausgang statt mit einem früheren Simulationssollwert. Einschaltverzögerung und verbleibende Mindestlaufzeit werden je Wallbox über vier Diagnoseobjekte sichtbar. Zwölf Objekte ergänzt, keine entfernt und keine zusätzlichen Ausgänge aktiviert. |
| 0.15.3 | Produktiven PV-Betrieb stabilisiert: konfigurierbare Startreserve, Startverzögerung und Wallbox-Mindestlaufzeit; nicht nutzbares Ganzampere-/Mindestleistungsbudget fällt an den EHZ-Feinregler zurück. Laufende Wallboxen werden anhand ihrer tatsächlichen Leistungsaufnahme nachgeregelt. 4/3-kW-Hysterese mit Tests abgesichert und Statusmeldungen für Fahrzeug/SoC präzisiert. Drei Konfigurationsobjekte ergänzt, keine Objekte entfernt und keine weiteren Ausgänge aktiviert. |
| 0.15.2 | Leere Wallbox-Abfahrtszeit als „keine Abfahrt“ umgesetzt. Das Fahrzeug bleibt dann im gesamten 48-Stunden-Horizont planbar; ohne Uhrzeit wird keine Deadline-Ladung ausgelöst. Keine Objekte ergänzt oder entfernt, keine Admin-Einstellungen und keine produktiven Ausgänge verändert. |
| 0.15.1 | Issue #8: statischen §14a-Binärkontakt mit konfigurierbarem Festlimit ergänzt. Binärkontakt und EEBUS-LPC werden automatisch anhand der angegebenen Datenpunkte ausgewertet; bei zwei aktiven Begrenzungen gilt das kleinere Limit. Statische Kontakte verfallen nicht wegen eines unveränderten Zeitstempels. Keine Objekte ergänzt oder entfernt und keine produktiven Ausgänge aktiviert. |
| 0.15.0 | Issues #8/#27: EEBUS-LPC als gemeinsames Budget von Wärmepumpe und Wallboxen umgesetzt; ungültige Signale sperren sicher. Phasenweisen Hausanschlussschutz um optionale getrennte Bezugs-/Einspeiseleistungen ergänzt und die zugehörigen Admin-Felder nach General verschoben. Der Adapter gibt weiterhin nur Phasenempfehlungen aus; reale Umschaltung bleibt beim externen Skript. Vier Diagnoseobjekte ergänzt, keine Objekte entfernt und keine produktiven Ausgänge aktiviert. |
| 0.14.0 | Issues #6/#7: manuelle Mindestströme `amin0..2` und nur bei `socfrei == 2` wirksame niedrige SoC-Stromstufen ergänzt; zentralen NVP-Regler für 50/50-Verteilung vorbereitet, Wallbox grob und EHZ stufenlos als Feinregler. Vorhandenes `javascript.0.ehz.aufteilen` als konfigurierbaren, nur gelesenen Laufzeitschalter übernommen; separater standardmäßig ausgeschalteter Kombinations-Arming-Schalter, Diagnose und sichere Übergabereihenfolge ergänzt. Keine Objekte entfernt. |
| 0.13.0 | Issue #4: Min-/Ziel-SoC und Fahrzeugpriorität im Admin, Mindest-SoC vor manueller Priorität, zwei konfigurierbare SoC-Reduktionsstufen in Prognose/Simulation/Output; gesicherter Wallbox-Einzeltest mit 6-A-Start, bestätigter Rückmeldung, Fehler-/NVP-/Hausanschlussprüfung. Neue Ausgänge bleiben aus; keine Objekte entfernt. |
| 0.12.4 | Produktive NVP-Regelung des Trinkwasser-EHZ auf direkte SMA-Netzwerte umgestellt; Rückmelde-/Beruhigungslogik für den AC THOR, sofortige Reduktion bei Netzbezug, adaptive 1.000-/500-/200-W-Schritte und zusätzliche Diagnoseobjekte ergänzt. |
| 0.12.3 | Zeitüberwachung an Sensorverhalten angepasst: unveränderte Tanktemperaturen bis 60 Minuten gültig, dynamische Ausgangstemperatur und Regler weiterhin eng überwacht. Produktiver Trinkwasser-Heizstab und langsame Zielverteilung standardmäßig alle 5 Sekunden. |
| 0.12.2 | Hausanschlussbegrenzung des EHZ auf aktuelle SMA-Phasenströme umgestellt; statische `FreieAmpere`-Werte dürfen unverändert bleiben, ohne den Watchdog auszulösen. |
| 0.12.1 | Watchdog ergänzt: produktiver EHZ fällt auf 0 W, wenn EMS- oder Echtzeitregelung nicht mehr innerhalb ihrer zulässigen Zeit aktualisiert werden. |
| 0.12.0 | Dreifach gesperrter Produktivausgang ausschließlich für den Trinkwasser-EHZ; konfigurierbarer Sollwert, 1-kW-Inbetriebnahmegrenze, Temperatur-/Daten-/HA-Prüfung, Stufenverzögerung und sichere Abschaltung. |
| 0.11.0 | Globale und gerätespezifische Freigaben ergänzt; nicht vorhandene Geräte werden aus Planung und Simulation entfernt. Trinkwasserkennlinie auf vier konfigurierbare Temperatur-/Leistungspaare umgestellt und sichere Skript-Umschaltfolge dokumentiert. |
| 0.10.0 | Konfigurationsseite fuer Fahrzeuge, beide Heizstaebe, Batterie, NVP-Regelung sowie Preise/Netzentgelte gegliedert; Trinkwasser-Temperaturkennlinie konfigurierbar. |
| 0.9.0 | Sichtbare Fahrzeugkonfiguration, eigener Haken fuer 1-/3-phasige Umschaltung, getrennte Stromgrenzen und parallele Nutzung mehrerer Wallboxen bei Restueberschuss. |
| 0.8.0 | Fahrplan als Freigabe statt starrem Leistungsdeckel; zusätzliche reale PV-Leistung wird verteilt. Wallboxen in ganzen Ampere ab 6 A, langsame Verbraucher alle 10 s und Batterieausregelung alle 2 s. |
| 0.7.0 | Aktive Wallbox-/E-Heizer-Skripte abgeglichen: vollständige Fahrzeugpriorität, direkte Phasenerkennung und 50/50-Verteilung mit 4/3-kW- bzw. 9/8-kW-Hysterese in Prognose und 2-s-Simulation. |
| 0.6.0 | Trinkwasser-Heizstab mit Temperaturkennlinie, 9-kW-Grenze und reiner Sollwertsimulation ergänzt. |
| 0.3.2 | Versionsmeldungen des Adapters vereinheitlicht; keine Änderung der EMS-Logik oder Objekte. |
| 0.3.1 | Konfigurierbare Mindestgrundlast verhindert unplausible Nullwerte nach Abzug historischer flexibler Verbraucher. Standard: 500 W über `ems-optimizer.0.Config.MinimumBaseload_W`. |
| 0.3.0 | EMS-Logik ohne Funktionsänderung in Module für Kern, Historie, Prognose, Planung, Beobachtung und Start getrennt. |
| 0.2.10 | Aufbewahrung der EMS-eigenen SQL-Ausgänge auf 90 Tage begrenzt. |
| 0.2.9 | SQL-Historie speicherschonend nacheinander und in Sieben-Tage-Blöcken. |
| 0.2.8 | Adapter-Icon und Objekt `info.connection` ergänzt. |
| 0.2.7 | Batterieladung in das spätestmögliche sichere PV-Fenster verschoben. |
| 0.2.6 | Fahrzeug-SoC, Ladeziel und Freigabe sowie parallele Verteilung zwischen Trinkwasser und Wallbox ergänzt. |
| 0.2.5 | Dreistufige Batterieladung: morgens 70 %, nachmittags 90 %, später Abschluss auf 100 %. |
| 0.2.4 | Batterieentladung für Eigenverbrauch und Kennzahlen zur Speicherbewertung ergänzt. |
| 0.2.3 | PV-Skalierung korrigiert; Hauslast und bereinigte Grundlast getrennt. |
| 0.2.2 | my-PV-Historie auf einen historisierten Gesamtleistungswert umgestellt. |
| 0.2.1 | ECharts-kompatible `json_chart`-Objekte ergänzt. |
| 0.2.0 | 48-Stunden-Gerätefahrplan für Batterie, zwei Heizstäbe, PV-Boost und drei Wallboxen. |
| 0.1.2 | Vier Unterzähler, Profile je Wochentag/Feiertag und getrennte Preisbestandteile. |
| 0.1.1 | Wetter- und PV-Prognose für fünf PV-Flächen. |
| 0.1.0 | Erster reiner Beobachtungsmodus. |


## Archived package news for alpha.130

### 0.17.0-alpha.123

Bridge short telemetry gaps for confirmed running wallboxes up to 60 seconds total sample age with fresh SMA, unchanged current, full reservations and conservative limits.

Kurze Messluecken bestaetigt laufender Wallboxen bis maximal 60 Sekunden Messwertalter ueberbruecken: aktuelle SMA-Werte, unveraenderter Strom, volle Reservierung und konservative Grenzen.

## Archived package news for alpha.131

### 0.17.0-alpha.124

Allow the bounded no-write wallbox telemetry bridge with a valid explicitly inactive groupNet constraint; keep active or unknown group limits, configured LPC fences and all existing safety checks effective.

## Archived package news for alpha.133

### 0.17.0-alpha.126

Manual wallbox minimum charging now uses the qualified EMS SoC and target in live control and planning; legacy socfrei is comparison telemetry only.

Manuelle Wallbox-Mindestladung nutzt in Live-Regelung und Planung nur den gültigen EMS-SoC samt Ladeziel; altes socfrei dient nur noch zum Vergleich.

## Archived package news for alpha.134

### 0.17.0-alpha.127

An established charger can retain its confirmed current and full reservation through lost communication while fresh SMA and protection checks remain valid; warning instead of age-only OFF, including Mii taper and manual minimum charging.

Bestaetigte laufende Ladung bleibt bei Kommunikationsausfall mit voller Reserve bestehen, solange SMA und Schutzpruefungen gueltig sind; Warnung statt altersbedingtem AUS, auch beim Mii mit SoC-Stromreduzierung und manuellem Mindeststrom.

## Archived package news for alpha.135

### 0.17.0-alpha.128

Fixed 1P wallboxes without phase-mode feedback retain qualified measured power for PV amp steps; nominal hard reserves and real pending phase transitions remain protected.

Feste 1P-Wallboxen ohne Phasenmodus-Rueckmeldung nutzen bestaetigte Istleistung fuer PV-Stromschritte; nominale Schutzreserven und echte offene Phasenwechsel bleiben erhalten.

## Archived package news for alpha.136

### 0.17.0-alpha.129

Validate Node.js 22/24/26, update adapter-core/testing minimums and bound published news with an automatic package guard.

Node.js 22/24/26 pruefen, Mindestversionen von adapter-core/testing aktualisieren und Versionsnachrichten mit automatischer Paketpruefung begrenzen.

### 0.17.0-alpha.150

Load SQL learning history incrementally in daily chunks; resume completed chunks and retry background failures without overlapping unresolved queries.

### 0.17.0-alpha.164

Add read-only departure feasibility, configuration conflicts, bounded transition/response analysis, regulation metrics, empirical forecast bands and a general offline version replay. Offer recent-weighted load profiles as an opt-in; retain compatible defaults and explicit unknowns.

### 0.17.0-alpha.165

Prepare a read-only staged battery strategy: buffer around the planned SoC, prioritize vehicle minima, bound optional vehicle support and estimate the night energy gap. Require fresh device SoC limits; no change to production allocation or hardware release.

### 0.17.0-alpha.166

Restructure the EMS overview with compact operating status, current notices and devices; collapse planning, daily balances and technical diagnostics. Presentation only; control and SQL remain unchanged.

### 0.17.0-alpha.167

Prepare a persistent per-vehicle mobility reserve, default 0 percent (off), in the EMS object tree. Show its bounded energy subset and existing departure in the read-only strategy preview. No productive price or immediate-charging change.

### 0.17.0-alpha.294

- Configure the unit of appliance power measurements.

## 0.17.0-alpha.316

- Keep other cars charging during a delayed idle wallbox poll and store measured export after mandatory vehicle charging has received its allocation.

### 0.17.0-alpha.328

- Keep a PV charge running when later surplus can replenish the home battery before its next charge target.
