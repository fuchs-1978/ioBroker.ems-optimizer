# EMS Optimizer 0.18.1

Maintenance release for the ioBroker object-structure review.

- Boolean command buttons with role `button` and `write: true` now have `read: false` on creation and in the own-object startup migration.
- The migration preserves state IDs, stored values, command handlers, custom metadata and device settings.
- Regression tests cover fresh creation, existing objects, idempotence and unrelated metadata.

No new device control behavior is introduced. Existing installations migrate their own object definitions automatically at startup.

See [0.18.0 release notes](release-0.18.0.md) for the preceding functional changes.
