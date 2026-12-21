from dataclasses import dataclass, field
from enum import Enum
from typing import Any, Dict, List, Optional, Tuple

import numpy as np

from .candle import CandleData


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

    def to_dict(self) -> Dict[str, Any]:
        return {
            'index': int(self.index),
            'price': round(float(self.price), 2),
            'body_price': round(float(self.body_price), 2) if self.body_price is not None else round(float(self.price), 2),
            'type': self.swing_type,
            'timestamp': int(self.timestamp) if self.timestamp else 0,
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

    def to_dict(self) -> Dict[str, Any]:
        return {
            'event_type': 'BOS' if self.event_type == StructureBreak.BOS else 'CHoCH',
            'type': self.event_type.value,
            'direction': self.direction,
            'index': int(self.index),
            'timestamp': int(self.timestamp) if self.timestamp else 0,
            'level': round(float(self.level), 2),
            'break_price': round(float(self.break_price), 2),
            'swing_index': int(self.swing_index),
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
        }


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
        }


class MarketStructureAnalyzer:
    """
    Market Structure, Auto Trendlines, Supply/Demand Zones, and Candle-Body-Start S/R.

    Fixes & enhancements:
    - Alternating swing highs & lows (deduplicates consecutive same-side swings, handles equal highs/lows).
    - Chronological BOS (trend continuation) vs CHoCH (trend reversal) tracking without look-ahead bias.
    - Auto Trendlines connecting validated ascending swing lows (support) and descending swing highs (resistance),
      with body-respect checks, touch counts, strength scoring, and breakout detection.
    - Candle-body-start Support & Resistance clustering with ATR-scaled tolerance and polarity flip detection.
    """

    def __init__(self, swing_lookback: int = 5):
        self.swing_lookback = swing_lookback

    def analyze(self, candle_data: CandleData) -> StructureResult:
        swing_highs, swing_lows = self._extract_alternating_swings(candle_data)
        events, current_trend = self._track_structure_events(candle_data, swing_highs, swing_lows)

        # Fall back to swing-sequence trend if no structural break events occurred yet
        if current_trend == TrendType.RANGING:
            current_trend = self._determine_trend(swing_highs, swing_lows)

        latest_break = events[-1].event_type if events else None
        latest_level = events[-1].level if events else None
        latest_dir = events[-1].direction if events else None

        trendlines = self.detect_trendlines(candle_data, swing_highs=swing_highs, swing_lows=swing_lows)

        return StructureResult(
            trend=current_trend,
            swing_highs=swing_highs,
            swing_lows=swing_lows,
            structure_break=latest_break,
            break_level=latest_level,
            break_direction=latest_dir,
            structure_events=events,
            trendlines=trendlines,
        )

    # ------------------------------------------------------------------
    # Swing detection (alternating & equal-high/low safe)
    # ------------------------------------------------------------------

    def find_swing_highs(self, candle_data: CandleData) -> List[SwingPoint]:
        sh, _ = self._extract_alternating_swings(candle_data)
        return sh

    def find_swing_lows(self, candle_data: CandleData) -> List[SwingPoint]:
        _, sl = self._extract_alternating_swings(candle_data)
        return sl

    def _extract_alternating_swings(
        self,
        candle_data: CandleData,
    ) -> Tuple[List[SwingPoint], List[SwingPoint]]:
        n = len(candle_data)
        lb = self.swing_lookback
        if n < 2 * lb + 1:
            return [], []

        highs = candle_data.highs
        lows = candle_data.lows
        opens = candle_data.opens
        closes = candle_data.closes
        timestamps = candle_data.timestamps

        raw_swings: List[Tuple[int, str, float, float]] = []  # (idx, 'H'|'L', extreme_price, body_price)

        for i in range(lb, n - lb):
            window_highs = highs[i - lb:i + lb + 1]
            window_lows = lows[i - lb:i + lb + 1]

            # Allow equal highs/lows on left, require strict dominance on at least one neighbor
            if highs[i] == np.max(window_highs) and highs[i] > np.min(window_highs):
                # For equal plateau highs, pick the first occurrence in the plateau
                if highs[i] > highs[i - 1] or i == lb:
                    body_top = float(max(opens[i], closes[i]))
                    raw_swings.append((i, 'H', float(highs[i]), body_top))

            if lows[i] == np.min(window_lows) and lows[i] < np.max(window_lows):
                if lows[i] < lows[i - 1] or i == lb:
                    body_bot = float(min(opens[i], closes[i]))
                    raw_swings.append((i, 'L', float(lows[i]), body_bot))

        # Enforce clean alternation: consecutive same-side swings keep the more extreme one
        alternating: List[Tuple[int, str, float, float]] = []
        for item in raw_swings:
            if not alternating:
                alternating.append(item)
                continue
            prev = alternating[-1]
            if item[1] == prev[1]:
                if item[1] == 'H' and item[2] >= prev[2]:
                    alternating[-1] = item
                elif item[1] == 'L' and item[2] <= prev[2]:
                    alternating[-1] = item
            else:
                alternating.append(item)

        swing_highs: List[SwingPoint] = []
        swing_lows: List[SwingPoint] = []
        eq_tol = 0.0005  # 0.05% equal-level tolerance

        for idx, side, price, body_price in alternating:
            ts = int(timestamps[idx]) if len(timestamps) > idx else 0
            if side == 'H':
                if not swing_highs:
                    stype = 'SH'
                else:
                    prev_p = swing_highs[-1].price
                    if abs(price - prev_p) / max(prev_p, 1e-6) <= eq_tol:
                        stype = 'EH'
                    elif price > prev_p:
                        stype = 'HH'
                    else:
                        stype = 'LH'
                swing_highs.append(SwingPoint(index=idx, price=price, body_price=body_price, swing_type=stype, timestamp=ts))
            else:
                if not swing_lows:
                    stype = 'SL'
                else:
                    prev_p = swing_lows[-1].price
                    if abs(price - prev_p) / max(prev_p, 1e-6) <= eq_tol:
                        stype = 'EL'
                    elif price > prev_p:
                        stype = 'HL'
                    else:
                        stype = 'LL'
                swing_lows.append(SwingPoint(index=idx, price=price, body_price=body_price, swing_type=stype, timestamp=ts))

        return swing_highs, swing_lows

    # ------------------------------------------------------------------
    # Chronological BOS / CHoCH tracking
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

        # Map confirmation bar -> confirmed swing point (avoids look-ahead bias)
        confirm_highs: Dict[int, SwingPoint] = {}
        for sh in swing_highs:
            confirm_bar = min(n - 1, sh.index + lb)
            confirm_highs[confirm_bar] = sh

        confirm_lows: Dict[int, SwingPoint] = {}
        for sl in swing_lows:
            confirm_bar = min(n - 1, sl.index + lb)
            confirm_lows[confirm_bar] = sl

        active_high: Optional[SwingPoint] = None
        active_low: Optional[SwingPoint] = None
        high_broken = False
        low_broken = False
        trend = TrendType.RANGING
        events: List[StructureEvent] = []

        for i in range(n):
            if i in confirm_highs:
                active_high = confirm_highs[i]
                high_broken = False
            if i in confirm_lows:
                active_low = confirm_lows[i]
                low_broken = False

            close = float(closes[i])
            ts = int(timestamps[i]) if len(timestamps) > i else 0

            # Bullish break above last confirmed swing high
            if active_high is not None and not high_broken and close > active_high.price:
                high_broken = True
                if trend == TrendType.DOWNTREND:
                    ev_type = StructureBreak.CHOCH
                else:
                    ev_type = StructureBreak.BOS
                trend = TrendType.UPTREND
                events.append(StructureEvent(
                    event_type=ev_type,
                    direction='bullish',
                    index=i,
                    timestamp=ts,
                    level=active_high.price,
                    break_price=close,
                    swing_index=active_high.index,
                ))

            # Bearish break below last confirmed swing low
            if active_low is not None and not low_broken and close < active_low.price:
                low_broken = True
                if trend == TrendType.UPTREND:
                    ev_type = StructureBreak.CHOCH
                else:
                    ev_type = StructureBreak.BOS
                trend = TrendType.DOWNTREND
                events.append(StructureEvent(
                    event_type=ev_type,
                    direction='bearish',
                    index=i,
                    timestamp=ts,
                    level=active_low.price,
                    break_price=close,
                    swing_index=active_low.index,
                ))

        return events, trend

    def _determine_trend(
        self,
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
            swing_highs, swing_lows = self._extract_alternating_swings(candle_data)

        atr = self._compute_atr(candle_data)
        avg_price = float(np.mean(candle_data.closes)) if n > 0 else 1.0
        touch_tol = max(atr * 0.35, avg_price * 0.0020)
        violation_tol = max(atr * 0.25, avg_price * 0.0015)

        opens = candle_data.opens
        closes = candle_data.closes
        highs = candle_data.highs
        lows = candle_data.lows
        timestamps = candle_data.timestamps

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
        )

        return support_lines + resistance_lines

    def _build_side_trendlines(
        self,
        swings: List[SwingPoint],
        side: str,
        n: int,
        opens: np.ndarray,
        closes: np.ndarray,
        highs: np.ndarray,
        lows: np.ndarray,
        timestamps: np.ndarray,
        touch_tol: float,
        violation_tol: float,
        max_lines: int,
    ) -> List[TrendLine]:
        if len(swings) < 2:
            return []

        candidates: List[TrendLine] = []
        min_span = max(4, self.swing_lookback)

        for a_idx in range(len(swings) - 1):
            p1 = swings[a_idx]
            for b_idx in range(a_idx + 1, len(swings)):
                p2 = swings[b_idx]
                span = p2.index - p1.index
                if span < min_span:
                    continue

                slope = (p2.price - p1.price) / span
                # Support trendlines must slope upward (or flat-positive); resistance downward (or flat-negative)
                if side == 'support' and slope <= 0:
                    continue
                if side == 'resistance' and slope >= 0:
                    continue

                # 1. Check strict body-respect between p1 and p2 (no decisive close through the line)
                interior_violations = 0
                for k in range(p1.index + 1, p2.index):
                    line_val = p1.price + slope * (k - p1.index)
                    body_bot = min(opens[k], closes[k])
                    body_top = max(opens[k], closes[k])
                    if side == 'support' and body_bot < line_val - violation_tol:
                        interior_violations += 1
                    elif side == 'resistance' and body_top > line_val + violation_tol:
                        interior_violations += 1
                    if interior_violations > 1:
                        break

                if interior_violations > 1:
                    continue

                # 2. Walk forward from p1 to end of chart: collect touches and detect clean break
                touch_indices = [p1.index, p2.index]
                last_touch_bar = p2.index
                status = 'active'
                break_index: Optional[int] = None
                break_timestamp: Optional[int] = None
                break_price: Optional[float] = None
                consecutive_breaks = 0

                # Also check intermediate swing touches between p1 and p2
                for s in swings[a_idx + 1:b_idx]:
                    line_val = p1.price + slope * (s.index - p1.index)
                    if abs(s.price - line_val) <= touch_tol:
                        touch_indices.append(s.index)

                end_idx = n - 1
                for k in range(p2.index + 1, n):
                    line_val = p1.price + slope * (k - p1.index)
                    if side == 'support':
                        if closes[k] < line_val - violation_tol:
                            consecutive_breaks += 1
                            if consecutive_breaks >= 2 or closes[k] < line_val - violation_tol * 2.0:
                                status = 'broken'
                                break_index = k
                                break_timestamp = int(timestamps[k]) if len(timestamps) > k else 0
                                break_price = float(closes[k])
                                end_idx = min(n - 1, k + 2)
                                break
                        else:
                            consecutive_breaks = 0
                            if (k - last_touch_bar) >= max(3, self.swing_lookback // 2):
                                if abs(lows[k] - line_val) <= touch_tol or abs(min(opens[k], closes[k]) - line_val) <= touch_tol:
                                    touch_indices.append(k)
                                    last_touch_bar = k
                    else:
                        if closes[k] > line_val + violation_tol:
                            consecutive_breaks += 1
                            if consecutive_breaks >= 2 or closes[k] > line_val + violation_tol * 2.0:
                                status = 'broken'
                                break_index = k
                                break_timestamp = int(timestamps[k]) if len(timestamps) > k else 0
                                break_price = float(closes[k])
                                end_idx = min(n - 1, k + 2)
                                break
                        else:
                            consecutive_breaks = 0
                            if (k - last_touch_bar) >= max(3, self.swing_lookback // 2):
                                if abs(highs[k] - line_val) <= touch_tol or abs(max(opens[k], closes[k]) - line_val) <= touch_tol:
                                    touch_indices.append(k)
                                    last_touch_bar = k

                touch_indices = sorted(set(touch_indices))
                touches = len(touch_indices)
                total_span = end_idx - p1.index

                # Score trendline quality (0-100)
                touch_score = min(45.0, touches * 15.0)
                span_score = min(25.0, (total_span / max(n, 1)) * 40.0)
                recency_score = 20.0 * (end_idx / max(n - 1, 1))
                active_bonus = 10.0 if status == 'active' else 0.0
                penalty = interior_violations * 12.0
                strength = float(np.clip(touch_score + span_score + recency_score + active_bonus - penalty, 10.0, 100.0))

                end_price = float(p1.price + slope * (end_idx - p1.index))
                # Guard against absurd negative/exploded projections
                if end_price <= 0:
                    continue

                candidates.append(TrendLine(
                    id=f'tl_{side}_{p1.index}_{p2.index}',
                    direction=side,
                    start_index=p1.index,
                    start_timestamp=int(timestamps[p1.index]) if len(timestamps) > p1.index else 0,
                    start_price=float(p1.price),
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
                ))

        # Rank by active status first, then strength, then touches
        candidates.sort(key=lambda tl: (1 if tl.status == 'active' else 0, tl.strength, tl.touches), reverse=True)

        # Deduplicate lines that share the same start anchor or are nearly identical at the end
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
    # Supply & Demand Zones
    # ------------------------------------------------------------------

    def detect_supply_demand_zones(
        self,
        candle_data: CandleData,
        min_base_candles: int = 3,
        impulse_threshold: float = 0.015,
    ) -> List[SupplyDemandZone]:
        zones: List[SupplyDemandZone] = []

        if len(candle_data) < min_base_candles + 10:
            return zones

        closes = candle_data.closes
        highs = candle_data.highs
        lows = candle_data.lows

        for i in range(5, len(candle_data) - min_base_candles - 5):
            prev_c = closes[max(0, i - 5)]
            if prev_c == 0:
                continue
            pre_move = closes[i] - prev_c
            pre_impulse_up = pre_move / prev_c > impulse_threshold
            pre_impulse_down = pre_move / prev_c < -impulse_threshold

            base_start = i
            base_end = i

            for j in range(i, min(i + 10, len(candle_data) - 1)):
                candle_range = highs[j] - lows[j]
                ref_slice = highs[max(0, j - 10):j] - lows[max(0, j - 10):j]
                avg_range = float(np.mean(ref_slice)) if len(ref_slice) > 0 else 0.0

                if avg_range > 0 and candle_range < avg_range * 0.65:
                    base_end = j
                else:
                    break

            if base_end - base_start >= min_base_candles:
                post_idx = min(base_end + 5, len(closes) - 1)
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
                    # Check if subsequent price retested the zone
                    tested = False
                    for k in range(post_idx + 1, len(candle_data)):
                        if lows[k] <= base_high and highs[k] >= base_low:
                            tested = True
                            break
                    zones.append(SupplyDemandZone(
                        zone_type=zone_type,
                        pattern=pattern,
                        high=base_high,
                        low=base_low,
                        start_index=base_start,
                        end_index=base_end,
                        strength=abs(pre_move / prev_c),
                        tested=tested,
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

        # Cluster by candle body start price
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

        # Count body-edge touches & wick rejections across the full window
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

        # Sort by strength descending, then proximity to current price
        supports.sort(key=lambda x: (x['strength'], -abs(current_price - x['price'])), reverse=True)
        resistances.sort(key=lambda x: (x['strength'], -abs(x['price'] - current_price)), reverse=True)

        # Return nearest/strongest 5 supports (sorted high->low) and 5 resistances (sorted low->high)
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
