"""
Causal OLS Linear Regression Channels and Regular/Hidden RSI & MACD Divergences.

Uses pure NumPy / Python stdlib (no pandas required) with distinct `pivot_time`,
`confirmed_at` and `available_at` timestamps and optional invalidation tracking.
"""

import math
from dataclasses import dataclass
from typing import Any, Dict, Iterable, List, Optional, Tuple, Union

import numpy as np

from .candle import Candle, CandleData
from .market_structure import _available_timestamp, _causal_bar_step, _parse_timeframe_seconds


def _clamp01(value: float) -> float:
    if value <= 0.0:
        return 0.0
    if value >= 1.0:
        return 1.0
    return float(value)


def compute_rsi(closes: np.ndarray, period: int = 14) -> np.ndarray:
    """Causal Wilder RSI(period). Entries before index `period` are NaN."""
    n = len(closes)
    out = np.full(n, np.nan, dtype=float)
    p = max(1, int(period))
    if n <= p:
        return out
    deltas = np.diff(closes.astype(float))
    gains = np.where(deltas > 0.0, deltas, 0.0)
    losses = np.where(deltas < 0.0, -deltas, 0.0)

    avg_gain = float(np.mean(gains[:p]))
    avg_loss = float(np.mean(losses[:p]))
    if avg_loss == 0.0:
        out[p] = 100.0 if avg_gain > 0.0 else 50.0
    else:
        out[p] = 100.0 - 100.0 / (1.0 + avg_gain / avg_loss)

    inv_p = 1.0 / p
    keep = (p - 1.0) * inv_p
    for i in range(p, n - 1):
        avg_gain = avg_gain * keep + gains[i] * inv_p
        avg_loss = avg_loss * keep + losses[i] * inv_p
        if avg_loss == 0.0:
            out[i + 1] = 100.0 if avg_gain > 0.0 else 50.0
        else:
            out[i + 1] = 100.0 - 100.0 / (1.0 + avg_gain / avg_loss)
    return out


def _ema(values: np.ndarray, period: int) -> np.ndarray:
    n = len(values)
    out = np.full(n, np.nan, dtype=float)
    p = max(1, int(period))
    if n < p:
        return out
    alpha = 2.0 / (p + 1.0)
    val = float(np.mean(values[:p]))
    out[p - 1] = val
    for i in range(p, n):
        val = values[i] * alpha + val * (1.0 - alpha)
        out[i] = val
    return out


