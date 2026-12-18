# 0.17.0-beta.5 – Priority reconnect without unnecessary stops

Released 2026-12-19.

## Change

When a preferred vehicle reconnects, the parallel allocator first checks whether all existing reservations and the incoming minimum can coexist. Only the portion of a peer's reservation covered by its still-valid, already assigned tariff grant is excluded from the shared soft budget. The full electrical reservation and other mandatory floors remain binding. If coexistence fits, the normal allocator handles the new vehicle without initiating a controlled donor stop. If it does not fit, the existing handoff path remains available.

This is not a new grid-purchase permission or a bypass of phase, output, measurement, acknowledgement or electrical-rest safeguards.

## Regression coverage

- Three cars: a returning priority vehicle below minimum SoC, a second mandatory car and a running, independently tariff-funded car. The ordinary allocator admits the returning vehicle without stopping either peer.
- Limited hard capacity, revoked tariff and an unassigned tariff grant preserve the controlled handoff and donor reservation until confirmed electrical rest.
- Existing replug qualification and handoff tests continue to exercise the start and stop safeguards.

## Deutsch

Bei ausreichendem gemeinsamem Budget und ausreichender Anschlussleistung wird beim Wiederanstecken eines priorisierten Fahrzeugs keine unnötige Ladeunterbrechung eines bereits ladenden Autos angefordert. Eine gültige, bereits zugewiesene Preisladefreigabe bleibt dem jeweiligen Fahrzeug zugeordnet. Bei knappem Budget bleiben die kontrollierte Übergabe und sämtliche Sicherheitsprüfungen erhalten.
