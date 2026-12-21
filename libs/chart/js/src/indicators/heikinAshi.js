/**
 * Heikin-Ashi candles, drawn from real candles.
 *
 *   close = (open + high + low + close) / 4
 *   open  = (previous HA open + previous HA close) / 2   (first candle: (open + close) / 2)
 *   high  = highest of the real high, HA open and HA close
 *   low   = lowest of the real low, HA open and HA close
 *
 * Only the drawing changes: keep the real candles for prices, volume and indicators.
 */

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/** One Heikin-Ashi candle from a real candle and the Heikin-Ashi candle before it (null for the first). */
export const nextHeikinAshi = (prevHa, bar) => {
  if (!bar) return null;
  const { open, high, low, close } = bar;
  if (![open, high, low, close].every(isNum)) return null;
  const haClose = (open + high + low + close) / 4;
  const haOpen = prevHa && isNum(prevHa.open) && isNum(prevHa.close)
    ? (prevHa.open + prevHa.close) / 2
    : (open + close) / 2;
  return {
    time: bar.time,
    open: haOpen,
    high: Math.max(high, haOpen, haClose),
    low: Math.min(low, haOpen, haClose),
    close: haClose,
  };
};

/** Heikin-Ashi candles for a list of real candles in time order. Candles without four prices are skipped. */
export const toHeikinAshi = (bars) => {
  if (!Array.isArray(bars) || bars.length === 0) return [];
  const out = [];
  let prev = null;
  for (const bar of bars) {
    const ha = nextHeikinAshi(prev, bar);
    if (!ha) continue;
    out.push(ha);
    prev = ha;
  }
  return out;
};
