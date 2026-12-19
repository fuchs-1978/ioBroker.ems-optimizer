# 0.17.0-beta.8 – Dynamic NT site peak optimization

## Changes

- Morning vehicle coordination compares both the independent household forecast and the most recent valid, aligned net-grid forecast minus the vehicle loads. This includes the planned storage, heater and appliance consumption; before a future vehicle reservation starts, a changed non-vehicle load can invalidate it. Already running, feasible reservations are not interrupted merely to optimize the forecast. Whole amperes, confirmed phases, minimum currents, charging time, mobility reserve, the departure fallback and physical limits remain binding.
- The current quarter can additionally consider an acknowledged, fresh measured household base load when all observer inputs are valid. A transient lower measured value does not lower the conservative forecast phase budget.
- The optional price-battery plan now redistributes already authorized grid energy within the same contiguous, dark, valid Modul-3 low-tariff block. A water-fill minimizes the total site peak including vehicles and heat, honors available charge power, keeps minimum contiguous charging blocks, and preserves each original energy release deadline. The current quarter is excluded from schedule redistribution. A complete storage replay must preserve purchase energy, thermal/PV-independent battery service, PV intake, reserve charging, and the post-block SoC/commitments.
- Within a current NT quarter, the optional battery price grant can be reduced using actual measured site load and pending vehicle/heater demand, but only when another storage replay proves that the reduced energy fits in already scheduled later quarters of the identical tariff. This is reduction-only; no new grid authorization, reserve reduction, phase change or mandatory-vehicle curtailment. Hard grid-operator and device limits remain authoritative.
- New diagnostic: `Plan.NightPeakDiagnostics_JSON`, containing time-weighted remaining NT average, peak, energy, 5% soft target, and accepted battery redistribution evidence. The 5% target is not an output cap and is not guaranteed if energy deadlines or physical constraints require a higher peak. The battery plan may include a time-bounded `nightPeakFlex` reduction proof for its current slot.

## Scope and fallback

No configuration migration is required. Existing tariff/SoC/phase permissions and the phase follower revision 3 remain unchanged. The optimizer uses the existing heating scheduler; it does not introduce heat-pump actuation or reschedule manual and urgent charging sessions. Missing, invalid or incompatible forecasts retain the independent feasible schedules. A running mandatory charge is never reduced solely to meet the soft peak target. A later plan is rebuilt from measured SoCs and refreshed forecasts; until a new qualified plan exists, the live reduction is limited to the proven current-quarter amount.

## Regression coverage

Tests include changed non-EV load before an accepted two-car reservation, same-price storage energy conservation, preservation of release deadlines and post-window SoC, rejection of unequal-price transfers, weighted remaining NT diagnostics, and bounded live correction with an expired or absent proof. The actual first NT operation should be checked against the measured 15-minute site power and minimum SoC completion. No direct physical test is claimed.
