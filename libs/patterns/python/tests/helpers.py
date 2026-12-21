"""Made-up candle builders shared by the tests. No market data is used anywhere."""

import numpy as np

from quantqbit_patterns import Candle, CandleData

BASE_TS = 1700000000
DAY = 86400


def make_candles(rows, timeframe="1d", symbol="TEST", step=DAY):
    candles = []
    for i, r in enumerate(rows):
        o, h, l, c = r[:4]
        v = r[4] if len(r) > 4 else 10000.0
        candles.append(
            Candle(timestamp=BASE_TS + i * step, open=float(o), high=float(h), low=float(l), close=float(c), volume=float(v))
        )
    return CandleData(candles=candles, timeframe=timeframe, symbol=symbol)


def piecewise_series(anchors, half_spread=0.6):
    """Candles that move in straight lines between (bar_number, price) turning points."""
    anchors = sorted(anchors, key=lambda x: x[0])
    n = anchors[-1][0] + 1
    prices = np.zeros(n, dtype=float)
    for k in range(len(anchors) - 1):
        i0, p0 = anchors[k]
        i1, p1 = anchors[k + 1]
        for idx in range(i0, i1 + 1):
            frac = (idx - i0) / max(i1 - i0, 1)
            prices[idx] = p0 + (p1 - p0) * frac

    rows = []
    for i in range(n):
        c = prices[i]
        o = prices[i - 1] if i > 0 else c
        hi = max(o, c) + half_spread
        lo = min(o, c) - half_spread
        rows.append((o, hi, lo, c, 10000.0))
    # Pin the exact turning-point prices so the highs and lows land on the anchors.
    for idx, px in anchors:
        o, hi, lo, c, v = rows[idx]
        if 0 < idx < n - 1:
            if px >= prices[idx - 1] and px >= prices[idx + 1]:
                rows[idx] = (o, px, min(lo, px - half_spread), c, v)
            elif px <= prices[idx - 1] and px <= prices[idx + 1]:
                rows[idx] = (o, max(hi, px + half_spread), px, c, v)
    return make_candles(rows)


def random_walk(n=400, seed=7, step=300, start=100.0, vol=1.0):
    """A seeded random walk as a list of candle dicts (time, open, high, low, close, volume)."""
    rng = np.random.default_rng(seed)
    closes = start + np.cumsum(rng.normal(0, vol, n))
    opens = np.concatenate([[closes[0]], closes[:-1]])
    highs = np.maximum(opens, closes) + np.abs(rng.normal(0, vol / 2, n))
    lows = np.minimum(opens, closes) - np.abs(rng.normal(0, vol / 2, n))
    vols = rng.uniform(1000, 5000, n)
    return [
        {
            "time": BASE_TS + i * step,
            "open": round(float(opens[i]), 2),
            "high": round(float(highs[i]), 2),
            "low": round(float(lows[i]), 2),
            "close": round(float(closes[i]), 2),
            "volume": round(float(vols[i]), 0),
        }
        for i in range(n)
    ]


def _rows_to_dicts(rows, step=DAY):
    return [
        {
            "time": BASE_TS + i * step,
            "open": round(float(r[0]), 2),
            "high": round(float(r[1]), 2),
            "low": round(float(r[2]), 2),
            "close": round(float(r[3]), 2),
            "volume": float(r[4]) if len(r) > 4 else 10000.0,
        }
        for i, r in enumerate(rows)
    ]


def _data_to_dicts(candle_data):
    return [
        {
            "time": int(c.timestamp),
            "open": round(float(c.open), 2),
            "high": round(float(c.high), 2),
            "low": round(float(c.low), 2),
            "close": round(float(c.close), 2),
            "volume": float(c.volume),
        }
        for c in candle_data
    ]


def sample_series():
    """
    One made-up candle series per shape kind, keyed by sample name.

    Each value is (expected geometry kind, list of candle dicts). These series
    feed the shared sample files in `libs/patterns/spec/samples/`.
    """
    out = {}

    # Triangle: flat ceiling with rising lows.
    out["channel"] = (
        "channel",
        _data_to_dicts(
            piecewise_series(
                [(0, 100), (6, 110), (12, 101), (18, 110), (24, 103.5), (30, 110), (36, 106), (42, 110), (46, 108), (50, 113.5)]
            )
        ),
    )

    # Double top with a neckline.
    out["pivots"] = (
        "pivots",
        _data_to_dicts(piecewise_series([(0, 88), (10, 110), (19, 99), (28, 110.2), (36, 95), (40, 93)])),
    )

    # Bullish Gartley: X=100, A=200, B=138.2, C=176.4, D=121.4.
    out["harmonic"] = (
        "harmonic",
        _data_to_dicts(
            piecewise_series([(0, 110), (5, 100.0), (13, 200.0), (21, 138.2), (29, 176.4), (37, 121.4), (43, 145.0)])
        ),
    )

    # Diamond: widening on the left, narrowing on the right, then a breakout.
    out["diamond"] = (
        "diamond",
        _data_to_dicts(
            piecewise_series([(0, 100), (5, 104), (10, 96), (17, 115), (23, 85), (30, 105), (35, 95), (40, 109)])
        ),
    )

    # Cup and handle.
    cup_x = np.linspace(-1.0, 1.0, 26)
    cup_p = 100.0 + 15.0 * (cup_x**2)
    hdl_p = np.linspace(114.5, 111.0, 9)
    ch_prices = np.concatenate([cup_p, hdl_p, [116.5]])
    out["cup_handle"] = ("cup_handle", _rows_to_dicts([(p, p + 0.8, p - 0.8, p, 10000.0) for p in ch_prices]))

    # Ascending scallop: a bowl whose right rim ends above the left rim.
    x = np.linspace(-1.0, 1.0, 36)
    bowl = 100.0 + 18.0 * (x**2) + 4.0 * x
    out["curve"] = (
        "curve",
        _rows_to_dicts([(bowl[i], bowl[i] + 1.0, bowl[i] - 1.0, bowl[i] + 0.2, 10000.0) for i in range(36)]),
    )

    # Island reversal: gap down, four isolated bars, gap up.
    isl = []
    for i in range(12):
        base = 120.0 - i * 0.5
        isl.append((base, base + 1.0, base - 1.0, base - 0.3, 10000.0))
    for _ in range(4):
        isl.append((102.0, 103.5, 100.5, 102.5, 12000.0))
    for i in range(4):
        base = 114.0 + i * 1.2
        isl.append((base, base + 1.5, base - 0.5, base + 1.0, 15000.0))
    out["island"] = ("island", _rows_to_dicts(isl))

    return out
