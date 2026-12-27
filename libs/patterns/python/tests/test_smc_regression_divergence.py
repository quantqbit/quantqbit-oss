"""Tests for causal SMC (OB/FVG/Sweeps/Dealing Range), OLS Regression Channels, and RSI/MACD Divergences."""

import json
import math
from pathlib import Path

import numpy as np
import pytest

from helpers import make_candles, random_walk
from quantqbit_patterns import (
    CandleData,
    DivergenceDetector,
    DivergenceIncremental,
    MarketStructureAnalyzer,
    RegressionChannelDetector,
    SMCDetector,
    SMCIncremental,
    compute_macd,
    compute_regression_channel,
    compute_rsi,
    filter_as_of,
    filter_smc_as_of,
    scan,
)

SPEC = Path(__file__).resolve().parents[2] / 'spec'


def test_smc_batch_matches_incremental_and_respects_causality():
    candles = random_walk(n=260, seed=42, step=300, start=100.0, vol=1.4)
    cd = CandleData.from_dict_list(candles, timeframe='5m')

    batch = SMCDetector(swing_lookback=4, min_displacement_atr=0.6).analyze(cd)
    inc = SMCIncremental(swing_lookback=4, min_displacement_atr=0.6, timeframe='5m')
    inc.extend(candles)
    streamed = inc.result()

    assert batch.to_dict() == streamed.to_dict()
    assert len(batch.fair_value_gaps) >= 1
    assert len(batch.order_blocks) >= 1
    assert batch.dealing_range is not None

    # Every confirmation / availability timestamp must be strictly ordered
    for ob in batch.order_blocks:
        assert ob.pivot_time <= ob.confirmed_at < ob.available_at
        assert 0.0 <= ob.strength <= 1.0
        assert 0.0 <= ob.freshness <= 1.0
        assert 0.0 <= ob.mitigation_pct <= 1.0
        assert ob.lifecycle_events[0]['event'] == 'confirmed'
    for fg in batch.fair_value_gaps:
        assert fg.pivot_time <= fg.confirmed_at < fg.available_at
        assert fg.gap_size > 0
        assert fg.atr_size > 0
        assert 0.0 <= fg.fill_pct <= 1.0
    for sw in batch.liquidity_sweeps:
        assert sw.pivot_time < sw.confirmed_at < sw.available_at
        assert sw.sweep_depth > 0
        assert 0.0 <= sw.rejection_strength <= 1.0

    # Causal as_of filtering excludes future-confirmed items
    mid_ts = candles[120]['time']
    filtered = batch.as_of(mid_ts, by='available_at')
    for ob in filtered.order_blocks:
        assert ob.available_at <= mid_ts
    for fg in filtered.fair_value_gaps:
        assert fg.available_at <= mid_ts
    for sw in filtered.liquidity_sweeps:
        assert sw.available_at <= mid_ts

    smc_dict = batch.to_dict()
    assert len(filter_smc_as_of(smc_dict, mid_ts)['order_blocks']) == len(filtered.order_blocks)


def test_smc_fvg_shrinks_and_fills_and_sweep_fires():
    # Craft explicit bullish FVG at bars 0..2, partial fill at bar 3, full fill at bar 4
    rows = [
        (100, 102, 99, 101, 1000),   # 0: hi=102
        (102, 110, 102, 109, 2500),  # 1: impulse up
        (108, 112, 107, 111, 1500),  # 2: lo=107 -> bullish FVG [102, 107] (size 5)
        (110, 111, 104.5, 109, 1200),  # 3: dips to 104.5 -> 50% filled
        (109, 110, 102.0, 106, 1400),  # 4: touches 102.0 -> 100% filled
    ]
    res = SMCDetector(swing_lookback=2, min_fvg_atr=0.0).analyze(make_candles(rows, step=60))
    bull_fvgs = [g for g in res.fair_value_gaps if g.direction == 'bullish' and g.origin_index == 0]
    assert len(bull_fvgs) == 1
    g = bull_fvgs[0]
    assert g.status == 'filled'
    assert g.fill_pct == pytest.approx(1.0)
    assert g.filled_index == 4
    assert [ev['event'] for ev in g.lifecycle_events] == ['confirmed', 'partial_fill', 'filled']

    # Craft explicit sell-side liquidity sweep below swing low 95 (confirmed before sweep bar)
    sweep_rows = [
        (105, 106, 103, 104),
        (104, 105, 101, 102),
        (102, 103, 95, 97),     # 2: swing low = 95
        (97, 101, 96, 100),
        (100, 104, 99, 103),    # 4: confirms swing low at 2 (lb=2)
        (103, 104, 92, 101),    # 5: wicks to 92 (<95) and closes at 101 (>95) -> bullish sweep!
    ]
    sw_res = SMCDetector(swing_lookback=2).analyze(make_candles(sweep_rows, step=60))
    bull_sweeps = [s for s in sw_res.liquidity_sweeps if s.direction == 'bullish']
    assert len(bull_sweeps) == 1
    assert bull_sweeps[0].swept_level == pytest.approx(95.0)
    assert bull_sweeps[0].sweep_depth == pytest.approx(3.0)
    assert bull_sweeps[0].confirmed_index == 5
    assert bull_sweeps[0].rejection_strength > 0.6