def compute_macd(
    closes: np.ndarray,
    fast: int = 12,
    slow: int = 26,
    signal: int = 9,
) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Causal MACD (line, signal, histogram). Leading warmup entries are NaN."""
    n = len(closes)
    arr = closes.astype(float)
    ema_fast = _ema(arr, fast)
    ema_slow = _ema(arr, slow)
    macd_line = ema_fast - ema_slow
    signal_line = np.full(n, np.nan, dtype=float)

    valid_idx = np.flatnonzero(~np.isnan(macd_line))
    if len(valid_idx) >= signal:
        start = int(valid_idx[0])
        sig_sub = _ema(macd_line[start:], signal)
        signal_line[start:] = sig_sub
    hist = macd_line - signal_line
    return macd_line, signal_line, hist


@dataclass
class RegressionChannel:
    start_index: int
    end_index: int
    start_time: int
    end_time: int
    window: int
    slope: float
    slope_atr: float
    intercept: float
    r_squared: float
    residual_std: float
    band_mult: float
    current_mid: float
    current_upper: float
    current_lower: float
    current_residual: float
    residual_deviation: float
    normalized_position: float
    signal: str  # 'bullish' | 'bearish' | 'neutral'
    confirmed_index: int
    confirmed_at: int
    available_index: int
    available_at: int
    invalidated_index: Optional[int] = None
    invalidated_at: Optional[int] = None
    invalidated_available_at: Optional[int] = None

    @property
    def name(self) -> str:
        return 'linear_regression_channel'

    def as_of(self, cutoff: int, *, by: str = 'available_at') -> Optional['RegressionChannel']:
        if by not in ('available_at', 'confirmed_at', 'available_index', 'confirmed_index'):
            raise ValueError(f"Unsupported causal cutoff field: {by!r}")
        if int(getattr(self, by, 0)) > cutoff:
            return None
        inv_ok = False
        if self.invalidated_index is not None:
            if by == 'confirmed_index':
                inv_ok = self.invalidated_index <= cutoff
            elif by == 'available_index':
                inv_ok = (self.invalidated_index + 1) <= cutoff
            elif by == 'confirmed_at':
                inv_ok = (self.invalidated_at or 0) <= cutoff
            else:
                inv_av = self.invalidated_available_at if self.invalidated_available_at is not None else (self.invalidated_at or 0)
                inv_ok = inv_av <= cutoff
        return RegressionChannel(
            start_index=self.start_index,
            end_index=self.end_index,
            start_time=self.start_time,
            end_time=self.end_time,
            window=self.window,
            slope=self.slope,
            slope_atr=self.slope_atr,
            intercept=self.intercept,
            r_squared=self.r_squared,
            residual_std=self.residual_std,
            band_mult=self.band_mult,
            current_mid=self.current_mid,
            current_upper=self.current_upper,
            current_lower=self.current_lower,
            current_residual=self.current_residual,
            residual_deviation=self.residual_deviation,
            normalized_position=self.normalized_position,
            signal=self.signal,
            confirmed_index=self.confirmed_index,
            confirmed_at=self.confirmed_at,
            available_index=self.available_index,
            available_at=self.available_at,
            invalidated_index=self.invalidated_index if inv_ok else None,
            invalidated_at=self.invalidated_at if inv_ok else None,
            invalidated_available_at=self.invalidated_available_at if inv_ok else None,
        )

    def to_dict(self) -> Dict[str, Any]:
        span = max(0, self.end_index - self.start_index)
        mid_start = self.intercept
        mid_end = self.intercept + self.slope * span
        half = self.band_mult * self.residual_std
        return {
            'name': self.name,
            'signal': self.signal,
            'start_index': int(self.start_index),
            'end_index': int(self.end_index),
            'start_time': int(self.start_time),
            'end_time': int(self.end_time),
            'window': int(self.window),
            'slope': round(float(self.slope), 6),
            'slope_atr': round(float(self.slope_atr), 6),
            'intercept': round(float(self.intercept), 4),
            'r_squared': round(float(self.r_squared), 6),
            'residual_std': round(float(self.residual_std), 6),
            'band_mult': round(float(self.band_mult), 4),
            'current_mid': round(float(self.current_mid), 4),
            'current_upper': round(float(self.current_upper), 4),
            'current_lower': round(float(self.current_lower), 4),
            'current_residual': round(float(self.current_residual), 4),
            'residual_deviation': round(float(self.residual_deviation), 4),
            'normalized_position': round(float(self.normalized_position), 4),
            'confirmed_index': int(self.confirmed_index),
            'confirmed_at': int(self.confirmed_at),
            'available_index': int(self.available_index),
            'available_at': int(self.available_at),
            'invalidated_index': int(self.invalidated_index) if self.invalidated_index is not None else None,
            'invalidated_at': int(self.invalidated_at) if self.invalidated_at is not None else None,
            'geometry': {
                'kind': 'channel',
                'upper': [[int(self.start_index), round(float(mid_start + half), 4)], [int(self.end_index), round(float(mid_end + half), 4)]],
                'lower': [[int(self.start_index), round(float(mid_start - half), 4)], [int(self.end_index), round(float(mid_end - half), 4)]],
                'midline': [[int(self.start_index), round(float(mid_start), 4)], [int(self.end_index), round(float(mid_end), 4)]],
            },
        }


def compute_regression_channel(
    candle_data: CandleData,
    window: int = 50,
    band_mult: float = 2.0,
    end_index: Optional[int] = None,
    invalidation_mult: float = 3.0,
) -> Optional[RegressionChannel]:
    """Compute a single OLS linear regression channel ending at `end_index` (defaults to last bar)."""
    n = len(candle_data)
    w = max(2, int(window))
    if n < w:
        return None
    end_i = n - 1 if end_index is None else int(end_index)
    if end_i < w - 1 or end_i >= n:
        return None
    start_i = end_i - w + 1

    closes = candle_data.closes[start_i:end_i + 1].astype(float)
    y_mean = float(np.mean(closes))
    # Origin-centered x for numerical stability
    x = np.arange(w, dtype=float)
    x_c = x - (w - 1) * 0.5
    y_c = closes - y_mean
    sxx = float(np.dot(x_c, x_c))
    slope = float(np.dot(x_c, y_c) / sxx) if sxx > 0.0 else 0.0
    intercept = y_mean - slope * (w - 1) * 0.5

    fitted = intercept + slope * x
    resid = closes - fitted
    ss_res = float(np.dot(resid, resid))
    ss_tot = float(np.dot(y_c, y_c))
    if ss_tot > 1e-18:
        r_squared = _clamp01(1.0 - ss_res / ss_tot)
    else:
        r_squared = 1.0 if ss_res <= 1e-18 else 0.0
    resid_std = math.sqrt(ss_res / w)

    # Trailing causal ATR(14) up to end_i
    atr_start = max(0, end_i - 13)
    hi = candle_data.highs[atr_start:end_i + 1]
    lo = candle_data.lows[atr_start:end_i + 1]
    tr = hi - lo
    if atr_start > 0:
        prev_c = candle_data.closes[atr_start - 1:end_i]
        tr = np.maximum(tr, np.maximum(np.abs(hi - prev_c), np.abs(lo - prev_c)))
    elif len(tr) > 1:
        prev_c = candle_data.closes[atr_start:end_i]
        tr[1:] = np.maximum(tr[1:], np.maximum(np.abs(hi[1:] - prev_c), np.abs(lo[1:] - prev_c)))
    atr = float(np.mean(tr)) if len(tr) > 0 else 0.0

    current_mid = intercept + slope * (w - 1)
    half = float(band_mult) * resid_std
    current_upper = current_mid + half
    current_lower = current_mid - half
    current_resid = float(closes[-1] - current_mid)
    resid_dev = (current_resid / resid_std) if resid_std > 1e-12 else 0.0
    band_width = current_upper - current_lower
    norm_pos = ((float(closes[-1]) - current_lower) / band_width) if band_width > 1e-12 else 0.5

    ts = candle_data.timestamps
    start_ts = int(ts[start_i]) if len(ts) > start_i else 0
    end_ts = int(ts[end_i]) if len(ts) > end_i else 0
    step = _causal_bar_step(ts, end_i, _parse_timeframe_seconds(candle_data.timeframe))
    avail_ts = _available_timestamp(end_ts, step)

    inv_idx: Optional[int] = None
    inv_at: Optional[int] = None
    inv_avail: Optional[int] = None
    if invalidation_mult > 0 and end_i < n - 1 and resid_std > 1e-12:
        inv_thresh = float(invalidation_mult) * resid_std
        all_closes = candle_data.closes
        default_step_rc = _parse_timeframe_seconds(candle_data.timeframe)
        for k in range(end_i + 1, n):
            proj_mid = intercept + slope * (k - start_i)
            if abs(float(all_closes[k]) - proj_mid) > inv_thresh:
                inv_idx = k
                inv_at = int(ts[k]) if len(ts) > k else 0
                k_step = _causal_bar_step(ts, k, default_step_rc)
                inv_avail = _available_timestamp(inv_at, k_step)
                break

    if slope > 1e-12:
        sig = 'bullish'
    elif slope < -1e-12:
        sig = 'bearish'
    else:
        sig = 'neutral'

    return RegressionChannel(
        start_index=start_i,
        end_index=end_i,
        start_time=start_ts,
        end_time=end_ts,
        window=w,
        slope=slope,
        slope_atr=(slope / atr) if atr > 1e-12 else 0.0,
        intercept=intercept,
        r_squared=r_squared,
        residual_std=resid_std,
        band_mult=float(band_mult),
        current_mid=current_mid,
        current_upper=current_upper,
        current_lower=current_lower,
        current_residual=current_resid,
        residual_deviation=resid_dev,
        normalized_position=norm_pos,
        signal=sig,
        confirmed_index=end_i,
        confirmed_at=end_ts,
        available_index=end_i + 1,
        available_at=avail_ts,
        invalidated_index=inv_idx,
        invalidated_at=inv_at,
        invalidated_available_at=inv_avail,
    )


class RegressionChannelDetector:
    """Batch & rolling O(N) OLS linear regression channel detector."""

    def __init__(self, window: int = 50, band_mult: float = 2.0, invalidation_mult: float = 3.0):
        self.window = max(2, int(window))
        self.band_mult = float(band_mult)
        self.invalidation_mult = float(invalidation_mult)

    def detect_latest(self, candle_data: CandleData) -> List[RegressionChannel]:
        ch = compute_regression_channel(
            candle_data,
            window=self.window,
            band_mult=self.band_mult,
            invalidation_mult=self.invalidation_mult,
        )
        return [ch] if ch is not None else []

    def rolling_features(self, candle_data: CandleData) -> List[Dict[str, Any]]:
        """
        O(N) causal rolling OLS regression metrics across every bar >= window - 1.
        Periodically recomputes sliding sums to eliminate floating-point drift.
        """
        n = len(candle_data)
        w = self.window
        if n < w:
            return []

        closes = candle_data.closes.astype(float)
        timestamps = candle_data.timestamps
        default_step = _parse_timeframe_seconds(candle_data.timeframe)

        # Precompute x constants for [0 .. w-1]
        x_mean = (w - 1) * 0.5
        sxx = w * (w * w - 1) / 12.0
        half_w = float(w)
        out: List[Dict[str, Any]] = []
        min_step: Optional[int] = None
        for i in range(1, min(n, w)):
            dt = int(timestamps[i]) - int(timestamps[i - 1])
            if dt > 0 and (min_step is None or dt < min_step):
                min_step = dt

        # Maintain origin-shifted sums relative to anchor `base_y`
        def _reset(end_i: int) -> Tuple[float, float, float, float]:
            seg = closes[end_i - w + 1:end_i + 1]
            base = float(seg[0])
            shifted = seg - base
            sy = float(np.sum(shifted))
            syy = float(np.dot(shifted, shifted))
            sxy = float(np.dot(np.arange(w, dtype=float), shifted))
            return base, sy, syy, sxy

        base_y, sum_y, sum_y2, sum_xy = _reset(w - 1)
        recompute_every = 1024

        for end_i in range(w - 1, n):
            if end_i >= w:
                if (end_i - w) % recompute_every == 0:
                    base_y, sum_y, sum_y2, sum_xy = _reset(end_i)
                else:
                    y_old = float(closes[end_i - w]) - base_y
                    y_new = float(closes[end_i]) - base_y
                    prev_sum_y = sum_y - y_old
                    sum_xy = sum_xy - prev_sum_y + (w - 1) * y_new
                    sum_y = prev_sum_y + y_new
                    sum_y2 = sum_y2 - y_old * y_old + y_new * y_new
                dt = int(timestamps[end_i]) - int(timestamps[end_i - 1])
                if dt > 0 and (min_step is None or dt < min_step):
                    min_step = dt

            y_mean_s = sum_y / half_w
            cov_xy = sum_xy - x_mean * sum_y
            slope = cov_xy / sxx if sxx > 0.0 else 0.0
            ss_tot = max(0.0, sum_y2 - sum_y * y_mean_s)
            ss_res = max(0.0, ss_tot - slope * cov_xy)
            r_sq = _clamp01(1.0 - ss_res / ss_tot) if ss_tot > 1e-18 else 1.0
            resid_std = math.sqrt(ss_res / half_w)
            intercept_s = y_mean_s - slope * x_mean
            mid = base_y + intercept_s + slope * (w - 1)
            cl = float(closes[end_i])
            resid = cl - mid
            half = self.band_mult * resid_std
            upper = mid + half
            lower = mid - half
            resid_dev = (resid / resid_std) if resid_std > 1e-12 else 0.0
            norm_pos = ((cl - lower) / (upper - lower)) if (upper - lower) > 1e-12 else 0.5
            ts = int(timestamps[end_i]) if len(timestamps) > end_i else 0
            step_now = min_step if min_step is not None else default_step
            out.append({
                'index': end_i,
                'time': ts,
                'confirmed_at': ts,
                'available_at': _available_timestamp(ts, step_now),
                'slope': slope,
                'r_squared': r_sq,
                'residual_std': resid_std,
                'current_mid': mid,
                'current_upper': upper,
                'current_lower': lower,
                'residual_deviation': resid_dev,
                'normalized_position': norm_pos,
            })
        return out


@dataclass
class Divergence:
    id: str
    indicator: str           # 'rsi' | 'macd'
    divergence_type: str     # 'regular' | 'hidden'
    direction: str           # 'bullish' | 'bearish'
    p1_index: int
    p2_index: int
    p1_time: int
    p2_time: int
    p1_price: float
    p2_price: float
    p1_oscillator: float
    p2_oscillator: float
    price_change_pct: float
    oscillator_delta: float
    confirmation_delay: int
    confirmation_delay_seconds: int
    confirmed_index: int
    confirmed_at: int
    available_index: int
    available_at: int
    divergence_strength: float
    invalidated_index: Optional[int] = None
    invalidated_at: Optional[int] = None
    invalidated_available_at: Optional[int] = None

    @property
    def name(self) -> str:
        return f'{self.indicator}_{self.divergence_type}_{self.direction}_divergence'

    def as_of(self, cutoff: int, *, by: str = 'available_at') -> Optional['Divergence']:
        if by not in ('available_at', 'confirmed_at', 'available_index', 'confirmed_index'):
            raise ValueError(f"Unsupported causal cutoff field: {by!r}")
        if int(getattr(self, by, 0)) > cutoff:
            return None
        inv_ok = False
        if self.invalidated_index is not None:
            if by == 'confirmed_index':
                inv_ok = self.invalidated_index <= cutoff
            elif by == 'available_index':
                inv_ok = (self.invalidated_index + 1) <= cutoff
            elif by == 'confirmed_at':
                inv_ok = (self.invalidated_at or 0) <= cutoff
            else:
                inv_av = self.invalidated_available_at if self.invalidated_available_at is not None else (self.invalidated_at or 0)
                inv_ok = inv_av <= cutoff
        return Divergence(
            id=self.id,
            indicator=self.indicator,
            divergence_type=self.divergence_type,
            direction=self.direction,
            p1_index=self.p1_index,
            p2_index=self.p2_index,
            p1_time=self.p1_time,
            p2_time=self.p2_time,
            p1_price=self.p1_price,
            p2_price=self.p2_price,
            p1_oscillator=self.p1_oscillator,
            p2_oscillator=self.p2_oscillator,
            price_change_pct=self.price_change_pct,
            oscillator_delta=self.oscillator_delta,
            confirmation_delay=self.confirmation_delay,
            confirmation_delay_seconds=self.confirmation_delay_seconds,
            confirmed_index=self.confirmed_index,
            confirmed_at=self.confirmed_at,
            available_index=self.available_index,
            available_at=self.available_at,
            divergence_strength=self.divergence_strength,
            invalidated_index=self.invalidated_index if inv_ok else None,
            invalidated_at=self.invalidated_at if inv_ok else None,
            invalidated_available_at=self.invalidated_available_at if inv_ok else None,
        )

    def to_dict(self) -> Dict[str, Any]:
        return {
            'id': self.id,
            'name': self.name,
            'indicator': self.indicator,
            'divergence_type': self.divergence_type,
            'direction': self.direction,
            'p1_index': int(self.p1_index),
            'p2_index': int(self.p2_index),
            'pivot_timestamps': [int(self.p1_time), int(self.p2_time)],
            'p1_time': int(self.p1_time),
            'p2_time': int(self.p2_time),
            'p1_price': round(float(self.p1_price), 4),
            'p2_price': round(float(self.p2_price), 4),
            'p1_oscillator': round(float(self.p1_oscillator), 4),
            'p2_oscillator': round(float(self.p2_oscillator), 4),
            'price_change_pct': round(float(self.price_change_pct), 4),
            'oscillator_delta': round(float(self.oscillator_delta), 4),
            'confirmation_delay': int(self.confirmation_delay),
            'confirmation_delay_seconds': int(self.confirmation_delay_seconds),
            'confirmed_index': int(self.confirmed_index),
            'confirmed_at': int(self.confirmed_at),
            'available_index': int(self.available_index),
            'available_at': int(self.available_at),
            'divergence_strength': round(float(self.divergence_strength), 4),
            'invalidated_index': int(self.invalidated_index) if self.invalidated_index is not None else None,
            'invalidated_at': int(self.invalidated_at) if self.invalidated_at is not None else None,
            'geometry': {
                'kind': 'line',
                'points': [[int(self.p1_index), round(float(self.p1_price), 4)], [int(self.p2_index), round(float(self.p2_price), 4)]],
            },
        }


class DivergenceDetector:
    """
    Causal pivot-based Regular & Hidden Divergence detector for RSI and MACD.

    Every pivot at `p2` is confirmed strictly at `p2 + pivot_right` (no look-ahead),
    and `available_at` points to the next bar open after confirmation.
    """

    def __init__(
        self,
        pivot_left: int = 5,
        pivot_right: int = 5,
        min_pivot_bars: int = 5,
        max_pivot_bars: int = 60,
        rsi_period: int = 14,
        macd_fast: int = 12,
        macd_slow: int = 26,
        macd_signal: int = 9,
        indicators: Tuple[str, ...] = ('rsi', 'macd'),
    ):
        self.pivot_left = max(1, int(pivot_left))
        self.pivot_right = max(1, int(pivot_right))
        self.min_pivot_bars = max(1, int(min_pivot_bars))
        self.max_pivot_bars = max(self.min_pivot_bars, int(max_pivot_bars))
        self.rsi_period = max(2, int(rsi_period))
        self.macd_fast = max(2, int(macd_fast))
        self.macd_slow = max(self.macd_fast + 1, int(macd_slow))
        self.macd_signal = max(2, int(macd_signal))
        self.indicators = tuple(indicators)

    def detect_all(self, candle_data: CandleData) -> List[Divergence]:
        n = len(candle_data)
        if n < self.pivot_left + self.pivot_right + 1:
            return []

        closes = candle_data.closes.astype(float)
        highs = candle_data.highs.astype(float)
        lows = candle_data.lows.astype(float)
        timestamps = candle_data.timestamps
        default_step = _parse_timeframe_seconds(candle_data.timeframe)

        oscillators: Dict[str, np.ndarray] = {}
        if 'rsi' in self.indicators:
            oscillators['rsi'] = compute_rsi(closes, self.rsi_period)
        if 'macd' in self.indicators:
            macd_line, _, _ = compute_macd(closes, self.macd_fast, self.macd_slow, self.macd_signal)
            oscillators['macd'] = macd_line

        results: List[Divergence] = []
        for ind_name, osc in oscillators.items():
            results.extend(self._scan_oscillator(ind_name, osc, highs, lows, closes, timestamps, default_step))

        results.sort(key=lambda d: (d.confirmed_index, d.indicator, d.direction))
        return results

    def _scan_oscillator(
        self,
        ind_name: str,
        osc: np.ndarray,
        highs: np.ndarray,
        lows: np.ndarray,
        closes: np.ndarray,
        timestamps: np.ndarray,
        default_step: int,
    ) -> List[Divergence]:
        n = len(closes)
        left = self.pivot_left
        right = self.pivot_right
        out: List[Divergence] = []
        active: List[Divergence] = []
        prev_low_pivot: Optional[Tuple[int, float, float]] = None
        prev_high_pivot: Optional[Tuple[int, float, float]] = None
        min_pos_step: Optional[int] = None

        highs_l = highs.tolist()
        lows_l = lows.tolist()
        closes_l = closes.tolist()
        osc_l = osc.tolist()
        ts_l = [int(t) for t in timestamps.tolist()] if len(timestamps) == n else [0] * n
        fallback_scale = 10.0 if ind_name == 'rsi' else 1.0

        # Causal online Welford std over osc[:t + 1] (zero future look-ahead)
        w_count = 0
        w_mean = 0.0
        w_m2 = 0.0

        def _push_welford(val: float) -> float:
            nonlocal w_count, w_mean, w_m2
            if not math.isnan(val):
                w_count += 1
                delta = val - w_mean
                w_mean += delta / w_count
                delta2 = val - w_mean
                w_m2 += delta * delta2
            if w_count >= 2:
                std = math.sqrt(max(0.0, w_m2 / w_count))
                if math.isfinite(std) and std > 1e-12:
                    return std
            return fallback_scale

        warmup_end = min(n, left + right)
        for k in range(warmup_end):
            _push_welford(osc_l[k])
            if k >= 1:
                dt = ts_l[k] - ts_l[k - 1]
                if dt > 0 and (min_pos_step is None or dt < min_pos_step):
                    min_pos_step = dt

        for t in range(left + right, n):
            dt = ts_l[t] - ts_l[t - 1]
            if dt > 0 and (min_pos_step is None or dt < min_pos_step):
                min_pos_step = dt
            osc_scale = _push_welford(osc_l[t])
            step_now = min_pos_step if min_pos_step is not None else default_step
            conf_ts = ts_l[t]
            avail_ts = _available_timestamp(conf_ts, step_now)

            # Check causal invalidation of previously confirmed divergences at bar t
            if active:
                cl_t = closes_l[t]
                kept: List[Divergence] = []
                for div in active:
                    if (div.direction == 'bullish' and cl_t < div.p2_price) or (
                        div.direction == 'bearish' and cl_t > div.p2_price
                    ):
                        div.invalidated_index = t
                        div.invalidated_at = conf_ts
                        div.invalidated_available_at = avail_ts
                    else:
                        kept.append(div)
                active = kept

            p = t - right
            osc_p = osc_l[p]
            if math.isnan(osc_p):
                continue

            lo_win = lows_l[p - left:t + 1]
            hi_win = highs_l[p - left:t + 1]
            p_lo = lows_l[p]
            p_hi = highs_l[p]
            is_low = p_lo == min(lo_win) and p_lo < max(lo_win) and (p == left or p_lo < lows_l[p - 1])
            is_high = p_hi == max(hi_win) and p_hi > min(hi_win) and (p == left or p_hi > highs_l[p - 1])

            if is_low:
                if prev_low_pivot is not None:
                    p1_i, p1_px, p1_osc = prev_low_pivot
                    dist = p - p1_i
                    if self.min_pivot_bars <= dist <= self.max_pivot_bars:
                        div_type: Optional[str] = None
                        if p_lo < p1_px and osc_p > p1_osc:
                            div_type = 'regular'
                        elif p_lo > p1_px and osc_p < p1_osc:
                            div_type = 'hidden'
                        if div_type is not None:
                            px_pct = ((p_lo - p1_px) / max(abs(p1_px), 1e-9)) * 100.0
                            osc_delta = osc_p - p1_osc
                            strength = _clamp01(
                                0.65 * _clamp01(abs(osc_delta) / (osc_scale * 2.0))
                                + 0.35 * _clamp01(abs(px_pct) / 5.0)
                            )
                            div_obj = Divergence(
                                id=f'div_{ind_name}_{div_type}_bull_{p1_i}_{p}',
                                indicator=ind_name,
                                divergence_type=div_type,
                                direction='bullish',
                                p1_index=p1_i,
                                p2_index=p,
                                p1_time=ts_l[p1_i],
                                p2_time=ts_l[p],
                                p1_price=p1_px,
                                p2_price=p_lo,
                                p1_oscillator=p1_osc,
                                p2_oscillator=osc_p,
                                price_change_pct=px_pct,
                                oscillator_delta=osc_delta,
                                confirmation_delay=right,
                                confirmation_delay_seconds=max(0, conf_ts - ts_l[p]) if conf_ts and ts_l[p] else 0,
                                confirmed_index=t,
                                confirmed_at=conf_ts,
                                available_index=t + 1,
                                available_at=avail_ts,
                                divergence_strength=strength,
                            )
                            out.append(div_obj)
                            active.append(div_obj)
                prev_low_pivot = (p, p_lo, osc_p)

            if is_high:
                if prev_high_pivot is not None:
                    p1_i, p1_px, p1_osc = prev_high_pivot
                    dist = p - p1_i
                    if self.min_pivot_bars <= dist <= self.max_pivot_bars:
                        div_type = None
                        if p_hi > p1_px and osc_p < p1_osc:
                            div_type = 'regular'
                        elif p_hi < p1_px and osc_p > p1_osc:
                            div_type = 'hidden'
                        if div_type is not None:
                            px_pct = ((p_hi - p1_px) / max(abs(p1_px), 1e-9)) * 100.0
                            osc_delta = osc_p - p1_osc
                            strength = _clamp01(
                                0.65 * _clamp01(abs(osc_delta) / (osc_scale * 2.0))
                                + 0.35 * _clamp01(abs(px_pct) / 5.0)
                            )
                            div_obj = Divergence(
                                id=f'div_{ind_name}_{div_type}_bear_{p1_i}_{p}',
                                indicator=ind_name,
                                divergence_type=div_type,
                                direction='bearish',
                                p1_index=p1_i,
                                p2_index=p,
                                p1_time=ts_l[p1_i],
                                p2_time=ts_l[p],
                                p1_price=p1_px,
                                p2_price=p_hi,
                                p1_oscillator=p1_osc,
                                p2_oscillator=osc_p,
                                price_change_pct=px_pct,
                                oscillator_delta=osc_delta,
                                confirmation_delay=right,
                                confirmation_delay_seconds=max(0, conf_ts - ts_l[p]) if conf_ts and ts_l[p] else 0,
                                confirmed_index=t,
                                confirmed_at=conf_ts,
                                available_index=t + 1,
                                available_at=avail_ts,
                                divergence_strength=strength,
                            )
                            out.append(div_obj)
                            active.append(div_obj)
                prev_high_pivot = (p, p_hi, osc_p)

        return out


class DivergenceIncremental:
    """Streaming causal RSI/MACD divergence engine with 1:1 batch parity."""

    def __init__(
        self,
        pivot_left: int = 5,
        pivot_right: int = 5,
        min_pivot_bars: int = 5,
        max_pivot_bars: int = 60,
        rsi_period: int = 14,
        macd_fast: int = 12,
        macd_slow: int = 26,
        macd_signal: int = 9,
        indicators: Tuple[str, ...] = ('rsi', 'macd'),
        timeframe: str = '',
    ):
        self._detector = DivergenceDetector(
            pivot_left=pivot_left,
            pivot_right=pivot_right,
            min_pivot_bars=min_pivot_bars,
            max_pivot_bars=max_pivot_bars,
            rsi_period=rsi_period,
            macd_fast=macd_fast,
            macd_slow=macd_slow,
            macd_signal=macd_signal,
            indicators=indicators,
        )
        self.timeframe = timeframe
        self._candles: List[Candle] = []

    def push(self, candle: Union[Candle, Dict[str, Any]]) -> None:
        self._candles.append(candle if isinstance(candle, Candle) else Candle.from_dict(candle))

    def extend(self, candles: Iterable[Union[Candle, Dict[str, Any]]]) -> None:
        for c in candles:
            self.push(c)

    def result(self) -> List[Divergence]:
        if not self._candles:
            return []
        return self._detector.detect_all(CandleData(self._candles, timeframe=self.timeframe))


def _event_before_cutoff(ev: Dict[str, Any], cutoff: int, by: str) -> bool:
    if by == 'confirmed_index':
        return int(ev.get('index', 0)) <= cutoff
    if by == 'available_index':
        return (int(ev.get('index', 0)) + 1) <= cutoff
    if by == 'confirmed_at':
        return int(ev.get('timestamp', 0)) <= cutoff
    return int(ev.get('available_at', ev.get('timestamp', 0))) <= cutoff


def _strip_future_lifecycle(item: Dict[str, Any], cutoff: int, by: str) -> Dict[str, Any]:
    """Strip future invalidation / lifecycle fields from a serialized analytical dict."""
    out = dict(item)

    if 'lifecycle_events' in out and isinstance(out['lifecycle_events'], list):
        kept_events = [dict(ev) for ev in out['lifecycle_events'] if _event_before_cutoff(ev, cutoff, by)]
        out['lifecycle_events'] = kept_events

    # Strip future invalidation on Divergence / RegressionChannel / SMC dicts
    inv_idx = out.get('invalidated_index')
    if inv_idx is not None:
        inv_at = out.get('invalidated_at') or 0
        if by == 'confirmed_index':
            inv_ok = int(inv_idx) <= cutoff
        elif by == 'available_index':
            inv_ok = (int(inv_idx) + 1) <= cutoff
        elif by == 'confirmed_at':
            inv_ok = int(inv_at) <= cutoff
        else:
            # Check matching invalidation lifecycle event's available_at when present
            inv_evs = [ev for ev in (out.get('lifecycle_events') or []) if ev.get('event') == 'invalidated']
            inv_ok = bool(inv_evs) if 'lifecycle_events' in item else (int(inv_at) < cutoff)
        if not inv_ok:
            out['invalidated_index'] = None
            out['invalidated_at'] = None
            if out.get('status') == 'invalidated':
                out['status'] = 'open' if 'gap_low' in out else 'fresh'

    if out.get('filled_index') is not None:
        f_idx = int(out['filled_index'])
        f_at = int(out.get('filled_at') or 0)
        if by == 'confirmed_index':
            f_ok = f_idx <= cutoff
        elif by == 'available_index':
            f_ok = (f_idx + 1) <= cutoff
        elif by == 'confirmed_at':
            f_ok = f_at <= cutoff
        else:
            f_evs = [ev for ev in (out.get('lifecycle_events') or []) if ev.get('event') == 'filled']
            f_ok = bool(f_evs)
        if not f_ok:
            out['filled_index'] = None
            out['filled_at'] = None
            if out.get('status') == 'filled':
                out['status'] = 'partial' if any(
                    ev.get('event') == 'partial_fill' for ev in (out.get('lifecycle_events') or [])
                ) else 'open'

    if out.get('mitigated_index') is not None:
        m_idx = int(out['mitigated_index'])
        m_at = int(out.get('mitigated_at') or 0)
        if by == 'confirmed_index':
            m_ok = m_idx <= cutoff
        elif by == 'available_index':
            m_ok = (m_idx + 1) <= cutoff
        elif by == 'confirmed_at':
            m_ok = m_at <= cutoff
        else:
            m_evs = [ev for ev in (out.get('lifecycle_events') or []) if ev.get('event') == 'mitigated']
            m_ok = bool(m_evs)
        if not m_ok:
            out['mitigated_index'] = None
            out['mitigated_at'] = None
            if out.get('status') == 'mitigated':
                out['status'] = 'tested' if any(
                    ev.get('event') == 'tested' for ev in (out.get('lifecycle_events') or [])
                ) else 'fresh'

    return out


def filter_as_of(items: Iterable[Dict[str, Any]], cutoff: int, *, by: str = 'available_at') -> List[Dict[str, Any]]:
    """Filter serialized analytical dicts strictly by causal cutoff and strip future lifecycle mutations."""
    out: List[Dict[str, Any]] = []
    for item in items:
        if int(item.get(by, 0)) <= cutoff:
            out.append(_strip_future_lifecycle(item, cutoff, by))
    return out


def filter_smc_as_of(
    smc_report: Dict[str, Any],
    cutoff: int,
    *,
    by: str = 'available_at',
) -> Dict[str, Any]:
    """
    Filter a serialized SMC report dict by causal cutoff and strip future lifecycle events.
    Note: for full bit-for-bit historical state reconstruction (including exact fill_pct,
    open_high/open_low, freshness, touch_count and historical DealingRange), prefer
    `SMCResult.as_of(cutoff, by=...)`.
    """
    return {
        'order_blocks': filter_as_of(smc_report.get('order_blocks') or [], cutoff, by=by),
        'fair_value_gaps': filter_as_of(smc_report.get('fair_value_gaps') or [], cutoff, by=by),
        'liquidity_sweeps': filter_as_of(smc_report.get('liquidity_sweeps') or [], cutoff, by=by),
        'dealing_range': (
            dict(smc_report['dealing_range'])
            if smc_report.get('dealing_range') and int(smc_report['dealing_range'].get(by, 0)) <= cutoff
            else None
        ),
    }


def make_candle_stream(candles: Iterable[Union[Candle, Dict[str, Any]]]) -> List[Candle]:
    return [c if isinstance(c, Candle) else Candle.from_dict(c) for c in candles]

