import { act, createRef } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

vi.mock('lightweight-charts', async () => import('./fakeCharts.js'));

import { Chart } from '../src/index.js';
import { reset, state } from './fakeCharts.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const utc = (...args) => Math.floor(Date.UTC(...args) / 1000);
const candle = (time, close, volume = 100) => ({ time, open: close - 1, high: close + 1, low: close - 2, close, volume });

let host;
let root;
let consoleSpies;

const render = (element) => act(() => { root.render(element); });
const chart = () => state.charts[state.charts.length - 1];
const liveCharts = () => state.charts.filter((c) => !c.removed);
const seriesOfType = (type) => chart().series.filter((s) => s.type === type);

beforeEach(() => {
  reset();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  consoleSpies = ['log', 'warn', 'error', 'debug', 'info'].map((name) => vi.spyOn(console, name));
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  // The library must stay quiet, whatever happened in the test
  consoleSpies.forEach((spy) => {
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});

describe('Chart', () => {
  const bars = [candle(60, 10), candle(120, 11), candle(180, 12)];

  test('draws the candles it is given and removes the chart when it goes away', async () => {
    await render(<Chart data={bars} />);
    expect(liveCharts()).toHaveLength(1);
    const [main] = seriesOfType('Candlestick');
    expect(main.points.map((p) => p.time)).toEqual([60, 120, 180]);

    const built = chart();
    await act(() => root.unmount());
    expect(built.removed).toBe(true);
    root = createRoot(host);
  });

  test('sorts candles and drops repeated times before drawing', async () => {
    await render(<Chart data={[candle(180, 12), candle(60, 10), candle(60, 99), candle(120, 11)]} />);
    const [main] = seriesOfType('Candlestick');
    expect(main.points.map((p) => [p.time, p.close])).toEqual([[60, 10], [120, 11], [180, 12]]);
  });

  test('a line chart draws closes as a line', async () => {
    await render(<Chart data={bars} chartType="line" />);
    expect(seriesOfType('Candlestick')).toHaveLength(0);
    expect(seriesOfType('Line')[0].points).toEqual([{ time: 60, value: 10 }, { time: 120, value: 11 }, { time: 180, value: 12 }]);
  });

  test('Heikin-Ashi draws averaged candles but keeps the real ones', async () => {
    const ref = createRef();
    await render(<Chart ref={ref} data={bars} chartType="heikin_ashi" />);
    const [main] = seriesOfType('Candlestick');
    expect(main.points[0].close).toBeCloseTo((9 + 11 + 8 + 10) / 4);
    expect(ref.current.getBars()[0].close).toBe(10);
  });

  test('new data is applied without building a new chart', async () => {
    await render(<Chart data={bars} />);
    const first = chart();
    await render(<Chart data={[...bars, candle(240, 13)]} />);
    expect(chart()).toBe(first);
    expect(seriesOfType('Candlestick')[0].points).toHaveLength(4);
  });

  test('inline options with the same contents do not rebuild the chart', async () => {
    await render(<Chart data={bars} chartOptions={{ timeScale: { barSpacing: 8 } }} levels={[{ price: 11 }]} />);
    await render(<Chart data={bars} chartOptions={{ timeScale: { barSpacing: 8 } }} levels={[{ price: 11 }]} />);
    expect(state.charts).toHaveLength(1);
  });

  test('your chart options are laid over the defaults, not swapped for them', async () => {
    await render(<Chart data={bars} chartOptions={{ timeScale: { barSpacing: 8 } }} />);
    const { timeScale } = chart().options;
    expect(timeScale.barSpacing).toBe(8);
    expect(typeof timeScale.tickMarkFormatter).toBe('function');
  });

  test('a new candle size builds a fresh chart', async () => {
    await render(<Chart data={bars} timeframe="1min" />);
    await render(<Chart data={bars} timeframe="5min" />);
    expect(state.charts).toHaveLength(2);
    expect(state.charts[0].removed).toBe(true);
    expect(liveCharts()).toHaveLength(1);
  });

  test('themes set the colours', async () => {
    await render(<Chart data={bars} theme="light" />);
    expect(chart().options.layout.background.color).toBe('#FFFFFF');
    await render(<Chart data={bars} theme={{ base: 'light', background: '#fafafa', up: '#00aa00' }} />);
    expect(chart().options.layout.background.color).toBe('#fafafa');
    expect(seriesOfType('Candlestick')[0].options.upColor).toBe('#00aa00');
  });

  describe('extra series', () => {
    const series = {
      volume: { type: 'histogram', pane: 1, data: bars.map((b) => ({ time: b.time, value: b.volume })) },
      average: { type: 'line', data: bars.map((b) => ({ time: b.time, value: b.close })), options: { color: 'orange' } },
      other: { type: 'line', priceScale: 'left', data: bars.map((b) => ({ time: b.time, value: b.close * 1000 })) },
    };

    test('each goes to the pane and price scale it names', async () => {
      await render(<Chart data={bars} series={series} />);
      const histogram = seriesOfType('Histogram')[0];
      expect(histogram.pane).toBe(1);
      const lines = seriesOfType('Line');
      expect(lines.map((s) => s.options.priceScaleId).sort()).toEqual(['left', 'right']);
      expect(lines.find((s) => s.options.color === 'orange').pane).toBe(0);
    });

    test('series off the price scale show short numbers; prices stay plain', async () => {
      await render(<Chart data={bars} series={series} />);
      const histogram = seriesOfType('Histogram')[0];
      expect(histogram.options.priceFormat.formatter(2_300_000)).toBe('2.3M');
      expect(seriesOfType('Line').find((s) => s.options.color === 'orange').options.priceFormat).toBeUndefined();
    });

    test('the left price scale shows only while a series uses it', async () => {
      await render(<Chart data={bars} series={series} />);
      expect(chart().applied.filter((o) => o.leftPriceScale).pop().leftPriceScale.visible).toBe(true);
      const { other: _other, ...withoutLeft } = series;
      await render(<Chart data={bars} series={withoutLeft} />);
      expect(chart().applied.filter((o) => o.leftPriceScale).pop().leftPriceScale.visible).toBe(false);
    });

    test('removing a series from the prop removes it from the chart', async () => {
      await render(<Chart data={bars} series={series} />);
      const histogram = seriesOfType('Histogram')[0];
      const { volume: _volume, ...rest } = series;
      await render(<Chart data={bars} series={rest} />);
      expect(histogram.removed).toBe(true);
      expect(seriesOfType('Histogram')).toHaveLength(0);
      expect(state.charts).toHaveLength(1);
    });

    test('a chart can be made of extra series only', async () => {
      await render(<Chart series={{ price: { type: 'candlestick', data: bars, main: true } }} />);
      expect(seriesOfType('Candlestick')[0].points).toHaveLength(3);
      expect(chart().fitCalls).toBeGreaterThan(0);
    });

    test('an unknown series type is reported, not thrown', async () => {
      const onError = vi.fn();
      await render(<Chart data={bars} series={{ odd: { type: 'pie', data: [] } }} onError={onError} />);
      expect(onError).toHaveBeenCalledTimes(1);
      expect(onError.mock.calls[0][1]).toBe('series');
    });
  });

  describe('live prices', () => {
    test('a price inside the newest candle updates it; a later one starts the next candle', async () => {
      const ref = createRef();
      const onDataUpdate = vi.fn();
      await render(<Chart ref={ref} data={bars} timeframe="1min" onDataUpdate={onDataUpdate} />);
      const [main] = seriesOfType('Candlestick');

      act(() => ref.current.pushTick({ time: 200, price: 15 }));
      expect(main.points[main.points.length - 1]).toMatchObject({ time: 180, high: 15, close: 15, open: 11 });
      expect(onDataUpdate).not.toHaveBeenCalled();

      act(() => ref.current.pushTick({ time: 245, price: 14 }));
      expect(main.points[main.points.length - 1]).toEqual({ time: 240, open: 14, high: 14, low: 14, close: 14 });
      expect(onDataUpdate).toHaveBeenCalledTimes(1);
      expect(ref.current.getBarsInfo()).toEqual({ length: 4, last: 240 });
    });

    test('a price older than the newest candle is ignored', async () => {
      const ref = createRef();
      await render(<Chart ref={ref} data={bars} />);
      const [main] = seriesOfType('Candlestick');
      act(() => ref.current.pushTick({ time: 70, price: 99 }));
      expect(main.updates).toHaveLength(0);
    });

    test('times may be seconds, milliseconds or a Date', async () => {
      const ref = createRef();
      await render(<Chart ref={ref} data={[]} timeframe="1min" />);
      const [main] = seriesOfType('Candlestick');
      act(() => ref.current.pushTick({ time: utc(2026, 0, 5, 10, 0, 20), price: 1 }));
      act(() => ref.current.pushTick({ time: utc(2026, 0, 5, 10, 1, 20) * 1000, price: 2 }));
      act(() => ref.current.pushTick({ time: new Date(Date.UTC(2026, 0, 5, 10, 2, 20)), price: 3 }));
      expect(main.points.map((p) => p.time)).toEqual([utc(2026, 0, 5, 10, 0), utc(2026, 0, 5, 10, 1), utc(2026, 0, 5, 10, 2)]);
    });

    test('hourly candles start on the hour of the chart\'s time zone', async () => {
      const ref = createRef();
      await render(<Chart ref={ref} data={[]} timeframe="1hour" timeZone="Asia/Kolkata" />);
      const [main] = seriesOfType('Candlestick');
      // 10:10 in India is 04:40 UTC; the candle starts at 10:00 in India = 04:30 UTC
      act(() => ref.current.pushTick({ time: utc(2026, 0, 5, 4, 40), price: 1 }));
      expect(main.points[0].time).toBe(utc(2026, 0, 5, 4, 30));
    });

    test('odd candle sizes can count from the session open', async () => {
      const ref = createRef();
      await render(
        <Chart ref={ref} data={[]} timeframe="7m" timeZone="Asia/Kolkata" session={{ open: '09:15', close: '15:30' }} alignToSession />,
      );
      const [main] = seriesOfType('Candlestick');
      // 09:25 in India: 7-minute candles from 09:15 put it in the 09:22 candle
      act(() => ref.current.pushTick({ time: utc(2026, 0, 5, 3, 55), price: 1 }));
      expect(main.points[0].time).toBe(utc(2026, 0, 5, 3, 52));
    });

    test('a daily candle keeps taking prices for the rest of its day', async () => {
      const ref = createRef();
      const dayBar = candle(utc(2026, 0, 5, 3, 45), 100); // stamped 09:15 in India
      await render(<Chart ref={ref} data={[dayBar]} timeframe="1day" timeZone="Asia/Kolkata" />);
      const [main] = seriesOfType('Candlestick');
      act(() => ref.current.pushTick({ time: utc(2026, 0, 5, 8, 0), price: 150 }));
      expect(main.points).toHaveLength(1);
      expect(main.points[0]).toMatchObject({ time: dayBar.time, high: 150, close: 150 });
      // next day in India
      act(() => ref.current.pushTick({ time: utc(2026, 0, 6, 4, 0), price: 151 }));
      expect(main.points).toHaveLength(2);
      expect(main.points[1].time).toBe(utc(2026, 0, 5, 18, 30));
    });

    test('a price can be sent to one of the extra series', async () => {
      const ref = createRef();
      const series = {
        a: { type: 'candlestick', data: bars, main: true },
        b: { type: 'line', priceScale: 'left', data: [{ time: 60, value: 5 }] },
      };
      await render(<Chart ref={ref} series={series} timeframe="1min" />);
      act(() => ref.current.pushTick({ time: 250, price: 20 }, 'a'));
      act(() => ref.current.pushTick({ time: 250, price: 7 }, 'b'));
      act(() => ref.current.pushTick({ time: 10, price: 1 }, 'b')); // too old: ignored
      const candles = seriesOfType('Candlestick')[0];
      expect(candles.points[candles.points.length - 1]).toEqual({ time: 240, open: 20, high: 20, low: 20, close: 20 });
      const line = seriesOfType('Line')[0];
      expect(line.points).toEqual([{ time: 60, value: 5 }, { time: 240, value: 7 }]);
    });

    test('candles built live survive a refresh that ends earlier', async () => {
      const ref = createRef();
      await render(<Chart ref={ref} data={bars} timeframe="1min" />);
      act(() => ref.current.pushTick({ time: 245, price: 14 }));
      // the same history fetched again, with one older candle and without the live one
      await render(<Chart ref={ref} data={[candle(0, 9), ...bars]} timeframe="1min" />);
      const [main] = seriesOfType('Candlestick');
      expect(main.points.map((p) => p.time)).toEqual([0, 60, 120, 180, 240]);
    });
  });

  describe('layers on top of the candles', () => {
    test('levels are drawn as one layer and follow the prop', async () => {
      await render(<Chart data={bars} levels={[{ price: 11, label: 'R1' }]} />);
      const [main] = seriesOfType('Candlestick');
      const layer = main.primitives.find((p) => typeof p.setSegments === 'function');
      expect(layer._segments).toHaveLength(1);
      expect(layer._segments[0].axisText).toBe('R1 11.00');
      await render(<Chart data={bars} levels={[{ price: 11 }, { price: 12 }]} />);
      expect(layer._segments).toHaveLength(2);
    });

    test('your own drawing layers are attached, kept, and removed with the prop', async () => {
      const mine = { attached: vi.fn(), detached: vi.fn(), paneViews: () => [] };
      await render(<Chart data={bars} primitives={[mine]} />);
      const [main] = seriesOfType('Candlestick');
      expect(main.primitives).toContain(mine);
      expect(mine.attached).toHaveBeenCalledTimes(1);

      await render(<Chart data={[...bars, candle(240, 13)]} primitives={[mine]} />);
      expect(mine.attached).toHaveBeenCalledTimes(1); // not re-attached on a data change

      await render(<Chart data={[...bars, candle(240, 13)]} primitives={[]} />);
      expect(main.primitives).not.toContain(mine);
      expect(mine.detached).toHaveBeenCalledTimes(1);
    });

    test('drawing layers move to the new chart after a rebuild', async () => {
      const mine = { attached: vi.fn(), detached: vi.fn(), paneViews: () => [] };
      await render(<Chart data={bars} primitives={[mine]} timeframe="1min" />);
      await render(<Chart data={bars} primitives={[mine]} timeframe="5min" />);
      expect(seriesOfType('Candlestick')[0].primitives).toContain(mine);
      expect(mine.detached).toHaveBeenCalledTimes(1);
      expect(mine.attached).toHaveBeenCalledTimes(2);
    });

    test('markers are moved onto candles and old marker layers are removed', async () => {
      await render(<Chart data={bars} timeframe="1min" markers={[{ time: 130, position: 'aboveBar', shape: 'arrowDown', text: 'A' }]} />);
      const first = state.markerLayers[state.markerLayers.length - 1];
      expect(first.markers).toEqual([{ time: 120, position: 'aboveBar', shape: 'arrowDown', text: 'A' }]);
      await render(<Chart data={bars} timeframe="1min" markers={[]} />);
      expect(first.detached).toBe(true);
      expect(state.markerLayers.filter((l) => !l.detached)).toHaveLength(0);
    });

    test('a marker can name the series it belongs to', async () => {
      const series = { other: { type: 'line', priceScale: 'left', data: bars.map((b) => ({ time: b.time, value: b.close })) } };
      await render(<Chart data={bars} series={series} markers={[{ time: 60, text: 'main' }, { time: 120, text: 'other', seriesId: 'other' }]} />);
      const live = state.markerLayers.filter((l) => !l.detached);
      expect(live).toHaveLength(2);
      const onLine = live.find((l) => l.series.type === 'Line');
      expect(onLine.markers).toEqual([{ time: 120, text: 'other' }]);
    });

    test('markers of a series are placed when every series has its points', async () => {
      // The first line has fewer times than the second, like a thinly traded option
      const series = {
        thin: { type: 'line', data: [{ time: 60, value: 1 }, { time: 180, value: 2 }], markers: [{ time: 180, text: 'thin' }] },
        full: {
          type: 'line',
          data: [60, 90, 120, 150, 180].map((time) => ({ time, value: 5 })),
          markers: [{ time: 150, text: 'full' }],
        },
      };
      await render(<Chart series={series} />);
      const live = state.markerLayers.filter((l) => !l.detached);
      expect(live.map((l) => l.markers[0].text).sort()).toEqual(['full', 'thin']);
      live.forEach((layer) => expect(layer.countedOn).toBe(5));
    });

    test('markers of a series are counted again when the candles change', async () => {
      const series = { other: { type: 'line', priceScale: 'left', data: bars.map((b) => ({ time: b.time, value: b.close })), markers: [{ time: 120, text: 'other' }] } };
      await render(<Chart data={bars} series={series} />);
      const [layer] = state.markerLayers.filter((l) => !l.detached);
      expect(layer.countedOn).toBe(3);
      await render(<Chart data={[...bars, candle(90, 10), candle(150, 11)]} series={series} />);
      expect(layer.detached).toBe(false);
      expect(layer.countedOn).toBe(5);
    });

    test('markers are counted again when the volume bars bring or take away times', async () => {
      // Two candle-like lines on the same three times, and volume bars that first hold more times
      const points = [60, 120, 180].map((time) => ({ time, value: 5 }));
      const series = {
        put: { type: 'line', data: points, markers: [{ time: 120, text: 'put' }] },
        call: { type: 'line', data: points, markers: [{ time: 180, text: 'call' }] },
      };
      const volumeBar = (time) => ({ time, open: 1, high: 2, low: 1, close: 2, volume: 10 });
      const manyBars = [60, 75, 90, 105, 120, 150, 180].map(volumeBar);
      const fewBars = [60, 120, 180].map(volumeBar);
      const markers = [{ time: 120, text: 'signal', seriesId: 'put' }];

      await render(<Chart series={series} markers={markers} overlayBars={manyBars} showVolume />);
      const live = () => state.markerLayers.filter((l) => !l.detached);
      expect(live()).toHaveLength(3);
      live().forEach((layer) => expect(layer.countedOn).toBe(7));

      // The volume bars now sit on the same three times as the lines: the axis shrinks
      await render(<Chart series={series} markers={markers} overlayBars={fewBars} showVolume />);
      expect(live()).toHaveLength(3);
      live().forEach((layer) => expect(layer.countedOn).toBe(3));

      // Without volume bars nothing changes for the three times
      await render(<Chart series={series} markers={markers} overlayBars={manyBars} showVolume />);
      live().forEach((layer) => expect(layer.countedOn).toBe(7));
      await render(<Chart series={series} markers={markers} overlayBars={manyBars} />);
      live().forEach((layer) => expect(layer.countedOn).toBe(3));
    });

    test('markers are counted again when a live price starts a new candle on another series', async () => {
      const ref = createRef();
      const points = [60, 120].map((time) => ({ time, value: 5 }));
      const series = {
        put: { type: 'line', data: points, markers: [{ time: 120, text: 'put' }] },
        call: { type: 'line', data: points },
      };
      await render(<Chart ref={ref} series={series} />);
      const [layer] = state.markerLayers.filter((l) => !l.detached);
      expect(layer.countedOn).toBe(2);
      act(() => ref.current.pushTick({ time: 185, price: 6 }, 'call'));
      expect(layer.countedOn).toBe(3);
      act(() => ref.current.updatePoint('call', { time: 240, value: 7 }));
      expect(layer.countedOn).toBe(4);
    });

    test('the current price line follows the price and can be turned off', async () => {
      await render(<Chart data={bars} currentPrice={12.5} />);
      const [main] = seriesOfType('Candlestick');
      expect(main.priceLines).toHaveLength(1);
      expect(main.priceLines[0].options.price).toBe(12.5);
      await render(<Chart data={bars} currentPrice={13} priceLineOptions={{ title: 'Last' }} />);
      expect(main.priceLines).toHaveLength(1);
      expect(main.priceLines[0].options).toMatchObject({ price: 13, title: 'Last' });
      await render(<Chart data={bars} currentPrice={13} showPriceLine={false} />);
      expect(main.priceLines).toHaveLength(0);
    });

    test('volume, moving average, Fibonacci and volume profile add their own layers', async () => {
      const many = Array.from({ length: 40 }, (_, i) => candle((i + 1) * 60, 100 + Math.sin(i / 3) * 5 + i * 0.2, 100 + i));
      await render(<Chart data={many} showVolume showEMA emaPeriod={5} showFibonacci showVolumeProfile />);
      expect(seriesOfType('Histogram')).toHaveLength(1);
      const lines = seriesOfType('Line');
      expect(lines.some((s) => s.options.title === 'EMA 5')).toBe(true);
      expect(lines.filter((s) => /%$/.test(s.options.title))).toHaveLength(7);
      expect(lines.map((s) => s.options.title)).toEqual(expect.arrayContaining(['VAH', 'VAL', 'POC']));
      const [main] = seriesOfType('Candlestick');
      expect(main.primitives.some((p) => typeof p.setData === 'function')).toBe(true);
      // The volume profile writes its numbers the built-in way unless it is given another
      const profile = main.primitives.find((p) => typeof p.setData === 'function');
      expect(profile._options.formatVolume(1500)).toBe('1.5K');
      await render(<Chart data={many} showVolume showEMA emaPeriod={5} showFibonacci showVolumeProfile volumeProfileFormat={(v) => `${v} lots`} />);
      expect(main.primitives.find((p) => typeof p.setData === 'function')._options.formatVolume(1500)).toBe('1500 lots');

      // Own Fibonacci levels replace the built-in seven
      const levels = [{ level: 0, color: '#111111', label: 'Low' }, { level: 1, color: '#222222', label: 'High' }];
      await render(<Chart data={many} showFibonacci fibonacciLevels={levels} />);
      const fibLines = seriesOfType('Line').filter((s) => ['Low', 'High'].includes(s.options.title));
      expect(fibLines.map((s) => s.options.color)).toEqual(['#111111', '#222222']);
      expect(seriesOfType('Line').some((s) => /%$/.test(s.options.title))).toBe(false);

      // The mark beside the busiest profile bar can have its own colour
      await render(<Chart data={many} showVolumeProfile theme={{ base: 'dark', profilePointOfControl: '#abcdef' }} />);
      const themed = seriesOfType('Candlestick')[0].primitives.find((p) => typeof p.setData === 'function');
      expect(themed._options.pocColor).toBe('#abcdef');

      await render(<Chart data={many} />);
      expect(seriesOfType('Histogram')).toHaveLength(0);
      expect(seriesOfType('Line')).toHaveLength(0);
      expect(main.primitives.some((p) => typeof p.setData === 'function')).toBe(false);
    });

    test('vertical lines are one layer that follows the prop', async () => {
      await render(<Chart data={bars} verticalLines={[{ time: 120, label: 'Open' }]} />);
      const [main] = seriesOfType('Candlestick');
      const layer = main.primitives.find((p) => typeof p.setLines === 'function');
      expect(layer._lines).toHaveLength(1);
      await render(<Chart data={bars} verticalLines={null} />);
      expect(main.primitives.some((p) => typeof p.setLines === 'function')).toBe(false);
    });
  });

  describe('tooltip and legend', () => {
    const hover = (time, values) => act(() => {
      chart().handlers.crosshair({ time, point: { x: 20, y: 20 }, seriesData: new Map(values) });
    });

    test('shows the candle under the pointer', async () => {
      await render(<Chart data={bars} title="ACME" />);
      const [main] = seriesOfType('Candlestick');
      hover(120, [[main, main.points[1]]]);
      const tooltip = host.querySelector('[data-qq-chart-tooltip]');
      expect(tooltip.style.display).toBe('block');
      expect(tooltip.textContent).toContain('ACME');
      expect(tooltip.textContent).toContain('C: 11.00');
      const legend = host.querySelector('[data-qq-chart-legend]');
      expect(legend.style.display).toBe('flex');
      expect(legend.textContent).toContain('C 11.00');
    });

    test('text from outside is shown as text and never run as markup', async () => {
      const evil = '<img src=x onerror="window.hacked = true">';
      const series = { [evil]: { type: 'line', data: [{ time: 120, value: 5 }], label: evil } };
      await render(<Chart data={bars} title={evil} series={series} tooltipAnnotation={() => evil} />);
      const [main] = seriesOfType('Candlestick');
      const [line] = seriesOfType('Line');
      hover(120, [[main, main.points[1]], [line, { time: 120, value: 5 }]]);
      const tooltip = host.querySelector('[data-qq-chart-tooltip]');
      expect(tooltip.querySelector('img')).toBeNull();
      expect(host.querySelectorAll('img')).toHaveLength(0);
      expect(tooltip.textContent).toContain(evil);
      expect(window.hacked).toBeUndefined();
    });

    test('an annotation may be an element', async () => {
      const badge = document.createElement('b');
      badge.textContent = '3 buys';
      await render(<Chart data={bars} tooltipAnnotation={() => badge} />);
      const [main] = seriesOfType('Candlestick');
      hover(120, [[main, main.points[1]]]);
      expect(host.querySelector('[data-qq-chart-tooltip] b').textContent).toBe('3 buys');
    });

    test('both can be switched off, and both hide when the pointer leaves', async () => {
      await render(<Chart data={bars} showTooltip={false} showLegend={false} />);
      const [main] = seriesOfType('Candlestick');
      hover(120, [[main, main.points[1]]]);
      expect(host.querySelector('[data-qq-chart-tooltip]').style.display).toBe('none');
      expect(host.querySelector('[data-qq-chart-legend]')).toBeNull();

      await render(<Chart data={bars} />);
      hover(120, [[main, main.points[1]]]);
      act(() => chart().handlers.crosshair({ time: undefined, point: undefined, seriesData: new Map() }));
      expect(host.querySelector('[data-qq-chart-tooltip]').style.display).toBe('none');
      expect(host.querySelector('[data-qq-chart-legend]').style.display).toBe('none');
    });

    test('renderTooltip is told what is under the pointer and its text replaces the built-in rows', async () => {
      const seen = [];
      const series = { oi: { type: 'line', data: [{ time: 120, value: 5 }], label: 'Open interest' } };
      const own = (info) => { seen.push(info); return `mine ${info.series[0].value}`; };
      await render(<Chart data={bars} title="ACME" series={series} renderTooltip={own} tooltipAnnotation={() => 'note'} />);
      const [main] = seriesOfType('Candlestick');
      const [line] = seriesOfType('Line');
      hover(120, [[main, main.points[1]], [line, { time: 120, value: 5 }]]);
      const tooltip = host.querySelector('[data-qq-chart-tooltip]');
      expect(tooltip.style.display).toBe('block');
      expect(tooltip.textContent).toBe('mine 5');
      const [info] = seen;
      expect(info.time).toBe(120);
      expect(info.title).toBe('ACME');
      expect(info.heikinAshi).toBe(false);
      expect(info.main.bar.close).toBe(11);
      expect(info.series).toEqual([expect.objectContaining({ id: 'oi', label: 'Open interest', type: 'line', value: 5 })]);
      expect(info.note).toBe('note');
      expect(info.rows.map((row) => row.text)).toEqual(expect.arrayContaining(['ACME', 'C: 11.00', 'Open interest: 5.00']));
      expect(info.theme.up).toBeTruthy();
    });

    test('renderTooltip may return an element, nothing (built-in rows stay) or false (no tooltip)', async () => {
      const box = document.createElement('i');
      box.textContent = 'own box';
      let answer = box;
      await render(<Chart data={bars} title="ACME" renderTooltip={() => answer} />);
      const [main] = seriesOfType('Candlestick');
      const tooltip = host.querySelector('[data-qq-chart-tooltip]');

      hover(120, [[main, main.points[1]]]);
      expect(tooltip.querySelector('i').textContent).toBe('own box');
      expect(tooltip.textContent).not.toContain('ACME');

      answer = undefined;
      hover(120, [[main, main.points[1]]]);
      expect(tooltip.querySelector('i')).toBeNull();
      expect(tooltip.textContent).toContain('C: 11.00');

      answer = false;
      hover(120, [[main, main.points[1]]]);
      expect(tooltip.style.display).toBe('none');

      answer = '<img src=x onerror="window.hacked = true">';
      hover(120, [[main, main.points[1]]]);
      expect(tooltip.querySelector('img')).toBeNull();
      expect(tooltip.textContent).toBe(answer);
    });

    test('a renderTooltip that throws is reported and the built-in rows are shown', async () => {
      const errors = [];
      const broken = () => { throw new Error('boom'); };
      await render(<Chart data={bars} renderTooltip={broken} onError={(error, where) => errors.push([error.message, where])} />);
      const [main] = seriesOfType('Candlestick');
      hover(120, [[main, main.points[1]]]);
      expect(errors).toEqual([['boom', 'renderTooltip']]);
      expect(host.querySelector('[data-qq-chart-tooltip]').textContent).toContain('C: 11.00');
    });

    test('renderLegend replaces the legend, keeps it, or hides it', async () => {
      const seen = [];
      let answer = 'my legend';
      await render(<Chart data={bars} renderLegend={(info) => { seen.push(info); return answer; }} />);
      const [main] = seriesOfType('Candlestick');
      const legend = host.querySelector('[data-qq-chart-legend]');

      hover(120, [[main, main.points[1]]]);
      expect(legend.textContent).toBe('my legend');
      expect(legend.style.display).toBe('flex');
      expect(seen[0].bar.close).toBe(11);
      expect(seen[0].heikinAshi).toBe(false);
      expect(seen[0].format(11)).toBe('11.00');

      answer = null;
      hover(120, [[main, main.points[1]]]);
      expect(legend.textContent).toContain('C 11.00');

      answer = false;
      hover(120, [[main, main.points[1]]]);
      expect(legend.style.display).toBe('none');
    });

    test('tooltipStyle and legendStyle lay your own CSS over the two boxes', async () => {
      await render(
        <Chart
          data={bars}
          tooltipStyle={{ color: 'rgb(1, 2, 3)', width: '200px' }}
          legendStyle={{ top: 20, color: 'rgb(4, 5, 6)' }}
        />,
      );
      const [main] = seriesOfType('Candlestick');
      hover(120, [[main, main.points[1]]]);
      const tooltip = host.querySelector('[data-qq-chart-tooltip]');
      expect(tooltip.style.color).toBe('rgb(1, 2, 3)');
      expect(tooltip.style.width).toBe('200px');
      expect(tooltip.style.display).toBe('block');
      const legend = host.querySelector('[data-qq-chart-legend]');
      expect(legend.style.top).toBe('20px');
      expect(legend.style.color).toBe('rgb(4, 5, 6)');
    });
  });

  describe('keys and clicks', () => {
    const press = (key) => act(() => {
      host.querySelector('[data-qq-chart]').dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
    });
    const many = Array.from({ length: 30 }, (_, i) => candle((i + 1) * 60, 100 + i));
    const fibLines = () => seriesOfType('Line').filter((s) => /%$/.test(s.options.title));

    test('keyboard shortcuts are off unless asked for', async () => {
      await render(<Chart data={many} />);
      press('f');
      expect(fibLines()).toHaveLength(0);
    });

    test('when on, F toggles Fibonacci, and keys can be changed', async () => {
      await render(<Chart data={many} keyboardShortcuts />);
      press('f');
      expect(fibLines()).toHaveLength(7);
      press('f');
      expect(fibLines()).toHaveLength(0);

      await render(<Chart data={many} keyboardShortcuts={{ fibonacci: 'g' }} />);
      press('f');
      expect(fibLines()).toHaveLength(0);
      press('g');
      expect(fibLines()).toHaveLength(7);
    });

    test('a click reports the price and time under the pointer', async () => {
      const onChartClick = vi.fn();
      await render(<Chart data={bars} onChartClick={onChartClick} />);
      act(() => chart().handlers.click({ time: 120, point: { x: 5, y: 7 } }));
      expect(onChartClick).toHaveBeenCalledWith({ price: 107, time: 120, point: { x: 5, y: 7 } });
    });

    test('a changed callback is used without rebuilding the chart', async () => {
      const first = vi.fn();
      const second = vi.fn();
      await render(<Chart data={bars} onChartClick={first} />);
      await render(<Chart data={bars} onChartClick={second} />);
      act(() => chart().handlers.click({ time: 120, point: { x: 5, y: 7 } }));
      expect(first).not.toHaveBeenCalled();
      expect(second).toHaveBeenCalledTimes(1);
      expect(state.charts).toHaveLength(1);
    });
  });

  test('the days on screen are reported once the first candles are drawn', async () => {
    vi.useFakeTimers();
    try {
      const onVisibleDatesChange = vi.fn();
      const twoDays = [candle(utc(2026, 0, 5, 4), 10), candle(utc(2026, 0, 5, 5), 11), candle(utc(2026, 0, 6, 4), 12)];
      state.visibleRange = { from: twoDays[0].time, to: twoDays[2].time };
      await render(<Chart data={twoDays} timeframe="1hour" timeZone="UTC" onVisibleDatesChange={onVisibleDatesChange} />);
      expect(onVisibleDatesChange).not.toHaveBeenCalled();
      act(() => { vi.advanceTimersByTime(300); });
      expect(onVisibleDatesChange).toHaveBeenCalledTimes(1);
      expect(onVisibleDatesChange).toHaveBeenCalledWith(['2026-01-05', '2026-01-06']);

      // An empty chart has no days to report
      onVisibleDatesChange.mockClear();
      await render(<Chart key="empty" data={[]} timeframe="1hour" timeZone="UTC" onVisibleDatesChange={onVisibleDatesChange} />);
      act(() => { vi.advanceTimersByTime(300); });
      expect(onVisibleDatesChange).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  test('an unknown time zone is reported and the chart falls back to UTC', async () => {
    const onError = vi.fn();
    const ref = createRef();
    await render(<Chart ref={ref} data={[]} timeframe="1hour" timeZone="Mars/Olympus" onError={onError} />);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0][1]).toBe('timeZone');
    act(() => ref.current.pushTick({ time: utc(2026, 0, 5, 4, 40), price: 1 }));
    expect(seriesOfType('Candlestick')[0].points[0].time).toBe(utc(2026, 0, 5, 4, 0));
  });

  test('the ref gives access to the chart and its series', async () => {
    const ref = createRef();
    const series = { extra: { type: 'line', priceScale: 'left', data: [{ time: 60, value: 1 }] } };
    await render(<Chart ref={ref} data={bars} series={series} />);
    expect(ref.current.getChart()).toBe(chart());
    expect(ref.current.getMainSeries()).toBe(seriesOfType('Candlestick')[0]);
    expect(Object.keys(ref.current.getSeries()).sort()).toEqual(['extra', 'main']);
    expect(ref.current.getSeries('extra')).toBe(seriesOfType('Line')[0]);
    expect(ref.current.getSeries('missing')).toBeNull();
    act(() => ref.current.updatePoint('extra', { time: 120, value: 2 }));
    expect(seriesOfType('Line')[0].points).toHaveLength(2);
    act(() => ref.current.fitContent());
    expect(chart().fitCalls).toBeGreaterThan(0);
  });
});
