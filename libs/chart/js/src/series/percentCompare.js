/**
 * Synchronized multi-symbol percentage comparison.
 *
 * Normalizes multiple candle or line series onto a shared percentage-change scale
 * anchored at a single synchronized timestamp, handling missing candles and differing
 * trading sessions without fabricating flat prices across closed sessions.
 */

const getPrice = (bar) => {
  if (!bar) return NaN;
  const raw = bar.close ?? bar.value;
  const n = Number(raw);
  return Number.isFinite(n) && n !== 0 ? n : NaN;
};

/**
 * Normalize a single sorted series against an anchor timestamp.
 */
export function normalizeSeriesToPercent(points, anchorTime, options = {}) {
  if (!Array.isArray(points) || points.length === 0) return { data: [], basePrice: null, baseTime: null };
  const { fallbackToFirst = true } = options;

  let baseBar = null;
  if (Number.isFinite(anchorTime)) {
    for (let i = 0; i < points.length; i += 1) {
      const b = points[i];
      if (!b || !Number.isFinite(b.time)) continue;
      if (b.time <= anchorTime && Number.isFinite(getPrice(b))) {
        baseBar = b;
      } else if (b.time > anchorTime) {
        break;
      }
    }
    if (!baseBar && fallbackToFirst) {
      for (let i = 0; i < points.length; i += 1) {
        const b = points[i];
        if (b && Number.isFinite(b.time) && b.time >= anchorTime && Number.isFinite(getPrice(b))) {
          baseBar = b;
          break;
        }
      }
    }
  }
  if (!baseBar) {
    baseBar = points.find((b) => b && Number.isFinite(b.time) && Number.isFinite(getPrice(b))) || null;
  }
  if (!baseBar) return { data: [], basePrice: null, baseTime: null };

  const basePrice = getPrice(baseBar);
  const absBase = Math.abs(basePrice);
  const data = [];
  for (let i = 0; i < points.length; i += 1) {
    const b = points[i];
    if (!b || !Number.isFinite(b.time)) continue;
    const p = getPrice(b);
    if (!Number.isFinite(p)) continue;
    data.push({
      time: b.time,
      value: ((p - basePrice) / absBase) * 100,
    });
  }
  return { data, basePrice, baseTime: baseBar.time };
}

/**
 * Align and normalize multiple named series onto a shared time axis.
 *
 * @param {Record<string, Array<{ time: number, close?: number, value?: number }>>} seriesMap
 * @param {object} [options]
 * @param {number | null} [options.anchorTime]  explicit Unix-second anchor timestamp
 * @param {number | null} [options.visibleFrom]  used to choose first visible anchor when anchorTime is omitted
 * @param {'primary' | 'common'} [options.anchorPolicy='primary']
 * @param {string | null} [options.primaryId]
 * @param {'whitespace' | 'carry_forward' | 'omit'} [options.missingMode='whitespace']
 */
export function alignComparisonSeries(seriesMap, options = {}) {
  const {
    anchorTime: explicitAnchor = null,
    visibleFrom = null,
    anchorPolicy = 'primary',
    primaryId = null,
    missingMode = 'whitespace',
  } = options;

  if (!seriesMap || typeof seriesMap !== 'object') {
    return { anchorTime: null, timeline: [], series: {}, basePrices: {} };
  }
  const ids = Object.keys(seriesMap).filter((id) => Array.isArray(seriesMap[id]));
  if (ids.length === 0) {
    return { anchorTime: null, timeline: [], series: {}, basePrices: {} };
  }

  const maps = {};
  const allTimesSet = new Set();
  for (let i = 0; i < ids.length; i += 1) {
    const id = ids[i];
    const pts = seriesMap[id];
    const byTime = new Map();
    for (let j = 0; j < pts.length; j += 1) {
      const b = pts[j];
      if (!b || !Number.isFinite(b.time)) continue;
      const p = getPrice(b);
      if (!Number.isFinite(p)) continue;
      byTime.set(b.time, p);
      allTimesSet.add(b.time);
    }
    maps[id] = byTime;
  }

  const timeline = Array.from(allTimesSet).sort((a, b) => a - b);
  if (timeline.length === 0) {
    return { anchorTime: null, timeline: [], series: {}, basePrices: {} };
  }

  const startFloor = Number.isFinite(visibleFrom) ? visibleFrom : timeline[0];
  let anchorTime = Number.isFinite(explicitAnchor) ? explicitAnchor : null;

  if (anchorTime === null) {
    const pId = primaryId && maps[primaryId] ? primaryId : ids[0];
    if (anchorPolicy === 'common') {
      for (let i = 0; i < timeline.length; i += 1) {
        const t = timeline[i];
        if (t < startFloor) continue;
        if (ids.every((id) => maps[id].has(t))) {
          anchorTime = t;
          break;
        }
      }
    }
    if (anchorTime === null) {
      for (let i = 0; i < timeline.length; i += 1) {
        const t = timeline[i];
        if (t >= startFloor && maps[pId].has(t)) {
          anchorTime = t;
          break;
        }
      }
    }
    if (anchorTime === null) anchorTime = timeline[0];
  }

  const outSeries = {};
  const basePrices = {};

  for (let i = 0; i < ids.length; i += 1) {
    const id = ids[i];
    const norm = normalizeSeriesToPercent(seriesMap[id], anchorTime, { fallbackToFirst: true });
    basePrices[id] = { basePrice: norm.basePrice, baseTime: norm.baseTime };
    if (norm.basePrice == null || !(Math.abs(norm.basePrice) > 0)) {
      outSeries[id] = [];
      continue;
    }

    const byTime = maps[id];
    const absBase = Math.abs(norm.basePrice);
    const aligned = [];
    let lastKnownPct = null;

    for (let j = 0; j < timeline.length; j += 1) {
      const t = timeline[j];
      if (byTime.has(t)) {
        const pct = ((byTime.get(t) - norm.basePrice) / absBase) * 100;
        lastKnownPct = pct;
        aligned.push({ time: t, value: pct });
      } else if (missingMode === 'carry_forward' && lastKnownPct !== null) {
        aligned.push({ time: t, value: lastKnownPct });
      } else if (missingMode === 'whitespace') {
        aligned.push({ time: t });
      }
    }
    outSeries[id] = aligned;
  }

  return { anchorTime, timeline, series: outSeries, basePrices };
}

export function formatPercent(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '';
  const sign = n > 0 ? '+' : '';
  return `${sign}${n.toFixed(2)}%`;
}

