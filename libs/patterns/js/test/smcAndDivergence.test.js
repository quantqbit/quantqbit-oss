import { describe, expect, test } from 'vitest';
import { divergencesToShapes, patternsToShapes, regressionToShapes, smcToShapes } from '../src/index.js';

const candles = Array.from({ length: 20 }, (_, i) => ({
  time: 1000 + i * 60,
  open: 100,
  high: 110,
  low: 90,
  close: 105,
}));

describe('SMC, regression and divergence overlay converters', () => {
  test('smcToShapes renders order blocks, FVGs, sweeps and optional dealing range', () => {
    const smc = {
      order_blocks: [
        {
          id: 'ob1',
          direction: 'bullish',
          status: 'tested',
          mitigation_pct: 0.25,
          geometry: { kind: 'zone', unit: 'time', box: [[1060, 102], [1600, 98]], midline: [[1060, 100], [1600, 100]] },
        },
        {
          id: 'ob2',
          direction: 'bearish',
          status: 'invalidated',
          mitigation_pct: 1,
          geometry: { kind: 'zone', unit: 'time', box: [[1060, 112], [1600, 108]] },
        },
      ],
      fair_value_gaps: [
        {
          id: 'fvg1',
          direction: 'bullish',
          status: 'open',
          geometry: { kind: 'zone', unit: 'time', box: [[1120, 106], [1720, 103]] },
        },
      ],
      liquidity_sweeps: [
        {
          id: 'sw1',
          direction: 'bearish',
          geometry: { kind: 'zone', unit: 'time', box: [[1000, 115], [1660, 110]], midline: [[1000, 110], [1660, 110]] },
        },
      ],
      dealing_range: {
        zone_state: 'premium',
        geometry: { kind: 'zone', unit: 'time', box: [[1000, 115], [2140, 95]], midline: [[1000, 105], [2140, 105]] },
      },
    };
    const defaultShapes = smcToShapes(smc);
    expect(defaultShapes).toHaveLength(3); // invalidated OB and dealing range excluded by default
    expect(defaultShapes[0].kind).toBe('zone');
    expect(defaultShapes[0].extraLines).toHaveLength(1);
    expect(defaultShapes[0].label).toContain('25%');

    const withAll = smcToShapes(smc, { showDealingRange: true, includeInvalidated: true });
    expect(withAll).toHaveLength(5);
  });

  test('regressionToShapes renders channel geometry including dashed midline', () => {
    const channels = [
      {
        name: 'linear_regression_channel',
        signal: 'bullish',
        r_squared: 0.9123,
        start_index: 0,
        end_index: 15,
        geometry: {
          kind: 'channel',
          unit: 'time',
          upper: [[1000, 105], [1900, 125]],
          lower: [[1000, 95], [1900, 115]],
          midline: [[1000, 100], [1900, 120]],
        },
      },
    ];
    const shapes = regressionToShapes(channels);
    expect(shapes).toHaveLength(1);
    expect(shapes[0].kind).toBe('channel');
    expect(shapes[0].extraLines).toHaveLength(1);
    expect(shapes[0].extraLines[0].dashed).toBe(true);
    expect(shapes[0].label).toBe('Reg R²=0.91');
  });

  test('divergencesToShapes renders connector lines and supports bar-index fallback', () => {
    const divs = [
      {
        indicator: 'rsi',
        divergence_type: 'regular',
        direction: 'bullish',
        geometry: { kind: 'line', unit: 'index', points: [[2, 95], [10, 92]] },
      },
      {
        indicator: 'macd',
        divergence_type: 'hidden',
        direction: 'bearish',
        invalidated_index: 15,
        geometry: { kind: 'line', unit: 'time', points: [[1120, 108], [1600, 106]] },
      },
    ];
    const all = divergencesToShapes(divs, { candles });
    expect(all).toHaveLength(2);
    expect(all[0].label).toBe('RSI R-Bull');
    expect(all[0].points[0].time).toBe(candles[2].time);
    expect(all[1].dashed).toBe(true);

    const active = divergencesToShapes(divs, { candles, includeInvalidated: false });
    expect(active).toHaveLength(1);
  });

  test('patternsToShapes handles zone and line geometry kinds directly', () => {
    const zoneShape = patternsToShapes([
      {
        name: 'custom_zone',
        signal: 'bullish',
        start_index: 0,
        end_index: 10,
        geometry: { kind: 'zone', unit: 'time', box: [[1000, 110], [1600, 100]] },
      },
    ]);
    expect(zoneShape).toHaveLength(1);
    expect(zoneShape[0].kind).toBe('zone');
  });
});

