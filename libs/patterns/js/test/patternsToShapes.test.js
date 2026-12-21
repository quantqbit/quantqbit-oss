import { describe, expect, test } from 'vitest';
import { PATTERN_PALETTE, formatPatternName, patternsToShapes } from '../src/index.js';
import { loadSamples } from './helpers.js';

const samples = loadSamples();
const byName = Object.fromEntries(samples.map((s) => [s.name, s]));
const shapesOf = (name, options) => patternsToShapes(byName[name].report.chart_patterns, { candles: byName[name].candles, ...options });
const ofKind = (name, kind = name) => shapesOf(name).find((s) => s.kind === kind);

/** Rewrites a time-form pattern back to bar numbers, the way raw detector output looks. */
function toIndexForm(pattern, candles) {
  const indexOf = new Map(candles.map((c, i) => [c.time, i]));
  const geometry = {};
  Object.entries(pattern.geometry || {}).forEach(([key, value]) => {
    const isPoints = Array.isArray(value) && value.length > 0 && value.every((p) => Array.isArray(p) && p.length === 2 && typeof p[0] === 'number');
    if (key === 'unit') return;
    geometry[key] = isPoints ? value.map(([t, p]) => [indexOf.get(t), p]) : value;
  });
  return { ...pattern, geometry: pattern.geometry ? geometry : pattern.geometry };
}

describe('the shared sample files', () => {
  test('every shape kind has a sample, and each sample yields that kind', () => {
    const kinds = ['channel', 'pivots', 'harmonic', 'diamond', 'cup_handle', 'curve', 'island'];
    kinds.forEach((kind) => {
      expect(byName[kind], `sample ${kind}`).toBeTruthy();
      expect(byName[kind].report.format).toBe('quantqbit-patterns/1');
      expect(shapesOf(kind).map((s) => s.kind)).toContain(kind);
    });
  });

  test('every point of every shape is a real candle time and a finite price', () => {
    samples.forEach((sample) => {
      const times = new Set(sample.candles.map((c) => c.time));
      shapesOf(sample.name).forEach((shape) => {
        const all = [...shape.points, ...(shape.extraLines || []).flatMap((l) => l.points)];
        all.forEach((p) => {
          expect(times.has(p.time)).toBe(true);
          expect(Number.isFinite(p.price)).toBe(true);
        });
        (shape.edges || []).flat().forEach((i) => expect(i).toBeLessThan(shape.points.length));
      });
    });
  });

  test('the time form and the bar-number form give the same shapes', () => {
    samples.forEach((sample) => {
      const timed = sample.report.chart_patterns;
      const indexed = timed.map((p) => toIndexForm(p, sample.candles));
      const strip = (shapes) => shapes.map(({ source, ...rest }) => rest);
      expect(strip(patternsToShapes(indexed, { candles: sample.candles }))).toEqual(
        strip(patternsToShapes(timed, { candles: sample.candles })),
      );
    });
  });

  test('the time form needs no candles', () => {
    const timed = byName.harmonic.report.chart_patterns;
    const strip = (shapes) => shapes.map(({ source, ...rest }) => rest);
    expect(strip(patternsToShapes(timed))).toEqual(strip(patternsToShapes(timed, { candles: byName.harmonic.candles })));
  });
});

describe('each shape kind', () => {
  test('channel: upper line, lower line, filled between', () => {
    const shape = ofKind('channel');
    const g = shape.source.geometry;
    expect(shape.points).toEqual([
      { time: g.upper[0][0], price: g.upper[0][1] },
      { time: g.upper[1][0], price: g.upper[1][1] },
      { time: g.lower[1][0], price: g.lower[1][1] },
      { time: g.lower[0][0], price: g.lower[0][1] },
    ]);
    expect(shape.edges).toEqual([[0, 1], [3, 2]]);
    expect(shape.label).toBe('▲ Ascending Triangle');
    expect(shape.labelPosition).toBe('below');
  });

  test('channel with a pole (flag): the pole is a dashed extra line', () => {
    const flag = shapesOf('pivots').find((s) => s.source.name === 'bullish_flag');
    expect(flag.extraLines).toHaveLength(1);
    expect(flag.extraLines[0].dashed).toBe(true);
    expect(flag.extraLines[0].points).toHaveLength(2);
  });

  test('pivots: pivots joined in order, dashed neckline, closed for the fill', () => {
    const shape = ofKind('pivots');
    const n = shape.source.geometry.pivots.length;
    expect(shape.points).toHaveLength(n + 2);
    expect(shape.edges).toEqual(Array.from({ length: n - 1 }, (_, k) => [k, k + 1]));
    expect(shape.extraLines[0].dashed).toBe(true);
    expect(shape.extraLines[0].points).toEqual([shape.points[n + 1], shape.points[n]]);
    expect(shape.label).toBe('▼ Double Top');
    expect(shape.labelPosition).toBe('above');
  });

  test('harmonic: two wings, ratio diagonals and a letter on each pivot', () => {
    const shape = ofKind('harmonic');
    expect(shape.points).toHaveLength(5);
    expect(shape.subPolygons).toEqual([[0, 1, 2], [2, 3, 4]]);
    expect(shape.extraLines).toHaveLength(4);
    expect(shape.vertexLabels.map((v) => v.text)).toEqual(['X', 'A', 'B', 'C', 'D']);
    // Bullish: the lows (X, B, D) are labelled below, the highs (A, C) above.
    expect(shape.vertexLabels.map((v) => v.position)).toEqual(['below', 'above', 'below', 'above', 'below']);
    expect(shape.label).toBe('▲ Gartley Bullish');
  });

  test('diamond: four corners joined in a ring', () => {
    const shape = ofKind('diamond');
    expect(shape.points).toHaveLength(4);
    expect(shape.edges).toEqual([[0, 1], [1, 2], [2, 3], [3, 0]]);
    const inner = shape.extraLines[0].points.map((p) => p.time);
    expect(inner).toEqual([...inner].sort((a, b) => a - b));
  });

  test('cup and handle: the curve, a dashed rim and two handle lines', () => {
    const shape = ofKind('cup_handle');
    const n = shape.source.geometry.cup_curve.length;
    expect(shape.points).toHaveLength(n + 2);
    expect(shape.edges).toHaveLength(n - 1);
    expect(shape.extraLines.map((l) => l.dashed)).toEqual([true, false, false]);
  });

  test('curve: the curve and a dashed rim', () => {
    const shape = ofKind('curve');
    expect(shape.edges).toHaveLength(shape.source.geometry.curve_points.length - 1);
    expect(shape.extraLines).toHaveLength(1);
  });

  test('island: a box and a GAP marker on each side, kept even though it is short', () => {
    const shape = ofKind('island');
    expect(shape.points).toHaveLength(4);
    expect(shape.points[0].price).toBe(shape.points[1].price);
    expect(shape.points[0].time).toBeLessThanOrEqual(shape.points[1].time);
    expect(shape.extraLines.map((l) => l.label)).toEqual(['GAP', 'GAP']);
  });
});

