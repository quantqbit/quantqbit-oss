"""
Harmonic Chart Pattern Detector (Scott Carney Fibonacci Specifications).

Detects both Bullish and Bearish formations across 8 harmonic families:
  1. Gartley    (XABCD: AB=0.618 XA, BC=0.382-0.886 AB, CD=1.272-1.618 BC, D=0.786 XA)
  2. Bat        (XABCD: AB=0.382-0.500 XA, BC=0.382-0.886 AB, CD=1.618-2.618 BC, D=0.886 XA)
  3. Butterfly  (XABCD: AB=0.786 XA, BC=0.382-0.886 AB, CD=1.618-2.618 BC, D=1.272 XA)
  4. Crab       (XABCD: AB=0.382-0.618 XA, BC=0.382-0.886 AB, CD=2.618-3.618 BC, D=1.618 XA)
  5. Deep Crab  (XABCD: AB=0.886 XA, BC=0.382-0.886 AB, CD=2.240-3.618 BC, D=1.618 XA)
  6. Cypher     (XABCD: AB=0.382-0.618 XA, C=1.272-1.414 XA beyond A, D=0.786 XC)
  7. Shark      (0XABC: AB=1.130-1.618 XA, BC=1.618-2.240 AB, C=0.886-1.130 0X)
  8. AB=CD      (ABCD:  BC=0.618 or 0.786 AB, CD=1.618 or 1.272 BC, CD ~= AB)

Emits `ChartPatternResult` objects with `geometry={'kind': 'harmonic', ...}`
so a drawing layer can render the shaded XAB/BCD wings, the X-A-B-C-D vertex
labels and the dashed Fibonacci ratio diagonals.
"""

from typing import Dict, List, Optional, Tuple

import numpy as np

from .candle import CandleData
from .types import ChartPatternResult, ChartPatternType

# (min_ratio, max_ratio, ideal_ratio)
_RangeSpec = Tuple[float, float, float]


def _in_range(val: float, lo: float, hi: float, tol: float) -> bool:
    return (lo - tol) <= val <= (hi + tol)


def _fit_score(val: float, lo: float, hi: float, ideal: float, tol: float) -> float:
    """Return 0..1 goodness-of-fit score for a ratio relative to its ideal target."""
    if lo <= val <= hi:
        span = max(hi - lo, tol, 1e-6)
        dist = abs(val - ideal) / span
        return float(np.clip(1.0 - 0.35 * dist, 0.65, 1.0))
    outside = min(abs(val - lo), abs(val - hi))
    if outside > tol:
        return 0.0
    return float(np.clip(0.65 * (1.0 - outside / max(tol, 1e-6)), 0.0, 0.65))


