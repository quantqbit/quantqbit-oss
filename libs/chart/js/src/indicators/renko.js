/**
 * Causal Renko brick builder with explicit reversal rules and full source-bar mapping.
 *
 * Brick sizing modes:
 * - Fixed (`boxSize: number`): causal from bar 0 (`warmupBars = 0`, `isReady = true`).
 * - Causal ATR (default, `boxSize: 'atr'` or `{ mode: 'atr', period, seedBars }`):
 *   waits for `warmupBars` (default `atrPeriod`, min `atrPeriod`) candles to close,
 *   computes Wilder ATR once over those initial bars, freezes `boxSize` permanently,
 *   and emits bricks strictly from subsequent bars so historical bricks NEVER repaint.
 * - Retrospective full-series ATR (`boxSize: 'atr_full'` or `{ mode: 'atr_full', period }`):
 *   available only in batch `toRenko()`, explicitly flagged `causal: false, isRetrospective: true`,
 *   and rejected by `RenkoBuilder` so it cannot contaminate causal analytics.
 *
 * Reversal semantics (default `reversalBricks = 2`):
 * - Continuation: a brick in the current direction (+1 / -1) forms every `boxSize` beyond `lastClose`.
 * - Reversal: price must move at least `reversalBricks * boxSize` opposite `lastClose`. The first
 *   reversal brick opens at `lastOpen` (= `lastClose - direction * boxSize`) and closes one box past it,
 *   continuing box-by-box while price remains beyond subsequent thresholds.
 *
 * Timestamp semantics:
 * - Chart series require strictly ascending `time`. When a single volatile source bar produces
 *   multiple bricks, brick `time` values advance monotonically while `sourceStartTime` and
 *   `sourceEndTime` always preserve the exact original market timestamps.
 */

function computeWilderAtr(candles, period) {
  const n = candles.length;
  if (n === 0) return 0;
  const p = Math.max(1, Math.min(period, n));
  let trSum = 0;
  for (let i = 0; i < p; i += 1) {
    const c = candles[i];
    const hiLo = c.high - c.low;
    if (i === 0) {
      trSum += hiLo;
    } else {
      const pc = candles[i - 1].close;
      trSum += Math.max(hiLo, Math.abs(c.high - pc), Math.abs(c.low - pc));
    }
  }
  let atr = trSum / p;
  for (let i = p; i < n; i += 1) {
    const c = candles[i];
    const pc = candles[i - 1].close;
    const tr = Math.max(c.high - c.low, Math.abs(c.high - pc), Math.abs(c.low - pc));
    atr = (atr * (p - 1) + tr) / p;
  }
  return atr;
}

function fallbackBoxSizeFromClose(firstClose) {
  const base = Math.abs(Number(firstClose) || 1);
  return Math.max(0.01, base * 0.01);
}

function parseBoxConfig(options = {}) {
  const raw = options.boxSize;
  if (typeof raw === 'number') {
    if (!(Number.isFinite(raw) && raw > 0)) {
      throw new Error('RenkoBuilder requires a positive numeric boxSize');
    }
    return {
      mode: 'fixed',
      boxSize: raw,
      atrPeriod: 0,
      warmupBars: 0,
      isRetrospective: false,
    };
  }
  if (raw === 'atr_full' || (raw && typeof raw === 'object' && raw.mode === 'atr_full')) {
    const atrPeriod = Math.max(2, Math.floor((typeof raw === 'object' ? raw.period : null) ?? options.atrPeriod ?? 14));
    return {
      mode: 'atr_full',
      boxSize: null,
      atrPeriod,
      warmupBars: 0,
      isRetrospective: true,
    };
  }
  if (raw === undefined || raw === null || raw === 'atr' || (typeof raw === 'object' && raw.mode === 'atr')) {
    const periodRaw = typeof raw === 'object' && raw ? raw.period : null;
    const seedRaw = typeof raw === 'object' && raw ? raw.seedBars : null;
    const atrPeriod = Math.max(2, Math.floor(periodRaw ?? options.atrPeriod ?? 14));
    const warmupBars = Math.max(atrPeriod, Math.floor(seedRaw ?? options.atrSeedBars ?? atrPeriod));
    return {
      mode: 'atr',
      boxSize: null,
      atrPeriod,
      warmupBars,
      isRetrospective: false,
    };
  }
  throw new Error('RenkoBuilder requires a positive numeric boxSize or causal ATR configuration');
}

/**
 * Streaming causal Renko builder guaranteeing batch == incremental parity
 * across both fixed-box and causal ATR-warmup modes.
 */