describe('options and edge cases', () => {
  const pattern = (extra) => ({ name: 'x_pattern', signal: 'neutral', start_index: 0, end_index: 10, ...extra });
  const candles = Array.from({ length: 20 }, (_, i) => ({ time: 1000 + i * 60, open: 10, high: 12 + i, low: 8, close: 11 }));

  test('colours are taken from the palette in turn, by position in the report', () => {
    const list = byName['random-walk'].report.chart_patterns;
    const shapes = patternsToShapes(list);
    shapes.forEach((shape) => {
      const position = list.indexOf(shape.source);
      expect(shape.strokeColor).toBe(PATTERN_PALETTE[position % PATTERN_PALETTE.length].stroke);
    });
    const custom = patternsToShapes(list, { palette: [{ stroke: '#111', fill: '#222' }] });
    expect(new Set(custom.map((s) => s.strokeColor))).toEqual(new Set(['#111']));
  });

  test('harmonics can be left out', () => {
    expect(shapesOf('harmonic', { showHarmonics: false }).map((s) => s.kind)).not.toContain('harmonic');
  });

  test('a custom label function is used', () => {
    expect(shapesOf('channel', { label: (p) => `#${p.name}` })[0].label).toBe('#ascending_triangle');
  });

  test('patterns shorter than minBars are left out', () => {
    const short = pattern({ end_index: 2, geometry: { kind: 'channel', upper: [[0, 5], [2, 5]], lower: [[0, 1], [2, 2]] } });
    expect(patternsToShapes([short], { candles })).toEqual([]);
    expect(patternsToShapes([short], { candles, minBars: 0 })).toHaveLength(1);
  });

  test('a channel whose upper line is not above its lower line is left out', () => {
    const crossed = pattern({ geometry: { kind: 'channel', upper: [[0, 1], [10, 5]], lower: [[0, 2], [10, 3]] } });
    expect(patternsToShapes([crossed], { candles })).toEqual([]);
  });

  test('bar-number geometry without candles is left out instead of guessed', () => {
    const raw = pattern({ geometry: { kind: 'channel', upper: [[0, 5], [10, 5]], lower: [[0, 1], [10, 2]] } });
    expect(patternsToShapes([raw])).toEqual([]);
  });

  test('bar numbers outside the candles are clamped to the first and last candle', () => {
    const wide = pattern({ start_index: -4, end_index: 99, geometry: { kind: 'channel', upper: [[-4, 5], [99, 5]], lower: [[-4, 1], [99, 2]] } });
    const [shape] = patternsToShapes([wide], { candles });
    expect(shape.points[0].time).toBe(candles[0].time);
    expect(shape.points[1].time).toBe(candles[19].time);
  });

  test('a pattern without geometry becomes a dashed level over its bars', () => {
    const bare = pattern({ signal: 'bullish', start_index: 2, end_index: 8, support: 9 });
    const [shape] = patternsToShapes([bare], { candles });
    expect(shape.kind).toBe('level');
    expect(shape.dashed).toBe(true);
    expect(shape.points[0]).toEqual({ time: candles[2].time, price: 9 });
    expect(shape.points[2]).toEqual({ time: candles[8].time, price: 8 }); // lowest low of the bars
    expect(patternsToShapes([bare])).toEqual([]); // needs candles
  });

  test('nothing in, nothing out', () => {
    expect(patternsToShapes(null)).toEqual([]);
    expect(patternsToShapes([])).toEqual([]);
    expect(patternsToShapes([null], { candles })).toEqual([]);
  });

  test('formatPatternName', () => {
    expect(formatPatternName('head_shoulders')).toBe('Head Shoulders');
    expect(formatPatternName('harmonic_bat_bearish')).toBe('Bat Bearish');
    expect(formatPatternName(null)).toBe('');
  });
});
