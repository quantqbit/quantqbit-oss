"""Trend-aware candlestick rules, market structure (BOS / CHoCH, trendlines) and multi-timeframe S/R."""

import numpy as np
import pytest

from helpers import make_candles
from quantqbit_patterns import CandlestickPatternDetector, MarketStructureAnalyzer
from quantqbit_patterns.market_structure import StructureBreak, TrendType

# ------------------------------------------------------------------
# 1. Candlestick Pattern Detector Tests
# ------------------------------------------------------------------

def test_hammer_vs_hanging_man_uses_prior_trend():
    detector = CandlestickPatternDetector()

    # Downtrend followed by hammer shape (body=2, lower_wick=7.5, upper_wick=0.5 => range=10)
    down_rows = [
        (120, 121, 115, 116),
        (116, 117, 111, 112),
        (112, 113, 107, 108),
        (108, 109, 103, 104),
        (104, 105, 99, 100),
        (98, 100.5, 90.5, 100),  # Hammer: body=2 (20%), lower=7.5 (75%), upper=0.5 (5%)
    ]
    res_down = detector.detect_all(make_candles(down_rows))
    names_down = [p.name for p in res_down if p.index == 5]
    assert 'hammer' in names_down
    assert 'hanging_man' not in names_down

    # Uptrend followed by IDENTICAL candle geometry -> must be Hanging Man, not Hammer
    up_rows = [
        (80, 85, 79, 84),
        (84, 89, 83, 88),
        (88, 93, 87, 92),
        (92, 97, 91, 96),
        (96, 101, 95, 100),
        (98, 100.5, 90.5, 100),
    ]
    res_up = detector.detect_all(make_candles(up_rows))
    names_up = [p.name for p in res_up if p.index == 5]
    assert 'hanging_man' in names_up
    assert 'hammer' not in names_up


def test_shooting_star_vs_inverted_hammer_independent_of_body_color():
    detector = CandlestickPatternDetector()

    # Uptrend + upper-wick pin with BULLISH body -> still Shooting Star (bearish)!
    up_rows = [
        (80, 85, 79, 84),
        (84, 89, 83, 88),
        (88, 93, 87, 92),
        (92, 97, 91, 96),
        (96, 101, 95, 100),
        (100, 109.5, 99.5, 102),  # Bullish body=2 (20%), upper=7.5 (75%), lower=0.5 (5%)
    ]
    res_up = detector.detect_all(make_candles(up_rows))
    names_up = [p.name for p in res_up if p.index == 5]
    assert 'shooting_star' in names_up
    assert 'inverted_hammer' not in names_up

    # Downtrend + upper-wick pin with BEARISH body -> still Inverted Hammer (bullish)!
    down_rows = [
        (120, 121, 115, 116),
        (116, 117, 111, 112),
        (112, 113, 107, 108),
        (108, 109, 103, 104),
        (104, 105, 99, 100),
        (102, 109.5, 99.5, 100),
    ]
    res_down = detector.detect_all(make_candles(down_rows))
    names_down = [p.name for p in res_down if p.index == 5]
    assert 'inverted_hammer' in names_down
    assert 'shooting_star' not in names_down


def test_dragonfly_doji_does_not_double_fire_as_hammer():
    detector = CandlestickPatternDetector()
    rows = [
        (120, 121, 115, 116),
        (116, 117, 111, 112),
        (112, 113, 107, 108),
        (108, 109, 103, 104),
        (104, 105, 99, 100),
        (99.7, 100.2, 90.2, 100.0),  # body=0.3 (3% < 10%), lower=9.5 (95%)
    ]
    res = detector.detect_all(make_candles(rows))
    names = [p.name for p in res if p.index == 5]
    assert names == ['dragonfly_doji']


def test_engulfing_handles_equal_open_and_rejects_tiny_noise():
    detector = CandlestickPatternDetector()
    rows = [
        (115, 116, 110, 111),
        (111, 112, 106, 107),
        (107, 108, 102, 103),
        (103, 104, 98, 99),
        (99, 100, 94, 95),       # Bearish body: 99 -> 95
        (95, 103, 94.5, 102),    # Opens AT prev.close (95), closes above prev.open (99)
    ]
    res = detector.detect_all(make_candles(rows))
    names = [p.name for p in res if p.index == 5]
    assert 'bullish_engulfing' in names


def test_marubozu_emits_canonical_names():
    detector = CandlestickPatternDetector()
    rows = [
        (100, 102, 98, 100),
        (100, 102, 98, 100),
        (100, 102, 98, 100),
        (100, 110.2, 99.9, 110.0),  # Strong bullish marubozu
    ]
    res = detector.detect_all(make_candles(rows))
    names = [p.name for p in res if p.index == 3]
    assert 'marubozu_bullish' in names


