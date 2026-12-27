# @quantqbit/drawings

Interactive drawing tools for [TradingView Lightweight Charts](https://github.com/tradingview/lightweight-charts) v5. Zero runtime dependencies, framework-agnostic, dual ESM + CJS, with full TypeScript definitions.

 Performs **zero network calls and zero persistent storage**. Host applications own persistence via `store.toJSON()` / `store.fromJSON()`.

## Install

```bash
npm install @quantqbit/drawings lightweight-charts
```

## Quick start

```js
import { createChart, CandlestickSeries } from 'lightweight-charts';
import { InteractiveDrawingsPrimitive, createDrawingSyncGroup } from '@quantqbit/drawings';

const chart = createChart(container);
const series = chart.addSeries(CandlestickSeries);
const drawings = new InteractiveDrawingsPrimitive({
  magnetMode: 'weak',
  timeframe: '5m',
  onChange: ({ drawings: list }) => {
    // Save list or drawings.toJSON() in your own store
  },
});

series.attachPrimitive(drawings);
drawings.setActiveTool('trend'); // click two points; press Escape to cancel
```

## Built-in tools

- **Lines & Channels**: `trend`, `ray`, `extended_line`, `hline`, `hray`, `vline`, `channel`
- **Shapes & Annotations**: `rect` (8 resize handles), `callout`
- **Fibonacci**: `fib_retracement`, `fib_extension`
- **Analytics**:
  - `anchored_vwap`: weighted Welford online VWAP + standard deviation bands, external `volumeSource` support, automatic equal-weight TWAP fallback when cumulative volume is zero
  - `fixed_range_vp`: fractional-overlap fixed-range volume profile with POC and 70% value area
  - `long_position` / `short_position`: entry/target/stop risk-reward box with live quantity and R:R calculation
- **Transient**: `ruler` (hold `Shift` and drag when no tool is active, or select `'ruler'`)

## Key features

- **Undo/Redo**: drag moves coalesce into a single undo transaction (`Delete`/`Backspace`, `Ctrl/Cmd+Z`, `Ctrl/Cmd+Y`, `Ctrl/Cmd+Shift+Z`).
- **Lock, visibility & cross-timeframe persistence**: drawings store `{ time, price }` anchors in Unix seconds plus optional `visibleTimeframes` filters.
- **Touch & mobile support**: automatically widens hit-testing radius for `pointerType === 'touch'` and temporarily locks `handleScroll`/`handleScale` during active drawing/handle drags, restoring the chart's original options on release or detach.
- **Multi-chart sync**: `createDrawingSyncGroup([storeA, storeB])` syncs edits without echo loops.
- **3-state magnet & angle snap**: `'off' | 'weak' | 'strong'` snapping to OHLC prices (`Ctrl`/`Meta` inverts mode, `Shift` constrains lines to 45-degree multiples).
- **Custom tools**: register new tool types via `registerDrawingTool({ type, requiredPoints, getHandles, hitTest, applyHandleDrag, move, draw })`.

## Limits

- Anchored in Unix seconds; requires ascending series timestamps.
- `anchored_vwap` and `fixed_range_vp` use candle-level data (not tick-level order flow).
- Drawing tools are for visual analysis and charting only, not investment advice.

## Licence

[MIT](LICENSE).
