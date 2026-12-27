# Changelog

Each package keeps its own changelog:

- [`@quantqbit/chart`](libs/chart/js/CHANGELOG.md)
- [`@quantqbit/drawings`](libs/drawings/js/CHANGELOG.md)
- [`quantqbit-patterns`](libs/patterns/python/CHANGELOG.md)
- [`@quantqbit/pattern-overlays`](libs/patterns/js/CHANGELOG.md)

This file lists changes to the repository itself.

## 2026-12 (Category A upgrades)

- Fixed causal market structure repainting in `quantqbit-patterns` (`0.2.0`) and added SMC, OLS regression channels and RSI/MACD divergences.
- Upgraded `@quantqbit/pattern-overlays` (`0.3.0`) with `zone`/`line` geometries and SMC/regression/divergence converters.
- Upgraded `@quantqbit/chart` (`0.3.0`) with fractional-overlap multi-mode Volume Profile, external `volumeSource`, hollow/bars/area/baseline/Renko modes, and synchronized `%` comparison.
- Added `@quantqbit/drawings` (`0.1.0`) interactive drawing tools package and updated demo and Playwright tests.

## 2026-12

- First public version: three packages, a demo, templates and tooling for adding more libraries.
