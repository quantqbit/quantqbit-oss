"""Causal, non-repainting prefix-invariance and replay tests for market_structure."""

import numpy as np
import pytest

from helpers import BASE_TS, make_candles, random_walk, sample_series
from quantqbit_patterns import CandleData, MarketStructureAnalyzer, MarketStructureIncremental
from quantqbit_patterns.market_structure import StructureBreak


def _build_repaint_repro_rows():
    """
    Construct a 25-bar series with swing_lookback=5:
    - Peak at index 5 (high=110), surrounded by lower highs on 0..4 and 6..10 (confirmed at bar 10).
    - Bar 11 closes ABOVE 110 AND forms a higher local peak (high=116), confirmed at bar 16 (17th candle).
    - Bars 12..24 stay below 116.

    Under the old post-hoc alternating replacement bug, appending bar 16 replaced swing 5 with swing 11
    and erased the historical Bullish BOS at index 11.
    """
    rows = [
        (98, 100, 96, 99),      # 0
        (99, 102, 98, 101),     # 1
        (101, 104, 100, 103),   # 2
        (103, 106, 102, 105),   # 3
        (105, 108, 104, 107),   # 4
        (107, 110, 105, 106),   # 5  <-- swing high 110 (confirms at bar 10)
        (106, 107, 102, 103),   # 6
        (103, 104, 99, 100),    # 7
        (100, 102, 98, 101),    # 8
        (101, 105, 100, 104),   # 9
        (104, 108, 103, 107),   # 10 <-- 11th candle: confirms swing high at 5
        (107, 116, 106, 114),   # 11 <-- 12th candle: closes > 110 (BOS!) and is higher peak 116
        (114, 115, 110, 112),   # 12
        (112, 114, 109, 111),   # 13
        (111, 113, 108, 110),   # 14
        (110, 112, 107, 109),   # 15 <-- 16th candle
        (109, 111, 106, 108),   # 16 <-- 17th candle: confirms swing high at 11!
    ]
    for i in range(17, 25):
        base = 108 - (i - 16) * 0.4
        rows.append((base + 0.2, base + 1.0, base - 1.0, base))
    return rows


def test_bos_at_index_11_never_disappears_at_17_candles():
    rows = _build_repaint_repro_rows()
    analyzer = MarketStructureAnalyzer(swing_lookback=5)

    snapshots = {}
    for count in (12, 16, 17, 25):
        cd = make_candles(rows[:count], step=300)
        res = analyzer.analyze(cd)
        snapshots[count] = res
        sh_indices = [s.index for s in res.swing_highs]
        assert 5 in sh_indices, f"Swing high at 5 missing when {count} candles available"
        bos_11 = [
            ev for ev in res.structure_events
            if ev.index == 11 and ev.event_type == StructureBreak.BOS and ev.direction == 'bullish'
        ]
        assert len(bos_11) == 1, f"Bullish BOS at index 11 disappeared when {count} candles available"
        assert bos_11[0].swing_index == 5
        assert bos_11[0].level == pytest.approx(110.0)
        assert bos_11[0].pivot_time == BASE_TS + 5 * 300
        assert bos_11[0].confirmed_at == BASE_TS + 11 * 300
        assert bos_11[0].available_at == BASE_TS + 12 * 300

    # At 17 candles, swing 11 is appended alongside swing 5 (never replacing it)
    assert [s.index for s in snapshots[17].swing_highs] == [5, 11]
    assert snapshots[17].swing_highs[0].to_dict() == snapshots[12].swing_highs[0].to_dict()
    assert snapshots[17].structure_events[0].to_dict() == snapshots[12].structure_events[0].to_dict()
    assert snapshots[25].structure_events[0].to_dict() == snapshots[12].structure_events[0].to_dict()


