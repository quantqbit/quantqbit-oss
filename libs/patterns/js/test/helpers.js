import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export const SAMPLES_DIR = join(here, '..', '..', 'spec', 'samples');

/** The shared sample files written by the Python package: { name, expected_kind, candles, report }. */
export function loadSamples() {
  return readdirSync(SAMPLES_DIR)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => JSON.parse(readFileSync(join(SAMPLES_DIR, f), 'utf8')));
}

/**
 * A stand-in for a Lightweight Charts time scale and series. Bar number i sits at
 * x = originX + i * pxPerBar. Like the real thing, `timeToCoordinate` returns null
 * for a time that is not exactly a bar time.
 */
export function mockChart(barTimes, { originX = 100, pxPerBar = 10, visible = null } = {}) {
  const indexByTime = new Map(barTimes.map((t, idx) => [t, idx]));
  const timeScale = {
    timeToCoordinate: (t) => {
      const idx = indexByTime.get(t);
      return idx === undefined ? null : originX + idx * pxPerBar;
    },
    logicalToCoordinate: (logical) => originX + logical * pxPerBar,
    getVisibleRange: () => visible || { from: barTimes[0], to: barTimes[barTimes.length - 1] },
  };
  const series = {
    data: () => barTimes.map((time) => ({ time, open: 100, high: 105, low: 95, close: 102 })),
    // 1 price unit = 2 px, price 200 at the top.
    priceToCoordinate: (price) => (Number.isFinite(price) ? (200 - price) * 2 : null),
  };
  return { timeScale, series, chart: { timeScale: () => timeScale } };
}

/** A canvas context that records every call, so tests can check what was drawn. */
export function recordingContext() {
  const calls = [];
  const target = { calls, measureText: (text) => ({ width: String(text).length * 6 }) };
  return new Proxy(target, {
    get(obj, prop) {
      if (prop in obj) return obj[prop];
      return (...args) => {
        calls.push([prop, ...args]);
      };
    },
    set(obj, prop, value) {
      calls.push([`set:${String(prop)}`, value]);
      return true;
    },
  });
}

export function bitmapScope(width = 800, height = 400, ratio = 1) {
  const context = recordingContext();
  return { context, bitmapSize: { width, height }, horizontalPixelRatio: ratio, verticalPixelRatio: ratio };
}
