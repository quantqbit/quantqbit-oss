import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chart } from '@quantqbit/chart';
import { InteractiveDrawingsPrimitive } from '@quantqbit/drawings';
import {
  PatternShapesPrimitive,
  candlePatternsToBoxes,
  candlePatternsToMarkers,
  formatPatternName,
  patternsToShapes,
} from '@quantqbit/pattern-overlays';
import { SAMPLES } from './samples.js';

const TIME_ZONES = ['UTC', 'Asia/Kolkata', 'America/New_York', 'Europe/London', 'Asia/Tokyo'];
const CHART_TYPES = [
  { id: 'candlestick', title: 'Candles' },
  { id: 'hollow_candlestick', title: 'Hollow' },
  { id: 'heikin_ashi', title: 'Heikin-Ashi' },
  { id: 'bars', title: 'Bars' },
  { id: 'line', title: 'Line' },
  { id: 'area', title: 'Area' },
  { id: 'baseline', title: 'Baseline' },
  { id: 'renko', title: 'Renko' },
];
const VP_MODES = [
  { id: 'lookback', title: 'Lookback' },
  { id: 'visible', title: 'Visible' },
  { id: 'session', title: 'Session' },
];
const DRAWING_TOOLS = [
  { id: '', title: 'Select' },
  { id: 'trend', title: 'Trend' },
  { id: 'hline', title: 'H-Line' },
  { id: 'fib_retracement', title: 'Fib' },
  { id: 'anchored_vwap', title: 'AVWAP' },
  { id: 'fixed_range_vp', title: 'Range VP' },
  { id: 'long_position', title: 'Long R:R' },
];

const Toggle = ({ id, label, checked, onChange }) => (
  <label className="toggle" htmlFor={id}>
    <input id={id} type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
    <span>{label}</span>
  </label>
);

