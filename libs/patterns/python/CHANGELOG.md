# Changelog: quantqbit-patterns

The format follows [Keep a Changelog](https://keepachangelog.com/). Versions follow [Semantic Versioning](https://semver.org/). While the version starts with `0.`, a minor version may change the API.

## Unreleased

## 0.1.0

First public version.

- `scan()`: one call that returns candlestick patterns, chart patterns, harmonic patterns and (when asked) market structure as plain JSON-ready data.
- `CandlestickPatternDetector`: 38 candlestick patterns.
- `ChartPatternDetector`: 47 chart patterns, each with the points needed to draw it.
- `HarmonicPatternDetector`: Gartley, Bat, Butterfly, Crab, Deep Crab, Cypher, Shark and ABCD, bullish and bearish.
- `MarketStructureAnalyzer`: swing points, breaks of structure, trendlines, support and resistance.
- `MultiTimeframeAutoSR`: support and resistance from daily, weekly and monthly candles (needs pandas: `pip install "quantqbit-patterns[sr]"`).
- `to_drawable()`: adds real times to finder output. Output format `quantqbit-patterns/1`.
