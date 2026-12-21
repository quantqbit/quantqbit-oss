/**
 * Turns a timestamp into an x pixel on a Lightweight Charts time scale, for
 * drawing layers whose points do not always sit exactly on a plotted bar.
 *
 * Why this exists:
 * - `timeScale.timeToCoordinate(t)` returns `null` whenever `t` is not the exact
 *   time of a bar on the chart (for example 5-minute pattern points drawn on a
 *   3-minute chart).
 * - Spreading time evenly across the visible range breaks as soon as a gap
 *   (overnight, weekend, missing data) is on screen: points jump and shapes flip.
 * - Clamping off-screen times to the screen edge bends lines while panning.
 *
 * Instead `t` is resolved against the bars the series actually holds:
 *   1. Exact bar time: use the chart's own coordinate (on or off screen).
 *   2. Between two neighbouring bars: interpolate between just those two.
 *   3. Before the first or after the last bar: continue at the chart's bar spacing,
 *      so slopes stay true off screen.
 */

export function extractSortedBarTimes(series) {
  if (!series || typeof series.data !== 'function') return [];
  const data = series.data();
  if (!Array.isArray(data) || data.length === 0) return [];
  const times = [];
  let prev = -Infinity;
  for (let i = 0; i < data.length; i += 1) {
    const t = data[i]?.time;
    if (typeof t === 'number' && Number.isFinite(t) && t > prev) {
      times.push(t);
      prev = t;
    }
  }
  return times;
}

export function estimateBarStepSec(barTimes) {
  if (!Array.isArray(barTimes) || barTimes.length < 2) return 60;
  let minStep = Infinity;
  // Inspect up to 200 recent consecutive diffs; minimum positive diff reflects
  // the chart's true bar interval even when overnight or intraday gaps exist.
  const start = Math.max(1, barTimes.length - 200);
  for (let i = start; i < barTimes.length; i += 1) {
    const d = barTimes[i] - barTimes[i - 1];
    if (d > 0 && d < minStep) minStep = d;
  }
  return Number.isFinite(minStep) && minStep > 0 ? minStep : 60;
}

export function getPxPerBar(timeScale, barTimes) {
  if (timeScale && typeof timeScale.logicalToCoordinate === 'function') {
    const x0 = timeScale.logicalToCoordinate(0);
    const x1 = timeScale.logicalToCoordinate(1);
    if (typeof x0 === 'number' && typeof x1 === 'number' && Number.isFinite(x0) && Number.isFinite(x1)) {
      const diff = x1 - x0;
      if (diff > 0) return diff;
    }
  }
  if (timeScale && typeof timeScale.timeToCoordinate === 'function' && Array.isArray(barTimes) && barTimes.length >= 2) {
    for (let i = barTimes.length - 1; i >= 1; i -= 1) {
      const xa = timeScale.timeToCoordinate(barTimes[i - 1]);
      const xb = timeScale.timeToCoordinate(barTimes[i]);
      if (typeof xa === 'number' && typeof xb === 'number' && xb > xa) {
        return xb - xa;
      }
    }
  }
  return null;
}

function lowerBound(arr, target) {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (arr[mid] < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export function createTimeToXResolver(timeScale, series) {
  if (!timeScale || typeof timeScale.timeToCoordinate !== 'function') {
    return () => null;
  }
  const barTimes = extractSortedBarTimes(series);
  const n = barTimes.length;
  let cachedBarStep = null;
  let cachedPxPerBar = undefined;

  const getStep = () => {
    if (cachedBarStep === null) cachedBarStep = estimateBarStepSec(barTimes);
    return cachedBarStep;
  };

  const getSpacing = () => {
    if (cachedPxPerBar === undefined) cachedPxPerBar = getPxPerBar(timeScale, barTimes);
    return cachedPxPerBar;
  };

  return function resolveTimeX(t) {
    if (typeof t !== 'number' || !Number.isFinite(t)) return null;

    // 1. Direct exact hit on the chart's timeScale (valid both on- and off-screen).
    const direct = timeScale.timeToCoordinate(t);
    if (typeof direct === 'number' && Number.isFinite(direct)) return direct;

    if (n === 0) return null;

    // 2. Binary search into plotted bar timestamps.
    const hi = lowerBound(barTimes, t);

    // 2a. Exact match in barTimes (in case direct failed due to float edge).
    if (hi < n && barTimes[hi] === t) {
      const exact = timeScale.timeToCoordinate(barTimes[hi]);
      return typeof exact === 'number' && Number.isFinite(exact) ? exact : null;
    }

    // 2b. Strictly between two adjacent plotted bars: interpolate locally.
    if (hi > 0 && hi < n) {
      const tPrev = barTimes[hi - 1];
      const tNext = barTimes[hi];
      const xPrev = timeScale.timeToCoordinate(tPrev);
      const xNext = timeScale.timeToCoordinate(tNext);
      if (
        typeof xPrev === 'number' && Number.isFinite(xPrev) &&
        typeof xNext === 'number' && Number.isFinite(xNext) &&
        tNext > tPrev
      ) {
        const frac = (t - tPrev) / (tNext - tPrev);
        return xPrev + frac * (xNext - xPrev);
      }
    }

    // 2c. Before first plotted bar: extrapolate left using true bar spacing.
    if (hi === 0) {
      const xFirst = timeScale.timeToCoordinate(barTimes[0]);
      const pxPerBar = getSpacing();
      if (typeof xFirst === 'number' && Number.isFinite(xFirst) && pxPerBar != null) {
        const barsBefore = (barTimes[0] - t) / getStep();
        return xFirst - barsBefore * pxPerBar;
      }
      return null;
    }

    // 2d. After last plotted bar: extrapolate right using true bar spacing.
    if (hi === n) {
      const xLast = timeScale.timeToCoordinate(barTimes[n - 1]);
      const pxPerBar = getSpacing();
      if (typeof xLast === 'number' && Number.isFinite(xLast) && pxPerBar != null) {
        const barsAfter = (t - barTimes[n - 1]) / getStep();
        return xLast + barsAfter * pxPerBar;
      }
      return null;
    }

    return null;
  };
}
