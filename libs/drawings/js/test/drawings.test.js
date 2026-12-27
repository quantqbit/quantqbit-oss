import { readFileSync } from 'node:fs';
import { describe, expect, test, vi } from 'vitest';
import * as api from '../src/index.js';
import {
  DRAWINGS_FORMAT,
  DrawingStore,
  InteractiveDrawingsPrimitive,
  computeAnchoredVWAP,
  computeMeasureStats,
  computePositionMetrics,
  computeRangeVolumeProfile,
  constrainAngle,
  createCoordinateProjector,
  createDrawingSyncGroup,
  registerDrawingTool,
  snapPoint,
} from '../src/index.js';

const bars = Array.from({ length: 20 }, (_, i) => ({
  time: 1000 + i * 60,
  open: 100 + i,
  high: 104 + i,
  low: 98 + i,
  close: 102 + i,
  volume: 100 + i * 20,
}));

function makeMockChartEnv(barList = bars) {
  const listeners = new Map();
  const el = {
    addEventListener: (k, fn) => listeners.set(k, fn),
    removeEventListener: (k) => listeners.delete(k),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 300 }),
    dispatch(type, evt) {
      const fn = listeners.get(type);
      if (fn) fn(evt);
    },
    listenerCount: () => listeners.size,
  };
  let opts = { handleScroll: true, handleScale: true };
  const applied = [];
  const timeScale = {
    timeToCoordinate: (t) => (t - 1000) / 60 * 10,
    coordinateToLogical: (x) => x / 10,
    logicalToCoordinate: (l) => l * 10,
  };
  const series = {
    data: () => barList,
    priceToCoordinate: (p) => 300 - (p - 90) * 5,
    coordinateToPrice: (y) => 90 + (300 - y) / 5,
  };
  const chart = {
    chartElement: () => el,
    timeScale: () => timeScale,
    options: () => opts,
    applyOptions: (next) => {
      applied.push(next);
      opts = { ...opts, ...next };
    },
  };
  return { el, chart, series, timeScale, getOpts: () => opts, applied };
}

describe('DrawingStore lifecycle, undo/redo, locking and serialization', () => {
  test('supports CRUD, locking, visibility, cross-timeframe filtering and JSON round-trip', () => {
    const store = new DrawingStore([], { timeframe: '5m' });
    const d1 = store.add({ type: 'trend', points: [{ time: 1000, price: 100 }, { time: 1300, price: 110 }] });
    const d2 = store.add({
      type: 'hline',
      points: [{ time: 1000, price: 105 }],
      visibleTimeframes: ['15m'],
    });
    expect(store.visibleList().map((d) => d.id)).toEqual([d1.id]);
    store.setActiveTimeframe('15m');
    expect(store.visibleList().map((d) => d.id)).toEqual([d1.id, d2.id]);

    // Locked drawings cannot be removed or moved without force
    store.lock(d1.id, true);
    expect(store.remove(d1.id)).toBe(false);
    expect(store.update(d1.id, { points: [{ time: 1000, price: 999 }, { time: 1300, price: 999 }] }).points[0].price).toBe(100);
    store.setVisible(d1.id, false);
    expect(store.visibleList().map((d) => d.id)).toEqual([d2.id]);

    // JSON round-trip
    const payload = store.toJSON();
    expect(payload.format).toBe(DRAWINGS_FORMAT);
    const copy = new DrawingStore();
    copy.fromJSON(JSON.stringify(payload));
    expect(copy.list()).toHaveLength(2);
    expect(copy.get(d1.id).locked).toBe(true);
  });

  test('coalesces drag transactions into a single undo entry', () => {
    const store = new DrawingStore();
    const d = store.add({ type: 'hline', points: [{ time: 1000, price: 100 }] });
    store.beginTransaction();
    store.update(d.id, { points: [{ time: 1000, price: 102 }] }, { recordHistory: false });
    store.update(d.id, { points: [{ time: 1000, price: 105 }] }, { recordHistory: false });
    store.commitTransaction();
    expect(store.get(d.id).points[0].price).toBe(105);
    expect(store.undo()).toBe(true);
    expect(store.get(d.id).points[0].price).toBe(100);
    expect(store.redo()).toBe(true);
    expect(store.get(d.id).points[0].price).toBe(105);
  });
});

