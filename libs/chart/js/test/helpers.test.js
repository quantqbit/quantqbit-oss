import { describe, expect, test } from 'vitest';
import { formatCompact, formatIndian, formatPlain, formatValue, resolveFormatter } from '../src/format/numbers.js';
import { deepEqual } from '../src/hooks/useStableDeepValue.js';
import { computeEMA } from '../src/indicators/ema.js';
import { computeFibonacci } from '../src/indicators/fibonacci.js';
import { nextHeikinAshi, toHeikinAshi } from '../src/indicators/heikinAshi.js';
import { computeVolumeProfile } from '../src/indicators/volumeProfile.js';
import { levelsToSegments, timeToX } from '../src/primitives/LevelSegmentsPrimitive.js';
import { ensureStrictAscending, findByTime, lowerBoundByTime } from '../src/series/ascending.js';
import { drawCandleSeries, mergeLiveCandles, tickIntoCandleSeries } from '../src/series/candleSeries.js';
import { sameCandleArray, sameSeriesConfig, sameTimeArray } from '../src/series/compare.js';
import { alignMarkersToSeriesData } from '../src/series/markers.js';
import { THEMES, resolveTheme } from '../src/theme.js';
import { createClock, parseSession } from '../src/time/clock.js';

describe('number formats', () => {
  test('plain keeps two decimals', () => {
    expect(formatPlain(1234567.5)).toBe('1234567.50');
    expect(formatPlain(NaN)).toBe('');
  });

  test('compact uses K, M, B and T', () => {
    expect(formatCompact(950)).toBe('950.00');
    expect(formatCompact(1500)).toBe('1.5K');
    expect(formatCompact(2_300_000)).toBe('2.3M');
    expect(formatCompact(-4_100_000_000)).toBe('-4.1B');
    expect(formatCompact(7e12)).toBe('7.0T');
  });

  test('indian uses K, L and Cr', () => {
    expect(formatIndian(1500)).toBe('1.5K');
    expect(formatIndian(250_000)).toBe('2.5L');
    expect(formatIndian(12_300_000)).toBe('1.2Cr');
    expect(formatIndian(-250_000)).toBe('-2.5L');
  });

  test('a format can be a name or your own function', () => {
    expect(resolveFormatter('plain')).toBeNull();
    expect(resolveFormatter('compact')).toBe(formatCompact);
    expect(formatValue(1500, 'compact')).toBe('1.5K');
    expect(formatValue(1500, (v) => `$${v}`)).toBe('$1500');
    expect(formatValue(1500)).toBe('1500.00');
    expect(formatValue('n/a', 'compact')).toBe('n/a');
    expect(formatValue(undefined)).toBe('');
  });
});

describe('themes', () => {
  test('names give the built-in colour sets, unknown names fall back to dark', () => {
    expect(resolveTheme('light')).toBe(THEMES.light);
    expect(resolveTheme('dark')).toBe(THEMES.dark);
    expect(resolveTheme('neon')).toBe(THEMES.dark);
  });

  test('an object changes only the colours it names', () => {
    const theme = resolveTheme({ base: 'light', up: '#00ff00' });
    expect(theme.up).toBe('#00ff00');
    expect(theme.background).toBe(THEMES.light.background);
  });
});

describe('Heikin-Ashi candles', () => {
  const bars = [
    { time: 60, open: 10, high: 12, low: 9, close: 11 },
    { time: 120, open: 11, high: 13, low: 10, close: 12 },
    { time: 180, open: 12, high: 12.5, low: 11, close: 11.5 },
  ];

  test('follow the standard formula', () => {
    const ha = toHeikinAshi(bars);
    expect(ha[0]).toEqual({ time: 60, open: 10.5, high: 12, low: 9, close: 10.5 });
    expect(ha[1].open).toBeCloseTo(10.5);
    expect(ha[1].close).toBeCloseTo(11.5);
    expect(ha[1].high).toBe(13);
    expect(ha[1].low).toBe(10);
  });

  test('one candle at a time gives the same result as the whole list', () => {
    const ha = toHeikinAshi(bars);
    expect(nextHeikinAshi(ha[1], bars[2])).toEqual(ha[2]);
  });

  test('candles without four prices are skipped', () => {
    expect(toHeikinAshi([{ time: 1, close: 5 }, bars[0]])).toHaveLength(1);
    expect(nextHeikinAshi(null, null)).toBeNull();
    expect(toHeikinAshi(null)).toEqual([]);
  });
});

