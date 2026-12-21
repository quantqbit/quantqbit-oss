/**
 * Horizontal price levels drawn as one layer on a price series: pivots, previous day's high and
 * low, support and resistance, any level that should span only part of the chart.
 *
 * Each level is a flat segment from `from` to `to` (seconds). Drawing them as one primitive,
 * instead of one line series per level, adds no points to the time scale and puts a price-axis
 * box only on the levels that ask for one.
 *
 *   const levels = new LevelSegmentsPrimitive(() => barTimes);
 *   series.attachPrimitive(levels);
 *   levels.setSegments(levelsToSegments([{ price: 101.5, label: 'R1', color: '#EF5350' }]));
 */

const DAY = 86400;

const lowerBound = (arr, target) => {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (arr[mid] < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
};

/**
 * Horizontal pixel for a time, also between bars, before the first bar and after the last.
 * `barTimes` must be sorted ascending.
 */
export function timeToX(timeScale, barTimes, t, barStep, pxPerBar) {
  if (!Number.isFinite(t)) return null;
  const n = barTimes.length;
  if (!n) return null;
  const i = lowerBound(barTimes, t);
  // Coordinates come from real bar times, not bar numbers: other series may add their own
  // points to the time scale, so bar i of this series is not always position i on the scale.
  const at = (k) => timeScale.timeToCoordinate(barTimes[k]);
  if (i < n && barTimes[i] === t) return at(i);
  if (i > 0 && i < n) {
    const t0 = barTimes[i - 1];
    const t1 = barTimes[i];
    const x0 = at(i - 1);
    const x1 = at(i);
    if (x0 == null || x1 == null) return null;
    // A segment that starts or ends inside a gap (overnight, weekend) snaps to the nearer bar
    // edge, so one day's line never stretches across the gap into the next session.
    if (t1 - t0 > barStep * 3) return (t - t0) <= barStep ? x0 + pxPerBar * ((t - t0) / barStep) : x1 - pxPerBar / 2;
    return x0 + ((t - t0) / (t1 - t0)) * (x1 - x0);
  }
  if (i === 0) {
    const x = at(0);
    return x == null ? null : x - ((barTimes[0] - t) / barStep) * pxPerBar;
  }
  const x = at(n - 1);
  return x == null ? null : x + ((t - barTimes[n - 1]) / barStep) * pxPerBar;
}

/** The usual gap between bars, in seconds (smallest gap among the newest 300 bars). */
export function estimateStep(barTimes) {
  let min = Infinity;
  const start = Math.max(1, barTimes.length - 300);
  for (let i = start; i < barTimes.length; i += 1) {
    const d = barTimes[i] - barTimes[i - 1];
    if (d > 0 && d < min) min = d;
  }
  return Number.isFinite(min) ? min : 60;
}

const DASH = { 0: [], 1: [2, 2], 2: [6, 4], 3: [10, 6], 4: [2, 6] };

class LevelsPaneView {
  constructor(source) { this._source = source; }

  update() {}

  zOrder() { return 'bottom'; }

  renderer() {
    const src = this._source;
    return {
      draw: (target) => {
        const segs = src._segments;
        const series = src._series;
        const chart = src._chart;
        if (!segs.length || !series || !chart) return;
        const barTimes = src._getBarTimes();
        if (!barTimes || !barTimes.length) return;
        const ts = chart.timeScale();
        const barStep = estimateStep(barTimes);
        const xa = ts.logicalToCoordinate(0);
        const xb = ts.logicalToCoordinate(1);
        const pxPerBar = xa != null && xb != null && xb > xa ? xb - xa : 6;
        const toX = (t) => timeToX(ts, barTimes, t, barStep, pxPerBar);
        target.useBitmapCoordinateSpace(({ context: ctx, bitmapSize, horizontalPixelRatio: hr, verticalPixelRatio: vr }) => {
          const width = bitmapSize.width / hr;
          ctx.save();
          ctx.font = `${Math.round(10 * vr)}px ${src._options.fontFamily}`;
          ctx.textBaseline = 'bottom';
          for (const s of segs) {
            const y = series.priceToCoordinate(s.price);
            if (y == null) continue;
            let x1 = s.from === -Infinity ? 0 : toX(s.from);
            let x2 = s.to === Infinity ? width : toX(s.to);
            if (x1 == null || x2 == null) continue;
            if (x2 < 0 || x1 > width || x2 <= x1) continue;
            x1 = Math.max(0, x1);
            x2 = Math.min(width, x2);
            const py = Math.round(y * vr) + 0.5;
            ctx.strokeStyle = s.color;
            ctx.lineWidth = Math.max(1, Math.round((s.lineWidth || 1) * hr));
            ctx.setLineDash((DASH[s.lineStyle] || []).map((v) => v * hr));
            ctx.beginPath();
            ctx.moveTo(Math.round(x1 * hr), py);
            ctx.lineTo(Math.round(x2 * hr), py);
            ctx.stroke();
            // Short label at the left of the segment, only when the segment is wide enough to read it
            if (s.label && x2 - x1 > 70) {
              ctx.fillStyle = s.color;
              ctx.textAlign = 'left';
              ctx.fillText(s.label, Math.round((x1 + 3) * hr), Math.round((y - 1) * vr));
            }
          }
          ctx.restore();
        });
      },
    };
  }
}

class LevelAxisView {
  constructor(source, seg) {
    this._source = source;
    this._seg = seg;
  }

  coordinate() {
    const y = this._source._series?.priceToCoordinate(this._seg.price);
    return y == null ? -1000 : y;
  }

  text() { return this._seg.axisText; }

  textColor() { return this._source._options.axisTextColor; }

  backColor() { return this._seg.color; }

  visible() { return true; }

  tickVisible() { return false; }
}

export class LevelSegmentsPrimitive {
  /**
   * @param {() => number[]} getBarTimes sorted ascending bar times of the chart
   * @param {{ axisTextColor?: string, fontFamily?: string }} [options]
   */
  constructor(getBarTimes, options = {}) {
    this._getBarTimes = typeof getBarTimes === 'function' ? getBarTimes : () => [];
    this._options = { axisTextColor: '#000000', fontFamily: 'sans-serif', ...options };
    this._chart = null;
    this._series = null;
    this._segments = [];
    this._axisViews = [];
    this._paneView = new LevelsPaneView(this);
    this._requestUpdate = null;
  }

  attached({ chart, series, requestUpdate }) {
    this._chart = chart;
    this._series = series;
    this._requestUpdate = requestUpdate;
  }

  detached() {
    this._chart = null;
    this._series = null;
    this._requestUpdate = null;
  }

  updateAllViews() {}

  paneViews() { return [this._paneView]; }

  priceAxisViews() { return this._axisViews; }

  /** segments: [{ from, to, price, color, lineWidth, lineStyle, label, axisLabel, axisText }] */
  setSegments(segments) {
    this._segments = Array.isArray(segments) ? segments : [];
    // A new array only when the labelled set changes (the library caches by array reference)
    this._axisViews = this._segments.filter((s) => s.axisLabel).map((s) => new LevelAxisView(this, s));
    if (this._requestUpdate) this._requestUpdate();
  }

  setOptions(options) {
    this._options = { ...this._options, ...options };
    if (this._requestUpdate) this._requestUpdate();
  }

  redraw() { if (this._requestUpdate) this._requestUpdate(); }
}

/**
 * Turns a list of levels into drawable segments.
 *
 * A level is `{ price, color, label, lineWidth, lineStyle, axisLabel, from, to, date, extend }`.
 * Where the line runs:
 * - `from` and `to` (seconds) when both are given;
 * - else `date` (any time inside a day): that day's trading hours when `session` is known,
 *   otherwise that whole day, both read on the clock of `clock`'s time zone;
 * - else the full width of the chart.
 * `extend` (seconds) lets the line run on past its end, for example into the empty space to
 * the right of today's candles.
 *
 * @param {Array<object>} levels
 * @param {{ clock?: object, session?: { openSeconds: number, closeSeconds: number } | null,
 *   formatPrice?: (price: number) => string, defaultColor?: string }} [context]
 */
export function levelsToSegments(levels, context = {}) {
  if (!Array.isArray(levels)) return [];
  const { clock = null, session = null, formatPrice = (p) => p.toFixed(2), defaultColor = '#9AA0A6' } = context;
  const out = [];
  for (const p of levels) {
    if (!p || typeof p.price !== 'number' || !Number.isFinite(p.price)) continue;
    let from = -Infinity;
    let to = Infinity;
    if (Number.isFinite(p.from) && Number.isFinite(p.to)) {
      from = p.from;
      to = p.to;
    } else if (Number.isFinite(p.date)) {
      const dayStart = clock ? clock.startOfDay(p.date) : Math.floor(p.date / DAY) * DAY;
      from = dayStart + (session ? session.openSeconds : 0);
      to = dayStart + (session ? session.closeSeconds : DAY);
    }
    if (Number.isFinite(to) && Number.isFinite(p.extend)) to += p.extend;
    const showAxis = p.axisLabel !== false;
    const label = p.label || '';
    out.push({
      from,
      to,
      price: p.price,
      color: p.color || defaultColor,
      lineWidth: p.lineWidth || 1,
      lineStyle: p.lineStyle || 0,
      label,
      axisLabel: showAxis,
      axisText: showAxis ? `${label ? `${label} ` : ''}${formatPrice(p.price)}` : '',
    });
  }
  return out;
}
