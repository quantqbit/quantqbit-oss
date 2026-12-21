from typing import Dict, List, Optional

import numpy as np

from .candle import Candle, CandleData
from .types import PatternResult, PatternType


class CandlestickPatternDetector:
    """
    Context-aware candlestick pattern detector.

    - Works out the prior trend (uptrend / downtrend / neutral) from the short-term slope and
      closes, so Hammer vs Hanging Man and Inverted Hammer vs Shooting Star are told apart.
    - A Doji / Dragonfly Doji / Gravestone Doji is never also reported as a Hammer or Shooting Star.
    - Pattern names are stable snake_case strings (`marubozu_bullish`, `dragonfly_doji`,
      `piercing_line`, `three_inside_up`, ...).
    - Very small candles (relative to ATR) are ignored, so flat stretches do not fire patterns.
    - Confidence combines the candle shape, agreement with the prior trend and volume.
    """

    # Hand-set starting confidence per pattern. These are NOT measured win rates.
    BASE_CONFIDENCE = {
        'hammer': 0.72,
        'hanging_man': 0.62,
        'inverted_hammer': 0.65,
        'shooting_star': 0.70,
        'doji': 0.50,
        'dragonfly_doji': 0.64,
        'gravestone_doji': 0.64,
        'spinning_top': 0.50,
        'marubozu_bullish': 0.72,
        'marubozu_bearish': 0.72,
        'bullish_engulfing': 0.74,
        'bearish_engulfing': 0.74,
        'tweezer_top': 0.65,
        'tweezer_bottom': 0.65,
        'bullish_harami': 0.58,
        'bearish_harami': 0.58,
        'piercing_line': 0.66,
        'dark_cloud_cover': 0.66,
        'morning_star': 0.74,
        'evening_star': 0.74,
        'three_white_soldiers': 0.76,
        'three_black_crows': 0.76,
        'three_inside_up': 0.68,
        'three_inside_down': 0.68,
        'three_outside_up': 0.75,
        'three_outside_down': 0.75,
        'rising_three_methods': 0.74,
        'falling_three_methods': 0.74,
        'tristar_bullish': 0.70,
        'tristar_bearish': 0.70,
        'abandoned_baby_bullish': 0.78,
        'abandoned_baby_bearish': 0.78,
        'kicker_bullish': 0.78,
        'kicker_bearish': 0.78,
        'mat_hold_bullish': 0.76,
        'mat_hold_bearish': 0.76,
        'belt_hold_bullish': 0.64,
        'belt_hold_bearish': 0.64,
    }

    def __init__(
        self,
        body_threshold: float = 0.30,
        wick_threshold: float = 0.60,
        trend_lookback: int = 5,
        atr_period: int = 14,
        min_range_atr_ratio: float = 0.25,
    ):
        self.body_threshold = body_threshold
        self.wick_threshold = wick_threshold
        self.trend_lookback = trend_lookback
        self.atr_period = atr_period
        self.min_range_atr_ratio = min_range_atr_ratio

    def detect_all(self, candle_data: CandleData) -> List[PatternResult]:
        n = len(candle_data)
        if n == 0:
            return []

        atr = self._compute_atr_series(candle_data)
        vol_avg = self._compute_volume_avg(candle_data)
        patterns: List[PatternResult] = []

        for i in range(n):
            trend_ctx = self._prior_trend(candle_data, i, atr[i])
            vol_ok = self._is_volume_confirmed(candle_data, i, vol_avg[i])

            patterns.extend(
                self._detect_single_candle_patterns(candle_data, i, atr[i], trend_ctx, vol_ok)
            )
            if i >= 1:
                patterns.extend(
                    self._detect_dual_candle_patterns(candle_data, i, atr[i], trend_ctx, vol_ok)
                )
            if i >= 2:
                patterns.extend(
                    self._detect_triple_candle_patterns(candle_data, i, atr[i], trend_ctx, vol_ok)
                )
            if i >= 4:
                patterns.extend(
                    self._detect_five_candle_patterns(candle_data, i, atr[i], trend_ctx, vol_ok)
                )

        return patterns

    # ------------------------------------------------------------------
    # Context helpers (ATR, prior trend, volume confirmation)
    # ------------------------------------------------------------------

    def _compute_atr_series(self, data: CandleData) -> np.ndarray:
        n = len(data)
        tr = np.zeros(n, dtype=float)
        for i in range(n):
            c = data[i]
            if i == 0:
                tr[i] = c.range
            else:
                prev_close = data[i - 1].close
                tr[i] = max(c.range, abs(c.high - prev_close), abs(c.low - prev_close))

        atr = np.zeros(n, dtype=float)
        period = max(2, self.atr_period)
        for i in range(n):
            start = max(0, i - period + 1)
            atr[i] = float(np.mean(tr[start:i + 1]))
        return atr

    def _compute_volume_avg(self, data: CandleData, window: int = 20) -> np.ndarray:
        vols = data.volumes.astype(float)
        n = len(vols)
        avg = np.zeros(n, dtype=float)
        for i in range(n):
            start = max(0, i - window)
            if i == 0:
                avg[i] = vols[0]
            else:
                avg[i] = float(np.mean(vols[start:i]))
        return avg

    def _is_volume_confirmed(self, data: CandleData, idx: int, avg_vol: float) -> bool:
        vol = data[idx].volume
        if avg_vol <= 0 or vol <= 0:
            return False
        return bool(vol >= avg_vol * 1.15)

    def _prior_trend(self, data: CandleData, idx: int, atr_val: float) -> str:
        """
        Determine short-term prior trend strictly BEFORE candle `idx`.
        Uses net close displacement relative to ATR plus directional consistency.
        """
        lb = self.trend_lookback
        if idx < 3:
            return 'neutral'

        start = max(0, idx - lb)
        closes = [data[k].close for k in range(start, idx)]
        if len(closes) < 2:
            return 'neutral'

        net_move = closes[-1] - closes[0]
        scale = atr_val if atr_val > 0 else max(abs(closes[0]) * 0.002, 1e-6)
        up_steps = sum(1 for k in range(len(closes) - 1) if closes[k + 1] > closes[k])
        down_steps = sum(1 for k in range(len(closes) - 1) if closes[k + 1] < closes[k])
        steps = len(closes) - 1

        if net_move >= 0.6 * scale and up_steps >= max(1, steps * 0.5):
            return 'uptrend'
        if net_move <= -0.6 * scale and down_steps >= max(1, steps * 0.5):
            return 'downtrend'
        return 'neutral'

    def _score(
        self,
        name: str,
        geometry_bonus: float = 0.0,
        trend_aligned: bool = False,
        trend_opposed: bool = False,
        volume_confirmed: bool = False,
    ) -> float:
        base = self.BASE_CONFIDENCE.get(name, 0.55)
        score = base + geometry_bonus
        if trend_aligned:
            score += 0.08
        elif trend_opposed:
            score -= 0.12
        if volume_confirmed:
            score += 0.05
        return float(np.clip(score, 0.35, 0.96))

    # ------------------------------------------------------------------
    # Single-candle patterns
    # ------------------------------------------------------------------

    def _detect_single_candle_patterns(
        self,
        data: CandleData,
        idx: int,
        atr_val: float,
        trend_ctx: str,
        vol_ok: bool,
    ) -> List[PatternResult]:
        patterns: List[PatternResult] = []
        candle = data[idx]

        if candle.range <= 0:
            return patterns
        # Skip ultra-tiny noise candles compared to recent ATR
        if atr_val > 0 and candle.range < atr_val * self.min_range_atr_ratio:
            return patterns

        # 1. Doji family (mutually exclusive with Hammer / Shooting Star / Spinning Top)
        if self._is_doji(candle):
            if candle.lower_wick_ratio >= self.wick_threshold and candle.upper_wick_ratio <= 0.12:
                ptype = PatternType.BULLISH if trend_ctx != 'uptrend' else PatternType.NEUTRAL
                conf = self._score(
                    'dragonfly_doji',
                    geometry_bonus=(0.10 - candle.body_ratio) * 0.5,
                    trend_aligned=(trend_ctx == 'downtrend'),
                    volume_confirmed=vol_ok,
                )
                patterns.append(PatternResult(
                    name='dragonfly_doji',
                    pattern_type=ptype,
                    confidence=conf,
                    index=idx,
                    timestamp=candle.timestamp,
                    candles_involved=1,
                    entry_price=candle.high,
                    stop_loss=candle.low,
                    target=candle.high + candle.range,
                    description='Long lower rejection wick with tiny body at high',
                    trend_context=trend_ctx,
                    volume_confirmed=vol_ok,
                ))
            elif candle.upper_wick_ratio >= self.wick_threshold and candle.lower_wick_ratio <= 0.12:
                ptype = PatternType.BEARISH if trend_ctx != 'downtrend' else PatternType.NEUTRAL
                conf = self._score(
                    'gravestone_doji',
                    geometry_bonus=(0.10 - candle.body_ratio) * 0.5,
                    trend_aligned=(trend_ctx == 'uptrend'),
                    volume_confirmed=vol_ok,
                )
                patterns.append(PatternResult(
                    name='gravestone_doji',
                    pattern_type=ptype,
                    confidence=conf,
                    index=idx,
                    timestamp=candle.timestamp,
                    candles_involved=1,
                    entry_price=candle.low,
                    stop_loss=candle.high,
                    target=candle.low - candle.range,
                    description='Long upper rejection wick with tiny body at low',
                    trend_context=trend_ctx,
                    volume_confirmed=vol_ok,
                ))
            else:
                conf = self._score(
                    'doji',
                    geometry_bonus=(0.10 - candle.body_ratio) * 0.4,
                    volume_confirmed=vol_ok,
                )
                patterns.append(PatternResult(
                    name='doji',
                    pattern_type=PatternType.NEUTRAL,
                    confidence=conf,
                    index=idx,
                    timestamp=candle.timestamp,
                    candles_involved=1,
                    description='Indecision candle - watch for breakout direction',
                    trend_context=trend_ctx,
                    volume_confirmed=vol_ok,
                ))
            return patterns

        # 2. Hammer (after downtrend) / Hanging Man (after uptrend)
        if self._is_lower_wick_pin(candle):
            geom = (candle.lower_wick_ratio - self.wick_threshold) * 0.25
            if trend_ctx == 'uptrend':
                conf = self._score('hanging_man', geometry_bonus=geom, trend_aligned=True, volume_confirmed=vol_ok)
                patterns.append(PatternResult(
                    name='hanging_man',
                    pattern_type=PatternType.BEARISH,
                    confidence=conf,
                    index=idx,
                    timestamp=candle.timestamp,
                    candles_involved=1,
                    entry_price=candle.low,
                    stop_loss=candle.high,
                    target=candle.low - candle.range,
                    description='Bearish reversal warning after uptrend (Hanging Man)',
                    trend_context=trend_ctx,
                    volume_confirmed=vol_ok,
                ))
            elif trend_ctx == 'downtrend':
                conf = self._score('hammer', geometry_bonus=geom, trend_aligned=True, volume_confirmed=vol_ok)
                patterns.append(PatternResult(
                    name='hammer',
                    pattern_type=PatternType.BULLISH,
                    confidence=conf,
                    index=idx,
                    timestamp=candle.timestamp,
                    candles_involved=1,
                    entry_price=candle.high,
                    stop_loss=candle.low,
                    target=candle.high + candle.range * 1.5,
                    description='Bullish reversal after downtrend (Hammer)',
                    trend_context=trend_ctx,
                    volume_confirmed=vol_ok,
                ))
            else:
                # Neutral context: lower-confidence hammer only if lower wick is very pronounced (>= 2.5x body)
                if candle.body > 0 and candle.lower_wick >= 2.5 * candle.body:
                    conf = self._score('hammer', geometry_bonus=geom - 0.08, volume_confirmed=vol_ok)
                    patterns.append(PatternResult(
                        name='hammer',
                        pattern_type=PatternType.BULLISH,
                        confidence=conf,
                        index=idx,
                        timestamp=candle.timestamp,
                        candles_involved=1,
                        entry_price=candle.high,
                        stop_loss=candle.low,
                        target=candle.high + candle.range,
                        description='Hammer rejection candle (neutral prior trend)',
                        trend_context=trend_ctx,
                        volume_confirmed=vol_ok,
                    ))

        # 3. Shooting Star (after uptrend) / Inverted Hammer (after downtrend)
        if self._is_upper_wick_pin(candle):
            geom = (candle.upper_wick_ratio - self.wick_threshold) * 0.25
            if trend_ctx == 'uptrend':
                conf = self._score('shooting_star', geometry_bonus=geom, trend_aligned=True, volume_confirmed=vol_ok)
                patterns.append(PatternResult(
                    name='shooting_star',
                    pattern_type=PatternType.BEARISH,
                    confidence=conf,
                    index=idx,
                    timestamp=candle.timestamp,
                    candles_involved=1,
                    entry_price=candle.low,
                    stop_loss=candle.high,
                    target=candle.low - candle.range * 1.5,
                    description='Bearish reversal after uptrend (Shooting Star)',
                    trend_context=trend_ctx,
                    volume_confirmed=vol_ok,
                ))
            elif trend_ctx == 'downtrend':
                conf = self._score('inverted_hammer', geometry_bonus=geom, trend_aligned=True, volume_confirmed=vol_ok)
                patterns.append(PatternResult(
                    name='inverted_hammer',
                    pattern_type=PatternType.BULLISH,
                    confidence=conf,
                    index=idx,
                    timestamp=candle.timestamp,
                    candles_involved=1,
                    entry_price=candle.high,
                    stop_loss=candle.low,
                    target=candle.high + candle.range,
                    description='Potential bullish reversal after downtrend (Inverted Hammer)',
                    trend_context=trend_ctx,
                    volume_confirmed=vol_ok,
                ))
            else:
                if candle.body > 0 and candle.upper_wick >= 2.5 * candle.body:
                    conf = self._score('shooting_star', geometry_bonus=geom - 0.08, volume_confirmed=vol_ok)
                    patterns.append(PatternResult(
                        name='shooting_star',
                        pattern_type=PatternType.BEARISH,
                        confidence=conf,
                        index=idx,
                        timestamp=candle.timestamp,
                        candles_involved=1,
                        entry_price=candle.low,
                        stop_loss=candle.high,
                        target=candle.low - candle.range,
                        description='Upper wick rejection candle (neutral prior trend)',
                        trend_context=trend_ctx,
                        volume_confirmed=vol_ok,
                    ))

        # 4. Marubozu (bullish / bearish) - require meaningful size relative to ATR
        if self._is_marubozu(candle) and (atr_val <= 0 or candle.range >= atr_val * 0.85):
            if candle.is_bullish:
                name = 'marubozu_bullish'
                ptype = PatternType.BULLISH
                entry, sl, tgt = candle.close, candle.low, candle.close + candle.body
                desc = 'Strong bullish momentum candle with minimal wicks'
            else:
                name = 'marubozu_bearish'
                ptype = PatternType.BEARISH
                entry, sl, tgt = candle.close, candle.high, candle.close - candle.body
                desc = 'Strong bearish momentum candle with minimal wicks'
            conf = self._score(name, geometry_bonus=(candle.body_ratio - 0.80) * 0.4, volume_confirmed=vol_ok)
            patterns.append(PatternResult(
                name=name,
                pattern_type=ptype,
                confidence=conf,
                index=idx,
                timestamp=candle.timestamp,
                candles_involved=1,
                entry_price=entry,
                stop_loss=sl,
                target=tgt,
                description=desc,
                trend_context=trend_ctx,
                volume_confirmed=vol_ok,
            ))

        # 4b. Belt Hold (single-candle open-at-extreme reversal, mutually exclusive with Marubozu)
        if not patterns and (atr_val <= 0 or candle.range >= atr_val * 0.85):
            if (
                candle.is_bullish
                and trend_ctx != 'uptrend'
                and candle.body_ratio >= 0.70
                and candle.lower_wick_ratio <= 0.04
                and 0.05 < candle.upper_wick_ratio <= 0.28
            ):
                conf = self._score(
                    'belt_hold_bullish',
                    geometry_bonus=(candle.body_ratio - 0.70) * 0.3,
                    trend_aligned=(trend_ctx == 'downtrend'),
                    volume_confirmed=vol_ok,
                )
                patterns.append(PatternResult(
                    name='belt_hold_bullish',
                    pattern_type=PatternType.BULLISH,
                    confidence=conf,
                    index=idx,
                    timestamp=candle.timestamp,
                    candles_involved=1,
                    entry_price=candle.close,
                    stop_loss=candle.low,
                    target=candle.close + candle.body,
                    description='Bullish Belt Hold opening at session low and rallying strongly',
                    trend_context=trend_ctx,
                    volume_confirmed=vol_ok,
                ))
            elif (
                candle.is_bearish
                and trend_ctx != 'downtrend'
                and candle.body_ratio >= 0.70
                and candle.upper_wick_ratio <= 0.04
                and 0.05 < candle.lower_wick_ratio <= 0.28
            ):
                conf = self._score(
                    'belt_hold_bearish',
                    geometry_bonus=(candle.body_ratio - 0.70) * 0.3,
                    trend_aligned=(trend_ctx == 'uptrend'),
                    volume_confirmed=vol_ok,
                )
                patterns.append(PatternResult(
                    name='belt_hold_bearish',
                    pattern_type=PatternType.BEARISH,
                    confidence=conf,
                    index=idx,
                    timestamp=candle.timestamp,
                    candles_involved=1,
                    entry_price=candle.close,
                    stop_loss=candle.high,
                    target=candle.close - candle.body,
                    description='Bearish Belt Hold opening at session high and selling off strongly',
                    trend_context=trend_ctx,
                    volume_confirmed=vol_ok,
                ))

        # 5. Spinning Top (balanced wicks, small body, not already a pin/doji)
        if not patterns and self._is_spinning_top(candle):
            conf = self._score('spinning_top', volume_confirmed=vol_ok)
            patterns.append(PatternResult(
                name='spinning_top',
                pattern_type=PatternType.NEUTRAL,
                confidence=conf,
                index=idx,
                timestamp=candle.timestamp,
                candles_involved=1,
                description='Balanced wicks and small body indicating indecision',
                trend_context=trend_ctx,
                volume_confirmed=vol_ok,
            ))

        return patterns

    # ------------------------------------------------------------------
    # Dual-candle patterns
    # ------------------------------------------------------------------

    def _detect_dual_candle_patterns(
        self,
        data: CandleData,
        idx: int,
        atr_val: float,
        trend_ctx: str,
        vol_ok: bool,
    ) -> List[PatternResult]:
        patterns: List[PatternResult] = []
        prev = data[idx - 1]
        curr = data[idx]

        if prev.range <= 0 or curr.range <= 0:
            return patterns

        # Trend context strictly before the 2-candle pattern starts
        prior_ctx = self._prior_trend(data, idx - 1, atr_val)

        # 1. Bullish / Bearish Engulfing
        engulfing = self._detect_engulfing(prev, curr, atr_val)
        if engulfing:
            is_bull = engulfing == 'bullish_engulfing'
            aligned = (is_bull and prior_ctx == 'downtrend') or (not is_bull and prior_ctx == 'uptrend')
            opposed = (is_bull and prior_ctx == 'uptrend') or (not is_bull and prior_ctx == 'downtrend')
            sl = min(prev.low, curr.low) if is_bull else max(prev.high, curr.high)
            risk = abs(curr.close - sl)
            tgt = curr.close + risk * 1.5 if is_bull else curr.close - risk * 1.5
            body_bonus = min(0.08, max(0.0, (curr.body / max(prev.body, 1e-6) - 1.1) * 0.05))
            conf = self._score(
                engulfing,
                geometry_bonus=body_bonus,
                trend_aligned=aligned,
                trend_opposed=opposed,
                volume_confirmed=vol_ok,
            )
            patterns.append(PatternResult(
                name=engulfing,
                pattern_type=PatternType.BULLISH if is_bull else PatternType.BEARISH,
                confidence=conf,
                index=idx,
                timestamp=curr.timestamp,
                candles_involved=2,
                entry_price=curr.close,
                stop_loss=sl,
                target=tgt,
                description='Strong two-candle engulfing reversal',
                trend_context=prior_ctx,
                volume_confirmed=vol_ok,
            ))

        # 2. Tweezer Top / Bottom
        tweezer = self._detect_tweezer(prev, curr, atr_val, prior_ctx)
        if tweezer:
            is_bull = tweezer == 'tweezer_bottom'
            sl = min(prev.low, curr.low) if is_bull else max(prev.high, curr.high)
            risk = abs(curr.close - sl)
            tgt = curr.close + risk * 1.5 if is_bull else curr.close - risk * 1.5
            aligned = (is_bull and prior_ctx == 'downtrend') or (not is_bull and prior_ctx == 'uptrend')
            conf = self._score(tweezer, trend_aligned=aligned, volume_confirmed=vol_ok)
            patterns.append(PatternResult(
                name=tweezer,
                pattern_type=PatternType.BULLISH if is_bull else PatternType.BEARISH,
                confidence=conf,
                index=idx,
                timestamp=curr.timestamp,
                candles_involved=2,
                entry_price=curr.close,
                stop_loss=sl,
                target=tgt,
                description='Matching extreme rejection across two candles',
                trend_context=prior_ctx,
                volume_confirmed=vol_ok,
            ))

        # 3. Bullish / Bearish Harami
        harami = self._detect_harami(prev, curr, atr_val)
        if harami:
            is_bull = harami == 'bullish_harami'
            aligned = (is_bull and prior_ctx == 'downtrend') or (not is_bull and prior_ctx == 'uptrend')
            sl = prev.low if is_bull else prev.high
            risk = abs(curr.close - sl)
            tgt = curr.close + risk * 1.5 if is_bull else curr.close - risk * 1.5
            conf = self._score(harami, trend_aligned=aligned, volume_confirmed=vol_ok)
            patterns.append(PatternResult(
                name=harami,
                pattern_type=PatternType.BULLISH if is_bull else PatternType.BEARISH,
                confidence=conf,
                index=idx,
                timestamp=curr.timestamp,
                candles_involved=2,
                entry_price=curr.close,
                stop_loss=sl,
                target=tgt,
                description='Inside-body reversal setup (Harami)',
                trend_context=prior_ctx,
                volume_confirmed=vol_ok,
            ))

        # 4. Piercing Line / Dark Cloud Cover
        pierce = self._detect_piercing_or_dark_cloud(prev, curr, atr_val, prior_ctx)
        if pierce:
            is_bull = pierce == 'piercing_line'
            sl = min(prev.low, curr.low) if is_bull else max(prev.high, curr.high)
            risk = abs(curr.close - sl)
            tgt = curr.close + risk * 1.5 if is_bull else curr.close - risk * 1.5
            aligned = (is_bull and prior_ctx == 'downtrend') or (not is_bull and prior_ctx == 'uptrend')
            conf = self._score(pierce, trend_aligned=aligned, volume_confirmed=vol_ok)
            patterns.append(PatternResult(
                name=pierce,
                pattern_type=PatternType.BULLISH if is_bull else PatternType.BEARISH,
                confidence=conf,
                index=idx,
                timestamp=curr.timestamp,
                candles_involved=2,
                entry_price=curr.close,
                stop_loss=sl,
                target=tgt,
                description='Deep counter-trend body penetration past midpoint',
                trend_context=prior_ctx,
                volume_confirmed=vol_ok,
            ))

        # 5. Bullish / Bearish Kicker (abrupt gap reversal past prior open)
        kicker = self._detect_kicker(prev, curr, atr_val)
        if kicker:
            is_bull = kicker == 'kicker_bullish'
            sl = curr.low if is_bull else curr.high
            risk = abs(curr.close - sl)
            tgt = curr.close + max(risk * 1.5, curr.body) if is_bull else curr.close - max(risk * 1.5, curr.body)
            aligned = (is_bull and prior_ctx == 'downtrend') or (not is_bull and prior_ctx == 'uptrend')
            conf = self._score(kicker, trend_aligned=aligned, volume_confirmed=vol_ok)
            patterns.append(PatternResult(
                name=kicker,
                pattern_type=PatternType.BULLISH if is_bull else PatternType.BEARISH,
                confidence=conf,
                index=idx,
                timestamp=curr.timestamp,
                candles_involved=2,
                entry_price=curr.close,
                stop_loss=sl,
                target=tgt,
                description='Sharp gap reversal opening past prior candle open (Kicker)',
                trend_context=prior_ctx,
                volume_confirmed=vol_ok,
            ))

        return patterns
    # ------------------------------------------------------------------

    def _detect_triple_candle_patterns(
        self,
        data: CandleData,
        idx: int,
        atr_val: float,
        trend_ctx: str,
        vol_ok: bool,
    ) -> List[PatternResult]:
        patterns: List[PatternResult] = []
        c1, c2, c3 = data[idx - 2], data[idx - 1], data[idx]

        if c1.range <= 0 or c3.range <= 0:
            return patterns

        prior_ctx = self._prior_trend(data, idx - 2, atr_val)

        # 1. Morning Star / Evening Star
        star = self._detect_morning_evening_star(c1, c2, c3, atr_val)
        if star:
            is_bull = star == 'morning_star'
            aligned = (is_bull and prior_ctx == 'downtrend') or (not is_bull and prior_ctx == 'uptrend')
            sl = min(c1.low, c2.low, c3.low) if is_bull else max(c1.high, c2.high, c3.high)
            risk = abs(c3.close - sl)
            tgt = c3.close + risk * 1.5 if is_bull else c3.close - risk * 1.5
            conf = self._score(star, trend_aligned=aligned, volume_confirmed=vol_ok)
            patterns.append(PatternResult(
                name=star,
                pattern_type=PatternType.BULLISH if is_bull else PatternType.BEARISH,
                confidence=conf,
                index=idx,
                timestamp=c3.timestamp,
                candles_involved=3,
                entry_price=c3.close,
                stop_loss=sl,
                target=tgt,
                description='Three-candle star reversal pattern',
                trend_context=prior_ctx,
                volume_confirmed=vol_ok,
            ))

        # 2. Three White Soldiers / Three Black Crows
        soldiers = self._detect_three_soldiers_crows(c1, c2, c3, atr_val)
        if soldiers:
            is_bull = soldiers == 'three_white_soldiers'
            sl = c1.low if is_bull else c1.high
            risk = abs(c3.close - sl)
            tgt = c3.close + risk * 1.2 if is_bull else c3.close - risk * 1.2
            conf = self._score(soldiers, trend_aligned=True, volume_confirmed=vol_ok)
            patterns.append(PatternResult(
                name=soldiers,
                pattern_type=PatternType.BULLISH if is_bull else PatternType.BEARISH,
                confidence=conf,
                index=idx,
                timestamp=c3.timestamp,
                candles_involved=3,
                entry_price=c3.close,
                stop_loss=sl,
                target=tgt,
                description='Three consecutive strong directional candles',
                trend_context=prior_ctx,
                volume_confirmed=vol_ok,
            ))

        # 3. Three Inside Up / Three Inside Down
        inside = self._detect_three_inside(c1, c2, c3, atr_val)
        if inside:
            is_bull = inside == 'three_inside_up'
            aligned = (is_bull and prior_ctx == 'downtrend') or (not is_bull and prior_ctx == 'uptrend')
            sl = min(c1.low, c2.low) if is_bull else max(c1.high, c2.high)
            risk = abs(c3.close - sl)
            tgt = c3.close + risk * 1.5 if is_bull else c3.close - risk * 1.5
            conf = self._score(inside, trend_aligned=aligned, volume_confirmed=vol_ok)
            patterns.append(PatternResult(
                name=inside,
                pattern_type=PatternType.BULLISH if is_bull else PatternType.BEARISH,
                confidence=conf,
                index=idx,
                timestamp=c3.timestamp,
                candles_involved=3,
                entry_price=c3.close,
                stop_loss=sl,
                target=tgt,
                description='Confirmed Harami breakout (Three Inside)',
                trend_context=prior_ctx,
                volume_confirmed=vol_ok,
            ))

        # 4. Three Outside Up / Three Outside Down (confirmed engulfing)
        outside = self._detect_three_outside(c1, c2, c3, atr_val)
        if outside:
            is_bull = outside == 'three_outside_up'
            aligned = (is_bull and prior_ctx == 'downtrend') or (not is_bull and prior_ctx == 'uptrend')
            sl = min(c1.low, c2.low) if is_bull else max(c1.high, c2.high)
            risk = abs(c3.close - sl)
            tgt = c3.close + risk * 1.5 if is_bull else c3.close - risk * 1.5
            conf = self._score(outside, trend_aligned=aligned, volume_confirmed=vol_ok)
            patterns.append(PatternResult(
                name=outside,
                pattern_type=PatternType.BULLISH if is_bull else PatternType.BEARISH,
                confidence=conf,
                index=idx,
                timestamp=c3.timestamp,
                candles_involved=3,
                entry_price=c3.close,
                stop_loss=sl,
                target=tgt,
                description='Confirmed Engulfing reversal (Three Outside)',
                trend_context=prior_ctx,
                volume_confirmed=vol_ok,
            ))

        # 5. Bullish / Bearish Tri-Star (three consecutive Dojis with middle star gap)
        tristar = self._detect_tristar(c1, c2, c3, prior_ctx)
        if tristar:
            is_bull = tristar == 'tristar_bullish'
            aligned = (is_bull and prior_ctx == 'downtrend') or (not is_bull and prior_ctx == 'uptrend')
            sl = min(c1.low, c2.low, c3.low) if is_bull else max(c1.high, c2.high, c3.high)
            risk = max(abs(c3.close - sl), atr_val if atr_val > 0 else c3.range)
            tgt = c3.close + risk * 1.5 if is_bull else c3.close - risk * 1.5
            conf = self._score(tristar, trend_aligned=aligned, volume_confirmed=vol_ok)
            patterns.append(PatternResult(
                name=tristar,
                pattern_type=PatternType.BULLISH if is_bull else PatternType.BEARISH,
                confidence=conf,
                index=idx,
                timestamp=c3.timestamp,
                candles_involved=3,
                entry_price=c3.close,
                stop_loss=sl,
                target=tgt,
                description='Rare three-Doji exhaustion reversal (Tri-Star)',
                trend_context=prior_ctx,
                volume_confirmed=vol_ok,
            ))

        # 6. Bullish / Bearish Abandoned Baby (strict shadow-gapped Doji island)
        baby = self._detect_abandoned_baby(c1, c2, c3, atr_val)
        if baby:
            is_bull = baby == 'abandoned_baby_bullish'
            aligned = (is_bull and prior_ctx == 'downtrend') or (not is_bull and prior_ctx == 'uptrend')
            sl = c2.low if is_bull else c2.high
            risk = abs(c3.close - sl)
            tgt = c3.close + risk * 1.5 if is_bull else c3.close - risk * 1.5
            conf = self._score(baby, trend_aligned=aligned, volume_confirmed=vol_ok)
            patterns.append(PatternResult(
                name=baby,
                pattern_type=PatternType.BULLISH if is_bull else PatternType.BEARISH,
                confidence=conf,
                index=idx,
                timestamp=c3.timestamp,
                candles_involved=3,
                entry_price=c3.close,
                stop_loss=sl,
                target=tgt,
                description='Strict shadow-gapped Doji reversal (Abandoned Baby)',
                trend_context=prior_ctx,
                volume_confirmed=vol_ok,
            ))

        return patterns

    # ------------------------------------------------------------------
    # Five-candle continuation patterns
    # ------------------------------------------------------------------

    def _detect_five_candle_patterns(
        self,
        data: CandleData,
        idx: int,
        atr_val: float,
        trend_ctx: str,
        vol_ok: bool,
    ) -> List[PatternResult]:
        patterns: List[PatternResult] = []
        c1, c2, c3, c4, c5 = data[idx - 4], data[idx - 3], data[idx - 2], data[idx - 1], data[idx]
        if c1.range <= 0 or c5.range <= 0:
            return patterns

        prior_ctx = self._prior_trend(data, idx - 4, atr_val)

        # 1. Rising / Falling Three Methods
        three_m = self._detect_three_methods(c1, c2, c3, c4, c5, atr_val)
        if three_m:
            is_bull = three_m == 'rising_three_methods'
            aligned = (is_bull and prior_ctx == 'uptrend') or (not is_bull and prior_ctx == 'downtrend')
            sl = min(c1.low, c2.low, c3.low, c4.low) if is_bull else max(c1.high, c2.high, c3.high, c4.high)
            risk = abs(c5.close - sl)
            tgt = c5.close + risk * 1.5 if is_bull else c5.close - risk * 1.5
            conf = self._score(three_m, trend_aligned=aligned, volume_confirmed=vol_ok)
            patterns.append(PatternResult(
                name=three_m,
                pattern_type=PatternType.BULLISH if is_bull else PatternType.BEARISH,
                confidence=conf,
                index=idx,
                timestamp=c5.timestamp,
                candles_involved=5,
                entry_price=c5.close,
                stop_loss=sl,
                target=tgt,
                description='Five-candle trend continuation pause & breakout (Three Methods)',
                trend_context=prior_ctx,
                volume_confirmed=vol_ok,
            ))
            return patterns

        # 2. Bullish / Bearish Mat Hold (stronger gapped variant of Three Methods)
        mat = self._detect_mat_hold(c1, c2, c3, c4, c5, atr_val)
        if mat:
            is_bull = mat == 'mat_hold_bullish'
            aligned = (is_bull and prior_ctx == 'uptrend') or (not is_bull and prior_ctx == 'downtrend')
            sl = min(c1.low, c2.low, c3.low, c4.low) if is_bull else max(c1.high, c2.high, c3.high, c4.high)
            risk = abs(c5.close - sl)
            tgt = c5.close + risk * 1.5 if is_bull else c5.close - risk * 1.5
            conf = self._score(mat, trend_aligned=aligned, volume_confirmed=vol_ok)
            patterns.append(PatternResult(
                name=mat,
                pattern_type=PatternType.BULLISH if is_bull else PatternType.BEARISH,
                confidence=conf,
                index=idx,
                timestamp=c5.timestamp,
                candles_involved=5,
                entry_price=c5.close,
                stop_loss=sl,
                target=tgt,
                description='Five-candle gapped continuation pattern (Mat Hold)',
                trend_context=prior_ctx,
                volume_confirmed=vol_ok,
            ))

        return patterns
    # ------------------------------------------------------------------

    def _is_doji(self, candle: Candle) -> bool:
        return candle.range > 0 and candle.body_ratio < 0.10

    def _is_lower_wick_pin(self, candle: Candle) -> bool:
        return (
            0.10 <= candle.body_ratio < self.body_threshold
            and candle.lower_wick_ratio >= self.wick_threshold
            and candle.upper_wick_ratio <= 0.12
            and candle.lower_wick >= 2.0 * candle.body
        )

    def _is_upper_wick_pin(self, candle: Candle) -> bool:
        return (
            0.10 <= candle.body_ratio < self.body_threshold
            and candle.upper_wick_ratio >= self.wick_threshold
            and candle.lower_wick_ratio <= 0.12
            and candle.upper_wick >= 2.0 * candle.body
        )

    def _is_hammer(self, candle: Candle) -> bool:
        return self._is_lower_wick_pin(candle)

    def _is_inverted_hammer(self, candle: Candle) -> bool:
        return self._is_upper_wick_pin(candle)

    def _is_shooting_star(self, candle: Candle) -> bool:
        return self._is_upper_wick_pin(candle)

    def _is_marubozu(self, candle: Candle, wick_thresh: float = 0.05) -> bool:
        return (
            candle.upper_wick_ratio <= wick_thresh
            and candle.lower_wick_ratio <= wick_thresh
            and candle.body_ratio >= 0.80
        )

    def _is_spinning_top(self, candle: Candle) -> bool:
        return (
            0.10 <= candle.body_ratio <= 0.30
            and candle.upper_wick_ratio >= 0.25
            and candle.lower_wick_ratio >= 0.25
            and abs(candle.upper_wick_ratio - candle.lower_wick_ratio) <= 0.25
        )

    def _detect_engulfing(self, prev: Candle, curr: Candle, atr_val: float = 0.0) -> Optional[str]:
        if prev.body <= 0 or curr.body <= 0:
            return None
        # Require prev candle to not be a tiny noise doji and curr body to meaningfully exceed prev body
        if prev.body_ratio < 0.20 or curr.body_ratio < 0.45:
            return None
        if atr_val > 0 and curr.body < atr_val * 0.45:
            return None
        if curr.body < prev.body * 1.05:
            return None

        prev_low_b = min(prev.open, prev.close)
        prev_high_b = max(prev.open, prev.close)
        curr_low_b = min(curr.open, curr.close)
        curr_high_b = max(curr.open, curr.close)

        strict_engulf = (
            curr_low_b <= prev_low_b
            and curr_high_b >= prev_high_b
            and (curr_low_b < prev_low_b or curr_high_b > prev_high_b)
        )
        if not strict_engulf:
            return None

        if prev.is_bearish and curr.is_bullish:
            return 'bullish_engulfing'
        if prev.is_bullish and curr.is_bearish:
            return 'bearish_engulfing'
        return None

    def _detect_tweezer(
        self,
        prev: Candle,
        curr: Candle,
        atr_val: float = 0.0,
        prior_ctx: str = 'neutral',
    ) -> Optional[str]:
        price_range = max(prev.high, curr.high) - min(prev.low, curr.low)
        if price_range <= 0:
            return None

        tol = min(atr_val * 0.12, price_range * 0.06) if atr_val > 0 else price_range * 0.05
        tol = max(tol, (prev.close + curr.close) * 0.5 * 0.0005)

        if abs(prev.high - curr.high) <= tol and prev.is_bullish and curr.is_bearish:
            if prior_ctx != 'downtrend':
                return 'tweezer_top'

        if abs(prev.low - curr.low) <= tol and prev.is_bearish and curr.is_bullish:
            if prior_ctx != 'uptrend':
                return 'tweezer_bottom'

        return None

    def _detect_harami(self, prev: Candle, curr: Candle, atr_val: float = 0.0) -> Optional[str]:
        if prev.body <= 0 or curr.body <= 0:
            return None
        if prev.body_ratio < 0.45:
            return None
        if atr_val > 0 and prev.body < atr_val * 0.55:
            return None
        if curr.body / prev.body > 0.60:
            return None

        prev_low_b = min(prev.open, prev.close)
        prev_high_b = max(prev.open, prev.close)
        curr_low_b = min(curr.open, curr.close)
        curr_high_b = max(curr.open, curr.close)

        if curr_low_b >= prev_low_b and curr_high_b <= prev_high_b and (
            curr_low_b > prev_low_b or curr_high_b < prev_high_b
        ):
            if prev.is_bearish and curr.is_bullish:
                return 'bullish_harami'
            if prev.is_bullish and curr.is_bearish:
                return 'bearish_harami'
        return None

    def _detect_piercing_or_dark_cloud(
        self,
        prev: Candle,
        curr: Candle,
        atr_val: float = 0.0,
        prior_ctx: str = 'neutral',
    ) -> Optional[str]:
        if prev.body <= 0 or curr.body <= 0:
            return None
        if prev.body_ratio < 0.50 or curr.body_ratio < 0.45:
            return None
        if atr_val > 0 and prev.body < atr_val * 0.55:
            return None

        prev_mid = (prev.open + prev.close) / 2.0

        # Piercing line: bearish prev, curr opens at/below prev close (ideally below low),
        # closes above midpoint of prev body but below prev open (otherwise it's engulfing)
        if prev.is_bearish and curr.is_bullish and prior_ctx != 'uptrend':
            if curr.open <= prev.close and prev_mid < curr.close < prev.open:
                return 'piercing_line'

        # Dark cloud cover: bullish prev, curr opens at/above prev close (ideally above high),
        # closes below midpoint of prev body but above prev open (otherwise it's engulfing)
        if prev.is_bullish and curr.is_bearish and prior_ctx != 'downtrend':
            if curr.open >= prev.close and prev.open < curr.close < prev_mid:
                return 'dark_cloud_cover'

        return None

    def _detect_morning_evening_star(
        self,
        c1: Candle,
        c2: Candle,
        c3: Candle,
        atr_val: float = 0.0,
    ) -> Optional[str]:
        if c1.body <= 0 or c3.body <= 0:
            return None
        if c1.body_ratio < 0.45 or c3.body_ratio < 0.45:
            return None
        if atr_val > 0 and (c1.body < atr_val * 0.50 or c3.body < atr_val * 0.45):
            return None

        # Middle candle must be a small star relative to c1 and its own range
        if c2.body / c1.body > 0.35 or c2.body_ratio > 0.40:
            return None

        c1_mid = (c1.open + c1.close) / 2.0
        c2_body_mid = (c2.open + c2.close) / 2.0

        if c1.is_bearish and c3.is_bullish:
            # Star body should sit in the lower portion near/below c1 close
            if c2_body_mid <= c1_mid and c3.close > c1_mid:
                return 'morning_star'

        if c1.is_bullish and c3.is_bearish:
            if c2_body_mid >= c1_mid and c3.close < c1_mid:
                return 'evening_star'

        return None

    def _detect_three_soldiers_crows(
        self,
        c1: Candle,
        c2: Candle,
        c3: Candle,
        atr_val: float = 0.0,
    ) -> Optional[str]:
        # Each candle must have a substantial directional body
        for c in (c1, c2, c3):
            if c.body_ratio < 0.50:
                return None
            if atr_val > 0 and c.body < atr_val * 0.40:
                return None

        if c1.is_bullish and c2.is_bullish and c3.is_bullish:
            closes_rising = c3.close > c2.close > c1.close
            opens_rising = c3.open > c2.open > c1.open
            small_upper_wicks = all(c.upper_wick_ratio <= 0.30 for c in (c1, c2, c3))
            opens_near_body = (c2.open >= c1.open) and (c3.open >= c2.open)
            if closes_rising and opens_rising and small_upper_wicks and opens_near_body:
                return 'three_white_soldiers'

        if c1.is_bearish and c2.is_bearish and c3.is_bearish:
            closes_falling = c3.close < c2.close < c1.close
            opens_falling = c3.open < c2.open < c1.open
            small_lower_wicks = all(c.lower_wick_ratio <= 0.30 for c in (c1, c2, c3))
            opens_near_body = (c2.open <= c1.open) and (c3.open <= c2.open)
            if closes_falling and opens_falling and small_lower_wicks and opens_near_body:
                return 'three_black_crows'

        return None

    def _detect_three_inside(
        self,
        c1: Candle,
        c2: Candle,
        c3: Candle,
        atr_val: float = 0.0,
    ) -> Optional[str]:
        harami = self._detect_harami(c1, c2, atr_val)
        if harami == 'bullish_harami' and c3.is_bullish and c3.close > c1.open:
            return 'three_inside_up'
        if harami == 'bearish_harami' and c3.is_bearish and c3.close < c1.open:
            return 'three_inside_down'
        return None

    def _detect_three_outside(
        self,
        c1: Candle,
        c2: Candle,
        c3: Candle,
        atr_val: float = 0.0,
    ) -> Optional[str]:
        engulf = self._detect_engulfing(c1, c2, atr_val)
        if engulf == 'bullish_engulfing' and c3.is_bullish and c3.close > c2.close:
            return 'three_outside_up'
        if engulf == 'bearish_engulfing' and c3.is_bearish and c3.close < c2.close:
            return 'three_outside_down'
        return None

    def _detect_kicker(
        self,
        prev: Candle,
        curr: Candle,
        atr_val: float = 0.0,
    ) -> Optional[str]:
        if prev.body_ratio < 0.50 or curr.body_ratio < 0.50:
            return None
        if atr_val > 0 and (prev.body < atr_val * 0.50 or curr.body < atr_val * 0.50):
            return None
        if prev.is_bearish and curr.is_bullish and curr.open > prev.open and curr.lower_wick_ratio <= 0.15:
            return 'kicker_bullish'
        if prev.is_bullish and curr.is_bearish and curr.open < prev.open and curr.upper_wick_ratio <= 0.15:
            return 'kicker_bearish'
        return None

    def _detect_tristar(
        self,
        c1: Candle,
        c2: Candle,
        c3: Candle,
        prior_ctx: str = 'neutral',
    ) -> Optional[str]:
        if not (self._is_doji(c1) and self._is_doji(c2) and self._is_doji(c3)):
            return None
        c1_lo, c1_hi = min(c1.open, c1.close), max(c1.open, c1.close)
        c2_lo, c2_hi = min(c2.open, c2.close), max(c2.open, c2.close)
        c3_lo, c3_hi = min(c3.open, c3.close), max(c3.open, c3.close)
        if c2_hi < c1_lo and c2_hi < c3_lo and prior_ctx != 'uptrend':
            return 'tristar_bullish'
        if c2_lo > c1_hi and c2_lo > c3_hi and prior_ctx != 'downtrend':
            return 'tristar_bearish'
        return None

    def _detect_abandoned_baby(
        self,
        c1: Candle,
        c2: Candle,
        c3: Candle,
        atr_val: float = 0.0,
    ) -> Optional[str]:
        if c1.body_ratio < 0.45 or c3.body_ratio < 0.45 or not self._is_doji(c2):
            return None
        if atr_val > 0 and (c1.body < atr_val * 0.45 or c3.body < atr_val * 0.45):
            return None
        if c1.is_bearish and c3.is_bullish and c2.high < c1.low and c3.low > c2.high:
            return 'abandoned_baby_bullish'
        if c1.is_bullish and c3.is_bearish and c2.low > c1.high and c3.high < c2.low:
            return 'abandoned_baby_bearish'
        return None

    def _detect_three_methods(
        self,
        c1: Candle,
        c2: Candle,
        c3: Candle,
        c4: Candle,
        c5: Candle,
        atr_val: float = 0.0,
    ) -> Optional[str]:
        if c1.body_ratio < 0.55 or c5.body_ratio < 0.50:
            return None
        if atr_val > 0 and (c1.body < atr_val * 0.60 or c5.body < atr_val * 0.50):
            return None
        mids = (c2, c3, c4)
        if any(m.body > c1.body * 0.55 for m in mids):
            return None
        # All 3 middle candles stay contained inside c1's high-low range
        if any(m.high > c1.high or m.low < c1.low for m in mids):
            return None

        if c1.is_bullish and c5.is_bullish:
            # Middle candles drift down (at least 2 bearish or net lower close) and c5 breaks above c1 close
            bear_count = sum(1 for m in mids if m.is_bearish)
            if bear_count >= 2 and c4.close <= c2.open and c5.close > c1.close:
                return 'rising_three_methods'
        if c1.is_bearish and c5.is_bearish:
            bull_count = sum(1 for m in mids if m.is_bullish)
            if bull_count >= 2 and c4.close >= c2.open and c5.close < c1.close:
                return 'falling_three_methods'
        return None

    def _detect_mat_hold(
        self,
        c1: Candle,
        c2: Candle,
        c3: Candle,
        c4: Candle,
        c5: Candle,
        atr_val: float = 0.0,
    ) -> Optional[str]:
        if c1.body_ratio < 0.55 or c5.body_ratio < 0.50:
            return None
        if atr_val > 0 and (c1.body < atr_val * 0.60 or c5.body < atr_val * 0.50):
            return None
        mids = (c2, c3, c4)
        if any(m.body > c1.body * 0.55 for m in mids):
            return None

        if c1.is_bullish and c5.is_bullish and c2.is_bearish:
            # C2 gaps up (opens >= c1.close), small pullback stays above c1.low, C5 breaks above all highs
            if c2.open >= c1.close and all(m.low > c1.low for m in mids):
                if c5.close > max(c1.high, c2.high, c3.high, c4.high):
                    return 'mat_hold_bullish'
        if c1.is_bearish and c5.is_bearish and c2.is_bullish:
            if c2.open <= c1.close and all(m.high < c1.high for m in mids):
                if c5.close < min(c1.low, c2.low, c3.low, c4.low):
                    return 'mat_hold_bearish'
        return None

    def get_pattern_features(self, candle: Candle) -> Dict[str, float]:
        return {
            'body_ratio': candle.body_ratio,
            'upper_wick_ratio': candle.upper_wick_ratio,
            'lower_wick_ratio': candle.lower_wick_ratio,
            'is_bullish': 1.0 if candle.is_bullish else 0.0,
            'is_doji': 1.0 if self._is_doji(candle) else 0.0,
            'is_hammer': 1.0 if self._is_hammer(candle) else 0.0,
            'is_shooting_star': 1.0 if self._is_shooting_star(candle) else 0.0,
        }
