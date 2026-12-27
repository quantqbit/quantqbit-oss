import { createClock, parseSession } from '../time/clock.js';
import { lowerBoundByTime } from '../series/ascending.js';

const DEFAULT_OPTIONS = {
  bins: 24,
  valueAreaPercent: 0.7,
  distribution: 'fractional', // 'fractional' | 'uniform'
  valueAreaStep: 'dual',      // 'dual' | 'single'
  hvnThreshold: 1.5,
  lvnThreshold: 0.5,
  volumeSource: null,         // Array<{ time, volume }> | ((candle, index) => number) | null
  sourceLabel: null,
};

function normalizeOptions(binsOrOptions, valueAreaPercent) {
  if (binsOrOptions && typeof binsOrOptions === 'object') {
    return {
      ...DEFAULT_OPTIONS,
      ...binsOrOptions,
      bins: binsOrOptions.bins ?? DEFAULT_OPTIONS.bins,
      valueAreaPercent: binsOrOptions.valueAreaPercent ?? DEFAULT_OPTIONS.valueAreaPercent,
    };
  }
  return {
    ...DEFAULT_OPTIONS,
    bins: binsOrOptions ?? DEFAULT_OPTIONS.bins,
    valueAreaPercent: valueAreaPercent ?? DEFAULT_OPTIONS.valueAreaPercent,
  };
}

function buildVolumeSourceResolver(volumeSource) {
  if (typeof volumeSource === 'function') {
    return (candle, index) => {
      const raw = volumeSource(candle, index);
      const n = Number(raw);
      return Number.isFinite(n) && n >= 0 ? { value: n, matched: true } : { value: 0, matched: false };
    };
  }
  if (Array.isArray(volumeSource)) {
    const byTime = new Map();
    for (let i = 0; i < volumeSource.length; i += 1) {
      const entry = volumeSource[i];
      if (!entry || !Number.isFinite(entry.time)) continue;
      const v = Number(entry.volume ?? entry.value);
      byTime.set(entry.time, Number.isFinite(v) && v >= 0 ? v : 0);
    }
    // Never fall back to synthetic candle volume when an explicit external volumeSource is supplied
    return (candle) => {
      if (byTime.has(candle.time)) return { value: byTime.get(candle.time), matched: true };
      return { value: 0, matched: false };
    };
  }
  return (candle) => {
    const n = Number(candle.volume);
    return Number.isFinite(n) && n > 0 ? { value: n, matched: true } : { value: 0, matched: false };
  };
}

function clampBin(idx, numBins) {
  if (idx < 0) return 0;
  if (idx >= numBins) return numBins - 1;
  return idx;
}

