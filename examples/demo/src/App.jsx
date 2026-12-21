import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chart } from '@quantqbit/chart';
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
  { id: 'heikin_ashi', title: 'Heikin-Ashi' },
  { id: 'line', title: 'Line' },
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

  // Shapes for the chart patterns, plus dashed boxes around multi-candle candle patterns
  const shapes = useMemo(() => {
    if (!show.patterns) return [];
    const patternShapes = patternsToShapes(report.chart_patterns, { candles });
    const boxes = show.candleMarks ? candlePatternsToBoxes(report.candle_patterns, { candles, maxBoxes: 3 }) : [];
    return [...patternShapes, ...boxes];
  }, [report, candles, show.patterns, show.candleMarks]);

  // One drawing layer, created once and handed to the chart; only its shapes change
  const layer = useMemo(() => new PatternShapesPrimitive([]), []);
  useEffect(() => {
    layer.setShapes(shapes);
  }, [layer, shapes]);
  const primitives = useMemo(() => [layer], [layer]);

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

  // Made-up live prices: a small random step every 300 ms, six hours of chart time per step,
  // so a new daily candle starts every fourth step.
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

  // Read by the browser test in e2e/
  useEffect(() => {
    window.__qqDemo = {
      sample: sample.id,
      expectedKind: sample.data.expected_kind,
      bars: candles.length,
      shapes: shapes.length,
      shapeKinds: [...new Set(shapes.map((s) => s.kind))],
      markers: markers.length,
      errors,
      chart: () => chartRef.current,
    };
  }, [sample, candles, shapes, markers, errors]);

  return (
    <div className={`page ${theme}`}>
      <header>
        <h1>Chart and pattern overlays</h1>
        <p>
          <code>@quantqbit/chart</code> draws the chart. <code>quantqbit-patterns</code> (Python) found the
          patterns. <code>@quantqbit/pattern-overlays</code> draws them. All prices here are made up.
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

      <main>
        <div className="chart" data-testid="chart">
          <Chart
            key={sample.id}
            ref={chartRef}
            data={candles}
            title={sample.title}
            chartType={chartType}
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
