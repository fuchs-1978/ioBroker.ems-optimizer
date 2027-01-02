# Development

```sh
npm ci
npm run lint
npm run check:admin
npm run test:metadata
npm test
npm run test:package
npm run test:artifact
npm run test:equivalence
npm run test:integration
```

Run the equivalence checks in a checkout with the historical comparison commits available. The [offline recorder benchmark](docs/release-0.17.0-alpha.371.md#messungen-wiederholen) compares local checkouts with deterministic inputs. For recorded decisions, the offline comparison accepts two local checkouts and a manifest of the captured inputs. [Recorded replay](docs/recorded-replay.md) · [CI matrix](.github/workflows/test-and-release.yml) · [Admin translations](docs/translations.md) · [Resource and write-load audit](docs/resource-audit-2026-12-27.md)