def test_candle_by_candle_prefix_invariance_and_incremental_parity():
    candles = random_walk(n=250, seed=19, step=300, start=100.0, vol=1.5)
    cd_full = CandleData.from_dict_list(candles, timeframe='5m')
    analyzer = MarketStructureAnalyzer(swing_lookback=5)
    full = analyzer.analyze(cd_full)

    inc = MarketStructureIncremental(swing_lookback=5, timeframe='5m')
    full_sh_dicts = [s.to_dict() for s in full.swing_highs]
    full_sl_dicts = [s.to_dict() for s in full.swing_lows]
    full_ev_dicts = [e.to_dict() for e in full.structure_events]

    for t in range(1, len(candles) + 1):
        inc.push(candles[t - 1])
        inc_res = inc.result(include_trendlines=False)

        # Prefix invariance: every confirmed swing & event matches full history verbatim
        inc_sh = [s.to_dict() for s in inc_res.swing_highs]
        inc_sl = [s.to_dict() for s in inc_res.swing_lows]
        inc_ev = [e.to_dict() for e in inc_res.structure_events]
        assert inc_sh == full_sh_dicts[:len(inc_sh)]
        assert inc_sl == full_sl_dicts[:len(inc_sl)]
        assert inc_ev == full_ev_dicts[:len(inc_ev)]

        # Spot-check batch == incremental on every 10th bar and final bar
        if t % 10 == 0 or t == len(candles):
            batch = analyzer.analyze(CandleData.from_dict_list(candles[:t], timeframe='5m'))
            assert [s.to_dict() for s in batch.swing_highs] == inc_sh
            assert [s.to_dict() for s in batch.swing_lows] == inc_sl
            assert [e.to_dict() for e in batch.structure_events] == inc_ev

        # Causal `as_of` checks (no future leakage)
        bar_ts = candles[t - 1]['time']
        as_of_confirmed = full.as_of(bar_ts, by='confirmed_at')
        assert [e.to_dict() for e in as_of_confirmed.structure_events] == inc_ev
        assert [s.to_dict() for s in as_of_confirmed.swing_highs] == inc_sh
        assert [s.to_dict() for s in as_of_confirmed.swing_lows] == inc_sl

        # At bar_ts itself, events confirmed on bar_ts close are NOT yet available (available_at > bar_ts)
        as_of_available = full.as_of(bar_ts, by='available_at')
        for ev in as_of_available.structure_events:
            assert ev.confirmed_index < t - 1
            assert ev.available_at <= bar_ts

    assert len(full.structure_events) >= 2
    assert len(full.swing_highs) >= 4
    assert len(full.swing_lows) >= 4


@pytest.mark.parametrize('name', sorted(sample_series()))
def test_prefix_invariance_across_all_spec_samples(name):
    _, candles = sample_series()[name]
    analyzer = MarketStructureAnalyzer(swing_lookback=3)
    full = analyzer.analyze(CandleData.from_dict_list(candles, timeframe='1d'))
    full_ev = [e.to_dict() for e in full.structure_events]
    full_sh = [s.to_dict() for s in full.swing_highs]
    full_sl = [s.to_dict() for s in full.swing_lows]

    for t in range(1, len(candles) + 1):
        prefix = analyzer.analyze(CandleData.from_dict_list(candles[:t], timeframe='1d'))
        p_ev = [e.to_dict() for e in prefix.structure_events]
        p_sh = [s.to_dict() for s in prefix.swing_highs]
        p_sl = [s.to_dict() for s in prefix.swing_lows]
        assert p_sh == full_sh[:len(p_sh)]
        assert p_sl == full_sl[:len(p_sl)]
        assert p_ev == full_ev[:len(p_ev)]


def test_available_at_constant_across_timestamp_gaps():
    rows = _build_repaint_repro_rows()
    candles = []
    ts = BASE_TS
    for i, (o, h, l, c) in enumerate(rows):
        if i == 14:
            ts += 86400 * 3  # weekend gap after BOS confirmation
        elif i > 0:
            ts += 300
        candles.append({'time': ts, 'open': o, 'high': h, 'low': l, 'close': c, 'volume': 0.0})

    analyzer = MarketStructureAnalyzer(swing_lookback=5)
    r_before_gap = analyzer.analyze(CandleData.from_dict_list(candles[:12], timeframe='5m'))
    r_after_gap = analyzer.analyze(CandleData.from_dict_list(candles, timeframe='5m'))
    assert r_before_gap.structure_events[0].available_at == r_after_gap.structure_events[0].available_at
    assert r_before_gap.structure_events[0].confirmed_at == r_after_gap.structure_events[0].confirmed_at


def test_supply_demand_zone_requires_full_post_confirmation_and_handles_edge_cases():
    analyzer = MarketStructureAnalyzer(swing_lookback=5)

    # Empty and short series
    assert analyzer.analyze(CandleData()).swing_highs == []
    assert analyzer.analyze(make_candles([(100, 101, 99, 100)] * 5)).structure_events == []

    # Flat prices & zero volume
    flat = make_candles([(100, 100, 100, 100, 0.0)] * 40)
    flat_res = analyzer.analyze(flat)
    assert flat_res.swing_highs == []
    assert flat_res.swing_lows == []
    assert flat_res.structure_events == []

    # Supply/demand zones are prefix-invariant (no trailing clamping to len - 1)
    rng = np.random.default_rng(7)
    rows = []
    price = 100.0
    for i in range(60):
        step = 1.5 if i < 10 else (0.05 * rng.normal() if i < 16 else 1.8 if i < 24 else 0.1 * rng.normal())
        o = price
        c = price + step
        spread = 0.2 if 10 <= i < 16 else 0.8
        rows.append((o, max(o, c) + spread, min(o, c) - spread, c, 1000.0))
        price = c
    full_cd = make_candles(rows)
    full_zones = analyzer.detect_supply_demand_zones(full_cd)
    for z in full_zones:
        assert z.confirmed_index == z.end_index + 5
        assert z.confirmed_index < len(rows)
        assert z.available_at > z.confirmed_at

