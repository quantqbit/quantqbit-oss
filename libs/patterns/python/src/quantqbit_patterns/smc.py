"""
Causal Smart Money Concepts (SMC) detector:
- Confirmed Order Blocks (with strength, freshness, mitigation, invalidation & lifecycle events)
- Shrinking Fair Value Gaps (gap_size, ATR-normalized size, monotonic fill_pct & lifecycle events)
- Liquidity Sweeps (sweep_depth, rejection_strength, causal swing confirmation)
- Premium / Discount Dealing Range (equilibrium, OTE zone, normalized position)

All structures are tracked chronologically with O(N) active-zone pruning and carry separate
`pivot_time`, `confirmed_at` and `available_at` fields to prevent look-ahead leakage.
"""

from collections import deque
from dataclasses import dataclass, field
from typing import Any, Deque, Dict, Iterable, List, Optional, Tuple, Union

from .candle import Candle, CandleData
from .market_structure import (
    MarketStructureIncremental,
    SwingPoint,
    _available_timestamp,
    _parse_timeframe_seconds,
)


def _clamp01(value: float) -> float:
    if value <= 0.0:
        return 0.0
    if value >= 1.0:
        return 1.0
    return float(value)


def _event_dict(
    event: str,
    index: int,
    timestamp: int,
    available_at: int,
    price: float,
    value: Optional[float] = None,
) -> Dict[str, Any]:
    out: Dict[str, Any] = {
        'event': event,
        'index': int(index),
        'timestamp': int(timestamp),
        'available_at': int(available_at),
        'price': round(float(price), 4),
    }
    if value is not None:
        out['value'] = round(float(value), 4)
    return out


@dataclass
class OrderBlock:
    id: str
    direction: str  # 'bullish' or 'bearish'
    high: float
    low: float
    body_high: float
    body_low: float
    mean_threshold: float
    origin_index: int
    pivot_time: int
    confirmed_index: int
    confirmed_at: int
    available_index: int
    available_at: int
    broken_level: float
    displacement_atr: float
    volume_ratio: float
    strength: float
    freshness: float = 1.0
    touch_count: int = 0
    mitigation_pct: float = 0.0
    status: str = 'fresh'  # 'fresh' | 'tested' | 'mitigated' | 'invalidated'
    first_touch_index: Optional[int] = None
    first_touch_at: Optional[int] = None
    mitigated_index: Optional[int] = None
    mitigated_at: Optional[int] = None
    invalidated_index: Optional[int] = None
    invalidated_at: Optional[int] = None
    end_index: Optional[int] = None
    lifecycle_events: List[Dict[str, Any]] = field(default_factory=list)

    @property
    def name(self) -> str:
        return f'{self.direction}_order_block'

    def to_dict(self, last_index: Optional[int] = None) -> Dict[str, Any]:
        end_i = self.invalidated_index if self.invalidated_index is not None else (
            self.end_index if self.end_index is not None else (last_index if last_index is not None else self.confirmed_index)
        )
        return {
            'id': self.id,
            'name': self.name,
            'direction': self.direction,
            'high': round(float(self.high), 4),
            'low': round(float(self.low), 4),
            'body_high': round(float(self.body_high), 4),
            'body_low': round(float(self.body_low), 4),
            'mean_threshold': round(float(self.mean_threshold), 4),
            'origin_index': int(self.origin_index),
            'pivot_time': int(self.pivot_time),
            'confirmed_index': int(self.confirmed_index),
            'confirmed_at': int(self.confirmed_at),
            'available_index': int(self.available_index),
            'available_at': int(self.available_at),
            'broken_level': round(float(self.broken_level), 4),
            'displacement_atr': round(float(self.displacement_atr), 4),
            'volume_ratio': round(float(self.volume_ratio), 4),
            'strength': round(float(self.strength), 4),
            'freshness': round(float(self.freshness), 4),
            'touch_count': int(self.touch_count),
            'mitigation_pct': round(float(self.mitigation_pct), 4),
            'status': self.status,
            'first_touch_index': int(self.first_touch_index) if self.first_touch_index is not None else None,
            'first_touch_at': int(self.first_touch_at) if self.first_touch_at is not None else None,
            'mitigated_index': int(self.mitigated_index) if self.mitigated_index is not None else None,
            'mitigated_at': int(self.mitigated_at) if self.mitigated_at is not None else None,
            'invalidated_index': int(self.invalidated_index) if self.invalidated_index is not None else None,
            'invalidated_at': int(self.invalidated_at) if self.invalidated_at is not None else None,
            'lifecycle_events': list(self.lifecycle_events),
            'geometry': {
                'kind': 'zone',
                'box': [[int(self.origin_index), round(float(self.high), 4)], [int(end_i), round(float(self.low), 4)]],
                'midline': [
                    [int(self.origin_index), round(float(self.mean_threshold), 4)],
                    [int(end_i), round(float(self.mean_threshold), 4)],
                ],
            },
        }


