/**
 * Moves markers onto real bar times of a series.
 *
 * lightweight-charts draws a marker correctly only when its time is the time of a bar of the
 * series. A marker whose time has no bar (a time between two candles, a missing candle) is
 * drawn as clipped text at the top edge, with no arrow. This returns a copy in which every
 * marker sits on a real bar; markers with no bar close enough are dropped.
 *
 * @param {Array<object>} markers each with a `time` in seconds
 * @param {Array<object>} seriesData the series' points (`time` plus `value` or `close`)
 * @param {number} [maxSnapSeconds=90] how far a marker may move
 * @param {boolean} [preferFloor=false] true: move to the candle that holds the time (the latest
 *   bar at or before it). false: move to the nearest bar.
 * @returns {Array<object>} sorted by time
 */
export function alignMarkersToSeriesData(markers, seriesData, maxSnapSeconds = 90, preferFloor = false) {
  if (!Array.isArray(markers) || markers.length === 0) return [];
  if (!Array.isArray(seriesData) || seriesData.length === 0) return [];
  const times = [];
  const timeSet = new Set();
  for (let i = 0; i < seriesData.length; i += 1) {
    const pt = seriesData[i];
    if (!pt) continue;
    const t = Number(pt.time);
    const hasValue = Number.isFinite(pt.value) || Number.isFinite(pt.close);
    if (!Number.isFinite(t) || !hasValue) continue;
    if (!timeSet.has(t)) {
      timeSet.add(t);
      times.push(t);
    }
  }
  if (times.length === 0) return [];
  times.sort((a, b) => a - b);

  const aligned = [];
  for (let i = 0; i < markers.length; i += 1) {
    const m = markers[i];
    if (!m) continue;
    const rawT = Number(m.time);
    if (!Number.isFinite(rawT)) continue;
    const t = Math.round(rawT);
    if (timeSet.has(t)) {
      aligned.push(t === m.time ? m : { ...m, time: t });
      continue;
    }
    // First bar at or after t
    let lo = 0;
    let hi = times.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (times[mid] < t) lo = mid + 1;
      else hi = mid;
    }
    let bestT = times[lo];
    if (preferFloor) {
      const floorT = times[lo] <= t ? times[lo] : (lo > 0 ? times[lo - 1] : null);
      if (floorT != null && t - floorT <= maxSnapSeconds) {
        aligned.push({ ...m, time: floorT });
        continue;
      }
      if (Math.abs(bestT - t) <= maxSnapSeconds) {
        aligned.push({ ...m, time: bestT });
      }
      continue;
    }
    if (lo > 0 && Math.abs(times[lo - 1] - t) < Math.abs(bestT - t)) {
      bestT = times[lo - 1];
    }
    if (Math.abs(bestT - t) <= maxSnapSeconds) {
      aligned.push({ ...m, time: bestT });
    }
  }
  aligned.sort((a, b) => a.time - b.time);
  return aligned;
}
