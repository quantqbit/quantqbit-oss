from dataclasses import dataclass, field
from enum import Enum
from typing import Any, Dict, Iterable, List, Optional, Tuple, Union

import numpy as np

from .candle import Candle, CandleData

_TIMEFRAME_SECONDS = {
    '1s': 1, '5s': 5, '10s': 10, '15s': 15, '30s': 30,
    '1m': 60, '1min': 60, '2m': 120, '3m': 180, '5m': 300, '5min': 300,
    '10m': 600, '15m': 900, '15min': 900, '30m': 1800, '30min': 1800,
    '1h': 3600, '1hour': 3600, '60m': 3600, '2h': 7200, '4h': 14400,
    '1d': 86400, '1day': 86400, 'd': 86400,
    '1w': 604800, '1week': 604800, 'w': 604800,
}


def _parse_timeframe_seconds(timeframe: str) -> int:
    tf = (timeframe or '').strip().lower()
    if tf in _TIMEFRAME_SECONDS:
        return _TIMEFRAME_SECONDS[tf]
    return 0


def _causal_bar_step(timestamps: np.ndarray, upto_idx: int, default_step: int = 0) -> int:
    """Smallest positive timestamp delta in timestamps[:upto_idx + 1] (never reads future bars)."""
    if upto_idx < 1 or len(timestamps) <= 1:
        return int(default_step)
    end = min(upto_idx + 1, len(timestamps))
    diffs = np.diff(timestamps[:end])
    pos = diffs[diffs > 0]
    if len(pos) == 0:
        return int(default_step)
    return int(np.min(pos))


def _available_timestamp(confirmed_at: int, step_at_confirm: int) -> int:
    if confirmed_at <= 0:
        return 0
    return int(confirmed_at + max(0, step_at_confirm))


class TrendType(Enum):
    UPTREND = 'uptrend'
    DOWNTREND = 'downtrend'
    RANGING = 'ranging'


class StructureBreak(Enum):
    BOS = 'break_of_structure'
    CHOCH = 'change_of_character'


@dataclass
class SwingPoint:
    index: int
    price: float
    swing_type: str  # HH, LH, EH, SH, HL, LL, EL, SL
    timestamp: int = 0
    body_price: Optional[float] = None  # Candle body start (body_top for high, body_bottom for low)
    pivot_index: Optional[int] = None
    pivot_time: Optional[int] = None
    confirmed_index: Optional[int] = None
    confirmed_at: Optional[int] = None
    available_index: Optional[int] = None
    available_at: Optional[int] = None

    def __post_init__(self) -> None:
        if self.pivot_index is None:
            self.pivot_index = int(self.index)
        if self.pivot_time is None:
            self.pivot_time = int(self.timestamp) if self.timestamp else 0
        if self.confirmed_index is None:
            self.confirmed_index = int(self.index)
        if self.confirmed_at is None:
            self.confirmed_at = int(self.timestamp) if self.timestamp else 0
        if self.available_index is None:
            self.available_index = int(self.confirmed_index) + 1
        if self.available_at is None:
            self.available_at = int(self.confirmed_at)

    def to_dict(self) -> Dict[str, Any]:
        return {
            'index': int(self.index),
            'price': round(float(self.price), 2),
            'body_price': round(float(self.body_price), 2) if self.body_price is not None else round(float(self.price), 2),
            'type': self.swing_type,
            'timestamp': int(self.timestamp) if self.timestamp else 0,
            'pivot_index': int(self.pivot_index if self.pivot_index is not None else self.index),
            'pivot_time': int(self.pivot_time if self.pivot_time is not None else (self.timestamp or 0)),
            'confirmed_index': int(self.confirmed_index if self.confirmed_index is not None else self.index),
            'confirmed_at': int(self.confirmed_at if self.confirmed_at is not None else (self.timestamp or 0)),
            'available_index': int(self.available_index if self.available_index is not None else self.index + 1),
            'available_at': int(self.available_at if self.available_at is not None else (self.timestamp or 0)),
        }


@dataclass
class StructureEvent:
    event_type: StructureBreak  # BOS or CHOCH
    direction: str              # 'bullish' or 'bearish'
    index: int
    timestamp: int
    level: float
    break_price: float
    swing_index: int
    pivot_index: Optional[int] = None
    pivot_time: Optional[int] = None
    confirmed_index: Optional[int] = None
    confirmed_at: Optional[int] = None
    available_index: Optional[int] = None
    available_at: Optional[int] = None

    def __post_init__(self) -> None:
        if self.pivot_index is None:
            self.pivot_index = int(self.swing_index)
        if self.pivot_time is None:
            self.pivot_time = 0
        if self.confirmed_index is None:
            self.confirmed_index = int(self.index)
        if self.confirmed_at is None:
            self.confirmed_at = int(self.timestamp) if self.timestamp else 0
        if self.available_index is None:
            self.available_index = int(self.confirmed_index) + 1
        if self.available_at is None:
            self.available_at = int(self.confirmed_at)

    def to_dict(self) -> Dict[str, Any]:
        rounded_level = round(float(self.level), 2)
        return {
            'event_type': 'BOS' if self.event_type == StructureBreak.BOS else 'CHoCH',
            'type': self.event_type.value,
            'direction': self.direction,
            'index': int(self.index),
            'timestamp': int(self.timestamp) if self.timestamp else 0,
            'level': rounded_level,
            'broken_level': rounded_level,
            'break_price': round(float(self.break_price), 2),
            'swing_index': int(self.swing_index),
            'pivot_index': int(self.pivot_index if self.pivot_index is not None else self.swing_index),
            'pivot_time': int(self.pivot_time if self.pivot_time is not None else 0),
            'confirmed_index': int(self.confirmed_index if self.confirmed_index is not None else self.index),
            'confirmed_at': int(self.confirmed_at if self.confirmed_at is not None else (self.timestamp or 0)),
            'available_index': int(self.available_index if self.available_index is not None else self.index + 1),
            'available_at': int(self.available_at if self.available_at is not None else (self.timestamp or 0)),
        }


