# Changelog: @quantqbit/pattern-overlays

The format follows [Keep a Changelog](https://keepachangelog.com/). Versions follow [Semantic Versioning](https://semver.org/). While the version starts with `0.`, a minor version may change the API.

## 0.3.0

- Support `zone` and `line` geometry kinds and optional `midline` on `channel` shapes in `patternsToShapes`.
- Add `smcToShapes(smcReport, options)` for order blocks, fair value gaps, liquidity sweeps and dealing range zones.
- Add `regressionToShapes(channels, options)` for OLS regression channels with dashed midline and R² label.
- Add `divergencesToShapes(divergences, options)` for regular and hidden oscillator divergence connectors.

## 0.2.0

- `futureGraceSeconds` drawing option: skip a shape that reaches more than this many seconds past the last candle. It wins over `futureGraceBars` when both are set. Off by default, so drawing is unchanged for existing users.
- Custom renderers also receive `tools.timeScale` and `tools.series`.

## 0.1.0

First public version.

- `PatternShapesPrimitive`: a drawing layer for any Lightweight Charts 5 series.
- `patternsToShapes`: turns a `quantqbit-patterns/1` report into shapes for all seven shape kinds (channel, pivots, harmonic, diamond, cup and handle, curve, island).
- `candlePatternsToMarkers` and `candlePatternsToBoxes` for candlestick patterns.
- Your own shape kinds through the `renderers` option.
- Type definitions.
