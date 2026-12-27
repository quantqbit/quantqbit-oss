import { forwardRef, memo, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import {
  AreaSeries,
  BarSeries,
  BaselineSeries,
  CandlestickSeries,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  createChart,
  createSeriesMarkers,
} from 'lightweight-charts';

import { createPanelStyles } from './dom/styles.js';
import { clearNode, createTooltip, fillLegend, fillTooltip, placeTooltip, styleTooltip } from './dom/panels.js';
import { formatCompact, formatValue, resolveFormatter } from './format/numbers.js';
import { deepEqual, useStableDeepValue, useStableList } from './hooks/useStableDeepValue.js';
import { computeEMA } from './indicators/ema.js';
import { computeFibonacci } from './indicators/fibonacci.js';
import { nextHeikinAshi, toHeikinAshi } from './indicators/heikinAshi.js';
import { toRenko } from './indicators/renko.js';
import {
  computeDevelopingVolumeProfile,
  computeFixedRangeVolumeProfile,
  computeRollingVolumeProfile,
  computeSessionVolumeProfiles,
  computeVolumeProfile,
} from './indicators/volumeProfile.js';
import { alignComparisonSeries, formatPercent } from './series/percentCompare.js';
import { LevelSegmentsPrimitive, levelsToSegments } from './primitives/LevelSegmentsPrimitive.js';
import { VerticalLinesPrimitive } from './primitives/VerticalLinesPrimitive.js';
import { VolumeProfilePrimitive } from './primitives/VolumeProfilePrimitive.js';
import { ensureStrictAscending, findByTime, lowerBoundByTime } from './series/ascending.js';
import { drawCandleSeries, mergeLiveCandles, tickIntoCandleSeries } from './series/candleSeries.js';
import { sameCandleArray, sameSeriesConfig, sameTimeArray } from './series/compare.js';
import { alignMarkersToSeriesData } from './series/markers.js';
import { resolveTheme } from './theme.js';
import { createCrosshairTimeFormatter, createTickMarkFormatter } from './time/axisLabels.js';
import { createClock, parseSession } from './time/clock.js';
import { bucketStart, timeframeToSeconds } from './time/timeframe.js';

const SERIES_TYPES = {
  line: LineSeries,
  area: AreaSeries,
  baseline: BaselineSeries,
  bars: BarSeries,
  histogram: HistogramSeries,
  candlestick: CandlestickSeries,
};

const DAY = 86400;
const OVERLAY_VOLUME_SCALE_ID = 'overlay-volume';
const EMPTY_LIST = Object.freeze([]);
const EMPTY_OBJECT = Object.freeze({});
const DEFAULT_SHORTCUTS = { fullscreen: 'q', volumeProfile: 'v', fibonacci: 'f' };
const EMPTY_BAR_TIMES = { src: null, len: -1, last: null, times: [] };

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// The caller's chart options are laid over ours one level deep, so `timeScale: { barSpacing: 8 }`
// changes the bar spacing and keeps our time labels.
const mergeOptions = (base, extra) => {
  const out = { ...base };
  Object.entries(extra || {}).forEach(([key, value]) => {
    out[key] = isPlainObject(value) && isPlainObject(base[key]) ? { ...base[key], ...value } : value;
  });
  return out;
};

const isOverlayBar = (bar) =>
  bar && Number.isFinite(bar.time) && Number.isFinite(bar.high) && Number.isFinite(bar.low) && Number.isFinite(bar.close);

/** Seconds since 1970 from seconds, milliseconds, a Date or a date string. */
const toEpochSeconds = (value) => {
  if (value instanceof Date) return Math.floor(value.getTime() / 1000);
  if (typeof value === 'string' && value.trim() !== '' && Number.isNaN(Number(value))) {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? NaN : Math.floor(parsed / 1000);
  }
  const n = Number(value);
  if (!Number.isFinite(n)) return NaN;
  return Math.floor(n > 1e11 ? n / 1000 : n);
};

/**
 * The series that prices, levels, markers and extra drawing layers belong to:
 * the `data` series when there is one, else the series marked `main`, else the first candle
 * series, else the first series on the right-hand price scale.
 */
const pickMainRef = (refs) => {
  if (refs.main?.series) return refs.main;
  const list = Object.values(refs).filter((r) => r?.series);
  return list.find((r) => r.isMain)
    || list.find((r) => r.type === 'candlestick' && r.pane === 0)
    || list.find((r) => r.scaleId === 'right' && r.pane === 0)
    || list[0]
    || null;
};

// Candles built from live prices exist only inside the chart. When the caller hands over a fresh
// list that ends earlier, the live candles after its last bar are kept - but only when the old
// list really continues the new one (it holds the new last bar).
const mergeLiveTail = (previous, sorted) => {
  const fetchedLast = sorted[sorted.length - 1]?.time;
  if (!previous || previous.length === 0 || fetchedLast == null) return sorted;
  if (!(previous[previous.length - 1].time > fetchedLast)) return sorted;
  const idx = findByTime(previous, fetchedLast);
  return idx >= 0 ? sorted.concat(previous.slice(idx + 1)) : sorted;
};

const readSeriesData = (series) => {
  try {
    return typeof series.data === 'function' ? series.data() : [];
  } catch (_) {
    return [];
  }
};

/**
 * Puts the caller's own content (from `renderTooltip` / `renderLegend`) into a panel.
 * A string is shown as text, never as markup. An element is placed as it is.
 */
const showOwnContent = (node, content, display) => {
  clearNode(node);
  if (typeof Node !== 'undefined' && content instanceof Node) node.appendChild(content);
  else node.textContent = String(content);
  node.style.display = display;
};

/**
 * Chart - a React chart on top of TradingView's Lightweight Charts.
 *
 * See the README for the full list of props and the methods on the ref.
 */
const Chart = forwardRef(function Chart({
  data: dataProp = null,
  series: seriesProp = null,
  chartType = 'candlestick',
  baselineValue = null,
  renkoOptions: renkoOptionsProp = null,
  comparisonMode = 'none',
  comparisonAnchor = 'first_visible',
  title = '',
  timeframe = '1min',
  timeZone = 'UTC',
  session: sessionProp = null,
  alignToSession = false,
  theme: themeProp = 'dark',
  priceFormat = 'plain',
  chartOptions: chartOptionsProp = EMPTY_OBJECT,
  levels: levelsProp = EMPTY_LIST,
  currentPrice = null,
  showPriceLine = true,
  priceLineOptions: priceLineOptionsProp = null,
  showFibonacci = false,
  showVolumeProfile = false,
  showVolume = false,
  showEMA = false,
  emaPeriod = 21,
  emaData: emaDataProp = null,
  overlayBars: overlayBarsProp = null,
  fibonacciLookback = 66,
  fibonacciLevels: fibonacciLevelsProp = null,
  volumeProfileLookback = 55,
  volumeProfileMode = 'lookback',
  volumeProfileRange: volumeProfileRangeProp = null,
  volumeProfileBins = 24,
  volumeProfileSource = null,
  volumeProfileOptions: volumeProfileOptionsProp = null,
  volumeProfileFormat = null,
  verticalLines: verticalLinesProp = null,
  markers: markersProp = null,
  markerSnapSeconds = null,
  markerSnapMode = 'floor',
  primitives: primitivesProp = null,
  paneStretch: paneStretchProp = null,
  showTooltip = true,
  showLegend = true,
  tooltipAnnotation = null,
  renderTooltip = null,
  renderLegend = null,
  tooltipStyle = null,
  legendStyle = null,
  keyboardShortcuts = false,
  strictDataCompare = false,
  loadMoreThreshold = 50,
  onDataUpdate = null,
  onChartClick = null,
  onFullscreenChange = null,
  onNeedOlderData = null,
  onNeedNewerData = null,
  onVisibleDatesChange = null,
  onError = null,
  className = undefined,
  containerStyle = EMPTY_OBJECT,
}, ref) {
  const isHeikinAshi = chartType === 'heikin_ashi';
  const isHollow = chartType === 'hollow_candlestick';
  const isBars = chartType === 'bars';
  const isRenko = chartType === 'renko';
  const isArea = chartType === 'area';
  const isBaseline = chartType === 'baseline';
  const isPercentCompare = comparisonMode === 'percent';
  const isOhlcChart = !isPercentCompare && (chartType === 'candlestick' || isHollow || isHeikinAshi || isBars || isRenko);
  const hasMain = Array.isArray(dataProp);

  // Object and array props keep their previous identity while their contents are unchanged, so
  // a caller that builds them inline does not make the chart rebuild on every render.
  const seriesConfig = useStableDeepValue(seriesProp);
  const chartOptions = useStableDeepValue(chartOptionsProp);
  const levels = useStableDeepValue(levelsProp);
  const emaData = useStableDeepValue(emaDataProp);
  const overlayBars = useStableDeepValue(overlayBarsProp);
  const verticalLines = useStableDeepValue(verticalLinesProp);
  const markers = useStableDeepValue(markersProp);
  const paneStretch = useStableDeepValue(paneStretchProp);
  const priceLineOptions = useStableDeepValue(priceLineOptionsProp);
  const fibonacciLevels = useStableDeepValue(fibonacciLevelsProp);
  const volumeProfileRange = useStableDeepValue(volumeProfileRangeProp);
  const volumeProfileOptions = useStableDeepValue(volumeProfileOptionsProp);
  const renkoOptions = useStableDeepValue(renkoOptionsProp);
  const primitives = useStableList(primitivesProp);
  const stableTheme = useStableDeepValue(themeProp);
  const theme = useMemo(() => resolveTheme(stableTheme), [stableTheme]);
  const stableSession = useStableDeepValue(sessionProp);
  const session = useMemo(() => parseSession(stableSession), [stableSession]);
  const clock = useMemo(() => {
    try {
      return createClock(timeZone);
    } catch (_) {
      return createClock('UTC'); // unknown zone: reported through onError below
    }
  }, [timeZone]);

  const dataPropRef = useRef(dataProp);
  if (strictDataCompare ? dataPropRef.current !== dataProp : !sameCandleArray(dataPropRef.current, dataProp)) {
    dataPropRef.current = dataProp;
  }
  const data = dataPropRef.current;

  const containerRef = useRef(null);
  const chartContainerRef = useRef(null);
  const legendRef = useRef(null);
  const tooltipRef = useRef(null);
  const chartRef = useRef(null);
  const seriesRefs = useRef({});
  const dataRef = useRef([]);
  const currentBarRef = useRef(null);
  // Heikin-Ashi candle of the bar before the one being built (live updates need it)
  const haPrevRef = useRef(null);
  const levelsRef = useRef(null);         // { chart, series, primitive }
  const verticalLinesRef = useRef(null);  // { series, primitive }
  const primitivesRef = useRef({ series: null, list: [] });
  const priceLineRef = useRef(null);      // { series, line }
  const fibSeriesRef = useRef([]);
  const vpSeriesRef = useRef([]);
  const vpPrimitiveRef = useRef(null);    // { series, primitive }
  const volumeSeriesRef = useRef(null);
  const emaSeriesRef = useRef(null);
  const resizeObserverRef = useRef(null);
  const handleResizeRef = useRef(null);
  const cleanupFunctionsRef = useRef([]);
  const isDisposedRef = useRef(false);
  const seriesSyncedRef = useRef({ chart: null, config: undefined });
  const dataAppliedRef = useRef({ chart: null, data: undefined });
  const barTimesCacheRef = useRef(EMPTY_BAR_TIMES);
  // The user's zoom and pan, kept across rebuilds (forgotten when the candle size changes)
  const userViewportRef = useRef(null);
  const hasUserInteractedRef = useRef(false);
  const prevScopeRef = useRef({ timeframe, chartType });
  const isAdjustingRangeRef = useRef(false);
  const adjustTokenRef = useRef(0);
  const lastOlderTriggerRef = useRef(0);
  const lastNewerTriggerRef = useRef(0);
  const lastVisibleDatesKeyRef = useRef('');
  const visibleDatesTimerRef = useRef(null);
  const scheduleVisibleDatesEmitRef = useRef(null);
  const vpUpdateTimerRef = useRef(null);
  const scheduleVpUpdateRef = useRef(null);
  const compareTimerRef = useRef(null);
  const scheduleCompareUpdateRef = useRef(null);
  const renkoResultRef = useRef(null);

  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showFib, setShowFib] = useState(showFibonacci);
  const [showVP, setShowVP] = useState(showVolumeProfile);
  // Bumped after every chart (re)build so the layers drawn on top are put back on the new chart
  const [chartGeneration, setChartGeneration] = useState(0);

  useEffect(() => { setShowFib(showFibonacci); }, [showFibonacci]);
  useEffect(() => { setShowVP(showVolumeProfile); }, [showVolumeProfile]);

  const timeframeSeconds = useMemo(() => timeframeToSeconds(timeframe) || 60, [timeframe]);

  // The latest value of everything the long-lived chart handlers read. Handlers are attached
  // once per chart; reading through this ref keeps them from holding stale values.
  const latest = useRef({});
  latest.current = {
    title,
    seriesConfig,
    levels,
    paneStretch,
    priceFormat,
    theme,
    clock,
    session,
    alignToSession,
    timeframeSeconds,
    isHeikinAshi,
    isOhlcChart,
    isPercentCompare,
    comparisonAnchor,
    chartType,
    showTooltip,
    showLegend,
    tooltipAnnotation,
    renderTooltip,
    renderLegend,
    tooltipStyle,
    volumeProfileFormat,
    loadMoreThreshold,
    onDataUpdate,
    onChartClick,
    onNeedOlderData,
    onNeedNewerData,
    onVisibleDatesChange,
    onError,
  };

  const reportError = useCallback((where, error) => {
    const handler = latest.current.onError;
    if (typeof handler === 'function') {
      try { handler(error, where); } catch (_) { /* the handler itself failed */ }
    }
  }, []);

  useEffect(() => {
    try {
      createClock(timeZone);
    } catch (error) {
      reportError('timeZone', error);
    }
  }, [timeZone, reportError]);

  // Moves the view without it counting as a pan by the user. lightweight-charts reports the
  // range change on its next paint, so the guard stays on for two animation frames.
  const setRangeQuietly = useCallback((timeScale, range) => {
    isAdjustingRangeRef.current = true;
    adjustTokenRef.current += 1;
    const token = adjustTokenRef.current;
    try {
      if (range) timeScale.setVisibleLogicalRange(range);
      else timeScale.fitContent();
    } catch (_) { /* chart disposed */ }
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (adjustTokenRef.current === token) isAdjustingRangeRef.current = false;
    }));
  }, []);

  // What the main series draws for a list of real candles (sorted). For Heikin-Ashi it also
  // seats haPrevRef on the candle before the last one, so live prices continue the same chain.
  const toMainSeriesData = (sortedData) => {
    if (isPercentCompare) {
      const seriesMap = { main: sortedData };
      if (seriesConfig && typeof seriesConfig === 'object') {
        Object.entries(seriesConfig).forEach(([id, cfg]) => {
          if (cfg && (cfg.pane ?? 0) === 0 && (cfg.priceScale ?? cfg.options?.priceScaleId ?? 'right') === 'right' && Array.isArray(cfg.data)) {
            seriesMap[id] = cfg.data;
          }
        });
      }
      const anchorOpt = typeof comparisonAnchor === 'number' ? comparisonAnchor : null;
      const aligned = alignComparisonSeries(seriesMap, { anchorTime: anchorOpt, primaryId: 'main' });
      return aligned.series.main || [];
    }
    if (chartType === 'candlestick' || isHollow || isBars) return sortedData;
    if (isHeikinAshi) {
      const ha = toHeikinAshi(sortedData);
      haPrevRef.current = ha.length >= 2 ? ha[ha.length - 2] : null;
      return ha;
    }
    if (isRenko) {
      const renko = toRenko(sortedData, renkoOptions || {});
      renkoResultRef.current = renko;
      return renko.bricks;
    }
    renkoResultRef.current = null;
    return sortedData
      .map((d) => ({ time: d.time, value: d.value ?? d.close }))
      .filter((d) => typeof d.value === 'number');
  };
  const toMainSeriesDataRef = useRef(toMainSeriesData);
  toMainSeriesDataRef.current = toMainSeriesData;

  // ── Price levels ────────────────────────────────────────────────────────────────────────

  // Sorted bar times of the price series, cached until the candles change
  const getBarTimes = useCallback(() => {
    const cache = barTimesCacheRef.current;
    const collect = (src, items) => {
      const last = items.length ? items[items.length - 1]?.time : null;
      if (cache.src === src && cache.len === items.length && cache.last === last) return cache.times;
      const times = [];
      let prev = -Infinity;
      for (let i = 0; i < items.length; i += 1) {
        const t = items[i]?.time;
        if (typeof t === 'number' && t > prev) { times.push(t); prev = t; }
      }
      barTimesCacheRef.current = { src, len: items.length, last, times };
      return times;
    };
    const bars = dataRef.current;
    if (seriesRefs.current.main && Array.isArray(bars) && bars.length > 0) return collect(bars, bars);
    const host = levelsRef.current?.series;
    return host ? collect(host, readSeriesData(host)) : [];
  }, []);

  const updateLevels = (chart) => {
    if (!chart || isDisposedRef.current) return;
    const host = pickMainRef(seriesRefs.current)?.series || null;
    let entry = levelsRef.current;
    if (entry && (entry.chart !== chart || entry.series !== host)) {
      try { entry.series.detachPrimitive(entry.primitive); } catch (_) { /* series already removed */ }
      entry = null;
      levelsRef.current = null;
    }
    if (!host) return;
    const segments = levelsToSegments(levels, {
      clock,
      session,
      formatPrice: (price) => formatValue(price, priceFormat),
      defaultColor: theme.mutedText,
    });
    if (!entry) {
      if (!segments.length) return;
      const primitive = new LevelSegmentsPrimitive(getBarTimes, { axisTextColor: theme.levelAxisText });
      try { host.attachPrimitive(primitive); } catch (_) { return; }
      entry = { chart, series: host, primitive };
      levelsRef.current = entry;
    }
    entry.primitive.setSegments(segments);
  };
  const updateLevelsRef = useRef(updateLevels);
  updateLevelsRef.current = updateLevels;

  // ── Series from the `series` prop ───────────────────────────────────────────────────────

  const detachSeriesMarkers = (seriesRef) => {
    if (seriesRef?.markersPrimitive) {
      try { seriesRef.markersPrimitive.detach(); } catch (_) { /* already gone */ }
      seriesRef.markersPrimitive = null;
    }
    if (seriesRef) seriesRef.markerList = null;
  };

  // Marker layers made from the `markers` prop, each with the markers it shows
  const propMarkerLayersRef = useRef([]);

  // Has every marker layer count its candles again. A layer remembers the position of each
  // marker on the time axis and is told only when its own series changes. So this runs after
  // anything else adds times to the axis or takes times away: the main candles, another series,
  // the volume bars, the moving average, the Fibonacci and volume-profile lines, a live price
  // that starts a new candle.
  const recountSeriesMarkers = () => {
    Object.values(seriesRefs.current).forEach((seriesRef) => {
      if (!seriesRef.markersPrimitive || !seriesRef.markerList) return;
      try { seriesRef.markersPrimitive.setMarkers(seriesRef.markerList); } catch (_) { /* layer already gone */ }
    });
    propMarkerLayersRef.current.forEach(({ layer, list }) => {
      try { layer.setMarkers(list); } catch (_) { /* layer already gone */ }
    });
  };
  const recountSeriesMarkersRef = useRef(recountSeriesMarkers);
  recountSeriesMarkersRef.current = recountSeriesMarkers;

  const removeConfiguredSeries = (chart, id) => {
    const seriesRef = seriesRefs.current[id];
    if (!seriesRef) return;
    detachSeriesMarkers(seriesRef);
    try { chart.removeSeries(seriesRef.series); } catch (_) { /* already removed */ }
    delete seriesRefs.current[id];
  };

  const applyPercentComparison = (chart, visibleFrom = null) => {
    if (!isPercentCompare || !chart || isDisposedRef.current) return;
    const seriesMap = {};
    if (seriesRefs.current.main && Array.isArray(dataRef.current) && dataRef.current.length > 0) {
      seriesMap.main = dataRef.current;
    }
    const config = seriesConfig;
    if (config && typeof config === 'object') {
      Object.entries(config).forEach(([id, cfg]) => {
        if (id === 'main' || !cfg || !Array.isArray(cfg.data)) return;
        const pane = Number.isInteger(cfg.pane) && cfg.pane >= 0 ? cfg.pane : 0;
        const scaleId = cfg.priceScale ?? cfg.options?.priceScaleId ?? 'right';
        if (pane === 0 && scaleId === 'right') seriesMap[id] = cfg.data;
      });
    }
    const keys = Object.keys(seriesMap);
    if (keys.length === 0) return;
    const explicitAnchor = typeof comparisonAnchor === 'number' ? comparisonAnchor : null;
    const effectiveVisible = explicitAnchor === null && comparisonAnchor === 'first_visible' ? visibleFrom : null;
    const aligned = alignComparisonSeries(seriesMap, {
      anchorTime: explicitAnchor,
      visibleFrom: effectiveVisible,
      primaryId: seriesMap.main ? 'main' : keys[0],
    });
    keys.forEach((id) => {
      const refEntry = seriesRefs.current[id];
      const pts = aligned.series[id];
      if (!refEntry?.series || !Array.isArray(pts)) return;
      try {
        refEntry.series.setData(pts);
        refEntry.prevLen = pts.length;
        refEntry.lastTime = pts.length ? pts[pts.length - 1].time : null;
      } catch (error) {
        reportError('comparison', error);
      }
    });
  };
  const applyPercentComparisonRef = useRef(applyPercentComparison);
  applyPercentComparisonRef.current = applyPercentComparison;

  const describeSeries = (cfg) => {
    const type = isPercentCompare && (cfg.pane ?? 0) === 0 && (cfg.priceScale ?? cfg.options?.priceScaleId ?? 'right') === 'right'
      ? 'line'
      : (cfg.type || 'line');
    const scaleId = cfg.priceScale ?? cfg.options?.priceScaleId ?? 'right';
    const pane = Number.isInteger(cfg.pane) && cfg.pane >= 0 ? cfg.pane : 0;
    const isPrice = type === 'candlestick' || (scaleId === 'right' && pane === 0);
    const format = isPercentCompare && pane === 0 && scaleId === 'right'
      ? formatPercent
      : (cfg.format ?? (isPrice ? priceFormat : 'compact'));
    return { type, scaleId, pane, format };
  };

  const addConfiguredSeries = (chart, id, cfg) => {
    const { type, scaleId, pane, format } = describeSeries(cfg);
    const SeriesType = SERIES_TYPES[type];
    if (!SeriesType) {
      reportError('series', new Error(`Unknown series type "${type}" for series "${id}"`));
      return null;
    }
    const formatter = resolveFormatter(format);
    const options = {
      ...cfg.options,
      priceScaleId: scaleId,
      ...(cfg.title != null && { title: String(cfg.title) }),
      ...(formatter && !cfg.options?.priceFormat && {
        priceFormat: { type: 'custom', formatter, minMove: 0.01 },
      }),
    };
    const series = chart.addSeries(SeriesType, options, pane);
    return {
      id,
      series,
      type,
      scaleId,
      pane,
      format,
      isMain: !!cfg.main,
      label: cfg.label ?? cfg.title ?? id,
      markersPrimitive: null,
      prevLen: 0,
      lastTime: null,
    };
  };

  // Creates, updates and removes series so the chart matches the `series` prop.
  const syncSeries = (chart) => {
    const config = seriesConfig;
    const synced = seriesSyncedRef.current;
    const sameWork = synced.chart === chart && synced.config === config
      && synced.priceFormat === priceFormat && synced.paneStretch === paneStretch;
    if (sameWork) return;
    seriesSyncedRef.current = { chart, config, priceFormat, paneStretch };

    const wanted = config && typeof config === 'object' ? Object.keys(config).filter((id) => id !== 'main' && config[id]) : [];

    Object.keys(seriesRefs.current).forEach((id) => {
      if (id !== 'main' && !wanted.includes(id)) removeConfiguredSeries(chart, id);
    });

    let populatedFromEmpty = false;
    wanted.forEach((id) => {
      const cfg = config[id];
      let seriesRef = seriesRefs.current[id];
      const want = describeSeries(cfg);

      // A changed type, price scale or pane needs a new series
      if (seriesRef && (seriesRef.type !== want.type || seriesRef.scaleId !== want.scaleId || seriesRef.pane !== want.pane)) {
        removeConfiguredSeries(chart, id);
        seriesRef = null;
      }

      if (!seriesRef) {
        try {
          seriesRef = addConfiguredSeries(chart, id, cfg);
        } catch (error) {
          reportError('series', error);
          seriesRef = null;
        }
        if (!seriesRef) return;
        seriesRefs.current[id] = seriesRef;
      } else {
        seriesRef.isMain = !!cfg.main;
        seriesRef.label = cfg.label ?? cfg.title ?? id;
        try {
          if (cfg.options) seriesRef.series.applyOptions(cfg.options);
          if (seriesRef.format !== want.format && !cfg.options?.priceFormat) {
            const formatter = resolveFormatter(want.format);
            seriesRef.series.applyOptions({
              priceFormat: formatter
                ? { type: 'custom', formatter, minMove: 0.01 }
                : { type: 'price', precision: 2, minMove: 0.01 },
            });
          }
        } catch (_) { /* ignore */ }
        seriesRef.format = want.format;
      }

      const hadNoData = (seriesRef.prevLen || 0) === 0;
      const isCompareTarget = isPercentCompare && seriesRef.pane === 0 && seriesRef.scaleId === 'right';
      try {
        if (isCompareTarget) {
          // Populated together with all compared series via applyPercentComparison below
          seriesRef.prevLen = Array.isArray(cfg.data) ? cfg.data.length : 0;
          seriesRef.lastTime = seriesRef.prevLen ? cfg.data[seriesRef.prevLen - 1].time : null;
        } else if (seriesRef.type === 'candlestick') {
          drawCandleSeries(seriesRef, mergeLiveCandles(cfg.data, seriesRef), cfg.heikinAshi);
          seriesRef.prevLen = seriesRef.candles.length;
          seriesRef.lastTime = seriesRef.prevLen ? seriesRef.candles[seriesRef.prevLen - 1].time : null;
        } else {
          const points = Array.isArray(cfg.data) ? cfg.data : [];
          seriesRef.series.setData(points);
          seriesRef.prevLen = points.length;
          seriesRef.lastTime = points.length ? points[points.length - 1].time : null;
        }
        if (hadNoData && seriesRef.prevLen > 0) populatedFromEmpty = true;
      } catch (error) {
        reportError('series', error);
      }

      detachSeriesMarkers(seriesRef);
    });

    // Markers of each series. A marker layer counts candles from the left edge when it is made,
    // and is not told when another series adds times in between. So the layers are made only
    // now, when the time axis holds the times of every series.
    wanted.forEach((id) => {
      const cfg = config[id];
      const seriesRef = seriesRefs.current[id];
      if (!seriesRef || !Array.isArray(cfg.markers) || cfg.markers.length === 0) return;
      try {
        const aligned = alignMarkersToSeriesData(cfg.markers, readSeriesData(seriesRef.series));
        if (aligned.length > 0) {
          seriesRef.markersPrimitive = createSeriesMarkers(seriesRef.series, aligned);
          seriesRef.markerList = aligned;
        }
      } catch (error) {
        reportError('markers', error);
      }
    });

    // The left price scale is shown only while a series uses it (unless the caller decided)
    if (chartOptions?.leftPriceScale?.visible === undefined) {
      const usesLeft = Object.values(seriesRefs.current).some((r) => r.scaleId === 'left');
      try { chart.applyOptions({ leftPriceScale: { visible: usesLeft } }); } catch (_) { /* ignore */ }
    }

    // Relative pane heights, once every series has found its pane
    if (Array.isArray(paneStretch) && typeof chart.panes === 'function') {
      try {
        chart.panes().forEach((pane, i) => {
          const factor = paneStretch[i];
          if (Number.isFinite(factor) && factor > 0) pane.setStretchFactor(factor);
        });
      } catch (_) { /* older builds without panes */ }
    }

    // A chart that was waiting for its first points: fit them into view
    if (populatedFromEmpty && !seriesRefs.current.main) {
      setRangeQuietly(chart.timeScale(), null);
      try {
        chart.applyOptions({ rightPriceScale: { autoScale: true, scaleMargins: { top: 0.08, bottom: 0.08 } } });
      } catch (_) { /* ignore */ }
    }

    if (isPercentCompare) {
      let visibleFrom = null;
      if (comparisonAnchor === 'first_visible') {
        try { visibleFrom = chart.timeScale().getVisibleRange()?.from ?? null; } catch (_) { /* ignore */ }
      }
      applyPercentComparisonRef.current(chart, visibleFrom);
    }

    updateLevelsRef.current(chart);
  };
  const syncSeriesRef = useRef(syncSeries);
  syncSeriesRef.current = syncSeries;

  // ── Build the chart ─────────────────────────────────────────────────────────────────────

  useEffect(() => {
    const container = chartContainerRef.current;
    if (!container) return undefined;

    // A new candle size makes the old zoom meaningless (bar 500 of 1-minute candles is not
    // bar 500 of daily candles), and the old candles must not leak into the new chart.
    const scope = prevScopeRef.current;
    const scopeChanged = scope.timeframe !== timeframe || scope.chartType !== chartType;
    if (scope.timeframe !== timeframe) {
      userViewportRef.current = null;
      hasUserInteractedRef.current = false;
    }
    prevScopeRef.current = { timeframe, chartType };

    const sortedInitial = ensureStrictAscending(data || []);
    dataRef.current = scopeChanged ? sortedInitial : mergeLiveTail(dataRef.current, sortedInitial);
    currentBarRef.current = null;
    haPrevRef.current = null;
    barTimesCacheRef.current = EMPTY_BAR_TIMES;
    lastVisibleDatesKeyRef.current = '';
    cleanupFunctionsRef.current = [];
    isDisposedRef.current = false;

    const labelContext = { clock, getTimeframeSeconds: () => latest.current.timeframeSeconds };
    const chart = createChart(container, mergeOptions({
      width: container.clientWidth || 800,
      height: container.clientHeight || 400,
      layout: {
        background: { type: 'solid', color: theme.background },
        textColor: theme.text,
      },
      leftPriceScale: {
        visible: false,
        borderVisible: false,
        scaleMargins: { top: 0.1, bottom: 0.1 },
      },
      rightPriceScale: {
        visible: true,
        borderVisible: true,
        borderColor: theme.border,
        scaleMargins: { top: 0.12, bottom: 0.08 }, // room at the top for markers
        autoScale: true,
        minimumWidth: 60,
        entireTextOnly: true,
      },
      crosshair: { mode: CrosshairMode.Normal },
      timeScale: {
        timeVisible: true,
        secondsVisible: false,
        borderColor: theme.border,
        barSpacing: 12,
        rightOffset: 5,
        fixLeftEdge: false,
        fixRightEdge: false,
        lockVisibleTimeRangeOnResize: true,
        shiftVisibleRangeOnNewBar: true,
        minBarSpacing: 3,
        tickMarkFormatter: createTickMarkFormatter(labelContext),
      },
      localization: {
        timeFormatter: createCrosshairTimeFormatter(labelContext),
      },
      grid: {
        vertLines: { color: theme.grid },
        horzLines: { color: theme.grid },
      },
    }, chartOptions));
    chartRef.current = chart;
    seriesRefs.current = {};
    seriesSyncedRef.current = { chart: null, config: undefined };

    // The `data` series
    if (hasMain) {
      const effectiveFormat = isPercentCompare ? formatPercent : priceFormat;
      const formatter = resolveFormatter(effectiveFormat);
      const customFormat = formatter ? { priceFormat: { type: 'custom', formatter, minMove: 0.01 } } : {};
      let mainSeries;
      let mainKind = 'line';
      if (isPercentCompare) {
        mainSeries = chart.addSeries(LineSeries, {
          color: theme.line,
          lineWidth: 2,
          priceScaleId: 'right',
          ...customFormat,
        });
        mainKind = 'line';
      } else if (isBars) {
        mainSeries = chart.addSeries(BarSeries, {
          upColor: theme.up,
          downColor: theme.down,
          priceScaleId: 'right',
          ...customFormat,
        });
        mainKind = 'bars';
      } else if (isHollow) {
        mainSeries = chart.addSeries(CandlestickSeries, {
          upColor: 'transparent',
          downColor: theme.down,
          borderUpColor: theme.up,
          borderDownColor: theme.down,
          borderVisible: true,
          wickUpColor: theme.up,
          wickDownColor: theme.down,
          priceScaleId: 'right',
          ...customFormat,
        });
        mainKind = 'candlestick';
      } else if (isOhlcChart) {
        mainSeries = chart.addSeries(CandlestickSeries, {
          upColor: theme.up,
          downColor: theme.down,
          borderVisible: false,
          wickUpColor: theme.up,
          wickDownColor: theme.down,
          priceScaleId: 'right',
          ...customFormat,
        });
        mainKind = 'candlestick';
      } else if (isArea) {
        mainSeries = chart.addSeries(AreaSeries, {
          lineColor: theme.line,
          topColor: theme.areaTop || 'rgba(76, 154, 255, 0.32)',
          bottomColor: theme.areaBottom || 'rgba(76, 154, 255, 0.02)',
          lineWidth: 2,
          priceScaleId: 'right',
          ...customFormat,
        });
        mainKind = 'area';
      } else if (isBaseline) {
        const firstBar = dataRef.current[0];
        const baseVal = Number.isFinite(Number(baselineValue)) && baselineValue !== null
          ? Number(baselineValue)
          : Number(firstBar?.close ?? firstBar?.value ?? 0);
        mainSeries = chart.addSeries(BaselineSeries, {
          baseValue: { type: 'price', price: baseVal },
          topLineColor: theme.baselineTopLine || theme.up,
          topFillColor1: theme.baselineTopFill1 || 'rgba(38, 166, 154, 0.28)',
          topFillColor2: theme.baselineTopFill2 || 'rgba(38, 166, 154, 0.02)',
          bottomLineColor: theme.baselineBottomLine || theme.down,
          bottomFillColor1: theme.baselineBottomFill1 || 'rgba(239, 83, 80, 0.02)',
          bottomFillColor2: theme.baselineBottomFill2 || 'rgba(239, 83, 80, 0.28)',
          lineWidth: 2,
          priceScaleId: 'right',
          ...customFormat,
        });
        mainKind = 'baseline';
      } else {
        mainSeries = chart.addSeries(LineSeries, {
          color: theme.line,
          lineWidth: 2,
          priceScaleId: 'right',
          ...customFormat,
        });
        mainKind = 'line';
      }
      seriesRefs.current.main = {
        id: 'main', series: mainSeries, type: mainKind, scaleId: 'right', pane: 0, format: effectiveFormat, isMain: true, label: '',
      };
      mainSeries.setData(toMainSeriesDataRef.current(dataRef.current));
      const last = dataRef.current[dataRef.current.length - 1];
      currentBarRef.current = last ? { ...last } : null;
    }
    dataAppliedRef.current = { chart, data };

    // The `series` prop
    syncSeriesRef.current(chart);
    if (isPercentCompare) {
      let visibleFrom = null;
      if (comparisonAnchor === 'first_visible') {
        try { visibleFrom = chart.timeScale().getVisibleRange()?.from ?? null; } catch (_) { /* ignore */ }
      }
      applyPercentComparisonRef.current(chart, visibleFrom);
    }

    updateLevelsRef.current(chart);

    // First view
    const timeScale = chart.timeScale();
    if (hasMain && dataRef.current.length > 0) {
      const recentCandlesToShow = 100;
      const leftPadding = 5;
      const rightPadding = 15;
      const minVisibleBars = 60;
      const totalCandles = dataRef.current.length;
      const endIndex = totalCandles - 1;
      const barsToShow = Math.max(minVisibleBars, Math.min(totalCandles, recentCandlesToShow));

      const setViewport = (ts) => {
        const saved = hasUserInteractedRef.current ? userViewportRef.current : null;
        const range = saved?.logicalRange;
        const rangeInBounds = range && Number.isFinite(range.from) && Number.isFinite(range.to)
          && range.from < totalCandles - 1 && range.to > 0;
        if (saved?.isUserPanned && rangeInBounds) {
          setRangeQuietly(ts, range);
        } else {
          setRangeQuietly(ts, {
            from: Math.max(0, endIndex - barsToShow + 1) - leftPadding,
            to: endIndex + rightPadding,
          });
        }
      };
      setViewport(timeScale);
      requestAnimationFrame(() => {
        if (isDisposedRef.current || chartRef.current !== chart) return;
        try {
          // Not when the list has already grown (older candles loaded in the meantime)
          if (dataRef.current.length === totalCandles) setViewport(timeScale);
          chart.applyOptions({ rightPriceScale: { autoScale: true, scaleMargins: { top: 0.08, bottom: 0.08 } } });
        } catch (_) { /* disposed */ }
      });
    } else if (Object.keys(seriesRefs.current).length > 0) {
      setRangeQuietly(timeScale, null);
      requestAnimationFrame(() => {
        if (isDisposedRef.current || chartRef.current !== chart) return;
        try {
          setRangeQuietly(timeScale, null);
          chart.applyOptions({ rightPriceScale: { autoScale: true, scaleMargins: { top: 0.08, bottom: 0.08 } } });
        } catch (_) { /* disposed */ }
      });
    }

    // Tooltip and legend
    if (!tooltipRef.current) tooltipRef.current = createTooltip(container);
    const tooltip = tooltipRef.current;
    styleTooltip(tooltip, theme);

    const crosshairMoveHandler = (param) => {
      const now = latest.current;
      const outside = !param.point || param.point.x < 0 || param.point.y < 0;
      if (outside) {
        tooltip.style.display = 'none';
        fillLegend(legendRef.current, null, {});
        return;
      }

      const refs = seriesRefs.current;
      const mainRef = refs.main;
      const formatPrice = (value) => formatValue(value, now.isPercentCompare ? formatPercent : now.priceFormat);
      let realBar = null;
      if (mainRef && typeof param.time === 'number') {
        if (now.chartType === 'renko' && renkoResultRef.current?.bricks?.length) {
          const bricks = renkoResultRef.current.bricks;
          const bIdx = findByTime(bricks, param.time);
          const brick = bIdx >= 0 ? bricks[bIdx] : null;
          realBar = brick ? (dataRef.current[brick.sourceEndIndex] || null) : null;
        } else {
          realBar = dataRef.current[findByTime(dataRef.current, param.time)] || null;
        }
      }

      if (now.showLegend && now.isOhlcChart && realBar && Number.isFinite(realBar.open)) {
        let ownLegend;
        if (typeof now.renderLegend === 'function') {
          try {
            ownLegend = now.renderLegend({ bar: realBar, heikinAshi: now.isHeikinAshi, theme: now.theme, format: formatPrice });
          } catch (error) { reportError('renderLegend', error); }
        }
        if (ownLegend === false) {
          fillLegend(legendRef.current, null, {});
        } else if (ownLegend != null && legendRef.current) {
          showOwnContent(legendRef.current, ownLegend, 'flex');
        } else {
          fillLegend(legendRef.current, realBar, {
            theme: now.theme,
            format: formatPrice,
            prefix: now.isHeikinAshi ? 'Price' : '',
          });
        }
      }

      if (!now.showTooltip) {
        tooltip.style.display = 'none';
        return;
      }

      let note = null;
      if (typeof now.tooltipAnnotation === 'function') {
        try { note = now.tooltipAnnotation(param.time); } catch (error) { reportError('tooltipAnnotation', error); }
      }
      const noteHostId = pickMainRef(refs)?.id;
      const rows = [];
      const seen = { main: null, series: [] };
      if (now.title) rows.push({ text: String(now.title), color: now.theme.accent });

      if (mainRef) {
        const drawn = param.seriesData.get(mainRef.series);
        if (drawn) {
          seen.main = { drawn, bar: realBar };
          if (now.isHeikinAshi) {
            // The candles drawn are Heikin-Ashi; the real close is shown too
            rows.push({ text: `HA O: ${formatPrice(drawn.open)}` });
            rows.push({ text: `HA H: ${formatPrice(drawn.high)}` });
            rows.push({ text: `HA L: ${formatPrice(drawn.low)}` });
            rows.push({ text: `HA C: ${formatPrice(drawn.close)}` });
            if (realBar && typeof realBar.close === 'number') rows.push({ text: `Price: ${formatPrice(realBar.close)}`, note });
          } else if (now.chartType === 'candlestick' || now.chartType === 'hollow_candlestick' || now.chartType === 'bars' || now.chartType === 'renko') {
            rows.push({ text: `O: ${formatPrice(drawn.open)}` });
            rows.push({ text: `H: ${formatPrice(drawn.high)}` });
            rows.push({ text: `L: ${formatPrice(drawn.low)}` });
            rows.push({ text: `C: ${formatPrice(drawn.close)}`, note });
          } else {
            rows.push({ text: `Price: ${formatPrice(drawn.value)}`, note });
          }
        }
      }

      Object.values(refs).forEach((seriesRef) => {
        if (seriesRef.id === 'main') return;
        const drawn = param.seriesData.get(seriesRef.series);
        if (!drawn) return;
        // Candle series show the real close (Heikin-Ashi draws averaged values)
        const real = seriesRef.type === 'candlestick' && typeof param.time === 'number'
          ? seriesRef.candles?.[findByTime(seriesRef.candles, param.time)]
          : null;
        const value = real?.close ?? drawn.value ?? drawn.close;
        seen.series.push({ id: seriesRef.id, label: seriesRef.label, type: seriesRef.type, drawn, bar: real || null, value });
        rows.push({
          text: `${seriesRef.label}: ${formatValue(value, seriesRef.format)}`,
          note: seriesRef.id === noteHostId ? note : null,
        });
      });

      let ownTooltip;
      if (typeof now.renderTooltip === 'function') {
        try {
          ownTooltip = now.renderTooltip({
            time: param.time,
            point: param.point,
            title: now.title,
            chartType: now.chartType,
            heikinAshi: now.isHeikinAshi,
            main: seen.main,
            series: seen.series,
            note,
            rows,
            theme: now.theme,
          });
        } catch (error) { reportError('renderTooltip', error); }
      }
      if (ownTooltip === false || (ownTooltip == null && rows.length === 0)) {
        tooltip.style.display = 'none';
        return;
      }
      if (ownTooltip != null) showOwnContent(tooltip, ownTooltip, 'block');
      else fillTooltip(tooltip, rows);
      if (now.tooltipStyle) Object.assign(tooltip.style, now.tooltipStyle);
      tooltip.style.display = 'block';
      placeTooltip(tooltip, container, param.point);
    };
    chart.subscribeCrosshairMove(crosshairMoveHandler);
    cleanupFunctionsRef.current.push(() => {
      try { chart.unsubscribeCrosshairMove(crosshairMoveHandler); } catch (_) { /* disposed */ }
    });

    // Reports which calendar days are on screen (plus a quarter screen either side), debounced.
    // Works from the visible time range, not bar numbers: other series can add their own time
    // points, so bar i of the candles is not always position i on the time scale.
    const scheduleVisibleDatesEmit = () => {
      if (typeof latest.current.onVisibleDatesChange !== 'function') return;
      if (visibleDatesTimerRef.current) clearTimeout(visibleDatesTimerRef.current);
      visibleDatesTimerRef.current = setTimeout(() => {
        visibleDatesTimerRef.current = null;
        if (isDisposedRef.current) return;
        const handler = latest.current.onVisibleDatesChange;
        const bars = dataRef.current;
        if (typeof handler !== 'function' || !bars || bars.length === 0) return;
        let range = null;
        try { range = timeScale.getVisibleRange(); } catch (_) { return; }
        if (!range || typeof range.from !== 'number' || typeof range.to !== 'number') return;
        const zone = latest.current.clock;
        const i0 = lowerBoundByTime(bars, range.from);
        const i1 = Math.min(bars.length - 1, Math.max(i0, lowerBoundByTime(bars, range.to + 1) - 1));
        const pad = Math.ceil((i1 - i0 + 1) / 4);
        const fromIdx = Math.max(0, i0 - pad);
        const toIdx = Math.min(bars.length - 1, i1 + pad);
        const dates = new Set();
        // Bars of one day sit together: jump to the first bar of the next day each step
        let i = fromIdx;
        while (i <= toIdx) {
          const t = bars[i]?.time;
          if (typeof t !== 'number') { i += 1; continue; }
          dates.add(zone.dateString(t));
          const nextDayStart = zone.startOfDay(zone.startOfDay(t) + DAY + 7200);
          const j = lowerBoundByTime(bars, nextDayStart);
          i = j > i ? j : i + 1;
        }
        const sortedDates = Array.from(dates).sort();
        const key = sortedDates.join(',');
        if (key && key !== lastVisibleDatesKeyRef.current) {
          lastVisibleDatesKeyRef.current = key;
          handler(sortedDates);
        }
      }, 250);
    };
    scheduleVisibleDatesEmitRef.current = scheduleVisibleDatesEmit;

    // Remembers the user's pan and zoom, and asks for more data near either edge
    const visibleRangeChangeHandler = (logicalRange) => {
      if (!logicalRange || isAdjustingRangeRef.current) return;
      const scrollPosition = timeScale.scrollPosition();
      userViewportRef.current = {
        logicalRange,
        scrollPosition,
        isUserPanned: scrollPosition < -2,
        timestamp: Date.now(),
      };
      hasUserInteractedRef.current = true;

      const totalBars = dataRef.current ? dataRef.current.length : 0;
      if (totalBars === 0) return;
      scheduleVisibleDatesEmit();
      if (typeof scheduleVpUpdateRef.current === 'function') scheduleVpUpdateRef.current();
      if (typeof scheduleCompareUpdateRef.current === 'function') scheduleCompareUpdateRef.current();

      const now = latest.current;
      const threshold = typeof now.loadMoreThreshold === 'number' ? now.loadMoreThreshold : 50;
      const stamp = Date.now();
      if (logicalRange.from < threshold && typeof now.onNeedOlderData === 'function'
        && stamp - lastOlderTriggerRef.current >= 150) {
        lastOlderTriggerRef.current = stamp;
        now.onNeedOlderData();
      }
      if (logicalRange.to > totalBars - threshold && typeof now.onNeedNewerData === 'function'
        && stamp - lastNewerTriggerRef.current >= 150) {
        lastNewerTriggerRef.current = stamp;
        now.onNeedNewerData();
      }
    };
    if (isPercentCompare && comparisonAnchor === 'first_visible') {
      let lastCompareRun = Date.now();
      scheduleCompareUpdateRef.current = () => {
        const elapsed = Date.now() - lastCompareRun;
        const run = () => {
          if (isDisposedRef.current || chartRef.current !== chart) return;
          let visFrom = null;
          try { visFrom = chart.timeScale().getVisibleRange()?.from ?? null; } catch (_) { return; }
          applyPercentComparisonRef.current(chart, visFrom);
        };
        if (elapsed >= 80) {
          lastCompareRun = Date.now();
          run();
        } else if (!compareTimerRef.current) {
          compareTimerRef.current = setTimeout(() => {
            compareTimerRef.current = null;
            lastCompareRun = Date.now();
            run();
          }, 80 - elapsed);
        }
      };
    } else {
      scheduleCompareUpdateRef.current = null;
    }

    timeScale.subscribeVisibleLogicalRangeChange(visibleRangeChangeHandler);
    cleanupFunctionsRef.current.push(() => {
      if (visibleDatesTimerRef.current) {
        clearTimeout(visibleDatesTimerRef.current);
        visibleDatesTimerRef.current = null;
      }
      if (vpUpdateTimerRef.current) {
        clearTimeout(vpUpdateTimerRef.current);
        vpUpdateTimerRef.current = null;
      }
      if (compareTimerRef.current) {
        clearTimeout(compareTimerRef.current);
        compareTimerRef.current = null;
      }
      scheduleCompareUpdateRef.current = null;
      try { timeScale.unsubscribeVisibleLogicalRangeChange(visibleRangeChangeHandler); } catch (_) { /* disposed */ }
    });

    // Follow the size of the container
    const handleResize = () => {
      if (isDisposedRef.current || chartRef.current !== chart || !chartContainerRef.current) return;
      const rect = chartContainerRef.current.getBoundingClientRect();
      const width = Math.floor(rect.width);
      const height = Math.floor(rect.height);
      if (!(width > 0) || !(height > 0)) return;
      requestAnimationFrame(() => {
        if (isDisposedRef.current || chartRef.current !== chart) return;
        try {
          const visibleRange = timeScale.getVisibleLogicalRange();
          const scrollPosition = timeScale.scrollPosition();
          chart.applyOptions({ width, height });
          if (visibleRange) setRangeQuietly(timeScale, visibleRange);
          else if (typeof scrollPosition === 'number') timeScale.scrollToPosition(scrollPosition, false);
        } catch (_) { /* disposed */ }
      });
    };
    handleResizeRef.current = handleResize;

    let resizeTimeout;
    const debouncedResize = () => {
      if (resizeTimeout) clearTimeout(resizeTimeout);
      resizeTimeout = setTimeout(handleResize, 50);
    };
    window.addEventListener('resize', debouncedResize);
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserverRef.current = new ResizeObserver((entries) => {
        const entry = entries[0];
        if (!entry || isDisposedRef.current) return;
        const { width, height } = entry.contentRect;
        if (width > 0 && height > 0) debouncedResize();
      });
      resizeObserverRef.current.observe(container);
    }
    const initialFrame = requestAnimationFrame(handleResize);
    cleanupFunctionsRef.current.push(() => {
      handleResizeRef.current = null;
      if (resizeTimeout) clearTimeout(resizeTimeout);
      window.removeEventListener('resize', debouncedResize);
      cancelAnimationFrame(initialFrame);
      if (resizeObserverRef.current) {
        try { resizeObserverRef.current.disconnect(); } catch (_) { /* ignore */ }
        resizeObserverRef.current = null;
      }
    });

    // Clicks: the price and time under the pointer
    const chartClickHandler = (param) => {
      const handler = latest.current.onChartClick;
      if (typeof handler !== 'function' || !param.point) return;
      const mainSeries = pickMainRef(seriesRefs.current)?.series;
      if (!mainSeries) return;
      try {
        const price = mainSeries.coordinateToPrice(param.point.y);
        if (price != null && Number.isFinite(price)) handler({ price, time: param.time, point: param.point });
      } catch (_) { /* series disposed */ }
    };
    chart.subscribeClick(chartClickHandler);
    cleanupFunctionsRef.current.push(() => {
      try { chart.unsubscribeClick(chartClickHandler); } catch (_) { /* disposed */ }
    });

    setChartGeneration((g) => g + 1);

    return () => {
      isDisposedRef.current = true;
      cleanupFunctionsRef.current.forEach((cleanup) => {
        try { cleanup(); } catch (_) { /* ignore */ }
      });
      cleanupFunctionsRef.current = [];

      Object.values(seriesRefs.current).forEach(detachSeriesMarkers);
      const attached = primitivesRef.current;
      attached.list.forEach((primitive) => {
        try { attached.series?.detachPrimitive(primitive); } catch (_) { /* ignore */ }
      });
      primitivesRef.current = { series: null, list: [] };

      try { chart.remove(); } catch (_) { /* ignore */ }
      if (chartRef.current === chart) chartRef.current = null;

      seriesRefs.current = {};
      seriesSyncedRef.current = { chart: null, config: undefined };
      levelsRef.current = null;
      priceLineRef.current = null;
      verticalLinesRef.current = null;
      currentBarRef.current = null;
      haPrevRef.current = null;
      barTimesCacheRef.current = EMPTY_BAR_TIMES;
      fibSeriesRef.current = [];
      vpSeriesRef.current = [];
      vpPrimitiveRef.current = null;
      volumeSeriesRef.current = null;
      emaSeriesRef.current = null;
    };
    // `data` and the series are read here only to fill a new chart; later changes are applied
    // by the effects below without rebuilding it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chartType, isPercentCompare, comparisonAnchor, baselineValue, renkoOptions, timeframe, chartOptions, theme, clock, priceFormat, hasMain, setRangeQuietly]);

  // Remove the tooltip box when the component goes away
  useEffect(() => () => {
    const tooltip = tooltipRef.current;
    if (tooltip?.parentNode) tooltip.parentNode.removeChild(tooltip);
    tooltipRef.current = null;
  }, []);

  // Apply `series` changes without rebuilding the chart
  useEffect(() => {
    if (!chartRef.current || isDisposedRef.current) return;
    syncSeriesRef.current(chartRef.current);
  }, [seriesConfig, paneStretch, priceFormat, chartGeneration]);

  // Apply `levels` changes without rebuilding the chart
  useEffect(() => {
    if (!chartRef.current || isDisposedRef.current) return;
    updateLevelsRef.current(chartRef.current);
  }, [levels, session, chartGeneration]);

  // ── Current price line ──────────────────────────────────────────────────────────────────

  useEffect(() => {
    if (!chartRef.current || isDisposedRef.current) return undefined;

    const removeLine = () => {
      const entry = priceLineRef.current;
      if (!entry) return;
      try { entry.series.removePriceLine(entry.line); } catch (_) { /* already removed */ }
      priceLineRef.current = null;
    };

    const price = Number(currentPrice);
    if (!showPriceLine || currentPrice === null || currentPrice === '' || !Number.isFinite(price)) {
      removeLine();
      return undefined;
    }

    const drawLine = () => {
      const series = pickMainRef(seriesRefs.current)?.series;
      if (!series) return false;
      removeLine();
      try {
        const line = series.createPriceLine({
          color: theme.priceLine,
          lineWidth: 2,
          lineStyle: 0,
          axisLabelVisible: true,
          title: '',
          ...priceLineOptions,
          price,
        });
        priceLineRef.current = { series, line };
        return true;
      } catch (error) {
        reportError('priceLine', error);
        return false;
      }
    };

    // The series may not exist yet on the first pass: try once more shortly after
    let retryTimer = null;
    if (!drawLine()) {
      retryTimer = setTimeout(() => {
        if (!isDisposedRef.current) drawLine();
      }, 100);
    }
    return () => {
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [currentPrice, showPriceLine, priceLineOptions, theme, seriesConfig, chartGeneration, reportError]);

  // ── Live prices ─────────────────────────────────────────────────────────────────────────

  // Start time of the candle a live price belongs to
  const tickBarTime = useCallback((time, lastBarTime) => {
    const now = latest.current;
    const size = now.timeframeSeconds;
    if (size >= DAY) {
      // Daily and longer candles: stay in the newest candle while it still covers this moment
      if (lastBarTime != null && time >= lastBarTime) {
        const sameCandle = size === DAY
          ? now.clock.dayIndex(time) === now.clock.dayIndex(lastBarTime)
          : time < lastBarTime + size;
        if (sameCandle) return lastBarTime;
      }
      return now.clock.startOfDay(time);
    }
    const offset = now.clock.offsetSeconds(time);
    const sessionOpen = now.alignToSession && now.session ? now.session.openSeconds : null;
    return bucketStart(time + offset, size, sessionOpen) - offset;
  }, []);

  const pushTick = useCallback((tick, seriesId) => {
    if (isDisposedRef.current || !tick) return;
    try {
      const time = toEpochSeconds(tick.time ?? tick.timestamp);
      const price = Number(tick.price ?? tick.value ?? tick.close);
      if (!Number.isFinite(time) || !Number.isFinite(price)) return;

      const refs = seriesRefs.current;
      const target = seriesId != null ? refs[seriesId] : pickMainRef(refs);
      if (!target?.series) return;

      if (target.id !== 'main') {
        const barTime = tickBarTime(time, target.lastTime);
        const lastTimeBefore = target.lastTime;
        if (target.type === 'candlestick') {
          tickIntoCandleSeries(target, barTime, price);
          const count = target.candles?.length || 0;
          target.lastTime = count ? target.candles[count - 1].time : target.lastTime;
        } else if (target.lastTime == null || barTime >= target.lastTime) {
          target.series.update({ time: barTime, value: price });
          target.lastTime = barTime;
        }
        // A new candle can be a new time on the axis
        if (target.lastTime !== lastTimeBefore) recountSeriesMarkersRef.current();
        return;
      }

      const now = latest.current;
      const bars = dataRef.current;
      const lastDataTime = bars.length > 0 ? bars[bars.length - 1].time : null;
      const barTime = tickBarTime(time, lastDataTime);
      // A price for a candle older than the newest one is dropped
      if (lastDataTime != null && barTime < lastDataTime) return;

      // Pick up the newest candle when it is the one this price belongs to
      if (!currentBarRef.current && bars.length > 0 && bars[bars.length - 1].time === barTime) {
        currentBarRef.current = { ...bars[bars.length - 1] };
      }

      const mainSeries = target.series;
      const heikin = now.isHeikinAshi;

      if (!currentBarRef.current || currentBarRef.current.time !== barTime) {
        // The candle that just finished becomes the "previous" Heikin-Ashi candle
        if (heikin && currentBarRef.current) {
          haPrevRef.current = nextHeikinAshi(haPrevRef.current, currentBarRef.current) || haPrevRef.current;
        }
        const newBar = now.isOhlcChart
          ? { time: barTime, open: price, high: price, low: price, close: price }
          : { time: barTime, value: price };
        currentBarRef.current = newBar;

        const prevLast = bars.length > 0 ? bars[bars.length - 1] : null;
        if (!prevLast || newBar.time > prevLast.time) {
          bars.push(newBar);
        } else if (newBar.time === prevLast.time) {
          bars[bars.length - 1] = newBar;
        } else {
          bars.push(newBar);
          dataRef.current = ensureStrictAscending(bars);
        }
        if (now.chartType === 'renko' || now.isPercentCompare) {
          mainSeries.setData(toMainSeriesDataRef.current(dataRef.current));
        } else {
          mainSeries.update(heikin ? (nextHeikinAshi(haPrevRef.current, newBar) || newBar) : newBar);
        }
        // A new candle can be a new time on the axis
        recountSeriesMarkersRef.current();
        if (typeof now.onDataUpdate === 'function') now.onDataUpdate(dataRef.current);
        return;
      }

      const bar = currentBarRef.current;
      if (now.isOhlcChart) {
        bar.high = Math.max(bar.high, price);
        bar.low = Math.min(bar.low, price);
        bar.close = price;
        if (bars.length > 0) bars[bars.length - 1] = { ...bar };
        if (now.chartType === 'renko') {
          mainSeries.setData(toMainSeriesDataRef.current(dataRef.current));
        } else {
          mainSeries.update(heikin ? (nextHeikinAshi(haPrevRef.current, bar) || bar) : { ...bar });
        }
      } else {
        bar.value = price;
        if (bars.length > 0) bars[bars.length - 1] = { ...bar };
        if (now.isPercentCompare) {
          mainSeries.setData(toMainSeriesDataRef.current(dataRef.current));
        } else {
          mainSeries.update({ time: bar.time, value: price });
        }
      }
    } catch (error) {
      reportError('pushTick', error);
    }
  }, [tickBarTime, reportError]);

  // ── Apply `data` changes without rebuilding the chart ───────────────────────────────────

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || isDisposedRef.current) return;
    const mainRef = seriesRefs.current.main;
    if (!mainRef?.series) return;
    // The chart was just built from this very list: nothing to apply. The days on screen are
    // still reported, so the first report does not wait for the user to scroll.
    if (dataAppliedRef.current.chart === chart && dataAppliedRef.current.data === data) {
      if (data && data.length > 0 && typeof scheduleVisibleDatesEmitRef.current === 'function') {
        scheduleVisibleDatesEmitRef.current();
      }
      return;
    }
    dataAppliedRef.current = { chart, data };

    // An empty list clears the chart, so the next live price starts a fresh run of candles
    if (!data || data.length === 0) {
      try { mainRef.series.setData([]); } catch (_) { /* ignore */ }
      dataRef.current = [];
      currentBarRef.current = null;
      haPrevRef.current = null;
      recountSeriesMarkersRef.current();
      return;
    }

    try {
      const prevData = dataRef.current || [];
      const prevFirstTime = prevData.length > 0 ? prevData[0].time : null;
      const prevLastTime = prevData.length > 0 ? prevData[prevData.length - 1].time : null;
      const timeScale = chart.timeScale();
      const currentRange = timeScale.getVisibleLogicalRange();

      const sortedData = mergeLiveTail(prevData, ensureStrictAscending(data));
      if (sortedData.length === 0) return;
      dataRef.current = sortedData;
      mainRef.series.setData(toMainSeriesDataRef.current(sortedData));
      recountSeriesMarkersRef.current();
      // Seat the "candle being built" on the new last bar, so the next live price is compared
      // with the right candle
      currentBarRef.current = { ...sortedData[sortedData.length - 1] };

      // The view moves only on the first load, when older candles arrive on the left, or when
      // the current view would show no candles at all.
      const didPrepend = prevFirstTime != null && sortedData[0].time < prevFirstTime;
      const isFirstRealLoad = prevData.length <= 2; // nothing yet, or one or two live candles that came before the history
      const rangeOffScreen = currentRange && (currentRange.from >= sortedData.length - 1 || currentRange.to <= 0);
      // Later days added on the right (scrolling forward through history): keep the view on
      // the bars it showed instead of jumping to the newest day.
      const zone = latest.current.clock;
      const appendedLaterDay = !isFirstRealLoad && !didPrepend && prevLastTime != null
        && zone.dayIndex(sortedData[sortedData.length - 1].time) > zone.dayIndex(prevLastTime);

      if (appendedLaterDay && currentRange && !rangeOffScreen) {
        setRangeQuietly(timeScale, { from: currentRange.from, to: currentRange.to });
      } else if (didPrepend && currentRange && !isFirstRealLoad) {
        const prependedCount = lowerBoundByTime(sortedData, prevFirstTime);
        const shifted = { from: currentRange.from + prependedCount, to: currentRange.to + prependedCount };
        setRangeQuietly(timeScale, shifted);
        if (userViewportRef.current) userViewportRef.current = { ...userViewportRef.current, logicalRange: shifted };
      } else if (isFirstRealLoad || rangeOffScreen) {
        if (sortedData.length > 150) {
          // A long history on first load: show the recent bars instead of squeezing everything in
          const endIdx = sortedData.length - 1;
          setRangeQuietly(timeScale, { from: Math.max(0, endIdx - 149) - 5, to: endIdx + 15 });
        } else {
          setRangeQuietly(timeScale, null);
        }
        try {
          chart.applyOptions({ rightPriceScale: { autoScale: true, scaleMargins: { top: 0.08, bottom: 0.08 } } });
        } catch (_) { /* ignore */ }
      }

      if (latest.current.isPercentCompare) {
        let visibleFrom = null;
        if (latest.current.comparisonAnchor === 'first_visible') {
          try { visibleFrom = chart.timeScale().getVisibleRange()?.from ?? null; } catch (_) { /* ignore */ }
        }
        applyPercentComparisonRef.current(chart, visibleFrom);
      }

      updateLevelsRef.current(chart);
      if (typeof scheduleVisibleDatesEmitRef.current === 'function') scheduleVisibleDatesEmitRef.current();
    } catch (error) {
      reportError('data', error);
    }
  }, [data, setRangeQuietly, reportError]);

  // ── Fullscreen ──────────────────────────────────────────────────────────────────────────

  const toggleFullscreen = useCallback(async () => {
    const node = containerRef.current;
    if (!node) return;
    try {
      if (document.fullscreenElement === node) await document.exitFullscreen();
      else await node.requestFullscreen();
    } catch (error) {
      reportError('fullscreen', error);
    }
  }, [reportError]);

  const onFullscreenChangeRef = useRef(onFullscreenChange);
  onFullscreenChangeRef.current = onFullscreenChange;
  useEffect(() => {
    let wasFullscreen = false;
    const handleChange = () => {
      const isFs = !!containerRef.current && document.fullscreenElement === containerRef.current;
      if (isFs === wasFullscreen) return; // some other element changed
      wasFullscreen = isFs;
      setIsFullscreen(isFs);
      if (typeof onFullscreenChangeRef.current === 'function') onFullscreenChangeRef.current(isFs);
      setTimeout(() => handleResizeRef.current?.(), 100);
    };
    document.addEventListener('fullscreenchange', handleChange);
    return () => document.removeEventListener('fullscreenchange', handleChange);
  }, []);

  // ── Keyboard shortcuts (off unless asked for; only while the chart has focus) ───────────

  const shortcuts = useMemo(() => {
    if (!keyboardShortcuts) return null;
    return keyboardShortcuts === true ? DEFAULT_SHORTCUTS : { ...DEFAULT_SHORTCUTS, ...keyboardShortcuts };
  }, [keyboardShortcuts]);

  const handleKeyDown = useCallback((event) => {
    if (!shortcuts || event.ctrlKey || event.metaKey || event.altKey) return;
    const tag = event.target?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || event.target?.isContentEditable) return;
    const key = String(event.key || '').toLowerCase();
    if (!key) return;
    if (key === shortcuts.fullscreen) {
      event.preventDefault();
      toggleFullscreen();
    } else if (key === shortcuts.volumeProfile) {
      event.preventDefault();
      setShowVP((prev) => !prev);
    } else if (key === shortcuts.fibonacci) {
      event.preventDefault();
      setShowFib((prev) => !prev);
    }
  }, [shortcuts, toggleFullscreen]);

  // ── Methods on the ref ──────────────────────────────────────────────────────────────────

  useImperativeHandle(ref, () => ({
    pushTick,
    updatePoint: (seriesId, point) => {
      const target = seriesRefs.current[seriesId];
      if (!target?.series || !point) return;
      try {
        const isNewTime = point.time !== target.lastTime;
        target.series.update(point);
        if (typeof point.time === 'number') target.lastTime = point.time;
        if (isNewTime) recountSeriesMarkersRef.current();
      } catch (error) {
        reportError('updatePoint', error);
      }
    },
    getChart: () => chartRef.current,
    getSeries: (seriesId) => {
      if (seriesId != null) return seriesRefs.current[seriesId]?.series || null;
      const out = {};
      Object.entries(seriesRefs.current).forEach(([id, entry]) => { out[id] = entry.series; });
      return out;
    },
    getMainSeries: () => pickMainRef(seriesRefs.current)?.series || null,
    getContainer: () => chartContainerRef.current,
    getBars: () => dataRef.current,
    // A cheap "did the candles change" check for layers drawn on top (no copy of the bars)
    getBarsInfo: () => {
      const bars = dataRef.current || [];
      return { length: bars.length, last: bars.length ? bars[bars.length - 1].time : 0 };
    },
    toggleFibonacci: () => setShowFib((prev) => !prev),
    toggleVolumeProfile: () => setShowVP((prev) => !prev),
    toggleFullscreen,
    resize: () => handleResizeRef.current?.(),
    fitContent: () => {
      if (chartRef.current) setRangeQuietly(chartRef.current.timeScale(), null);
    },
    scrollToRealTime: () => {
      try { chartRef.current?.timeScale().scrollToRealTime(); } catch (_) { /* disposed */ }
    },
  }), [pushTick, toggleFullscreen, setRangeQuietly, reportError]);

  // ── Fibonacci, volume profile, volume bars, moving average ──────────────────────────────

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || isDisposedRef.current) return;
    const mainSeries = pickMainRef(seriesRefs.current)?.series || null;

    // The caller's overlayBars are used in full; otherwise the chart's own candles
    const hasOverlayBars = Array.isArray(overlayBars);
    const sourceBars = hasOverlayBars ? overlayBars : (isOhlcChart ? dataRef.current : []);
    const bars = (sourceBars || []).filter(isOverlayBar);

    const removeAll = (list) => {
      list.forEach((series) => {
        try { chart.removeSeries(series); } catch (_) { /* already removed */ }
      });
    };
    removeAll(fibSeriesRef.current);
    fibSeriesRef.current = [];
    removeAll(vpSeriesRef.current);
    vpSeriesRef.current = [];
    if (vpPrimitiveRef.current) {
      try { vpPrimitiveRef.current.series.detachPrimitive(vpPrimitiveRef.current.primitive); } catch (_) { /* already detached */ }
      vpPrimitiveRef.current = null;
    }

    const addLevelLine = (store, { color, lineWidth, lineStyle, title, lastValueVisible, startTime, endTime, price }) => {
      try {
        const series = chart.addSeries(LineSeries, {
          color,
          lineWidth,
          lineStyle,
          priceScaleId: 'right',
          lastValueVisible,
          priceLineVisible: false,
          crosshairMarkerVisible: false,
          title,
        });
        series.setData([{ time: startTime, value: price }, { time: endTime, value: price }]);
        store.push(series);
      } catch (error) {
        reportError('overlay', error);
      }
    };

    if (showFib) {
      const fibBars = hasOverlayBars ? bars : bars.slice(-Math.max(2, fibonacciLookback));
      const ownLevels = Array.isArray(fibonacciLevels) && fibonacciLevels.length > 0;
      const fib = ownLevels ? computeFibonacci(fibBars, fibonacciLevels) : computeFibonacci(fibBars);
      if (fib) {
        fib.levels.forEach(({ color, label, price }) => {
          addLevelLine(fibSeriesRef.current, {
            color, lineWidth: 1, lineStyle: 2, title: label, lastValueVisible: false, startTime: fib.startTime, endTime: fib.endTime, price,
          });
        });
      }
    }

    // Volume profile needs per-candle volume or an explicit external volumeSource
    const hasExternalVolume = volumeProfileSource != null;
    const vpOpts = {
      bins: volumeProfileBins,
      ...(volumeProfileOptions || {}),
      volumeSource: volumeProfileSource,
    };
    const throttleMs = Number.isFinite(vpOpts.throttleMs) ? Math.max(0, vpOpts.throttleMs) : 80;
    const makeVpFormatter = () => (value) => {
      const own = latest.current.volumeProfileFormat;
      if (typeof own === 'function') return own(value);
      return (resolveFormatter(priceFormat === 'indian' ? 'indian' : 'compact') || formatCompact)(value);
    };
    const ensureVpPrimitive = () => {
      if (!mainSeries) return null;
      if (vpPrimitiveRef.current?.series === mainSeries) return vpPrimitiveRef.current.primitive;
      const primitive = new VolumeProfilePrimitive({
        buyColor: theme.profileBuy,
        sellColor: theme.profileSell,
        pocColor: theme.profilePointOfControl || theme.pointOfControl,
        textColor: theme.profileText,
        showHVN: !!vpOpts.showHVN,
        showLVN: !!vpOpts.showLVN,
        showDeveloping: !!vpOpts.showDeveloping,
        showNakedPOC: !!vpOpts.showNakedPOC,
        formatVolume: makeVpFormatter(),
      });
      mainSeries.attachPrimitive(primitive);
      vpPrimitiveRef.current = { series: mainSeries, primitive };
      return primitive;
    };
    const barsHaveVolume = (list) => hasExternalVolume || list.some((bar) => bar.volume > 0);
    const drawVpLines = (profile, startTime, endTime) => {
      removeAll(vpSeriesRef.current);
      vpSeriesRef.current = [];
      if (!profile || !(startTime < endTime)) return;
      const line = { lineStyle: 2, lineWidth: 1, lastValueVisible: true, startTime, endTime };
      addLevelLine(vpSeriesRef.current, { ...line, color: theme.valueAreaHigh, title: 'VAH', price: profile.vah });
      addLevelLine(vpSeriesRef.current, { ...line, color: theme.valueAreaLow, title: 'VAL', price: profile.val });
      addLevelLine(vpSeriesRef.current, { ...line, color: theme.pointOfControl, title: 'POC', price: profile.poc, lineWidth: 2, lineStyle: 0 });
    };

    scheduleVpUpdateRef.current = null;
    if (vpUpdateTimerRef.current) {
      clearTimeout(vpUpdateTimerRef.current);
      vpUpdateTimerRef.current = null;
    }

    if (showVP && bars.length >= 2) {
      try {
        if (volumeProfileMode === 'session' && barsHaveVolume(bars)) {
          const sessionResult = computeSessionVolumeProfiles(bars, {
            ...vpOpts,
            timeZone: clock.timeZone,
            session,
          });
          if (sessionResult.sessions.length > 0 && mainSeries) {
            const primitive = ensureVpPrimitive();
            primitive?.setData(null);
            primitive?.setSessions(sessionResult.sessions);
            if (vpOpts.showNakedPOC) primitive?.setNakedPOCs(sessionResult.nakedPOCs);
            const lastSess = sessionResult.sessions[sessionResult.sessions.length - 1];
            drawVpLines(lastSess.profile, lastSess.startTime, lastSess.endTime);
          }
        } else if (volumeProfileMode === 'fixed' && volumeProfileRange && barsHaveVolume(bars)) {
          const fixed = computeFixedRangeVolumeProfile(bars, {
            ...vpOpts,
            fromTime: volumeProfileRange.from,
            toTime: volumeProfileRange.to,
          });
          if (fixed && fixed.maxVolume > 0 && fixed.startTime < fixed.endTime) {
            const primitive = ensureVpPrimitive();
            primitive?.setData(fixed, { startTime: fixed.startTime, endTime: fixed.endTime });
            if (vpOpts.showDeveloping) {
              const sIdx = lowerBoundByTime(bars, fixed.startTime);
              const eIdx = lowerBoundByTime(bars, fixed.endTime + 1);
              primitive?.setDeveloping(computeDevelopingVolumeProfile(bars.slice(sIdx, eIdx), vpOpts));
            }
            drawVpLines(fixed, fixed.startTime, fixed.endTime);
          }
        } else if (volumeProfileMode === 'rolling' && barsHaveVolume(bars)) {
          const win = Math.max(2, vpOpts.windowBars ?? volumeProfileLookback);
          const rolling = computeRollingVolumeProfile(bars, { ...vpOpts, windowBars: win });
          const tailBars = bars.slice(-win);
          const tailProfile = tailBars.length >= 2 ? computeVolumeProfile(tailBars, vpOpts) : null;
          if (tailProfile && tailProfile.maxVolume > 0) {
            const primitive = ensureVpPrimitive();
            primitive?.setData(tailProfile);
            if (rolling.length > 0) {
              primitive?.setOptions({ showDeveloping: true });
              primitive?.setDeveloping(rolling);
            }
            drawVpLines(tailProfile, tailBars[0].time, tailBars[tailBars.length - 1].time);
          }
        } else if (volumeProfileMode === 'visible' && barsHaveVolume(bars)) {
          const updateVisibleProfile = () => {
            if (isDisposedRef.current || chartRef.current !== chart) return;
            let range = null;
            try { range = chart.timeScale().getVisibleRange(); } catch (_) { return; }
            let slice = bars;
            if (range && typeof range.from === 'number' && typeof range.to === 'number') {
              const i0 = lowerBoundByTime(bars, range.from);
              const i1 = lowerBoundByTime(bars, range.to + 1);
              if (i1 - i0 >= 2) slice = bars.slice(i0, i1);
            }
            if (slice.length < 2 || !barsHaveVolume(slice)) return;
            const profile = computeVolumeProfile(slice, vpOpts);
            if (!profile || !(profile.maxVolume > 0)) return;
            const primitive = ensureVpPrimitive();
            primitive?.setData(profile);
            if (vpOpts.showDeveloping) primitive?.setDeveloping(computeDevelopingVolumeProfile(slice, vpOpts));
            drawVpLines(profile, slice[0].time, slice[slice.length - 1].time);
          };
          updateVisibleProfile();
          let lastRun = Date.now();
          scheduleVpUpdateRef.current = () => {
            const elapsed = Date.now() - lastRun;
            if (elapsed >= throttleMs) {
              lastRun = Date.now();
              updateVisibleProfile();
            } else if (!vpUpdateTimerRef.current) {
              vpUpdateTimerRef.current = setTimeout(() => {
                vpUpdateTimerRef.current = null;
                lastRun = Date.now();
                updateVisibleProfile();
              }, throttleMs - elapsed);
            }
          };
        } else {
          // Default 'lookback' mode (100% backwards-compatible)
          const vpBars = hasOverlayBars ? bars : bars.slice(-Math.max(10, volumeProfileLookback));
          if (vpBars.length >= 10 && barsHaveVolume(vpBars)) {
            const profile = computeVolumeProfile(vpBars, vpOpts);
            const startTime = vpBars[0].time;
            const endTime = vpBars[vpBars.length - 1].time;
            if (profile && profile.maxVolume > 0 && startTime < endTime) {
              const primitive = ensureVpPrimitive();
              primitive?.setData(profile);
              if (vpOpts.showDeveloping) primitive?.setDeveloping(computeDevelopingVolumeProfile(vpBars, vpOpts));
              drawVpLines(profile, startTime, endTime);
            }
          }
        }
      } catch (error) {
        reportError('overlay', error);
      }
    }

    // Volume bars along the bottom of the price pane
    const volumeData = showVolume
      ? bars
        .filter((bar) => Number.isFinite(bar.volume) && bar.volume > 0)
        .map((bar) => ({
          time: bar.time,
          value: bar.volume,
          color: bar.close >= (bar.open ?? bar.close) ? theme.volumeUp : theme.volumeDown,
        }))
      : [];
    if (volumeData.length > 0) {
      try {
        if (!volumeSeriesRef.current) {
          volumeSeriesRef.current = chart.addSeries(HistogramSeries, {
            priceScaleId: OVERLAY_VOLUME_SCALE_ID,
            priceFormat: { type: 'volume' },
            lastValueVisible: false,
            priceLineVisible: false,
          });
          chart.priceScale(OVERLAY_VOLUME_SCALE_ID).applyOptions({ scaleMargins: { top: 0.8, bottom: 0 } });
        }
        volumeSeriesRef.current.setData(volumeData);
      } catch (error) {
        reportError('overlay', error);
      }
    } else if (volumeSeriesRef.current) {
      try { chart.removeSeries(volumeSeriesRef.current); } catch (_) { /* already removed */ }
      volumeSeriesRef.current = null;
    }

    // Moving average: the caller's points, else worked out from the closes when showEMA is on
    const emaPoints = emaData?.length ? emaData : (showEMA ? computeEMA(bars, emaPeriod) : []);
    if (emaPoints.length > 0) {
      try {
        if (!emaSeriesRef.current) {
          emaSeriesRef.current = chart.addSeries(LineSeries, {
            color: theme.ema,
            lineWidth: 1,
            priceScaleId: 'right',
            lastValueVisible: false,
            priceLineVisible: false,
            crosshairMarkerVisible: false,
            title: `EMA ${emaPeriod}`,
          });
        }
        emaSeriesRef.current.setData(emaPoints);
      } catch (error) {
        reportError('overlay', error);
      }
    } else if (emaSeriesRef.current) {
      try { chart.removeSeries(emaSeriesRef.current); } catch (_) { /* already removed */ }
      emaSeriesRef.current = null;
    }

    // These lines and bars have times of their own, and removing them takes times away
    recountSeriesMarkersRef.current();
  }, [showFib, showVP, showVolume, showEMA, emaPeriod, emaData, overlayBars, data, isOhlcChart, seriesConfig,
    fibonacciLookback, fibonacciLevels, volumeProfileLookback, volumeProfileMode, volumeProfileRange,
    volumeProfileBins, volumeProfileSource, volumeProfileOptions, clock, session, theme, priceFormat,
    chartGeneration, reportError]);

  // ── Vertical lines ──────────────────────────────────────────────────────────────────────

  useEffect(() => {
    if (!chartRef.current || isDisposedRef.current) return;
    const mainSeries = pickMainRef(seriesRefs.current)?.series || null;
    const wanted = Array.isArray(verticalLines) && verticalLines.length > 0;
    const entry = verticalLinesRef.current;
    if (entry && (!wanted || entry.series !== mainSeries)) {
      try { entry.series.detachPrimitive(entry.primitive); } catch (_) { /* already gone */ }
      verticalLinesRef.current = null;
    }
    if (!wanted || !mainSeries) return;
    if (verticalLinesRef.current) {
      verticalLinesRef.current.primitive.setOptions({ color: theme.verticalLine });
      verticalLinesRef.current.primitive.setLines(verticalLines);
      return;
    }
    try {
      const primitive = new VerticalLinesPrimitive(verticalLines, { color: theme.verticalLine });
      mainSeries.attachPrimitive(primitive);
      verticalLinesRef.current = { series: mainSeries, primitive };
    } catch (error) {
      reportError('verticalLines', error);
    }
  }, [verticalLines, seriesConfig, theme, chartGeneration, reportError]);

  // ── Extra drawing layers from the `primitives` prop ─────────────────────────────────────

  useEffect(() => {
    if (!chartRef.current || isDisposedRef.current) return;
    const mainSeries = pickMainRef(seriesRefs.current)?.series || null;
    const wanted = Array.isArray(primitives) ? primitives.filter(Boolean) : [];
    const current = primitivesRef.current;

    if (current.series && current.series !== mainSeries) {
      current.list.forEach((primitive) => {
        try { current.series.detachPrimitive(primitive); } catch (_) { /* already gone */ }
      });
      current.list = [];
    }
    current.series = mainSeries;
    if (!mainSeries) return;

    current.list.filter((primitive) => !wanted.includes(primitive)).forEach((primitive) => {
      try { mainSeries.detachPrimitive(primitive); } catch (_) { /* already gone */ }
    });
    const kept = current.list.filter((primitive) => wanted.includes(primitive));
    wanted.forEach((primitive) => {
      if (kept.includes(primitive)) return;
      try {
        mainSeries.attachPrimitive(primitive);
        kept.push(primitive);
      } catch (error) {
        reportError('primitives', error);
      }
    });
    current.list = kept;
  }, [primitives, seriesConfig, chartGeneration, reportError]);

  // ── Markers from the `markers` prop ─────────────────────────────────────────────────────

  // createSeriesMarkers attaches a new layer on every call, so each run removes the layers it
  // made: old markers must not pile up, and a layer left on a replaced series would do nothing.
  useEffect(() => {
    const refs = seriesRefs.current || {};
    const list = Array.isArray(markers) ? markers : [];
    const mainRef = pickMainRef(refs);
    if (!mainRef || list.length === 0) return undefined;

    const snapSeconds = Number.isFinite(markerSnapSeconds) && markerSnapSeconds >= 0 ? markerSnapSeconds : timeframeSeconds;
    const preferFloor = markerSnapMode !== 'nearest';

    // A marker may name the series it belongs to; the rest go to the main series
    const groups = new Map();
    list.forEach((marker) => {
      if (!marker) return;
      const target = marker.seriesId != null && refs[marker.seriesId]?.series ? refs[marker.seriesId] : mainRef;
      if (!groups.has(target)) groups.set(target, []);
      const { seriesId: _seriesId, ...plain } = marker;
      groups.get(target).push(plain);
    });

    const layers = [];
    groups.forEach((group, target) => {
      try {
        const aligned = alignMarkersToSeriesData(group, readSeriesData(target.series), snapSeconds, preferFloor);
        if (aligned.length > 0) layers.push({ layer: createSeriesMarkers(target.series, aligned, { zOrder: 'top' }), list: aligned });
      } catch (error) {
        reportError('markers', error);
      }
    });
    propMarkerLayersRef.current = layers;

    return () => {
      layers.forEach(({ layer }) => {
        try { layer.detach(); } catch (_) { /* already gone */ }
      });
      if (propMarkerLayersRef.current === layers) propMarkerLayersRef.current = [];
    };
  }, [markers, markerSnapSeconds, markerSnapMode, timeframeSeconds, seriesConfig, data, chartGeneration, reportError]);

  // ── Markup ──────────────────────────────────────────────────────────────────────────────

  const styles = useMemo(() => createPanelStyles(theme), [theme]);

  return (
    <div
      ref={containerRef}
      className={className}
      tabIndex={0}
      onKeyDown={shortcuts ? handleKeyDown : undefined}
      data-qq-chart=""
      style={{ ...styles.container, height: isFullscreen ? '100vh' : '100%', ...containerStyle }}
    >
      {isOhlcChart && showLegend && (
        <div ref={legendRef} data-qq-chart-legend="" style={legendStyle ? { ...styles.legend, ...legendStyle } : styles.legend} />
      )}
      <div ref={chartContainerRef} data-qq-chart-canvas="" style={styles.canvas} />
    </div>
  );
});