def test_ols_regression_channel_exact_linear_and_rolling_parity():
    n = 120
    slope_true = 0.75
    rows = []
    for i in range(n):
        c = 100.0 + slope_true * i
        rows.append((c - 0.2, c + 1.0, c - 1.0, c, 1000.0))
    cd = make_candles(rows, step=300)
    ch = compute_regression_channel(cd, window=40, band_mult=2.0)
    assert ch is not None
    assert ch.slope == pytest.approx(slope_true, abs=1e-6)
    assert ch.r_squared == pytest.approx(1.0, abs=1e-6)
    assert ch.residual_std == pytest.approx(0.0, abs=1e-6)
    assert ch.signal == 'bullish'

    # Rolling O(N) vs exact batch parity on a noisy random walk
    walk_cd = CandleData.from_dict_list(random_walk(n=150, seed=11, step=300), timeframe='5m')
    rolling = RegressionChannelDetector(window=30, band_mult=2.0).rolling_features(walk_cd)
    assert len(rolling) == 150 - 30 + 1
    for sample_idx in (0, 25, 60, len(rolling) - 1):
        row = rolling[sample_idx]
        exact = compute_regression_channel(walk_cd, window=30, band_mult=2.0, end_index=row['index'])
        assert exact is not None
        assert row['slope'] == pytest.approx(exact.slope, abs=1e-7)
        assert row['r_squared'] == pytest.approx(exact.r_squared, abs=1e-6)
        assert row['residual_std'] == pytest.approx(exact.residual_std, abs=1e-6)
        assert row['current_mid'] == pytest.approx(exact.current_mid, abs=1e-6)


def test_rsi_macd_and_divergence_detector():
    # Basic RSI / MACD sanity checks
    rising = np.linspace(100.0, 150.0, 50)
    rsi = compute_rsi(rising, 14)
    assert math.isnan(rsi[13])
    assert rsi[14] > 90.0
    macd_l, sig_l, hist = compute_macd(rising)
    assert math.isnan(macd_l[24])
    assert not math.isnan(macd_l[25])
    assert not math.isnan(hist[-1])

    # Craft a series with lower price low but weaker downward momentum (regular bullish divergence)
    waypoints = [
        (0, 120), (15, 100), (25, 118), (35, 92), (45, 112), (55, 89), (65, 110),
    ]
    closes = []
    for k in range(len(waypoints) - 1):
        i0, p0 = waypoints[k]
        i1, p1 = waypoints[k + 1]
        closes.extend(np.linspace(p0, p1, i1 - i0, endpoint=False).tolist())
    closes.append(waypoints[-1][1])
    rows = [(c + 0.2, c + 0.8, c - 0.8, c, 1000.0) for c in closes]
    cd = make_candles(rows, step=300)

    divs = DivergenceDetector(pivot_left=3, pivot_right=3, min_pivot_bars=5, max_pivot_bars=40).detect_all(cd)
    assert len(divs) >= 1
    for d in divs:
        assert d.confirmation_delay == 3
        assert d.confirmed_index == d.p2_index + 3
        assert d.available_at > d.confirmed_at
        assert 0.0 <= d.divergence_strength <= 1.0
        assert d.p1_time < d.p2_time

    # Causal filter check
    early_ts = cd.candles[20].timestamp
    assert filter_as_of([d.to_dict() for d in divs], early_ts) == []


def test_scan_with_smc_regression_divergence_matches_schema():
    jsonschema = pytest.importorskip('jsonschema')
    schema = json.loads((SPEC / 'pattern-format.schema.json').read_text(encoding='utf-8'))
    validator = jsonschema.Draft202012Validator(schema)

    candles = random_walk(n=220, seed=7, step=300)
    # Default scan output must remain unchanged (no extra top-level keys)
    default_report = scan(candles)
    assert 'smc' not in default_report
    assert 'regression_channels' not in default_report
    assert 'divergences' not in default_report

    full_report = scan(candles, structure=True, smc=True, regression=True, divergence=True)
    assert json.loads(json.dumps(full_report)) == full_report
    errors = sorted(validator.iter_errors(full_report), key=str)
    assert not errors, errors[0].message
    assert len(full_report['regression_channels']) == 1
    assert full_report['regression_channels'][0]['geometry']['unit'] == 'time'



