# QuantQbit open source

Charting and market-pattern libraries from [QuantQbit](https://github.com/quantqbit), free to use under the MIT licence.

| Library | What it does | Install |
|---|---|---|
| [`@quantqbit/chart`](libs/chart/js) | A React price chart on top of TradingView's Lightweight Charts. Candles, hollow candles, bars, Heikin-Ashi, line, area, baseline, causal Renko, synchronized `%` comparison, extra series and panes, live prices, time zones, price levels, multi-mode fractional-overlap volume profile, Fibonacci, moving average, and a slot for your own drawing layers. | `npm i @quantqbit/chart lightweight-charts` |
| [`quantqbit-patterns`](libs/patterns/python) | Python. Finds candlestick, chart and harmonic patterns plus causal non-repainting market structure, SMC (order blocks, FVGs, liquidity sweeps, dealing range), OLS regression channels and RSI/MACD divergences. | `pip install quantqbit-patterns` |
| [`@quantqbit/pattern-overlays`](libs/patterns/js) | JavaScript. Draws those patterns, SMC zones, regression channels and divergences on any Lightweight Charts series. Needs no React. | `npm i @quantqbit/pattern-overlays lightweight-charts` |
| [`@quantqbit/drawings`](libs/drawings/js) | JavaScript. Interactive drawing tools for Lightweight Charts (trendlines, channels, Fibonacci, anchored VWAP, fixed-range volume profile, risk-reward boxes, magnet, ruler, undo/redo, touch support and multi-chart sync). Zero network or storage I/O. | `npm i @quantqbit/drawings lightweight-charts` |

The four work together, and each also works alone.

```
your candles ──► quantqbit-patterns (Python) ──► report (JSON) ──► @quantqbit/pattern-overlays ──► shapes on the chart
                                                                              ▲
                                                             @quantqbit/chart or any Lightweight Charts chart
```

## Try it

**Live demo:** https://quantqbit.github.io/quantqbit-oss/ shows the chart with every pattern shape drawn on made-up prices. Nothing to install.

To run the same demo on your own machine:

```bash
git clone https://github.com/quantqbit/quantqbit-oss.git
cd quantqbit-oss
npm ci
npm run demo        # opens the demo on http://localhost:4173
```

## Please read before you use this with money

- This is charting and pattern-finding software. It is **not investment advice**, and nothing here tells you to buy or sell anything. See [DISCLAIMER.md](DISCLAIMER.md).
- A pattern on a chart is a shape, not a forecast. The "confidence" number on a pattern says how clean the shape is. It is a hand-set score, **not a measured success rate**.
- Patterns near the newest candles can change or disappear when new candles arrive. The Python README explains why.

## Repository layout

```
libs/<name>/js        an npm package
libs/<name>/python    a PyPI package
libs/<name>/spec      data formats and sample files shared by both languages
examples/demo         the demo site (also used by the browser tests)
templates/            starting points for a new library
tools/                scripts: start a new library, safety check
docs/                 how to add a library, how to release
```

One library is one folder under `libs/`. Each package has its own README, tests, version and changelog. See [docs/ADDING_A_LIBRARY.md](docs/ADDING_A_LIBRARY.md).

## Working on the code

You need Node 20 or newer, and Python 3.10 or newer for the Python package.

```bash
npm ci
npm run check            # lint, types, tests, build, package and load checks for every JS package
npm run test:browser     # opens the demo in a real browser and checks that everything draws

cd libs/patterns/python
pip install -e ".[dev]"
ruff check . && pytest
```

See [CONTRIBUTING.md](CONTRIBUTING.md).

## Credits

The chart is built on [Lightweight Charts](https://github.com/tradingview/lightweight-charts) by TradingView, used under the Apache 2.0 licence. Its licence asks every page that shows a chart to carry a visible link to TradingView. The chart library keeps TradingView's logo link on the chart for that reason. See [NOTICE](NOTICE).

"TradingView" and "Lightweight Charts" are trademarks of TradingView, Inc. This project is not affiliated with or endorsed by TradingView.

## Licence

[MIT](LICENSE).
