import { lowerBoundTime } from './coords.js';

function resolveVolumeGetter(volumeSource) {
  if (typeof volumeSource === 'function') {
    return (candle, idx) => {
      const n = Number(volumeSource(candle, idx));
      return Number.isFinite(n) && n > 0 ? n : 0;
    };
  }
  if (Array.isArray(volumeSource)) {
    const byTime = new Map();
    for (let i = 0; i < volumeSource.length; i += 1) {
      const e = volumeSource[i];
      if (!e || !Number.isFinite(e.time)) continue;
      const v = Number(e.volume ?? e.value);
      byTime.set(e.time, Number.isFinite(v) && v > 0 ? v : 0);
    }
    return (candle) => byTime.get(candle.time) ?? 0;
  }
  return (candle) => {
    const n = Number(candle.volume);
    return Number.isFinite(n) && n > 0 ? n : 0;
  };
}

function getPriceFromCandle(candle, source = 'hlc3') {
  const hi = Number(candle.high ?? candle.close ?? candle.value);
  const lo = Number(candle.low ?? candle.close ?? candle.value);
  const cl = Number(candle.close ?? candle.value);
  const op = Number(candle.open ?? cl);
  if (source === 'close') return cl;
  if (source === 'hl2') return (hi + lo) / 2;
  if (source === 'ohlc4') return (op + hi + lo + cl) / 4;
  return (hi + lo + cl) / 3;
}

/**
 * Anchored VWAP using weighted Welford online mean & variance.
 * When cumulative volume from the anchor bar is zero (e.g. unbacked spot index candles),
 * falls back cleanly to equal-weight cumulative TWAP + standard deviation (`isTwapFallback: true`).
 */
export function computeAnchoredVWAP(candles, anchorTime, options = {}) {
  if (!Array.isArray(candles) || candles.length === 0 || !Number.isFinite(anchorTime)) {
    return { points: [], isTwapFallback: false };
  }
  const { bandMultipliers = [1, 2], priceSource = 'hlc3', volumeSource = null } = options;
  const getVol = resolveVolumeGetter(volumeSource);
  const startIdx = lowerBoundTime(candles, anchorTime);
  if (startIdx >= candles.length) return { points: [], isTwapFallback: false };

  let cumVol = 0;
  for (let i = startIdx; i < candles.length; i += 1) {
    cumVol += getVol(candles[i], i);
  }
  const isTwapFallback = !(cumVol > 0);

  let wSum = 0;
  let mean = 0;
  let m2 = 0;
  const points = [];

  for (let i = startIdx; i < candles.length; i += 1) {
    const c = candles[i];
    const price = getPriceFromCandle(c, priceSource);
    if (!Number.isFinite(price)) continue;
    const w = isTwapFallback ? 1 : getVol(c, i);
    if (w > 0) {
      const nextW = wSum + w;
      const delta = price - mean;
      mean += (w / nextW) * delta;
      m2 += w * delta * (price - mean);
      wSum = nextW;
    }
    if (!(wSum > 0)) continue;
    const sigma = Math.sqrt(Math.max(0, m2 / wSum));
    const bands = bandMultipliers.map((mult) => ({
      mult,
      upper: mean + mult * sigma,
      lower: mean - mult * sigma,
    }));
    points.push({ time: c.time, vwap: mean, sigma, bands });
  }

  return { points, isTwapFallback };
}

/**
 * Standalone fractional-overlap Fixed-Range Volume Profile for @quantqbit/drawings.
 */