function finalizeBins(slices, priceLow, priceHigh, binSize, numBins, opts, meta) {
  // POC with tie-breaking toward the profile midpoint
  const midBin = (numBins - 1) / 2;
  let pocBin = 0;
  let maxVolume = slices[0].totalVolume;
  let totalVolume = slices[0].totalVolume;
  for (let i = 1; i < numBins; i += 1) {
    const v = slices[i].totalVolume;
    totalVolume += v;
    if (v > maxVolume || (v === maxVolume && Math.abs(i - midBin) < Math.abs(pocBin - midBin))) {
      maxVolume = v;
      pocBin = i;
    }
  }

  const targetVolume = totalVolume * Math.max(0, Math.min(1, opts.valueAreaPercent));
  let vahBin = pocBin;
  let valBin = pocBin;
  let valueAreaVolume = slices[pocBin].totalVolume;

  if (opts.valueAreaStep === 'single') {
    while (valueAreaVolume < targetVolume && (vahBin < numBins - 1 || valBin > 0)) {
      const upVol = vahBin < numBins - 1 ? slices[vahBin + 1].totalVolume : -1;
      const dnVol = valBin > 0 ? slices[valBin - 1].totalVolume : -1;
      if (upVol >= dnVol && vahBin < numBins - 1) {
        vahBin += 1;
        valueAreaVolume += upVol;
      } else if (valBin > 0) {
        valBin -= 1;
        valueAreaVolume += dnVol;
      } else {
        vahBin += 1;
        valueAreaVolume += upVol;
      }
    }
  } else {
    // Dual-bin adjacent POC Value Area expansion
    while (valueAreaVolume < targetVolume && (vahBin < numBins - 1 || valBin > 0)) {
      const hasUp1 = vahBin + 1 < numBins;
      const hasUp2 = vahBin + 2 < numBins;
      const hasDn1 = valBin - 1 >= 0;
      const hasDn2 = valBin - 2 >= 0;

      const up1 = hasUp1 ? slices[vahBin + 1].totalVolume : 0;
      const up2 = hasUp2 ? slices[vahBin + 2].totalVolume : 0;
      const dn1 = hasDn1 ? slices[valBin - 1].totalVolume : 0;
      const dn2 = hasDn2 ? slices[valBin - 2].totalVolume : 0;

      const upSum = hasUp1 ? up1 + up2 : -1;
      const dnSum = hasDn1 ? dn1 + dn2 : -1;

      if (upSum >= dnSum && hasUp1) {
        vahBin += 1;
        valueAreaVolume += up1;
        if (hasUp2 && valueAreaVolume < targetVolume) {
          vahBin += 1;
          valueAreaVolume += up2;
        }
      } else if (hasDn1) {
        valBin -= 1;
        valueAreaVolume += dn1;
        if (hasDn2 && valueAreaVolume < targetVolume) {
          valBin -= 1;
          valueAreaVolume += dn2;
        }
      } else {
        break;
      }
    }
  }

  // HVN / LVN classification across active bins
  let activeCount = 0;
  let firstActive = -1;
  let lastActive = -1;
  for (let i = 0; i < numBins; i += 1) {
    if (slices[i].totalVolume > 0) {
      activeCount += 1;
      if (firstActive === -1) firstActive = i;
      lastActive = i;
    }
  }
  const meanActive = activeCount > 0 ? totalVolume / activeCount : 0;
  const hvns = [];
  const lvns = [];

  for (let i = 0; i < numBins; i += 1) {
    const s = slices[i];
    const v = s.totalVolume;
    s.inValueArea = i >= valBin && i <= vahBin;
    s.isPOC = i === pocBin;
    const left = i > 0 ? slices[i - 1].totalVolume : 0;
    const right = i < numBins - 1 ? slices[i + 1].totalVolume : 0;

    const isPeak = v > 0 && v >= left && v >= right && (v > left || v > right);
    const isHVN = meanActive > 0 && isPeak && v >= meanActive * opts.hvnThreshold;

    const isInterior = firstActive >= 0 && i > firstActive && i < lastActive;
    const isTrough = isInterior && v > 0 && v <= left && v <= right && (v < left || v < right);
    const isLVN = meanActive > 0 && isTrough && v <= meanActive * opts.lvnThreshold;

    s.isHVN = isHVN;
    s.isLVN = isLVN;

    const binLo = priceLow + i * binSize;
    const binHi = i === numBins - 1 ? priceHigh : binLo + binSize;
    if (isHVN) {
      hvns.push({
        bin: i,
        price: binLo + binSize * 0.5,
        priceLow: binLo,
        priceHigh: binHi,
        totalVolume: v,
        ratioToMean: v / meanActive,
      });
    }
    if (isLVN) {
      lvns.push({
        bin: i,
        price: binLo + binSize * 0.5,
        priceLow: binLo,
        priceHigh: binHi,
        totalVolume: v,
        ratioToMean: v / meanActive,
      });
    }
  }

  return {
    bins: slices,
    vah: priceLow + (vahBin + 1) * binSize,
    val: priceLow + valBin * binSize,
    poc: priceLow + (pocBin + 0.5) * binSize,
    maxVolume,
    totalVolume,
    priceLow,
    priceHigh,
    binSize,
    pocBin,
    vahBin,
    valBin,
    hvns,
    lvns,
    distribution: opts.distribution,
    valueAreaStep: opts.valueAreaStep,
    sourceLabel: meta.sourceLabel,
    matchedBars: meta.matchedBars,
    unmatchedBars: meta.unmatchedBars,
  };
}