describe('moving average (EMA)', () => {
  const bars = [1, 2, 3, 4, 5, 6].map((close, i) => ({ time: (i + 1) * 60, close }));

  test('starts with the plain average of the first period', () => {
    const ema = computeEMA(bars, 3);
    expect(ema).toHaveLength(4);
    expect(ema[0]).toEqual({ time: 180, value: 2 });
    expect(ema[1].value).toBeCloseTo(3);   // 4 * 0.5 + 2 * 0.5
    expect(ema[2].value).toBeCloseTo(4);
    expect(ema[3].value).toBeCloseTo(5);
  });

  test('gives nothing when there are too few bars', () => {
    expect(computeEMA(bars, 10)).toEqual([]);
    expect(computeEMA(null, 3)).toEqual([]);
    expect(computeEMA(bars, 0)).toEqual([]);
  });
});

describe('Fibonacci levels', () => {
  test('a rise puts 0% at the low and 100% at the high', () => {
    const bars = [
      { time: 1, high: 11, low: 10 },
      { time: 2, high: 15, low: 12 },
      { time: 3, high: 20, low: 16 },
      { time: 4, high: 18, low: 15 },
    ];
    const fib = computeFibonacci(bars);
    expect(fib.isUptrend).toBe(true);
    expect(fib.startTime).toBe(1);
    expect(fib.endTime).toBe(4);
    expect(fib.levels[0].price).toBe(10);
    expect(fib.levels.find((l) => l.level === 0.5).price).toBe(15);
    expect(fib.levels[fib.levels.length - 1].price).toBe(20);
  });

  test('a fall puts 0% at the high', () => {
    const bars = [
      { time: 1, high: 20, low: 18 },
      { time: 2, high: 16, low: 12 },
      { time: 3, high: 13, low: 10 },
      { time: 4, high: 12, low: 11 },
    ];
    const fib = computeFibonacci(bars);
    expect(fib.isUptrend).toBe(false);
    expect(fib.levels[0].price).toBe(20);
    expect(fib.levels[fib.levels.length - 1].price).toBe(10);
  });

  test('flat or too-short data gives nothing', () => {
    expect(computeFibonacci([{ time: 1, high: 5, low: 5 }, { time: 2, high: 5, low: 5 }])).toBeNull();
    expect(computeFibonacci([{ time: 1, high: 6, low: 5 }])).toBeNull();
  });
});

describe('volume profile', () => {
  const candles = [
    { open: 100, high: 101, low: 100, close: 101, volume: 10 },
    { open: 101, high: 102, low: 101, close: 102, volume: 10 },
    { open: 104, high: 106, low: 104, close: 105, volume: 100 },
    { open: 105, high: 106, low: 104, close: 104.5, volume: 60 },
    { open: 108, high: 110, low: 109, close: 110, volume: 5 },
  ];

  test('shares each candle\'s volume between the price slices it touches', () => {
    const profile = computeVolumeProfile(candles, 10);
    expect(profile.priceLow).toBe(100);
    expect(profile.priceHigh).toBe(110);
    expect(profile.binSize).toBe(1);
    const total = profile.bins.reduce((sum, b) => sum + b.totalVolume, 0);
    expect(total).toBeCloseTo(185);
    const buy = profile.bins.reduce((sum, b) => sum + b.buyVolume, 0);
    expect(buy).toBeCloseTo(125); // candles that closed at or above their open
  });

  test('the busiest price is the point of control, inside the value area', () => {
    const profile = computeVolumeProfile(candles, 10);
    expect(profile.poc).toBeGreaterThanOrEqual(104);
    expect(profile.poc).toBeLessThanOrEqual(106);
    expect(profile.val).toBeLessThanOrEqual(profile.poc);
    expect(profile.vah).toBeGreaterThanOrEqual(profile.poc);
    expect(profile.bins[profile.pocBin].isPOC).toBe(true);
    expect(profile.bins.filter((b) => b.inValueArea).length).toBeGreaterThan(0);
  });

  test('flat or too-short data gives nothing', () => {
    expect(computeVolumeProfile([candles[0]])).toBeNull();
    expect(computeVolumeProfile([{ open: 5, high: 5, low: 5, close: 5 }, { open: 5, high: 5, low: 5, close: 5 }])).toBeNull();
  });
});

describe('sorting and searching points', () => {
  test('sorts, drops repeats and bad times, and leaves the input alone', () => {
    const input = [{ time: 3 }, { time: 1 }, { time: 3, later: true }, { time: 'x' }, null, { time: 2 }];
    const out = ensureStrictAscending(input);
    expect(out.map((p) => p.time)).toEqual([1, 2, 3]);
    expect(out[2].later).toBeUndefined();
    expect(input[0].time).toBe(3);
    expect(ensureStrictAscending(undefined)).toEqual([]);
  });

  test('finds a bar by its time', () => {
    const bars = [{ time: 10 }, { time: 20 }, { time: 30 }];
    expect(findByTime(bars, 20)).toBe(1);
    expect(findByTime(bars, 25)).toBe(-1);
    expect(findByTime(bars, undefined)).toBe(-1);
    expect(lowerBoundByTime(bars, 25)).toBe(2);
    expect(lowerBoundByTime(bars, 99)).toBe(3);
  });
});

