# quantqbit-patterns

Find candlestick patterns, chart patterns and harmonic patterns in price candles, and get the exact points needed to draw each one.

- **38 candlestick patterns**: doji, hammer, engulfing, morning star, three white soldiers, kicker, abandoned baby, and more.
- **47 chart patterns**: triangles, wedges, flags, pennants, rectangles, double and triple tops and bottoms, head and shoulders, cup and handle, rounding and scallop shapes, diamonds, broadening shapes, island reversals, exhaustion gaps, and the "failed" form of many of them.
- **8 harmonic patterns**, each bullish and bearish: Gartley, Bat, Butterfly, Crab, Deep Crab, Cypher, Shark, ABCD.
- **Market structure**: swing highs and lows, breaks of structure, trendlines, support and resistance.

It needs only `numpy`. Python 3.10 or newer.

> This library finds shapes. It does not predict prices and it is not investment advice. Please read ["What the results mean"](#what-the-results-mean) before you rely on any number it gives you.

## Install

```bash
pip install quantqbit-patterns
```

## Quick start

```python
from quantqbit_patterns import scan

candles = [
    # time is Unix seconds
    {"time": 1767225600, "open": 100.0, "high": 104.0, "low": 99.0, "close": 103.0, "volume": 12000},
    {"time": 1767312000, "open": 103.0, "high": 105.0, "low": 101.0, "close": 102.0, "volume": 9000},
    # ... at least a few dozen candles
]

report = scan(candles)

for p in report["chart_patterns"]:
    print(p["name"], p["signal"], p["status"], p["start_time"], p["end_time"])

for p in report["candle_patterns"]:
    print(p["name"], p["type"], p["timestamp"])
```

`scan()` returns plain dictionaries and lists, ready for `json.dumps`. The JavaScript package [`@quantqbit/pattern-overlays`](https://github.com/quantqbit/quantqbit-oss/tree/main/libs/patterns/js) draws this report on a chart.

```python
scan(
    candles,
    chart=True,              # chart patterns (and harmonic patterns)
    candlestick=True,        # candlestick patterns
    structure=False,         # add market structure
    lookback=50,             # how many of the newest candles each chart pattern may span
    tolerance=0.02,          # how far apart two prices may be and still count as "the same level" (2%)
    include_harmonics=True,
    swing_lookback=5,        # candles on each side needed to confirm a turning point (for structure)
)
```

Candles may be dictionaries (`time` or `timestamp`, `open`, `high`, `low`, `close`, optional `volume`) or a `CandleData` object.

## The report

```json
{
  "format": "quantqbit-patterns/1",
  "candles_count": 51,
  "first_time": 1700000000,
  "last_time": 1704320000,
  "chart_patterns": [
    {
      "name": "ascending_triangle",
      "pattern_type": "continuation",
      "signal": "bullish",
      "status": "breakout",
      "confidence": 0.671,
      "start_index": 7, "end_index": 50,
      "start_time": 1700604800, "end_time": 1704320000,
      "resistance": 110.6, "support": 107.4,
      "geometry": {
        "kind": "channel",
        "unit": "time",
        "upper": [[1700604800, 110.6], [1704320000, 110.6]],
        "lower": [[1701123200, 100.42], [1704320000, 108.05]]
      }
    }
  ],
  "candle_patterns": [
    { "name": "doji", "type": "neutral", "index": 0, "timestamp": 1700000000, "confidence": 0.54 }
  ]
}
```

`geometry` holds the points of the shape as `[time, price]`. Its `kind` says how to read them:

| `kind` | Used for | Points it holds |
|---|---|---|
| `channel` | triangles, wedges, flags, pennants, rectangles, broadening shapes | an `upper` line and a `lower` line (and a `pole` for flags) |
| `pivots` | double and triple tops and bottoms, head and shoulders | the turning points, and a `neckline` |
| `harmonic` | Gartley, Bat, Butterfly, ... | the points X, A, B, C, D and their ratios |
| `diamond` | diamond top and bottom | the four corners |
| `cup_handle` | cup and handle | the rims, the bottom, the handle |
| `curve` | rounding and scallop shapes | points along the curve |
| `island` | island reversals, exhaustion gaps | the island and the two gaps |

The full format is in [`pattern-format.schema.json`](https://github.com/quantqbit/quantqbit-oss/blob/main/libs/patterns/spec/pattern-format.schema.json), with sample reports in [`spec/samples`](https://github.com/quantqbit/quantqbit-oss/tree/main/libs/patterns/spec/samples).

## Using the finders directly

```python
from quantqbit_patterns import (
    CandleData, CandlestickPatternDetector, ChartPatternDetector,
    HarmonicPatternDetector, MarketStructureAnalyzer, to_drawable,
)

data = CandleData.from_dict_list(candles, timeframe="1d", symbol="ACME")

chart_patterns = ChartPatternDetector(lookback=50, tolerance=0.02).detect_all(data)
candle_patterns = CandlestickPatternDetector().detect_all(data)
harmonics = HarmonicPatternDetector().detect_all(data)
structure = MarketStructureAnalyzer(swing_lookback=5).analyze(data)

print(chart_patterns[0].to_dict())
```

The finders report positions as candle numbers (`start_index`, `[bar, price]` points). `to_drawable()` adds real times, which is what a chart needs:

```python
drawable = to_drawable(chart_patterns, data)   # adds start_time / end_time and turns geometry into [time, price]
```

### Support and resistance across timeframes

`MultiTimeframeAutoSR` builds support and resistance from daily, weekly and monthly candles. It needs pandas:

```bash
pip install "quantqbit-patterns[sr]"
```

## What the results mean

Please read this part.

**A pattern is a shape, not a forecast.** "Bullish" and "bearish" are the names textbooks give a shape. This library does not test whether prices rose or fell after any pattern, and it makes no claim that they do.

**`confidence` is not a success rate.** It is a number between 0 and 1 for how cleanly the candles fit the shape. It starts from a hand-set value for each pattern type (`BASE_CONFIDENCE` in the code) and is adjusted by things like volume and how exact the fit is. Nobody measured it against outcomes. Use it to sort or filter shapes, not as a probability.

**`entry_price`, `stop_loss`, `target`, `support`, `resistance` are geometry.** They come from textbook rules applied to the shape, such as "the height of the pattern added to the breakout level". They are not tested trade levels and they are not advice.

**Recent patterns can change ("repainting").** A turning point is only known once candles exist on both sides of it. So the newest few candles cannot yet contain a confirmed turning point, and a pattern that ends near the newest candle may move, change status or vanish when the next candles arrive. If you study patterns on past data, only use what could have been known at each moment: run the finder on the candles up to that moment, not on the full history.

**Prices in the results are rounded to 2 decimals.** This suits prices such as 104.25. For instruments quoted with more decimals (many currency pairs, low-priced coins), multiply your prices by a fixed factor before scanning and divide the results back.

**Results depend on the settings.** `lookback` and `tolerance` change what is found. There are no "right" values.

**Your data is trusted as it is.** The library does not check for gaps, bad ticks or adjusted prices.

## What is not included

- Any measurement of what prices did after a pattern.
- A scanner that reports only what was knowable at each past candle (a "causal" scanner). It may be added later.
- Data download. Bring your own candles.

## Development

```bash
pip install -e ".[dev]"
ruff check .
pytest
```

If you change what the finder reports, rebuild the sample files that the JavaScript tests also read:

```bash
python ../spec/make_samples.py
```

## Licence

[MIT](https://github.com/quantqbit/quantqbit-oss/blob/main/LICENSE). See also the project [disclaimer](https://github.com/quantqbit/quantqbit-oss/blob/main/DISCLAIMER.md).
