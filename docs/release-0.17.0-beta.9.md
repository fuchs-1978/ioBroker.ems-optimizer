# 0.17.0-beta.9 – Level the long overnight vehicle duty

## Changes

- When the smaller two independently tariff-qualified one-phase morning duties can take turns, the previously constant long duty now uses whole-ampere quarter-hour reservations across their common cheap dark block. The two shorter reservations remain unchanged. The long duty uses more available power in low-load quarters and less during each short charge, retaining one continuous reservation.
- Each candidate uses both the house and aligned non-vehicle net-grid forecast (including planned battery, heating and appliances); compare reserved peak and the energy-limited forecast peak before accepting a new plan. Check distinct known phase mappings, conservative phase headroom, current/taper limits, same-price timing and the full remaining energy including forecast rounding. Reserve pickup time, and prefer a free final recovery quarter if feasible at the same peak.
- Recheck remaining SoC and site load on rolling updates. Keep the current active quarter and retain a feasible running plan within a one-ampere peak tolerance. If the remaining energy no longer fits, use the independent tariff/departure fallback. An active grid-operator limit, uncertain phase, incompatible taper or unavailable forecast prevents this new optimization.
- `smoothCompanion` in the long vehicle's morning reservation identifies the unchanged staggered short duties. No configuration migration, phase-follower update or new output permission is required.

## Replay of 19 December 2026

The 23:00–05:00 domestic load forecast and initial SoCs of 68%, 34%, 49% (targets 75%, 50%, 50%) yield 24.06 kWh of planned site import. The existing constant-long-duty plan peaked at 4.869 kW. The new regression replay peaks at 4.175 kW versus a 4.010 kW mean (+4.1%). All three energy targets fit within the low tariff. The 5% goal remains soft; measured results can differ, especially with SoC telemetry delays or additional house load.

## Scope

This is a deliberately constrained optimization of the existing staggered-companion case, not a general-purpose solver or a hard site-power cap. The existing live phase, device, grid-operator and mobility-reserve protections remain authoritative. If the constraints or tariff change, meeting the minimum SoC takes precedence over the planned peak. No physical deployment test is claimed.
