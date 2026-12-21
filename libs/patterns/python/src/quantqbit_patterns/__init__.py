"""
quantqbit-patterns: find candlestick, chart and harmonic patterns in OHLC candles.

Quick start::

    from quantqbit_patterns import scan

    report = scan(candles)          # candles: list of {time, open, high, low, close, volume}
    for p in report["chart_patterns"]:
        print(p["name"], p["signal"], p["start_time"], p["end_time"])

The output is for study and charting. It is not investment advice. See the README
for what the numbers mean and for the limits of the method.
"""

from .candle import Candle, CandleData
from .candlestick_patterns import CandlestickPatternDetector
from .chart_patterns import ChartPatternDetector
from .drawable import FORMAT, scan, to_drawable
from .harmonic_patterns import HarmonicPatternDetector
from .market_structure import MarketStructureAnalyzer
from .types import ChartPatternResult, ChartPatternType, PatternResult, PatternType

__version__ = "0.1.0"

__all__ = [
    "FORMAT",
    "Candle",
    "CandleData",
    "CandlestickPatternDetector",
    "ChartPatternDetector",
    "ChartPatternResult",
    "ChartPatternType",
    "HarmonicPatternDetector",
    "MarketStructureAnalyzer",
    "MultiTimeframeAutoSR",
    "PatternResult",
    "PatternType",
    "__version__",
    "scan",
    "to_drawable",
]


def __getattr__(name):
    # pandas is only needed for the multi-timeframe support/resistance module,
    # so it is imported on first use instead of at package import.
    if name == "MultiTimeframeAutoSR":
        from .multi_timeframe_sr import MultiTimeframeAutoSR

        return MultiTimeframeAutoSR
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
