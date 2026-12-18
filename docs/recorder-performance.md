# Recorder CPU review, 2026-12-18

Baseline: main commit 5481993 (0.17.0-beta.3), Node 24.24.0.

## Live observations

EMS CPU was 54–65% of one core in the afternoon samples and 33.13% in the evening sample. The evening sample reported 6273 incoming and 3303 outgoing messages in the controller's reporting interval. These are point samples, not a CPU profile or an attribution of all load to the recorder. Free memory was sufficient. The evening event-loop lag was 2 ms.

## Implemented changes

- Debug state echoes cannot be production sources: the diagnostic source contract already excludes the entire own Debug subtree. Reject them before mapping checks, source-index validation and battery-source enumeration. State cache admission and Debug commands still run in main.js before this hook.
- Reuse the SunEnergy recorder head inventory while all eight topology inputs remain equal. Every invocation checks current configuration values. Invalid limits invalidate the inventory immediately. Object-valued legacy inputs bypass caching.
- `journal.health({details: false})` returns fresh scalar counters without cloning loss episodes and append/operation details. Recorder health uses this between its existing one-second detailed JSON exports. Default `health()` remains complete. Record creation, persistence, SQL verification, loss accounting and actuator scheduling are unchanged.

## Reproduction

Run in separate processes with no other test jobs competing for CPU:

```sh
node --expose-gc tools/benchmark-recorder.js /path/to/baseline hotpath
node --expose-gc tools/benchmark-recorder.js /path/to/modified hotpath
node --expose-gc tools/benchmark-recorder.js /path/to/baseline control
node --expose-gc tools/benchmark-recorder.js /path/to/modified control
```

The hotpath scenario executes 100,000 health/source-inventory/Debug-echo rounds representing 200 rounds per simulated second, without files, SQL or devices. In one local comparison CPU time fell from 1045.156 ms to 402.763 ms (61.5%); detailed loss snapshots fell from 100,000 to 500. Both runs produced scalar checksum `bdd95237bc40c34a8f3a863419f9027b68204dc6ddc9c4416d1f6ec1daa8b6df`. This is a focused microbenchmark, not a forecast of the total live CPU reduction.

The existing 900-tick plant benchmark produced the same command/trace checksum before and after: `fc876204b1cbf09648b6c8b92ac4970a532ba049fcbf279c38d0451a5d752727`. This harness exercises real production controllers but does not instantiate the entire live adapter or recorder. Its timings must not be used to claim an improvement of the full EMS.

## Further opportunities

The simulated control CPU profile shows repeated vehicle-state and price-session evaluation among the visible costs. Those functions both read fresh measurements and update persisted accounting, so caching their returned values without a complete dependency and side-effect audit could change charging decisions. A separate change should first profile the live process and count calls per fast cycle, then prove accounting and output equivalence.

After installation, compare CPU, input/output counts and event-loop lag over comparable periods (idle night, active PV regulation and SQL backlog). Preserve the one-second battery/control cadence. No live installation or restart is part of this patch.
