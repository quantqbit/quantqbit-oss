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

