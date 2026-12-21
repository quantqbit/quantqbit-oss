import { deepEqual } from '../hooks/useStableDeepValue.js';

// Fast "is this the same data" checks.
//
// A chart can hold tens of thousands of bars and its parent may re-render on every price
// update. Walking every bar on every render would cost more than the chart itself, so these
// checks look at the length and at a few bars only: the first, the middle, the one before
// last and the last. They can miss an edit to a bar they do not look at (see the README,
// "How the chart notices new data").

/** Candle arrays: same length and same first / middle / second-last / last bar. */
export const sameCandleArray = (a, b) => {
  if (a === b) return true;
  if (!Array.isArray(a) || !Array.isArray(b)) return false;
  if (a.length !== b.length) return false;
  if (a.length === 0) return true;
  const a0 = a[0]; const b0 = b[0];
  const aN = a[a.length - 1]; const bN = b[b.length - 1];
  const aPrev = a.length > 1 ? a[a.length - 2] : a0;
  const bPrev = b.length > 1 ? b[b.length - 2] : b0;
  const mid = a.length >>> 1;
  const aM = a[mid]; const bM = b[mid];
  return (
    a0?.time === b0?.time && a0?.close === b0?.close &&
    aM?.time === bM?.time && aM?.close === bM?.close &&
    aPrev?.time === bPrev?.time && aPrev?.close === bPrev?.close &&
    aN?.time === bN?.time && aN?.open === bN?.open &&
    aN?.high === bN?.high && aN?.low === bN?.low &&
    aN?.close === bN?.close && aN?.volume === bN?.volume &&
    aN?.value === bN?.value
  );
};

/** Time-ordered points or markers: same length and same sampled items. */
export const sameTimeArray = (a, b) => {
  if (a === b) return true;
  if (!Array.isArray(a) || !Array.isArray(b)) return false;
  if (a.length !== b.length) return false;
  if (a.length === 0) return true;
  const a0 = a[0]; const b0 = b[0];
  const aN = a[a.length - 1]; const bN = b[b.length - 1];
  const aP = a.length > 1 ? a[a.length - 2] : a0;
  const bP = b.length > 1 ? b[b.length - 2] : b0;
  const mid = a.length >>> 1;
  const aM = a[mid]; const bM = b[mid];
  return (
    a0?.time === b0?.time && a0?.value === b0?.value && a0?.close === b0?.close && a0?.text === b0?.text &&
    aM?.time === bM?.time && aM?.value === bM?.value && aM?.close === bM?.close &&
    aP?.time === bP?.time && aP?.value === bP?.value && aP?.close === bP?.close &&
    aN?.time === bN?.time && aN?.value === bN?.value && aN?.close === bN?.close &&
    aN?.text === bN?.text && aN?.color === bN?.color
  );
};

const SERIES_PLAIN_KEYS = ['type', 'heikinAshi', 'pane', 'priceScale', 'main', 'label', 'title', 'format'];

/** The `series` prop: same ids, same settings, and data that passes the sampled checks. */
export const sameSeriesConfig = (a, b) => {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (let i = 0; i < keysA.length; i += 1) {
    const k = keysA[i];
    if (!Object.prototype.hasOwnProperty.call(b, k)) return false;
    const sa = a[k];
    const sb = b[k];
    if (sa === sb) continue;
    if (!sa || !sb) return false;
    if (SERIES_PLAIN_KEYS.some((key) => sa[key] !== sb[key])) return false;
    if (!sameCandleArray(sa.data, sb.data) || !sameTimeArray(sa.markers, sb.markers) || !deepEqual(sa.options, sb.options)) {
      return false;
    }
  }
  return true;
};