def test_p01_smc_as_of_exact_5_candle_repro_no_future_leakage():
    """Regression test for P0.1: historical SMCResult.as_of() must never leak future invalidation."""
    closes = [100.0, 102.0, 106.0, 107.0, 98.0]
    candles = [
        {
            'time': 600 + i * 60,
            'open': c,
            'high': c + 1.0,
            'low': c - 1.0,
            'close': c,
            'volume': 1000.0,
        }
        for i, c in enumerate(closes)
    ]
    det = SMCDetector(swing_lookback=2, min_fvg_atr=0.0)

    res_3 = det.analyze(CandleData.from_dict_list(candles[:3], timeframe='1m'))
    res_4 = det.analyze(CandleData.from_dict_list(candles[:4], timeframe='1m'))
    res_5 = det.analyze(CandleData.from_dict_list(candles, timeframe='1m'))

    # All 5 candles invalidate the first bullish FVG (origin_index=0, confirmed at bar 2) at bar 4
    fvg0_5 = [g for g in res_5.fair_value_gaps if g.id == 'fvg_bullish_0_2'][0]
    assert fvg0_5.available_index == 3
    assert fvg0_5.invalidated_index == 4
    assert fvg0_5.status == 'invalidated'

    # Querying cutoff=3 by available_index must be identical for 4-candle and 5-candle inputs
    snap_4 = res_4.as_of(3, by='available_index')
    snap_5 = res_5.as_of(3, by='available_index')
    assert snap_4 == snap_5 == res_3
    assert snap_4.to_dict() == snap_5.to_dict() == res_3.to_dict()
    assert snap_5.last_index == 2
    assert len(snap_5.fair_value_gaps) == 1
    assert snap_5.fair_value_gaps[0].id == 'fvg_bullish_0_2'
    assert snap_5.fair_value_gaps[0].invalidated_index is None
    assert snap_5.fair_value_gaps[0].invalidated_at is None
    assert snap_5.fair_value_gaps[0].status == 'open'
    assert snap_5.fair_value_gaps[0].fill_pct == 0.0
    assert [ev['event'] for ev in snap_5.fair_value_gaps[0].lifecycle_events] == ['confirmed']

    # Querying cutoff=3 by confirmed_index matches res_4 identically
    assert res_5.as_of(3, by='confirmed_index') == res_4
    assert res_5.as_of(3, by='confirmed_index').to_dict() == res_4.to_dict()

    # Serialized filter_smc_as_of also strips future invalidation
    filtered_dict = filter_smc_as_of(res_5.to_dict(), 3, by='available_index')
    assert len(filtered_dict['fair_value_gaps']) == 1
    assert filtered_dict['fair_value_gaps'][0]['invalidated_index'] is None
    assert filtered_dict['fair_value_gaps'][0]['status'] == 'open'
    assert [ev['event'] for ev in filtered_dict['fair_value_gaps'][0]['lifecycle_events']] == ['confirmed']


def test_p01_smc_as_of_complete_prefix_replay_equality():
    """Full snapshot equality: analyze(full).as_of(cutoff) == analyze(prefix) at every bar."""
    candles = random_walk(n=120, seed=19, step=300, start=100.0, vol=1.8)
    det = SMCDetector(swing_lookback=3, min_displacement_atr=0.5, min_fvg_atr=0.0, max_active_zones=8)
    full_cd = CandleData.from_dict_list(candles, timeframe='5m')
    full_res = det.analyze(full_cd)

    # Confirm non-trivial lifecycle mutations occurred in the full run
    assert any(ob.status in ('tested', 'mitigated', 'invalidated') for ob in full_res.order_blocks)
    assert any(g.status in ('partial', 'filled', 'invalidated') for g in full_res.fair_value_gaps)
    assert full_res.dealing_range is not None

    for k in range(1, len(candles)):
        prefix_res = det.analyze(CandleData.from_dict_list(candles[:k + 1], timeframe='5m'))
        by_conf_idx = full_res.as_of(k, by='confirmed_index')
        by_avail_idx = full_res.as_of(k + 1, by='available_index')
        by_conf_at = full_res.as_of(candles[k]['time'], by='confirmed_at')
        by_avail_at = full_res.as_of(candles[k]['time'] + 300, by='available_at')

        assert by_conf_idx == prefix_res
        assert by_avail_idx == prefix_res
        assert by_conf_at == prefix_res
        assert by_avail_at == prefix_res
        assert by_avail_at.to_dict() == prefix_res.to_dict()
        assert by_avail_at.last_index == k


