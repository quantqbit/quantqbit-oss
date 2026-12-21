import { drawShapes } from './drawShapes.js';

/**
 * A drawing layer for a Lightweight Charts series.
 *
 *     const layer = new PatternShapesPrimitive(patternsToShapes(report.chart_patterns));
 *     series.attachPrimitive(layer);
 *     layer.setShapes(newShapes);      // redraws
 *     series.detachPrimitive(layer);   // removes it
 *
 * It needs nothing but the series it is attached to. It works with plain
 * Lightweight Charts and with any wrapper around it.
 */
export class PatternShapesPrimitive {
  /**
   * @param {Array<object>} [shapes]
   * @param {object} [options]  see DEFAULT_DRAW_OPTIONS in drawShapes.js
   */
  constructor(shapes = [], options = {}) {
    this._shapes = Array.isArray(shapes) ? shapes : [];
    this._options = { ...options };
    this._chart = null;
    this._series = null;
    this._requestUpdate = null;
    const source = this;
    const renderer = {
      draw(target) {
        const { _chart: chart, _series: series, _shapes: list } = source;
        if (!chart || !series || list.length === 0) return;
        target.useBitmapCoordinateSpace((scope) => {
          drawShapes(scope, { timeScale: chart.timeScale(), series }, list, source._options);
        });
      },
    };
    this._paneViews = [{ renderer: () => renderer }];
  }

  // --- Lightweight Charts series-primitive interface ---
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

  paneViews() {
    return this._paneViews;
  }

  // --- Public API ---
  /** Replace every shape and redraw. */
  setShapes(shapes) {
    this._shapes = Array.isArray(shapes) ? shapes : [];
    if (this._requestUpdate) this._requestUpdate();
  }

  /** The shapes currently drawn. */
  shapes() {
    return this._shapes;
  }

  /** Change drawing options (merged into the current ones) and redraw. */
  setOptions(options) {
    this._options = { ...this._options, ...options };
    if (this._requestUpdate) this._requestUpdate();
  }
}