@dataclass
class FairValueGap:
    id: str
    direction: str  # 'bullish' or 'bearish'
    gap_low: float
    gap_high: float
    open_low: float
    open_high: float
    gap_size: float
    atr_size: float
    origin_index: int
    pivot_time: int
    confirmed_index: int
    confirmed_at: int
    available_index: int
    available_at: int
    fill_pct: float = 0.0
    status: str = 'open'  # 'open' | 'partial' | 'filled' | 'invalidated'
    filled_index: Optional[int] = None
    filled_at: Optional[int] = None
    invalidated_index: Optional[int] = None
    invalidated_at: Optional[int] = None
    end_index: Optional[int] = None
    lifecycle_events: List[Dict[str, Any]] = field(default_factory=list)

    @property
    def name(self) -> str:
        return f'{self.direction}_fvg'

    def to_dict(self, last_index: Optional[int] = None) -> Dict[str, Any]:
        end_i = self.invalidated_index if self.invalidated_index is not None else (
            self.filled_index if self.filled_index is not None else (
                self.end_index if self.end_index is not None else (last_index if last_index is not None else self.confirmed_index)
            )
        )
        return {
            'id': self.id,
            'name': self.name,
            'direction': self.direction,
            'gap_low': round(float(self.gap_low), 4),
            'gap_high': round(float(self.gap_high), 4),
            'open_low': round(float(self.open_low), 4),
            'open_high': round(float(self.open_high), 4),
            'gap_size': round(float(self.gap_size), 4),
            'atr_size': round(float(self.atr_size), 4),
            'fill_pct': round(float(self.fill_pct), 4),
            'status': self.status,
            'origin_index': int(self.origin_index),
            'pivot_time': int(self.pivot_time),
            'confirmed_index': int(self.confirmed_index),
            'confirmed_at': int(self.confirmed_at),
            'available_index': int(self.available_index),
            'available_at': int(self.available_at),
            'filled_index': int(self.filled_index) if self.filled_index is not None else None,
            'filled_at': int(self.filled_at) if self.filled_at is not None else None,
            'invalidated_index': int(self.invalidated_index) if self.invalidated_index is not None else None,
            'invalidated_at': int(self.invalidated_at) if self.invalidated_at is not None else None,
            'lifecycle_events': list(self.lifecycle_events),
            'geometry': {
                'kind': 'zone',
                'box': [[int(self.origin_index), round(float(self.open_high), 4)], [int(end_i), round(float(self.open_low), 4)]],
            },
        }


@dataclass
class LiquiditySweep:
    id: str
    direction: str  # 'bullish' (sell-side sweep) or 'bearish' (buy-side sweep)
    swept_level: float
    swept_swing_index: int
    swept_swing_type: str
    pivot_time: int
    extreme_price: float
    close_price: float
    sweep_depth: float
    sweep_depth_atr: float
    rejection_strength: float
    confirmed_index: int
    confirmed_at: int
    available_index: int
    available_at: int

    @property
    def name(self) -> str:
        return f'{self.direction}_liquidity_sweep'

    def to_dict(self) -> Dict[str, Any]:
        top = max(self.swept_level, self.extreme_price)
        bot = min(self.swept_level, self.extreme_price)
        return {
            'id': self.id,
            'name': self.name,
            'direction': self.direction,
            'swept_level': round(float(self.swept_level), 4),
            'swept_swing_index': int(self.swept_swing_index),
            'swept_swing_type': self.swept_swing_type,
            'pivot_time': int(self.pivot_time),
            'extreme_price': round(float(self.extreme_price), 4),
            'close_price': round(float(self.close_price), 4),
            'sweep_depth': round(float(self.sweep_depth), 4),
            'sweep_depth_atr': round(float(self.sweep_depth_atr), 4),
            'rejection_strength': round(float(self.rejection_strength), 4),
            'confirmed_index': int(self.confirmed_index),
            'confirmed_at': int(self.confirmed_at),
            'available_index': int(self.available_index),
            'available_at': int(self.available_at),
            'geometry': {
                'kind': 'zone',
                'box': [[int(self.swept_swing_index), round(float(top), 4)], [int(self.confirmed_index), round(float(bot), 4)]],
                'midline': [
                    [int(self.swept_swing_index), round(float(self.swept_level), 4)],
                    [int(self.confirmed_index), round(float(self.swept_level), 4)],
                ],
            },
        }


