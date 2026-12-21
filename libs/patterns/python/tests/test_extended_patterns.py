"""Extended candlestick patterns, harmonic XABCD patterns and chart-pattern geometry."""

import numpy as np

from helpers import make_candles, piecewise_series
from quantqbit_patterns import CandlestickPatternDetector, ChartPatternDetector, HarmonicPatternDetector

# ------------------------------------------------------------------
# 1. Extended Candlestick Patterns
# ------------------------------------------------------------------

def test_three_outside_up_and_down():
    det = CandlestickPatternDetector()
    up_rows = [
        (120, 121, 115, 116),
        (116, 117, 111, 112),
        (112, 113, 107, 108),
        (108, 109, 104, 105),  # C1 bearish
        (104, 111, 103.5, 110),  # C2 bullish engulfing
        (110, 115, 109.5, 114),  # C3 bullish close > C2 close
    ]
    names = [p.name for p in det.detect_all(make_candles(up_rows)) if p.index == 5]
    assert 'three_outside_up' in names

    dn_rows = [
        (80, 85, 79, 84),
        (84, 89, 83, 88),
        (88, 93, 87, 92),
        (92, 96, 91, 95),       # C1 bullish
        (96, 96.5, 89.5, 90),   # C2 bearish engulfing
        (90, 90.5, 85, 86),     # C3 bearish close < C2 close
    ]
    names_dn = [p.name for p in det.detect_all(make_candles(dn_rows)) if p.index == 5]
    assert 'three_outside_down' in names_dn


def test_rising_and_falling_three_methods():
    det = CandlestickPatternDetector()
    rising = [
        (90, 92, 89, 91),
        (91, 93, 90, 92),
        (92, 94, 91, 93),
        (93, 103, 92.5, 102),    # C1 long bullish
        (101.5, 102, 99, 99.5),  # C2 small bearish inside C1
        (99.5, 100, 97.5, 98),   # C3 small bearish inside C1
        (98, 98.5, 96, 96.5),    # C4 small bearish inside C1
        (97, 106, 96.5, 105),    # C5 long bullish closing above C1 close
    ]
    names_r = [p.name for p in det.detect_all(make_candles(rising)) if p.index == 7]
    assert 'rising_three_methods' in names_r

    falling = [
        (120, 121, 118, 119),
        (119, 120, 117, 118),
        (118, 119, 116, 117),
        (117, 117.5, 107, 108),  # C1 long bearish
        (108.5, 111, 108, 110.5),
        (110.5, 112.5, 110, 112),
        (112, 114, 111.5, 113.5),
        (113, 113.5, 104, 105),  # C5 long bearish closing below C1 close
    ]
    names_f = [p.name for p in det.detect_all(make_candles(falling)) if p.index == 7]
    assert 'falling_three_methods' in names_f


def test_tristar_abandoned_baby_kicker_belt_hold():
    det = CandlestickPatternDetector()

    # Bullish Tri-Star: 3 consecutive Dojis with middle Doji gapping below
    tri_rows = [
        (120, 121, 115, 116),
        (116, 117, 111, 112),
        (112, 113, 107, 108),
        (105.0, 107.0, 103.0, 105.1),  # Doji 1
        (101.0, 103.0, 99.0, 101.1),   # Doji 2 (gapped below)
        (104.5, 106.5, 102.5, 104.6),  # Doji 3
    ]
    assert 'tristar_bullish' in [p.name for p in det.detect_all(make_candles(tri_rows)) if p.index == 5]

    # Bullish Abandoned Baby: strict shadow gaps around middle Doji
    baby_rows = [
        (120, 121, 115, 116),
        (116, 117, 111, 112),
        (112, 112.5, 105.0, 106.0),  # C1 bearish
        (102.0, 103.5, 100.5, 102.1),  # C2 Doji strictly below C1.low (105)
        (106.0, 113.0, 105.5, 112.0),  # C3 bullish strictly above C2.high (103.5)
    ]
    assert 'abandoned_baby_bullish' in [p.name for p in det.detect_all(make_candles(baby_rows)) if p.index == 4]

    # Bullish Kicker: strong bearish then gap open above prior open & rally
    kick_rows = [
        (120, 121, 115, 116),
        (116, 117, 111, 112),
        (112, 112.5, 104.0, 105.0),
        (114.0, 122.0, 113.8, 121.5),
    ]
    assert 'kicker_bullish' in [p.name for p in det.detect_all(make_candles(kick_rows)) if p.index == 3]

    # Bullish Belt Hold: opens at low, rallies strongly with moderate upper wick
    belt_rows = [
        (120, 121, 115, 116),
        (116, 117, 111, 112),
        (112, 113, 107, 108),
        (108, 109, 103, 104),
        (104, 105, 99, 100),
        (98.0, 108.0, 97.9, 106.0),  # body=8 (79%), lower_wick=0.1 (1%), upper_wick=2 (19.8%)
    ]
    assert 'belt_hold_bullish' in [p.name for p in det.detect_all(make_candles(belt_rows)) if p.index == 5]


# ------------------------------------------------------------------
# 2. Harmonic XABCD / ABCD Detector Tests
# ------------------------------------------------------------------

