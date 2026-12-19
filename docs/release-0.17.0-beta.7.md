# 0.17.0-beta.7 – Stable overnight charging transitions

## Changes

- Morning minimum SoC: an unclocked, whole-percent report that contradicts a completed, continuously metered automatic charge by one to less than two percentage points may now enter the bounded confirmation window. A newly received report must be less than 20 minutes old. For this small rollback the window lasts at most 20 minutes after first receipt (larger drops keep the existing source-time limit); repeated polling or adapter restart cannot renew it. A distinct measurement, departure pressure, insufficient mobility reserve or broken counter continuity ends the hold. Explicit measurement clocks and manual corrections retain their existing priority. The reported SoC remains visible separately.
- Parallel charging: when a finishing peer reduces the shared soft power budget before its previous physical reservation is released, retain an already-running, confirmed 1P minimum if the car has an independent current and previously allocated tariff authorization covering that minimum. No new start, power increase or phase change is authorized by this exception. Actual peer/heater reservations, electrical limits, source validation and phase-transition safeguards remain binding.
- The separate phase follower revision 3 and restart-adoption logic from beta.6 are unchanged.

## Regression coverage

Tests reproduce a report delayed by 19 minutes after a morning minimum and a tariff-funded car reducing to 6 A while its finishing peer's 4.83 kW reservation remains in place. They also cover confirmation, expiry, deadline pressure, lost tariff authorization, an inactive output, pending phase transition and insufficient hard headroom.

## Migration

No configuration or object migration is required. Validate the first overnight charge and inspect `Control.WallboxN.AllocationDiagnostics_JSON` (including `runningPriceMinimumW`) and reported versus estimated SoC.