@dataclass
class DealingRange:
    range_low: float
    range_high: float
    equilibrium: float
    premium_zone: Tuple[float, float]
    discount_zone: Tuple[float, float]
    ote_bullish: Tuple[float, float]
    ote_bearish: Tuple[float, float]
    current_price: float
    normalized_position: float
    zone_state: str  # 'premium' | 'discount' | 'equilibrium'
    start_index: int
    end_index: int
    confirmed_index: int
    confirmed_at: int
    available_index: int
    available_at: int

    def to_dict(self) -> Dict[str, Any]:
        return {
            'range_low': round(float(self.range_low), 4),
            'range_high': round(float(self.range_high), 4),
            'equilibrium': round(float(self.equilibrium), 4),
            'premium_zone': [round(float(self.premium_zone[0]), 4), round(float(self.premium_zone[1]), 4)],
            'discount_zone': [round(float(self.discount_zone[0]), 4), round(float(self.discount_zone[1]), 4)],
            'ote_bullish': [round(float(self.ote_bullish[0]), 4), round(float(self.ote_bullish[1]), 4)],
            'ote_bearish': [round(float(self.ote_bearish[0]), 4), round(float(self.ote_bearish[1]), 4)],
            'current_price': round(float(self.current_price), 4),
            'normalized_position': round(float(self.normalized_position), 4),
            'zone_state': self.zone_state,
            'start_index': int(self.start_index),
            'end_index': int(self.end_index),
            'confirmed_index': int(self.confirmed_index),
            'confirmed_at': int(self.confirmed_at),
            'available_index': int(self.available_index),
            'available_at': int(self.available_at),
            'geometry': {
                'kind': 'zone',
                'box': [[int(self.start_index), round(float(self.range_high), 4)], [int(self.end_index), round(float(self.range_low), 4)]],
                'midline': [
                    [int(self.start_index), round(float(self.equilibrium), 4)],
                    [int(self.end_index), round(float(self.equilibrium), 4)],
                ],
            },
        }


@dataclass
class SMCResult:
    order_blocks: List[OrderBlock]
    fair_value_gaps: List[FairValueGap]
    liquidity_sweeps: List[LiquiditySweep]
    dealing_range: Optional[DealingRange] = None
    last_index: int = 0

    def as_of(self, cutoff: int, *, by: str = 'available_at') -> 'SMCResult':
        """Filter SMC detections strictly to items causally available at or before `cutoff`."""
        if by not in ('available_at', 'confirmed_at', 'available_index', 'confirmed_index'):
            raise ValueError(f"Unsupported causal cutoff field: {by!r}")

        def _ok(obj: Any) -> bool:
            return int(getattr(obj, by, 0)) <= cutoff

        obs = [ob for ob in self.order_blocks if _ok(ob)]
        fvgs = [g for g in self.fair_value_gaps if _ok(g)]
        sweeps = [sw for sw in self.liquidity_sweeps if _ok(sw)]
        dr = self.dealing_range if (self.dealing_range is not None and _ok(self.dealing_range)) else None
        return SMCResult(
            order_blocks=obs,
            fair_value_gaps=fvgs,
            liquidity_sweeps=sweeps,
            dealing_range=dr,
            last_index=self.last_index,
        )

    def to_dict(self) -> Dict[str, Any]:
        return {
            'order_blocks': [ob.to_dict(self.last_index) for ob in self.order_blocks],
            'fair_value_gaps': [f.to_dict(self.last_index) for f in self.fair_value_gaps],
            'liquidity_sweeps': [s.to_dict() for s in self.liquidity_sweeps],
            'dealing_range': self.dealing_range.to_dict() if self.dealing_range else None,
        }