class HarmonicPatternDetector:
    """Swing-pivot Fibonacci harmonic pattern detector."""

    # Hand-set starting confidence per pattern. These are NOT measured win rates.
    BASE_CONFIDENCE: Dict[str, float] = {
        'harmonic_gartley_bullish': 0.71,
        'harmonic_gartley_bearish': 0.71,
        'harmonic_bat_bullish': 0.73,
        'harmonic_bat_bearish': 0.73,
        'harmonic_butterfly_bullish': 0.69,
        'harmonic_butterfly_bearish': 0.69,
        'harmonic_crab_bullish': 0.74,
        'harmonic_crab_bearish': 0.74,
        'harmonic_deep_crab_bullish': 0.72,
        'harmonic_deep_crab_bearish': 0.72,
        'harmonic_cypher_bullish': 0.73,
        'harmonic_cypher_bearish': 0.73,
        'harmonic_shark_bullish': 0.68,
        'harmonic_shark_bearish': 0.68,
        'harmonic_abcd_bullish': 0.67,
        'harmonic_abcd_bearish': 0.67,
    }

    # Standard 5-point XABCD specs (Gartley, Bat, Butterfly, Crab, Deep Crab)
    # key: (ab_xa, bc_ab, cd_bc, d_xa, is_extension)
    _XABCD_SPECS: Dict[str, Tuple[_RangeSpec, _RangeSpec, _RangeSpec, _RangeSpec, bool]] = {
        'gartley': (
            (0.58, 0.66, 0.618),
            (0.382, 0.886, 0.618),
            (1.272, 1.618, 1.414),
            (0.75, 0.82, 0.786),
            False,
        ),
        'bat': (
            (0.382, 0.52, 0.500),
            (0.382, 0.886, 0.618),
            (1.618, 2.618, 2.000),
            (0.85, 0.92, 0.886),
            False,
        ),
        'butterfly': (
            (0.75, 0.82, 0.786),
            (0.382, 0.886, 0.618),
            (1.618, 2.618, 2.000),
            (1.23, 1.32, 1.272),
            True,
        ),
        'crab': (
            (0.382, 0.618, 0.500),
            (0.382, 0.886, 0.618),
            (2.618, 3.618, 3.140),
            (1.56, 1.68, 1.618),
            True,
        ),
        'deep_crab': (
            (0.85, 0.92, 0.886),
            (0.382, 0.886, 0.618),
            (2.240, 3.618, 2.618),
            (1.56, 1.68, 1.618),
            True,
        ),
    }

    def __init__(self, tolerance: float = 0.05, min_swing_atr: float = 1.0):
        self.tolerance = tolerance
        self.min_swing_atr = min_swing_atr

    @staticmethod
    def _atr(highs: np.ndarray, lows: np.ndarray, closes: np.ndarray, period: int = 14) -> float:
        n = len(closes)
        if n == 0:
            return 0.0
        tr = np.zeros(n, dtype=float)
        tr[0] = highs[0] - lows[0]
        if n > 1:
            pc = closes[:-1]
            tr[1:] = np.maximum(
                highs[1:] - lows[1:],
                np.maximum(np.abs(highs[1:] - pc), np.abs(lows[1:] - pc)),
            )
        return float(np.mean(tr[-min(period, n):]))

    def _extract_alternating_pivots(
        self,
        highs: np.ndarray,
        lows: np.ndarray,
        order: int,
        min_leg: float,
    ) -> List[Tuple[int, float, str]]:
        """Extract strictly alternating ('H' / 'L') swing pivots with minimum leg filter."""
        n = len(highs)
        raw: List[Tuple[int, float, str]] = []
        for i in range(order, n - order):
            h_win = highs[i - order:i + order + 1]
            l_win = lows[i - order:i + order + 1]
            is_h = highs[i] == np.max(h_win) and highs[i] > np.min(h_win) and highs[i] >= highs[i - 1]
            is_l = lows[i] == np.min(l_win) and lows[i] < np.max(l_win) and lows[i] <= lows[i - 1]
            if is_h and not is_l:
                raw.append((i, float(highs[i]), 'H'))
            elif is_l and not is_h:
                raw.append((i, float(lows[i]), 'L'))

        if not raw:
            return []

        # Enforce strict alternation by keeping the more extreme consecutive pivot
        alt: List[Tuple[int, float, str]] = [raw[0]]
        for idx, px, kind in raw[1:]:
            prev_idx, prev_px, prev_kind = alt[-1]
            if kind == prev_kind:
                if (kind == 'H' and px > prev_px) or (kind == 'L' and px < prev_px):
                    alt[-1] = (idx, px, kind)
            else:
                if abs(px - prev_px) >= min_leg:
                    alt.append((idx, px, kind))
        return alt

    def detect_all(self, candle_data: CandleData) -> List[ChartPatternResult]:
        n = len(candle_data)
        if n < 25:
            return []

        highs = candle_data.highs
        lows = candle_data.lows
        closes = candle_data.closes
        atr = self._atr(highs, lows, closes)
        mean_c = float(np.mean(closes))
        min_leg = max(atr * self.min_swing_atr, mean_c * 0.003)

        orders = [2, 3] if n < 120 else [3, 5]
        results: List[ChartPatternResult] = []
        seen_keys = set()

        for order in orders:
            pivots = self._extract_alternating_pivots(highs, lows, order=order, min_leg=min_leg)
            if len(pivots) < 4:
                continue

            # Scan 5-point XABCD (Gartley, Bat, Butterfly, Crab, Deep Crab, Cypher, Shark)
            for k in range(len(pivots) - 4):
                p0, p1, p2, p3, p4 = pivots[k:k + 5]
                # Basic bar span sanity: avoid micro-clusters or excessively stretched shapes
                span = p4[0] - p0[0]
                if span < 8 or span > min(n, 220):
                    continue

                cand = self._match_xabcd(p0, p1, p2, p3, p4, closes, atr)
                if cand is None:
                    cand = self._match_cypher(p0, p1, p2, p3, p4, closes, atr)
                if cand is None:
                    cand = self._match_shark(p0, p1, p2, p3, p4, closes, atr)

                if cand is not None:
                    dedup_key = (cand.name, cand.start_index, cand.end_index)
                    if dedup_key not in seen_keys:
                        seen_keys.add(dedup_key)
                        results.append(cand)

            # Scan 4-point AB=CD
            for k in range(len(pivots) - 3):
                pA, pB, pC, pD = pivots[k:k + 4]
                span = pD[0] - pA[0]
                if span < 6 or span > min(n, 160):
                    continue
                cand = self._match_abcd(pA, pB, pC, pD, closes, atr)
                if cand is not None:
                    dedup_key = (cand.name, cand.start_index, cand.end_index)
                    if dedup_key not in seen_keys:
                        seen_keys.add(dedup_key)
                        results.append(cand)

        return results

    def _match_xabcd(
        self,
        pX: Tuple[int, float, str],
        pA: Tuple[int, float, str],
        pB: Tuple[int, float, str],
        pC: Tuple[int, float, str],
        pD: Tuple[int, float, str],
        closes: np.ndarray,
        atr: float,
    ) -> Optional[ChartPatternResult]:
        # Bullish: X(L) -> A(H) -> B(L) -> C(H) -> D(L)
        # Bearish: X(H) -> A(L) -> B(H) -> C(L) -> D(H)
        if pX[2] == 'L' and pA[2] == 'H' and pB[2] == 'L' and pC[2] == 'H' and pD[2] == 'L':
            is_bull = True
        elif pX[2] == 'H' and pA[2] == 'L' and pB[2] == 'H' and pC[2] == 'L' and pD[2] == 'H':
            is_bull = False
        else:
            return None

        xa = abs(pA[1] - pX[1])
        ab = abs(pB[1] - pA[1])
        bc = abs(pC[1] - pB[1])
        cd = abs(pD[1] - pC[1])
        if min(xa, ab, bc, cd) <= 1e-6:
            return None

        # Structural direction checks: B must retrace inside XA (never past X for standard 5),
        # C must stay between B and A (Cypher handles C beyond A)
        if is_bull:
            if not (pX[1] < pB[1] < pA[1] and pB[1] < pC[1] <= pA[1]):
                return None
            d_xa = (pA[1] - pD[1]) / xa
        else:
            if not (pA[1] < pB[1] < pX[1] and pA[1] <= pC[1] < pB[1]):
                return None
            d_xa = (pD[1] - pA[1]) / xa

        ab_xa = ab / xa
        bc_ab = bc / ab
        cd_bc = cd / bc
        tol = self.tolerance

        best_name: Optional[str] = None
        best_fit = 0.0
        best_is_ext = False

        for fam, (s_ab, s_bc, s_cd, s_d, is_ext) in self._XABCD_SPECS.items():
            if not (
                _in_range(ab_xa, s_ab[0], s_ab[1], tol)
                and _in_range(bc_ab, s_bc[0], s_bc[1], tol)
                and _in_range(cd_bc, s_cd[0], s_cd[1], tol * 2.5)
                and _in_range(d_xa, s_d[0], s_d[1], tol)
            ):
                continue
            fit = (
                _fit_score(ab_xa, *s_ab, tol) * 0.35
                + _fit_score(bc_ab, *s_bc, tol) * 0.15
                + _fit_score(cd_bc, *s_cd, tol * 2.5) * 0.15
                + _fit_score(d_xa, *s_d, tol) * 0.35
            )
            if fit > best_fit:
                best_fit = fit
                best_name = fam
                best_is_ext = is_ext

        if best_name is None:
            return None

        side = 'bullish' if is_bull else 'bearish'
        full_name = f'harmonic_{best_name}_{side}'
        ad_leg = abs(pA[1] - pD[1])
        d_px = pD[1]
        entry = float(closes[min(len(closes) - 1, pD[0] + 1)]) if pD[0] + 1 < len(closes) else d_px
        if is_bull:
            sl = (pX[1] - atr * 0.5) if not best_is_ext else (d_px - max(atr * 1.5, ad_leg * 0.236))
            tgt = d_px + ad_leg * 0.618
            confirmed = len(closes) - 1 > pD[0] and float(closes[-1]) > d_px + atr * 0.3
        else:
            sl = (pX[1] + atr * 0.5) if not best_is_ext else (d_px + max(atr * 1.5, ad_leg * 0.236))
            tgt = d_px - ad_leg * 0.618
            confirmed = len(closes) - 1 > pD[0] and float(closes[-1]) < d_px - atr * 0.3

        base = self.BASE_CONFIDENCE.get(full_name, 0.70)
        conf = float(np.clip(base - 0.06 + best_fit * 0.14 + (0.04 if confirmed else 0.0), 0.50, 0.94))

        return ChartPatternResult(
            name=full_name,
            pattern_type=ChartPatternType.REVERSAL,
            signal=side,
            confidence=conf,
            start_index=pX[0],
            end_index=pD[0],
            breakout_index=pD[0] if confirmed else None,
            breakout_kind='classic',
            is_fresh_breakout=(len(closes) - 1 - pD[0] <= 3),
            entry_price=entry,
            retest_entry=d_px,
            stop_loss=sl,
            target=tgt,
            support=d_px if is_bull else None,
            resistance=d_px if not is_bull else None,
            status='breakout' if confirmed else 'forming',
            description=f'{side.title()} {best_name.replace("_", " ").title()} harmonic PRZ at D ({d_xa:.3f} XA)',
            geometry={
                'kind': 'harmonic',
                'labels': ['X', 'A', 'B', 'C', 'D'],
                'pivots': [
                    [int(pX[0]), round(pX[1], 2)],
                    [int(pA[0]), round(pA[1], 2)],
                    [int(pB[0]), round(pB[1], 2)],
                    [int(pC[0]), round(pC[1], 2)],
                    [int(pD[0]), round(pD[1], 2)],
                ],
                'ratios': {
                    'ab_xa': round(ab_xa, 3),
                    'bc_ab': round(bc_ab, 3),
                    'cd_bc': round(cd_bc, 3),
                    'd_xa': round(d_xa, 3),
                },
            },
        )

    def _match_cypher(
        self,
        pX: Tuple[int, float, str],
        pA: Tuple[int, float, str],
        pB: Tuple[int, float, str],
        pC: Tuple[int, float, str],
        pD: Tuple[int, float, str],
        closes: np.ndarray,
        atr: float,
    ) -> Optional[ChartPatternResult]:
        if pX[2] == 'L' and pA[2] == 'H' and pB[2] == 'L' and pC[2] == 'H' and pD[2] == 'L':
            is_bull = True
        elif pX[2] == 'H' and pA[2] == 'L' and pB[2] == 'H' and pC[2] == 'L' and pD[2] == 'H':
            is_bull = False
        else:
            return None

        xa = abs(pA[1] - pX[1])
        ab = abs(pB[1] - pA[1])
        xc = abs(pC[1] - pX[1])
        if min(xa, ab, xc) <= 1e-6:
            return None

        # Cypher requires C strictly beyond A
        if is_bull:
            if not (pX[1] < pB[1] < pA[1] < pC[1] and pX[1] < pD[1] < pC[1]):
                return None
            c_xa = (pC[1] - pX[1]) / xa
            d_xc = (pC[1] - pD[1]) / xc
        else:
            if not (pC[1] < pA[1] < pB[1] < pX[1] and pC[1] < pD[1] < pX[1]):
                return None
            c_xa = (pX[1] - pC[1]) / xa
            d_xc = (pD[1] - pC[1]) / xc

        ab_xa = ab / xa
        tol = self.tolerance
        if not (
            _in_range(ab_xa, 0.382, 0.618, tol)
            and _in_range(c_xa, 1.272, 1.414, tol * 1.5)
            and _in_range(d_xc, 0.75, 0.82, tol)
        ):
            return None

        fit = (
            _fit_score(ab_xa, 0.382, 0.618, 0.500, tol) * 0.30
            + _fit_score(c_xa, 1.272, 1.414, 1.272, tol * 1.5) * 0.30
            + _fit_score(d_xc, 0.75, 0.82, 0.786, tol) * 0.40
        )
        side = 'bullish' if is_bull else 'bearish'
        full_name = f'harmonic_cypher_{side}'
        cd_leg = abs(pC[1] - pD[1])
        d_px = pD[1]
        entry = float(closes[min(len(closes) - 1, pD[0] + 1)]) if pD[0] + 1 < len(closes) else d_px
        sl = (pX[1] - atr * 0.5) if is_bull else (pX[1] + atr * 0.5)
        tgt = (d_px + cd_leg * 0.618) if is_bull else (d_px - cd_leg * 0.618)
        confirmed = (
            len(closes) - 1 > pD[0]
            and ((is_bull and float(closes[-1]) > d_px + atr * 0.3) or (not is_bull and float(closes[-1]) < d_px - atr * 0.3))
        )
        conf = float(np.clip(self.BASE_CONFIDENCE[full_name] - 0.05 + fit * 0.13 + (0.04 if confirmed else 0.0), 0.52, 0.94))

        return ChartPatternResult(
            name=full_name,
            pattern_type=ChartPatternType.REVERSAL,
            signal=side,
            confidence=conf,
            start_index=pX[0],
            end_index=pD[0],
            breakout_index=pD[0] if confirmed else None,
            breakout_kind='classic',
            is_fresh_breakout=(len(closes) - 1 - pD[0] <= 3),
            entry_price=entry,
            retest_entry=d_px,
            stop_loss=sl,
            target=tgt,
            support=d_px if is_bull else None,
            resistance=d_px if not is_bull else None,
            status='breakout' if confirmed else 'forming',
            description=f'{side.title()} Cypher harmonic PRZ at D ({d_xc:.3f} XC)',
            geometry={
                'kind': 'harmonic',
                'labels': ['X', 'A', 'B', 'C', 'D'],
                'pivots': [
                    [int(pX[0]), round(pX[1], 2)],
                    [int(pA[0]), round(pA[1], 2)],
                    [int(pB[0]), round(pB[1], 2)],
                    [int(pC[0]), round(pC[1], 2)],
                    [int(pD[0]), round(pD[1], 2)],
                ],
                'ratios': {
                    'ab_xa': round(ab_xa, 3),
                    'c_xa': round(c_xa, 3),
                    'd_xc': round(d_xc, 3),
                },
            },
        )

    def _match_shark(
        self,
        p0: Tuple[int, float, str],
        pX: Tuple[int, float, str],
        pA: Tuple[int, float, str],
        pB: Tuple[int, float, str],
        pC: Tuple[int, float, str],
        closes: np.ndarray,
        atr: float,
    ) -> Optional[ChartPatternResult]:
        # Bullish Shark: 0(L) -> X(H) -> A(L) -> B(H beyond X) -> C(L near 0.886-1.13 0X)
        if p0[2] == 'L' and pX[2] == 'H' and pA[2] == 'L' and pB[2] == 'H' and pC[2] == 'L':
            is_bull = True
        elif p0[2] == 'H' and pX[2] == 'L' and pA[2] == 'H' and pB[2] == 'L' and pC[2] == 'H':
            is_bull = False
        else:
            return None

        ox = abs(pX[1] - p0[1])
        xa = abs(pA[1] - pX[1])
        ab = abs(pB[1] - pA[1])
        bc = abs(pC[1] - pB[1])
        if min(ox, xa, ab, bc) <= 1e-6:
            return None

        if is_bull:
            if not (p0[1] < pA[1] < pX[1] < pB[1]):
                return None
            c_ox = (pX[1] - pC[1]) / ox
        else:
            if not (pB[1] < pX[1] < pA[1] < p0[1]):
                return None
            c_ox = (pC[1] - pX[1]) / ox

        ab_xa = ab / xa
        bc_ab = bc / ab
        tol = self.tolerance
        if not (
            _in_range(ab_xa, 1.13, 1.618, tol * 1.5)
            and _in_range(bc_ab, 1.618, 2.24, tol * 2.0)
            and _in_range(c_ox, 0.886, 1.13, tol)
        ):
            return None

        fit = (
            _fit_score(ab_xa, 1.13, 1.618, 1.272, tol * 1.5) * 0.30
            + _fit_score(bc_ab, 1.618, 2.24, 1.90, tol * 2.0) * 0.30
            + _fit_score(c_ox, 0.886, 1.13, 0.886, tol) * 0.40
        )
        side = 'bullish' if is_bull else 'bearish'
        full_name = f'harmonic_shark_{side}'
        c_px = pC[1]
        entry = float(closes[min(len(closes) - 1, pC[0] + 1)]) if pC[0] + 1 < len(closes) else c_px
        sl = (c_px - max(atr * 1.5, bc * 0.236)) if is_bull else (c_px + max(atr * 1.5, bc * 0.236))
        tgt = (c_px + bc * 0.50) if is_bull else (c_px - bc * 0.50)
        confirmed = (
            len(closes) - 1 > pC[0]
            and ((is_bull and float(closes[-1]) > c_px + atr * 0.3) or (not is_bull and float(closes[-1]) < c_px - atr * 0.3))
        )
        conf = float(np.clip(self.BASE_CONFIDENCE[full_name] - 0.05 + fit * 0.13 + (0.04 if confirmed else 0.0), 0.50, 0.92))

        return ChartPatternResult(
            name=full_name,
            pattern_type=ChartPatternType.REVERSAL,
            signal=side,
            confidence=conf,
            start_index=p0[0],
            end_index=pC[0],
            breakout_index=pC[0] if confirmed else None,
            breakout_kind='classic',
            is_fresh_breakout=(len(closes) - 1 - pC[0] <= 3),
            entry_price=entry,
            retest_entry=c_px,
            stop_loss=sl,
            target=tgt,
            support=c_px if is_bull else None,
            resistance=c_px if not is_bull else None,
            status='breakout' if confirmed else 'forming',
            description=f'{side.title()} Shark (0XABC) harmonic PRZ at C ({c_ox:.3f} 0X)',
            geometry={
                'kind': 'harmonic',
                'labels': ['0', 'X', 'A', 'B', 'C'],
                'pivots': [
                    [int(p0[0]), round(p0[1], 2)],
                    [int(pX[0]), round(pX[1], 2)],
                    [int(pA[0]), round(pA[1], 2)],
                    [int(pB[0]), round(pB[1], 2)],
                    [int(pC[0]), round(pC[1], 2)],
                ],
                'ratios': {
                    'ab_xa': round(ab_xa, 3),
                    'bc_ab': round(bc_ab, 3),
                    'c_ox': round(c_ox, 3),
                },
            },
        )

    def _match_abcd(
        self,
        pA: Tuple[int, float, str],
        pB: Tuple[int, float, str],
        pC: Tuple[int, float, str],
        pD: Tuple[int, float, str],
        closes: np.ndarray,
        atr: float,
    ) -> Optional[ChartPatternResult]:
        # Bullish AB=CD: A(H) -> B(L) -> C(H) -> D(L) (downward impulse AB, retrace BC, equal leg CD -> buy at D)
        # Bearish AB=CD: A(L) -> B(H) -> C(L) -> D(H) (upward impulse AB, retrace BC, equal leg CD -> sell at D)
        if pA[2] == 'H' and pB[2] == 'L' and pC[2] == 'H' and pD[2] == 'L':
            is_bull = True
        elif pA[2] == 'L' and pB[2] == 'H' and pC[2] == 'L' and pD[2] == 'H':
            is_bull = False
        else:
            return None

        ab = abs(pB[1] - pA[1])
        bc = abs(pC[1] - pB[1])
        cd = abs(pD[1] - pC[1])
        if min(ab, bc, cd) <= 1e-6:
            return None

        if is_bull and not (pD[1] < pB[1] < pC[1] < pA[1]):
            return None
        if not is_bull and not (pA[1] < pC[1] < pB[1] < pD[1]):
            return None

        bc_ab = bc / ab
        cd_bc = cd / bc
        cd_ab = cd / ab
        tol = self.tolerance

        # Classic pair 1: BC=0.618, CD=1.618; Pair 2: BC=0.786, CD=1.272; plus CD ~= AB symmetry
        pair1 = _in_range(bc_ab, 0.58, 0.66, tol) and _in_range(cd_bc, 1.54, 1.70, tol * 1.5)
        pair2 = _in_range(bc_ab, 0.74, 0.83, tol) and _in_range(cd_bc, 1.22, 1.34, tol * 1.5)
        sym_ok = _in_range(cd_ab, 0.90, 1.10, tol)
        if not ((pair1 or pair2) and sym_ok):
            return None

        fit = _fit_score(cd_ab, 0.92, 1.08, 1.0, tol)
        side = 'bullish' if is_bull else 'bearish'
        full_name = f'harmonic_abcd_{side}'
        d_px = pD[1]
        entry = float(closes[min(len(closes) - 1, pD[0] + 1)]) if pD[0] + 1 < len(closes) else d_px
        sl = (d_px - max(atr * 1.5, cd * 0.236)) if is_bull else (d_px + max(atr * 1.5, cd * 0.236))
        tgt = (d_px + cd * 0.618) if is_bull else (d_px - cd * 0.618)
        confirmed = (
            len(closes) - 1 > pD[0]
            and ((is_bull and float(closes[-1]) > d_px + atr * 0.3) or (not is_bull and float(closes[-1]) < d_px - atr * 0.3))
        )
        conf = float(np.clip(self.BASE_CONFIDENCE[full_name] - 0.04 + fit * 0.12 + (0.04 if confirmed else 0.0), 0.50, 0.92))

        return ChartPatternResult(
            name=full_name,
            pattern_type=ChartPatternType.REVERSAL,
            signal=side,
            confidence=conf,
            start_index=pA[0],
            end_index=pD[0],
            breakout_index=pD[0] if confirmed else None,
            breakout_kind='classic',
            is_fresh_breakout=(len(closes) - 1 - pD[0] <= 3),
            entry_price=entry,
            retest_entry=d_px,
            stop_loss=sl,
            target=tgt,
            support=d_px if is_bull else None,
            resistance=d_px if not is_bull else None,
            status='breakout' if confirmed else 'forming',
            description=f'{side.title()} AB=CD harmonic symmetry (CD/AB={cd_ab:.2f})',
            geometry={
                'kind': 'harmonic',
                'labels': ['A', 'B', 'C', 'D'],
                'pivots': [
                    [int(pA[0]), round(pA[1], 2)],
                    [int(pB[0]), round(pB[1], 2)],
                    [int(pC[0]), round(pC[1], 2)],
                    [int(pD[0]), round(pD[1], 2)],
                ],
                'ratios': {
                    'bc_ab': round(bc_ab, 3),
                    'cd_bc': round(cd_bc, 3),
                    'cd_ab': round(cd_ab, 3),
                },
            },
        )
