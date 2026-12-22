# @quantqbit/chart

A React price chart built on TradingView's [Lightweight Charts](https://github.com/tradingview/lightweight-charts) (version 5).

You give it candles. It gives you a chart that handles the parts that usually take the most work:

- candles, Heikin-Ashi or a line, switched with one prop
- live prices: send a price, the chart builds the candles
- labels and candle starts in any time zone
- extra series (lines, areas, histograms, more candles) on either price scale or in their own pane
- price levels that span only the day or the range they belong to
- volume bars, volume profile, Fibonacci levels and a moving average, each one prop
- markers that always land on a real candle
- a slot for your own drawing layers
- "load more" callbacks when the user scrolls to either end
- dark and light themes, or your own colours

## Install

```bash
npm install @quantqbit/chart lightweight-charts react react-dom
```

`lightweight-charts` (5.x), `react` and `react-dom` (18 or 19) are peer dependencies: your app provides them.

## Quick start

```jsx
import { Chart } from '@quantqbit/chart';

const candles = [
  // time is Unix seconds (UTC)
  { time: 1767225600, open: 100, high: 104, low: 99, close: 103, volume: 12000 },
  { time: 1767312000, open: 103, high: 105, low: 101, close: 102, volume: 9000 },
  // ...
];

export default function PriceChart() {
  return (
    <div style={{ height: 480 }}>
      <Chart data={candles} timeframe="1day" title="ACME" showVolume />
    </div>
  );
}
```

The chart fills its parent, so give the parent a height.

## Live prices

Keep a ref and send each price as it arrives. The chart puts the price into the right candle and starts a new candle when the time comes.

```jsx
const chart = useRef(null);

useEffect(() => {
  const stop = subscribeToPrices((price, time) => {
    chart.current?.pushTick({ time, price });   // time: seconds, milliseconds or a Date
  });
  return stop;
}, []);

return <Chart ref={chart} data={history} timeframe="5min" timeZone="America/New_York" />;
```

Candles built from live prices stay on the chart when you later pass a fresh `data` list that ends earlier (for example after loading older history), as long as the new list still contains the candle the live ones followed.

## Time zones and trading hours

Candle times are always real UTC seconds. `timeZone` decides how they are shown and where a day starts.

```jsx
<Chart
  data={candles}
  timeframe="7m"
  timeZone="Asia/Kolkata"
  session={{ open: '09:15', close: '15:30' }}
  alignToSession
/>
```

| Prop | What it does |
|---|---|
| `timeZone` | Any IANA name (`'UTC'`, `'Europe/London'`, `'Asia/Tokyo'`). Used for axis labels, the crosshair label, day boundaries and live candle starts. Summer-time changes are handled. Default `'UTC'`. |
| `session` | The market's trading hours on that clock. Used by day-bound price levels. |
| `alignToSession` | Live candles count from the session open instead of from midnight. This matters for sizes that do not divide an hour evenly, such as 7 minutes. |

## Extra series

```jsx
<Chart
  data={candles}
  series={{
    signal: { type: 'line', data: signalPoints, options: { color: '#ffb300' } },
    openInterest: { type: 'line', priceScale: 'left', data: oiPoints, label: 'Open interest' },
    momentum: { type: 'histogram', pane: 1, data: momentumPoints },
  }}
  paneStretch={[5, 1]}
/>
```

Each entry of `series`:

| Field | Meaning |
|---|---|
| `type` | `'line'` (default), `'area'`, `'histogram'` or `'candlestick'`. |
| `data` | Points `{ time, value }`, or candles for a candle series. |
| `priceScale` | `'right'` (default), `'left'`, or your own scale id. The left scale appears only while a series uses it. |
| `pane` | `0` is the price pane (default). `1`, `2`, ... are panes below it. Set relative heights with the chart's `paneStretch`. |
| `options` | Passed to Lightweight Charts as the series options (colour, line width, ...). |
| `label` | Name shown in the tooltip. Defaults to the id. |
| `title` | Text beside the value on the price axis. |
| `format` | Number format for this series (see "Number formats"). Series that are not on the price scale default to `'compact'`. |
| `heikinAshi` | Candle series only: draw Heikin-Ashi candles. |
| `markers` | Markers on this series. |
| `main` | Marks the series that levels, markers, the price line and drawing layers belong to, on a chart that has no `data`. |

A chart can also be made of `series` only, with no `data`.

