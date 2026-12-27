# Admin translations

The current Admin configuration ships eleven catalogs covering English (`en`), German (`de`), Spanish (`es`), French (`fr`), Italian (`it`), Dutch (`nl`), Polish (`pl`), Portuguese (`pt`), Russian (`ru`), Ukrainian (`uk`) and Simplified Chinese (`zh-cn`). All catalogs share the same keys; tests validate parity and coverage of the current Admin fields. [Admin configuration](../admin/jsonConfig.json) · [Catalogs](../admin/i18n)

The manifest includes a localized title and description and up to seven retained release notices for all supported languages. Some dynamically generated operator explanations and daily reviews are still in German or English. [Adapter manifest](../io-package.json).

When adding a setting, update every catalog in the same change. Translate field names and instructions while keeping physical quantities, unit symbols, phase identifiers and protocol values intact. For example, `mW` is milliwatts, `kW` is kilowatts, and the go-e phase-mode values are `1 = 1P` and `2 = 3P`. Product identifiers and ioBroker paths keep their original spelling.

Run `node --test test/admin-i18n.test.js` to check key parity, manifest coverage, English fallback, and selected numerical and technical literals. Run `npm run test:artifact` to check that the packed adapter includes every catalog.