export function computeRangeVolumeProfile(candles, fromTime, toTime, options = {}) {
  if (!Array.isArray(candles) || candles.length === 0) return null;
  if (!Number.isFinite(fromTime) || !Number.isFinite(toTime)) return null;
  const { bins = 24, valueAreaPercent = 0.7, volumeSource = null } = options;
  const numBins = Math.max(1, Math.floor(bins));
  const loTime = Math.min(fromTime, toTime);
  const hiTime = Math.max(fromTime, toTime);
  const startIdx = lowerBoundTime(candles, loTime);
  const endIdx = lowerBoundTime(candles, hiTime + 1);
  if (endIdx - startIdx < 2) return null;

  const slice = candles.slice(startIdx, endIdx);
  let priceHigh = -Infinity;
  let priceLow = Infinity;
  for (let i = 0; i < slice.length; i += 1) {
    const hi = Number(slice[i].high);
    const lo = Number(slice[i].low);
    if (!Number.isFinite(hi) || !Number.isFinite(lo)) continue;
    if (Math.max(lo, hi) > priceHigh) priceHigh = Math.max(lo, hi);
    if (Math.min(lo, hi) < priceLow) priceLow = Math.min(lo, hi);
  }
  const range = priceHigh - priceLow;
  if (!(range > 0)) return null;

  const binSize = range / numBins;
  const outBins = Array.from({ length: numBins }, () => ({ buyVolume: 0, sellVolume: 0, totalVolume: 0 }));
  const getVol = resolveVolumeGetter(volumeSource);

  for (let i = 0; i < slice.length; i += 1) {
    const c = slice[i];
    const vol = getVol(c, startIdx + i);
    if (!(vol > 0)) continue;
    const cLow = Math.min(Number(c.low), Number(c.high));
    const cHigh = Math.max(Number(c.low), Number(c.high));
    const cRange = cHigh - cLow;
    const isBuy = Number(c.close) >= Number(c.open);
    const lowBin = Math.max(0, Math.min(numBins - 1, Math.floor((cLow - priceLow) / binSize)));
    const highBin = Math.max(0, Math.min(numBins - 1, Math.floor((cHigh - priceLow) / binSize)));

    if (cRange <= 0 || lowBin === highBin) {
      if (isBuy) outBins[lowBin].buyVolume += vol;
      else outBins[lowBin].sellVolume += vol;
      outBins[lowBin].totalVolume += vol;
      continue;
    }

    for (let b = lowBin; b <= highBin; b += 1) {
      const binLo = priceLow + b * binSize;
      const binHi = b === numBins - 1 ? priceHigh : binLo + binSize;
      const overlap = Math.max(0, Math.min(cHigh, binHi) - Math.max(cLow, binLo));
      if (overlap <= 0) continue;
      const share = vol * (overlap / cRange);
      if (isBuy) outBins[b].buyVolume += share;
      else outBins[b].sellVolume += share;
      outBins[b].totalVolume += share;
    }
  }

  let pocBin = 0;
  let maxVolume = outBins[0].totalVolume;
  let totalVolume = outBins[0].totalVolume;
  const mid = (numBins - 1) / 2;
  for (let i = 1; i < numBins; i += 1) {
    const v = outBins[i].totalVolume;
    totalVolume += v;
    if (v > maxVolume || (v === maxVolume && Math.abs(i - mid) < Math.abs(pocBin - mid))) {
      maxVolume = v;
      pocBin = i;
    }
  }

  const targetVol = totalVolume * Math.max(0, Math.min(1, valueAreaPercent));
  let vahBin = pocBin;
  let valBin = pocBin;
  let vaVol = outBins[pocBin].totalVolume;
  while (vaVol < targetVol && (vahBin < numBins - 1 || valBin > 0)) {
    const upSum = vahBin + 1 < numBins ? outBins[vahBin + 1].totalVolume + (vahBin + 2 < numBins ? outBins[vahBin + 2].totalVolume : 0) : -1;
    const dnSum = valBin - 1 >= 0 ? outBins[valBin - 1].totalVolume + (valBin - 2 >= 0 ? outBins[valBin - 2].totalVolume : 0) : -1;
    if (upSum >= dnSum && vahBin + 1 < numBins) {
      vahBin += 1;
      vaVol += outBins[vahBin].totalVolume;
      if (vahBin + 1 < numBins && vaVol < targetVol) {
        vahBin += 1;
        vaVol += outBins[vahBin].totalVolume;
      }
    } else if (valBin - 1 >= 0) {
      valBin -= 1;
      vaVol += outBins[valBin].totalVolume;
      if (valBin - 1 >= 0 && vaVol < targetVol) {
        valBin -= 1;
        vaVol += outBins[valBin].totalVolume;
      }
    } else {
      break;
    }
  }

  for (let i = 0; i < numBins; i += 1) {
    outBins[i].inValueArea = i >= valBin && i <= vahBin;
    outBins[i].isPOC = i === pocBin;
  }

  return {
    bins: outBins,
    poc: priceLow + (pocBin + 0.5) * binSize,
    vah: priceLow + (vahBin + 1) * binSize,
    val: priceLow + valBin * binSize,
    pocBin,
    vahBin,
    valBin,
    maxVolume,
    totalVolume,
    priceLow,
    priceHigh,
    binSize,
    startTime: slice[0].time,
    endTime: slice[slice.length - 1].time,
    barCount: slice.length,
  };
}

