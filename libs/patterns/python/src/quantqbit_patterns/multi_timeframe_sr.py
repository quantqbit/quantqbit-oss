"""
Top-Down Multi-Timeframe Auto Support & Resistance (Candle Body-Start Method).

Methodology:
1. Start on Monthly (1M) candles and identify the strongest S/R anchor levels drawn through
   candle body starts (max(open, close) at resistance turns, min(open, close) at support turns).
2. Switch to Weekly (1W) candles: refine/adjust each Monthly level inside its reaction zone to
   snap onto the densest Weekly candle body-start cluster, and discover strong Weekly-only levels.
3. Switch to Daily (1D) candles: further refine/adjust Monthly & Weekly levels onto exact Daily
   candle body starts, and discover Daily-only levels.
4. Optionally switch to the active lower/intraday chart timeframe (e.g. 1h, 15m, 5m) to fine-tune
   nearby levels through intraday candle body starts and surface local intraday S/R.
"""

from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional

import numpy as np
import pandas as pd

TF_WEIGHTS = {
    '1M': 40.0,
    '1W': 28.0,
    '1D': 18.0,
    'intraday': 10.0,
}


@dataclass
class MTFSRLevel:
    price: float
    original_price: float
    origin_timeframe: str                 # '1M', '1W', '1D', or intraday tf string
    zone_low: float
    zone_high: float
    role: str                             # 'support' or 'resistance'
    touches: int = 1
    body_touches: int = 1
    wick_rejections: int = 0
    flipped: bool = False
    strength: float = 0.0
    refined_by: List[str] = field(default_factory=list)
    refinement_history: List[Dict[str, Any]] = field(default_factory=list)
    sides_seen: set = field(default_factory=set)

    def to_dict(self) -> Dict[str, Any]:
        return {
            'price': round(float(self.price), 2),
            'original_price': round(float(self.original_price), 2),
            'adjustment': round(float(self.price - self.original_price), 2),
            'origin_timeframe': self.origin_timeframe,
            'zone_low': round(float(self.zone_low), 2),
            'zone_high': round(float(self.zone_high), 2),
            'type': self.role,
            'touches': int(self.touches),
            'body_touches': int(self.body_touches),
            'wick_rejections': int(self.wick_rejections),
            'flipped': bool(self.flipped),
            'strength': round(float(self.strength), 1),
            'refined_by': list(self.refined_by),
            'refinement_history': list(self.refinement_history),
            'method': 'mtf_candle_body_start',
        }