export default function App() {
  const [sampleId, setSampleId] = useState(SAMPLES[0].id);
  const [theme, setTheme] = useState('dark');
  const [chartType, setChartType] = useState('candlestick');
  const [timeZone, setTimeZone] = useState('UTC');
  const [vpMode, setVpMode] = useState('lookback');
  const [activeTool, setActiveTool] = useState('');
  const [magnetMode, setMagnetMode] = useState('off');
  const [drawingCount, setDrawingCount] = useState(0);
  const [show, setShow] = useState({
    patterns: true,
    candleMarks: true,
    levels: true,
    volume: true,
    ema: false,
    fibonacci: false,
    volumeProfile: false,
  });
  const [live, setLive] = useState(false);
  const [errors, setErrors] = useState([]);
  const chartRef = useRef(null);

  const sample = SAMPLES.find((s) => s.id === sampleId) || SAMPLES[0];
  const { candles, report } = sample.data;
  const set = (key) => (value) => setShow((prev) => ({ ...prev, [key]: value }));

  const shapes = useMemo(() => {
    if (!show.patterns) return [];
    const patternShapes = patternsToShapes(report.chart_patterns, { candles });
    const boxes = show.candleMarks ? candlePatternsToBoxes(report.candle_patterns, { candles, maxBoxes: 3 }) : [];
    return [...patternShapes, ...boxes];
  }, [report, candles, show.patterns, show.candleMarks]);

  const layer = useMemo(() => new PatternShapesPrimitive([]), []);
  useEffect(() => {
    layer.setShapes(shapes);
  }, [layer, shapes]);

  const drawingsLayer = useMemo(() => new InteractiveDrawingsPrimitive({
    onChange: (ev) => setDrawingCount(ev.drawings.length),
    onToolComplete: () => setActiveTool(''),
  }), []);
  useEffect(() => {
    drawingsLayer.setActiveTool(activeTool || null);
  }, [drawingsLayer, activeTool]);
  useEffect(() => {
    drawingsLayer.setMagnetMode(magnetMode);
  }, [drawingsLayer, magnetMode]);
  useEffect(() => () => drawingsLayer.destroy(), [drawingsLayer]);

  const primitives = useMemo(() => [layer, drawingsLayer], [layer, drawingsLayer]);

  const markers = useMemo(
    () => (show.candleMarks ? candlePatternsToMarkers(report.candle_patterns, { mode: 'multi', maxMarkers: 8 }) : []),
    [report, show.candleMarks],
  );

  const levels = useMemo(() => {
    if (!show.levels) return [];
    const high = Math.max(...candles.map((c) => c.high));
    const low = Math.min(...candles.map((c) => c.low));
    return [
      { price: high, label: 'High', color: '#EF5350', lineStyle: 2 },
      { price: low, label: 'Low', color: '#26A69A', lineStyle: 2 },
    ];
  }, [candles, show.levels]);

  const liveState = useRef({ time: 0, price: 0 });
  useEffect(() => {
    const last = candles[candles.length - 1];
    liveState.current = { time: last.time, price: last.close };
    setLive(false);
  }, [candles]);
  useEffect(() => {
    if (!live) return undefined;
    const timer = setInterval(() => {
      const state = liveState.current;
      state.time += 6 * 3600;
      state.price = Math.max(1, state.price * (1 + (Math.random() - 0.5) * 0.012));
      chartRef.current?.pushTick({ time: state.time, price: Number(state.price.toFixed(2)) });
    }, 300);
    return () => clearInterval(timer);
  }, [live]);

  const onError = useCallback((error, where) => {
    setErrors((prev) => [...prev, `${where}: ${error?.message || error}`]);
  }, []);

  useEffect(() => {
    window.__qqDemo = {
      sample: sample.id,
      expectedKind: sample.data.expected_kind,
      bars: candles.length,
      shapes: shapes.length,
      shapeKinds: [...new Set(shapes.map((s) => s.kind))],
      markers: markers.length,
      drawings: drawingCount,
      errors,
      chart: () => chartRef.current,
      drawingsLayer: () => drawingsLayer,
    };
  }, [sample, candles, shapes, markers, drawingCount, errors, drawingsLayer]);

  return (
    <div className={`page ${theme}`}>
      <header>
        <h1>Chart, pattern overlays and interactive drawings</h1>
        <p>
          <code>@quantqbit/chart</code> draws the chart. <code>quantqbit-patterns</code> (Python) found the
          patterns. <code>@quantqbit/pattern-overlays</code> draws them. <code>@quantqbit/drawings</code> adds
          interactive tools. All prices here are made up.
        </p>
      </header>

      <nav className="samples" aria-label="Sample data">
        {SAMPLES.map((s) => (
          <button
            key={s.id}
            type="button"
            data-sample={s.id}
            className={s.id === sample.id ? 'active' : ''}
            onClick={() => setSampleId(s.id)}
          >
            {s.title}
          </button>
        ))}
      </nav>

      <section className="controls" aria-label="Chart settings">
        <label>
          Theme{' '}
          <select data-control="theme" value={theme} onChange={(e) => setTheme(e.target.value)}>
            <option value="dark">Dark</option>
            <option value="light">Light</option>
          </select>
        </label>
        <label>
          Draw as{' '}
          <select data-control="chartType" value={chartType} onChange={(e) => setChartType(e.target.value)}>
            {CHART_TYPES.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
          </select>
        </label>
        <label>
          Time zone{' '}
          <select data-control="timeZone" value={timeZone} onChange={(e) => setTimeZone(e.target.value)}>
            {TIME_ZONES.map((z) => <option key={z} value={z}>{z}</option>)}
          </select>
        </label>
        <label>
          VP mode{' '}
          <select data-control="vpMode" value={vpMode} onChange={(e) => setVpMode(e.target.value)}>
            {VP_MODES.map((m) => <option key={m.id} value={m.id}>{m.title}</option>)}
          </select>
        </label>
        <Toggle id="t-patterns" label="Chart patterns" checked={show.patterns} onChange={set('patterns')} />
        <Toggle id="t-candle" label="Candle patterns" checked={show.candleMarks} onChange={set('candleMarks')} />
        <Toggle id="t-levels" label="High / low levels" checked={show.levels} onChange={set('levels')} />
        <Toggle id="t-volume" label="Volume" checked={show.volume} onChange={set('volume')} />
        <Toggle id="t-ema" label="EMA 9" checked={show.ema} onChange={set('ema')} />
        <Toggle id="t-fib" label="Fibonacci" checked={show.fibonacci} onChange={set('fibonacci')} />
        <Toggle id="t-vp" label="Volume profile" checked={show.volumeProfile} onChange={set('volumeProfile')} />
        <button type="button" data-control="live" className={live ? 'active' : ''} onClick={() => setLive((v) => !v)}>
          {live ? 'Stop live prices' : 'Start live prices'}
        </button>
      </section>

      <section className="controls" aria-label="Drawing tools">
        <span className="muted small">Draw:</span>
        {DRAWING_TOOLS.map((tool) => (
          <button
            key={tool.id || 'select'}
            type="button"
            data-tool={tool.id || 'select'}
            className={activeTool === tool.id ? 'active' : ''}
            onClick={() => setActiveTool(tool.id)}
          >
            {tool.title}
          </button>
        ))}
        <label>
          Magnet{' '}
          <select data-control="magnet" value={magnetMode} onChange={(e) => setMagnetMode(e.target.value)}>
            <option value="off">Off</option>
            <option value="weak">Weak</option>
            <option value="strong">Strong</option>
          </select>
        </label>
        <button type="button" data-control="undo" onClick={() => drawingsLayer.undo()}>Undo</button>
        <button type="button" data-control="redo" onClick={() => drawingsLayer.redo()}>Redo</button>
        <button type="button" data-control="clearDrawings" onClick={() => drawingsLayer.store.clear()}>Clear</button>
      </section>

      <main>
        <div className="chart" data-testid="chart">
          <Chart
            key={sample.id}
            ref={chartRef}
            data={candles}
            title={sample.title}
            chartType={chartType}
            renkoOptions={{ boxSize: 'atr' }}
            timeframe="1day"
            timeZone={timeZone}
            theme={theme}
            levels={levels}
            markers={markers}
            primitives={primitives}
            showVolume={show.volume}
            showEMA={show.ema}
            emaPeriod={9}
            showFibonacci={show.fibonacci}
            showVolumeProfile={show.volumeProfile}
            volumeProfileMode={vpMode}
            keyboardShortcuts
            onError={onError}
          />
        </div>

        <aside aria-label="Patterns found">
          <h2>Patterns found</h2>
          {report.chart_patterns.length === 0 && <p className="muted">None in this series.</p>}
          <ul>
            {report.chart_patterns.map((p, i) => (
              <li key={`${p.name}-${i}`}>
                <strong>{formatPatternName(p.name)}</strong>
                <span className={`tag ${p.signal}`}>{p.signal}</span>
                <span className="muted">{p.status}</span>
                <span className="muted">score {Number(p.confidence).toFixed(2)}</span>
              </li>
            ))}
          </ul>
          <p className="muted small">
            {report.candle_patterns.length} candle patterns in this series. The score is a hand-set number
            that says how clean the shape is. It is not a success rate.
          </p>
          <p className="muted small">
            Shapes near the newest candles can change or vanish as new candles arrive. This is a charting
            demo, not investment advice.
          </p>
          <p className="muted small">Click the chart, then press Q (fullscreen), V (volume profile) or F (Fibonacci).</p>
          {errors.length > 0 && <pre className="errors" data-testid="errors">{errors.join('\n')}</pre>}
        </aside>
      </main>

      <footer>
        Charts by{' '}
        <a href="https://www.tradingview.com/" target="_blank" rel="noreferrer">TradingView</a>{' '}
        Lightweight Charts. Code under the MIT licence.
      </footer>
    </div>
  );
}