export class RenkoBuilder {
  constructor(options = {}) {
    const cfg = parseBoxConfig(options);
    if (cfg.isRetrospective) {
      throw new Error('RenkoBuilder does not allow retrospective atr_full mode; use fixed boxSize or causal atr');
    }

    this.mode = cfg.mode;
    this.causal = true;
    this.isRetrospective = false;
    this.atrPeriod = cfg.atrPeriod;
    this.warmupBars = cfg.warmupBars;
    this.boxSize = cfg.boxSize;
    this.isReady = cfg.mode === 'fixed';
    this.seedBarIndex = cfg.mode === 'fixed' ? 0 : null;
    this.seedTime = null;

    this.source = options.source === 'high_low' ? 'high_low' : 'close';
    this.reversalBricks = Math.max(1, Math.floor(options.reversalBricks ?? 2));
    this.wicks = options.wicks !== false;
    this.maxBricks = Math.max(100, Math.floor(options.maxBricks ?? 200000));

    this.bricks = [];
    this.brickToSource = [];
    this.sourceToBricks = [];

    this._warmupCandles = [];
    this._refPrice = null;
    this._direction = 0;
    this._lastOpen = null;
    this._lastClose = null;
    this._pendingHigh = -Infinity;
    this._pendingLow = Infinity;
    this._pendingVol = 0;
    this._sourceStartIndex = 0;
    this._sourceStartTime = 0;
    this._lastAssignedTime = -Infinity;
    this._sourceCount = 0;
  }

  _emitBrick(open, close, dir, sourceIndex, sourceTime, subIdx, gapHintSec) {
    if (this.bricks.length >= this.maxBricks) return null;
    const brickIndex = this.bricks.length;
    const isSynthetic = sourceTime <= this._lastAssignedTime;
    const brickTime = isSynthetic
      ? this._lastAssignedTime + Math.max(1, gapHintSec)
      : sourceTime;
    this._lastAssignedTime = brickTime;

    const high = this.wicks ? Math.max(open, close, this._pendingHigh) : Math.max(open, close);
    const low = this.wicks ? Math.min(open, close, this._pendingLow) : Math.min(open, close);

    const brick = {
      time: brickTime,
      open,
      high,
      low,
      close,
      volume: this._pendingVol,
      direction: dir,
      brickIndex,
      sourceStartIndex: this._sourceStartIndex,
      sourceEndIndex: sourceIndex,
      sourceStartTime: this._sourceStartTime,
      sourceEndTime: sourceTime,
      subBrickIndex: subIdx,
      isSyntheticTime: isSynthetic,
    };
    this.bricks.push(brick);
    this.brickToSource.push({
      brickIndex,
      sourceStartIndex: this._sourceStartIndex,
      sourceEndIndex: sourceIndex,
      sourceStartTime: this._sourceStartTime,
      sourceEndTime: sourceTime,
    });

    this._lastOpen = open;
    this._lastClose = close;
    this._direction = dir;
    this._pendingHigh = -Infinity;
    this._pendingLow = Infinity;
    this._pendingVol = 0;
    this._sourceStartIndex = sourceIndex;
    this._sourceStartTime = sourceTime;
    return brick;
  }

  push(candle) {
    const formed = [];
    if (!candle) return formed;
    const time = Number(candle.time);
    const op = Number(candle.open);
    const hi = Number(candle.high);
    const lo = Number(candle.low);
    const cl = Number(candle.close);
    const vol = Number.isFinite(Number(candle.volume)) && Number(candle.volume) > 0 ? Number(candle.volume) : 0;
    if (![time, op, hi, lo, cl].every(Number.isFinite)) return formed;

    const sourceIndex = this._sourceCount;
    this._sourceCount += 1;
    const mapped = [];
    this.sourceToBricks.push(mapped);

    // Causal ATR warmup: collect initial bars, freeze boxSize once at warmupBars - 1, never emit pre-seed bricks
    if (!this.isReady) {
      this._warmupCandles.push({ time, open: op, high: hi, low: lo, close: cl, volume: vol });
      if (this._warmupCandles.length < this.warmupBars) {
        return formed;
      }
      const seedAtr = computeWilderAtr(this._warmupCandles, this.atrPeriod);
      this.boxSize = seedAtr > 0 ? seedAtr : fallbackBoxSizeFromClose(this._warmupCandles[0].close);
      this.isReady = true;
      this.seedBarIndex = sourceIndex;
      this.seedTime = time;
      this._warmupCandles = [];
      this._refPrice = cl;
      this._sourceStartIndex = sourceIndex;
      this._sourceStartTime = time;
      this._pendingHigh = hi;
      this._pendingLow = lo;
      this._pendingVol = vol;
      return formed;
    }

    if (this._refPrice === null) {
      this._refPrice = cl;
      this.seedBarIndex = sourceIndex;
      this.seedTime = time;
      this._sourceStartIndex = sourceIndex;
      this._sourceStartTime = time;
      this._pendingHigh = hi;
      this._pendingLow = lo;
      this._pendingVol = vol;
      return formed;
    }

    if (hi > this._pendingHigh) this._pendingHigh = hi;
    if (lo < this._pendingLow) this._pendingLow = lo;
    this._pendingVol += vol;

    const probes = this.source === 'high_low'
      ? (cl >= op ? [lo, hi, cl] : [hi, lo, cl])
      : [cl];

    const box = this.boxSize;
    const revDist = this.reversalBricks * box;
    let subIdx = 0;

    for (let p = 0; p < probes.length; p += 1) {
      const price = probes[p];
      if (this._direction === 0) {
        const diff = price - this._refPrice;
        if (diff >= box) {
          const count = Math.floor(diff / box);
          let curOpen = this._refPrice;
          for (let k = 0; k < count; k += 1) {
            const curClose = curOpen + box;
            const b = this._emitBrick(curOpen, curClose, 1, sourceIndex, time, subIdx, 1);
            if (!b) break;
            formed.push(b);
            mapped.push(b.brickIndex);
            curOpen = curClose;
            subIdx += 1;
          }
        } else if (diff <= -box) {
          const count = Math.floor(-diff / box);
          let curOpen = this._refPrice;
          for (let k = 0; k < count; k += 1) {
            const curClose = curOpen - box;
            const b = this._emitBrick(curOpen, curClose, -1, sourceIndex, time, subIdx, 1);
            if (!b) break;
            formed.push(b);
            mapped.push(b.brickIndex);
            curOpen = curClose;
            subIdx += 1;
          }
        }
        continue;
      }

      if (this._direction === 1) {
        while (price - this._lastClose >= box) {
          const b = this._emitBrick(this._lastClose, this._lastClose + box, 1, sourceIndex, time, subIdx, 1);
          if (!b) break;
          formed.push(b);
          mapped.push(b.brickIndex);
          subIdx += 1;
        }
        if (this._lastClose - price >= revDist) {
          let curOpen = this._lastOpen;
          while (curOpen - price >= box) {
            const b = this._emitBrick(curOpen, curOpen - box, -1, sourceIndex, time, subIdx, 1);
            if (!b) break;
            formed.push(b);
            mapped.push(b.brickIndex);
            curOpen = b.close;
            subIdx += 1;
          }
        }
      } else {
        while (this._lastClose - price >= box) {
          const b = this._emitBrick(this._lastClose, this._lastClose - box, -1, sourceIndex, time, subIdx, 1);
          if (!b) break;
          formed.push(b);
          mapped.push(b.brickIndex);
          subIdx += 1;
        }
        if (price - this._lastClose >= revDist) {
          let curOpen = this._lastOpen;
          while (price - curOpen >= box) {
            const b = this._emitBrick(curOpen, curOpen + box, 1, sourceIndex, time, subIdx, 1);
            if (!b) break;
            formed.push(b);
            mapped.push(b.brickIndex);
            curOpen = b.close;
            subIdx += 1;
          }
        }
      }
    }

    return formed;
  }

