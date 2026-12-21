/**
 * Dashed vertical lines at given times, with an optional short label at the top.
 * Useful for day splits, expiry days, news times.
 *
 * A series primitive for lightweight-charts:
 *
 *   const lines = new VerticalLinesPrimitive([{ time: 1767225600, label: 'Open' }]);
 *   series.attachPrimitive(lines);
 *   lines.setLines([...]);
 *
 * A line is drawn only when its time is the time of a bar on the chart.
 */

class VerticalLinesPaneView {
  constructor(source) { this._source = source; }

  update() {}

  renderer() {
    const source = this._source;
    const lines = source._lines;
    const chart = source._chart;
    if (!lines.length || !chart) return null;
    return {
      draw: (target) => {
        target.useBitmapCoordinateSpace((scope) => {
          const { context: ctx, bitmapSize, horizontalPixelRatio, verticalPixelRatio } = scope;
          const timeScale = chart.timeScale();
          const fallback = source._options.color;
          lines.forEach(({ time, color, label }) => {
            const x = timeScale.timeToCoordinate(time);
            if (x === null || x === undefined) return;
            const px = Math.round(x * horizontalPixelRatio);
            if (px < 0 || px > bitmapSize.width) return;
            ctx.save();
            ctx.strokeStyle = color || fallback;
            ctx.lineWidth = Math.max(1, Math.round(horizontalPixelRatio));
            ctx.setLineDash([6 * verticalPixelRatio, 4 * verticalPixelRatio]);
            ctx.beginPath();
            ctx.moveTo(px, 0);
            ctx.lineTo(px, bitmapSize.height);
            ctx.stroke();
            if (label) {
              ctx.setLineDash([]);
              ctx.font = `${Math.round(10 * verticalPixelRatio)}px ${source._options.fontFamily}`;
              ctx.fillStyle = color || fallback;
              ctx.textAlign = 'center';
              ctx.fillText(String(label), px, 14 * verticalPixelRatio);
            }
            ctx.restore();
          });
        });
      },
    };
  }
}

export class VerticalLinesPrimitive {
  /**
   * @param {Array<{ time: number, color?: string, label?: string }>} [lines]
   * @param {{ color?: string, fontFamily?: string }} [options]
   */
  constructor(lines = [], options = {}) {
    this._lines = Array.isArray(lines) ? lines : [];
    this._options = { color: 'rgba(255, 193, 7, 0.7)', fontFamily: 'sans-serif', ...options };
    this._chart = null;
    this._series = null;
    this._requestUpdate = null;
    this._paneView = new VerticalLinesPaneView(this);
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

  setLines(lines) {
    this._lines = Array.isArray(lines) ? lines : [];
    if (this._requestUpdate) this._requestUpdate();
  }

  setOptions(options) {
    this._options = { ...this._options, ...options };
    if (this._requestUpdate) this._requestUpdate();
  }
}
