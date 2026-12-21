from dataclasses import dataclass, field
from typing import Any, Dict, List

import numpy as np


@dataclass
class Candle:
    timestamp: int
    open: float
    high: float
    low: float
    close: float
    volume: float = 0.0
    
    @property
    def body(self) -> float:
        return abs(self.close - self.open)
    
    @property
    def range(self) -> float:
        return self.high - self.low
    
    @property
    def upper_wick(self) -> float:
        return self.high - max(self.open, self.close)
    
    @property
    def lower_wick(self) -> float:
        return min(self.open, self.close) - self.low
    
    @property
    def is_bullish(self) -> bool:
        return self.close > self.open
    
    @property
    def is_bearish(self) -> bool:
        return self.close < self.open
    
    @property
    def is_doji(self) -> bool:
        if self.range == 0:
            return False
        return self.body / self.range < 0.1
    
    @property
    def body_ratio(self) -> float:
        if self.range == 0:
            return 0
        return self.body / self.range
    
    @property
    def upper_wick_ratio(self) -> float:
        if self.range == 0:
            return 0
        return self.upper_wick / self.range
    
    @property
    def lower_wick_ratio(self) -> float:
        if self.range == 0:
            return 0
        return self.lower_wick / self.range
    
    def to_dict(self) -> Dict[str, Any]:
        return {
            'timestamp': self.timestamp,
            'open': self.open,
            'high': self.high,
            'low': self.low,
            'close': self.close,
            'volume': self.volume,
            'body': self.body,
            'range': self.range,
            'is_bullish': self.is_bullish,
            'body_ratio': self.body_ratio
        }
    
    @classmethod
    def from_dict(cls, data: Dict[str, Any]) -> 'Candle':
        return cls(
            timestamp=data.get('timestamp', data.get('time', 0)),
            open=float(data.get('open', 0)),
            high=float(data.get('high', 0)),
            low=float(data.get('low', 0)),
            close=float(data.get('close', 0)),
            volume=float(data.get('volume', 0))
        )


@dataclass
class CandleData:
    candles: List[Candle] = field(default_factory=list)
    timeframe: str = '1m'
    symbol: str = ''
    _cache: Dict[str, np.ndarray] = field(default_factory=dict, init=False, repr=False, compare=False)
    
    def __len__(self) -> int:
        return len(self.candles)
    
    def __getitem__(self, idx) -> Candle:
        return self.candles[idx]
    
    def __iter__(self):
        return iter(self.candles)

    def _cached_array(self, key: str, attr: str) -> np.ndarray:
        arr = self._cache.get(key)
        if arr is None or len(arr) != len(self.candles):
            arr = np.array([getattr(c, attr) for c in self.candles])
            self._cache[key] = arr
        return arr
    
    @property
    def opens(self) -> np.ndarray:
        return self._cached_array('opens', 'open')
    
    @property
    def highs(self) -> np.ndarray:
        return self._cached_array('highs', 'high')
    
    @property
    def lows(self) -> np.ndarray:
        return self._cached_array('lows', 'low')
    
    @property
    def closes(self) -> np.ndarray:
        return self._cached_array('closes', 'close')
    
    @property
    def volumes(self) -> np.ndarray:
        return self._cached_array('volumes', 'volume')
    
    @property
    def timestamps(self) -> np.ndarray:
        return self._cached_array('timestamps', 'timestamp')
    
    def add_candle(self, candle: Candle) -> None:
        self.candles.append(candle)
        self._cache.clear()
    
    def get_last_n(self, n: int) -> 'CandleData':
        return CandleData(
            candles=self.candles[-n:],
            timeframe=self.timeframe,
            symbol=self.symbol
        )
    
    def to_dict_list(self) -> List[Dict[str, Any]]:
        return [c.to_dict() for c in self.candles]
    
    @classmethod
    def from_dict_list(cls, data: List[Dict], timeframe: str = '1m', symbol: str = '') -> 'CandleData':
        candles = [Candle.from_dict(d) for d in data]
        return cls(candles=candles, timeframe=timeframe, symbol=symbol)
    
    @classmethod
    def from_ohlcv(cls, ohlcv: np.ndarray, timeframe: str = '1m', symbol: str = '') -> 'CandleData':
        candles = []
        for row in ohlcv:
            candles.append(Candle(
                timestamp=int(row[0]),
                open=float(row[1]),
                high=float(row[2]),
                low=float(row[3]),
                close=float(row[4]),
                volume=float(row[5]) if len(row) > 5 else 0
            ))
        return cls(candles=candles, timeframe=timeframe, symbol=symbol)
