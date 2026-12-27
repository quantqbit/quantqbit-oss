# Changelog: quantqbit-patterns

The format follows [Keep a Changelog](https://keepachangelog.com/). Versions follow [Semantic Versioning](https://semver.org/). While the version starts with `0.`, a minor version may change the API.

## 0.2.0

- **Causal, non-repainting market structure**: rewrote swing and BOS/CHoCH tracking in `MarketStructureAnalyzer` / `MarketStructureIncremental` so confirmed swings are immutable and never overwritten or erased by later same-side extremes. Added distinct `pivot_time`, `confirmed_at` and `available_at` fields, `StructureResult.as_of(cutoff, by=...)`, and fixed trailing look-ahead clamping in `detect_supply_demand_zones`.
- **Causal SMC (`SMCDetector` / `SMCIncremental`)**: confirmed order blocks (strength, freshness, mitigation, invalidation, lifecycle events), shrinking fair value gaps (gap size, ATR-normalized size, monotonic fill percentage), liquidity sweeps (sweep depth, rejection strength), and premium/discount dealing range with bounded O(N) active-zone pruning.
- **OLS Linear Regression Channels & Divergences**: `RegressionChannelDetector` / `compute_regression_channel` (with O(N) drift-free rolling features), pure-NumPy causal `compute_rsi` and `compute_macd`, and `DivergenceDetector` (regular and hidden RSI/MACD divergences with confirmation delay and invalidation tracking).
- Extended `scan()` with opt-in `smc=False`, `regression=False`, and `divergence=False` flags (default output unchanged) plus causal `filter_as_of` / `filter_smc_as_of` helpers.

## 0.1.0

First public version.

- `scan()`: one call that returns candlestick patterns, chart patterns, harmonic patterns and (when asked) market structure as plain JSON-ready data.
- `CandlestickPatternDetector`: 38 candlestick patterns.
- `ChartPatternDetector`: 47 chart patterns, each with the points needed to draw it.
- `HarmonicPatternDetector`: Gartley, Bat, Butterfly, Crab, Deep Crab, Cypher, Shark and ABCD, bullish and bearish.
- `MarketStructureAnalyzer`: swing points, breaks of structure, trendlines, support and resistance.
- `MultiTimeframeAutoSR`: support and resistance from daily, weekly and monthly candles (needs pandas: `pip install "quantqbit-patterns[sr]"`).
- `to_drawable()`: adds real times to finder output. Output format `quantqbit-patterns/1`.