function addBarToSlices(slices, cLow, cHigh, volume, isBuy, priceLow, priceHigh, binSize, numBins, distribution) {
  if (!(volume > 0)) return;
  const cRange = cHigh - cLow;
  const lowBin = clampBin(Math.floor((cLow - priceLow) / binSize), numBins);
  const highBin = clampBin(Math.floor((cHigh - priceLow) / binSize), numBins);

  if (cRange <= 0 || lowBin === highBin) {
    const target = slices[lowBin];
    if (isBuy) target.buyVolume += volume;
    else target.sellVolume += volume;
    target.totalVolume += volume;
    return;
  }

  if (distribution === 'uniform') {
    const touched = Math.max(1, highBin - lowBin + 1);
    const share = volume / touched;
    for (let i = lowBin; i <= highBin; i += 1) {
      const target = slices[i];
      if (isBuy) target.buyVolume += share;
      else target.sellVolume += share;
      target.totalVolume += share;
    }
    return;
  }

  // Exact fractional-overlap allocation preserving sum(binVolume) === volume
  for (let i = lowBin; i <= highBin; i += 1) {
    const binLo = priceLow + i * binSize;
    const binHi = i === numBins - 1 ? priceHigh : binLo + binSize;
    const overlap = Math.max(0, Math.min(cHigh, binHi) - Math.max(cLow, binLo));
    if (overlap <= 0) continue;
    const share = volume * (overlap / cRange);
    const target = slices[i];
    if (isBuy) target.buyVolume += share;
    else target.sellVolume += share;
    target.totalVolume += share;
  }
}

/**
 * Volume profile of a run of candles: how much volume traded at each price.
 *
 * Positional form (backwards-compatible):
 *   computeVolumeProfile(candles, bins = 24, valueAreaPercent = 0.7)
 *
 * Options form:
 *   computeVolumeProfile(candles, {
 *     bins, valueAreaPercent, distribution: 'fractional' | 'uniform',
 *     valueAreaStep: 'dual' | 'single', hvnThreshold, lvnThreshold,
 *     volumeSource, sourceLabel,
 *   })
 */
export function computeVolumeProfile(candles, binsOrOptions = 24, valueAreaPercent = 0.7) {
  const opts = normalizeOptions(binsOrOptions, valueAreaPercent);
  const numBins = Math.floor(opts.bins);
  if (!Array.isArray(candles) || candles.length < 2 || !(numBins >= 1)) return null;

  let priceHigh = -Infinity;
  let priceLow = Infinity;
  for (let i = 0; i < candles.length; i += 1) {
    const c = candles[i];
    if (!c) continue;
    const hi = Number(c.high);
    const lo = Number(c.low);
    if (!Number.isFinite(hi) || !Number.isFinite(lo)) continue;
    const barLo = Math.min(lo, hi);
    const barHi = Math.max(lo, hi);
    if (barHi > priceHigh) priceHigh = barHi;
    if (barLo < priceLow) priceLow = barLo;
  }
  const priceRange = priceHigh - priceLow;
  if (!(priceRange > 0)) return null;

  const binSize = priceRange / numBins;
  const slices = Array.from({ length: numBins }, () => ({ buyVolume: 0, sellVolume: 0, totalVolume: 0 }));
  const resolveVol = buildVolumeSourceResolver(opts.volumeSource);
  let matchedBars = 0;
  let unmatchedBars = 0;

  for (let i = 0; i < candles.length; i += 1) {
    const c = candles[i];
    if (!c) continue;
    const hi = Number(c.high);
    const lo = Number(c.low);
    if (!Number.isFinite(hi) || !Number.isFinite(lo)) continue;
    const barLo = Math.min(lo, hi);
    const barHi = Math.max(lo, hi);
    const { value: volume, matched } = resolveVol(c, i);
    if (matched) matchedBars += 1;
    else unmatchedBars += 1;
    const isBuy = Number(c.close) >= Number(c.open);
    addBarToSlices(slices, barLo, barHi, volume, isBuy, priceLow, priceHigh, binSize, numBins, opts.distribution);
  }

  return finalizeBins(slices, priceLow, priceHigh, binSize, numBins, opts, {
    sourceLabel: opts.sourceLabel,
    matchedBars,
    unmatchedBars,
  });
}

/**
 * Incremental causal Volume Profile accumulator.
 * Maintains exact parity with computeVolumeProfile(): updates bins in-place while
 * price stays inside the current [priceLow, priceHigh] bounds, and re-bins cleanly
 * from compact stored tuples only when a bar expands the range.
 */