def test_p1_divergence_and_regression_prefix_invariance_and_as_of():
    """Divergence strength & invalidation and RegressionChannel invalidation must not leak future bars."""
    waypoints = [
        (0, 120), (15, 100), (25, 118), (35, 92), (45, 112), (55, 89), (65, 110), (75, 80), (90, 115),
    ]
    closes = []
    for k in range(len(waypoints) - 1):
        i0, p0 = waypoints[k]
        i1, p1 = waypoints[k + 1]
        closes.extend(np.linspace(p0, p1, i1 - i0, endpoint=False).tolist())
    closes.append(waypoints[-1][1])
    rows = [(c + 0.2, c + 0.8, c - 0.8, c, 1000.0) for c in closes]
    full_cd = make_candles(rows, step=300)

    det = DivergenceDetector(pivot_left=3, pivot_right=3, min_pivot_bars=5, max_pivot_bars=40)
    full_divs = det.detect_all(full_cd)
    assert len(full_divs) >= 1

    # Incremental == Batch 1:1 parity
    inc = DivergenceIncremental(pivot_left=3, pivot_right=3, min_pivot_bars=5, max_pivot_bars=40, timeframe='5m')
    inc.extend(full_cd.candles)
    assert inc.result() == full_divs

    # Prefix invariance: divergence_strength and all fields at confirmation match prefix replay
    for d in full_divs:
        prefix_cd = make_candles(rows[:d.confirmed_index + 1], step=300)
        prefix_divs = det.detect_all(prefix_cd)
        matching = [p for p in prefix_divs if p.id == d.id]
        assert len(matching) == 1
        snap = d.as_of(d.available_at, by='available_at')
        assert snap is not None
        assert snap == matching[0]
        assert snap.invalidated_index is None
        assert snap.invalidated_at is None
        assert snap.divergence_strength == pytest.approx(matching[0].divergence_strength, abs=1e-12)

    # RegressionChannel.as_of strips future invalidation
    ch_full = compute_regression_channel(full_cd, window=30, end_index=55, invalidation_mult=1.5)
    assert ch_full is not None
    ch_prefix = compute_regression_channel(make_candles(rows[:56], step=300), window=30, end_index=55, invalidation_mult=1.5)
    assert ch_prefix is not None
    assert ch_full.as_of(ch_full.available_at, by='available_at') == ch_prefix


def test_p1_session_boundaries_overnight_gaps_and_irregular_timestamps():
    """Overnight gaps, weekend jumps, and irregular timestamps must never retroactively mutate available_at."""
    # Day 1 (5m bars), 18h overnight gap, Day 2 (5m bars), 65h weekend gap, Day 5 (irregular 10m & 5m)
    base = 1700000000
    times = []
    t = base
    for i in range(25):
        times.append(t)
        t += 300
    t += 18 * 3600  # overnight gap
    for i in range(25):
        times.append(t)
        t += 300
    t += 65 * 3600  # weekend gap
    for i in range(25):
        times.append(t)
        t += 600 if i % 3 == 0 else 300

    walk = random_walk(n=len(times), seed=31, step=300, start=200.0, vol=2.0)
    candles = [{**bar, 'time': ts} for bar, ts in zip(walk, times)]

    ms = MarketStructureAnalyzer(swing_lookback=3)
    smc = SMCDetector(swing_lookback=3, min_displacement_atr=0.5)

    full_cd = CandleData.from_dict_list(candles, timeframe='5m')
    full_ms = ms.analyze(full_cd)
    full_smc = smc.analyze(full_cd)

    # Check across session/overnight/weekend boundaries: prefix replay == full.as_of()
    for cut in (24, 25, 49, 50, len(candles) - 1):
        prefix_cd = CandleData.from_dict_list(candles[:cut + 1], timeframe='5m')
        pref_ms = ms.analyze(prefix_cd)
        pref_smc = smc.analyze(prefix_cd)

        ms_snap = full_ms.as_of(cut, by='confirmed_index')
        assert ms_snap.trend == pref_ms.trend
        assert ms_snap.swing_highs == pref_ms.swing_highs
        assert ms_snap.swing_lows == pref_ms.swing_lows
        assert ms_snap.structure_events == pref_ms.structure_events
        assert ms_snap.structure_break == pref_ms.structure_break
        assert ms_snap.break_level == pref_ms.break_level
        assert ms_snap.break_direction == pref_ms.break_direction
        for tl in ms_snap.trendlines:
            assert tl.end_index <= cut
            assert tl.break_index is None or tl.break_index <= cut
        assert full_smc.as_of(cut, by='confirmed_index') == pref_smc
        assert full_smc.as_of(candles[cut]['time'], by='confirmed_at') == pref_smc

        for ev in pref_ms.structure_events:
            assert ev.confirmed_at < ev.available_at
        for ob in pref_smc.order_blocks:
            assert ob.pivot_time <= ob.confirmed_at < ob.available_at
        for g in pref_smc.fair_value_gaps:
            assert g.pivot_time <= g.confirmed_at < g.available_at
