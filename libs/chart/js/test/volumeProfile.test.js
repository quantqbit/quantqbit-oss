import { describe, expect, test } from 'vitest';
import {
  VolumeProfileAccumulator,
  computeDevelopingVolumeProfile,
  computeFixedRangeVolumeProfile,
  computeRollingVolumeProfile,
  computeSessionVolumeProfiles,
  computeVolumeProfile,
} from '../src/indicators/volumeProfile.js';

const utc = (...args) => Math.floor(Date.UTC(...args) / 1000);

describe('fractional-overlap volume profile', () => {
  test('conserves total volume exactly across partial bins and flat candles', () => {
    const candles = [
      { time: 60, open: 100, high: 100, low: 100, close: 100, volume: 25 }, // flat candle inside range
      { time: 120, open: 100.2, high: 103.7, low: 100.2, close: 103.0, volume: 123.45 },
      { time: 180, open: 103.0, high: 108.9, low: 102.3, close: 104.1, volume: 345.67 },
      { time: 240, open: 104.1, high: 110.0, low: 104.0, close: 109.5, volume: 89.12 },
    ];
    const profile = computeVolumeProfile(candles, { bins: 13, valueAreaPercent: 0.7 });
    const expectedTotal = candles.reduce((s, c) => s + c.volume, 0);
    const binSum = profile.bins.reduce((s, b) => s + b.totalVolume, 0);
    expect(binSum).toBeCloseTo(expectedTotal, 9);
    expect(profile.totalVolume).toBeCloseTo(expectedTotal, 9);
    expect(profile.val).toBeLessThanOrEqual(profile.poc);
    expect(profile.vah).toBeGreaterThanOrEqual(profile.poc);
  });

  test('allocates exact partial-bin overlap rather than uniform touched-bin splitting', () => {
    const candles = [
      { time: 60, open: 100, high: 110, low: 100, close: 110, volume: 0 }, // establishes [100, 110] range
      { time: 120, open: 100.5, high: 102.5, low: 100.5, close: 102.5, volume: 100 },
    ];
    // 10 bins of size 1: [100,101], [101,102], [102,103] -> overlaps are 0.5, 1.0, 0.5 out of 2.0
    const profile = computeVolumeProfile(candles, { bins: 10, distribution: 'fractional' });
    expect(profile.bins[0].totalVolume).toBeCloseTo(25, 9);
    expect(profile.bins[1].totalVolume).toBeCloseTo(50, 9);
    expect(profile.bins[2].totalVolume).toBeCloseTo(25, 9);
    expect(profile.bins[3].totalVolume).toBe(0);
  });

  test('tie-breaks equal-volume POC toward the profile midpoint', () => {
    const candles = [
      { time: 60, open: 100, high: 102, low: 100, close: 102, volume: 100 },
      { time: 120, open: 104, high: 106, low: 104, close: 106, volume: 100 },
      { time: 180, open: 108, high: 110, low: 108, close: 110, volume: 100 },
    ];
    const profile = computeVolumeProfile(candles, { bins: 5, distribution: 'fractional' });
    expect(profile.pocBin).toBe(2);
  });

  test('detects high-volume and low-volume nodes', () => {
    const candles = [
      { time: 60, open: 100, high: 101, low: 100, close: 101, volume: 200 },
      { time: 120, open: 101, high: 102, low: 101, close: 102, volume: 10 },
      { time: 180, open: 102, high: 103, low: 102, close: 103, volume: 250 },
      { time: 240, open: 103, high: 104, low: 103, close: 104, volume: 10 },
      { time: 300, open: 104, high: 105, low: 104, close: 105, volume: 180 },
    ];
    const profile = computeVolumeProfile(candles, { bins: 5, hvnThreshold: 1.3, lvnThreshold: 0.4 });
    expect(profile.hvns.length).toBeGreaterThanOrEqual(2);
    expect(profile.lvns.length).toBeGreaterThanOrEqual(2);
  });

  test('supports explicit external volumeSource without falling back to synthetic index volume', () => {
    const spotCandles = [
      { time: 60, open: 100, high: 102, low: 100, close: 101, volume: 999999 }, // synthetic spot volume must be ignored
      { time: 120, open: 101, high: 105, low: 101, close: 104, volume: 999999 },
      { time: 180, open: 104, high: 106, low: 103, close: 105, volume: 999999 },
    ];
    const futuresVolume = [
      { time: 60, volume: 10 },
      { time: 120, volume: 500 },
      // 180 intentionally missing -> must count as 0, not 999999
    ];
    const profile = computeVolumeProfile(spotCandles, {
      bins: 6,
      volumeSource: futuresVolume,
      sourceLabel: 'FUT',
    });
    expect(profile.sourceLabel).toBe('FUT');
    expect(profile.matchedBars).toBe(2);
    expect(profile.unmatchedBars).toBe(1);
    expect(profile.totalVolume).toBeCloseTo(510, 9);
  });

  test('incremental VolumeProfileAccumulator matches batch computeVolumeProfile exactly', () => {
    const candles = Array.from({ length: 40 }, (_, i) => ({
      time: 60 * (i + 1),
      open: 100 + Math.sin(i * 0.4) * 5,
      high: 102 + Math.sin(i * 0.4) * 5 + (i % 3) * 0.7,
      low: 98 + Math.sin(i * 0.4) * 5 - (i % 4) * 0.5,
      close: 100.5 + Math.sin(i * 0.4) * 5,
      volume: 100 + i * 7,
    }));
    const acc = new VolumeProfileAccumulator({ bins: 16, distribution: 'fractional', valueAreaStep: 'dual' });
    const developing = computeDevelopingVolumeProfile(candles, { bins: 16, distribution: 'fractional', valueAreaStep: 'dual' });

    for (let i = 0; i < candles.length; i += 1) {
      const inc = acc.push(candles[i]);
      const batch = computeVolumeProfile(candles.slice(0, i + 1), { bins: 16, distribution: 'fractional', valueAreaStep: 'dual' });
      if (i === 0) {
        expect(inc).toBeNull();
        expect(batch).toBeNull();
      } else {
        expect(inc.poc).toBeCloseTo(batch.poc, 9);
        expect(inc.vah).toBeCloseTo(batch.vah, 9);
        expect(inc.val).toBeCloseTo(batch.val, 9);
        expect(inc.totalVolume).toBeCloseTo(batch.totalVolume, 9);
      }
    }
    expect(developing.length).toBe(candles.length - 1);
  });

  test('fixed range and rolling profiles return deterministic bounds', () => {
    const candles = Array.from({ length: 30 }, (_, i) => ({
      time: 1000 + i * 60,
      open: 100 + i * 0.5,
      high: 102 + i * 0.5,
      low: 99 + i * 0.5,
      close: 101 + i * 0.5,
      volume: 50,
    }));
    const fixed = computeFixedRangeVolumeProfile(candles, { fromTime: 1300, toTime: 1900, bins: 8 });
    expect(fixed.barCount).toBe(11);
    expect(fixed.startTime).toBe(1300);
    expect(fixed.endTime).toBe(1900);
    expect(fixed.totalVolume).toBeCloseTo(550, 9);

    const rolling = computeRollingVolumeProfile(candles, { windowBars: 10, bins: 8 });
    expect(rolling.length).toBe(21);
    expect(rolling[0].index).toBe(9);
  });

  test('session profiles track naked POCs and mark mitigated ones', () => {
    const candles = [
      // Day 1 around 100 (POC ~100.5 -> will be revisited on Day 3? No, keep Day 1 far away)
      { time: utc(2026, 0, 5, 10, 0), open: 100, high: 101, low: 99, close: 100, volume: 500 },
      { time: utc(2026, 0, 5, 11, 0), open: 100, high: 102, low: 99, close: 101, volume: 50 },
      // Day 2 around 120 (POC ~120.5 -> revisited by Day 3)
      { time: utc(2026, 0, 6, 10, 0), open: 120, high: 121, low: 119, close: 120, volume: 500 },
      { time: utc(2026, 0, 6, 11, 0), open: 120, high: 122, low: 119, close: 121, volume: 50 },
      // Day 3 trades back down through 120, not 100
      { time: utc(2026, 0, 7, 10, 0), open: 125, high: 126, low: 119.5, close: 122, volume: 400 },
      { time: utc(2026, 0, 7, 11, 0), open: 122, high: 124, low: 121, close: 123, volume: 200 },
    ];
    const res = computeSessionVolumeProfiles(candles, { timeZone: 'UTC', bins: 10 });
    expect(res.sessions).toHaveLength(3);
    expect(res.sessions[0].nakedPOC).toBe(true);
    expect(res.sessions[1].nakedPOC).toBe(false);
    expect(res.sessions[1].mitigatedTime).toBe(utc(2026, 0, 7, 10, 0));
    expect(res.sessions[2].nakedPOC).toBe(true);
    expect(res.nakedPOCs.map((n) => n.date)).toEqual(['2026-01-05', '2026-01-07']);
  });
});
