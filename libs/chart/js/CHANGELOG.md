# Changelog: @quantqbit/chart

The format follows [Keep a Changelog](https://keepachangelog.com/). Versions follow [Semantic Versioning](https://semver.org/). While the version starts with `0.`, a minor version may change the API.

## 0.3.0

Everything here is additive and optional. Existing defaults (`chartType="candlestick"`, `volumeProfileMode="lookback"`) stay unchanged.

- **Fractional-overlap & multi-mode Volume Profile**: exact partial-bin overlap with volume conservation, dual-bin Value Area expansion, midpoint POC tie-breaking, HVN/LVN detection, external `volumeSource` support (for spot indices backed by futures/options volume without falling back to synthetic volume), `VolumeProfileAccumulator`, `computeFixedRangeVolumeProfile`, `computeDevelopingVolumeProfile`, `computeRollingVolumeProfile`, and `computeSessionVolumeProfiles` with Naked POC tracking.
- **Throttled visible-range Volume Profile**: `volumeProfileMode="visible"` (plus `'fixed'`, `'session'`, `'rolling'`) on `<Chart>` with `volumeProfileRange`, `volumeProfileBins`, `volumeProfileSource`, and `volumeProfileOptions`.
- **Additional chart modes**: `hollow_candlestick`, `bars` (OHLC), `area`, `baseline` (with `baselineValue`), and `renko` (via causal `RenkoBuilder` / `toRenko` / `mapSourceTimeToRenkoTime` with explicit reversal semantics and source-bar mapping).
- **Synchronized percentage comparison**: `comparisonMode="percent"` and `comparisonAnchor` (`'first_visible' | 'first_bar' | number`), normalizing `data` and right-scale price-pane `series` together using `alignComparisonSeries` / `normalizeSeriesToPercent` / `formatPercent`.

## 0.2.2

One fix, the rest of what 0.2.1 started:

- Markers could still sit at the wrong time, or not show at all, after something else changed the times on the time axis: the volume bars, the moving average, the Fibonacci or volume-profile lines, or a live price that started a new candle on another series. This showed with candle series whose volume bars arrived a moment later. Every marker layer, from `series.<id>.markers` and from `markers`, is now placed again after each of these changes.

## 0.2.1

One fix:

- Markers given with a series (`series.<id>.markers`) could sit at the wrong time when another series had more times, for example a thinly traded option beside a busy one. They are now placed after every series has its points, and placed again when the main candles change.

## 0.2.0

Everything here is optional. A chart that does not use the new props looks and works as in 0.1.0.

- `renderTooltip`: build the tooltip content yourself. It receives the bar under the pointer, every series value, the note and the built-in rows.
- `renderLegend`: build the open/high/low/close legend yourself.
- `tooltipStyle` and `legendStyle`: CSS laid over the two boxes.
- `volumeProfileFormat`: your own number format for the text on the volume-profile bars.
- `fibonacciLevels`: your own Fibonacci ratios, colours and labels.
- Theme colour `profilePointOfControl`: the small mark beside the busiest volume-profile bar. It falls back to `pointOfControl`.

One fix changes when a callback is called:

- `onVisibleDatesChange` now also reports once right after the first candles are drawn. Before, the first report came only after the user scrolled or the data changed.

## 0.1.0

First public version.

- `Chart` React component on Lightweight Charts 5: candles, Heikin-Ashi or line.
- Extra series on either price scale or in their own pane.
- Live prices through `pushTick`, with candles built in the chosen time zone and counted from the session open when asked.
- Price levels across the whole chart, one day's trading hours, or a time range.
- Volume bars, volume profile, Fibonacci levels and a moving average.
- Markers moved onto real candles.
- `primitives` slot for your own drawing layers.
- Callbacks for loading older and newer data, visible days, clicks, fullscreen and errors.
- Dark and light themes, custom colours, plain / compact / Indian number formats.
- Helper functions and drawing layers exported for use without the component.
- Type definitions.
- Import-only package (ES modules), like Lightweight Charts 5 itself.