  result() {
    return {
      bricks: this.bricks,
      boxSize: this.boxSize,
      mode: this.mode,
      causal: this.causal,
      isRetrospective: this.isRetrospective,
      isReady: this.isReady,
      warmupBars: this.warmupBars,
      seedBarIndex: this.seedBarIndex,
      seedTime: this.seedTime,
      brickToSource: this.brickToSource,
      sourceToBricks: this.sourceToBricks,
    };
  }
}

/**
 * Convert OHLC candles to Renko bricks with explicit source-bar mapping.
 */
export function toRenko(candles, options = {}) {
  const cfg = parseBoxConfig(options);
  if (!Array.isArray(candles) || candles.length === 0) {
    return {
      bricks: [],
      boxSize: cfg.mode === 'fixed' ? cfg.boxSize : null,
      mode: cfg.mode,
      causal: !cfg.isRetrospective,
      isRetrospective: cfg.isRetrospective,
      isReady: cfg.mode === 'fixed',
      warmupBars: cfg.warmupBars,
      seedBarIndex: null,
      seedTime: null,
      brickToSource: [],
      sourceToBricks: [],
    };
  }

  if (cfg.isRetrospective) {
    const fullAtr = computeWilderAtr(candles, cfg.atrPeriod);
    const boxSize = fullAtr > 0 ? fullAtr : fallbackBoxSizeFromClose(candles[0].close);
    const builder = new RenkoBuilder({ ...options, boxSize });
    for (let i = 0; i < candles.length; i += 1) {
      builder.push(candles[i]);
    }
    const res = builder.result();
    return {
      ...res,
      mode: 'atr_full',
      causal: false,
      isRetrospective: true,
      isReady: true,
      warmupBars: 0,
      seedBarIndex: candles.length - 1,
      seedTime: Number(candles[candles.length - 1].time),
    };
  }

  const builder = new RenkoBuilder(options);
  for (let i = 0; i < candles.length; i += 1) {
    builder.push(candles[i]);
  }
  return builder.result();
}

/**
 * Map a market candle timestamp (Unix seconds) to its matching Renko brick timestamp.
 */
export function mapSourceTimeToRenkoTime(sourceTime, renkoResult) {
  const bricks = renkoResult?.bricks;
  if (!Array.isArray(bricks) || bricks.length === 0 || !Number.isFinite(sourceTime)) return null;
  for (let i = 0; i < bricks.length; i += 1) {
    const b = bricks[i];
    if (sourceTime >= b.sourceStartTime && sourceTime <= b.sourceEndTime) return b.time;
    if (b.sourceEndTime > sourceTime) return b.time;
  }
  return bricks[bricks.length - 1].time;
}
