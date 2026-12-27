/**
 * Gap-safe coordinate projection between chart data coordinates ({ time, price }
 * with Unix-second timestamps) and CSS pixels on a Lightweight Charts series.
 */

export function extractSortedBars(series) {
  if (!series || typeof series.data !== 'function') return [];
  const raw = series.data() || [];
  const out = [];
  let prev = -Infinity;
  for (let i = 0; i < raw.length; i += 1) {
    const b = raw[i];
    if (!b || typeof b.time !== 'number' || !Number.isFinite(b.time)) continue;
    if (b.time <= prev) continue;
    out.push(b);
    prev = b.time;
  }
  return out;
}

export function estimateBarStepSec(barTimes) {
  if (!Array.isArray(barTimes) || barTimes.length < 2) return 60;
  let minPos = Infinity;
  const limit = Math.min(barTimes.length, 300);
  for (let i = 1; i < limit; i += 1) {
    const diff = barTimes[i] - barTimes[i - 1];
    if (diff > 0 && diff < minPos) minPos = diff;
  }
  return Number.isFinite(minPos) && minPos > 0 ? minPos : 60;
}

export function lowerBoundTime(bars, time) {
  let lo = 0;
  let hi = bars.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (bars[mid].time < time) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export function getPxPerBar(timeScale, barTimes) {
  if (!timeScale) return null;
  if (typeof timeScale.logicalToCoordinate === 'function') {
    const x0 = timeScale.logicalToCoordinate(0);
    const x1 = timeScale.logicalToCoordinate(1);
    if (x0 != null && x1 != null && Number.isFinite(x1 - x0) && Math.abs(x1 - x0) > 0) {
      return Math.abs(x1 - x0);
    }
  }
  if (typeof timeScale.timeToCoordinate === 'function' && barTimes.length >= 2) {
    const n = barTimes.length;
    const x0 = timeScale.timeToCoordinate(barTimes[n - 2]);
    const x1 = timeScale.timeToCoordinate(barTimes[n - 1]);
    if (x0 != null && x1 != null && Number.isFinite(x1 - x0) && Math.abs(x1 - x0) > 0) {
      return Math.abs(x1 - x0);
    }
  }
  return null;
}

export function createCoordinateProjector(timeScale, series, barsOverride = null) {
  const bars = Array.isArray(barsOverride) ? barsOverride : extractSortedBars(series);
  const barTimes = bars.map((b) => b.time);
  const stepSec = estimateBarStepSec(barTimes);
  const pxPerBar = getPxPerBar(timeScale, barTimes);

  const logicalToX = (idx) => {
    if (!timeScale) return null;
    if (typeof timeScale.logicalToCoordinate === 'function') {
      const x = timeScale.logicalToCoordinate(idx);
      if (x != null && Number.isFinite(x)) return x;
    }
    if (barTimes.length > 0 && idx >= 0 && idx < barTimes.length && typeof timeScale.timeToCoordinate === 'function') {
      const x = timeScale.timeToCoordinate(barTimes[Math.round(idx)]);
      if (x != null && Number.isFinite(x)) return x;
    }
    return null;
  };

  const timeToX = (time) => {
    if (!timeScale || !Number.isFinite(time)) return null;
    if (typeof timeScale.timeToCoordinate === 'function') {
      const direct = timeScale.timeToCoordinate(time);
      if (direct != null && Number.isFinite(direct)) return direct;
    }
    const n = barTimes.length;
    if (n === 0) return null;

    if (time <= barTimes[0]) {
      const x0 = logicalToX(0);
      if (x0 == null || !pxPerBar) return x0;
      return x0 - ((barTimes[0] - time) / stepSec) * pxPerBar;
    }
    if (time >= barTimes[n - 1]) {
      const xLast = logicalToX(n - 1);
      if (xLast == null || !pxPerBar) return xLast;
      return xLast + ((time - barTimes[n - 1]) / stepSec) * pxPerBar;
    }

    const idx = lowerBoundTime(bars, time);
    if (idx < n && barTimes[idx] === time) return logicalToX(idx);
    const prevIdx = Math.max(0, idx - 1);
    const t0 = barTimes[prevIdx];
    const t1 = barTimes[idx];
    const x0 = logicalToX(prevIdx);
    const x1 = logicalToX(idx);
    if (x0 == null || x1 == null || !(t1 > t0)) return x0 ?? x1;
    const frac = (time - t0) / (t1 - t0);
    return x0 + (x1 - x0) * frac;
  };

  const xToTime = (cssX) => {
    if (!timeScale || !Number.isFinite(cssX)) return null;
    const n = barTimes.length;
    if (n === 0) return null;

    if (typeof timeScale.coordinateToLogical === 'function') {
      const logical = timeScale.coordinateToLogical(cssX);
      if (logical != null && Number.isFinite(logical)) {
        if (logical <= 0) return Math.round(barTimes[0] + logical * stepSec);
        if (logical >= n - 1) return Math.round(barTimes[n - 1] + (logical - (n - 1)) * stepSec);
        const idx = Math.floor(logical);
        const frac = logical - idx;
        if (idx >= n - 1) return barTimes[n - 1];
        return Math.round(barTimes[idx] + (barTimes[idx + 1] - barTimes[idx]) * frac);
      }
    }
    if (typeof timeScale.coordinateToTime === 'function') {
      const t = timeScale.coordinateToTime(cssX);
      if (typeof t === 'number' && Number.isFinite(t)) return t;
    }
    const x0 = logicalToX(0);
    if (x0 != null && pxPerBar) {
      const estLogical = (cssX - x0) / pxPerBar;
      if (estLogical <= 0) return Math.round(barTimes[0] + estLogical * stepSec);
      if (estLogical >= n - 1) return Math.round(barTimes[n - 1] + (estLogical - (n - 1)) * stepSec);
      const idx = Math.max(0, Math.min(n - 1, Math.round(estLogical)));
      return barTimes[idx];
    }
    return null;
  };

  const priceToY = (price) => {
    if (!series || typeof series.priceToCoordinate !== 'function' || !Number.isFinite(price)) return null;
    const y = series.priceToCoordinate(price);
    return y != null && Number.isFinite(y) ? y : null;
  };

  const yToPrice = (cssY) => {
    if (!series || typeof series.coordinateToPrice !== 'function' || !Number.isFinite(cssY)) return null;
    const p = series.coordinateToPrice(cssY);
    return p != null && Number.isFinite(p) ? p : null;
  };

  const nearestBar = (time) => {
    if (bars.length === 0 || !Number.isFinite(time)) return null;
    const idx = lowerBoundTime(bars, time);
    if (idx === 0) return bars[0];
    if (idx >= bars.length) return bars[bars.length - 1];
    return Math.abs(bars[idx].time - time) < Math.abs(bars[idx - 1].time - time) ? bars[idx] : bars[idx - 1];
  };

  return { bars, barTimes, stepSec, pxPerBar, timeToX, xToTime, priceToY, yToPrice, nearestBar };
}

