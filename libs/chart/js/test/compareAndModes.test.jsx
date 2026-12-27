import { act, createRef } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

vi.mock('lightweight-charts', async () => import('./fakeCharts.js'));

import { Chart, alignComparisonSeries, formatPercent, normalizeSeriesToPercent } from '../src/index.js';
import { reset, state } from './fakeCharts.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const bars = [
  { time: 60, open: 100, high: 102, low: 99, close: 100, volume: 10 },
  { time: 120, open: 100, high: 106, low: 100, close: 105, volume: 20 },
  { time: 180, open: 105, high: 112, low: 104, close: 110, volume: 30 },
  { time: 240, open: 110, high: 111, low: 102, close: 104, volume: 40 },
];

describe('synchronized percentage comparison', () => {
  test('aligns differing sessions with whitespace and normalizes to common anchor', () => {
    const symA = [
      { time: 100, close: 200 },
      { time: 200, close: 210 },
      { time: 300, close: 220 },
    ];
    const symB = [
      { time: 100, close: 50 },
      // missing bar at 200
      { time: 300, close: 60 },
      { time: 400, close: 65 },
    ];
    const aligned = alignComparisonSeries({ A: symA, B: symB }, { anchorPolicy: 'common', missingMode: 'whitespace' });
    expect(aligned.anchorTime).toBe(100);
    expect(aligned.timeline).toEqual([100, 200, 300, 400]);
    expect(aligned.series.A[1].value).toBeCloseTo(5, 6);
    expect(aligned.series.B[1]).toEqual({ time: 200 }); // whitespace, no fake flat tick
    expect(aligned.series.B[2].value).toBeCloseTo(20, 6);
    expect(aligned.series.B[3].value).toBeCloseTo(30, 6);

    const carried = alignComparisonSeries({ A: symA, B: symB }, { anchorPolicy: 'common', missingMode: 'carry_forward' });
    expect(carried.series.B[1].value).toBeCloseTo(0, 6);
    expect(formatPercent(2.345)).toBe('+2.35%');
    expect(formatPercent(-1.2)).toBe('-1.20%');

    const single = normalizeSeriesToPercent(symA, 200);
    expect(single.basePrice).toBe(210);
    expect(single.data[1].value).toBeCloseTo(0, 6);
  });

  test('P1: handles unequal trading calendars (holiday gaps, different open/close hours and 24/7 overlay)', () => {
    // Market A: Mon, Wed (Tue holiday), Thu
    const marketA = [
      { time: 1000, close: 100 },
      { time: 3000, close: 110 },
      { time: 4000, close: 120 },
    ];
    // Market B: starts earlier (500), trades on Tue (2000), closes later (5000), misses Thu (4000)
    const marketB = [
      { time: 500, close: 40 },
      { time: 1000, close: 50 },
      { time: 2000, close: 55 },
      { time: 3000, close: 60 },
      { time: 5000, close: 75 },
    ];

    const aligned = alignComparisonSeries(
      { A: marketA, B: marketB },
      { anchorPolicy: 'common', missingMode: 'whitespace' },
    );
    // Common anchor is 1000 (first timestamp present in all series)
    expect(aligned.anchorTime).toBe(1000);
    expect(aligned.timeline).toEqual([500, 1000, 2000, 3000, 4000, 5000]);

    // At t=500: A is whitespace, B is -20% relative to its t=1000 close (50)
    expect(aligned.series.A[0]).toEqual({ time: 500 });
    expect(aligned.series.B[0].value).toBeCloseTo(-20, 6);

    // At common anchor t=1000: both are exactly 0%
    expect(aligned.series.A[1].value).toBeCloseTo(0, 6);
    expect(aligned.series.B[1].value).toBeCloseTo(0, 6);

    // On A's holiday t=2000: A stays whitespace, B is +10%
    expect(aligned.series.A[2]).toEqual({ time: 2000 });
    expect(aligned.series.B[2].value).toBeCloseTo(10, 6);

    // At t=3000: A is +10%, B is +20%
    expect(aligned.series.A[3].value).toBeCloseTo(10, 6);
    expect(aligned.series.B[3].value).toBeCloseTo(20, 6);

    // At t=4000: A is +20%, B is whitespace; at t=5000: A is whitespace, B is +50%
    expect(aligned.series.A[4].value).toBeCloseTo(20, 6);
    expect(aligned.series.B[4]).toEqual({ time: 4000 });
    expect(aligned.series.A[5]).toEqual({ time: 5000 });
    expect(aligned.series.B[5].value).toBeCloseTo(50, 6);
  });
});

describe('additional chart modes', () => {
  let host;
  let root;

  beforeEach(() => {
    reset();
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  test('renders baseline, area, bars, hollow_candlestick, renko and multi-series percent comparison', () => {
    const ref = createRef();
    act(() => { root.render(<Chart ref={ref} data={bars} chartType="baseline" baselineValue={102} />); });
    expect(state.charts[state.charts.length - 1].series[0].type).toBe('Baseline');

    act(() => { root.render(<Chart ref={ref} data={bars} chartType="area" />); });
    expect(state.charts[state.charts.length - 1].series[0].type).toBe('Area');

    act(() => { root.render(<Chart ref={ref} data={bars} chartType="bars" />); });
    expect(state.charts[state.charts.length - 1].series[0].type).toBe('Bar');

    act(() => { root.render(<Chart ref={ref} data={bars} chartType="hollow_candlestick" />); });
    const hollowSeries = state.charts[state.charts.length - 1].series[0];
    expect(hollowSeries.type).toBe('Candlestick');
    expect(hollowSeries.options.upColor).toBe('transparent');

    act(() => { root.render(<Chart ref={ref} data={bars} chartType="renko" renkoOptions={{ boxSize: 4, reversalBricks: 2 }} />); });
    const renkoSeries = state.charts[state.charts.length - 1].series[0];
    expect(renkoSeries.type).toBe('Candlestick');
    expect(renkoSeries.points.length).toBeGreaterThanOrEqual(2);

    const peerSeries = {
      peer: {
        type: 'candlestick',
        data: [
          { time: 60, open: 200, high: 202, low: 199, close: 200 },
          // missing bar at 120 to verify whitespace sync
          { time: 180, open: 220, high: 245, low: 215, close: 240 },
          { time: 240, open: 240, high: 250, low: 235, close: 250 },
        ],
      },
    };
    act(() => {
      root.render(<Chart ref={ref} data={bars} series={peerSeries} comparisonMode="percent" comparisonAnchor={60} />);
    });
    const lastChart = state.charts[state.charts.length - 1];
    expect(lastChart.series).toHaveLength(2);
    const mainPct = lastChart.series[0];
    const peerPct = lastChart.series[1];
    expect(mainPct.type).toBe('Line');
    expect(peerPct.type).toBe('Line');
    expect(mainPct.points[2].value).toBeCloseTo(10, 6);
    expect(peerPct.points[1]).toEqual({ time: 120 });
    expect(peerPct.points[2].value).toBeCloseTo(20, 6);
  });
});
