# @quantqbit/pattern-overlays

Draw chart patterns on a [Lightweight Charts](https://github.com/tradingview/lightweight-charts) series: triangles, wedges, flags, double tops, head and shoulders, harmonic patterns, diamonds, cup and handle, rounding shapes and island reversals. Also marks candlestick patterns.

It takes the report made by the Python package [`quantqbit-patterns`](https://github.com/quantqbit/quantqbit-oss/tree/main/libs/patterns/python) and turns it into shapes. It needs only `lightweight-charts` (version 5). No React.

> A pattern is a shape, not a forecast. This library draws; it does not advise. See the [disclaimer](https://github.com/quantqbit/quantqbit-oss/blob/main/DISCLAIMER.md).

## Install

```bash
npm install @quantqbit/pattern-overlays lightweight-charts
```

## Quick start

```js
import { createChart, CandlestickSeries, createSeriesMarkers } from 'lightweight-charts';
import { PatternShapesPrimitive, patternsToShapes, candlePatternsToMarkers } from '@quantqbit/pattern-overlays';

const chart = createChart(document.getElementById('chart'));
const series = chart.addSeries(CandlestickSeries);
series.setData(candles);                        // [{ time, open, high, low, close }], time in Unix seconds

// `report` is the JSON from Python: quantqbit_patterns.scan(candles)
const layer = new PatternShapesPrimitive(patternsToShapes(report.chart_patterns, { candles }));
series.attachPrimitive(layer);

// Candlestick patterns as small marks above and below the candles
createSeriesMarkers(series, candlePatternsToMarkers(report.candle_patterns));
```

When a new report arrives:

```js
layer.setShapes(patternsToShapes(report.chart_patterns, { candles }));
```

With React and [`@quantqbit/chart`](https://github.com/quantqbit/quantqbit-oss/tree/main/libs/chart/js), pass the layer in the chart's `primitives` prop.

## What each function does

### `patternsToShapes(patterns, options)`

Turns `report.chart_patterns` into shapes.

| Option | Default | What it does |
|---|---|---|
| `candles` | – | The candles that were scanned, oldest first. Needed when the report gives points as candle numbers (raw finder output), and for patterns that carry no shape points. Not needed for reports from `scan()` or `to_drawable()`, which give times. |
| `palette` | 8 colours | `[{ stroke, fill }]`, used in turn. |
| `showHarmonics` | `true` | `false` leaves harmonic patterns out. |
| `minBars` | `3` | Patterns shorter than this many candles are left out. |
| `label` | name with ▲ ▼ ◆ | `(pattern) => text` for the label. |

Each shape keeps the pattern it came from in `shape.source`.

### `new PatternShapesPrimitive(shapes, options)`

The drawing layer. Attach it with `series.attachPrimitive(layer)`.

- `layer.setShapes(shapes)` replaces everything and redraws.
- `layer.setOptions(options)` changes options and redraws.

| Option | Default | What it does |
|---|---|---|
| `showLabels` | `true` | Draw the name of each pattern. Labels are kept from overlapping. |
| `fontFamily` | `sans-serif` | Font of all labels. |
| `labelBackground` | dark | Background of the label. |
| `futureGraceBars` | `5` | A shape whose newest point lies more than this many candles past the last candle is not drawn. `null` turns the check off. |
| `futureGraceSeconds` | `null` | The same check in seconds. When set, it is used in place of `futureGraceBars`, so the allowance does not grow with the candle size. |
| `renderers` | `{}` | Your own drawing functions by shape `kind` (see below). |

### `candlePatternsToMarkers(candlePatterns, options)`

Turns `report.candle_patterns` into markers for `createSeriesMarkers`.

| Option | Default | What it does |
|---|---|---|
| `mode` | `'all'` | `'multi'` keeps only patterns made of two or more candles. `'single'` keeps one-candle patterns. |
| `showNoisy` | `false` | Keep very common patterns (doji, spinning top, tweezers). |
| `maxMarkers` | `30` | Above this, markers are thinned evenly. `0` means no limit. |
| `colors` | green / red / grey | `{ bullish, bearish, neutral }`. |

### `candlePatternsToBoxes(candlePatterns, { candles, maxBoxes, colors })`

Dashed boxes around candlestick patterns made of two or more candles. Add them to the shapes you give the layer:

```js
layer.setShapes([
  ...patternsToShapes(report.chart_patterns, { candles }),
  ...candlePatternsToBoxes(report.candle_patterns, { candles }),
]);
```

## Your own shapes

A shape is a plain object. You can make your own:

```js
layer.setShapes([
  {
    points: [{ time: 1767225600, price: 100 }, { time: 1767312000, price: 104 }, { time: 1767398400, price: 101 }],
    strokeColor: '#00e5ff',
    fillColor: 'rgba(0, 229, 255, 0.12)',
    label: 'My zone',
  },
]);
```

Fields: `points` (two or more), `edges`, `subPolygons`, `strokeColor`, `fillColor`, `lineWidth`, `dashed`, `extraLines`, `vertexLabels`, `label`, `labelPosition`. The type file describes each one.

For a shape the layer does not know how to draw, give it a `kind` and a function:

```js
const layer = new PatternShapesPrimitive(shapes, {
  renderers: {
    target_arrow: (shape, tools) => {
      const [from, to] = tools.toCoords(shape.points) || [];
      if (!from) return;
      tools.ctx.strokeStyle = shape.strokeColor;
      tools.ctx.beginPath();
      tools.ctx.moveTo(from.x, from.y);
      tools.ctx.lineTo(to.x, to.y);
      tools.ctx.stroke();
      tools.addLabel({ text: shape.label, color: shape.strokeColor, anchorX: to.x, anchorY: to.y });
    },
  },
});
```

`tools` gives you the canvas context, `timeToX`, `priceToY`, `toCoords`, `addLabel` and the pixel ratios. It also carries the chart's `timeScale` and the `series`, for the rare case the helpers do not cover. Those two work in CSS pixels, so multiply by `tools.hpr` or `tools.vpr` before drawing.

## Good to know

- Times are Unix seconds, the same as the candles on your series.
- Shapes may start or end between two candles, or beyond the last candle. The layer places them by time, also across gaps such as nights and weekends.
- A pattern near the newest candles can change or vanish when new candles arrive. Scan again and call `setShapes` with the new report.
- The layer draws under the candles' labels and above the candles. It does not react to the mouse.

## Licence

[MIT](https://github.com/quantqbit/quantqbit-oss/blob/main/LICENSE)
