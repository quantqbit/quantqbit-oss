/**
 * Points sorted by time with no repeated times, which is what lightweight-charts requires.
 * Items without a numeric `time` are dropped. Of two items with the same time the first is kept.
 * The input array is not changed.
 */
export const ensureStrictAscending = (data) => {
  if (!Array.isArray(data)) return [];
  return data
    .filter((item) => item && typeof item.time === 'number' && !Number.isNaN(item.time))
    .sort((a, b) => a.time - b.time)
    .filter((item, index, arr) => index === 0 || item.time > arr[index - 1].time);
};

/** Index of the item with exactly this time in a time-sorted array, or -1. */
export const findByTime = (sorted, time) => {
  if (!Array.isArray(sorted) || typeof time !== 'number') return -1;
  let lo = 0;
  let hi = sorted.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const t = sorted[mid]?.time;
    if (t === time) return mid;
    if (t < time) lo = mid + 1;
    else hi = mid - 1;
  }
  return -1;
};

/** Index of the first item whose time is not before `time` (array length when there is none). */
export const lowerBoundByTime = (sorted, time) => {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (sorted[mid].time < time) lo = mid + 1;
    else hi = mid;
  }
  return lo;
};
