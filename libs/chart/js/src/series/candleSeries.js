import { ensureStrictAscending } from './ascending.js';
import { nextHeikinAshi, toHeikinAshi } from '../indicators/heikinAshi.js';

// Candle series inside the `series` prop (for example two instruments as candles on one chart).
// The series record keeps the real candles (ref.candles) so live prices can extend them, and
// remembers from which bar time live prices took over (ref.liveFrom) so a later full redraw
// does not wipe the candles that were built live.

/** The caller's candles, plus any candles that were built from live prices after them. */
export const mergeLiveCandles = (data, ref) => {
  const base = Array.isArray(data) ? data : [];
  if (ref?.liveFrom == null || !Array.isArray(ref.candles)) return base;
  return [...base.filter((b) => b.time < ref.liveFrom), ...ref.candles.filter((b) => b.time >= ref.liveFrom)];
};

/** Draws real candles, or their Heikin-Ashi form, and keeps a private copy of the real ones. */
export const drawCandleSeries = (ref, bars, heikinAshi) => {
  ref.candles = ensureStrictAscending((bars || []).map((b) => ({ ...b })));
  ref.heikinAshi = !!heikinAshi;
  if (ref.heikinAshi) {
    const ha = toHeikinAshi(ref.candles);
    ref.haPrev = ha.length >= 2 ? ha[ha.length - 2] : null;
    ref.series.setData(ha);
  } else {
    ref.haPrev = null;
    ref.series.setData(ref.candles);
  }
};

/** One live price into a candle series: extends the newest candle or starts the next one. */
export const tickIntoCandleSeries = (ref, barTime, price) => {
  if (!ref?.series || !Number.isFinite(price)) return;
  const bars = ref.candles || (ref.candles = []);
  const last = bars[bars.length - 1];
  if (last && barTime < last.time) return; // older than the newest candle
  if (!last || barTime > last.time) {
    if (ref.heikinAshi && last) ref.haPrev = nextHeikinAshi(ref.haPrev, last) || ref.haPrev;
    bars.push({ time: barTime, open: price, high: price, low: price, close: price });
  } else {
    last.high = Math.max(last.high, price);
    last.low = Math.min(last.low, price);
    last.close = price;
  }
  if (ref.liveFrom == null) ref.liveFrom = barTime;
  const cur = bars[bars.length - 1];
  try {
    ref.series.update(ref.heikinAshi ? (nextHeikinAshi(ref.haPrev, cur) || { ...cur }) : { ...cur });
  } catch (_) { /* out-of-order update */ }
};
