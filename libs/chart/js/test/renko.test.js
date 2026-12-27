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
});