## Price levels

```jsx
<Chart
  data={candles}
  timeZone="Asia/Kolkata"
  session={{ open: '09:15', close: '15:30' }}
  levels={[
    { price: 104.2, label: 'R1', color: '#ef5350' },                       // across the whole chart
    { price: 101.0, label: 'PDH', date: 1767225600, lineStyle: 2 },        // only across that day's trading hours
    { price: 99.5, label: 'Week low', from: 1767000000, to: 1767600000 },  // only across this range
  ]}
/>
```

All levels are drawn as one layer, so they add nothing to the time axis. `axisLabel: false` hides the box on the price axis. `extend` (seconds) lets a line run on past its end.

## Markers

```jsx
<Chart
  data={candles}
  timeframe="5min"
  markers={[{ time: 1767226000, position: 'belowBar', shape: 'arrowUp', color: '#26a69a', text: 'A' }]}
/>
```

Lightweight Charts draws a marker correctly only when its time is exactly the time of a candle. This chart moves each marker onto the candle that holds its time (`markerSnapMode="floor"`, the default) or the nearest candle (`"nearest"`), within `markerSnapSeconds` (one candle by default). A marker with no candle that close is left out. Add `seriesId` to a marker to put it on one of the extra series.

## Your own drawing layers

`primitives` takes any Lightweight Charts [series primitive](https://tradingview.github.io/lightweight-charts/docs/plugins/series-primitives). The chart attaches each one to the main series, keeps it attached while data changes, and moves it to the new chart after a rebuild.

With [`@quantqbit/pattern-overlays`](https://github.com/quantqbit/quantqbit-oss/tree/main/libs/patterns/js):

```jsx
import { Chart } from '@quantqbit/chart';
import { PatternShapesPrimitive, patternsToShapes } from '@quantqbit/pattern-overlays';

function PatternChart({ candles, report }) {
  const layer = useMemo(() => new PatternShapesPrimitive([]), []);
  useEffect(() => {
    layer.setShapes(patternsToShapes(report.chart_patterns, { candles }));
  }, [layer, report, candles]);
  const primitives = useMemo(() => [layer], [layer]);

  return <Chart data={candles} timeframe="1day" primitives={primitives} />;
}
```

Create the layer once (here with `useMemo`) and pass the same array each time.

## Number formats

`priceFormat` sets how prices are written on the axis and in the tooltip. Each extra series can set its own `format`.

| Value | 1234567.5 becomes |
|---|---|
| `'plain'` (default) | `1234567.50` |
| `'compact'` | `1.2M` |
| `'indian'` | `12.3L` (K, L = lakh, Cr = crore) |
| a function | whatever it returns |

Define a format function outside your component (or with `useCallback`), so it is the same function on every render.

## Themes

```jsx
<Chart data={candles} theme="light" />
<Chart data={candles} theme={{ base: 'dark', background: '#000000', up: '#00c853', down: '#ff1744' }} />
```

`THEMES.dark` and `THEMES.light` list every colour you can set.

## Your own tooltip and legend

The chart shows a tooltip beside the pointer and an open/high/low/close legend in the top-left corner. Both can be replaced.

```jsx
<Chart
  data={candles}
  series={{ oi: { type: 'line', label: 'Open interest', data: openInterest } }}
  renderTooltip={({ title, main, series }) => {
    if (!main) return false;                      // no tooltip here
    const box = document.createElement('div');
    box.textContent = `${title}  close ${main.bar.close}  OI ${series[0]?.value ?? '-'}`;
    return box;
  }}
  renderLegend={({ bar, format }) => `Close ${format(bar.close)}`}
  tooltipStyle={{ background: '#ffffff', color: '#000000', width: '200px' }}
  legendStyle={{ top: 20 }}
/>
```

What the function returns decides what is shown:

| You return | What the chart shows |
|---|---|
| An element | That element, as it is. |
| A string | That text. It is shown as text and never run as markup. |
| `false` | Nothing. The box is hidden for this bar. |
| Nothing (`undefined` or `null`) | The chart's own rows. |

`renderTooltip` receives one object:

| Field | What it holds |
|---|---|
| `time` | Time of the bar under the pointer. |
| `point` | Pointer position inside the chart, in CSS pixels. |
| `title`, `chartType`, `heikinAshi` | What the chart was given. |
| `main` | For the main series: `drawn` (what is on screen) and `bar` (the real candle). `null` when the main series has no point here. |
| `series` | One entry per extra series with a point here: `id`, `label`, `type`, `drawn`, `bar`, `value`. |
| `note` | What `tooltipAnnotation` returned for this time. |
| `rows` | The rows the chart would show by itself (`text`, `color`, `note`). |
| `theme` | The colours in use. |

`renderLegend` receives `{ bar, heikinAshi, theme, format }`. `bar` is the real candle and `format` writes a price the way the chart does.

Both functions run on every pointer move, so keep them quick. If one throws, the chart reports it through `onError` and shows its own rows.

## All props

| Prop | Default | What it does |
|---|---|---|
| `data` | – | Candles (or `{ time, value }` points for a line) of the main series. |
| `series` | – | Extra series by id (see above). |
| `chartType` | `'candlestick'` | `'candlestick'`, `'heikin_ashi'` or `'line'`. Heikin-Ashi changes only the drawing; prices, volume and indicators use the real candles. |
| `title` | `''` | First line of the tooltip. |
| `timeframe` | `'1min'` | Candle size: seconds, or `'30s'`, `'5min'`, `'1hour'`, `'1day'`, `'1week'` (short forms `5m`, `1h`, `1d`, `1w` also work). |
| `timeZone`, `session`, `alignToSession` | `'UTC'`, –, `false` | See "Time zones and trading hours". |
| `theme` | `'dark'` | See "Themes". |
| `priceFormat` | `'plain'` | See "Number formats". |
| `chartOptions` | `{}` | Extra Lightweight Charts options. Laid over the chart's own one level deep, so `{ timeScale: { barSpacing: 8 } }` keeps the time labels. |
| `levels` | `[]` | See "Price levels". |
| `currentPrice`, `showPriceLine`, `priceLineOptions` | –, `true`, – | A horizontal line at the current price. |
| `showVolume` | `false` | Volume bars along the bottom of the price pane. |
| `showEMA`, `emaPeriod`, `emaData` | `false`, `21`, – | A moving average of closes, or your own points in `emaData`. |
| `showFibonacci`, `fibonacciLookback` | `false`, `66` | Fibonacci levels between the lowest low and highest high of the newest candles. |
| `fibonacciLevels` | the seven usual levels | `[{ level, color, label }]`: your own Fibonacci ratios, colours and labels. |
| `showVolumeProfile`, `volumeProfileLookback` | `false`, `55` | Volume at each price for the newest candles, with value area and point of control. Needs candles with `volume`. |
| `volumeProfileFormat` | – | `(volume) => text`: your own number format for the volume written on the profile bars. |
| `overlayBars` | – | Candles to work those four out from, used in full, when they should differ from `data`. |
| `verticalLines` | – | `[{ time, color, label }]`: dashed vertical lines, drawn at times that have a candle. |
| `markers`, `markerSnapSeconds`, `markerSnapMode` | –, one candle, `'floor'` | See "Markers". |
| `primitives` | – | See "Your own drawing layers". |
| `paneStretch` | – | Relative pane heights, e.g. `[6, 1.5]`. |
| `showTooltip`, `showLegend` | `true`, `true` | The floating tooltip, and the open/high/low/close line at the top left. |
| `tooltipAnnotation` | – | `(time) => text or element`, shown in brackets after the price in the tooltip. |
| `renderTooltip` | – | `(info) => element or text`: build the tooltip content yourself. See "Your own tooltip and legend". |
| `renderLegend` | – | `(info) => element or text`: build the open/high/low/close legend yourself. |
| `tooltipStyle`, `legendStyle` | – | CSS properties laid over the tooltip box and the legend box. |
| `keyboardShortcuts` | `false` | `true` turns on Q (fullscreen), V (volume profile), F (Fibonacci). Pass `{ fullscreen, volumeProfile, fibonacci }` to change keys. They work only while the chart has focus. |
| `strictDataCompare` | `false` | See "How the chart notices new data". |
| `loadMoreThreshold` | `50` | How close (in candles) to an edge the view must come before more data is asked for. |
| `onNeedOlderData`, `onNeedNewerData` | – | Called when the user scrolls near the left or right end. Load more and pass a longer `data`. The view stays where it was. |
| `onVisibleDatesChange` | – | Called with the `YYYY-MM-DD` days (in `timeZone`) that are on screen. |
| `onDataUpdate` | – | Called with the chart's candles each time a live price starts a new candle. |
| `onChartClick` | – | Called with `{ price, time, point }` for a click. |
| `onFullscreenChange` | – | Called with `true` / `false`. |
| `onError` | – | Called with `(error, where)` when something fails inside the chart. The chart never writes to the console. |
| `className`, `containerStyle` | – | For the outer element. |

## Methods on the ref

| Method | What it does |
|---|---|
| `pushTick({ time, price }, seriesId?)` | Feeds one live price to the main series, or to the series named. |
| `updatePoint(seriesId, point)` | Passes one point straight to an extra series. |
| `getChart()` | The Lightweight Charts chart. |
| `getSeries()` / `getSeries(id)` | All series by id (the `data` series is `main`), or one. |
| `getMainSeries()` | The series that levels and layers belong to. |
| `getBars()` / `getBarsInfo()` | The chart's own candles, live ones included (do not change the array), or just `{ length, last }`. |
| `getContainer()` | The element the chart is drawn in. |
| `toggleFibonacci()`, `toggleVolumeProfile()`, `toggleFullscreen()` | Switches. |
| `resize()`, `fitContent()`, `scrollToRealTime()` | View helpers. |

## How the chart notices new data

A chart may hold tens of thousands of candles, and its parent may re-render on every price update. Comparing every candle on every render would cost more than drawing. So for `data`, `overlayBars`, `emaData`, `markers` and the data inside `series`, the chart looks at the length and at four items only: the first, the middle, the one before last and the last.

In practice this catches every normal change: a new candle, a changed last candle, older candles added, a different instrument.

It can miss one case: a new list with the same length whose only change is in a candle the chart does not look at (for example you corrected one old candle in the middle). If you need that, set `strictDataCompare`. The chart then treats any new array as changed, so keep the same array between renders when nothing changed (`useMemo`).

Small object props (`chartOptions`, `levels`, `theme`, ...) are compared by value, so writing them inline is fine.

## Helpers you can use on their own

The package also exports the parts the chart is made of:

- indicators: `toHeikinAshi`, `nextHeikinAshi`, `computeEMA`, `computeFibonacci`, `computeVolumeProfile`
- time: `createClock`, `parseSession`, `timeframeToSeconds`, `timeframeLabel`, `bucketStart`, `createTickMarkFormatter`, `createCrosshairTimeFormatter`
- numbers: `formatPlain`, `formatCompact`, `formatIndian`, `formatValue`
- series: `ensureStrictAscending`, `alignMarkersToSeriesData`
- drawing layers for any Lightweight Charts series: `LevelSegmentsPrimitive` + `levelsToSegments`, `VerticalLinesPrimitive`, `VolumeProfilePrimitive`
- themes: `THEMES`, `resolveTheme`

Types for everything ship with the package.

## The TradingView link

Lightweight Charts is free under the Apache 2.0 licence, which asks every page that shows a chart to carry a visible link to TradingView. Lightweight Charts can draw that link as a small logo on the chart, and this component leaves it on. If you turn it off with `chartOptions={{ layout: { attributionLogo: false } }}`, you must show the attribution elsewhere on your page. See the [Lightweight Charts README](https://github.com/tradingview/lightweight-charts#license).

This project is not affiliated with or endorsed by TradingView.

## Good to know

- The package can only be loaded with `import`, not with `require`. Lightweight Charts 5 is built that way, so this package is too. Vite, webpack, Next.js and other bundlers handle this without any setting.
- `time` must be a number of Unix seconds. Date strings and business-day objects are not supported for `data`.
- Candles are sorted by time and repeated times are dropped before drawing.
- Changing `timeframe`, `chartType`, `theme`, `timeZone`, `priceFormat` or `chartOptions` rebuilds the chart. Changing data, series, levels, markers or layers does not.
- To start clean for a different instrument, give the chart a different React `key`.
- Live prices carry no volume: candles built live have open, high, low and close only.
- The volume profile splits each candle's volume into "buy" or "sell" by whether the candle closed up or down. That is a rough estimate, not real traded-side data.
- Fibonacci, volume profile and the moving average are drawing aids. They are not trading advice. See the [disclaimer](https://github.com/quantqbit/quantqbit-oss/blob/main/DISCLAIMER.md).

## Licence

[MIT](https://github.com/quantqbit/quantqbit-oss/blob/main/LICENSE)
