import { describe, expect, test } from 'vitest';
import { PatternShapesPrimitive, drawShapes } from '../src/index.js';
import { bitmapScope, mockChart } from './helpers.js';

const bars = Array.from({ length: 30 }, (_, i) => 1000 + i * 60);
const triangle = (extra = {}) => ({
  points: [{ time: 1060, price: 120 }, { time: 1600, price: 120 }, { time: 1600, price: 110 }, { time: 1060, price: 100 }],
  edges: [[0, 1], [3, 2]],
  strokeColor: '#00E5FF',
  fillColor: 'rgba(0,0,0,0.1)',
  label: 'Triangle',
  ...extra,
});
const draw = (shapes, options, chartOptions) => {
  const scope = bitmapScope();
  const { timeScale, series } = mockChart(bars, chartOptions);
  drawShapes(scope, { timeScale, series }, shapes, options);
  return scope.context.calls;
};
const count = (calls, name) => calls.filter((c) => c[0] === name).length;
const texts = (calls) => calls.filter((c) => c[0] === 'fillText').map((c) => c[1]);

describe('drawShapes', () => {
  test('draws the fill, both edges at the right pixels, the corner dots and the label pill', () => {
    const calls = draw([triangle()]);
    // bar i is at x = 100 + i * 10; price p is at y = (200 - p) * 2
    expect(calls).toContainEqual(['moveTo', 110, 160]); // 1060 @ 120
    expect(calls).toContainEqual(['lineTo', 200, 160]); // 1600 @ 120
    expect(calls).toContainEqual(['moveTo', 110, 200]); // 1060 @ 100
    expect(calls).toContainEqual(['lineTo', 200, 180]); // 1600 @ 110
    expect(count(calls, 'fill')).toBeGreaterThanOrEqual(1);
    expect(count(calls, 'arc')).toBe(4 + 1); // four corners + the label anchor dot
    expect(texts(calls)).toEqual(['Triangle']);
    expect(count(calls, 'fillRect')).toBe(1);
  });

  test('scales with the device pixel ratio', () => {
    const scope = bitmapScope(1600, 800, 2);
    const { timeScale, series } = mockChart(bars);
    drawShapes(scope, { timeScale, series }, [triangle()]);
    expect(scope.context.calls).toContainEqual(['moveTo', 220, 320]);
  });

  test('places points that fall between bars', () => {
    const calls = draw([triangle({ points: [{ time: 1090, price: 120 }, { time: 1600, price: 120 }], edges: [[0, 1]], fillColor: null })]);
    expect(calls).toContainEqual(['moveTo', 115, 160]); // halfway between bar 1 and bar 2
  });

  test('skips shapes that are before the visible range, off screen or too far in the future', () => {
    const before = draw([triangle()], {}, { visible: { from: 5000, to: 6000 } });
    expect(count(before, 'stroke')).toBe(0);
    const offScreen = draw([triangle()], {}, { originX: 5000 });
    expect(count(offScreen, 'stroke')).toBe(0);
    const future = triangle({ points: [{ time: 2740, price: 120 }, { time: 2740 + 60 * 9, price: 120 }], edges: [[0, 1]] });
    expect(count(draw([future]), 'stroke')).toBe(0);
    expect(count(draw([future], { futureGraceBars: null }), 'stroke')).toBeGreaterThan(0);
    expect(count(draw([future], { futureGraceBars: 20 }), 'stroke')).toBeGreaterThan(0);
    // A limit in seconds wins over the limit in candles
    expect(count(draw([future], { futureGraceSeconds: 3600 }), 'stroke')).toBeGreaterThan(0);
    expect(count(draw([future], { futureGraceSeconds: 60, futureGraceBars: 20 }), 'stroke')).toBe(0);
    expect(count(draw([future], { futureGraceSeconds: 0, futureGraceBars: null }), 'stroke')).toBe(0);
  });

  test('skips a shape when one of its prices cannot be placed', () => {
    expect(count(draw([triangle({ points: [{ time: 1060, price: NaN }, { time: 1600, price: 120 }] })]), 'stroke')).toBe(0);
  });

  test('draws extra lines with their text, and vertex letters', () => {
    const shape = triangle({
      extraLines: [{ points: [{ time: 1060, price: 105 }, { time: 1600, price: 105 }], dashed: true, label: '0.618' }],
      vertexLabels: [{ index: 0, text: 'X', position: 'above' }, { index: 1, text: 'A', position: 'below' }],
    });
    const calls = draw([shape]);
    expect(texts(calls)).toEqual(['0.618', 'X', 'A', 'Triangle']);
    expect(calls).toContainEqual(['setLineDash', [5, 4]]);
    expect(calls).toContainEqual(['fillText', 'X', 110, 150]);
    expect(calls).toContainEqual(['fillText', 'A', 200, 170]);
  });

  test('label pills never overlap', () => {
    const calls = draw([triangle({ label: 'One' }), triangle({ label: 'Two' }), triangle({ label: 'Three' })]);
    const rects = calls.filter((c) => c[0] === 'fillRect').map(([, x, y, w, h]) => ({ x, y, w, h }));
    expect(rects).toHaveLength(3);
    rects.forEach((a, i) => rects.slice(i + 1).forEach((b) => {
      const apart = a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;
      expect(apart).toBe(true);
    }));
  });

  test('labels can be switched off', () => {
    expect(texts(draw([triangle()], { showLabels: false }))).toEqual([]);
  });

  test('a custom renderer draws its own kind and can queue a label', () => {
    const seen = [];
    const calls = draw([{ kind: 'note', points: [{ time: 1120, price: 150 }], text: 'hi' }, triangle()], {
      renderers: {
        note: (shape, tools) => {
          seen.push(shape.text);
          expect(typeof tools.timeScale.timeToCoordinate).toBe('function');
          expect(typeof tools.series.priceToCoordinate).toBe('function');
          tools.addLabel({ text: shape.text, color: '#fff', anchorX: tools.timeToX(shape.points[0].time), anchorY: tools.priceToY(shape.points[0].price) });
        },
      },
    });
    expect(seen).toEqual(['hi']);
    expect(texts(calls)).toEqual(['hi', 'Triangle']);
  });

  test('does nothing without shapes or without a chart', () => {
    expect(draw([])).toEqual([]);
    const scope = bitmapScope();
    drawShapes(scope, null, [triangle()]);
    expect(scope.context.calls).toEqual([]);
  });
});

