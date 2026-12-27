"""
Turn detector results into the shared, drawable format.

Detectors describe shapes with bar numbers (0 = first candle). A chart needs
times. `to_drawable` swaps every bar number for that candle's timestamp, and
`scan` runs the detectors and returns one plain dict that can be sent as JSON.

The format is described in `libs/patterns/spec/pattern-format.schema.json`.
"""

from typing import Any, Dict, Iterable, List, Optional, Sequence, Union

from .candle import CandleData
from .candlestick_patterns import CandlestickPatternDetector
from .channels_divergence import DivergenceDetector, RegressionChannelDetector
from .chart_patterns import ChartPatternDetector
from .market_structure import MarketStructureAnalyzer
from .smc import SMCDetector
from .types import ChartPatternResult

FORMAT = "quantqbit-patterns/1"

CandlesInput = Union[CandleData, Sequence[Dict[str, Any]], Sequence[int]]


def _timestamps(candles: CandlesInput) -> List[int]:
    if isinstance(candles, CandleData):
        return [int(c.timestamp) for c in candles]
    out: List[int] = []
    for c in candles:
        if isinstance(c, dict):
            out.append(int(c.get("timestamp", c.get("time", 0))))
        else:
            out.append(int(c))
    return out


def _as_candle_data(candles: CandlesInput) -> CandleData:
    if isinstance(candles, CandleData):
        return candles
    return CandleData.from_dict_list(list(candles))  # type: ignore[arg-type]


def _is_point_list(value: Any) -> bool:
    return (
        isinstance(value, (list, tuple))
        and len(value) > 0
        and all(
            isinstance(pt, (list, tuple))
            and len(pt) == 2
            and all(isinstance(x, (int, float)) and not isinstance(x, bool) for x in pt)
            for pt in value
        )
    )


def to_drawable(
    patterns: Iterable[Union[ChartPatternResult, Dict[str, Any]]],
    candles: CandlesInput,
) -> List[Dict[str, Any]]:
    """
    Give every chart pattern real timestamps.

    Adds `start_time`, `end_time` and `breakout_time`, and rewrites each list of
    `[bar_number, price]` points in `geometry` as `[time, price]`. The geometry
    gets `"unit": "time"` so a reader can tell the two forms apart.

    `candles` must be the same candles the detector ran on: a `CandleData`, a list
    of candle dicts (`time` or `timestamp` key), or a plain list of timestamps.
    """
    ts = _timestamps(candles)
    n = len(ts)

    def at(idx: Any) -> Optional[int]:
        if idx is None or n == 0:
            return None
        try:
            i = max(0, min(n - 1, int(round(float(idx)))))
        except (TypeError, ValueError):
            return None
        return ts[i]

    out: List[Dict[str, Any]] = []
    for p in patterns:
        item = dict(p.to_dict() if isinstance(p, ChartPatternResult) else p)
        item["start_time"] = at(item.get("start_index"))
        item["end_time"] = at(item.get("end_index"))
        item["breakout_time"] = at(item.get("breakout_index"))
        geom = item.get("geometry")
        if isinstance(geom, dict) and geom.get("unit") != "time":
            g: Dict[str, Any] = {}
            for key, value in geom.items():
                if _is_point_list(value):
                    g[key] = [[at(pt[0]), float(pt[1])] for pt in value]
                else:
                    g[key] = value
            g["unit"] = "time"
            item["geometry"] = g
        out.append(item)
    return out


def _geometry_to_time(geom: Any, at: Any) -> Any:
    if not (isinstance(geom, dict) and geom.get("unit") != "time"):
        return geom
    g: Dict[str, Any] = {}
    for key, value in geom.items():
        if _is_point_list(value):
            g[key] = [[at(pt[0]), float(pt[1])] for pt in value]
        else:
            g[key] = value
    g["unit"] = "time"
    return g


def _make_at(ts: List[int]):
    n = len(ts)

    def at(idx: Any) -> Optional[int]:
        if idx is None or n == 0:
            return None
        try:
            i = max(0, min(n - 1, int(round(float(idx)))))
        except (TypeError, ValueError):
            return None
        return ts[i]

    return at


def _convert_entry_geometries(entry: Dict[str, Any], at: Any) -> Dict[str, Any]:
    out = dict(entry)
    if isinstance(out.get("geometry"), dict):
        out["geometry"] = _geometry_to_time(out["geometry"], at)
    return out


def scan(
    candles: CandlesInput,
    *,
    chart: bool = True,
    candlestick: bool = True,
    structure: bool = False,
    smc: bool = False,
    regression: bool = False,
    divergence: bool = False,
    lookback: int = 50,
    tolerance: float = 0.02,
    include_harmonics: bool = True,
    swing_lookback: int = 5,
    regression_window: int = 50,
    pivot_lookback: int = 5,
) -> Dict[str, Any]:
    """
    Run the detectors on a list of candles and return one JSON-ready dict.

    `candles` is a `CandleData` or a list of dicts with `time` (or `timestamp`),
    `open`, `high`, `low`, `close` and optional `volume`, oldest first.

    Keys of the result:
    - `format`: the format name and version.
    - `candles_count`, `first_time`, `last_time`: what was scanned.
    - `chart_patterns`: shapes with times, ready to draw.
    - `candle_patterns`: one entry per candlestick pattern, with its candle's time.
    - `market_structure`: swings, structure breaks and trendlines (only if `structure=True`).
    - `smc`: order blocks, FVGs, liquidity sweeps and dealing range (only if `smc=True`).
    - `regression_channels`: OLS linear regression channels (only if `regression=True`).
    - `divergences`: regular and hidden RSI/MACD divergences (only if `divergence=True`).
    """
    data = _as_candle_data(candles)
    ts = _timestamps(data)
    at = _make_at(ts)
    report: Dict[str, Any] = {
        "format": FORMAT,
        "candles_count": len(ts),
        "first_time": ts[0] if ts else None,
        "last_time": ts[-1] if ts else None,
        "chart_patterns": [],
        "candle_patterns": [],
    }
    if chart:
        det = ChartPatternDetector(lookback=lookback, tolerance=tolerance, include_harmonics=include_harmonics)
        report["chart_patterns"] = to_drawable(det.detect_all(data), ts)
    if candlestick:
        report["candle_patterns"] = [p.to_dict() for p in CandlestickPatternDetector().detect_all(data)]
    if structure:
        report["market_structure"] = MarketStructureAnalyzer(swing_lookback=swing_lookback).analyze(data).to_dict()
    if smc:
        raw_smc = SMCDetector(swing_lookback=swing_lookback).analyze(data).to_dict()
        report["smc"] = {
            "order_blocks": [_convert_entry_geometries(ob, at) for ob in raw_smc["order_blocks"]],
            "fair_value_gaps": [_convert_entry_geometries(fg, at) for fg in raw_smc["fair_value_gaps"]],
            "liquidity_sweeps": [_convert_entry_geometries(sw, at) for sw in raw_smc["liquidity_sweeps"]],
            "dealing_range": (
                _convert_entry_geometries(raw_smc["dealing_range"], at) if raw_smc["dealing_range"] else None
            ),
        }
    if regression:
        channels = RegressionChannelDetector(window=regression_window).detect_latest(data)
        report["regression_channels"] = [_convert_entry_geometries(ch.to_dict(), at) for ch in channels]
    if divergence:
        divs = DivergenceDetector(pivot_left=pivot_lookback, pivot_right=pivot_lookback).detect_all(data)
        report["divergences"] = [_convert_entry_geometries(d.to_dict(), at) for d in divs]
    return report
