# 0.17.0-beta.10 – Preserve the running overnight minimum

The 19–20 December 2026 installation recorded an interruption of the EQV's NT charge while below its minimum and a late three-phase catch-up. The early validated SoC corrections alone do not reproduce the interruption; the regression tests additionally cover loss of a coordinated stage at a quarter boundary.

- A confirmed, actively charging one-phase long companion may recover its current cheap block if rolling coordination is lost. Recalculate the remaining tapered energy in whole amperes, subject to independently derived limits; never reclaim an expired short staggered reservation.
- In the last cheap quarter, a previously coordinated active one-phase charge with at most one percentage point remaining may finish immediately on one phase if the remaining physical charging time is at most ten minutes and fits before the morning deadline. Only if the cheap time is insufficient, it can use the immediately following tariff quarter for the minimum remainder. A larger shortfall retains the ordinary phase escalation.
- Invalid session/phase, operator limitation, manual intervention, bookings, changed tariff, and reached minimum retain existing independent control and protection paths. The actual EV and site protection logic remains unchanged.

The actual effect on the grid-import peak must be verified after installation; a replay of the SoC observations is not a full reconstruction of every live decision.
