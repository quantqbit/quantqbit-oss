import { describe, expect, test } from 'vitest';
import { RenkoBuilder, mapSourceTimeToRenkoTime, toRenko } from '../src/indicators/renko.js';

describe('causal Renko builder', () => {
  test('forms continuation bricks and obeys explicit 2-brick reversal semantics', () => {
    const candles = [
      { time: 60, open: 100, high: 100, low: 100, close: 100, volume: 10 },
      { time: 120, open: 100, high: 112, low: 100, close: 112, volume: 20 }, // +12 -> 2 up bricks (100->105, 105->110)
      { time: 180, open: 112, high: 112, low: 102, close: 102, volume: 30 }, // down 8 from 110 -> <2*5=10 reversal! NO brick
      { time: 240, open: 102, high: 103, low: 98, close: 99, volume: 40 },   // down 11 from 110 -> reverses! Opens 105->100
    ];
    const res = toRenko(candles, { boxSize: 5, reversalBricks: 2, wicks: true });
    expect(res.bricks).toHaveLength(3);
    expect(res.bricks[0]).toMatchObject({ open: 100, close: 105, direction: 1 });
    expect(res.bricks[1]).toMatchObject({ open: 105, close: 110, direction: 1 });
    expect(res.bricks[2]).toMatchObject({ open: 105, close: 100, direction: -1 });
    // Strictly ascending timestamps even when multiple bricks spawn on bar 120
    expect(res.bricks[1].time).toBeGreaterThan(res.bricks[0].time);
    expect(res.bricks[1].isSyntheticTime).toBe(true);
    expect(res.bricks[1].sourceEndTime).toBe(120);
    expect(res.sourceToBricks[1]).toEqual([0, 1]);
    expect(res.brickToSource[2].sourceEndTime).toBe(240);
    expect(mapSourceTimeToRenkoTime(120, res)).toBe(res.bricks[0].time);
  });

  test('batch toRenko matches incremental RenkoBuilder 1:1', () => {
    const candles = Array.from({ length: 40 }, (_, i) => ({
      time: 1000 + i * 60,
      open: 100 + Math.sin(i * 0.45) * 18,
      high: 102 + Math.sin(i * 0.45) * 18,
      low: 98 + Math.sin(i * 0.45) * 18,
      close: 100 + Math.sin(i * 0.45) * 18,
      volume: 100,
    }));
    const batch = toRenko(candles, { boxSize: 4, reversalBricks: 2 });
    const builder = new RenkoBuilder({ boxSize: 4, reversalBricks: 2 });
    candles.forEach((c) => builder.push(c));
    expect(builder.result()).toEqual(batch);
  });

  test('handles empty input, flat candles and ATR box size', () => {
    expect(toRenko([], { boxSize: 2 }).bricks).toEqual([]);
    const flat = Array.from({ length: 10 }, (_, i) => ({
      time: 60 * (i + 1), open: 100, high: 100, low: 100, close: 100, volume: 0,
    }));
    expect(toRenko(flat, { boxSize: 'atr' }).bricks).toEqual([]);
  });

  test('P0.2 regression: default causal ATR freezes seed after warmup and never repaints historical bricks', () => {
    // Exact 28-candle reproduction from independent review
    const candles = Array.from({ length: 28 }, (_, i) => ({
      time: i + 1,
      open: 100 + i,
      close: 101 + i,
      low: 100 + i,
      high: 101 + i + (i >= 14 ? 5 : 0),
      volume: 100,
    }));

    // Before warmup completes (13 bars < default 14): not ready, zero bricks emitted
    const preWarmup = toRenko(candles.slice(0, 13));
    expect(preWarmup.causal).toBe(true);
    expect(preWarmup.isRetrospective).toBe(false);
    expect(preWarmup.isReady).toBe(false);
    expect(preWarmup.boxSize).toBeNull();
    expect(preWarmup.bricks).toEqual([]);

    // At warmup completion (14 bars): seed frozen at 1.000, zero pre-seed bricks
    const at14 = toRenko(candles.slice(0, 14));
    expect(at14.isReady).toBe(true);
    expect(at14.boxSize).toBeCloseTo(1.0, 6);
    expect(at14.seedBarIndex).toBe(13);
    expect(at14.bricks).toEqual([]);

    // At 28 bars: frozen seed stays 1.000 and NO historical bricks disappear
    const at28 = toRenko(candles);
    expect(at28.boxSize).toBeCloseTo(1.0, 6);
    expect(at28.seedBarIndex).toBe(13);
    expect(at28.bricks.length).toBe(14);
    expect(at28.bricks.every((b) => b.sourceEndIndex >= 14)).toBe(true);

    // Prefix invariance & batch == incremental parity at every single bar 1..28
    const stream = new RenkoBuilder();
    for (let k = 1; k <= candles.length; k += 1) {
      stream.push(candles[k - 1]);
      const batchK = toRenko(candles.slice(0, k));
      expect(stream.result()).toEqual(batchK);
      expect(at28.bricks.slice(0, batchK.bricks.length)).toEqual(batchK.bricks);
    }
  });

  test('P0.2: retrospective atr_full is explicitly flagged non-causal and rejected by RenkoBuilder', () => {
    const candles = Array.from({ length: 28 }, (_, i) => ({
      time: i + 1,
      open: 100 + i,
      close: 101 + i,
      low: 100 + i,
      high: 101 + i + (i >= 14 ? 5 : 0),
      volume: 100,
    }));
    const retro = toRenko(candles, { boxSize: { mode: 'atr_full', period: 14 } });
    expect(retro.mode).toBe('atr_full');
    expect(retro.causal).toBe(false);
    expect(retro.isRetrospective).toBe(true);
    expect(retro.boxSize).toBeGreaterThan(2.0);
    expect(() => new RenkoBuilder({ boxSize: 'atr_full' })).toThrow(/retrospective/i);
  });
});
