# 0.17.0-beta.6 – Safe phase retention during restart

Released 2026-12-19.

## Change

- Hold the previously confirmed electrical topology of retained active EMS-owned wallboxes during restart adoption. A transient newly initialized phase target cannot displace the acknowledged topology. Genuine pre-restart phase destinations and invalid evidence remain distinct.
- Keep the global restart handoff active while any retained output still awaits adoption. One failed or completed adoption cannot cancel another car's protected takeover.
- Update the optional externally installed phase follower to revision 3. Withhold new phase commands during restart adoption and require a fresh heartbeat from the current restart generation before resuming the ordinary phase policy.

Existing electrical measurements, output acknowledgement, current limits, shared consumption constraints and timeouts remain required. An unsafe or withdrawn charging permission can still stop the output.

## Regression coverage

Tests include a temporary 1P target during 3P restart adoption, a failed adoption alongside a still-running peer, the retained topology during an invalid plan, a newly calculated phase target, a corrupt target, and cancellation of pending follower callbacks during restart.

## Installation reminder / Deutsch

Das Adapter-Update ersetzt das separat installierte Phasenfolger-JavaScript nicht. Bitte das vorhandene Skript nach der [Anleitung für Revision 3](phase-follower-v3.md) aktualisieren.