@dataclass
class TrendLine:
    id: str
    direction: str              # 'support' (ascending/uptrend) or 'resistance' (descending/downtrend)
    start_index: int
    start_timestamp: int
    start_price: float
    end_index: int
    end_timestamp: int
    end_price: float
    slope: float                # price change per bar
    touches: int
    touch_indices: List[int] = field(default_factory=list)
    status: str = 'active'      # 'active' or 'broken'
    break_index: Optional[int] = None
    break_timestamp: Optional[int] = None
    break_price: Optional[float] = None
    strength: float = 0.0       # 0-100 quality score
    confirmed_index: Optional[int] = None
    confirmed_at: Optional[int] = None
    available_index: Optional[int] = None
    available_at: Optional[int] = None
    break_available_at: Optional[int] = None
    touch_timestamps: List[int] = field(default_factory=list)

    def __post_init__(self) -> None:
        if self.confirmed_index is None:
            self.confirmed_index = int(self.end_index)
        if self.confirmed_at is None:
            self.confirmed_at = int(self.end_timestamp) if self.end_timestamp else 0
        if self.available_index is None:
            self.available_index = int(self.confirmed_index) + 1
        if self.available_at is None:
            self.available_at = int(self.confirmed_at)

    def to_dict(self) -> Dict[str, Any]:
        return {
            'id': self.id,
            'direction': self.direction,
            'start_index': int(self.start_index),
            'start_timestamp': int(self.start_timestamp) if self.start_timestamp else 0,
            'start_price': round(float(self.start_price), 2),
            'end_index': int(self.end_index),
            'end_timestamp': int(self.end_timestamp) if self.end_timestamp else 0,
            'end_price': round(float(self.end_price), 2),
            'slope': round(float(self.slope), 6),
            'touches': int(self.touches),
            'touch_indices': [int(i) for i in self.touch_indices],
            'status': self.status,
            'break_index': int(self.break_index) if self.break_index is not None else None,
            'break_timestamp': int(self.break_timestamp) if self.break_timestamp is not None else None,
            'break_price': round(float(self.break_price), 2) if self.break_price is not None else None,
            'strength': round(float(self.strength), 1),
            'confirmed_index': int(self.confirmed_index if self.confirmed_index is not None else self.end_index),
            'confirmed_at': int(self.confirmed_at if self.confirmed_at is not None else (self.end_timestamp or 0)),
            'available_index': int(self.available_index if self.available_index is not None else self.end_index + 1),
            'available_at': int(self.available_at if self.available_at is not None else (self.end_timestamp or 0)),
            'break_available_at': int(self.break_available_at) if self.break_available_at is not None else None,
        }


def _determine_trend_from_swings(
    swing_highs: List[SwingPoint],
    swing_lows: List[SwingPoint],
) -> TrendType:
    # Exclude initial neutral reference points ('SH' / 'SL')
    labeled_highs = [sh for sh in swing_highs if sh.swing_type in ('HH', 'LH')]
    labeled_lows = [sl for sl in swing_lows if sl.swing_type in ('HL', 'LL')]
    if not labeled_highs or not labeled_lows:
        return TrendType.RANGING

    recent_h = labeled_highs[-3:]
    recent_l = labeled_lows[-3:]

    hh = sum(1 for sh in recent_h if sh.swing_type == 'HH')
    hl = sum(1 for sl in recent_l if sl.swing_type == 'HL')
    lh = sum(1 for sh in recent_h if sh.swing_type == 'LH')
    ll = sum(1 for sl in recent_l if sl.swing_type == 'LL')

    if hh >= 1 and hl >= 1 and (hh + hl) > (lh + ll):
        return TrendType.UPTREND
    if lh >= 1 and ll >= 1 and (lh + ll) > (hh + hl):
        return TrendType.DOWNTREND
    return TrendType.RANGING


@dataclass
class StructureResult:
    trend: TrendType
    swing_highs: List[SwingPoint]
    swing_lows: List[SwingPoint]
    structure_break: Optional[StructureBreak] = None
    break_level: Optional[float] = None
    break_direction: Optional[str] = None
    structure_events: List[StructureEvent] = field(default_factory=list)
    trendlines: List[TrendLine] = field(default_factory=list)

    def as_of(self, cutoff: int, *, by: str = 'available_at') -> 'StructureResult':
        """
        Return a causal historical view containing only swings, structure events,
        and trendlines whose causal gate field (`by`) is <= `cutoff`.

        Supported `by` values:
        - 'available_at' (default): timestamp of the next bar open after confirmation.
        - 'confirmed_at': timestamp of the confirmation bar close.
        - 'available_index': bar index immediately after confirmation.
        - 'confirmed_index': bar index of the confirmation bar close.
        """
        if by not in ('available_at', 'confirmed_at', 'available_index', 'confirmed_index'):
            raise ValueError(f"Unsupported causal cutoff field: {by!r}")

        def _val(obj: Any) -> int:
            v = getattr(obj, by, None)
            return int(v) if v is not None else 0

        sh = [s for s in self.swing_highs if _val(s) <= cutoff]
        sl = [s for s in self.swing_lows if _val(s) <= cutoff]
        evs = [e for e in self.structure_events if _val(e) <= cutoff]

        tls: List[TrendLine] = []
        for tl in self.trendlines:
            if _val(tl) > cutoff:
                continue
            is_broken_by_cutoff = False
            if tl.status == 'broken' and tl.break_index is not None:
                if by == 'confirmed_index':
                    is_broken_by_cutoff = tl.break_index <= cutoff
                elif by == 'available_index':
                    is_broken_by_cutoff = (tl.break_index + 1) <= cutoff
                elif by == 'confirmed_at':
                    is_broken_by_cutoff = (tl.break_timestamp or 0) <= cutoff
                else:
                    brk_av = tl.break_available_at if tl.break_available_at is not None else (tl.break_timestamp or 0)
                    is_broken_by_cutoff = brk_av <= cutoff

            if tl.touch_timestamps and len(tl.touch_timestamps) == len(tl.touch_indices):
                kept_indices = []
                kept_times = []
                for idx, ts in zip(tl.touch_indices, tl.touch_timestamps):
                    if by == 'confirmed_index':
                        keep = idx <= cutoff
                    elif by == 'available_index':
                        keep = (idx + 1) <= cutoff
                    elif by == 'confirmed_at':
                        keep = ts <= cutoff
                    else:
                        keep = ts < cutoff if ts > 0 else idx < cutoff
                    if keep or idx <= tl.confirmed_index:
                        kept_indices.append(idx)
                        kept_times.append(ts)
            else:
                kept_indices = list(tl.touch_indices)
                kept_times = list(tl.touch_timestamps)

            if by == 'confirmed_index':
                clamped_end = min(tl.end_index, int(cutoff))
            elif by == 'available_index':
                clamped_end = min(tl.end_index, max(tl.start_index, int(cutoff) - 1))
            else:
                clamped_end = tl.end_index
            clamped_end_price = (
                float(tl.start_price + tl.slope * (clamped_end - tl.start_index))
                if clamped_end != tl.end_index
                else tl.end_price
            )

            tls.append(TrendLine(
                id=tl.id,
                direction=tl.direction,
                start_index=tl.start_index,
                start_timestamp=tl.start_timestamp,
                start_price=tl.start_price,
                end_index=clamped_end,
                end_timestamp=tl.end_timestamp if clamped_end == tl.end_index else (
                    kept_times[-1] if kept_times else tl.start_timestamp
                ),
                end_price=clamped_end_price,
                slope=tl.slope,
                touches=len(kept_indices),
                touch_indices=kept_indices,
                status='broken' if is_broken_by_cutoff else 'active',
                break_index=tl.break_index if is_broken_by_cutoff else None,
                break_timestamp=tl.break_timestamp if is_broken_by_cutoff else None,
                break_price=tl.break_price if is_broken_by_cutoff else None,
                strength=tl.strength,
                confirmed_index=tl.confirmed_index,
                confirmed_at=tl.confirmed_at,
                available_index=tl.available_index,
                available_at=tl.available_at,
                break_available_at=tl.break_available_at if is_broken_by_cutoff else None,
                touch_timestamps=kept_times,
            ))

        if evs:
            trend = TrendType.UPTREND if evs[-1].direction == 'bullish' else TrendType.DOWNTREND
            latest_break: Optional[StructureBreak] = evs[-1].event_type
            latest_level: Optional[float] = evs[-1].level
            latest_dir: Optional[str] = evs[-1].direction
        else:
            trend = _determine_trend_from_swings(sh, sl)
            latest_break = None
            latest_level = None
            latest_dir = None

        return StructureResult(
            trend=trend,
            swing_highs=sh,
            swing_lows=sl,
            structure_break=latest_break,
            break_level=latest_level,
            break_direction=latest_dir,
            structure_events=evs,
            trendlines=tls,
        )

    def to_dict(self) -> Dict[str, Any]:
        return {
            'trend': self.trend.value,
            'swing_highs': [sh.to_dict() for sh in self.swing_highs],
            'swing_lows': [sl.to_dict() for sl in self.swing_lows],
            'structure_break': self.structure_break.value if self.structure_break else None,
            'break_level': round(float(self.break_level), 2) if self.break_level is not None else None,
            'break_direction': self.break_direction,
            'structure_events': [ev.to_dict() for ev in self.structure_events],
            'trendlines': [tl.to_dict() for tl in self.trendlines],
        }