class SMCIncremental:
    """
    Causal, O(N) streaming Smart Money Concepts engine.

    Maintains bounded active-zone sets (`max_active_zones`) so 100K+ candle series
    update in linear time while preserving full lifecycle histories.
    """

    def __init__(
        self,
        swing_lookback: int = 5,
        atr_period: int = 14,
        min_displacement_atr: float = 0.8,
        min_fvg_atr: float = 0.0,
        ob_lookback: int = 15,
        max_active_zones: int = 64,
        timeframe: str = '',
    ):
        self.swing_lookback = max(1, int(swing_lookback))
        self.atr_period = max(2, int(atr_period))
        self.min_displacement_atr = float(min_displacement_atr)
        self.min_fvg_atr = float(min_fvg_atr)
        self.ob_lookback = max(2, int(ob_lookback))
        self.max_active_zones = max(4, int(max_active_zones))
        self.timeframe = timeframe
        self._default_step = _parse_timeframe_seconds(timeframe)
        self._min_pos_step: Optional[int] = None

        self._ms = MarketStructureIncremental(swing_lookback=self.swing_lookback, timeframe=timeframe)
        self._opens: List[float] = []
        self._highs: List[float] = []
        self._lows: List[float] = []
        self._closes: List[float] = []
        self._volumes: List[float] = []
        self._timestamps: List[int] = []

        self._tr_win: Deque[float] = deque(maxlen=self.atr_period)
        self._tr_sum: float = 0.0
        self._vol_win: Deque[float] = deque(maxlen=20)
        self._vol_sum: float = 0.0

        self.order_blocks: List[OrderBlock] = []
        self.fair_value_gaps: List[FairValueGap] = []
        self.liquidity_sweeps: List[LiquiditySweep] = []

        self._active_obs: List[OrderBlock] = []
        self._active_fvgs: List[FairValueGap] = []
        self._active_highs: List[SwingPoint] = []
        self._active_lows: List[SwingPoint] = []
        self._latest_high: Optional[SwingPoint] = None
        self._latest_low: Optional[SwingPoint] = None

    @property
    def _step_now(self) -> int:
        return self._min_pos_step if self._min_pos_step is not None else self._default_step

    def _current_atr(self) -> float:
        return self._tr_sum / len(self._tr_win) if self._tr_win else 0.0

    def _current_avg_vol(self) -> float:
        return self._vol_sum / len(self._vol_win) if self._vol_win else 0.0

    def push(self, candle: Union[Candle, Dict[str, Any]]) -> None:
        c = candle if isinstance(candle, Candle) else Candle.from_dict(candle)
        t = len(self._closes)
        ts = int(c.timestamp) if c.timestamp else 0
        op = float(c.open)
        hi = float(c.high)
        lo = float(c.low)
        cl = float(c.close)
        vol = max(0.0, float(c.volume))

        if t >= 1:
            dt = ts - self._timestamps[-1]
            if dt > 0 and (self._min_pos_step is None or dt < self._min_pos_step):
                self._min_pos_step = dt
            prev_c = self._closes[-1]
            tr = max(hi - lo, abs(hi - prev_c), abs(lo - prev_c))
        else:
            tr = hi - lo

        if len(self._tr_win) == self.atr_period:
            self._tr_sum -= self._tr_win[0]
        self._tr_win.append(tr)
        self._tr_sum += tr

        if len(self._vol_win) == 20:
            self._vol_sum -= self._vol_win[0]
        self._vol_win.append(vol)
        self._vol_sum += vol

        self._opens.append(op)
        self._highs.append(hi)
        self._lows.append(lo)
        self._closes.append(cl)
        self._volumes.append(vol)
        self._timestamps.append(ts)

        atr = self._current_atr()
        avg_vol = self._current_avg_vol()
        avail_ts = _available_timestamp(ts, self._step_now)

        # 1. Check liquidity sweeps against swings confirmed STRICTLY before bar t
        self._update_liquidity_sweeps(t, ts, avail_ts, hi, lo, cl, atr)

        # 2. Update active Order Blocks and Fair Value Gaps causally
        self._update_active_order_blocks(t, ts, avail_ts, hi, lo, cl)
        self._update_active_fvgs(t, ts, avail_ts, hi, lo, cl)

        # 3. Advance causal market structure (swings + BOS / CHoCH)
        new_swings, new_events = self._ms.push(c)
        for sw in new_swings:
            if sw.swing_type in ('SH', 'HH', 'LH', 'EH'):
                self._latest_high = sw
                self._active_highs.append(sw)
                if len(self._active_highs) > self.max_active_zones:
                    self._active_highs.pop(0)
            else:
                self._latest_low = sw
                self._active_lows.append(sw)
                if len(self._active_lows) > self.max_active_zones:
                    self._active_lows.pop(0)

        # 4. Confirm new Order Blocks on BOS / CHoCH displacement breaks
        for ev in new_events:
            self._maybe_add_order_block(ev.direction, ev.level, ev.swing_index, t, ts, avail_ts, atr, avg_vol)

        # 5. Confirm new 3-bar Fair Value Gaps at bar t
        if t >= 2:
            self._maybe_add_fvg(t, ts, avail_ts, atr)

    def _update_liquidity_sweeps(
        self,
        t: int,
        ts: int,
        avail_ts: int,
        hi: float,
        lo: float,
        cl: float,
        atr: float,
    ) -> None:
        bar_range = max(hi - lo, 1e-9)
        atr_safe = max(atr, 1e-9)

        if self._active_lows:
            kept_lows: List[SwingPoint] = []
            for sw in self._active_lows:
                if cl < sw.price:
                    # Broken decisively — no longer an unswept sell-side pool
                    continue
                if lo < sw.price and cl > sw.price:
                    depth = sw.price - lo
                    wick_share = _clamp01((cl - lo) / bar_range)
                    reclaim_share = _clamp01((cl - sw.price) / max(bar_range * 0.5, 1e-9))
                    rejection = _clamp01(0.65 * wick_share + 0.35 * reclaim_share)
                    self.liquidity_sweeps.append(LiquiditySweep(
                        id=f'sweep_bull_{sw.index}_{t}',
                        direction='bullish',
                        swept_level=sw.price,
                        swept_swing_index=sw.index,
                        swept_swing_type=sw.swing_type,
                        pivot_time=int(sw.timestamp),
                        extreme_price=lo,
                        close_price=cl,
                        sweep_depth=depth,
                        sweep_depth_atr=depth / atr_safe,
                        rejection_strength=rejection,
                        confirmed_index=t,
                        confirmed_at=ts,
                        available_index=t + 1,
                        available_at=avail_ts,
                    ))
                    continue
                kept_lows.append(sw)
            self._active_lows = kept_lows

        if self._active_highs:
            kept_highs: List[SwingPoint] = []
            for sw in self._active_highs:
                if cl > sw.price:
                    continue
                if hi > sw.price and cl < sw.price:
                    depth = hi - sw.price
                    wick_share = _clamp01((hi - cl) / bar_range)
                    reclaim_share = _clamp01((sw.price - cl) / max(bar_range * 0.5, 1e-9))
                    rejection = _clamp01(0.65 * wick_share + 0.35 * reclaim_share)
                    self.liquidity_sweeps.append(LiquiditySweep(
                        id=f'sweep_bear_{sw.index}_{t}',
                        direction='bearish',
                        swept_level=sw.price,
                        swept_swing_index=sw.index,
                        swept_swing_type=sw.swing_type,
                        pivot_time=int(sw.timestamp),
                        extreme_price=hi,
                        close_price=cl,
                        sweep_depth=depth,
                        sweep_depth_atr=depth / atr_safe,
                        rejection_strength=rejection,
                        confirmed_index=t,
                        confirmed_at=ts,
                        available_index=t + 1,
                        available_at=avail_ts,
                    ))
                    continue
                kept_highs.append(sw)
            self._active_highs = kept_highs

    def _update_active_order_blocks(self, t: int, ts: int, avail_ts: int, hi: float, lo: float, cl: float) -> None:
        if not self._active_obs:
            return
        kept: List[OrderBlock] = []
        for ob in self._active_obs:
            height = max(ob.high - ob.low, 1e-9)
            if ob.direction == 'bullish':
                if cl < ob.low:
                    ob.status = 'invalidated'
                    ob.mitigation_pct = 1.0
                    ob.freshness = 0.0
                    ob.invalidated_index = t
                    ob.invalidated_at = ts
                    ob.end_index = t
                    ob.lifecycle_events.append(_event_dict('invalidated', t, ts, avail_ts, cl, 1.0))
                    continue
                if lo <= ob.high:
                    depth = _clamp01((ob.high - lo) / height)
                    ob.touch_count += 1
                    if ob.first_touch_index is None:
                        ob.first_touch_index = t
                        ob.first_touch_at = ts
                    if depth > ob.mitigation_pct:
                        ob.mitigation_pct = depth
                    ob.freshness = _clamp01(1.0 - max(ob.mitigation_pct, min(0.95, ob.touch_count * 0.15)))
                    if ob.mitigation_pct >= 0.5 and ob.mitigated_index is None:
                        ob.status = 'mitigated'
                        ob.mitigated_index = t
                        ob.mitigated_at = ts
                        ob.lifecycle_events.append(_event_dict('mitigated', t, ts, avail_ts, lo, ob.mitigation_pct))
                    elif ob.status == 'fresh':
                        ob.status = 'tested'
                        ob.lifecycle_events.append(_event_dict('tested', t, ts, avail_ts, lo, ob.mitigation_pct))
            else:
                if cl > ob.high:
                    ob.status = 'invalidated'
                    ob.mitigation_pct = 1.0
                    ob.freshness = 0.0
                    ob.invalidated_index = t
                    ob.invalidated_at = ts
                    ob.end_index = t
                    ob.lifecycle_events.append(_event_dict('invalidated', t, ts, avail_ts, cl, 1.0))
                    continue
                if hi >= ob.low:
                    depth = _clamp01((hi - ob.low) / height)
                    ob.touch_count += 1
                    if ob.first_touch_index is None:
                        ob.first_touch_index = t
                        ob.first_touch_at = ts
                    if depth > ob.mitigation_pct:
                        ob.mitigation_pct = depth
                    ob.freshness = _clamp01(1.0 - max(ob.mitigation_pct, min(0.95, ob.touch_count * 0.15)))
                    if ob.mitigation_pct >= 0.5 and ob.mitigated_index is None:
                        ob.status = 'mitigated'
                        ob.mitigated_index = t
                        ob.mitigated_at = ts
                        ob.lifecycle_events.append(_event_dict('mitigated', t, ts, avail_ts, hi, ob.mitigation_pct))
                    elif ob.status == 'fresh':
                        ob.status = 'tested'
                        ob.lifecycle_events.append(_event_dict('tested', t, ts, avail_ts, hi, ob.mitigation_pct))
            ob.end_index = t
            kept.append(ob)
        self._active_obs = kept

    def _update_active_fvgs(self, t: int, ts: int, avail_ts: int, hi: float, lo: float, cl: float) -> None:
        if not self._active_fvgs:
            return
        kept: List[FairValueGap] = []
        for g in self._active_fvgs:
            size = max(g.gap_size, 1e-9)
            if g.direction == 'bullish':
                if cl < g.gap_low:
                    g.fill_pct = 1.0
                    g.open_high = g.gap_low
                    g.open_low = g.gap_low
                    g.status = 'invalidated'
                    g.invalidated_index = t
                    g.invalidated_at = ts
                    g.end_index = t
                    g.lifecycle_events.append(_event_dict('invalidated', t, ts, avail_ts, cl, 1.0))
                    continue
                if lo < g.open_high:
                    g.open_high = max(g.gap_low, lo)
                    new_fill = _clamp01((g.gap_high - g.open_high) / size)
                    if new_fill > g.fill_pct:
                        g.fill_pct = new_fill
                    if g.fill_pct >= 0.9999 or g.open_high <= g.gap_low:
                        g.fill_pct = 1.0
                        g.status = 'filled'
                        g.filled_index = t
                        g.filled_at = ts
                        g.end_index = t
                        g.lifecycle_events.append(_event_dict('filled', t, ts, avail_ts, lo, 1.0))
                        continue
                    if g.status == 'open':
                        g.status = 'partial'
                        g.lifecycle_events.append(_event_dict('partial_fill', t, ts, avail_ts, lo, g.fill_pct))
            else:
                if cl > g.gap_high:
                    g.fill_pct = 1.0
                    g.open_low = g.gap_high
                    g.open_high = g.gap_high
                    g.status = 'invalidated'
                    g.invalidated_index = t
                    g.invalidated_at = ts
                    g.end_index = t
                    g.lifecycle_events.append(_event_dict('invalidated', t, ts, avail_ts, cl, 1.0))
                    continue
                if hi > g.open_low:
                    g.open_low = min(g.gap_high, hi)
                    new_fill = _clamp01((g.open_low - g.gap_low) / size)
                    if new_fill > g.fill_pct:
                        g.fill_pct = new_fill
                    if g.fill_pct >= 0.9999 or g.open_low >= g.gap_high:
                        g.fill_pct = 1.0
                        g.status = 'filled'
                        g.filled_index = t
                        g.filled_at = ts
                        g.end_index = t
                        g.lifecycle_events.append(_event_dict('filled', t, ts, avail_ts, hi, 1.0))
                        continue
                    if g.status == 'open':
                        g.status = 'partial'
                        g.lifecycle_events.append(_event_dict('partial_fill', t, ts, avail_ts, hi, g.fill_pct))
            g.end_index = t
            kept.append(g)
        self._active_fvgs = kept

    def _maybe_add_order_block(
        self,
        direction: str,
        broken_level: float,
        swing_index: int,
        t: int,
        ts: int,
        avail_ts: int,
        atr: float,
        avg_vol: float,
    ) -> None:
        if t < 2:
            return
        start = max(0, min(swing_index, t - 1), t - self.ob_lookback)
        if direction == 'bullish':
            ob_idx = None
            for k in range(t - 1, start - 1, -1):
                if self._closes[k] < self._opens[k]:
                    ob_idx = k
                    break
            if ob_idx is None:
                ob_idx = min(range(start, t), key=lambda k: self._lows[k])
            disp = self._closes[t] - self._lows[ob_idx]
        else:
            ob_idx = None
            for k in range(t - 1, start - 1, -1):
                if self._closes[k] > self._opens[k]:
                    ob_idx = k
                    break
            if ob_idx is None:
                ob_idx = max(range(start, t), key=lambda k: self._highs[k])
            disp = self._highs[ob_idx] - self._closes[t]

        atr_safe = max(atr, 1e-9)
        disp_atr = disp / atr_safe
        if disp_atr < self.min_displacement_atr:
            return

        ob_hi = self._highs[ob_idx]
        ob_lo = self._lows[ob_idx]
        body_hi = max(self._opens[ob_idx], self._closes[ob_idx])
        body_lo = min(self._opens[ob_idx], self._closes[ob_idx])
        vol_ratio = (self._volumes[ob_idx] / avg_vol) if avg_vol > 0 else 1.0
        strength = _clamp01(0.55 * _clamp01(disp_atr / 3.0) + 0.25 * _clamp01(vol_ratio / 2.5) + 0.20 * _clamp01((body_hi - body_lo) / max(ob_hi - ob_lo, 1e-9)))

        ob = OrderBlock(
            id=f'ob_{direction}_{ob_idx}_{t}',
            direction=direction,
            high=ob_hi,
            low=ob_lo,
            body_high=body_hi,
            body_low=body_lo,
            mean_threshold=(ob_hi + ob_lo) * 0.5,
            origin_index=ob_idx,
            pivot_time=self._timestamps[ob_idx],
            confirmed_index=t,
            confirmed_at=ts,
            available_index=t + 1,
            available_at=avail_ts,
            broken_level=broken_level,
            displacement_atr=disp_atr,
            volume_ratio=vol_ratio,
            strength=strength,
            end_index=t,
            lifecycle_events=[_event_dict('confirmed', t, ts, avail_ts, self._closes[t], strength)],
        )
        self.order_blocks.append(ob)
        self._active_obs.append(ob)
        if len(self._active_obs) > self.max_active_zones:
            self._active_obs.pop(0)

    def _maybe_add_fvg(self, t: int, ts: int, avail_ts: int, atr: float) -> None:
        atr_safe = max(atr, 1e-9)
        hi0 = self._highs[t - 2]
        lo0 = self._lows[t - 2]
        hi2 = self._highs[t]
        lo2 = self._lows[t]

        direction: Optional[str] = None
        gap_lo = 0.0
        gap_hi = 0.0
        if lo2 > hi0:
            direction = 'bullish'
            gap_lo = hi0
            gap_hi = lo2
        elif hi2 < lo0:
            direction = 'bearish'
            gap_lo = hi2
            gap_hi = lo0

        if direction is None:
            return
        size = gap_hi - gap_lo
        atr_size = size / atr_safe
        if size <= 0 or atr_size < self.min_fvg_atr:
            return

        fvg = FairValueGap(
            id=f'fvg_{direction}_{t - 2}_{t}',
            direction=direction,
            gap_low=gap_lo,
            gap_high=gap_hi,
            open_low=gap_lo,
            open_high=gap_hi,
            gap_size=size,
            atr_size=atr_size,
            origin_index=t - 2,
            pivot_time=self._timestamps[t - 1],
            confirmed_index=t,
            confirmed_at=ts,
            available_index=t + 1,
            available_at=avail_ts,
            end_index=t,
            lifecycle_events=[_event_dict('confirmed', t, ts, avail_ts, (gap_lo + gap_hi) * 0.5, atr_size)],
        )
        self.fair_value_gaps.append(fvg)
        self._active_fvgs.append(fvg)
        if len(self._active_fvgs) > self.max_active_zones:
            self._active_fvgs.pop(0)

    def extend(self, candles: Iterable[Union[Candle, Dict[str, Any]]]) -> None:
        for candle in candles:
            self.push(candle)

    def result(self) -> SMCResult:
        n = len(self._closes)
        last_idx = max(0, n - 1)
        dr: Optional[DealingRange] = None
        if n > 0 and self._latest_high is not None and self._latest_low is not None:
            r_hi = self._latest_high.price
            r_lo = self._latest_low.price
            if r_hi > r_lo:
                eq = (r_hi + r_lo) * 0.5
                span = r_hi - r_lo
                cl = self._closes[-1]
                pos = (cl - r_lo) / span
                state = 'equilibrium' if abs(pos - 0.5) <= 0.02 else ('premium' if pos > 0.5 else 'discount')
                conf_idx = max(self._latest_high.confirmed_index or 0, self._latest_low.confirmed_index or 0)
                conf_at = max(self._latest_high.confirmed_at or 0, self._latest_low.confirmed_at or 0)
                avail_idx = max(self._latest_high.available_index or 0, self._latest_low.available_index or 0)
                avail_at = max(self._latest_high.available_at or 0, self._latest_low.available_at or 0)
                dr = DealingRange(
                    range_low=r_lo,
                    range_high=r_hi,
                    equilibrium=eq,
                    premium_zone=(eq, r_hi),
                    discount_zone=(r_lo, eq),
                    ote_bullish=(r_lo + span * 0.214, r_lo + span * 0.382),
                    ote_bearish=(r_lo + span * 0.618, r_lo + span * 0.786),
                    current_price=cl,
                    normalized_position=pos,
                    zone_state=state,
                    start_index=min(self._latest_high.index, self._latest_low.index),
                    end_index=last_idx,
                    confirmed_index=conf_idx,
                    confirmed_at=conf_at,
                    available_index=avail_idx,
                    available_at=avail_at,
                )
        return SMCResult(
            order_blocks=list(self.order_blocks),
            fair_value_gaps=list(self.fair_value_gaps),
            liquidity_sweeps=list(self.liquidity_sweeps),
            dealing_range=dr,
            last_index=last_idx,
        )


class SMCDetector:
    """Batch wrapper over the causal SMCIncremental engine."""

    def __init__(
        self,
        swing_lookback: int = 5,
        atr_period: int = 14,
        min_displacement_atr: float = 0.8,
        min_fvg_atr: float = 0.0,
        ob_lookback: int = 15,
        max_active_zones: int = 64,
    ):
        self.swing_lookback = swing_lookback
        self.atr_period = atr_period
        self.min_displacement_atr = min_displacement_atr
        self.min_fvg_atr = min_fvg_atr
        self.ob_lookback = ob_lookback
        self.max_active_zones = max_active_zones

    def analyze(self, candle_data: CandleData) -> SMCResult:
        inc = SMCIncremental(
            swing_lookback=self.swing_lookback,
            atr_period=self.atr_period,
            min_displacement_atr=self.min_displacement_atr,
            min_fvg_atr=self.min_fvg_atr,
            ob_lookback=self.ob_lookback,
            max_active_zones=self.max_active_zones,
            timeframe=candle_data.timeframe,
        )
        inc.extend(candle_data.candles)
        return inc.result()

