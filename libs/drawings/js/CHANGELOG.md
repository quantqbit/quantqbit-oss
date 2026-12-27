# Changelog: @quantqbit/drawings

The format follows [Keep a Changelog](https://keepachangelog.com/). Versions follow [Semantic Versioning](https://semver.org/). While the version starts with `0.`, a minor version may change the API.

## 0.1.2

- Fix permanent scroll/zoom/pan freeze in Lightweight Charts v5 by deep-cloning `handleScroll` / `handleScale` options before locking chart interaction (LWC v5 mutates returned option objects in-place on `applyOptions({ handleScroll: false })`).
- Bind `keydown` on `window` so `Delete`, `Backspace`, `Escape`, and `Ctrl/Cmd+Z` work without requiring focus on the chart canvas.
- Fix Fixed-Range Volume Profile on zero-volume symbols (shows a visible `"FRVP: No volume"` frame instead of an invisible ghost) and restrict hit-testing to the left/right edges so panning inside the range stays smooth.
- Guard Risk/Reward label against near-zero stop distance (`R:R — | Qty —` instead of billion-scale overflow).

## 0.1.1

- Fix chart pan/zoom staying locked when switching drawing tools mid-draft (`setActiveTool` now cancels any in-progress drag/draft and restores chart scroll/scale interaction).
- Listen for `pointerup`/`pointercancel` on `window` so releasing a drag outside the chart canvas always restores pan/zoom.
- Size default Long/Short Risk-Reward boxes proportionally to the visible viewport (~40px risk / ~80px reward) so all 4 handles stay visible and draggable on intraday timeframes.

## 0.1.0

First public version.

- `InteractiveDrawingsPrimitive`: framework-agnostic Lightweight Charts v5 `ISeriesPrimitive` with pointer/touch hit-testing, widened touch radius, temporary scroll/scale locking during drags (restored cleanly on release/detach), and focus-scoped keyboard shortcuts (`Delete`, `Escape`, `Ctrl/Cmd+Z`, `Ctrl/Cmd+Y`, `Ctrl/Cmd+Shift+Z`).
- 15 built-in tools plus transient Shift+drag `ruler`: `trend`, `ray`, `extended_line`, `hline`, `hray`, `vline`, `channel`, `rect`, `fib_retracement`, `fib_extension`, `callout`, `anchored_vwap`, `fixed_range_vp`, `long_position`, `short_position`.
- `DrawingStore` (`quantqbit-drawings/1`): CRUD, lock, visibility, cross-timeframe `visibleTimeframes` filtering, drag-transaction coalesced undo/redo, and pure JSON serialization with zero network or storage I/O.
- `createDrawingSyncGroup`: echo-free multi-chart synchronization.
- 3-state OHLC magnet (`off`, `weak`, `strong`, `Ctrl`/`Meta` invert) and `Shift` 45-degree angle constraint.
- Clean-room analytics helpers: `computeAnchoredVWAP` (weighted Welford online mean/stdev with zero-volume TWAP fallback and external `volumeSource`), `computeRangeVolumeProfile` (fractional overlap), `computePositionMetrics`, and `computeMeasureStats`.
- Extensible `registerDrawingTool` / `createToolRegistry` API.