describe('PatternShapesPrimitive', () => {
  const attach = (layer) => {
    const { chart, series } = mockChart(bars);
    let updates = 0;
    layer.attached({ chart, series, requestUpdate: () => { updates += 1; } });
    return { updates: () => updates };
  };
  const paint = (layer) => {
    const scope = bitmapScope();
    layer.paneViews()[0].renderer().draw({ useBitmapCoordinateSpace: (fn) => fn(scope) });
    return scope.context.calls;
  };

  test('draws once attached, redraws on setShapes, stops when detached', () => {
    const layer = new PatternShapesPrimitive([triangle()]);
    expect(paint(layer)).toEqual([]); // not attached yet
    const probe = attach(layer);
    expect(texts(paint(layer))).toEqual(['Triangle']);
    layer.setShapes([triangle({ label: 'New' })]);
    expect(probe.updates()).toBe(1);
    expect(layer.shapes()).toHaveLength(1);
    expect(texts(paint(layer))).toEqual(['New']);
    layer.setOptions({ showLabels: false });
    expect(probe.updates()).toBe(2);
    expect(texts(paint(layer))).toEqual([]);
    layer.detached();
    expect(paint(layer)).toEqual([]);
  });

  test('accepts nothing at all', () => {
    const layer = new PatternShapesPrimitive();
    attach(layer);
    layer.setShapes(null);
    expect(layer.shapes()).toEqual([]);
    expect(paint(layer)).toEqual([]);
    expect(() => layer.updateAllViews()).not.toThrow();
  });
});