@dataclass
class SupplyDemandZone:
    zone_type: str
    pattern: str
    high: float
    low: float
    start_index: int
    end_index: int
    strength: float = 1.0
    tested: bool = False
    pivot_time: int = 0
    confirmed_index: Optional[int] = None
    confirmed_at: int = 0
    available_index: Optional[int] = None
    available_at: int = 0
    first_test_index: Optional[int] = None
    first_test_at: Optional[int] = None

    def __post_init__(self) -> None:
        if self.confirmed_index is None:
            self.confirmed_index = int(self.end_index)
        if self.available_index is None:
            self.available_index = int(self.confirmed_index) + 1
        if self.available_at == 0 and self.confirmed_at > 0:
            self.available_at = int(self.confirmed_at)

    def to_dict(self) -> Dict[str, Any]:
        return {
            'type': self.zone_type,
            'pattern': self.pattern,
            'high': round(float(self.high), 2),
            'low': round(float(self.low), 2),
            'start_index': int(self.start_index),
            'end_index': int(self.end_index),
            'strength': round(float(self.strength), 4),
            'tested': self.tested,
            'pivot_time': int(self.pivot_time) if self.pivot_time else 0,
            'confirmed_index': int(self.confirmed_index if self.confirmed_index is not None else self.end_index),
            'confirmed_at': int(self.confirmed_at) if self.confirmed_at else 0,
            'available_index': int(self.available_index if self.available_index is not None else self.end_index + 1),
            'available_at': int(self.available_at) if self.available_at else 0,
            'first_test_index': int(self.first_test_index) if self.first_test_index is not None else None,
            'first_test_at': int(self.first_test_at) if self.first_test_at is not None else None,
        }