def test_harmonic_gartley_bat_butterfly_crab_detection():
    hdet = HarmonicPatternDetector(tolerance=0.05)

    # Exact Bullish Gartley: X=100, A=200 (XA=100), B=138.2 (0.618 XA), C=176.4 (0.618 AB), D=121.4 (0.786 XA)
    gartley_cd = piecewise_series([
        (0, 110), (5, 100.0), (13, 200.0), (21, 138.2), (29, 176.4), (37, 121.4), (43, 145.0),
    ])
    g_pats = hdet.detect_all(gartley_cd)
    g_names = [p.name for p in g_pats]
    assert 'harmonic_gartley_bullish' in g_names
    g = next(p for p in g_pats if p.name == 'harmonic_gartley_bullish')
    assert g.geometry['kind'] == 'harmonic'
    assert g.geometry['labels'] == ['X', 'A', 'B', 'C', 'D']
    assert len(g.geometry['pivots']) == 5

    # Exact Bullish Bat: X=100, A=200, B=150 (0.50 XA), C=180.9 (0.618 AB), D=111.4 (0.886 XA)
    bat_cd = piecewise_series([
        (0, 115), (5, 100.0), (13, 200.0), (21, 150.0), (29, 180.9), (37, 111.4), (43, 135.0),
    ])
    assert 'harmonic_bat_bullish' in [p.name for p in hdet.detect_all(bat_cd)]

    # Exact Bullish Butterfly: X=100, A=200, B=121.4 (0.786 XA), C=170 (0.618 AB), D=72.8 (1.272 XA)
    bfly_cd = piecewise_series([
        (0, 115), (5, 100.0), (13, 200.0), (21, 121.4), (29, 170.0), (37, 72.8), (43, 105.0),
    ])
    assert 'harmonic_butterfly_bullish' in [p.name for p in hdet.detect_all(bfly_cd)]

    # Exact Bullish Crab: X=100, A=200, B=150 (0.50 XA), C=180.9 (0.618 AB), D=38.2 (1.618 XA, CD/BC~4.6 -> use C=194 for CD/BC~3.5)
    # Use B=150 (0.50 XA), C=194.3 (0.886 AB -> BC=44.3), D=38.2 (1.618 XA -> CD=156.1, CD/BC=3.52)
    crab_cd = piecewise_series([
        (0, 115), (5, 100.0), (13, 200.0), (21, 150.0), (29, 194.3), (37, 38.2), (43, 75.0),
    ])
    assert 'harmonic_crab_bullish' in [p.name for p in hdet.detect_all(crab_cd)]


# ------------------------------------------------------------------
# 3. Extended Classic Chart Patterns + Geometry Tests
# ------------------------------------------------------------------

def test_diamond_scallop_island_and_cup_handle_geometry():
    det = ChartPatternDetector(lookback=50, include_harmonics=False)

    # Diamond Bottom: broadening left (104/96 -> 115/85) then contracting right (105/95) + breakout
    diamond_cd = piecewise_series([
        (0, 100), (5, 104), (10, 96), (17, 115), (23, 85), (30, 105), (35, 95), (40, 109),
    ])
    d_pats = det.detect_all(diamond_cd)
    d_match = [p for p in d_pats if p.name in ('diamond_bottom', 'diamond_top')]
    assert len(d_match) >= 1
    assert d_match[0].geometry['kind'] == 'diamond'
    assert len(d_match[0].geometry['vertices']) == 4

    # Ascending Scallop: quadratic bowl with right rim surging above left rim
    x = np.linspace(-1.0, 1.0, 36)
    bowl = 100.0 + 18.0 * (x ** 2) + 4.0 * x
    s_rows = [(bowl[i], bowl[i] + 1.0, bowl[i] - 1.0, bowl[i] + 0.2, 10000.0) for i in range(36)]
    s_pats = det.detect_all(make_candles(s_rows))
    sc_match = [p for p in s_pats if p.name == 'ascending_scallop']
    assert len(sc_match) >= 1
    assert sc_match[0].geometry['kind'] == 'curve'
    assert len(sc_match[0].geometry['curve_points']) == 9

    # Bullish Island Reversal: gap down -> 4-bar isolated bottom -> gap up
    isl_rows = []
    for i in range(12):
        base = 120.0 - i * 0.5
        isl_rows.append((base, base + 1.0, base - 1.0, base - 0.3, 10000.0))
    # Gap down into 4-bar island well below 113.5
    for _ in range(4):
        isl_rows.append((102.0, 103.5, 100.5, 102.5, 12000.0))
    # Gap up back above 112
    for i in range(4):
        base = 114.0 + i * 1.2
        isl_rows.append((base, base + 1.5, base - 0.5, base + 1.0, 15000.0))
    isl_pats = det.detect_all(make_candles(isl_rows))
    isl_match = [p for p in isl_pats if p.name == 'island_reversal_bullish']
    assert len(isl_match) >= 1
    assert isl_match[0].geometry['kind'] == 'island'
    assert 'gap_in' in isl_match[0].geometry and 'gap_out' in isl_match[0].geometry

    # Cup & Handle emits explicit cup_handle geometry (not None)
    cup_x = np.linspace(-1.0, 1.0, 26)
    cup_p = 100.0 + 15.0 * (cup_x ** 2)  # 115 -> 100 -> 115
    hdl_p = np.linspace(114.5, 111.0, 9)
    ch_prices = np.concatenate([cup_p, hdl_p, [116.5]])
    ch_rows = [(p, p + 0.8, p - 0.8, p, 10000.0) for p in ch_prices]
    ch_pats = det.detect_all(make_candles(ch_rows))
    ch_match = [p for p in ch_pats if p.name == 'cup_handle']
    assert len(ch_match) >= 1
    assert ch_match[0].geometry['kind'] == 'cup_handle'
    assert len(ch_match[0].geometry['cup_curve']) == 7
