// Compiled by `npm run typecheck`. Never run. It proves the type file accepts normal use.
import { createChart, CandlestickSeries, createSeriesMarkers } from 'lightweight-charts';
import {
  PatternShapesPrimitive,
  candlePatternsToBoxes,
  candlePatternsToMarkers,
  patternsToShapes,
  type ChartPattern,
  type Shape,
} from '../src/index.js';

const chart = createChart(document.body);
const series = chart.addSeries(CandlestickSeries);

const patterns: ChartPattern[] = [
  { name: 'ascending_triangle', signal: 'bullish', geometry: { kind: 'channel', unit: 'time', upper: [[1, 2], [3, 2]], lower: [[1, 1], [3, 1.5]] } },
];
const shapes: Shape[] = patternsToShapes(patterns, { minBars: 0 });
const layer = new PatternShapesPrimitive(shapes, {
  futureGraceBars: null,
  renderers: {
    note: (shape, tools) => {
      const x = tools.timeToX(shape.points[0].time);
      if (x != null) tools.addLabel({ text: 'note', color: '#fff', anchorX: x, anchorY: 0 });
    },
  },
});
series.attachPrimitive(layer);
layer.setShapes([...shapes, ...candlePatternsToBoxes([], { candles: [] })]);
createSeriesMarkers(series, candlePatternsToMarkers([{ name: 'doji', type: 'neutral', index: 0, timestamp: 1 }], { mode: 'all' }) as never);

// @ts-expect-error options must be an object
new PatternShapesPrimitive(shapes, 'dark');