/**
 * Long / short risk-reward and position sizing metrics.
 * `points`: [{ time, price } (entry), { time, price } (target), { time, price } (stop)].
 */
export function computePositionMetrics(direction, points, options = {}) {
  const {
    accountSize = 100000,
    riskPercent = 1,
    riskAmount = null,
    lotSize = 1,
  } = options;
  if (!Array.isArray(points) || points.length < 3) return null;
  const entry = Number(points[0].price);
  const target = Number(points[1].price);
  const stop = Number(points[2].price);
  if (![entry, target, stop].every(Number.isFinite) || entry <= 0) return null;

  const isLong = direction !== 'short';
  const riskPerUnit = Math.max(1e-9, isLong ? entry - stop : stop - entry);
  const rewardPerUnit = Math.max(0, isLong ? target - entry : entry - target);
  const rrRatio = rewardPerUnit / riskPerUnit;
  const targetPct = ((isLong ? target - entry : entry - target) / entry) * 100;
  const stopPct = ((isLong ? entry - stop : stop - entry) / entry) * 100;
  const riskCapital = Number.isFinite(riskAmount) && riskAmount > 0
    ? Number(riskAmount)
    : Math.max(0, Number(accountSize) * (Number(riskPercent) / 100));
  const rawQty = riskCapital / riskPerUnit;
  const lot = Math.max(1e-9, Number(lotSize) || 1);
  const quantity = Math.max(0, Math.floor(rawQty / lot) * lot);

  return {
    direction: isLong ? 'long' : 'short',
    entry,
    target,
    stop,
    riskPerUnit,
    rewardPerUnit,
    rrRatio,
    targetPct,
    stopPct,
    riskCapital,
    quantity,
    projectedProfit: quantity * rewardPerUnit,
    projectedLoss: quantity * riskPerUnit,
  };
}

/**
 * Measurement ruler statistics between two anchor points.
 */
export function computeMeasureStats(candles, p0, p1, options = {}) {
  if (!p0 || !p1 || !Number.isFinite(p0.price) || !Number.isFinite(p1.price)) return null;
  const priceDelta = p1.price - p0.price;
  const pctChange = p0.price !== 0 ? (priceDelta / Math.abs(p0.price)) * 100 : 0;
  const t0 = Math.min(p0.time, p1.time);
  const t1 = Math.max(p0.time, p1.time);
  const durationSeconds = Math.max(0, t1 - t0);
  let barCount = 0;
  let cumulativeVolume = 0;

  if (Array.isArray(candles) && candles.length > 0) {
    const getVol = resolveVolumeGetter(options.volumeSource);
    const i0 = lowerBoundTime(candles, t0);
    const i1 = lowerBoundTime(candles, t1 + 1);
    barCount = Math.max(0, i1 - i0);
    for (let i = i0; i < i1; i += 1) {
      cumulativeVolume += getVol(candles[i], i);
    }
  }
  return { priceDelta, pctChange, barCount, durationSeconds, cumulativeVolume };
}

