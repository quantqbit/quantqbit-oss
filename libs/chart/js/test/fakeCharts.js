// A stand-in for lightweight-charts that records what the component asks of it.
// jsdom has no canvas, so the real library cannot run in these tests; the browser test in
// examples/demo covers real drawing.

// `visibleRange`: the time range the fake time scale says is on screen (none by default)
export const state = { charts: [], markerLayers: [], visibleRange: null };

export const reset = () => {
  state.charts = [];
  state.markerLayers = [];
  state.visibleRange = null;
};

const makeSeries = (chart, type, options, pane) => {
  const series = {
    type,
    options: { ...options },
    pane: pane ?? 0,
    points: [],
    updates: [],
    primitives: [],
    priceLines: [],
    removed: false,
    setData(points) { series.points = points.map((p) => ({ ...p })); },
    data() { return series.points; },
    update(point) {
      series.updates.push({ ...point });
      const last = series.points[series.points.length - 1];
      if (last && point.time < last.time) throw new Error('Cannot update oldest data');
      if (last && last.time === point.time) series.points[series.points.length - 1] = { ...point };
      else series.points.push({ ...point });
    },
    applyOptions(next) { Object.assign(series.options, next); },
    attachPrimitive(primitive) {
      series.primitives.push(primitive);
      primitive.attached?.({ chart, series, requestUpdate: () => {} });
    },
    detachPrimitive(primitive) {
      series.primitives = series.primitives.filter((p) => p !== primitive);
      primitive.detached?.();
    },
    createPriceLine(lineOptions) {
      const line = { options: lineOptions };
      series.priceLines.push(line);
      return line;
    },
    removePriceLine(line) { series.priceLines = series.priceLines.filter((l) => l !== line); },
    priceToCoordinate: () => 10,
    coordinateToPrice: (y) => 100 + y,
  };
  return series;
};

export const createChart = (container, options) => {
  const handlers = { crosshair: null, click: null, range: null };
  const timeScale = {
    setVisibleLogicalRange: (range) => { chart.lastRange = range; },
    fitContent: () => { chart.fitCalls += 1; },
    getVisibleLogicalRange: () => null,
    getVisibleRange: () => state.visibleRange,
    scrollPosition: () => 0,
    scrollToPosition: () => {},
    scrollToRealTime: () => {},
    timeToCoordinate: () => 0,
    logicalToCoordinate: (i) => i * 10,
    subscribeVisibleLogicalRangeChange: (h) => { handlers.range = h; },
    unsubscribeVisibleLogicalRangeChange: () => { handlers.range = null; },
  };
  const chart = {
    container,
    options,
    handlers,
    series: [],
    removed: false,
    fitCalls: 0,
    lastRange: null,
    applied: [],
    addSeries(type, seriesOptions, pane) {
      const series = makeSeries(chart, type, seriesOptions, pane);
      chart.series.push(series);
      return series;
    },
    removeSeries(series) {
      series.removed = true;
      chart.series = chart.series.filter((s) => s !== series);
    },
    timeScale: () => timeScale,
    priceScale: () => ({ applyOptions: () => {} }),
    panes: () => [],
    applyOptions: (next) => { chart.applied.push(next); },
    subscribeCrosshairMove: (h) => { handlers.crosshair = h; },
    unsubscribeCrosshairMove: () => { handlers.crosshair = null; },
    subscribeClick: (h) => { handlers.click = h; },
    unsubscribeClick: () => { handlers.click = null; },
    remove: () => { chart.removed = true; },
  };
  state.charts.push(chart);
  return chart;
};

export const createSeriesMarkers = (series, markers, options) => {
  const layer = { series, markers, options, detached: false, detach() { layer.detached = true; } };
  state.markerLayers.push(layer);
  return layer;
};

export const CandlestickSeries = 'Candlestick';
export const LineSeries = 'Line';
export const AreaSeries = 'Area';
export const HistogramSeries = 'Histogram';
export const CrosshairMode = { Normal: 0, Magnet: 1 };