export class VolumeProfileAccumulator {
  constructor(options = {}) {
    this._opts = normalizeOptions(options);
    this._numBins = Math.max(1, Math.floor(this._opts.bins));
    this._resolveVol = buildVolumeSourceResolver(this._opts.volumeSource);
    this._bars = [];
    this._priceLow = Infinity;
    this._priceHigh = -Infinity;
    this._slices = null;
    this._matchedBars = 0;
    this._unmatchedBars = 0;
  }

  push(candle) {
    if (!candle) return null;
    const hi = Number(candle.high);
    const lo = Number(candle.low);
    if (!Number.isFinite(hi) || !Number.isFinite(lo)) return this.profile();
    const barLo = Math.min(lo, hi);
    const barHi = Math.max(lo, hi);
    const idx = this._bars.length;
    const { value: vol, matched } = this._resolveVol(candle, idx);
    if (matched) this._matchedBars += 1;
    else this._unmatchedBars += 1;
    const isBuy = Number(candle.close) >= Number(candle.open);
    this._bars.push({ low: barLo, high: barHi, volume: vol, isBuy, time: candle.time });

    const rangeExpanded = barLo < this._priceLow || barHi > this._priceHigh;
    if (barLo < this._priceLow) this._priceLow = barLo;
    if (barHi > this._priceHigh) this._priceHigh = barHi;

    const range = this._priceHigh - this._priceLow;
    if (!(range > 0)) return null;

    if (rangeExpanded || !this._slices) {
      this._rebuildSlices();
    } else {
      const binSize = range / this._numBins;
      addBarToSlices(
        this._slices,
        barLo,
        barHi,
        vol,
        isBuy,
        this._priceLow,
        this._priceHigh,
        binSize,
        this._numBins,
        this._opts.distribution,
      );
    }
    return this.profile();
  }

  _rebuildSlices() {
    const range = this._priceHigh - this._priceLow;
    const numBins = this._numBins;
    const binSize = range / numBins;
    const slices = Array.from({ length: numBins }, () => ({ buyVolume: 0, sellVolume: 0, totalVolume: 0 }));
    for (let i = 0; i < this._bars.length; i += 1) {
      const b = this._bars[i];
      addBarToSlices(
        slices,
        b.low,
        b.high,
        b.volume,
        b.isBuy,
        this._priceLow,
        this._priceHigh,
        binSize,
        numBins,
        this._opts.distribution,
      );
    }
    this._slices = slices;
  }

  profile() {
    if (this._bars.length < 2 || !this._slices) return null;
    const range = this._priceHigh - this._priceLow;
    if (!(range > 0)) return null;
    // Clone slice objects so callers mutating nothing or holding snapshots stay isolated
    const copy = this._slices.map((s) => ({ buyVolume: s.buyVolume, sellVolume: s.sellVolume, totalVolume: s.totalVolume }));
    return finalizeBins(copy, this._priceLow, this._priceHigh, range / this._numBins, this._numBins, this._opts, {
      sourceLabel: this._opts.sourceLabel,
      matchedBars: this._matchedBars,
      unmatchedBars: this._unmatchedBars,
    });
  }
}

/**
 * Fixed-range volume profile over [fromTime, toTime] (inclusive, Unix seconds).
 */
export function computeFixedRangeVolumeProfile(candles, options = {}) {
  if (!Array.isArray(candles) || candles.length === 0) return null;
  const fromTime = Number(options.fromTime ?? options.from);
  const toTime = Number(options.toTime ?? options.to);
  if (!Number.isFinite(fromTime) || !Number.isFinite(toTime)) return null;
  const lo = Math.min(fromTime, toTime);
  const hi = Math.max(fromTime, toTime);
  const startIdx = lowerBoundByTime(candles, lo);
  const endIdx = lowerBoundByTime(candles, hi + 1);
  if (endIdx - startIdx < 2) return null;
  const slice = candles.slice(startIdx, endIdx);
  const profile = computeVolumeProfile(slice, options);
  if (!profile) return null;
  return {
    ...profile,
    startTime: slice[0].time,
    endTime: slice[slice.length - 1].time,
    barCount: slice.length,
  };
}

/**
 * Causal developing POC, VAH and VAL computed bar-by-bar from the start of the slice.
 */