class MarketStructureIncremental:
    """
    Chronological, strictly causal (non-repainting) market structure tracker.

    Once a swing high/low confirms at bar `p + swing_lookback`, it is appended
    immutably and is never deleted or replaced by a more extreme later swing.
    Close-confirmed BOS and CHoCH events are emitted on the breakout bar close
    and carry distinct `pivot_time`, `confirmed_at` and `available_at` timestamps.
    """

    def __init__(
        self,
        swing_lookback: int = 5,
        equal_tolerance: float = 0.0005,
        timeframe: str = '',
    ):
        self.swing_lookback = max(1, int(swing_lookback))
        self.equal_tolerance = float(equal_tolerance)
        self.timeframe = timeframe
        self._default_step = _parse_timeframe_seconds(timeframe)
        self._min_pos_step: Optional[int] = None

        self._opens: List[float] = []
        self._highs: List[float] = []
        self._lows: List[float] = []
        self._closes: List[float] = []
        self._volumes: List[float] = []
        self._timestamps: List[int] = []

        self.swing_highs: List[SwingPoint] = []
        self.swing_lows: List[SwingPoint] = []
        self.structure_events: List[StructureEvent] = []
        self.active_high: Optional[SwingPoint] = None
        self.active_low: Optional[SwingPoint] = None
        self._high_broken: bool = False
        self._low_broken: bool = False
        self._break_trend: TrendType = TrendType.RANGING

    def __len__(self) -> int:
        return len(self._closes)

    @property
    def _step_now(self) -> int:
        return self._min_pos_step if self._min_pos_step is not None else self._default_step

    def push(self, candle: Union[Candle, Dict[str, Any]]) -> Tuple[List[SwingPoint], List[StructureEvent]]:
        """Process one closed candle causally and return newly confirmed swings and events."""
        c = candle if isinstance(candle, Candle) else Candle.from_dict(candle)
        t = len(self._closes)
        ts = int(c.timestamp) if c.timestamp else 0
        op = float(c.open)
        hi = float(c.high)
        lo = float(c.low)
        cl = float(c.close)
        vol = float(c.volume)

        if t >= 1:
            dt = ts - self._timestamps[-1]
            if dt > 0 and (self._min_pos_step is None or dt < self._min_pos_step):
                self._min_pos_step = dt

        self._opens.append(op)
        self._highs.append(hi)
        self._lows.append(lo)
        self._closes.append(cl)
        self._volumes.append(vol)
        self._timestamps.append(ts)

        new_swings: List[SwingPoint] = []
        new_events: List[StructureEvent] = []

        lb = self.swing_lookback
        p = t - lb
        if p >= lb:
            highs = self._highs
            lows = self._lows
            win_start = p - lb
            win_end = t + 1

            p_hi = highs[p]
            p_lo = lows[p]
            max_hi = max(highs[win_start:win_end])
            min_hi = min(highs[win_start:win_end])
            min_lo = min(lows[win_start:win_end])
            max_lo = max(lows[win_start:win_end])

            is_high = p_hi == max_hi and p_hi > min_hi and (p == lb or p_hi > highs[p - 1])
            is_low = p_lo == min_lo and p_lo < max_lo and (p == lb or p_lo < lows[p - 1])

            if is_high or is_low:
                sides: List[str] = []
                if is_high and is_low:
                    # On an outside bar, record high first for bearish close, low first for bullish close
                    sides = ['H', 'L'] if self._closes[p] < self._opens[p] else ['L', 'H']
                elif is_high:
                    sides = ['H']
                else:
                    sides = ['L']

                p_ts = self._timestamps[p]
                avail_ts = _available_timestamp(ts, self._step_now)
                for side in sides:
                    if side == 'H':
                        body_top = max(self._opens[p], self._closes[p])
                        if not self.swing_highs:
                            stype = 'SH'
                        else:
                            prev_p = self.swing_highs[-1].price
                            if abs(p_hi - prev_p) / max(abs(prev_p), 1e-6) <= self.equal_tolerance:
                                stype = 'EH'
                            elif p_hi > prev_p:
                                stype = 'HH'
                            else:
                                stype = 'LH'
                        sh = SwingPoint(
                            index=p,
                            price=p_hi,
                            body_price=body_top,
                            swing_type=stype,
                            timestamp=p_ts,
                            pivot_index=p,
                            pivot_time=p_ts,
                            confirmed_index=t,
                            confirmed_at=ts,
                            available_index=t + 1,
                            available_at=avail_ts,
                        )
                        self.swing_highs.append(sh)
                        self.active_high = sh
                        self._high_broken = False
                        new_swings.append(sh)
                    else:
                        body_bot = min(self._opens[p], self._closes[p])
                        if not self.swing_lows:
                            stype = 'SL'
                        else:
                            prev_p = self.swing_lows[-1].price
                            if abs(p_lo - prev_p) / max(abs(prev_p), 1e-6) <= self.equal_tolerance:
                                stype = 'EL'
                            elif p_lo > prev_p:
                                stype = 'HL'
                            else:
                                stype = 'LL'
                        sl = SwingPoint(
                            index=p,
                            price=p_lo,
                            body_price=body_bot,
                            swing_type=stype,
                            timestamp=p_ts,
                            pivot_index=p,
                            pivot_time=p_ts,
                            confirmed_index=t,
                            confirmed_at=ts,
                            available_index=t + 1,
                            available_at=avail_ts,
                        )
                        self.swing_lows.append(sl)
                        self.active_low = sl
                        self._low_broken = False
                        new_swings.append(sl)

        avail_ts = _available_timestamp(ts, self._step_now)

        # Bullish break above the most recently confirmed swing high
        if self.active_high is not None and not self._high_broken and cl > self.active_high.price:
            self._high_broken = True
            ev_type = StructureBreak.CHOCH if self._break_trend == TrendType.DOWNTREND else StructureBreak.BOS
            self._break_trend = TrendType.UPTREND
            ev = StructureEvent(
                event_type=ev_type,
                direction='bullish',
                index=t,
                timestamp=ts,
                level=self.active_high.price,
                break_price=cl,
                swing_index=self.active_high.index,
                pivot_index=self.active_high.index,
                pivot_time=self.active_high.timestamp,
                confirmed_index=t,
                confirmed_at=ts,
                available_index=t + 1,
                available_at=avail_ts,
            )
            self.structure_events.append(ev)
            new_events.append(ev)

        # Bearish break below the most recently confirmed swing low
        if self.active_low is not None and not self._low_broken and cl < self.active_low.price:
            self._low_broken = True
            ev_type = StructureBreak.CHOCH if self._break_trend == TrendType.UPTREND else StructureBreak.BOS
            self._break_trend = TrendType.DOWNTREND
            ev = StructureEvent(
                event_type=ev_type,
                direction='bearish',
                index=t,
                timestamp=ts,
                level=self.active_low.price,
                break_price=cl,
                swing_index=self.active_low.index,
                pivot_index=self.active_low.index,
                pivot_time=self.active_low.timestamp,
                confirmed_index=t,
                confirmed_at=ts,
                available_index=t + 1,
                available_at=avail_ts,
            )
            self.structure_events.append(ev)
            new_events.append(ev)

        return new_swings, new_events

    def extend(self, candles: Iterable[Union[Candle, Dict[str, Any]]]) -> None:
        for candle in candles:
            self.push(candle)

    def current_trend(self) -> TrendType:
        if self._break_trend != TrendType.RANGING:
            return self._break_trend
        return _determine_trend_from_swings(self.swing_highs, self.swing_lows)

    def result(self, include_trendlines: bool = True) -> StructureResult:
        trendlines: List[TrendLine] = []
        if include_trendlines and len(self._closes) >= max(15, self.swing_lookback * 3):
            analyzer = MarketStructureAnalyzer(swing_lookback=self.swing_lookback, equal_tolerance=self.equal_tolerance)
            trendlines = analyzer._detect_trendlines_from_lists(
                opens=self._opens,
                highs=self._highs,
                lows=self._lows,
                closes=self._closes,
                timestamps=self._timestamps,
                swing_highs=self.swing_highs,
                swing_lows=self.swing_lows,
                max_lines_per_side=2,
                step_default=self._default_step,
            )

        latest = self.structure_events[-1] if self.structure_events else None
        return StructureResult(
            trend=self.current_trend(),
            swing_highs=list(self.swing_highs),
            swing_lows=list(self.swing_lows),
            structure_break=latest.event_type if latest else None,
            break_level=latest.level if latest else None,
            break_direction=latest.direction if latest else None,
            structure_events=list(self.structure_events),
            trendlines=trendlines,
        )


