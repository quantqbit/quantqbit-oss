import { describe, expect, test } from 'vitest';
import { createTimeToXResolver, estimateBarStepSec, extractSortedBarTimes, getPxPerBar } from '../src/index.js';
import { mockChart } from './helpers.js';

describe('timeToX', () => {
  test('exact bar times resolve on screen and off screen, without clamping', () => {
    const { timeScale, series } = mockChart([1000, 1180, 1360, 1540], { originX: -50, pxPerBar: 12 });
    const resolve = createTimeToXResolver(timeScale, series);
    expect(resolve(1000)).toBe(-50);
    expect(resolve(1180)).toBe(-38);
    expect(resolve(1540)).toBe(-14);
  });

  test('5-minute points land correctly on a 3-minute chart', () => {
    const base = 1765165500;
    const bars = [0, 180, 360, 540, 720, 900].map((d) => base + d);
    const { timeScale, series } = mockChart(bars, { originX: 50, pxPerBar: 15 });
    const resolve = createTimeToXResolver(timeScale, series);
    expect(resolve(base + 300)).toBeCloseTo(65 + (2 / 3) * 15, 6);
    expect(resolve(base + 600)).toBeCloseTo(95 + (1 / 3) * 15, 6);
    expect(resolve(base + 900)).toBe(125);
  });

  test('an overnight gap, panning and zooming never bend or flip points', () => {
    const day1Start = 1765099860;
    const day1Bars = [0, 180, 360].map((d) => day1Start + d);
    const day2Start = day1Start + 360 + 64080;
    const day2Bars = Array.from({ length: 50 }, (_, i) => day2Start + i * 180);
    const bars = [...day1Bars, ...day2Bars];
    const viewA = mockChart(bars, { originX: -120, pxPerBar: 12 });
    const viewB = mockChart(bars, { originX: 40, pxPerBar: 8 });
    const times = [day2Start + 300, day2Start + 900, day2Start + 4200];
    const xsA = times.map(createTimeToXResolver(viewA.timeScale, viewA.series));
    const xsB = times.map(createTimeToXResolver(viewB.timeScale, viewB.series));
    expect(xsA[0]).toBeLessThan(xsA[1]);
    expect(xsA[1]).toBeLessThan(xsA[2]);
    expect(xsB[0]).toBeLessThan(xsB[1]);
    expect(xsB[1]).toBeLessThan(xsB[2]);
    // The position counted in bars is the same in both views.
    times.forEach((_, i) => {
      expect((xsA[i] + 120) / 12).toBeCloseTo((xsB[i] - 40) / 8, 6);
    });
  });

  test('times before the first and after the last bar continue at the bar spacing', () => {
    const base = 1765165500;
    const { timeScale, series } = mockChart([0, 180, 360, 540].map((d) => base + d), { originX: 100, pxPerBar: 10 });
    const resolve = createTimeToXResolver(timeScale, series);
    expect(resolve(base - 360)).toBeCloseTo(80, 6);
    expect(resolve(base + 540 + 270)).toBeCloseTo(145, 6);
  });

  test('the bar interval ignores gaps', () => {
    expect(estimateBarStepSec([1000, 1180, 1360, 65440, 65620, 65800])).toBe(180);
  });

  test('empty and missing inputs are safe', () => {
    expect(extractSortedBarTimes(null)).toEqual([]);
    expect(extractSortedBarTimes({ data: () => [] })).toEqual([]);
    expect(getPxPerBar(null, [])).toBeNull();
    expect(createTimeToXResolver(null, null)(1000)).toBeNull();
  });
});