describe('createDrawingSyncGroup', () => {
  test('syncs two stores without infinite echo loops', () => {
    const a = new DrawingStore();
    const b = new DrawingStore();
    const group = createDrawingSyncGroup([a, b]);
    const item = a.add({ type: 'trend', points: [{ time: 1000, price: 100 }, { time: 1120, price: 104 }] });
    expect(b.list()).toHaveLength(1);
    expect(b.get(item.id).type).toBe('trend');
    b.remove(item.id);
    expect(a.list()).toHaveLength(0);
    group.destroy();
    a.add({ type: 'hline', points: [{ time: 1000, price: 100 }] });
    expect(b.list()).toHaveLength(0);
  });
});

describe('analytics (Anchored VWAP, Fixed-Range VP, Position Sizing, Measure)', () => {
  test('anchored VWAP matches weighted mean and falls back to TWAP on zero volume', () => {
    const res = computeAnchoredVWAP(bars, 1000, { bandMultipliers: [1, 2] });
    expect(res.isTwapFallback).toBe(false);
    expect(res.points).toHaveLength(bars.length);
    expect(res.points[res.points.length - 1].bands[0].upper).toBeGreaterThan(res.points[res.points.length - 1].vwap);

    const zeroVolBars = bars.map((b) => ({ ...b, volume: 0 }));
    const twap = computeAnchoredVWAP(zeroVolBars, 1000);
    expect(twap.isTwapFallback).toBe(true);
    expect(Number.isFinite(twap.points[twap.points.length - 1].vwap)).toBe(true);

    // External futures volume overrides zero spot volume
    const ext = computeAnchoredVWAP(zeroVolBars, 1000, {
      volumeSource: bars.map((b) => ({ time: b.time, volume: b.volume })),
    });
    expect(ext.isTwapFallback).toBe(false);
  });

  test('fixed-range volume profile conserves volume exactly', () => {
    const prof = computeRangeVolumeProfile(bars, 1120, 1480, { bins: 12 });
    const sliceSum = bars.slice(2, 9).reduce((s, b) => s + b.volume, 0);
    expect(prof.totalVolume).toBeCloseTo(sliceSum, 9);
    expect(prof.bins.reduce((s, b) => s + b.totalVolume, 0)).toBeCloseTo(sliceSum, 9);
  });

  test('position sizing and measure stats compute exact metrics', () => {
    const longM = computePositionMetrics(
      'long',
      [{ time: 1000, price: 100 }, { time: 1600, price: 112 }, { time: 1600, price: 96 }],
      { accountSize: 100000, riskPercent: 1, lotSize: 1 },
    );
    expect(longM.rrRatio).toBeCloseTo(3, 6);
    expect(longM.quantity).toBe(250);
    expect(longM.projectedLoss).toBeCloseTo(1000, 6);
    expect(longM.projectedProfit).toBeCloseTo(3000, 6);

    const stats = computeMeasureStats(bars, { time: 1000, price: 100 }, { time: 1240, price: 110 });
    expect(stats.priceDelta).toBe(10);
    expect(stats.pctChange).toBeCloseTo(10, 6);
    expect(stats.barCount).toBe(5);
  });
});

describe('magnet and angle snapping', () => {
  test('3-state magnet snaps to OHLC and Ctrl inverts mode', () => {
    const env = makeMockChartEnv();
    const proj = createCoordinateProjector(env.timeScale, env.series);
    const barHigh = bars[2].high;
    const rawY = proj.priceToY(barHigh) - 6;
    const weakHit = snapPoint({ time: bars[2].time, price: barHigh + 1.2, y: rawY }, proj, { mode: 'weak', thresholdPx: 20 });
    expect(weakHit.snapped).toBe(true);
    expect(weakHit.price).toBe(barHigh);

    const inverted = snapPoint({ time: bars[2].time, price: barHigh - 1.2, y: rawY }, proj, { mode: 'weak', invert: true });
    expect(inverted.snapped).toBe(false);

    const strongFar = snapPoint({ time: bars[2].time, price: 200, y: 0 }, proj, { mode: 'strong' });
    expect(strongFar.snapped).toBe(true);
    expect(strongFar.price).toBe(barHigh);

    const snapped45 = constrainAngle({ x: 0, y: 0 }, { x: 100, y: 80 });
    expect(Math.abs(snapped45.x - snapped45.y)).toBeLessThan(1e-6);
  });
});