class MarketStructureAnalyzer:
    """
    Market Structure, Auto Trendlines, Supply/Demand Zones, and Candle-Body-Start S/R.

    Guarantees causal, non-repainting swing and structure-break detection:
    - Confirmed swing highs & lows are immutable once `swing_lookback` right-hand bars close.
    - Later same-side swings are appended and never overwrite or erase earlier confirmed swings.
    - Chronological BOS (trend continuation) vs CHoCH (trend reversal) events carry separate
      `pivot_time`, `confirmed_at` and `available_at` timestamps.
    - Auto Trendlines connect validated ascending swing lows (support) and descending swing highs
      (resistance), with body-respect checks, touch counts, strength scoring, and breakout tracking.
    - Candle-body-start Support & Resistance clustering with ATR-scaled tolerance and polarity flips.
    """

    def __init__(self, swing_lookback: int = 5, equal_tolerance: float = 0.0005):
        self.swing_lookback = max(1, int(swing_lookback))
        self.equal_tolerance = float(equal_tolerance)

    def analyze(self, candle_data: CandleData) -> StructureResult:
        inc = MarketStructureIncremental(
            swing_lookback=self.swing_lookback,
            equal_tolerance=self.equal_tolerance,
            timeframe=candle_data.timeframe,
        )
        inc.extend(candle_data.candles)
        return inc.result(include_trendlines=True)

    # ------------------------------------------------------------------
    # Swing detection (strictly causal & immutable)
    # ------------------------------------------------------------------

    def find_swing_highs(self, candle_data: CandleData) -> List[SwingPoint]:
        sh, _ = self._extract_causal_swings(candle_data)
        return sh

    def find_swing_lows(self, candle_data: CandleData) -> List[SwingPoint]:
        _, sl = self._extract_causal_swings(candle_data)
        return sl

    def _extract_causal_swings(
        self,
        candle_data: CandleData,
    ) -> Tuple[List[SwingPoint], List[SwingPoint]]:
        inc = MarketStructureIncremental(
            swing_lookback=self.swing_lookback,
            equal_tolerance=self.equal_tolerance,
            timeframe=candle_data.timeframe,
        )
        inc.extend(candle_data.candles)
        return inc.swing_highs, inc.swing_lows

    # Kept as an alias so any subclass calling the old private name gets causal behavior
    _extract_alternating_swings = _extract_causal_swings

    # ------------------------------------------------------------------
    # Chronological BOS / CHoCH tracking (backwards-compatible helper)
    # ------------------------------------------------------------------

    def _track_structure_events(
        self,
        candle_data: CandleData,
        swing_highs: List[SwingPoint],
        swing_lows: List[SwingPoint],
    ) -> Tuple[List[StructureEvent], TrendType]:
        n = len(candle_data)
        if n == 0 or (not swing_highs and not swing_lows):
            return [], TrendType.RANGING

        closes = candle_data.closes
        timestamps = candle_data.timestamps
        lb = self.swing_lookback
        default_step = _parse_timeframe_seconds(candle_data.timeframe)

        # Group confirmed swings by confirmation bar (never overwrite multiple swings on the same bar)
        confirm_highs: Dict[int, List[SwingPoint]] = {}
        for sh in swing_highs:
            cb = sh.confirmed_index if sh.confirmed_index is not None else (sh.index + lb)
            if cb < n:
                confirm_highs.setdefault(cb, []).append(sh)

        confirm_lows: Dict[int, List[SwingPoint]] = {}
        for sl in swing_lows:
            cb = sl.confirmed_index if sl.confirmed_index is not None else (sl.index + lb)
            if cb < n:
                confirm_lows.setdefault(cb, []).append(sl)

        active_high: Optional[SwingPoint] = None
        active_low: Optional[SwingPoint] = None
        high_broken = False
        low_broken = False
        trend = TrendType.RANGING
        events: List[StructureEvent] = []
        min_pos_step: Optional[int] = None

        for i in range(n):
            ts = int(timestamps[i]) if len(timestamps) > i else 0
            if i >= 1 and len(timestamps) > i:
                dt = ts - int(timestamps[i - 1])
                if dt > 0 and (min_pos_step is None or dt < min_pos_step):
                    min_pos_step = dt
            step_now = min_pos_step if min_pos_step is not None else default_step
            avail_ts = _available_timestamp(ts, step_now)

            if i in confirm_highs:
                active_high = confirm_highs[i][-1]
                high_broken = False
            if i in confirm_lows:
                active_low = confirm_lows[i][-1]
                low_broken = False

            close = float(closes[i])

            if active_high is not None and not high_broken and close > active_high.price:
                high_broken = True
                ev_type = StructureBreak.CHOCH if trend == TrendType.DOWNTREND else StructureBreak.BOS
                trend = TrendType.UPTREND
                events.append(StructureEvent(
                    event_type=ev_type,
                    direction='bullish',
                    index=i,
                    timestamp=ts,
                    level=active_high.price,
                    break_price=close,
                    swing_index=active_high.index,
                    pivot_index=active_high.index,
                    pivot_time=active_high.timestamp,
                    confirmed_index=i,
                    confirmed_at=ts,
                    available_index=i + 1,
                    available_at=avail_ts,
                ))

            if active_low is not None and not low_broken and close < active_low.price:
                low_broken = True
                ev_type = StructureBreak.CHOCH if trend == TrendType.UPTREND else StructureBreak.BOS
                trend = TrendType.DOWNTREND
                events.append(StructureEvent(
                    event_type=ev_type,
                    direction='bearish',
                    index=i,
                    timestamp=ts,
                    level=active_low.price,
                    break_price=close,
                    swing_index=active_low.index,
                    pivot_index=active_low.index,
                    pivot_time=active_low.timestamp,
                    confirmed_index=i,
                    confirmed_at=ts,
                    available_index=i + 1,
                    available_at=avail_ts,
                ))

        return events, trend

    def _determine_trend(
        self,
        swing_highs: List[SwingPoint],
        swing_lows: List[SwingPoint],
    ) -> TrendType:
        return _determine_trend_from_swings(swing_highs, swing_lows)

    # ------------------------------------------------------------------
    # Auto Trendlines
    # ------------------------------------------------------------------

    def _compute_atr(self, candle_data: CandleData, period: int = 14) -> float:
        n = len(candle_data)
        if n == 0:
            return 0.0
        highs = candle_data.highs
        lows = candle_data.lows
        closes = candle_data.closes
        tr = np.zeros(n, dtype=float)
        tr[0] = highs[0] - lows[0]
        if n > 1:
            prev_c = closes[:-1]
            tr[1:] = np.maximum(
                highs[1:] - lows[1:],
                np.maximum(np.abs(highs[1:] - prev_c), np.abs(lows[1:] - prev_c)),
            )
        return float(np.mean(tr[-min(period, n):]))

    def detect_trendlines(
        self,
        candle_data: CandleData,
        swing_highs: Optional[List[SwingPoint]] = None,
        swing_lows: Optional[List[SwingPoint]] = None,
        max_lines_per_side: int = 2,
    ) -> List[TrendLine]:
        """
        Automatically detect clean support (ascending) and resistance (descending) trendlines.

        - Connects swing lows (support) with positive slope and swing highs (resistance) with negative slope.
        - Rejects lines cut through by candle bodies between anchor points.
        - Counts valid touches, detects active vs broken trendlines, and scores strength 0-100.
        """
        n = len(candle_data)
        if n < max(15, self.swing_lookback * 3):
            return []

        if swing_highs is None or swing_lows is None:
            swing_highs, swing_lows = self._extract_causal_swings(candle_data)

        return self._detect_trendlines_from_lists(
            opens=candle_data.opens.tolist(),
            highs=candle_data.highs.tolist(),
            lows=candle_data.lows.tolist(),
            closes=candle_data.closes.tolist(),
            timestamps=[int(t) for t in candle_data.timestamps.tolist()],
            swing_highs=swing_highs,
            swing_lows=swing_lows,
            max_lines_per_side=max_lines_per_side,
            step_default=_parse_timeframe_seconds(candle_data.timeframe),
        )

    def _detect_trendlines_from_lists(
        self,
        opens: List[float],
        highs: List[float],
        lows: List[float],
        closes: List[float],
        timestamps: List[int],
        swing_highs: List[SwingPoint],
        swing_lows: List[SwingPoint],
        max_lines_per_side: int,
        step_default: int = 0,
    ) -> List[TrendLine]:
        n = len(closes)
        if n < max(15, self.swing_lookback * 3):
            return []

        # Fast trailing ATR(14) & recent average price for scale-safe tolerances
        start_atr = max(0, n - 14)
        tr_sum = 0.0
        for k in range(start_atr, n):
            hi_lo = highs[k] - lows[k]
            if k == 0:
                tr_sum += hi_lo
            else:
                pc = closes[k - 1]
                tr_sum += max(hi_lo, abs(highs[k] - pc), abs(lows[k] - pc))
        atr = tr_sum / max(1, n - start_atr)

        avg_slice_start = max(0, n - 200)
        avg_price = sum(closes[avg_slice_start:]) / max(1, n - avg_slice_start)
        touch_tol = max(atr * 0.35, avg_price * 0.0020)
        violation_tol = max(atr * 0.25, avg_price * 0.0015)

        min_pos_step = step_default
        pos_steps = [timestamps[k] - timestamps[k - 1] for k in range(1, min(n, 200)) if timestamps[k] > timestamps[k - 1]]
        if pos_steps:
            min_pos_step = min(pos_steps)

        support_lines = self._build_side_trendlines(
            swings=swing_lows[-12:],
            side='support',
            n=n,
            opens=opens,
            closes=closes,
            highs=highs,
            lows=lows,
            timestamps=timestamps,
            touch_tol=touch_tol,
            violation_tol=violation_tol,
            max_lines=max_lines_per_side,
            step_default=min_pos_step,
        )

        resistance_lines = self._build_side_trendlines(
            swings=swing_highs[-12:],
            side='resistance',
            n=n,
            opens=opens,
            closes=closes,
            highs=highs,
            lows=lows,
            timestamps=timestamps,
            touch_tol=touch_tol,
            violation_tol=violation_tol,
            max_lines=max_lines_per_side,
            step_default=min_pos_step,
        )

        return support_lines + resistance_lines

    def _build_side_trendlines(
        self,
        swings: List[SwingPoint],
        side: str,
        n: int,
        opens: Any,
        closes: Any,
        highs: Any,
        lows: Any,
        timestamps: Any,
        touch_tol: float,
        violation_tol: float,
        max_lines: int,
        step_default: int = 0,
    ) -> List[TrendLine]:
        if len(swings) < 2:
            return []

        candidates: List[TrendLine] = []
        min_span = max(4, self.swing_lookback)
        touch_gap = max(3, self.swing_lookback // 2)
        double_viol = violation_tol * 2.0

        for a_idx in range(len(swings) - 1):
            p1 = swings[a_idx]
            p1_i = p1.index
            p1_p = p1.price
            for b_idx in range(a_idx + 1, len(swings)):
                p2 = swings[b_idx]
                p2_i = p2.index
                span = p2_i - p1_i
                if span < min_span:
                    continue

                slope = (p2.price - p1_p) / span
                if side == 'support' and slope <= 0:
                    continue
                if side == 'resistance' and slope >= 0:
                    continue

                # 1. Check strict body-respect between p1 and p2
                interior_violations = 0
                if side == 'support':
                    for k in range(p1_i + 1, p2_i):
                        line_val = p1_p + slope * (k - p1_i)
                        o_k = opens[k]
                        c_k = closes[k]
                        if (o_k if o_k < c_k else c_k) < line_val - violation_tol:
                            interior_violations += 1
                            if interior_violations > 1:
                                break
                else:
                    for k in range(p1_i + 1, p2_i):
                        line_val = p1_p + slope * (k - p1_i)
                        o_k = opens[k]
                        c_k = closes[k]
                        if (o_k if o_k > c_k else c_k) > line_val + violation_tol:
                            interior_violations += 1
                            if interior_violations > 1:
                                break

                if interior_violations > 1:
                    continue

                # 2. Walk forward from p2 to end of chart: collect touches and detect clean break
                touch_indices = [p1_i, p2_i]
                last_touch_bar = p2_i
                status = 'active'
                break_index: Optional[int] = None
                break_timestamp: Optional[int] = None
                break_price: Optional[float] = None
                break_available_at: Optional[int] = None
                consecutive_breaks = 0

                for s in swings[a_idx + 1:b_idx]:
                    line_val = p1_p + slope * (s.index - p1_i)
                    if abs(s.price - line_val) <= touch_tol:
                        touch_indices.append(s.index)

                end_idx = n - 1
                if side == 'support':
                    for k in range(p2_i + 1, n):
                        line_val = p1_p + slope * (k - p1_i)
                        c_k = closes[k]
                        if c_k < line_val - violation_tol:
                            consecutive_breaks += 1
                            if consecutive_breaks >= 2 or c_k < line_val - double_viol:
                                status = 'broken'
                                break_index = k
                                break_timestamp = int(timestamps[k]) if len(timestamps) > k else 0
                                break_price = float(c_k)
                                break_available_at = _available_timestamp(break_timestamp, step_default)
                                end_idx = min(n - 1, k + 2)
                                break
                        else:
                            consecutive_breaks = 0
                            if (k - last_touch_bar) >= touch_gap:
                                o_k = opens[k]
                                body_bot = o_k if o_k < c_k else c_k
                                if abs(lows[k] - line_val) <= touch_tol or abs(body_bot - line_val) <= touch_tol:
                                    touch_indices.append(k)
                                    last_touch_bar = k
                else:
                    for k in range(p2_i + 1, n):
                        line_val = p1_p + slope * (k - p1_i)
                        c_k = closes[k]
                        if c_k > line_val + violation_tol:
                            consecutive_breaks += 1
                            if consecutive_breaks >= 2 or c_k > line_val + double_viol:
                                status = 'broken'
                                break_index = k
                                break_timestamp = int(timestamps[k]) if len(timestamps) > k else 0
                                break_price = float(c_k)
                                break_available_at = _available_timestamp(break_timestamp, step_default)
                                end_idx = min(n - 1, k + 2)
                                break
                        else:
                            consecutive_breaks = 0
                            if (k - last_touch_bar) >= touch_gap:
                                o_k = opens[k]
                                body_top = o_k if o_k > c_k else c_k
                                if abs(highs[k] - line_val) <= touch_tol or abs(body_top - line_val) <= touch_tol:
                                    touch_indices.append(k)
                                    last_touch_bar = k

                touch_indices = sorted(set(touch_indices))
                touch_timestamps = [int(timestamps[idx]) if len(timestamps) > idx else 0 for idx in touch_indices]
                touches = len(touch_indices)
                total_span = end_idx - p1_i

                touch_score = min(45.0, touches * 15.0)
                span_score = min(25.0, (total_span / max(n, 1)) * 40.0)
                recency_score = 20.0 * (end_idx / max(n - 1, 1))
                active_bonus = 10.0 if status == 'active' else 0.0
                penalty = interior_violations * 12.0
                strength = float(np.clip(touch_score + span_score + recency_score + active_bonus - penalty, 10.0, 100.0))

                end_price = float(p1_p + slope * (end_idx - p1_i))
                if end_price <= 0:
                    continue

                p2_confirm_idx = p2.confirmed_index if p2.confirmed_index is not None else min(n - 1, p2_i + self.swing_lookback)
                p2_confirm_at = p2.confirmed_at if p2.confirmed_at is not None else (int(timestamps[p2_confirm_idx]) if len(timestamps) > p2_confirm_idx else 0)
                p2_avail_idx = p2.available_index if p2.available_index is not None else p2_confirm_idx + 1
                p2_avail_at = p2.available_at if p2.available_at is not None else _available_timestamp(p2_confirm_at, step_default)

                candidates.append(TrendLine(
                    id=f'tl_{side}_{p1_i}_{p2_i}',
                    direction=side,
                    start_index=p1_i,
                    start_timestamp=int(timestamps[p1_i]) if len(timestamps) > p1_i else 0,
                    start_price=float(p1_p),
                    end_index=end_idx,
                    end_timestamp=int(timestamps[end_idx]) if len(timestamps) > end_idx else 0,
                    end_price=end_price,
                    slope=float(slope),
                    touches=touches,
                    touch_indices=touch_indices,
                    status=status,
                    break_index=break_index,
                    break_timestamp=break_timestamp,
                    break_price=break_price,
                    strength=strength,
                    confirmed_index=p2_confirm_idx,
                    confirmed_at=p2_confirm_at,
                    available_index=p2_avail_idx,
                    available_at=p2_avail_at,
                    break_available_at=break_available_at,
                    touch_timestamps=touch_timestamps,
                ))

        candidates.sort(key=lambda tl: (1 if tl.status == 'active' else 0, tl.strength, tl.touches), reverse=True)

        selected: List[TrendLine] = []
        for cand in candidates:
            duplicate = False
            for ex in selected:
                same_start = abs(cand.start_index - ex.start_index) <= self.swing_lookback
                close_end = abs(cand.end_price - ex.end_price) <= touch_tol * 1.5
                if same_start and close_end:
                    duplicate = True
                    break
            if not duplicate:
                selected.append(cand)
            if len(selected) >= max_lines:
                break

        return selected

    # ------------------------------------------------------------------
    # Supply & Demand Zones (strictly causal confirmation)
    # ------------------------------------------------------------------

    def detect_supply_demand_zones(
        self,
        candle_data: CandleData,
        min_base_candles: int = 3,
        impulse_threshold: float = 0.015,
    ) -> List[SupplyDemandZone]:
        zones: List[SupplyDemandZone] = []

        n = len(candle_data)
        if n < min_base_candles + 11:
            return zones

        closes = candle_data.closes
        highs = candle_data.highs
        lows = candle_data.lows
        timestamps = candle_data.timestamps
        default_step = _parse_timeframe_seconds(candle_data.timeframe)

        for i in range(5, n - min_base_candles - 5):
            prev_c = closes[max(0, i - 5)]
            if prev_c == 0:
                continue
            pre_move = closes[i] - prev_c
            pre_impulse_up = pre_move / prev_c > impulse_threshold
            pre_impulse_down = pre_move / prev_c < -impulse_threshold

            base_start = i
            base_end = i

            for j in range(i, min(i + 10, n - 1)):
                candle_range = highs[j] - lows[j]
                ref_slice = highs[max(0, j - 10):j] - lows[max(0, j - 10):j]
                avg_range = float(np.mean(ref_slice)) if len(ref_slice) > 0 else 0.0

                if avg_range > 0 and candle_range < avg_range * 0.65:
                    base_end = j
                else:
                    break

            if base_end - base_start >= min_base_candles:
                post_idx = base_end + 5
                # Strictly require the 5th confirmation bar to exist (no clamping to len - 1)
                if post_idx >= n:
                    continue
                if closes[base_end] == 0:
                    continue
                post_move = closes[post_idx] - closes[base_end]
                post_impulse_up = post_move / closes[base_end] > impulse_threshold
                post_impulse_down = post_move / closes[base_end] < -impulse_threshold

                base_high = float(np.max(highs[base_start:base_end + 1]))
                base_low = float(np.min(lows[base_start:base_end + 1]))

                zone_type = None
                pattern = None

                if pre_impulse_up and post_impulse_up:
                    zone_type = 'demand'
                    pattern = 'RBR'
                elif pre_impulse_down and post_impulse_down:
                    zone_type = 'supply'
                    pattern = 'DBD'
                elif pre_impulse_up and post_impulse_down:
                    zone_type = 'supply'
                    pattern = 'RBD'
                elif pre_impulse_down and post_impulse_up:
                    zone_type = 'demand'
                    pattern = 'DBR'

                if zone_type:
                    tested = False
                    first_test_index: Optional[int] = None
                    first_test_at: Optional[int] = None
                    for k in range(post_idx + 1, n):
                        if lows[k] <= base_high and highs[k] >= base_low:
                            tested = True
                            first_test_index = k
                            first_test_at = int(timestamps[k]) if len(timestamps) > k else 0
                            break

                    pivot_ts = int(timestamps[base_start]) if len(timestamps) > base_start else 0
                    conf_ts = int(timestamps[post_idx]) if len(timestamps) > post_idx else 0
                    step_at_conf = _causal_bar_step(timestamps, post_idx, default_step)
                    zones.append(SupplyDemandZone(
                        zone_type=zone_type,
                        pattern=pattern,
                        high=base_high,
                        low=base_low,
                        start_index=base_start,
                        end_index=base_end,
                        strength=abs(pre_move / prev_c),
                        tested=tested,
                        pivot_time=pivot_ts,
                        confirmed_index=post_idx,
                        confirmed_at=conf_ts,
                        available_index=post_idx + 1,
                        available_at=_available_timestamp(conf_ts, step_at_conf),
                        first_test_index=first_test_index,
                        first_test_at=first_test_at,
                    ))

        return self._filter_overlapping_zones(zones)

    def _filter_overlapping_zones(self, zones: List[SupplyDemandZone]) -> List[SupplyDemandZone]:
        if len(zones) <= 1:
            return zones

        zones.sort(key=lambda z: z.strength, reverse=True)

        filtered = []
        for zone in zones:
            overlaps = any(zone.low <= existing.high and zone.high >= existing.low for existing in filtered)
            if not overlaps:
                filtered.append(zone)

        return filtered

    # ------------------------------------------------------------------
    # Single-Timeframe Candle-Body-Start Support & Resistance
    # ------------------------------------------------------------------

    def find_support_resistance(
        self,
        candle_data: CandleData,
        lookback: int = 200,
        tolerance: Optional[float] = None,
    ) -> Dict[str, List[Dict[str, Any]]]:
        """
        Detect Support & Resistance drawn through candle body starts (max(open, close) at
        resistance pivots, min(open, close) at support pivots) with ATR-scaled clustering
        and dynamic polarity classification relative to current price.
        """
        n = len(candle_data)
        if n < 5:
            return {'support': [], 'resistance': []}

        window = candle_data.get_last_n(min(lookback, n))
        w_len = len(window)
        opens = window.opens
        highs = window.highs
        lows = window.lows
        closes = window.closes
        body_tops = np.maximum(opens, closes)
        body_bots = np.minimum(opens, closes)
        current_price = float(closes[-1])

        atr = self._compute_atr(window)
        tol_abs = (current_price * tolerance) if tolerance is not None else max(atr * 0.45, current_price * 0.0020)

        order = 2 if w_len < 60 else (3 if w_len < 150 else 4)
        pivot_points: List[Dict[str, Any]] = []

        for idx, _ in self._find_local_extrema(highs, mode='max', order=order):
            pivot_points.append({
                'body_price': float(body_tops[idx]),
                'wick_price': float(highs[idx]),
                'side': 'resistance',
                'index': idx,
            })

        for idx, _ in self._find_local_extrema(lows, mode='min', order=order):
            pivot_points.append({
                'body_price': float(body_bots[idx]),
                'wick_price': float(lows[idx]),
                'side': 'support',
                'index': idx,
            })

        if not pivot_points:
            return {'support': [], 'resistance': []}

        clusters: List[Dict[str, Any]] = []
        for pt in sorted(pivot_points, key=lambda x: x['body_price']):
            matched = False
            for cl in clusters:
                if abs(pt['body_price'] - cl['price']) <= tol_abs:
                    cl['body_prices'].append(pt['body_price'])
                    cl['wick_prices'].append(pt['wick_price'])
                    cl['sides'].add(pt['side'])
                    cl['pivot_touches'] += 1
                    cl['price'] = float(np.median(cl['body_prices']))
                    cl['last_idx'] = max(cl['last_idx'], pt['index'])
                    matched = True
                    break
            if not matched:
                clusters.append({
                    'price': pt['body_price'],
                    'body_prices': [pt['body_price']],
                    'wick_prices': [pt['wick_price']],
                    'sides': {pt['side']},
                    'pivot_touches': 1,
                    'last_idx': pt['index'],
                })

        touch_band = tol_abs * 0.6
        scored_levels: List[Dict[str, Any]] = []
        for cl in clusters:
            lvl = cl['price']
            body_touches = int(np.sum(
                (np.abs(body_tops - lvl) <= touch_band) | (np.abs(body_bots - lvl) <= touch_band)
            ))
            wick_rejections = int(np.sum(
                ((highs >= lvl - touch_band) & (body_tops < lvl - touch_band * 0.25)) |
                ((lows <= lvl + touch_band) & (body_bots > lvl + touch_band * 0.25))
            ))
            total_touches = max(cl['pivot_touches'], body_touches)
            flipped = len(cl['sides']) == 2
            role = 'support' if lvl < current_price else 'resistance'

            zone_low = float(min(lvl, min(cl['wick_prices']))) if role == 'support' else float(min(cl['body_prices']))
            zone_high = float(max(lvl, max(cl['wick_prices']))) if role == 'resistance' else float(max(cl['body_prices']))

            recency = cl['last_idx'] / max(w_len - 1, 1)
            strength = float(np.clip(
                min(50.0, cl['pivot_touches'] * 18.0)
                + min(25.0, body_touches * 3.5)
                + min(10.0, wick_rejections * 2.0)
                + (10.0 if flipped else 0.0)
                + recency * 5.0,
                10.0,
                100.0,
            ))

            scored_levels.append({
                'price': round(lvl, 2),
                'zone_low': round(zone_low, 2),
                'zone_high': round(zone_high, 2),
                'type': role,
                'touches': int(total_touches),
                'pivot_touches': int(cl['pivot_touches']),
                'wick_rejections': int(wick_rejections),
                'flipped': flipped,
                'strength': round(strength, 1),
                'origin_timeframe': candle_data.timeframe,
                'method': 'candle_body_start',
            })

        supports = [lv for lv in scored_levels if lv['type'] == 'support']
        resistances = [lv for lv in scored_levels if lv['type'] == 'resistance']

        supports.sort(key=lambda x: (x['strength'], -abs(current_price - x['price'])), reverse=True)
        resistances.sort(key=lambda x: (x['strength'], -abs(x['price'] - current_price)), reverse=True)

        top_supports = sorted(supports[:5], key=lambda x: x['price'], reverse=True)
        top_resistances = sorted(resistances[:5], key=lambda x: x['price'])

        return {
            'support': top_supports,
            'resistance': top_resistances,
        }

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
