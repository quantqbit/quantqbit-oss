import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import * as api from '../src/index.js';
import { candleCount, candlePatternsToBoxes, candlePatternsToMarkers } from '../src/index.js';
import { loadSamples } from './helpers.js';

const candles = Array.from({ length: 12 }, (_, i) => ({ time: 1000 + i * 60, open: 10, high: 12 + i, low: 8 - i * 0.1, close: 11 }));
const patterns = [
  { name: 'bullish_engulfing', type: 'bullish', index: 5, timestamp: 1300, candles_involved: 2 },
  { name: 'doji', type: 'neutral', index: 6, timestamp: 1360, candles_involved: 1 },
  { name: 'shooting_star', type: 'bearish', index: 7, timestamp: 1420, candles_involved: 1 },
  { name: 'three_outside_up', type: 'bullish', index: 9, timestamp: 1540 },
];

describe('candlePatternsToMarkers', () => {
  test('one marker per pattern, noisy ones hidden, on the pattern\'s own candle', () => {
    expect(candlePatternsToMarkers(patterns)).toEqual([
      { time: 1300, position: 'belowBar', color: '#00E676', shape: 'arrowUp', text: 'bullish engulf' },
      { time: 1420, position: 'aboveBar', color: '#FF5252', shape: 'arrowDown', text: 'shooting star' },
      { time: 1540, position: 'belowBar', color: '#00E676', shape: 'arrowUp', text: '3 Out Up' },
    ]);
  });

  test('noisy patterns can be shown, as neutral dots', () => {
    const doji = candlePatternsToMarkers(patterns, { showNoisy: true }).find((m) => m.text === 'doji');
    expect(doji).toEqual({ time: 1360, position: 'aboveBar', color: '#FFD740', shape: 'circle', text: 'doji' });
  });

  test('mode picks by number of candles', () => {
    expect(candlePatternsToMarkers(patterns, { mode: 'multi' }).map((m) => m.text)).toEqual(['2C bullish engulf', '3C 3 Out Up']);
    expect(candlePatternsToMarkers(patterns, { mode: 'single' }).map((m) => m.text)).toEqual(['shooting star']);
  });

  test('falls back to the candle list when a pattern has no timestamp', () => {
    const noTime = [{ name: 'hammer', type: 'bullish', index: 3 }, { name: 'hammer', type: 'bullish', index: 99 }];
    expect(candlePatternsToMarkers(noTime, { candles }).map((m) => m.time)).toEqual([1180]);
    expect(candlePatternsToMarkers(noTime)).toEqual([]);
  });

  test('thins evenly above maxMarkers and stays in time order', () => {
    const report = loadSamples().find((s) => s.name === 'random-walk').report;
    const markers = candlePatternsToMarkers(report.candle_patterns, { maxMarkers: 10 });
    expect(markers).toHaveLength(10);
    const times = markers.map((m) => m.time);
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect(times[9] - times[0]).toBeGreaterThan((report.last_time - report.first_time) / 2);
    expect(candlePatternsToMarkers(report.candle_patterns, { maxMarkers: 0 }).length).toBeGreaterThan(10);
  });

  test('custom colours', () => {
    const [m] = candlePatternsToMarkers(patterns, { colors: { bullish: '#0f0', bearish: '#f00', neutral: '#ff0' } });
    expect(m.color).toBe('#0f0');
  });
});

describe('candlePatternsToBoxes', () => {
  test('boxes only multi-candle patterns, around the highs and lows of their candles', () => {
    const boxes = candlePatternsToBoxes(patterns, { candles });
    expect(boxes.map((b) => b.label)).toEqual(['[2C] ▲ Bullish Engulfing', '[3C] ▲ Three Outside Up']);
    const [box] = boxes;
    expect(box.kind).toBe('multi_candle');
    expect(box.points[0].time).toBe(candles[4].time);
    expect(box.points[1].time).toBe(candles[5].time);
    expect(box.points[0].price).toBeGreaterThan(candles[5].high);
    expect(box.points[2].price).toBeLessThan(candles[5].low);
    expect(box.fillColor).toBe('rgba(0, 230, 118, 0.11)');
  });

  test('keeps the newest boxes and needs candles', () => {
    expect(candlePatternsToBoxes(patterns, { candles, maxBoxes: 1 }).map((b) => b.source.name)).toEqual(['three_outside_up']);
    expect(candlePatternsToBoxes(patterns, {})).toEqual([]);
  });

  test('candleCount reads the report, then the name', () => {
    expect(candleCount({ name: 'doji', candles_involved: 1 })).toBe(1);
    expect(candleCount({ name: 'morning_star' })).toBe(3);
    expect(candleCount({ name: 'unknown' })).toBe(1);
    expect(candleCount(null)).toBe(1);
  });
});

describe('the type file', () => {
  test('declares exactly what the package exports', () => {
    const dts = readFileSync(new URL('../src/index.d.ts', import.meta.url), 'utf8');
    const declared = [...dts.matchAll(/^export declare (?:const|function|class) (\w+)/gm)].map((m) => m[1]).sort();
    expect(declared).toEqual(Object.keys(api).sort());
  });
});
