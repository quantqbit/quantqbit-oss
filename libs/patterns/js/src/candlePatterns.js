import { CANDLE_SHORT_LABELS, DIRECTION_COLORS, NOISY_CANDLE_NAMES, candleCount, formatPatternName } from './labels.js';

const timeOf = (pattern, candles) => {
  if (Number.isFinite(pattern?.timestamp) && pattern.timestamp > 0) return pattern.timestamp;
  const i = pattern?.index;
  if (Array.isArray(candles) && Number.isInteger(i) && i >= 0 && i < candles.length) return candles[i]?.time ?? null;
  return null;
};

/**
 * Turn candle patterns from a report into Lightweight Charts series markers
 * (pass the result to `createSeriesMarkers(series, markers)`).
 *
 * @param {Array<object>} candlePatterns  `report.candle_patterns`
 * @param {object} [options]
 * @param {Array<{time:number}>} [options.candles]  only needed when patterns carry no `timestamp`
 * @param {'all'|'multi'|'single'} [options.mode='all']  which patterns to keep, by number of candles
 * @param {boolean} [options.showNoisy=false]  keep doji, spinning top and tweezers
 * @param {number} [options.maxMarkers=30]  0 = no limit; above the limit, markers are thinned evenly
 * @param {{bullish:string, bearish:string, neutral:string}} [options.colors]
 * @returns {Array<{time:number, position:string, color:string, shape:string, text:string}>}
 */
export function candlePatternsToMarkers(candlePatterns, options = {}) {
  const { candles = null, mode = 'all', showNoisy = false, maxMarkers = 30, colors = DIRECTION_COLORS } = options;
  if (!Array.isArray(candlePatterns)) return [];
  const noisy = new Set(NOISY_CANDLE_NAMES);
  const kept = candlePatterns.filter((p) => {
    const count = candleCount(p);
    if (mode === 'multi') return count >= 2;
    const quiet = showNoisy || !noisy.has(String(p.name || '').toLowerCase());
    return mode === 'single' ? count === 1 && quiet : quiet;
  });
  let picked = kept;
  if (maxMarkers > 0 && kept.length > maxMarkers) {
    const step = kept.length / maxMarkers;
    picked = [];
    for (let i = 0; i < maxMarkers; i += 1) picked.push(kept[Math.min(kept.length - 1, Math.floor(i * step))]);
  }
  const markers = [];
  picked.forEach((p) => {
    const time = timeOf(p, candles);
    if (!time) return;
    const key = String(p.name || '').toLowerCase();
    const baseLabel = CANDLE_SHORT_LABELS[key] || key.replace(/_/g, ' ').slice(0, 14);
    const text = mode === 'multi' ? `${candleCount(p)}C ${baseLabel}` : baseLabel;
    if (p.type === 'bullish') {
      markers.push({ time, position: 'belowBar', color: colors.bullish, shape: 'arrowUp', text });
    } else if (p.type === 'bearish') {
      markers.push({ time, position: 'aboveBar', color: colors.bearish, shape: 'arrowDown', text });
    } else {
      markers.push({ time, position: 'aboveBar', color: colors.neutral, shape: 'circle', text });
    }
  });
  return markers.sort((a, b) => a.time - b.time);
}

const withAlpha = (hex, alpha) => {
  const m = /^#([0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
};

/**
 * Dashed boxes around candle patterns that span two or more candles
 * (engulfing, harami, morning star, three methods, ...), as shapes for
 * `PatternShapesPrimitive`. Needs the candles to know each box's high and low.
 *
 * @param {Array<object>} candlePatterns  `report.candle_patterns`
 * @param {object} options
 * @param {Array<{time:number, high:number, low:number}>} options.candles  the scanned candles
 * @param {number} [options.maxBoxes=18]  keeps the newest boxes
 * @param {{bullish:string, bearish:string, neutral:string}} [options.colors]
 */
export function candlePatternsToBoxes(candlePatterns, options = {}) {
  const { candles = null, maxBoxes = 18, colors = DIRECTION_COLORS } = options;
  if (!Array.isArray(candlePatterns) || !Array.isArray(candles) || candles.length === 0) return [];
  const multi = candlePatterns.filter((p) => candleCount(p) >= 2);
  const picked = maxBoxes > 0 && multi.length > maxBoxes ? multi.slice(-maxBoxes) : multi;
  const clampIdx = (i) => Math.max(0, Math.min(candles.length - 1, Math.round(Number(i || 0))));

  return picked.map((p) => {
    const count = candleCount(p);
    const eIdx = clampIdx(p.index);
    const sIdx = clampIdx(eIdx - count + 1);
    const slice = candles.slice(sIdx, eIdx + 1);
    const hi = Math.max(...slice.map((b) => Number(b.high || 0)));
    const lo = Math.min(...slice.map((b) => Number(b.low || 0)));
    const pad = Math.max((hi - lo) * 0.06, hi * 0.002);
    const top = hi + pad;
    const bot = Math.max(0, lo - pad);
    const dir = p.type === 'bullish' ? 'bullish' : p.type === 'bearish' ? 'bearish' : 'neutral';
    const arrow = dir === 'bullish' ? '▲' : dir === 'bearish' ? '▼' : '◆';
    const t0 = candles[sIdx].time;
    const t1 = candles[eIdx].time;
    return {
      kind: 'multi_candle',
      points: [
        { time: t0, price: top },
        { time: t1, price: top },
        { time: t1, price: bot },
        { time: t0, price: bot },
      ],
      edges: [[0, 1], [1, 2], [2, 3], [3, 0]],
      strokeColor: colors[dir],
      fillColor: withAlpha(colors[dir], 0.11),
      lineWidth: 1.5,
      dashed: true,
      label: `[${count}C] ${arrow} ${formatPatternName(p.name)}`,
      labelPosition: dir === 'bullish' ? 'below' : 'above',
      source: p,
    };
  });
}