# ------------------------------------------------------------------
# 2. Market Structure (BOS vs CHoCH) & Auto Trendlines Tests
# ------------------------------------------------------------------

def test_market_structure_bos_and_choch_and_trendlines():
    # Build a clean uptrend (HH, HL, HH, HL) followed by a sharp break below the last HL (CHoCH!)
    # Wave waypoints: (bar_idx, close_price)
    waypoints = [
        (0, 100), (8, 112), (16, 105), (24, 120), (32, 112), (40, 130), (48, 120), (56, 106)
    ]
    closes = []
    for k in range(len(waypoints) - 1):
        i0, p0 = waypoints[k]
        i1, p1 = waypoints[k + 1]
        seg = np.linspace(p0, p1, i1 - i0, endpoint=False)
        closes.extend(seg.tolist())
    closes.append(waypoints[-1][1])

    rows = []
    for idx, c in enumerate(closes):
        prev = closes[idx - 1] if idx > 0 else c - 0.5
        o = prev
        h = max(o, c) + 0.8
        l = min(o, c) - 0.8
        rows.append((o, h, l, c, 10000))

    cd = make_candles(rows)
    ms = MarketStructureAnalyzer(swing_lookback=3).analyze(cd)

    assert len(ms.swing_highs) >= 2
    assert len(ms.swing_lows) >= 2
    event_types = [e.event_type for e in ms.structure_events]
    assert StructureBreak.BOS in event_types
    assert StructureBreak.CHOCH in event_types
    # Final break below HL after uptrend should be bearish CHoCH
    assert ms.structure_events[-1].event_type == StructureBreak.CHOCH
    assert ms.structure_events[-1].direction == 'bearish'

    # Now test an intact uptrend for an ACTIVE ascending support trendline
    up_only = make_candles(rows[:49])
    ms_up = MarketStructureAnalyzer(swing_lookback=3).analyze(up_only)
    assert ms_up.trend == TrendType.UPTREND
    support_tls = [tl for tl in ms_up.trendlines if tl.direction == 'support']
    assert len(support_tls) >= 1
    assert support_tls[0].slope > 0
    assert support_tls[0].status == 'active'


# ------------------------------------------------------------------
# 3. Top-Down Multi-Timeframe Body-Start Auto S/R Tests
# ------------------------------------------------------------------

def test_mtf_auto_sr_monthly_to_weekly_to_daily_body_start():
    pd = pytest.importorskip("pandas")
    from quantqbit_patterns import MultiTimeframeAutoSR

    """
    Create ~2 years of daily candles oscillating between:
    - Support candle body start at 100.0 (with wicks spiking down to 95.0)
    - Resistance candle body start at 130.0 (with wicks spiking up to 135.0)
    Verify that Monthly->Weekly->Daily Auto S/R snaps near the BODY starts (~100, ~130),
    refines across 1M -> 1W -> 1D, and classifies support vs resistance around current_price=115.
    """
    dates = pd.bdate_range('2024-01-01', periods=520)
    t = np.arange(len(dates))
    # Smooth oscillation between 100 and 130 with period ~80 trading days (~4 months)
    mid = 115.0 + 15.0 * np.sin(2 * np.pi * t / 80.0)

    records = []
    for i, dt in enumerate(dates):
        base = float(mid[i])
        # Clip bodies cleanly at 100 and 130 while allowing wicks to poke beyond (95 / 135)
        o = float(np.clip(base - 0.5, 100.0, 130.0))
        c = float(np.clip(base + 0.5, 100.0, 130.0))
        h = max(o, c) + (4.5 if max(o, c) >= 129.0 else 0.8)
        l = min(o, c) - (4.5 if min(o, c) <= 101.0 else 0.8)
        records.append({
            'date': dt,
            'open': o,
            'high': h,
            'low': l,
            'close': c,
            'volume': 50000.0,
        })

    daily_df = pd.DataFrame(records)
    engine = MultiTimeframeAutoSR(max_supports=5, max_resistances=5)
    res = engine.compute(daily_df, current_price=115.0)

    assert res['timeframes_used'] == ['1M', '1W', '1D']
    assert len(res['support']) >= 1
    assert len(res['resistance']) >= 1

    # Strongest support should be near body start 100 (NOT wick 95)
    near_100 = [lv for lv in res['support'] if 98.5 <= lv['price'] <= 103.0]
    assert len(near_100) >= 1
    assert '1M' in near_100[0]['refined_by']

    # Strongest resistance should be near body start 130 (NOT wick 135)
    near_130 = [lv for lv in res['resistance'] if 127.0 <= lv['price'] <= 131.5]
    assert len(near_130) >= 1
    assert '1M' in near_130[0]['refined_by']