describe('candle series inside the series prop', () => {
  const fakeSeries = () => {
    const s = { data: null, updates: [] };
    s.setData = (d) => { s.data = d; };
    s.update = (b) => { s.updates.push(b); };
    return s;
  };
  const bars = [
    { time: 60, open: 10, high: 12, low: 9, close: 11 },
    { time: 120, open: 11, high: 13, low: 10, close: 12 },
  ];

  test('draws real candles, or Heikin-Ashi candles, without changing the caller data', () => {
    const ref = { series: fakeSeries() };
    drawCandleSeries(ref, bars, false);
    expect(ref.series.data).toEqual(bars);
    drawCandleSeries(ref, bars, true);
    expect(ref.series.data).toEqual(toHeikinAshi(bars));
    ref.candles[0].close = 999;
    expect(bars[0].close).toBe(11);
  });

  test('live prices extend the last candle, then start a new one', () => {
    const ref = { series: fakeSeries() };
    drawCandleSeries(ref, bars, false);
    tickIntoCandleSeries(ref, 120, 14);
    expect(ref.series.updates.pop()).toEqual({ time: 120, open: 11, high: 14, low: 10, close: 14 });
    tickIntoCandleSeries(ref, 180, 13);
    expect(ref.series.updates.pop()).toEqual({ time: 180, open: 13, high: 13, low: 13, close: 13 });
    tickIntoCandleSeries(ref, 60, 1); // older than the newest candle: ignored
    expect(ref.series.updates).toHaveLength(0);
  });

  test('a Heikin-Ashi live candle continues the same chain as a full redraw', () => {
    const ref = { series: fakeSeries() };
    drawCandleSeries(ref, bars, true);
    tickIntoCandleSeries(ref, 180, 13);
    const full = toHeikinAshi([...bars, { time: 180, open: 13, high: 13, low: 13, close: 13 }]);
    expect(ref.series.updates.pop()).toEqual(full[2]);
  });

  test('a later redraw keeps the candles built from live prices', () => {
    const ref = { series: fakeSeries() };
    drawCandleSeries(ref, bars, false);
    tickIntoCandleSeries(ref, 120, 14);
    tickIntoCandleSeries(ref, 180, 13);
    const merged = mergeLiveCandles(bars, ref);
    expect(merged.map((b) => [b.time, b.close])).toEqual([[60, 11], [120, 14], [180, 13]]);
    expect(mergeLiveCandles(bars, { candles: null })).toBe(bars);
  });
});

describe('putting markers on real candles', () => {
  const series = [60, 120, 180, 240].map((time) => ({ time, close: 1 }));

  test('a marker already on a candle is kept as it is', () => {
    const marker = { time: 120, text: 'A' };
    expect(alignMarkersToSeriesData([marker], series)[0]).toBe(marker);
  });

  test('nearest mode moves a marker to the closest candle', () => {
    expect(alignMarkersToSeriesData([{ time: 170 }], series, 90)[0].time).toBe(180);
    expect(alignMarkersToSeriesData([{ time: 130 }], series, 90)[0].time).toBe(120);
  });

  test('floor mode moves a marker to the candle that holds its time', () => {
    expect(alignMarkersToSeriesData([{ time: 170 }], series, 60, true)[0].time).toBe(120);
    expect(alignMarkersToSeriesData([{ time: 239 }], series, 60, true)[0].time).toBe(180);
  });

  test('a marker with no candle close enough is dropped', () => {
    expect(alignMarkersToSeriesData([{ time: 5000 }], series, 90)).toEqual([]);
    expect(alignMarkersToSeriesData([{ time: 5000 }], series, 60, true)).toEqual([]);
  });

  test('points without a value do not count as candles', () => {
    const gappy = [{ time: 60, close: 1 }, { time: 120 }, { time: 180, value: 2 }];
    expect(alignMarkersToSeriesData([{ time: 120 }], gappy, 90)[0].time).not.toBe(120);
  });

  test('the result is sorted and empty input gives nothing', () => {
    const out = alignMarkersToSeriesData([{ time: 240 }, { time: 60 }], series);
    expect(out.map((m) => m.time)).toEqual([60, 240]);
    expect(alignMarkersToSeriesData([], series)).toEqual([]);
    expect(alignMarkersToSeriesData([{ time: 60 }], [])).toEqual([]);
  });
});

