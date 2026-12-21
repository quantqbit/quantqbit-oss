"""
Swing-based chart pattern detector.

Finds triangles, wedges, rectangles, broadening formations, double and triple
tops/bottoms, head and shoulders, flags, pennants, cup and handle, diamonds,
scallops, rounding tops/bottoms, island reversals and exhaustion gaps.

How it works:
- Boundaries are fitted on swing highs and swing lows, not on every bar.
- Size checks scale with ATR, so the same rules work on 1-minute and daily bars.
- Each result carries the breakout bar (if any), a retest level, a measured-move
  target and a `geometry` block that says exactly which points to draw.

Read the package README before relying on the output: swings are confirmed a few
bars late, so shapes near the newest bars can change (repaint), and the price
levels are textbook geometry, not advice.
"""

from typing import Any, Dict, List, Optional, Tuple

import numpy as np

from .candle import CandleData
from .harmonic_patterns import HarmonicPatternDetector
from .types import ChartPatternResult, ChartPatternType


class ChartPatternDetector:

    # Hand-set starting confidence per pattern. These are NOT measured win rates.
    # They only rank shapes against each other; adjust or replace them freely.
    BASE_CONFIDENCE = {
        'ascending_triangle': 0.591,
        'descending_triangle': 0.591,
        'failed_ascending_triangle': 0.640,
        'failed_descending_triangle': 0.640,
        'symmetrical_triangle': 0.550,
        'double_top': 0.638,
        'double_bottom': 0.638,
        'failed_double_top': 0.600,
        'failed_double_bottom': 0.600,
        'triple_top': 0.700,
        'triple_bottom': 0.700,
        'failed_triple_top': 0.620,
        'failed_triple_bottom': 0.620,
        'head_shoulders': 0.841,
        'inv_head_shoulders': 0.841,
        'failed_head_shoulders': 0.620,
        'failed_inv_head_shoulders': 0.620,
        'bullish_flag': 0.742,
        'bearish_flag': 0.742,
        'failed_bullish_flag': 0.600,
        'failed_bearish_flag': 0.600,
        'bullish_pennant': 0.700,
        'bearish_pennant': 0.700,
        'failed_bullish_pennant': 0.600,
        'failed_bearish_pennant': 0.600,
        'falling_wedge': 0.586,
        'rising_wedge': 0.586,
        'failed_falling_wedge': 0.610,
        'failed_rising_wedge': 0.610,
        'bullish_wedge': 0.586,
        'bearish_wedge': 0.586,
        'cup_handle': 0.680,
        'inv_cup_handle': 0.680,
        'diamond_bottom': 0.690,
        'diamond_top': 0.690,
        'ascending_scallop': 0.720,
        'descending_scallop': 0.700,
        'rounding_bottom': 0.710,
        'rounding_top': 0.690,
        'island_reversal_bullish': 0.740,
        'island_reversal_bearish': 0.740,
        'rectangle_bullish': 0.660,
        'rectangle_bearish': 0.660,
        'broadening_top': 0.630,
        'broadening_bottom': 0.630,
        'exhaustion_gap_bullish': 0.829,
        'exhaustion_gap_bearish': 0.829,
    }

    def __init__(self, lookback: int = 50, tolerance: float = 0.02, include_harmonics: bool = True):
        self.lookback = lookback
        self.tolerance = tolerance
        self.include_harmonics = include_harmonics

    @staticmethod
    def _atr(highs: np.ndarray, lows: np.ndarray, closes: np.ndarray, period: int = 14) -> float:
        n = len(closes)
        if n == 0:
            return 0.0
        tr = np.zeros(n, dtype=float)
        tr[0] = highs[0] - lows[0]
        if n > 1:
            prev_c = closes[:-1]
            tr[1:] = np.maximum(
                highs[1:] - lows[1:],
                np.maximum(np.abs(highs[1:] - prev_c), np.abs(lows[1:] - prev_c)),
            )
        return float(np.mean(tr[-min(period, n):]))

    def detect_all(self, candle_data: CandleData) -> List[ChartPatternResult]:
        n = len(candle_data)
        if n < 15:
            return []

        highs = candle_data.highs
        lows = candle_data.lows
        closes = candle_data.closes
        opens = candle_data.opens
        volumes = candle_data.volumes
        atr = self._atr(highs, lows, closes)

        patterns: List[ChartPatternResult] = []

        # Multi-scale window scanning: when n >= 160 (e.g. 1m/5m multi-day charts),
        # scan both short intraday windows (50 bars) AND wider multi-swing windows (up to 130 bars)
        # so 45-60 min intraday formations are never missed.
        primary_win = min(max(20, self.lookback), n)
        window_sizes = [primary_win]
        if n >= 160 and primary_win >= 90:
            window_sizes = [50, min(130, primary_win)]

        for win_size in window_sizes:
            step = max(8, win_size // 4)

            # Keep newer windows until ranking. Early first-match deduplication
            # could discard a later breakout of the same formation.
            def _add(pat: Optional[ChartPatternResult]):
                if pat is not None:
                    patterns.append(pat)

            for start in range(0, n - win_size + 1, step):
                end = start + win_size
                wh = highs[start:end]
                wl = lows[start:end]
                wc = closes[start:end]
                w_atr = self._atr(wh, wl, wc)

                _add(self._detect_triangle_or_wedge(wh, wl, wc, start, w_atr))
                _add(self._detect_rectangle_or_broadening(wh, wl, wc, start, w_atr))
                _add(self._detect_double_or_triple(wh, wl, wc, start, w_atr))
                _add(self._detect_hs_core(wh, wl, wc, start, w_atr))
                ch_pat = self._detect_cup_and_handle(wh, wl, wc, start, w_atr)
                _add(ch_pat)
                _add(self._detect_diamond(wh, wl, wc, start, w_atr))
                if ch_pat is None:
                    _add(self._detect_scallop_or_rounding(wh, wl, wc, start, w_atr))

            # Always include final window if step didn't land on the end
            if n >= win_size and (n - win_size) % step != 0:
                start = n - win_size
                wh, wl, wc = highs[start:], lows[start:], closes[start:]
                w_atr = self._atr(wh, wl, wc)
                _add(self._detect_triangle_or_wedge(wh, wl, wc, start, w_atr))
                _add(self._detect_rectangle_or_broadening(wh, wl, wc, start, w_atr))
                _add(self._detect_double_or_triple(wh, wl, wc, start, w_atr))
                _add(self._detect_hs_core(wh, wl, wc, start, w_atr))
                ch_pat = self._detect_cup_and_handle(wh, wl, wc, start, w_atr)
                _add(ch_pat)
                _add(self._detect_diamond(wh, wl, wc, start, w_atr))
                if ch_pat is None:
                    _add(self._detect_scallop_or_rounding(wh, wl, wc, start, w_atr))

        # Flags & Pennants across the dataset
        for fp in self.detect_flags_and_pennants(candle_data):
            patterns.append(fp)

        # Island Reversals (true dual-gap isolated clusters)
        for isl in self.detect_island_reversals(opens, highs, lows, closes, atr):
            patterns.append(isl)

        # Exhaustion Gaps
        for gap in self.detect_exhaustion_gaps(opens, highs, lows, closes, volumes, atr):
            patterns.append(gap)

        # Harmonic XABCD / ABCD Patterns (Gartley, Bat, Butterfly, Crab, Deep Crab, Cypher, Shark, AB=CD)
        if self.include_harmonics:
            for hp in HarmonicPatternDetector().detect_all(candle_data):
                patterns.append(hp)

        # Non-maximum suppression (NMS): prevent 4-6 overlapping patterns from cluttering the same bars.
        # Keep confirmed breakouts & highest-confidence shapes; allow at most 1 bullish + 1 bearish in any overlapping span.
        def _rank_key(p: ChartPatternResult):
            # A stale historical shape must not suppress a currently forming one.
            return (p.end_index >= n - 15, p.status == 'breakout', p.end_index,
                    float(p.confidence), -(p.end_index - p.start_index))

        kept: List[ChartPatternResult] = []
        for cand in sorted(patterns, key=_rank_key, reverse=True):
            c_len = max(1, cand.end_index - cand.start_index)
            redundant = False
            for ex in kept:
                if ex.signal != cand.signal:
                    continue
                ex_is_harm = (ex.geometry or {}).get('kind') == 'harmonic'
                cand_is_harm = (cand.geometry or {}).get('kind') == 'harmonic'
                if ex_is_harm != cand_is_harm:
                    continue
                inter = min(ex.end_index, cand.end_index) - max(ex.start_index, cand.start_index)
                if inter <= 0:
                    continue
                min_span = max(1, min(c_len, ex.end_index - ex.start_index))
                if (inter / min_span) >= 0.55:
                    redundant = True
                    break
            if not redundant:
                kept.append(cand)

        patterns = kept
        patterns.sort(key=lambda p: p.start_index)

        # Enforce minimum 1.5x causal local ATR stop-loss buffer (strictly <= p.end_index, zero future leak)
        for p in patterns:
            if p.entry_price is not None and p.stop_loss is not None:
                e_idx = max(1, min(n, int(p.end_index) + 1))
                local_atr = self._atr(highs[:e_idx], lows[:e_idx], closes[:e_idx])
                local_px = float(closes[e_idx - 1])
                min_sl_buf = max(local_atr * 1.5, local_px * 0.001)
                if p.signal == 'bullish' and (p.entry_price - p.stop_loss) < min_sl_buf:
                    p.stop_loss = p.entry_price - min_sl_buf
                elif p.signal == 'bearish' and (p.stop_loss - p.entry_price) < min_sl_buf:
                    p.stop_loss = p.entry_price + min_sl_buf

        return patterns

    # ------------------------------------------------------------------
    # Triangles & Wedges (fitted on actual swing highs & swing lows)
    # ------------------------------------------------------------------

    def _detect_triangle_or_wedge(
        self,
        highs: np.ndarray,
        lows: np.ndarray,
        closes: np.ndarray,
        offset: int,
        atr: float,
    ) -> Optional[ChartPatternResult]:
        n = len(highs)
        if n < 18:
            return None

        order = 2 if n < 45 else 3
        peaks = self._find_local_extrema(highs, mode='max', order=order)
        troughs = self._find_local_extrema(lows, mode='min', order=order)
        if len(peaks) < 2 or len(troughs) < 2:
            return None

        px = np.array([p[0] for p in peaks], dtype=float)
        py = np.array([p[1] for p in peaks], dtype=float)
        tx = np.array([t[0] for t in troughs], dtype=float)
        ty = np.array([t[1] for t in troughs], dtype=float)

        if px[-1] - px[0] < 6 or tx[-1] - tx[0] < 6:
            return None

        h_slope, h_int = np.polyfit(px, py, 1)
        l_slope, l_int = np.polyfit(tx, ty, 1)

        # Verify convergence: channel width at end must be meaningfully narrower than at start
        start_idx = int(min(px[0], tx[0]))
        end_idx = n - 1
        width_start = (h_int + h_slope * start_idx) - (l_int + l_slope * start_idx)
        width_end = (h_int + h_slope * end_idx) - (l_int + l_slope * end_idx)

        if width_start <= 0 or width_end <= 0:
            return None
        if width_end >= width_start * 0.82:  # Must genuinely converge
            return None

        # Validate that the fitted channel genuinely envelopes price (not slicing through the middle)
        bar_idx = np.arange(start_idx, end_idx + 1, dtype=float)
        u_vals = h_int + h_slope * bar_idx
        l_vals = l_int + l_slope * bar_idx
        env_tol = max(atr * 0.85, float(np.mean(closes)) * 0.0015)
        above_ratio = float(np.mean(closes[start_idx:end_idx + 1] > u_vals + env_tol))
        below_ratio = float(np.mean(closes[start_idx:end_idx + 1] < l_vals - env_tol))
        if above_ratio > 0.18 or below_ratio > 0.18:
            return None

        # Normalize slopes relative to ATR per bar
        norm = max(atr, float(np.mean(closes)) * 0.001, 1e-6)
        flat_thresh = 0.04 * norm  # Near-horizontal boundary
        trend_thresh = 0.03 * norm

        res_lvl = float(np.max(py[-2:]))
        sup_lvl = float(np.min(ty[-2:]))
        last_close = float(closes[-1])
        prev_close = float(closes[-2]) if n >= 2 else last_close
        height = max(width_start, res_lvl - sup_lvl)

        u_s_idx = int(px[0])
        l_s_idx = int(tx[0])
        last_sw_idx = int(max(px[-1], tx[-1]))

        def _first_cross(level_fn, is_up: bool) -> int:
            # Find exact first bar after the final defining swing where close crossed outside
            for b in range(max(1, last_sw_idx + 1), n):
                lv = float(level_fn(b))
                plv = float(level_fn(b - 1))
                if is_up and float(closes[b]) > lv and float(closes[b - 1]) <= plv:
                    return b
                if (not is_up) and float(closes[b]) < lv and float(closes[b - 1]) >= plv:
                    return b
            return end_idx

        def _tri_geom(u0: float, u1: float, l0: float, l1: float) -> Dict[str, Any]:
            return {
                'kind': 'channel',
                'upper': [[offset + u_s_idx, round(float(u0), 2)], [offset + end_idx, round(float(u1), 2)]],
                'lower': [[offset + l_s_idx, round(float(l0), 2)], [offset + end_idx, round(float(l1), 2)]],
            }

        # 1. Ascending Triangle: flat resistance + rising support (two-sided: up classic OR down failed)
        if abs(h_slope) <= flat_thresh and l_slope > trend_thresh:
            l0 = float(l_int + l_slope * l_s_idx)
            l1 = min(res_lvl, float(l_int + l_slope * end_idx))
            broken_up = last_close > res_lvl
            broken_down = last_close < l1
            if broken_down:
                bo_b = _first_cross(lambda b: min(res_lvl, l_int + l_slope * b), False)
                return ChartPatternResult(
                    name='failed_ascending_triangle',
                    pattern_type=ChartPatternType.REVERSAL,
                    signal='bearish',
                    confidence=self.BASE_CONFIDENCE['failed_ascending_triangle'] + (0.06 if bo_b == end_idx else 0.02),
                    start_index=offset + start_idx,
                    end_index=offset + end_idx,
                    breakout_index=offset + bo_b,
                    breakout_kind='failed_opposite',
                    is_fresh_breakout=(bo_b == end_idx),
                    entry_price=float(closes[bo_b]),
                    retest_entry=l1,
                    stop_loss=res_lvl,
                    target=l1 - height,
                    resistance=res_lvl,
                    support=l1,
                    status='breakout',
                    description='Failed ascending triangle — decisive breakdown below rising support',
                    geometry=_tri_geom(res_lvl, res_lvl, l0, l1),
                )
            bo_b = _first_cross(lambda b: res_lvl, True) if broken_up else None
            return ChartPatternResult(
                name='ascending_triangle',
                pattern_type=ChartPatternType.CONTINUATION,
                signal='bullish',
                confidence=self.BASE_CONFIDENCE['ascending_triangle'] + (0.08 if broken_up else 0.0),
                start_index=offset + start_idx,
                end_index=offset + end_idx,
                breakout_index=(offset + bo_b) if bo_b is not None else None,
                breakout_kind='classic',
                is_fresh_breakout=(bo_b == end_idx),
                entry_price=float(closes[bo_b]) if bo_b is not None else res_lvl,
                retest_entry=res_lvl,
                stop_loss=float(ty[-1]),
                target=res_lvl + height,
                resistance=res_lvl,
                support=float(ty[-1]),
                status='breakout' if broken_up else 'forming',
                description='Flat resistance with rising higher-lows trendline',
                geometry=_tri_geom(res_lvl, res_lvl, l0, l1),
            )

        # 2. Descending Triangle: flat support + falling resistance (two-sided: down classic OR up failed)
        if abs(l_slope) <= flat_thresh and h_slope < -trend_thresh:
            u0 = float(h_int + h_slope * u_s_idx)
            u1 = max(sup_lvl, float(h_int + h_slope * end_idx))
            broken_down = last_close < sup_lvl
            broken_up = last_close > u1
            if broken_up:
                bo_b = _first_cross(lambda b: max(sup_lvl, h_int + h_slope * b), True)
                return ChartPatternResult(
                    name='failed_descending_triangle',
                    pattern_type=ChartPatternType.REVERSAL,
                    signal='bullish',
                    confidence=self.BASE_CONFIDENCE['failed_descending_triangle'] + (0.06 if bo_b == end_idx else 0.02),
                    start_index=offset + start_idx,
                    end_index=offset + end_idx,
                    breakout_index=offset + bo_b,
                    breakout_kind='failed_opposite',
                    is_fresh_breakout=(bo_b == end_idx),
                    entry_price=float(closes[bo_b]),
                    retest_entry=u1,
                    stop_loss=sup_lvl,
                    target=u1 + height,
                    resistance=u1,
                    support=sup_lvl,
                    status='breakout',
                    description='Failed descending triangle — decisive upside breakout above falling resistance',
                    geometry=_tri_geom(u0, u1, sup_lvl, sup_lvl),
                )
            bo_b = _first_cross(lambda b: sup_lvl, False) if broken_down else None
            return ChartPatternResult(
                name='descending_triangle',
                pattern_type=ChartPatternType.CONTINUATION,
                signal='bearish',
                confidence=self.BASE_CONFIDENCE['descending_triangle'] + (0.08 if broken_down else 0.0),
                start_index=offset + start_idx,
                end_index=offset + end_idx,
                breakout_index=(offset + bo_b) if bo_b is not None else None,
                breakout_kind='classic',
                is_fresh_breakout=(bo_b == end_idx),
                entry_price=float(closes[bo_b]) if bo_b is not None else sup_lvl,
                retest_entry=sup_lvl,
                stop_loss=float(py[-1]),
                target=sup_lvl - height,
                resistance=float(py[-1]),
                support=sup_lvl,
                status='breakout' if broken_down else 'forming',
                description='Flat support with falling lower-highs trendline',
                geometry=_tri_geom(u0, u1, sup_lvl, sup_lvl),
            )

        # 3. Falling Wedge: BOTH slopes negative AND upper falls steeper than lower (two-sided!)
        if h_slope < -trend_thresh and l_slope < -trend_thresh and abs(h_slope) > abs(l_slope) * 1.15:
            upper_end = float(h_int + h_slope * end_idx)
            lower_end = float(l_int + l_slope * end_idx)
            broken_up = last_close > upper_end
            broken_dn = last_close < lower_end
            geom = _tri_geom(float(h_int + h_slope * u_s_idx), upper_end, float(l_int + l_slope * l_s_idx), lower_end)
            if broken_dn:
                bo_b = _first_cross(lambda b: l_int + l_slope * b, False)
                return ChartPatternResult(
                    name='failed_falling_wedge',
                    pattern_type=ChartPatternType.CONTINUATION,
                    signal='bearish',
                    confidence=self.BASE_CONFIDENCE['failed_falling_wedge'] + (0.06 if bo_b == end_idx else 0.02),
                    start_index=offset + start_idx,
                    end_index=offset + end_idx,
                    breakout_index=offset + bo_b,
                    breakout_kind='failed_opposite',
                    is_fresh_breakout=(bo_b == end_idx),
                    entry_price=float(closes[bo_b]),
                    retest_entry=lower_end,
                    stop_loss=upper_end,
                    target=lower_end - height,
                    resistance=upper_end,
                    support=lower_end,
                    status='breakout',
                    description='Failed falling wedge — decisive breakdown below lower trendline',
                    geometry=geom,
                )
            bo_b = _first_cross(lambda b: h_int + h_slope * b, True) if broken_up else None
            return ChartPatternResult(
                name='falling_wedge',
                pattern_type=ChartPatternType.REVERSAL,
                signal='bullish',
                confidence=self.BASE_CONFIDENCE['falling_wedge'] + (0.08 if broken_up else 0.0),
                start_index=offset + start_idx,
                end_index=offset + end_idx,
                breakout_index=(offset + bo_b) if bo_b is not None else None,
                breakout_kind='classic',
                is_fresh_breakout=(bo_b == end_idx),
                entry_price=float(closes[bo_b]) if bo_b is not None else upper_end,
                retest_entry=upper_end,
                stop_loss=float(ty[-1]),
                target=float(py[0]),
                resistance=upper_end,
                support=float(ty[-1]),
                status='breakout' if broken_up else 'forming',
                description='Converging downward wedge (bullish breakout setup)',
                geometry=geom,
            )

        # 4. Rising Wedge: BOTH slopes positive AND lower rises steeper than upper (two-sided!)
        if h_slope > trend_thresh and l_slope > trend_thresh and l_slope > h_slope * 1.15:
            upper_end = float(h_int + h_slope * end_idx)
            lower_end = float(l_int + l_slope * end_idx)
            broken_dn = last_close < lower_end
            broken_up = last_close > upper_end
            geom = _tri_geom(float(h_int + h_slope * u_s_idx), upper_end, float(l_int + l_slope * l_s_idx), lower_end)
            if broken_up:
                bo_b = _first_cross(lambda b: h_int + h_slope * b, True)
                return ChartPatternResult(
                    name='failed_rising_wedge',
                    pattern_type=ChartPatternType.CONTINUATION,
                    signal='bullish',
                    confidence=self.BASE_CONFIDENCE['failed_rising_wedge'] + (0.06 if bo_b == end_idx else 0.02),
                    start_index=offset + start_idx,
                    end_index=offset + end_idx,
                    breakout_index=offset + bo_b,
                    breakout_kind='failed_opposite',
                    is_fresh_breakout=(bo_b == end_idx),
                    entry_price=float(closes[bo_b]),
                    retest_entry=upper_end,
                    stop_loss=lower_end,
                    target=upper_end + height,
                    resistance=upper_end,
                    support=lower_end,
                    status='breakout',
                    description='Failed rising wedge — decisive upside breakout above upper trendline',
                    geometry=geom,
                )
            bo_b = _first_cross(lambda b: l_int + l_slope * b, False) if broken_dn else None
            return ChartPatternResult(
                name='rising_wedge',
                pattern_type=ChartPatternType.REVERSAL,
                signal='bearish',
                confidence=self.BASE_CONFIDENCE['rising_wedge'] + (0.08 if broken_dn else 0.0),
                start_index=offset + start_idx,
                end_index=offset + end_idx,
                breakout_index=(offset + bo_b) if bo_b is not None else None,
                breakout_kind='classic',
                is_fresh_breakout=(bo_b == end_idx),
                entry_price=float(closes[bo_b]) if bo_b is not None else lower_end,
                retest_entry=lower_end,
                stop_loss=float(py[-1]),
                target=float(ty[0]),
                resistance=float(py[-1]),
                support=lower_end,
                status='breakout' if broken_dn else 'forming',
                description='Converging upward wedge (bearish breakdown setup)',
                geometry=geom,
            )

        # 5. Symmetrical Triangle: upper falling, lower rising (bilateral)
        if h_slope < -trend_thresh and l_slope > trend_thresh:
            upper_end = float(h_int + h_slope * end_idx)
            lower_end = float(l_int + l_slope * end_idx)
            prev_u = float(h_int + h_slope * max(0, end_idx - 1))
            prev_l = float(l_int + l_slope * max(0, end_idx - 1))
            sig = 'bullish' if last_close > upper_end else ('bearish' if last_close < lower_end else 'neutral')
            fresh = (sig == 'bullish' and prev_close <= prev_u) or (sig == 'bearish' and prev_close >= prev_l)
            return ChartPatternResult(
                name='symmetrical_triangle',
                pattern_type=ChartPatternType.CONTINUATION,
                signal=sig,
                confidence=self.BASE_CONFIDENCE['symmetrical_triangle'] + (0.07 if sig != 'neutral' else 0.0),
                start_index=offset + start_idx,
                end_index=offset + end_idx,
                breakout_index=(offset + end_idx) if sig != 'neutral' else None,
                breakout_kind='bilateral',
                is_fresh_breakout=fresh,
                entry_price=last_close if sig != 'neutral' else upper_end,
                stop_loss=lower_end if sig == 'bullish' else (upper_end if sig == 'bearish' else None),
                target=(upper_end + height) if sig == 'bullish' else ((lower_end - height) if sig == 'bearish' else None),
                resistance=upper_end,
                support=lower_end,
                status='breakout' if sig != 'neutral' else 'forming',
                description='Converging symmetrical triangle consolidation',
                geometry=_tri_geom(float(h_int + h_slope * u_s_idx), upper_end, float(l_int + l_slope * l_s_idx), lower_end),
            )

        return None

    # ------------------------------------------------------------------
    # Double Top/Bottom & Triple Top/Bottom (with depth & separation)
    # ------------------------------------------------------------------

    def _detect_double_or_triple(
        self,
        highs: np.ndarray,
        lows: np.ndarray,
        closes: np.ndarray,
        offset: int,
        atr: float,
    ) -> Optional[ChartPatternResult]:
        n = len(highs)
        if n < 15:
            return None

        order = 2 if n < 45 else 3
        peaks = self._find_local_extrema(highs, mode='max', order=order)
        troughs = self._find_local_extrema(lows, mode='min', order=order)
        mean_close = float(np.mean(closes))
        min_depth = max(atr * 1.4, mean_close * 0.004)
        # Scale peak/trough equality tolerance to ATR so 5m charts (~20pt ATR) don't treat 500pt gaps as "equal"
        tol = min(self.tolerance, max(0.002, 1.5 * atr / max(mean_close, 1e-6)))
        min_sep = max(5, n // 10)
        last_close = float(closes[-1])
        prev_close = float(closes[-2]) if n >= 2 else last_close
        win_end_idx = offset + n - 1

        # Triple Top (two-sided: classic neckline breakdown OR failed resistance upside squeeze)
        if len(peaks) >= 3:
            p1, p2, p3 = peaks[-3:]
            if (p2[0] - p1[0]) >= min_sep and (p3[0] - p2[0]) >= min_sep:
                avg_p = (p1[1] + p2[1] + p3[1]) / 3.0
                if max(abs(p1[1] - avg_p), abs(p2[1] - avg_p), abs(p3[1] - avg_p)) / max(avg_p, 1e-6) < tol:
                    v1_rel = int(np.argmin(lows[p1[0]:p2[0] + 1]))
                    v2_rel = int(np.argmin(lows[p2[0]:p3[0] + 1]))
                    nl1 = float(lows[p1[0] + v1_rel])
                    nl2 = float(lows[p2[0] + v2_rel])
                    neckline = min(nl1, nl2)
                    res_top = max(float(p1[1]), float(p2[1]), float(p3[1]))
                    height = avg_p - neckline
                    if height >= min_depth:
                        broken_dn = last_close < neckline
                        broken_up = last_close > res_top
                        fresh_dn = broken_dn and prev_close >= neckline
                        fresh_up = broken_up and prev_close <= res_top
                        geom = {
                            'kind': 'pivots',
                            'pivots': [
                                [offset + p1[0], round(float(p1[1]), 2)],
                                [offset + p1[0] + v1_rel, round(nl1, 2)],
                                [offset + p2[0], round(float(p2[1]), 2)],
                                [offset + p2[0] + v2_rel, round(nl2, 2)],
                                [offset + p3[0], round(float(p3[1]), 2)],
                            ],
                            'neckline': [[offset + p1[0], round(neckline, 2)], [min(win_end_idx, offset + p3[0] + 5) if not (broken_dn or broken_up) else win_end_idx, round(neckline, 2)]],
                        }
                        if broken_up:
                            return ChartPatternResult(
                                name='failed_triple_top',
                                pattern_type=ChartPatternType.CONTINUATION,
                                signal='bullish',
                                confidence=self.BASE_CONFIDENCE['failed_triple_top'] + (0.06 if fresh_up else 0.02),
                                start_index=offset + p1[0],
                                end_index=win_end_idx,
                                breakout_index=win_end_idx,
                                breakout_kind='failed_opposite',
                                is_fresh_breakout=fresh_up,
                                entry_price=last_close,
                                retest_entry=res_top,
                                stop_loss=neckline,
                                target=res_top + height,
                                neckline=neckline,
                                resistance=res_top,
                                status='breakout',
                                description='Failed triple top — upside breakout above triple resistance',
                                geometry=geom,
                            )
                        return ChartPatternResult(
                            name='triple_top',
                            pattern_type=ChartPatternType.REVERSAL,
                            signal='bearish',
                            confidence=self.BASE_CONFIDENCE['triple_top'] + (0.08 if broken_dn else 0.0),
                            start_index=offset + p1[0],
                            end_index=win_end_idx if broken_dn else (offset + p3[0]),
                            breakout_index=win_end_idx if broken_dn else None,
                            breakout_kind='classic',
                            is_fresh_breakout=fresh_dn,
                            entry_price=last_close if broken_dn else neckline,
                            retest_entry=neckline,
                            stop_loss=neckline + height * 0.5,
                            target=neckline - height,
                            neckline=neckline,
                            resistance=avg_p,
                            status='breakout' if broken_dn else 'forming',
                            description='Three comparable peaks with confirmed neckline depth',
                            geometry=geom,
                        )

        # Triple Bottom (two-sided: classic neckline breakout OR failed support collapse)
        if len(troughs) >= 3:
            t1, t2, t3 = troughs[-3:]
            if (t2[0] - t1[0]) >= min_sep and (t3[0] - t2[0]) >= min_sep:
                avg_t = (t1[1] + t2[1] + t3[1]) / 3.0
                if max(abs(t1[1] - avg_t), abs(t2[1] - avg_t), abs(t3[1] - avg_t)) / max(avg_t, 1e-6) < tol:
                    v1_rel = int(np.argmax(highs[t1[0]:t2[0] + 1]))
                    v2_rel = int(np.argmax(highs[t2[0]:t3[0] + 1]))
                    nl1 = float(highs[t1[0] + v1_rel])
                    nl2 = float(highs[t2[0] + v2_rel])
                    neckline = max(nl1, nl2)
                    sup_bot = min(float(t1[1]), float(t2[1]), float(t3[1]))
                    height = neckline - avg_t
                    if height >= min_depth:
                        broken_up = last_close > neckline
                        broken_dn = last_close < sup_bot
                        fresh_up = broken_up and prev_close <= neckline
                        fresh_dn = broken_dn and prev_close >= sup_bot
                        geom = {
                            'kind': 'pivots',
                            'pivots': [
                                [offset + t1[0], round(float(t1[1]), 2)],
                                [offset + t1[0] + v1_rel, round(nl1, 2)],
                                [offset + t2[0], round(float(t2[1]), 2)],
                                [offset + t2[0] + v2_rel, round(nl2, 2)],
                                [offset + t3[0], round(float(t3[1]), 2)],
                            ],
                            'neckline': [[offset + t1[0], round(neckline, 2)], [min(win_end_idx, offset + t3[0] + 5) if not (broken_up or broken_dn) else win_end_idx, round(neckline, 2)]],
                        }
                        if broken_dn:
                            return ChartPatternResult(
                                name='failed_triple_bottom',
                                pattern_type=ChartPatternType.CONTINUATION,
                                signal='bearish',
                                confidence=self.BASE_CONFIDENCE['failed_triple_bottom'] + (0.06 if fresh_dn else 0.02),
                                start_index=offset + t1[0],
                                end_index=win_end_idx,
                                breakout_index=win_end_idx,
                                breakout_kind='failed_opposite',
                                is_fresh_breakout=fresh_dn,
                                entry_price=last_close,
                                retest_entry=sup_bot,
                                stop_loss=neckline,
                                target=sup_bot - height,
                                neckline=neckline,
                                support=sup_bot,
                                status='breakout',
                                description='Failed triple bottom — breakdown below triple support floor',
                                geometry=geom,
                            )
                        return ChartPatternResult(
                            name='triple_bottom',
                            pattern_type=ChartPatternType.REVERSAL,
                            signal='bullish',
                            confidence=self.BASE_CONFIDENCE['triple_bottom'] + (0.08 if broken_up else 0.0),
                            start_index=offset + t1[0],
                            end_index=win_end_idx if broken_up else (offset + t3[0]),
                            breakout_index=win_end_idx if broken_up else None,
                            breakout_kind='classic',
                            is_fresh_breakout=fresh_up,
                            entry_price=last_close if broken_up else neckline,
                            retest_entry=neckline,
                            stop_loss=neckline - height * 0.5,
                            target=neckline + height,
                            neckline=neckline,
                            support=avg_t,
                            status='breakout' if broken_up else 'forming',
                            description='Three comparable troughs with confirmed neckline height',
                            geometry=geom,
                        )

        # Double Top (two-sided: classic neckline breakdown OR failed resistance upside squeeze)
        if len(peaks) >= 2:
            p1, p2 = peaks[-2:]
            if (p2[0] - p1[0]) >= min_sep:
                if abs(p1[1] - p2[1]) / max(p1[1], 1e-6) < tol:
                    v_rel = int(np.argmin(lows[p1[0]:p2[0] + 1]))
                    neckline = float(lows[p1[0] + v_rel])
                    avg_p = (p1[1] + p2[1]) / 2.0
                    res_top = max(float(p1[1]), float(p2[1]))
                    height = avg_p - neckline
                    if height >= min_depth:
                        broken_dn = last_close < neckline
                        broken_up = last_close > res_top
                        fresh_dn = broken_dn and prev_close >= neckline
                        fresh_up = broken_up and prev_close <= res_top
                        geom = {
                            'kind': 'pivots',
                            'pivots': [
                                [offset + p1[0], round(float(p1[1]), 2)],
                                [offset + p1[0] + v_rel, round(neckline, 2)],
                                [offset + p2[0], round(float(p2[1]), 2)],
                            ],
                            'neckline': [[offset + p1[0], round(neckline, 2)], [min(win_end_idx, offset + p2[0] + 5) if not (broken_dn or broken_up) else win_end_idx, round(neckline, 2)]],
                        }
                        if broken_up:
                            return ChartPatternResult(
                                name='failed_double_top',
                                pattern_type=ChartPatternType.CONTINUATION,
                                signal='bullish',
                                confidence=self.BASE_CONFIDENCE['failed_double_top'] + (0.06 if fresh_up else 0.02),
                                start_index=offset + p1[0],
                                end_index=win_end_idx,
                                breakout_index=win_end_idx,
                                breakout_kind='failed_opposite',
                                is_fresh_breakout=fresh_up,
                                entry_price=last_close,
                                retest_entry=res_top,
                                stop_loss=neckline,
                                target=res_top + height,
                                neckline=neckline,
                                resistance=res_top,
                                status='breakout',
                                description='Failed double top — upside breakout above double resistance',
                                geometry=geom,
                            )
                        return ChartPatternResult(
                            name='double_top',
                            pattern_type=ChartPatternType.REVERSAL,
                            signal='bearish',
                            confidence=self.BASE_CONFIDENCE['double_top'] + (0.08 if broken_dn else 0.0),
                            start_index=offset + p1[0],
                            end_index=win_end_idx if broken_dn else (offset + p2[0]),
                            breakout_index=win_end_idx if broken_dn else None,
                            breakout_kind='classic',
                            is_fresh_breakout=fresh_dn,
                            entry_price=last_close if broken_dn else neckline,
                            retest_entry=neckline,
                            stop_loss=neckline + height * 0.5,
                            target=neckline - height,
                            neckline=neckline,
                            resistance=avg_p,
                            status='breakout' if broken_dn else 'forming',
                            description='Double top reversal with validated valley depth',
                            geometry=geom,
                        )

        # Double Bottom (two-sided: classic neckline breakout OR failed support collapse)
        if len(troughs) >= 2:
            t1, t2 = troughs[-2:]
            if (t2[0] - t1[0]) >= min_sep:
                if abs(t1[1] - t2[1]) / max(t1[1], 1e-6) < tol:
                    v_rel = int(np.argmax(highs[t1[0]:t2[0] + 1]))
                    neckline = float(highs[t1[0] + v_rel])
                    avg_t = (t1[1] + t2[1]) / 2.0
                    sup_bot = min(float(t1[1]), float(t2[1]))
                    height = neckline - avg_t
                    if height >= min_depth:
                        broken_up = last_close > neckline
                        broken_dn = last_close < sup_bot
                        fresh_up = broken_up and prev_close <= neckline
                        fresh_dn = broken_dn and prev_close >= sup_bot
                        geom = {
                            'kind': 'pivots',
                            'pivots': [
                                [offset + t1[0], round(float(t1[1]), 2)],
                                [offset + t1[0] + v_rel, round(neckline, 2)],
                                [offset + t2[0], round(float(t2[1]), 2)],
                            ],
                            'neckline': [[offset + t1[0], round(neckline, 2)], [min(win_end_idx, offset + t2[0] + 5) if not (broken_up or broken_dn) else win_end_idx, round(neckline, 2)]],
                        }
                        if broken_dn:
                            return ChartPatternResult(
                                name='failed_double_bottom',
                                pattern_type=ChartPatternType.CONTINUATION,
                                signal='bearish',
                                confidence=self.BASE_CONFIDENCE['failed_double_bottom'] + (0.06 if fresh_dn else 0.02),
                                start_index=offset + t1[0],
                                end_index=win_end_idx,
                                breakout_index=win_end_idx,
                                breakout_kind='failed_opposite',
                                is_fresh_breakout=fresh_dn,
                                entry_price=last_close,
                                retest_entry=sup_bot,
                                stop_loss=neckline,
                                target=sup_bot - height,
                                neckline=neckline,
                                support=sup_bot,
                                status='breakout',
                                description='Failed double bottom — breakdown below double support floor',
                                geometry=geom,
                            )
                        return ChartPatternResult(
                            name='double_bottom',
                            pattern_type=ChartPatternType.REVERSAL,
                            signal='bullish',
                            confidence=self.BASE_CONFIDENCE['double_bottom'] + (0.08 if broken_up else 0.0),
                            start_index=offset + t1[0],
                            end_index=win_end_idx if broken_up else (offset + t2[0]),
                            breakout_index=win_end_idx if broken_up else None,
                            breakout_kind='classic',
                            is_fresh_breakout=fresh_up,
                            entry_price=last_close if broken_up else neckline,
                            retest_entry=neckline,
                            stop_loss=neckline - height * 0.5,
                            target=neckline + height,
                            neckline=neckline,
                            support=avg_t,
                            status='breakout' if broken_up else 'forming',
                            description='Double bottom reversal with validated peak height',
                            geometry=geom,
                        )

        return None

    # ------------------------------------------------------------------
    # Head & Shoulders / Inverse Head & Shoulders
    # ------------------------------------------------------------------

    def _detect_hs_core(
        self,
        highs: np.ndarray,
        lows: np.ndarray,
        closes: np.ndarray,
        offset: int,
        atr: float,
    ) -> Optional[ChartPatternResult]:
        n = len(highs)
        if n < 18:
            return None

        order = 2 if n < 40 else 3
        mean_close = float(np.mean(closes))
        min_depth = max(atr * 1.4, mean_close * 0.004)
        sh_tol = min(self.tolerance * 1.5, max(0.003, 2.0 * atr / max(mean_close, 1e-6)))
        last_close = float(closes[-1])
        prev_close = float(closes[-2]) if n >= 2 else last_close
        win_end_idx = offset + n - 1

        peaks = self._find_local_extrema(highs, mode='max', order=order)
        if len(peaks) >= 3:
            ls, head, rs = peaks[-3:]
            if head[1] > ls[1] and head[1] > rs[1] and abs(ls[1] - rs[1]) / max(ls[1], 1e-6) < sh_tol:
                v1_rel = int(np.argmin(lows[ls[0]:head[0] + 1]))
                v2_rel = int(np.argmin(lows[head[0]:rs[0] + 1]))
                nl1 = float(lows[ls[0] + v1_rel])
                nl2 = float(lows[head[0] + v2_rel])
                neckline = (nl1 + nl2) / 2.0
                height = head[1] - neckline
                if height >= min_depth and (head[1] - max(ls[1], rs[1])) >= atr * 0.5:
                    broken_dn = last_close < neckline
                    broken_up = last_close > float(rs[1])
                    fresh_dn = broken_dn and prev_close >= neckline
                    fresh_up = broken_up and prev_close <= float(rs[1])
                    geom = {
                        'kind': 'pivots',
                        'pivots': [
                            [offset + ls[0], round(float(ls[1]), 2)],
                            [offset + ls[0] + v1_rel, round(nl1, 2)],
                            [offset + head[0], round(float(head[1]), 2)],
                            [offset + head[0] + v2_rel, round(nl2, 2)],
                            [offset + rs[0], round(float(rs[1]), 2)],
                        ],
                        'neckline': [[offset + ls[0] + v1_rel, round(nl1, 2)], [min(win_end_idx, offset + rs[0] + 5) if not (broken_dn or broken_up) else win_end_idx, round(nl2, 2)]],
                    }
                    if broken_up:
                        return ChartPatternResult(
                            name='failed_head_shoulders',
                            pattern_type=ChartPatternType.CONTINUATION,
                            signal='bullish',
                            confidence=self.BASE_CONFIDENCE['failed_head_shoulders'] + (0.06 if fresh_up else 0.02),
                            start_index=offset + ls[0],
                            end_index=win_end_idx,
                            breakout_index=win_end_idx,
                            breakout_kind='failed_opposite',
                            is_fresh_breakout=fresh_up,
                            entry_price=last_close,
                            retest_entry=float(rs[1]),
                            stop_loss=neckline,
                            target=float(rs[1]) + height,
                            neckline=neckline,
                            resistance=float(rs[1]),
                            status='breakout',
                            description='Failed Head & Shoulders — upside break above right shoulder',
                            geometry=geom,
                        )
                    return ChartPatternResult(
                        name='head_shoulders',
                        pattern_type=ChartPatternType.REVERSAL,
                        signal='bearish',
                        confidence=self.BASE_CONFIDENCE['head_shoulders'] + (0.05 if broken_dn else -0.05),
                        start_index=offset + ls[0],
                        end_index=win_end_idx if broken_dn else (offset + rs[0]),
                        breakout_index=win_end_idx if broken_dn else None,
                        breakout_kind='classic',
                        is_fresh_breakout=fresh_dn,
                        entry_price=last_close if broken_dn else neckline,
                        retest_entry=neckline,
                        stop_loss=float(rs[1]),
                        target=neckline - height,
                        neckline=neckline,
                        status='breakout' if broken_dn else 'forming',
                        description='Head & Shoulders bearish reversal',
                        geometry=geom,
                    )

        troughs = self._find_local_extrema(lows, mode='min', order=order)
        if len(troughs) >= 3:
            ls, head, rs = troughs[-3:]
            if head[1] < ls[1] and head[1] < rs[1] and abs(ls[1] - rs[1]) / max(ls[1], 1e-6) < sh_tol:
                v1_rel = int(np.argmax(highs[ls[0]:head[0] + 1]))
                v2_rel = int(np.argmax(highs[head[0]:rs[0] + 1]))
                nl1 = float(highs[ls[0] + v1_rel])
                nl2 = float(highs[head[0] + v2_rel])
                neckline = (nl1 + nl2) / 2.0
                height = neckline - head[1]
                if height >= min_depth and (min(ls[1], rs[1]) - head[1]) >= atr * 0.5:
                    broken_up = last_close > neckline
                    broken_dn = last_close < float(rs[1])
                    fresh_up = broken_up and prev_close <= neckline
                    fresh_dn = broken_dn and prev_close >= float(rs[1])
                    geom = {
                        'kind': 'pivots',
                        'pivots': [
                            [offset + ls[0], round(float(ls[1]), 2)],
                            [offset + ls[0] + v1_rel, round(nl1, 2)],
                            [offset + head[0], round(float(head[1]), 2)],
                            [offset + head[0] + v2_rel, round(nl2, 2)],
                            [offset + rs[0], round(float(rs[1]), 2)],
                        ],
                        'neckline': [[offset + ls[0] + v1_rel, round(nl1, 2)], [min(win_end_idx, offset + rs[0] + 5) if not (broken_up or broken_dn) else win_end_idx, round(nl2, 2)]],
                    }
                    if broken_dn:
                        return ChartPatternResult(
                            name='failed_inv_head_shoulders',
                            pattern_type=ChartPatternType.CONTINUATION,
                            signal='bearish',
                            confidence=self.BASE_CONFIDENCE['failed_inv_head_shoulders'] + (0.06 if fresh_dn else 0.02),
                            start_index=offset + ls[0],
                            end_index=win_end_idx,
                            breakout_index=win_end_idx,
                            breakout_kind='failed_opposite',
                            is_fresh_breakout=fresh_dn,
                            entry_price=last_close,
                            retest_entry=float(rs[1]),
                            stop_loss=neckline,
                            target=float(rs[1]) - height,
                            neckline=neckline,
                            support=float(rs[1]),
                            status='breakout',
                            description='Failed Inverse H&S — breakdown below right shoulder',
                            geometry=geom,
                        )
                    return ChartPatternResult(
                        name='inv_head_shoulders',
                        pattern_type=ChartPatternType.REVERSAL,
                        signal='bullish',
                        confidence=self.BASE_CONFIDENCE['inv_head_shoulders'] + (0.05 if broken_up else -0.05),
                        start_index=offset + ls[0],
                        end_index=win_end_idx if broken_up else (offset + rs[0]),
                        breakout_index=win_end_idx if broken_up else None,
                        breakout_kind='classic',
                        is_fresh_breakout=fresh_up,
                        entry_price=last_close if broken_up else neckline,
                        retest_entry=neckline,
                        stop_loss=float(rs[1]),
                        target=neckline + height,
                        neckline=neckline,
                        status='breakout' if broken_up else 'forming',
                        description='Inverse Head & Shoulders bullish reversal',
                        geometry=geom,
                    )

        return None

    # ------------------------------------------------------------------
    # Cup & Handle
    # ------------------------------------------------------------------

    def _detect_cup_and_handle(
        self,
        highs: np.ndarray,
        lows: np.ndarray,
        closes: np.ndarray,
        offset: int,
        atr: float,
    ) -> Optional[ChartPatternResult]:
        n = len(highs)
        if n < 28:
            return None

        # Split window into cup (~75%) and handle (~25%)
        split = int(n * 0.72)
        cup_h = highs[:split]
        cup_l = lows[:split]
        handle_h = highs[split:]
        handle_l = lows[split:]
        if len(handle_h) < 5:
            return None

        # 1. Bullish Cup & Handle
        left_rim = float(np.max(cup_h[:max(4, split // 4)]))
        right_rim = float(np.max(cup_h[-max(4, split // 4):]))
        cup_mid = cup_l[max(3, split // 5):split - max(3, split // 5)]
        if (
            len(cup_mid) >= 3
            and abs(left_rim - right_rim) / max(left_rim, 1e-6) <= self.tolerance * 1.5
        ):
            rim = (left_rim + right_rim) / 2.0
            cup_bottom = float(np.min(cup_mid))
            cup_depth = rim - cup_bottom
            handle_low = float(np.min(handle_l[:-1])) if len(handle_l) > 1 else float(np.min(handle_l))
            handle_high = float(np.max(handle_h[:-1])) if len(handle_h) > 1 else float(np.max(handle_h))
            if (
                cup_depth >= max(atr * 2.5, rim * 0.02)
                and handle_low >= rim - cup_depth * 0.50
                and handle_high <= rim * (1.0 + self.tolerance)
            ):
                broken = float(closes[-1]) > rim
                cup_curve: List[List[float]] = []
                n_samples = 7
                for s_i in range(n_samples):
                    lo_b = int(s_i * split / n_samples)
                    hi_b = max(lo_b + 1, int((s_i + 1) * split / n_samples))
                    sub_l = cup_l[lo_b:hi_b]
                    rel_min = int(np.argmin(sub_l))
                    cup_curve.append([int(offset + lo_b + rel_min), round(float(sub_l[rel_min]), 2)])
                left_rim_i = int(np.argmax(cup_h[:max(4, split // 4)]))
                right_rim_base = split - max(4, split // 4)
                right_rim_i = right_rim_base + int(np.argmax(cup_h[right_rim_base:]))
                cup_curve[0] = [int(offset + left_rim_i), round(left_rim, 2)]
                cup_curve[-1] = [int(offset + right_rim_i), round(right_rim, 2)]

                hx = np.arange(len(handle_h), dtype=float)
                hh_slope, hh_int = [float(v) for v in np.polyfit(hx, handle_h, 1)]
                hl_slope, hl_int = [float(v) for v in np.polyfit(hx, handle_l, 1)]
                h_s = offset + split
                h_e = offset + n - 1
                cup_geom = {
                    'kind': 'cup_handle',
                    'cup_curve': cup_curve,
                    'handle_upper': [[int(h_s), round(hh_int, 2)], [int(h_e), round(hh_int + hh_slope * (len(handle_h) - 1), 2)]],
                    'handle_lower': [[int(h_s), round(hl_int, 2)], [int(h_e), round(hl_int + hl_slope * (len(handle_l) - 1), 2)]],
                    'rim': [[int(offset + left_rim_i), round(rim, 2)], [int(h_e), round(rim, 2)]],
                }
                return ChartPatternResult(
                    name='cup_handle',
                    pattern_type=ChartPatternType.CONTINUATION,
                    signal='bullish',
                    confidence=self.BASE_CONFIDENCE['cup_handle'] + (0.08 if broken else 0.0),
                    start_index=offset + left_rim_i,
                    end_index=offset + n - 1,
                    breakout_index=(offset + n - 1) if broken else None,
                    entry_price=float(closes[-1]) if broken else rim,
                    retest_entry=rim,
                    stop_loss=handle_low,
                    target=rim + cup_depth,
                    resistance=rim,
                    support=handle_low,
                    status='breakout' if broken else 'forming',
                    description='Rounded cup with upper-half handle consolidation',
                    geometry=cup_geom,
                )

        # 2. Inverted Cup & Handle (bearish mirror)
        inv_left_rim = float(np.min(cup_l[:max(4, split // 4)]))
        inv_right_rim = float(np.min(cup_l[-max(4, split // 4):]))
        inv_mid = cup_h[max(3, split // 5):split - max(3, split // 5)]
        if (
            len(inv_mid) >= 3
            and abs(inv_left_rim - inv_right_rim) / max(abs(inv_left_rim), 1e-6) <= self.tolerance * 1.5
        ):
            rim = (inv_left_rim + inv_right_rim) / 2.0
            cup_top = float(np.max(inv_mid))
            cup_depth = cup_top - rim
            handle_low = float(np.min(handle_l[:-1])) if len(handle_l) > 1 else float(np.min(handle_l))
            handle_high = float(np.max(handle_h[:-1])) if len(handle_h) > 1 else float(np.max(handle_h))
            if (
                cup_depth >= max(atr * 2.5, rim * 0.02)
                and handle_high <= rim + cup_depth * 0.50
                and handle_low >= rim * (1.0 - self.tolerance)
            ):
                broken = float(closes[-1]) < rim
                cup_curve = []
                n_samples = 7
                for s_i in range(n_samples):
                    lo_b = int(s_i * split / n_samples)
                    hi_b = max(lo_b + 1, int((s_i + 1) * split / n_samples))
                    sub_h = cup_h[lo_b:hi_b]
                    rel_max = int(np.argmax(sub_h))
                    cup_curve.append([int(offset + lo_b + rel_max), round(float(sub_h[rel_max]), 2)])
                left_rim_i = int(np.argmin(cup_l[:max(4, split // 4)]))
                right_rim_base = split - max(4, split // 4)
                right_rim_i = right_rim_base + int(np.argmin(cup_l[right_rim_base:]))
                cup_curve[0] = [int(offset + left_rim_i), round(inv_left_rim, 2)]
                cup_curve[-1] = [int(offset + right_rim_i), round(inv_right_rim, 2)]

                hx = np.arange(len(handle_h), dtype=float)
                hh_slope, hh_int = [float(v) for v in np.polyfit(hx, handle_h, 1)]
                hl_slope, hl_int = [float(v) for v in np.polyfit(hx, handle_l, 1)]
                h_s = offset + split
                h_e = offset + n - 1
                cup_geom = {
                    'kind': 'cup_handle',
                    'cup_curve': cup_curve,
                    'handle_upper': [[int(h_s), round(hh_int, 2)], [int(h_e), round(hh_int + hh_slope * (len(handle_h) - 1), 2)]],
                    'handle_lower': [[int(h_s), round(hl_int, 2)], [int(h_e), round(hl_int + hl_slope * (len(handle_l) - 1), 2)]],
                    'rim': [[int(offset + left_rim_i), round(rim, 2)], [int(h_e), round(rim, 2)]],
                }
                return ChartPatternResult(
                    name='inv_cup_handle',
                    pattern_type=ChartPatternType.CONTINUATION,
                    signal='bearish',
                    confidence=self.BASE_CONFIDENCE['inv_cup_handle'] + (0.08 if broken else 0.0),
                    start_index=offset + left_rim_i,
                    end_index=offset + n - 1,
                    breakout_index=(offset + n - 1) if broken else None,
                    entry_price=float(closes[-1]) if broken else rim,
                    retest_entry=rim,
                    stop_loss=handle_high,
                    target=rim - cup_depth,
                    resistance=handle_high,
                    support=rim,
                    status='breakout' if broken else 'forming',
                    description='Inverted rounded cup with lower-half handle breakdown setup',
                    geometry=cup_geom,
                )

        return None

    # ------------------------------------------------------------------
    # Rectangle (Horizontal Box) & Broadening / Megaphone
    # ------------------------------------------------------------------

    def _detect_rectangle_or_broadening(
        self,
        highs: np.ndarray,
        lows: np.ndarray,
        closes: np.ndarray,
        offset: int,
        atr: float,
    ) -> Optional[ChartPatternResult]:
        n = len(highs)
        if n < 20:
            return None

        order = 2 if n < 45 else 3
        peaks = self._find_local_extrema(highs, mode='max', order=order)
        troughs = self._find_local_extrema(lows, mode='min', order=order)
        if len(peaks) < 2 or len(troughs) < 2:
            return None

        px = np.array([p[0] for p in peaks], dtype=float)
        py = np.array([p[1] for p in peaks], dtype=float)
        tx = np.array([t[0] for t in troughs], dtype=float)
        ty = np.array([t[1] for t in troughs], dtype=float)
        if px[-1] - px[0] < 6 or tx[-1] - tx[0] < 6:
            return None

        h_slope, h_int = [float(v) for v in np.polyfit(px, py, 1)]
        l_slope, l_int = [float(v) for v in np.polyfit(tx, ty, 1)]

        start_idx = int(min(px[0], tx[0]))
        end_idx = n - 1
        u_s_idx = int(px[0])
        l_s_idx = int(tx[0])

        width_start = (h_int + h_slope * start_idx) - (l_int + l_slope * start_idx)
        width_end = (h_int + h_slope * end_idx) - (l_int + l_slope * end_idx)
        mean_c = float(np.mean(closes))
        min_height = max(atr * 1.4, mean_c * 0.004)
        if width_start < min_height or width_end < min_height:
            return None

        # Price envelope validation
        bar_idx = np.arange(start_idx, end_idx + 1, dtype=float)
        u_vals = h_int + h_slope * bar_idx
        l_vals = l_int + l_slope * bar_idx
        env_tol = max(atr * 0.85, mean_c * 0.0015)
        if float(np.mean(closes[start_idx:end_idx + 1] > u_vals + env_tol)) > 0.16:
            return None
        if float(np.mean(closes[start_idx:end_idx + 1] < l_vals - env_tol)) > 0.16:
            return None

        norm = max(atr, mean_c * 0.001, 1e-6)
        flat_thresh = 0.035 * norm
        trend_thresh = 0.035 * norm
        last_close = float(closes[-1])

        # 1. Rectangle (horizontal parallel box)
        if abs(h_slope) <= flat_thresh and abs(l_slope) <= flat_thresh:
            ratio = width_end / max(width_start, 1e-6)
            if 0.84 <= ratio <= 1.16:
                res = float(np.mean(py))
                sup = float(np.mean(ty))
                height = res - sup
                if height >= min_height:
                    broken_up = last_close > res
                    broken_dn = last_close < sup
                    if broken_up or (not broken_dn and closes[-1] >= (res + sup) / 2.0):
                        sig, name = 'bullish', 'rectangle_bullish'
                        entry = last_close if broken_up else res
                        sl = sup
                        tgt = res + height
                        status = 'breakout' if broken_up else 'forming'
                    else:
                        sig, name = 'bearish', 'rectangle_bearish'
                        entry = last_close if broken_dn else sup
                        sl = res
                        tgt = sup - height
                        status = 'breakout' if broken_dn else 'forming'
                    return ChartPatternResult(
                        name=name,
                        pattern_type=ChartPatternType.CONTINUATION,
                        signal=sig,
                        confidence=self.BASE_CONFIDENCE[name] + (0.07 if status == 'breakout' else 0.0),
                        start_index=offset + start_idx,
                        end_index=offset + end_idx,
                        breakout_index=(offset + end_idx) if status == 'breakout' else None,
                        entry_price=entry,
                        retest_entry=res if sig == 'bullish' else sup,
                        stop_loss=sl,
                        target=tgt,
                        resistance=res,
                        support=sup,
                        status=status,
                        description='Horizontal consolidation box between parallel support and resistance',
                        geometry={
                            'kind': 'channel',
                            'upper': [[offset + u_s_idx, round(res, 2)], [offset + end_idx, round(res, 2)]],
                            'lower': [[offset + l_s_idx, round(sup, 2)], [offset + end_idx, round(sup, 2)]],
                        },
                    )

        # 2. Broadening Formation / Megaphone (diverging upper & lower boundaries)
        if h_slope > trend_thresh and l_slope < -trend_thresh and width_end >= width_start * 1.25:
            u0 = h_int + h_slope * u_s_idx
            u1 = h_int + h_slope * end_idx
            l0 = l_int + l_slope * l_s_idx
            l1 = l_int + l_slope * end_idx
            broken_up = last_close > u1
            broken_dn = last_close < l1
            prior_up = closes[start_idx] > closes[0] if start_idx > 0 else (last_close >= mean_c)
            if broken_dn or (not broken_up and prior_up):
                sig, name = 'bearish', 'broadening_top'
                entry = last_close if broken_dn else l1
                sl = u1
                tgt = l1 - width_end * 0.6
                status = 'breakout' if broken_dn else 'forming'
            else:
                sig, name = 'bullish', 'broadening_bottom'
                entry = last_close if broken_up else u1
                sl = l1
                tgt = u1 + width_end * 0.6
                status = 'breakout' if broken_up else 'forming'
            return ChartPatternResult(
                name=name,
                pattern_type=ChartPatternType.REVERSAL,
                signal=sig,
                confidence=self.BASE_CONFIDENCE[name] + (0.06 if status == 'breakout' else 0.0),
                start_index=offset + start_idx,
                end_index=offset + end_idx,
                breakout_index=(offset + end_idx) if status == 'breakout' else None,
                entry_price=entry,
                retest_entry=u1 if sig == 'bullish' else l1,
                stop_loss=sl,
                target=tgt,
                resistance=u1,
                support=l1,
                status=status,
                description='Diverging broadening megaphone formation',
                geometry={
                    'kind': 'channel',
                    'upper': [[offset + u_s_idx, round(u0, 2)], [offset + end_idx, round(u1, 2)]],
                    'lower': [[offset + l_s_idx, round(l0, 2)], [offset + end_idx, round(l1, 2)]],
                },
            )

        return None

    # ------------------------------------------------------------------
    # Diamond Bottom / Diamond Top (Broadening left + Contracting right)
    # ------------------------------------------------------------------

    def _detect_diamond(
        self,
        highs: np.ndarray,
        lows: np.ndarray,
        closes: np.ndarray,
        offset: int,
        atr: float,
    ) -> Optional[ChartPatternResult]:
        n = len(highs)
        if n < 24:
            return None

        order = 2 if n < 50 else 3
        peaks = self._find_local_extrema(highs, mode='max', order=order)
        troughs = self._find_local_extrema(lows, mode='min', order=order)
        if len(peaks) < 3 or len(troughs) < 3:
            return None

        # Central extreme peak & trough should lie in the middle 40%-65% of the window
        top_p = max(peaks, key=lambda p: p[1])
        bot_t = min(troughs, key=lambda t: t[1])
        mid_lo = int(n * 0.25)
        mid_hi = int(n * 0.75)
        if not (mid_lo <= top_p[0] <= mid_hi and mid_lo <= bot_t[0] <= mid_hi):
            return None

        left_peaks = [p for p in peaks if p[0] < top_p[0]]
        right_peaks = [p for p in peaks if p[0] > top_p[0]]
        left_troughs = [t for t in troughs if t[0] < bot_t[0]]
        right_troughs = [t for t in troughs if t[0] > bot_t[0]]
        if not (left_peaks and right_peaks and left_troughs and right_troughs):
            return None

        lp = left_peaks[0]
        rp = right_peaks[-1]
        lt = left_troughs[0]
        rt = right_troughs[-1]

        mean_c = float(np.mean(closes))
        center_h = top_p[1] - bot_t[1]
        if center_h < max(atr * 2.2, mean_c * 0.012):
            return None

        left_span = lp[1] - lt[1]
        right_span = rp[1] - rt[1]
        # Must clearly broaden into center and contract toward right apex
        if left_span <= 0 or right_span <= 0:
            return None
        if left_span > center_h * 0.72 or right_span > center_h * 0.72:
            return None
        if not (lp[1] < top_p[1] and rp[1] < top_p[1] and lt[1] > bot_t[1] and rt[1] > bot_t[1]):
            return None

        left_idx = min(lp[0], lt[0])
        right_idx = max(rp[0], rt[0])
        if right_idx - left_idx < 12:
            return None

        left_mid = (lp[1] + lt[1]) / 2.0
        right_mid = (rp[1] + rt[1]) / 2.0
        last_close = float(closes[-1])
        broken_up = last_close > rp[1]
        broken_dn = last_close < rt[1]

        if broken_up or (not broken_dn and closes[-1] >= right_mid):
            name, sig = 'diamond_bottom', 'bullish'
            entry = last_close if broken_up else rp[1]
            sl = rt[1]
            tgt = rp[1] + center_h
            status = 'breakout' if broken_up else 'forming'
        else:
            name, sig = 'diamond_top', 'bearish'
            entry = last_close if broken_dn else rt[1]
            sl = rp[1]
            tgt = rt[1] - center_h
            status = 'breakout' if broken_dn else 'forming'

        return ChartPatternResult(
            name=name,
            pattern_type=ChartPatternType.REVERSAL,
            signal=sig,
            confidence=self.BASE_CONFIDENCE[name] + (0.07 if status == 'breakout' else 0.0),
            start_index=offset + left_idx,
            end_index=offset + (n - 1 if status == 'breakout' else right_idx),
            breakout_index=(offset + n - 1) if status == 'breakout' else None,
            entry_price=entry,
            retest_entry=rp[1] if sig == 'bullish' else rt[1],
            stop_loss=sl,
            target=tgt,
            resistance=top_p[1],
            support=bot_t[1],
            status=status,
            description=f'{"Bullish Diamond Bottom" if sig == "bullish" else "Bearish Diamond Top"} broadening-to-contracting reversal',
            geometry={
                'kind': 'diamond',
                'vertices': [
                    [int(offset + left_idx), round(left_mid, 2)],
                    [int(offset + top_p[0]), round(top_p[1], 2)],
                    [int(offset + right_idx), round(right_mid, 2)],
                    [int(offset + bot_t[0]), round(bot_t[1], 2)],
                ],
                'pivots': [
                    [int(offset + lp[0]), round(lp[1], 2)],
                    [int(offset + lt[0]), round(lt[1], 2)],
                    [int(offset + top_p[0]), round(top_p[1], 2)],
                    [int(offset + bot_t[0]), round(bot_t[1], 2)],
                    [int(offset + rp[0]), round(rp[1], 2)],
                    [int(offset + rt[0]), round(rt[1], 2)],
                ],
            },
        )

    # ------------------------------------------------------------------
    # Ascending / Descending Scallop & Rounding Bottom / Top (Quadratic Curve)
    # ------------------------------------------------------------------

    def _detect_scallop_or_rounding(
        self,
        highs: np.ndarray,
        lows: np.ndarray,
        closes: np.ndarray,
        offset: int,
        atr: float,
    ) -> Optional[ChartPatternResult]:
        n = len(closes)
        if n < 24:
            return None

        mean_c = float(np.mean(closes))
        min_depth = max(atr * 2.2, mean_c * 0.015)
        x = np.linspace(-1.0, 1.0, n)

        def _sample_curve(coeffs: np.ndarray, is_bowl: bool) -> List[List[float]]:
            pts: List[List[float]] = []
            for k in range(9):
                bi = int(round(k * (n - 1) / 8.0))
                xv = x[bi]
                yv = float(coeffs[0] * xv * xv + coeffs[1] * xv + coeffs[2])
                pts.append([int(offset + bi), round(yv, 2)])
            return pts

        # 1. Bullish Bowl: Ascending Scallop or Rounding Bottom
        coeffs_l = np.polyfit(x, lows, 2)
        a_l, b_l, c_l = float(coeffs_l[0]), float(coeffs_l[1]), float(coeffs_l[2])
        if a_l > 0:
            pred_l = a_l * x * x + b_l * x + c_l
            ss_res = float(np.sum((lows - pred_l) ** 2))
            ss_tot = float(np.sum((lows - np.mean(lows)) ** 2))
            r2 = 1.0 - ss_res / max(ss_tot, 1e-9)
            x_vert = -b_l / (2.0 * a_l)
            if r2 >= 0.62 and -0.60 <= x_vert <= 0.60:
                left_rim = float(np.max(highs[:max(4, n // 5)]))
                right_rim = float(np.max(highs[-max(4, n // 5):]))
                bowl_bot = float(np.min(lows[max(3, n // 6):n - max(3, n // 6)]))
                rim = left_rim
                depth = max(left_rim, right_rim) - bowl_bot
                if depth >= min_depth:
                    # Ascending Scallop: J-shape where right side surges above left rim
                    if right_rim > left_rim * 1.012:
                        name = 'ascending_scallop'
                        ptype = ChartPatternType.CONTINUATION
                        desc = 'Bullish Ascending Scallop J-bowl continuation'
                        broken = float(closes[-1]) > left_rim
                    elif abs(left_rim - right_rim) / max(left_rim, right_rim, 1e-6) <= 0.035 and -0.35 <= x_vert <= 0.35:
                        name = 'rounding_bottom'
                        ptype = ChartPatternType.REVERSAL
                        desc = 'Bullish Rounding Bottom U-saucer reversal'
                        rim = (left_rim + right_rim) / 2.0
                        broken = float(closes[-1]) >= rim * 0.995
                    else:
                        name = None
                    if name is not None:
                        return ChartPatternResult(
                            name=name,
                            pattern_type=ptype,
                            signal='bullish',
                            confidence=self.BASE_CONFIDENCE[name] + (0.06 if broken else 0.0),
                            start_index=offset,
                            end_index=offset + n - 1,
                            breakout_index=(offset + n - 1) if broken else None,
                            entry_price=float(closes[-1]) if broken else rim,
                            retest_entry=rim,
                            stop_loss=bowl_bot,
                            target=rim + depth,
                            resistance=rim,
                            support=bowl_bot,
                            status='breakout' if broken else 'forming',
                            description=desc,
                            geometry={
                                'kind': 'curve',
                                'curve_points': _sample_curve(coeffs_l, True),
                                'rim': [[int(offset), round(left_rim, 2)], [int(offset + n - 1), round(rim, 2)]],
                            },
                        )

        # 2. Bearish Dome: Descending Scallop or Rounding Top
        coeffs_h = np.polyfit(x, highs, 2)
        a_h, b_h, c_h = float(coeffs_h[0]), float(coeffs_h[1]), float(coeffs_h[2])
        if a_h < 0:
            pred_h = a_h * x * x + b_h * x + c_h
            ss_res = float(np.sum((highs - pred_h) ** 2))
            ss_tot = float(np.sum((highs - np.mean(highs)) ** 2))
            r2 = 1.0 - ss_res / max(ss_tot, 1e-9)
            x_vert = -b_h / (2.0 * a_h)
            if r2 >= 0.62 and -0.60 <= x_vert <= 0.60:
                left_rim = float(np.min(lows[:max(4, n // 5)]))
                right_rim = float(np.min(lows[-max(4, n // 5):]))
                dome_top = float(np.max(highs[max(3, n // 6):n - max(3, n // 6)]))
                rim = left_rim
                depth = dome_top - min(left_rim, right_rim)
                if depth >= min_depth:
                    if right_rim < left_rim * 0.988:
                        name = 'descending_scallop'
                        ptype = ChartPatternType.CONTINUATION
                        desc = 'Bearish Descending Scallop inverted-J continuation'
                        broken = float(closes[-1]) < left_rim
                    elif abs(left_rim - right_rim) / max(abs(left_rim), abs(right_rim), 1e-6) <= 0.035 and -0.35 <= x_vert <= 0.35:
                        name = 'rounding_top'
                        ptype = ChartPatternType.REVERSAL
                        desc = 'Bearish Rounding Top dome reversal'
                        rim = (left_rim + right_rim) / 2.0
                        broken = float(closes[-1]) <= rim * 1.005
                    else:
                        name = None
                    if name is not None:
                        return ChartPatternResult(
                            name=name,
                            pattern_type=ptype,
                            signal='bearish',
                            confidence=self.BASE_CONFIDENCE[name] + (0.06 if broken else 0.0),
                            start_index=offset,
                            end_index=offset + n - 1,
                            breakout_index=(offset + n - 1) if broken else None,
                            entry_price=float(closes[-1]) if broken else rim,
                            retest_entry=rim,
                            stop_loss=dome_top,
                            target=rim - depth,
                            resistance=dome_top,
                            support=rim,
                            status='breakout' if broken else 'forming',
                            description=desc,
                            geometry={
                                'kind': 'curve',
                                'curve_points': _sample_curve(coeffs_h, False),
                                'rim': [[int(offset), round(left_rim, 2)], [int(offset + n - 1), round(rim, 2)]],
                            },
                        )

        return None

    # ------------------------------------------------------------------
    # Island Reversal (Bullish & Bearish dual-gap isolated price clusters)
    # ------------------------------------------------------------------

    def detect_island_reversals(
        self,
        opens: np.ndarray,
        highs: np.ndarray,
        lows: np.ndarray,
        closes: np.ndarray,
        atr: float,
        max_island_bars: int = 15,
    ) -> List[ChartPatternResult]:
        n = len(closes)
        if n < 10 or atr <= 0:
            return []

        results: List[ChartPatternResult] = []
        i = 5
        while i < n - 3:
            local_atr = self._atr(highs[:i], lows[:i], closes[:i])
            min_gap = max(local_atr * 0.65, float(closes[i - 1]) * 0.005)
            prior_move = float(closes[i - 1] - closes[max(0, i - 6)])

            # Bullish Island: prior decline + gap down at i + >=2-bar isolated cluster [i..j-1] + gap up at j
            if prior_move < -local_atr * 1.2 and highs[i] < lows[i - 1] - min_gap:
                pre_low = float(lows[i - 1])
                found_j = None
                for j in range(i + 2, min(n, i + max_island_bars + 1)):
                    island_hi = float(np.max(highs[i:j]))
                    if island_hi >= pre_low:
                        break
                    if lows[j] > island_hi + min_gap:
                        found_j = j
                        break
                if found_j is not None:
                    island_hi = float(np.max(highs[i:found_j]))
                    island_lo = float(np.min(lows[i:found_j]))
                    height = max(pre_low - island_lo, local_atr * 2.0)
                    results.append(ChartPatternResult(
                        name='island_reversal_bullish',
                        pattern_type=ChartPatternType.REVERSAL,
                        signal='bullish',
                        confidence=self.BASE_CONFIDENCE['island_reversal_bullish'],
                        start_index=i - 1,
                        end_index=found_j,
                        breakout_index=found_j,
                        is_fresh_breakout=(n - 1 - found_j <= 3),
                        entry_price=float(closes[found_j]),
                        retest_entry=float(lows[found_j]),
                        stop_loss=island_lo,
                        target=float(closes[found_j]) + height,
                        support=island_lo,
                        status='breakout',
                        description=f'Bullish Island Reversal ({found_j - i}-bar isolated bottom cluster between dual gaps)',
                        geometry={
                            'kind': 'island',
                            'gap_in': [[int(i - 1), round(pre_low, 2)], [int(i), round(float(highs[i]), 2)]],
                            'gap_out': [[int(found_j - 1), round(island_hi, 2)], [int(found_j), round(float(lows[found_j]), 2)]],
                            'island_box': [[int(i), round(island_hi, 2)], [int(found_j - 1), round(island_lo, 2)]],
                        },
                    ))
                    i = found_j + 1
                    continue

            # Bearish Island: prior rally + gap up at i + >=2-bar isolated cluster [i..j-1] + gap down at j
            if prior_move > local_atr * 1.2 and lows[i] > highs[i - 1] + min_gap:
                pre_high = float(highs[i - 1])
                found_j = None
                for j in range(i + 2, min(n, i + max_island_bars + 1)):
                    island_lo = float(np.min(lows[i:j]))
                    if island_lo <= pre_high:
                        break
                    if highs[j] < island_lo - min_gap:
                        found_j = j
                        break
                if found_j is not None:
                    island_hi = float(np.max(highs[i:found_j]))
                    island_lo = float(np.min(lows[i:found_j]))
                    height = max(island_hi - pre_high, local_atr * 2.0)
                    results.append(ChartPatternResult(
                        name='island_reversal_bearish',
                        pattern_type=ChartPatternType.REVERSAL,
                        signal='bearish',
                        confidence=self.BASE_CONFIDENCE['island_reversal_bearish'],
                        start_index=i - 1,
                        end_index=found_j,
                        breakout_index=found_j,
                        is_fresh_breakout=(n - 1 - found_j <= 3),
                        entry_price=float(closes[found_j]),
                        retest_entry=float(highs[found_j]),
                        stop_loss=island_hi,
                        target=float(closes[found_j]) - height,
                        resistance=island_hi,
                        status='breakout',
                        description=f'Bearish Island Reversal ({found_j - i}-bar isolated top cluster between dual gaps)',
                        geometry={
                            'kind': 'island',
                            'gap_in': [[int(i - 1), round(pre_high, 2)], [int(i), round(float(lows[i]), 2)]],
                            'gap_out': [[int(found_j - 1), round(island_lo, 2)], [int(found_j), round(float(highs[found_j]), 2)]],
                            'island_box': [[int(i), round(island_hi, 2)], [int(found_j - 1), round(island_lo, 2)]],
                        },
                    ))
                    i = found_j + 1
                    continue

            i += 1

        return results

    # ------------------------------------------------------------------
    # Flags & Pennants (ATR-scaled flagpole, scans whole chart)
    # ------------------------------------------------------------------

    def detect_flags_and_pennants(self, candle_data: CandleData) -> List[ChartPatternResult]:
        n = len(candle_data)
        if n < 20:
            return []

        closes = candle_data.closes
        highs = candle_data.highs
        lows = candle_data.lows

        results: List[ChartPatternResult] = []
        win = min(26, n)
        step = 10

        starts = list(range(0, max(1, n - win + 1), step))
        # Always include final trailing window so live right-edge breakouts are never blind
        if n >= win and (not starts or starts[-1] != n - win):
            starts.append(n - win)

        for start in starts:
            end = min(n, start + win)
            wc = closes[start:end]
            wh = highs[start:end]
            wl = lows[start:end]
            if len(wc) < 16:
                continue

            w_atr = self._atr(wh, wl, wc)
            min_pole = max(w_atr * 3.0, float(np.mean(wc)) * 0.008)

            max_move = 0.0
            pole_end = 0
            for i in range(4, min(12, len(wc) - 6)):
                move = wc[i] - wc[0]
                if abs(move) > abs(max_move):
                    max_move = float(move)
                    pole_end = i

            if abs(max_move) < min_pole:
                continue

            # Reject single-bar overnight gaps masquerading as a multi-bar flagpole impulse
            pole_diffs = np.abs(np.diff(wc[:pole_end + 1]))
            if len(pole_diffs) > 0 and float(np.max(pole_diffs)) > abs(max_move) * 0.65:
                continue

            fh = wh[pole_end:]
            fl = wl[pole_end:]
            fc = wc[pole_end:]
            if len(fh) < 6:
                continue

            # Strictly exclude the final bar from consolidation bounds so breakout checks are fillable
            cons_h = fh[:-1]
            cons_l = fl[:-1]
            if len(cons_h) < 5:
                continue

            # Consolidation retracement must not exceed 55% of flagpole
            pole_h = abs(max_move)
            if max_move > 0 and (np.max(wh[:pole_end + 1]) - np.min(cons_l)) > pole_h * 0.55:
                continue
            if max_move < 0 and (np.max(cons_h) - np.min(wl[:pole_end + 1])) > pole_h * 0.55:
                continue

            x = np.arange(len(cons_h), dtype=float)
            h_slope, h_int = [float(v) for v in np.polyfit(x, cons_h, 1)]
            l_slope, l_int = [float(v) for v in np.polyfit(x, cons_l, 1)]

            u0 = h_int
            u1 = h_int + h_slope * (len(fh) - 1)
            l0 = l_int
            l1 = l_int + l_slope * (len(fh) - 1)
            # Reject inverted/crossed flag channels
            if u0 <= l0 or u1 <= l1:
                continue

            flag_start = start + pole_end
            pole_p0 = float(wl[0] if max_move > 0 else wh[0])
            pole_p1 = float(wh[pole_end] if max_move > 0 else wl[pole_end])
            flag_geom = {
                'kind': 'channel',
                'upper': [[flag_start, round(u0, 2)], [end - 1, round(u1, 2)]],
                'lower': [[flag_start, round(l0, 2)], [end - 1, round(l1, 2)]],
                'pole': [[start, round(pole_p0, 2)], [flag_start, round(pole_p1, 2)]],
            }

            last_c = float(fc[-1])
            prev_c = float(fc[-2])
            up_lvl = float(np.max(cons_h[-4:]))
            dn_lvl = float(np.min(cons_l[-4:]))
            cons_hi_all = float(np.max(cons_h))
            cons_lo_all = float(np.min(cons_l))

            # Pennant = converging small triangle; Flag = counter-trend parallel channel
            is_pennant = h_slope < 0 and l_slope > 0
            if max_move > 0:
                if is_pennant:
                    base_name = 'bullish_pennant'
                elif h_slope < 0 and l_slope < 0:
                    base_name = 'bullish_flag'
                else:
                    continue
                broken_up = last_c > up_lvl
                broken_dn = last_c < cons_lo_all
                fresh_up = broken_up and prev_c <= up_lvl
                fresh_dn = broken_dn and prev_c >= cons_lo_all
                if broken_dn:
                    fname = f'failed_{base_name}'
                    results.append(ChartPatternResult(
                        name=fname,
                        pattern_type=ChartPatternType.REVERSAL,
                        signal='bearish',
                        confidence=self.BASE_CONFIDENCE[fname] + (0.06 if fresh_dn else 0.02),
                        start_index=flag_start,
                        end_index=end - 1,
                        breakout_index=end - 1,
                        breakout_kind='failed_opposite',
                        is_fresh_breakout=fresh_dn,
                        entry_price=last_c,
                        retest_entry=cons_lo_all,
                        stop_loss=cons_hi_all,
                        target=cons_lo_all - pole_h,
                        resistance=cons_hi_all,
                        support=cons_lo_all,
                        status='breakout',
                        description=f'Failed bullish {base_name.split("_")[1]} — breakdown below consolidation floor',
                        geometry=flag_geom,
                    ))
                else:
                    results.append(ChartPatternResult(
                        name=base_name,
                        pattern_type=ChartPatternType.CONTINUATION,
                        signal='bullish',
                        confidence=self.BASE_CONFIDENCE[base_name] + (0.06 if broken_up else 0.0),
                        start_index=flag_start,
                        end_index=end - 1,
                        breakout_index=(end - 1) if broken_up else None,
                        breakout_kind='classic',
                        is_fresh_breakout=fresh_up,
                        entry_price=last_c if broken_up else up_lvl,
                        retest_entry=up_lvl,
                        stop_loss=cons_lo_all,
                        target=up_lvl + pole_h,
                        resistance=up_lvl,
                        support=cons_lo_all,
                        status='breakout' if broken_up else 'forming',
                        description=f'Bullish {base_name.split("_")[1]} after strong upward impulse',
                        geometry=flag_geom,
                    ))
            else:
                if is_pennant:
                    base_name = 'bearish_pennant'
                elif h_slope > 0 and l_slope > 0:
                    base_name = 'bearish_flag'
                else:
                    continue
                broken_dn = last_c < dn_lvl
                broken_up = last_c > cons_hi_all
                fresh_dn = broken_dn and prev_c >= dn_lvl
                fresh_up = broken_up and prev_c <= cons_hi_all
                if broken_up:
                    fname = f'failed_{base_name}'
                    results.append(ChartPatternResult(
                        name=fname,
                        pattern_type=ChartPatternType.REVERSAL,
                        signal='bullish',
                        confidence=self.BASE_CONFIDENCE[fname] + (0.06 if fresh_up else 0.02),
                        start_index=flag_start,
                        end_index=end - 1,
                        breakout_index=end - 1,
                        breakout_kind='failed_opposite',
                        is_fresh_breakout=fresh_up,
                        entry_price=last_c,
                        retest_entry=cons_hi_all,
                        stop_loss=cons_lo_all,
                        target=cons_hi_all + pole_h,
                        resistance=cons_hi_all,
                        support=cons_lo_all,
                        status='breakout',
                        description=f'Failed bearish {base_name.split("_")[1]} — upside breakout above consolidation ceiling',
                        geometry=flag_geom,
                    ))
                else:
                    results.append(ChartPatternResult(
                        name=base_name,
                        pattern_type=ChartPatternType.CONTINUATION,
                        signal='bearish',
                        confidence=self.BASE_CONFIDENCE[base_name] + (0.06 if broken_dn else 0.0),
                        start_index=flag_start,
                        end_index=end - 1,
                        breakout_index=(end - 1) if broken_dn else None,
                        breakout_kind='classic',
                        is_fresh_breakout=fresh_dn,
                        entry_price=last_c if broken_dn else dn_lvl,
                        retest_entry=dn_lvl,
                        stop_loss=cons_hi_all,
                        target=dn_lvl - pole_h,
                        resistance=cons_hi_all,
                        support=dn_lvl,
                        status='breakout' if broken_dn else 'forming',
                        description=f'Bearish {base_name.split("_")[1]} after strong downward impulse',
                        geometry=flag_geom,
                    ))

        return results

    # Backward-compatible wrapper
    def detect_flag(self, candle_data: CandleData) -> Optional[ChartPatternResult]:
        res = self.detect_flags_and_pennants(candle_data)
        return res[-1] if res else None

    # ------------------------------------------------------------------
    # Exhaustion Gaps
    # ------------------------------------------------------------------

    def detect_exhaustion_gaps(
        self,
        opens: np.ndarray,
        highs: np.ndarray,
        lows: np.ndarray,
        closes: np.ndarray,
        volumes: np.ndarray,
        atr: float,
    ) -> List[ChartPatternResult]:
        n = len(closes)
        if n < 15 or atr <= 0:
            return []

        gaps: List[ChartPatternResult] = []

        for i in range(10, n - 1):
            # Strictly causal trailing ATR and volume baseline (zero future leak)
            local_atr = self._atr(highs[:i + 1], lows[:i + 1], closes[:i + 1])
            if local_atr <= 0:
                continue
            v_win = volumes[max(0, i - 20):i]
            vol_avg = float(np.mean(v_win)) if len(v_win) > 0 and np.any(v_win > 0) else 0.0
            prior_move = closes[i - 1] - closes[i - 10]
            # Exhaustion gap up after extended uptrend, followed by gap-fill / reversal bar
            if prior_move > local_atr * 3.0 and lows[i] > highs[i - 1] + local_atr * 0.3:
                vol_spike = (vol_avg <= 0) or (volumes[i] >= vol_avg * 1.3)
                if vol_spike and closes[i + 1] < opens[i]:
                    gaps.append(ChartPatternResult(
                        name='exhaustion_gap_bearish',
                        pattern_type=ChartPatternType.REVERSAL,
                        signal='bearish',
                        confidence=self.BASE_CONFIDENCE['exhaustion_gap_bearish'],
                        start_index=i - 1,
                        end_index=i + 1,
                        breakout_index=i + 1,
                        breakout_kind='classic',
                        is_fresh_breakout=True,
                        entry_price=float(closes[i + 1]),
                        stop_loss=float(highs[i]),
                        target=float(closes[i + 1] - local_atr * 2.5),
                        status='breakout',
                        description='High-volume exhaustion gap up reversing below gap open',
                    ))
            # Exhaustion gap down after extended downtrend, followed by reversal bar
            elif prior_move < -local_atr * 3.0 and highs[i] < lows[i - 1] - local_atr * 0.3:
                vol_spike = (vol_avg <= 0) or (volumes[i] >= vol_avg * 1.3)
                if vol_spike and closes[i + 1] > opens[i]:
                    gaps.append(ChartPatternResult(
                        name='exhaustion_gap_bullish',
                        pattern_type=ChartPatternType.REVERSAL,
                        signal='bullish',
                        confidence=self.BASE_CONFIDENCE['exhaustion_gap_bullish'],
                        start_index=i - 1,
                        end_index=i + 1,
                        breakout_index=i + 1,
                        breakout_kind='classic',
                        is_fresh_breakout=True,
                        entry_price=float(closes[i + 1]),
                        stop_loss=float(lows[i]),
                        target=float(closes[i + 1] + local_atr * 2.5),
                        status='breakout',
                        description='High-volume exhaustion gap down reversing above gap open',
                    ))
        return gaps

    def _find_local_extrema(
        self,
        data: np.ndarray,
        mode: str = 'max',
        order: int = 2,
    ) -> List[Tuple[int, float]]:
        extrema: List[Tuple[int, float]] = []
        for i in range(order, len(data) - order):
            window = data[i - order:i + order + 1]
            if mode == 'max':
                if data[i] == np.max(window) and data[i] > np.min(window) and (data[i] > data[i - 1] or i == order):
                    extrema.append((i, float(data[i])))
            else:
                if data[i] == np.min(window) and data[i] < np.max(window) and (data[i] < data[i - 1] or i == order):
                    extrema.append((i, float(data[i])))
        return extrema
