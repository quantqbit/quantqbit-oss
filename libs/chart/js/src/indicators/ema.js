/**
 * Exponential moving average of the bars' closes.
 * The first value is the plain average of the first `period` closes.
 * @param {Array<{ time: number, close: number }>} bars in time order
 * @param {number} period
 * @returns {Array<{ time: number, value: number }>}
 */
export function computeEMA(bars, period) {
  if (!Array.isArray(bars) || !(period >= 1) || bars.length < period) return [];
  const k = 2 / (period + 1);
  let ema = bars.slice(0, period).reduce((sum, bar) => sum + bar.close, 0) / period;
  const points = [{ time: bars[period - 1].time, value: ema }];
  for (let i = period; i < bars.length; i += 1) {
    ema = bars[i].close * k + ema * (1 - k);
    points.push({ time: bars[i].time, value: ema });
  }
  return points;
}