describe('price levels', () => {
  const india = createClock('Asia/Kolkata');
  const session = parseSession({ open: '09:15', close: '15:30' });
  const day = Math.floor(Date.UTC(2026, 0, 5, 6, 0) / 1000); // 11:30 in India on 5 Jan

  test('a level with no times spans the whole chart', () => {
    const [seg] = levelsToSegments([{ price: 100, label: 'R1', color: '#f00' }]);
    expect(seg.from).toBe(-Infinity);
    expect(seg.to).toBe(Infinity);
    expect(seg.axisText).toBe('R1 100.00');
    expect(seg.color).toBe('#f00');
  });

  test('a level for a day spans that day\'s trading hours', () => {
    const [seg] = levelsToSegments([{ price: 100, date: day }], { clock: india, session });
    expect(seg.from).toBe(Math.floor(Date.UTC(2026, 0, 5, 3, 45) / 1000));  // 09:15 in India
    expect(seg.to).toBe(Math.floor(Date.UTC(2026, 0, 5, 10, 0) / 1000));    // 15:30 in India
  });

  test('without trading hours a day level spans the whole day', () => {
    const [seg] = levelsToSegments([{ price: 100, date: day }], { clock: india });
    expect(seg.to - seg.from).toBe(86400);
    expect(seg.from).toBe(Math.floor(Date.UTC(2026, 0, 4, 18, 30) / 1000));
  });

  test('from / to win over date, and extend lengthens the line', () => {
    const [seg] = levelsToSegments([{ price: 100, from: 10, to: 20, date: day, extend: 5 }], { clock: india, session });
    expect([seg.from, seg.to]).toEqual([10, 25]);
  });

  test('the axis box can be turned off and bad prices are skipped', () => {
    const segs = levelsToSegments([{ price: 100, axisLabel: false }, { price: NaN }, null, { price: '5' }]);
    expect(segs).toHaveLength(1);
    expect(segs[0].axisLabel).toBe(false);
    expect(segs[0].axisText).toBe('');
    expect(levelsToSegments(undefined)).toEqual([]);
  });

  test('a time between two candles lands between them on screen', () => {
    const barTimes = [60, 120, 180];
    const timeScale = { timeToCoordinate: (t) => t / 6 }; // 10 px per bar
    expect(timeToX(timeScale, barTimes, 120, 60, 10)).toBe(20);
    expect(timeToX(timeScale, barTimes, 150, 60, 10)).toBe(25);
    expect(timeToX(timeScale, barTimes, 0, 60, 10)).toBe(0);    // before the first candle
    expect(timeToX(timeScale, barTimes, 240, 60, 10)).toBe(40); // after the last candle
    expect(timeToX(timeScale, [], 120, 60, 10)).toBeNull();
  });
});

describe('fast "same data" checks', () => {
  const bars = [1, 2, 3, 4, 5].map((n) => ({ time: n * 60, open: n, high: n + 1, low: n - 1, close: n }));

  test('a copy with the same bars counts as the same', () => {
    expect(sameCandleArray(bars, bars.map((b) => ({ ...b })))).toBe(true);
    expect(sameTimeArray([{ time: 1, value: 2 }], [{ time: 1, value: 2 }])).toBe(true);
  });

  test('a new last bar, a new length or a changed last price is noticed', () => {
    expect(sameCandleArray(bars, [...bars, { time: 360, open: 6, high: 7, low: 5, close: 6 }])).toBe(false);
    const edited = bars.map((b) => ({ ...b }));
    edited[4].close = 99;
    expect(sameCandleArray(bars, edited)).toBe(false);
    expect(sameCandleArray(bars, null)).toBe(false);
    expect(sameTimeArray([{ time: 1, value: 2 }], [{ time: 1, value: 3 }])).toBe(false);
  });

  test('series settings are compared along with the data', () => {
    const a = { vol: { type: 'histogram', pane: 1, data: bars, options: { color: 'red' } } };
    expect(sameSeriesConfig(a, { vol: { type: 'histogram', pane: 1, data: bars.slice(), options: { color: 'red' } } })).toBe(true);
    expect(sameSeriesConfig(a, { vol: { type: 'histogram', pane: 2, data: bars, options: { color: 'red' } } })).toBe(false);
    expect(sameSeriesConfig(a, { vol: { type: 'histogram', pane: 1, data: bars, options: { color: 'blue' } } })).toBe(false);
    expect(sameSeriesConfig(a, { other: a.vol })).toBe(false);
    expect(sameSeriesConfig(a, null)).toBe(false);
  });

  test('deepEqual compares by value', () => {
    expect(deepEqual({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] })).toBe(true);
    expect(deepEqual({ a: [1, { b: 2 }] }, { a: [1, { b: 3 }] })).toBe(false);
    expect(deepEqual(new Date(5), new Date(5))).toBe(true);
    expect(deepEqual([1], { 0: 1 })).toBe(false);
    expect(deepEqual(null, undefined)).toBe(false);
  });
});
