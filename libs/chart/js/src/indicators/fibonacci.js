/** Fibonacci retracement levels and their line colours. */
export const FIB_LEVELS = [
  { level: 0, color: '#787B86', label: '0%' },
  { level: 0.236, color: '#F23645', label: '23.6%' },
  { level: 0.382, color: '#FF9100', label: '38.2%' },
  { level: 0.5, color: '#00C878', label: '50%' },
  { level: 0.618, color: '#00B8D9', label: '61.8%' },
  { level: 0.786, color: '#9C27B0', label: '78.6%' },
  { level: 1, color: '#787B86', label: '100%' },
];

/**
 * Fibonacci retracement between the lowest low and the highest high of the bars.
 *
 * When the low comes first the move is "up" and 0% sits at the low; otherwise 0% sits at the
 * high. Lines start at the earlier of the two extremes and end at the last bar.
 *
 * @param {Array<{ time: number, high: number, low: number }>} bars in time order
 * @returns {{ isUptrend: boolean, startTime: number, endTime: number, high: number, low: number,
 *   levels: Array<{ level: number, label: string, color: string, price: number }> } | null}
 */
export function computeFibonacci(bars, levels = FIB_LEVELS) {
  if (!Array.isArray(bars) || bars.length < 2) return null;
  let lowestIdx = 0;
  let highestIdx = 0;
  bars.forEach((bar, idx) => {
    if (bar.low < bars[lowestIdx].low) lowestIdx = idx;
    if (bar.high > bars[highestIdx].high) highestIdx = idx;
  });
  const low = bars[lowestIdx].low;
  const high = bars[highestIdx].high;
  const range = high - low;
  const isUptrend = lowestIdx < highestIdx;
  const startTime = bars[isUptrend ? lowestIdx : highestIdx].time;
  const endTime = bars[bars.length - 1].time;
  if (!(range > 0) || !(startTime < endTime)) return null;
  return {
    isUptrend,
    startTime,
    endTime,
    high,
    low,
    levels: levels.map(({ level, label, color }) => ({
      level,
      label,
      color,
      price: isUptrend ? low + range * level : high - range * level,
    })),
  };
}