// ── When the chart re-renders ───────────────────────────────────────────────────────────────

const SAMPLED_CANDLES = new Set(['data', 'overlayBars']);
const SAMPLED_POINTS = new Set(['emaData', 'markers']);

const sameList = (a, b) => {
  if (a === b) return true;
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  return a.every((item, i) => item === b[i]);
};

/**
 * True when no prop changed in a way the chart has to react to.
 *
 * Big data props are compared by a few sampled bars (see series/compare.js) unless
 * `strictDataCompare` is on, in which case they are compared by identity. Small objects are
 * compared by value, so props built inline do not cause a re-render. Functions are compared
 * by identity.
 */
export const arePropsEqual = (prev, next) => {
  const strict = !!next.strictDataCompare;
  const keys = new Set([...Object.keys(prev), ...Object.keys(next)]);
  for (const key of keys) {
    const a = prev[key];
    const b = next[key];
    if (Object.is(a, b)) continue;
    if (key === 'primitives') {
      if (!sameList(a, b)) return false;
    } else if (SAMPLED_CANDLES.has(key)) {
      if (strict || !sameCandleArray(a, b)) return false;
    } else if (SAMPLED_POINTS.has(key)) {
      if (strict || !sameTimeArray(a, b)) return false;
    } else if (key === 'series') {
      if (strict || !sameSeriesConfig(a, b)) return false;
    } else if (typeof a === 'function' || typeof b === 'function') {
      return false;
    } else if (!deepEqual(a, b)) {
      return false;
    }
  }
  return true;
};

export default memo(Chart, arePropsEqual);
