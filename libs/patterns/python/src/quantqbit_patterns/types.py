"""Result types shared by the detectors."""

from dataclasses import dataclass
from enum import Enum
from typing import Any, Dict, Optional


class PatternType(Enum):
    BULLISH = 'bullish'
    BEARISH = 'bearish'
    NEUTRAL = 'neutral'


@dataclass
class PatternResult:
    name: str
    pattern_type: PatternType
    confidence: float
    index: int
    candles_involved: int
    timestamp: int = 0
    entry_price: Optional[float] = None
    stop_loss: Optional[float] = None
    target: Optional[float] = None
    description: str = ''
    trend_context: str = 'neutral'
    volume_confirmed: bool = False

    def to_dict(self) -> Dict[str, Any]:
        return {
            'name': self.name,
            'type': self.pattern_type.value,
            'confidence': round(float(self.confidence), 3),
            'index': self.index,
            'timestamp': int(self.timestamp) if self.timestamp else 0,
            'candles_involved': self.candles_involved,
            'entry_price': round(float(self.entry_price), 2) if self.entry_price is not None else None,
            'stop_loss': round(float(self.stop_loss), 2) if self.stop_loss is not None else None,
            'target': round(float(self.target), 2) if self.target is not None else None,
            'description': self.description,
            'trend_context': self.trend_context,
            'volume_confirmed': bool(self.volume_confirmed),
        }


class ChartPatternType(Enum):
    CONTINUATION = 'continuation'
    REVERSAL = 'reversal'


@dataclass
class ChartPatternResult:
    name: str
    pattern_type: ChartPatternType
    signal: str
    confidence: float
    start_index: int
    end_index: int
    entry_price: Optional[float] = None
    retest_entry: Optional[float] = None
    stop_loss: Optional[float] = None
    target: Optional[float] = None
    neckline: Optional[float] = None
    resistance: Optional[float] = None
    support: Optional[float] = None
    status: str = 'forming'  # 'forming', 'breakout', 'retested'
    description: str = ''
    geometry: Optional[Dict[str, Any]] = None
    breakout_index: Optional[int] = None
    breakout_kind: str = 'classic'  # 'classic', 'failed_opposite', 'bilateral'
    is_fresh_breakout: bool = False

    def to_dict(self) -> Dict[str, Any]:
        out = {
            'name': self.name,
            'pattern_type': self.pattern_type.value,
            'signal': self.signal,
            'confidence': round(float(self.confidence), 3),
            'start_index': int(self.start_index),
            'end_index': int(self.end_index),
            'breakout_index': int(self.breakout_index) if self.breakout_index is not None else None,
            'breakout_kind': self.breakout_kind,
            'is_fresh_breakout': bool(self.is_fresh_breakout),
            'entry_price': round(float(self.entry_price), 2) if self.entry_price is not None else None,
            'retest_entry': round(float(self.retest_entry), 2) if self.retest_entry is not None else None,
            'stop_loss': round(float(self.stop_loss), 2) if self.stop_loss is not None else None,
            'target': round(float(self.target), 2) if self.target is not None else None,
            'neckline': round(float(self.neckline), 2) if self.neckline is not None else None,
            'resistance': round(float(self.resistance), 2) if self.resistance is not None else None,
            'support': round(float(self.support), 2) if self.support is not None else None,
            'status': self.status,
            'description': self.description,
        }
        if self.geometry is not None:
            out['geometry'] = self.geometry
        return out