class MultiTimeframeAutoSR:
    """
    Top-down Monthly -> Weekly -> Daily -> Intraday Auto Support & Resistance engine
    using the candle body-start method.
    """

    def __init__(
        self,
        max_supports: int = 6,
        max_resistances: int = 6,
    ):
        self.max_supports = max_supports
        self.max_resistances = max_resistances

    # ------------------------------------------------------------------
    # Public API
    # ------------------------------------------------------------------

    def compute(
        self,
        daily_df: pd.DataFrame,
        intraday_df: Optional[pd.DataFrame] = None,
        intraday_tf: Optional[str] = None,
        current_price: Optional[float] = None,
    ) -> Dict[str, Any]:
        """
        Compute top-down S/R levels from a Daily OHLCV DataFrame (and optional intraday DataFrame).

        Args:
            daily_df: DataFrame with columns [date/timestamp, open, high, low, close, (volume)]
            intraday_df: Optional lower-timeframe OHLCV DataFrame for fine-tuning
            intraday_tf: Label of intraday timeframe (e.g. '15min', '5min')
            current_price: Optional reference price for support/resistance classification
        """
        ddf = self._normalize_df(daily_df)
        if ddf.empty:
            return {
                'support': [],
                'resistance': [],
                'all_levels': [],
                'current_price': current_price,
                'timeframes_used': [],
                'candle_counts': {},
            }

        monthly_df = self._resample_ohlcv(ddf, 'M')
        weekly_df = self._resample_ohlcv(ddf, 'W')

        idf = self._normalize_df(intraday_df) if intraday_df is not None and len(intraday_df) > 0 else pd.DataFrame()

        if current_price is None:
            if not idf.empty:
                current_price = float(idf['close'].iloc[-1])
            else:
                current_price = float(ddf['close'].iloc[-1])

        timeframes_used: List[str] = []
        candle_counts: Dict[str, int] = {}
        levels: List[MTFSRLevel] = []

        # Stage 1: Monthly anchor S/R (strongest levels through candle body start)
        if len(monthly_df) >= 4:
            timeframes_used.append('1M')
            candle_counts['1M'] = len(monthly_df)
            levels = self._extract_levels_for_tf(monthly_df, tf='1M', max_levels=10)

        # Stage 2: Weekly refinement of Monthly levels + Weekly-only levels
        if len(weekly_df) >= 6:
            timeframes_used.append('1W')
            candle_counts['1W'] = len(weekly_df)
            levels = self._refine_levels_with_tf(levels, weekly_df, tf='1W')
            weekly_new = self._extract_levels_for_tf(weekly_df, tf='1W', max_levels=10)
            levels = self._merge_new_tf_levels(levels, weekly_new, weekly_df, tf='1W')

        # Stage 3: Daily refinement of Monthly/Weekly levels + Daily-only levels
        if len(ddf) >= 10:
            timeframes_used.append('1D')
            candle_counts['1D'] = len(ddf)
            levels = self._refine_levels_with_tf(levels, ddf, tf='1D')
            daily_new = self._extract_levels_for_tf(ddf.tail(250), tf='1D', max_levels=10)
            levels = self._merge_new_tf_levels(levels, daily_new, ddf.tail(250), tf='1D')

        # Stage 4: Optional Intraday / smaller-candle refinement
        if not idf.empty and len(idf) >= 15:
            tf_label = intraday_tf or 'intraday'
            timeframes_used.append(tf_label)
            candle_counts[tf_label] = len(idf)
            levels = self._refine_levels_with_tf(levels, idf, tf=tf_label, only_in_range=True)
            intra_new = self._extract_levels_for_tf(idf, tf=tf_label, max_levels=6)
            levels = self._merge_new_tf_levels(levels, intra_new, idf, tf=tf_label)

        # Finalize polarity, strength, and deduplication
        final_levels = self._finalize_levels(levels, current_price)

        supports = [lv for lv in final_levels if lv.role == 'support']
        resistances = [lv for lv in final_levels if lv.role == 'resistance']

        # Rank by strength first, preferring nearby actionable levels, then sort nicely by price
        supports.sort(key=lambda lv: (lv.strength, -abs(current_price - lv.price) / max(current_price, 1e-6)), reverse=True)
        resistances.sort(key=lambda lv: (lv.strength, -abs(lv.price - current_price) / max(current_price, 1e-6)), reverse=True)

        top_supports = sorted(supports[:self.max_supports], key=lambda lv: lv.price, reverse=True)
        top_resistances = sorted(resistances[:self.max_resistances], key=lambda lv: lv.price)

        return {
            'support': [lv.to_dict() for lv in top_supports],
            'resistance': [lv.to_dict() for lv in top_resistances],
            'all_levels': [lv.to_dict() for lv in sorted(top_supports + top_resistances, key=lambda x: x.price)],
            'current_price': round(float(current_price), 2),
            'timeframes_used': timeframes_used,
            'candle_counts': candle_counts,
        }

    # ------------------------------------------------------------------
    # DataFrame normalization & resampling
    # ------------------------------------------------------------------

    @staticmethod
    def _normalize_df(df: Optional[pd.DataFrame]) -> pd.DataFrame:
        if df is None or len(df) == 0:
            return pd.DataFrame()
        out = df.copy()
        for col in ('open', 'high', 'low', 'close'):
            if col not in out.columns:
                return pd.DataFrame()
            out[col] = pd.to_numeric(out[col], errors='coerce')
        if 'volume' not in out.columns:
            out['volume'] = 0.0
        else:
            out['volume'] = pd.to_numeric(out['volume'], errors='coerce').fillna(0.0)

        # Build DatetimeIndex
        if isinstance(out.index, pd.DatetimeIndex):
            dt_idx = out.index
        elif 'date' in out.columns:
            dt_idx = pd.to_datetime(out['date'], errors='coerce')
        elif 'timestamp' in out.columns:
            ts = pd.to_numeric(out['timestamp'], errors='coerce')
            # Detect ms vs sec
            unit = 'ms' if ts.dropna().median() > 1e11 else 's'
            dt_idx = pd.to_datetime(ts, unit=unit, errors='coerce')
        elif 'time' in out.columns:
            ts = pd.to_numeric(out['time'], errors='coerce')
            if ts.notna().any():
                unit = 'ms' if ts.dropna().median() > 1e11 else 's'
                dt_idx = pd.to_datetime(ts, unit=unit, errors='coerce')
            else:
                dt_idx = pd.to_datetime(out['time'], errors='coerce')
        else:
            return pd.DataFrame()

        out = out.assign(_dt=dt_idx).dropna(subset=['_dt', 'open', 'high', 'low', 'close'])
        out = out.sort_values('_dt').set_index('_dt')
        # Remove timezone info if present so resampling is consistent
        if out.index.tz is not None:
            out.index = out.index.tz_localize(None)
        return out[['open', 'high', 'low', 'close', 'volume']]

    @staticmethod
    def _resample_ohlcv(df: pd.DataFrame, freq: str) -> pd.DataFrame:
        if df.empty:
            return pd.DataFrame()
        agg = {
            'open': 'first',
            'high': 'max',
            'low': 'min',
            'close': 'last',
            'volume': 'sum',
        }
        rule = 'W-FRI' if freq == 'W' else 'ME'
        try:
            res = df.resample(rule).agg(agg).dropna(subset=['open', 'high', 'low', 'close'])
        except ValueError:
            # Older pandas uses 'M' instead of 'ME'
            fallback = 'M' if freq == 'M' else 'W-FRI'
            res = df.resample(fallback).agg(agg).dropna(subset=['open', 'high', 'low', 'close'])
        return res

    @staticmethod
    def _atr(df: pd.DataFrame, period: int = 14) -> float:
        if df.empty:
            return 0.0
        highs = df['high'].to_numpy(dtype=float)
        lows = df['low'].to_numpy(dtype=float)
        closes = df['close'].to_numpy(dtype=float)
        tr = np.zeros(len(df), dtype=float)
        tr[0] = highs[0] - lows[0]
        if len(df) > 1:
            prev_c = closes[:-1]
            tr[1:] = np.maximum(
                highs[1:] - lows[1:],
                np.maximum(np.abs(highs[1:] - prev_c), np.abs(lows[1:] - prev_c)),
            )
        return float(np.mean(tr[-min(period, len(tr)):]))

    # ------------------------------------------------------------------
    # Stage extraction: Candle Body-Start pivots & clustering
    # ------------------------------------------------------------------

    def _extract_levels_for_tf(
        self,
        df: pd.DataFrame,
        tf: str,
        max_levels: int = 10,
    ) -> List[MTFSRLevel]:
        n = len(df)
        if n < 4:
            return []

        opens = df['open'].to_numpy(dtype=float)
        highs = df['high'].to_numpy(dtype=float)
        lows = df['low'].to_numpy(dtype=float)
        closes = df['close'].to_numpy(dtype=float)
        body_tops = np.maximum(opens, closes)
        body_bots = np.minimum(opens, closes)

        atr = self._atr(df)
        ref_price = float(closes[-1])

        # Timeframe-appropriate pivot order and cluster tolerance
        if tf == '1M':
            order = 1 if n < 18 else 2
            cluster_tol = max(atr * 0.45, ref_price * 0.015)
        elif tf == '1W':
            order = 2 if n < 60 else 3
            cluster_tol = max(atr * 0.45, ref_price * 0.009)
        elif tf == '1D':
            order = 3 if n < 120 else 5
            cluster_tol = max(atr * 0.50, ref_price * 0.005)
        else:
            order = 3 if n < 100 else 5
            cluster_tol = max(atr * 0.45, ref_price * 0.0025)

        anchors: List[Dict[str, Any]] = []

        # 1. Local swing highs -> line drawn through candle body start (body_top)
        for i in range(order, n - order):
            win_h = highs[i - order:i + order + 1]
            if highs[i] == np.max(win_h) and highs[i] > np.min(win_h) and (highs[i] > highs[i - 1] or i == order):
                anchors.append({
                    'body_price': float(body_tops[i]),
                    'wick_price': float(highs[i]),
                    'side': 'resistance',
                    'index': i,
                    'weight': 1.5,
                })

            win_l = lows[i - order:i + order + 1]
            if lows[i] == np.min(win_l) and lows[i] < np.max(win_l) and (lows[i] < lows[i - 1] or i == order):
                anchors.append({
                    'body_price': float(body_bots[i]),
                    'wick_price': float(lows[i]),
                    'side': 'support',
                    'index': i,
                    'weight': 1.5,
                })

        # 2. Color-flip turning points (bull->bear peak body junction, bear->bull trough body junction)
        # This directly captures the "candle body start" reversal line even on short Monthly histories.
        for i in range(1, n):
            prev_bull = closes[i - 1] > opens[i - 1]
            prev_bear = closes[i - 1] < opens[i - 1]
            curr_bull = closes[i] > opens[i]
            curr_bear = closes[i] < opens[i]

            if prev_bull and curr_bear:
                # Top turning junction: where green body ends and red body starts
                junction = float((closes[i - 1] + opens[i]) / 2.0)
                wick = float(max(highs[i - 1], highs[i]))
                anchors.append({
                    'body_price': junction,
                    'wick_price': wick,
                    'side': 'resistance',
                    'index': i,
                    'weight': 1.0,
                })
            elif prev_bear and curr_bull:
                # Bottom turning junction: where red body ends and green body starts
                junction = float((closes[i - 1] + opens[i]) / 2.0)
                wick = float(min(lows[i - 1], lows[i]))
                anchors.append({
                    'body_price': junction,
                    'wick_price': wick,
                    'side': 'support',
                    'index': i,
                    'weight': 1.0,
                })

        if not anchors:
            return []

        # Cluster anchors by body_price
        clusters: List[Dict[str, Any]] = []
        for pt in sorted(anchors, key=lambda x: x['body_price']):
            matched = False
            for cl in clusters:
                if abs(pt['body_price'] - cl['price']) <= cluster_tol:
                    cl['body_prices'].append(pt['body_price'])
                    cl['wick_prices'].append(pt['wick_price'])
                    cl['weights'].append(pt['weight'])
                    cl['sides'].add(pt['side'])
                    cl['last_idx'] = max(cl['last_idx'], pt['index'])
                    # Weighted average / median favors true swing body starts
                    cl['price'] = float(np.median(cl['body_prices']))
                    matched = True
                    break
            if not matched:
                clusters.append({
                    'price': pt['body_price'],
                    'body_prices': [pt['body_price']],
                    'wick_prices': [pt['wick_price']],
                    'weights': [pt['weight']],
                    'sides': {pt['side']},
                    'last_idx': pt['index'],
                })

        # Evaluate every cluster against all candles in this timeframe
        touch_band = cluster_tol * 0.55
        levels: List[MTFSRLevel] = []

        for cl in clusters:
            lvl = cl['price']
            body_touches = int(np.sum(
                (np.abs(body_tops - lvl) <= touch_band) | (np.abs(body_bots - lvl) <= touch_band)
            ))
            wick_rej = int(np.sum(
                ((highs >= lvl - touch_band) & (body_tops < lvl - touch_band * 0.2)) |
                ((lows <= lvl + touch_band) & (body_bots > lvl + touch_band * 0.2))
            ))
            # Filter out weak single-occurrence noise on lower timeframes
            min_req = 1 if tf == '1M' else 2
            if len(cl['body_prices']) < min_req and body_touches < min_req + 1:
                continue

            z_low = float(min(lvl, min(cl['wick_prices'])))
            z_high = float(max(lvl, max(cl['wick_prices'])))
            flipped = len(cl['sides']) == 2
            role = 'support' if lvl < ref_price else 'resistance'

            tf_base = TF_WEIGHTS.get(tf, TF_WEIGHTS['intraday'])
            strength = float(np.clip(
                tf_base
                + min(25.0, len(cl['body_prices']) * 5.0)
                + min(15.0, body_touches * 2.0)
                + min(8.0, wick_rej * 1.5)
                + (8.0 if flipped else 0.0),
                10.0,
                100.0,
            ))

            levels.append(MTFSRLevel(
                price=lvl,
                original_price=lvl,
                origin_timeframe=tf,
                zone_low=z_low,
                zone_high=z_high,
                role=role,
                touches=max(len(cl['body_prices']), body_touches),
                body_touches=body_touches,
                wick_rejections=wick_rej,
                flipped=flipped,
                strength=strength,
                refined_by=[tf],
                refinement_history=[{
                    'tf': tf,
                    'price': round(lvl, 2),
                    'body_touches': body_touches,
                    'wick_rejections': wick_rej,
                }],
                sides_seen=set(cl['sides']),
            ))

        levels.sort(key=lambda lv: lv.strength, reverse=True)
        return levels[:max_levels]

    # ------------------------------------------------------------------
    # Top-Down Refinement: Adjust HTF levels using LTF candle body starts
    # ------------------------------------------------------------------

    def _refine_levels_with_tf(
        self,
        levels: List[MTFSRLevel],
        df: pd.DataFrame,
        tf: str,
        only_in_range: bool = False,
    ) -> List[MTFSRLevel]:
        if not levels or df.empty:
            return levels

        opens = df['open'].to_numpy(dtype=float)
        highs = df['high'].to_numpy(dtype=float)
        lows = df['low'].to_numpy(dtype=float)
        closes = df['close'].to_numpy(dtype=float)
        body_tops = np.maximum(opens, closes)
        body_bots = np.minimum(opens, closes)
        all_body_edges = np.concatenate([body_tops, body_bots])

        atr = self._atr(df)
        df_min = float(np.min(lows))
        df_max = float(np.max(highs))

        for lv in levels:
            if only_in_range and not (df_min <= lv.price <= df_max):
                continue

            # Search band around the HTF level where LTF candle bodies can refine it
            if tf == '1W':
                search_band = max(atr * 0.90, lv.price * 0.015)
                snap_band = max(atr * 0.30, lv.price * 0.004)
            elif tf == '1D':
                search_band = max(atr * 1.10, lv.price * 0.008)
                snap_band = max(atr * 0.30, lv.price * 0.0025)
            else:
                search_band = max(atr * 1.25, lv.price * 0.0035)
                snap_band = max(atr * 0.30, lv.price * 0.0012)

            in_band = all_body_edges[np.abs(all_body_edges - lv.price) <= search_band]
            if len(in_band) < 2:
                continue

            # Find the candidate body-start price in the band that maximizes LTF body touches
            # while staying close to the HTF anchor (kernel-density-like score).
            best_price = lv.price
            best_score = -1.0
            best_touches = 0

            # Evaluate unique quantiles/candidates for speed & precision
            candidates = np.unique(np.round(in_band, 2))
            if len(candidates) > 60:
                candidates = np.percentile(in_band, np.linspace(5, 95, 45))

            for cand in candidates:
                c_val = float(cand)
                b_touches = int(np.sum(np.abs(in_band - c_val) <= snap_band))
                # Slight proximity preference so we don't drift unnecessarily far from HTF anchor
                drift_penalty = (abs(c_val - lv.price) / max(search_band, 1e-6)) * 1.2
                score = b_touches - drift_penalty
                if score > best_score:
                    best_score = score
                    best_price = c_val
                    best_touches = b_touches

            if best_touches >= 2:
                # Re-center on exact median of body edges within snap_band of best_price
                near_edges = in_band[np.abs(in_band - best_price) <= snap_band]
                refined_price = float(np.median(near_edges)) if len(near_edges) > 0 else best_price

                wick_rej = int(np.sum(
                    ((highs >= refined_price - snap_band) & (body_tops < refined_price - snap_band * 0.2)) |
                    ((lows <= refined_price + snap_band) & (body_bots > refined_price + snap_band * 0.2))
                ))

                lv.price = refined_price
                lv.body_touches += best_touches
                lv.touches += best_touches
                lv.wick_rejections += wick_rej
                lv.zone_low = min(lv.zone_low, refined_price - snap_band)
                lv.zone_high = max(lv.zone_high, refined_price + snap_band)
                if tf not in lv.refined_by:
                    lv.refined_by.append(tf)
                lv.refinement_history.append({
                    'tf': tf,
                    'price': round(refined_price, 2),
                    'body_touches': best_touches,
                    'wick_rejections': wick_rej,
                })
                # Multi-timeframe confluence strength boost
                lv.strength = float(np.clip(lv.strength + 8.0 + min(6.0, best_touches * 0.5), 10.0, 100.0))

        return levels

    def _merge_new_tf_levels(
        self,
        existing: List[MTFSRLevel],
        candidates: List[MTFSRLevel],
        df: pd.DataFrame,
        tf: str,
    ) -> List[MTFSRLevel]:
        if not candidates:
            return existing

        atr = self._atr(df)
        ref_price = float(df['close'].iloc[-1]) if not df.empty else 1.0
        min_sep = max(atr * 0.75, ref_price * (0.008 if tf == '1W' else 0.004 if tf == '1D' else 0.002))

        merged = list(existing)
        for cand in candidates:
            too_close = any(abs(cand.price - ex.price) <= min_sep for ex in merged)
            if not too_close:
                merged.append(cand)
        return merged

    def _finalize_levels(
        self,
        levels: List[MTFSRLevel],
        current_price: float,
    ) -> List[MTFSRLevel]:
        for lv in levels:
            lv.role = 'support' if lv.price < current_price else 'resistance'
            # Check if role flipped compared to historical sides seen
            if ('support' in lv.sides_seen and lv.role == 'resistance') or (
                'resistance' in lv.sides_seen and lv.role == 'support'
            ):
                lv.flipped = True
                lv.strength = float(np.clip(lv.strength + 4.0, 10.0, 100.0))
        return levels