describe('InteractiveDrawingsPrimitive pointer, touch, lock restore & custom tool API', () => {
  test('attaches, places drawing, drags with pan lock restore, supports touch and cleans up on detach', () => {
    const env = makeMockChartEnv();
    const onComplete = vi.fn();
    const primitive = new InteractiveDrawingsPrimitive({ activeTool: 'hline', onToolComplete: onComplete });
    primitive.attached({ chart: env.chart, series: env.series, requestUpdate: () => {} });
    expect(env.el.listenerCount()).toBe(5);

    // Place horizontal line
    env.el.dispatch('pointerdown', { clientX: 50, clientY: 200, pointerType: 'mouse', pointerId: 1 });
    expect(onComplete).toHaveBeenCalledTimes(1);
    const id = onComplete.mock.calls[0][0].id;

    // Switch to select mode and touch-drag within widened touch radius (15px away from y=200)
    primitive.setActiveTool(null);
    env.el.dispatch('pointerdown', { clientX: 120, clientY: 215, pointerType: 'touch', pointerId: 2 });
    expect(env.getOpts().handleScroll).toBe(false);
    expect(env.getOpts().handleScale).toBe(false);
    env.el.dispatch('pointermove', { clientX: 120, clientY: 165, pointerType: 'touch', pointerId: 2 });
    env.el.dispatch('pointerup', { clientX: 120, clientY: 165, pointerType: 'touch', pointerId: 2 });
    expect(env.getOpts().handleScroll).toBe(true);
    expect(env.getOpts().handleScale).toBe(true);
    // Grabbed at clientY=215 and moved -50px to 165 -> +10 price units above 110 = 120 (preserves grab offset)
    expect(primitive.store.get(id).points[0].price).toBeCloseTo(120, 4);

    // Delete key respects keyboard shortcut, Undo restores
    env.el.dispatch('keydown', { key: 'Delete', preventDefault: () => {} });
    expect(primitive.store.list()).toHaveLength(0);
    expect(primitive.undo()).toBe(true);
    expect(primitive.store.list()).toHaveLength(1);

    // Clean teardown
    primitive.detached();
    expect(env.el.listenerCount()).toBe(0);
  });

  test('supports registering custom drawing tools', () => {
    const def = registerDrawingTool({
      type: 'custom_marker_test',
      requiredPoints: 1,
      draw: () => {},
    });
    expect(def.type).toBe('custom_marker_test');
  });

  test('P1: cleans up listeners, restores pan/zoom lock mid-drag, and survives StrictMode destroy/re-attach', () => {
    const env = makeMockChartEnv();
    const requestUpdate = vi.fn();
    const sharedStore = new DrawingStore();
    const peerStore = new DrawingStore();
    const syncGroup = createDrawingSyncGroup([sharedStore, peerStore]);

    const primitive = new InteractiveDrawingsPrimitive({ store: sharedStore, activeTool: 'hline' });
    primitive.attached({ chart: env.chart, series: env.series, requestUpdate });
    expect(env.el.listenerCount()).toBe(5);

    // Simulate React StrictMode mount -> destroy -> remount cycle
    primitive.destroy();
    expect(env.el.listenerCount()).toBe(0);
    primitive.attached({ chart: env.chart, series: env.series, requestUpdate });
    expect(env.el.listenerCount()).toBe(5);

    // Place drawing via pointer, verify sync to peerStore and requestUpdate fired
    requestUpdate.mockClear();
    env.el.dispatch('pointerdown', { clientX: 50, clientY: 200, pointerType: 'mouse', pointerId: 1 });
    expect(sharedStore.list()).toHaveLength(1);
    expect(peerStore.list()).toHaveLength(1);
    expect(requestUpdate).toHaveBeenCalled();

    // Start dragging and detach mid-drag: pan/zoom lock MUST be restored and all listeners removed
    primitive.setActiveTool(null);
    env.el.dispatch('pointerdown', { clientX: 80, clientY: 200, pointerType: 'mouse', pointerId: 1 });
    expect(env.getOpts().handleScroll).toBe(false);
    primitive.detached();
    expect(env.getOpts().handleScroll).toBe(true);
    expect(env.getOpts().handleScale).toBe(true);
    expect(env.el.listenerCount()).toBe(0);

    // After destroy(), store updates must not call requestUpdate on disposed primitive
    primitive.destroy();
    requestUpdate.mockClear();
    peerStore.add({ type: 'hline', points: [{ time: 1120, price: 108 }] });
    expect(requestUpdate).not.toHaveBeenCalled();

    syncGroup.destroy();
    expect(syncGroup.size()).toBe(0);
  });

  test('restores chart pan/zoom when switching tools mid-draft and sizes R:R box within viewport', () => {
    const env = makeMockChartEnv();
    const primitive = new InteractiveDrawingsPrimitive({ activeTool: 'fixed_range_vp' });
    primitive.attached({ chart: env.chart, series: env.series, requestUpdate: () => {} });

    // Start a 2-point draft (locks chart pan/zoom)
    env.el.dispatch('pointerdown', { clientX: 60, clientY: 150, pointerType: 'mouse', pointerId: 1 });
    expect(env.getOpts().handleScroll).toBe(false);
    expect(env.getOpts().handleScale).toBe(false);

    // Switch mid-draft to short_position: chart interaction MUST unlock immediately
    primitive.setActiveTool('short_position');
    expect(env.getOpts().handleScroll).toBe(true);
    expect(env.getOpts().handleScale).toBe(true);

    // Place short_position: chart stays unlocked and box stays proportional to viewport (~40px risk / ~80px reward)
    env.el.dispatch('pointerdown', { clientX: 80, clientY: 150, pointerType: 'mouse', pointerId: 1 });
    expect(env.getOpts().handleScroll).toBe(true);
    expect(env.getOpts().handleScale).toBe(true);
    const items = primitive.store.list();
    expect(items).toHaveLength(1);
    const [entry, target, stop] = items[0].points;
    const riskPx = Math.abs(env.series.priceToCoordinate(stop.price) - env.series.priceToCoordinate(entry.price));
    const rewardPx = Math.abs(env.series.priceToCoordinate(target.price) - env.series.priceToCoordinate(entry.price));
    expect(riskPx).toBeCloseTo(40, 1);
    expect(rewardPx).toBeCloseTo(80, 1);

    primitive.destroy();
  });

  test('deep-clones mutable LWC handleScroll/handleScale objects so pan/zoom never locks permanently', () => {
    const env = makeMockChartEnv();
    // Simulate Lightweight Charts v5 mutating the returned options object in-place on applyOptions
    const internalOpts = {
      handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: true },
      handleScale: { axisPressedMouseMove: true, mouseWheel: true, pinch: true },
    };
    env.chart.options = () => internalOpts;
    env.chart.applyOptions = (next) => {
      if (next.handleScroll === false) {
        Object.keys(internalOpts.handleScroll).forEach((k) => { internalOpts.handleScroll[k] = false; });
      } else if (next.handleScroll && typeof next.handleScroll === 'object') {
        Object.assign(internalOpts.handleScroll, next.handleScroll);
      }
      if (next.handleScale === false) {
        Object.keys(internalOpts.handleScale).forEach((k) => { internalOpts.handleScale[k] = false; });
      } else if (next.handleScale && typeof next.handleScale === 'object') {
        Object.assign(internalOpts.handleScale, next.handleScale);
      }
    };

    const primitive = new InteractiveDrawingsPrimitive({ activeTool: 'fixed_range_vp' });
    primitive.attached({ chart: env.chart, series: env.series, requestUpdate: () => {} });

    // Point 1 locks chart (mutates internalOpts to all false)
    env.el.dispatch('pointerdown', { clientX: 60, clientY: 150, pointerType: 'mouse', pointerId: 1 });
    expect(internalOpts.handleScroll.mouseWheel).toBe(false);
    expect(internalOpts.handleScale.mouseWheel).toBe(false);

    // Point 2 completes FRVP and MUST restore all true flags
    env.el.dispatch('pointerdown', { clientX: 160, clientY: 150, pointerType: 'mouse', pointerId: 1 });
    expect(internalOpts.handleScroll.mouseWheel).toBe(true);
    expect(internalOpts.handleScroll.pressedMouseMove).toBe(true);
    expect(internalOpts.handleScale.mouseWheel).toBe(true);
    expect(internalOpts.handleScale.pinch).toBe(true);

    primitive.destroy();
  });
});

describe('the type file', () => {
  test('declares exactly what the package exports', () => {
    const dts = readFileSync(new URL('../src/index.d.ts', import.meta.url), 'utf8');
    const declared = [...dts.matchAll(/^export declare (?:const|function|class) (\w+)/gm)].map((m) => m[1]).sort();
    expect(declared).toEqual(Object.keys(api).sort());
  });
});