export function computeDevelopingVolumeProfile(candles, options = {}) {
  if (!Array.isArray(candles) || candles.length === 0) return [];
  const acc = new VolumeProfileAccumulator(options);
  const out = [];
  for (let i = 0; i < candles.length; i += 1) {
    const profile = acc.push(candles[i]);
    if (!profile) continue;
    out.push({
      time: candles[i].time,
      index: i,
      poc: profile.poc,
      vah: profile.vah,
      val: profile.val,
      totalVolume: profile.totalVolume,
    });
  }
  return out;
}

/**
 * Causal rolling-window volume profile summaries (deterministic, viewport-independent).
 */
export function computeRollingVolumeProfile(candles, options = {}) {
  if (!Array.isArray(candles) || candles.length < 2) return [];
  const windowBars = Math.max(2, Math.floor(options.windowBars ?? 55));
  const minBars = Math.max(2, Math.min(windowBars, Math.floor(options.minBars ?? windowBars)));
  const out = [];
  for (let i = minBars - 1; i < candles.length; i += 1) {
    const start = Math.max(0, i - windowBars + 1);
    const profile = computeVolumeProfile(candles.slice(start, i + 1), options);
    if (!profile) continue;
    out.push({
      time: candles[i].time,
      index: i,
      poc: profile.poc,
      vah: profile.vah,
      val: profile.val,
      totalVolume: profile.totalVolume,
    });
  }
  return out;
}

/**
 * Session-grouped volume profiles with historical Naked POC tracking.
 * A session's POC remains "naked" until a later session trades across its price.
 */
export function computeSessionVolumeProfiles(candles, options = {}) {
  if (!Array.isArray(candles) || candles.length === 0) return { sessions: [], nakedPOCs: [] };
  const clock = createClock(options.timeZone || 'UTC');
  const session = parseSession(options.session || null);
  const groups = new Map();

  const resolveVol = buildVolumeSourceResolver(options.volumeSource);
  for (let i = 0; i < candles.length; i += 1) {
    const c = candles[i];
    if (!c || !Number.isFinite(c.time)) continue;
    if (session) {
      const parts = clock.parts(c.time);
      const secOfDay = parts.hour * 3600 + parts.minute * 60 + parts.second;
      if (secOfDay < session.openSeconds || secOfDay > session.closeSeconds) continue;
    }
    const date = clock.dateString(c.time);
    let bucket = groups.get(date);
    if (!bucket) {
      bucket = [];
      groups.set(date, bucket);
    }
    // Pre-attach resolved external volume on a shallow copy so session slicing uses identical volume
    if (options.volumeSource != null) {
      const { value } = resolveVol(c, i);
      bucket.push({ ...c, volume: value });
    } else {
      bucket.push(c);
    }
  }

  const profileOpts = { ...options, volumeSource: null };
  const sessions = [];
  const sortedDates = Array.from(groups.keys()).sort();

  for (let s = 0; s < sortedDates.length; s += 1) {
    const date = sortedDates[s];
    const bars = groups.get(date);
    if (bars.length < 2) continue;
    const profile = computeVolumeProfile(bars, profileOpts);
    if (!profile) continue;
    sessions.push({
      date,
      startTime: bars[0].time,
      endTime: bars[bars.length - 1].time,
      barCount: bars.length,
      bars,
      profile,
      nakedPOC: true,
      mitigatedTime: null,
    });
  }

  // Forward check for Naked POC mitigation by any subsequent session bar
  for (let i = 0; i < sessions.length; i += 1) {
    const poc = sessions[i].profile.poc;
    let mitigatedTime = null;
    for (let j = i + 1; j < sessions.length && mitigatedTime === null; j += 1) {
      const laterBars = sessions[j].bars;
      for (let k = 0; k < laterBars.length; k += 1) {
        const b = laterBars[k];
        if (b.low <= poc && b.high >= poc) {
          mitigatedTime = b.time;
          break;
        }
      }
    }
    sessions[i].nakedPOC = mitigatedTime === null;
    sessions[i].mitigatedTime = mitigatedTime;
  }

  const cleaned = sessions.map(({ bars: _bars, ...rest }) => rest);
  const nakedPOCs = cleaned
    .filter((s) => s.nakedPOC)
    .map((s) => ({
      date: s.date,
      price: s.profile.poc,
      startTime: s.startTime,
      endTime: s.endTime,
    }));

  return { sessions: cleaned, nakedPOCs };
}
