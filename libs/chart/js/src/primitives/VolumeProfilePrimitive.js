import { formatCompact } from '../format/numbers.js';

/**
 * Draws a volume profile as horizontal bars along the left edge of the price pane
 * (or anchored to fixed ranges / sessions). Feed it computeVolumeProfile() output.
 *
 *   const profile = new VolumeProfilePrimitive();
 *   series.attachPrimitive(profile);
 *   profile.setData(computeVolumeProfile(candles));
 */

const DEFAULT_OPTIONS = {
  buyColor: '0, 188, 212',      // "r, g, b" - the bar's see-through level is set per slice
  sellColor: '233, 30, 99',
  pocColor: 'rgba(255, 193, 7, 0.9)',
  hvnColor: 'rgba(76, 175, 80, 0.75)',
  lvnColor: 'rgba(158, 158, 158, 0.65)',
  developingPocColor: 'rgba(255, 193, 7, 0.85)',
  developingVaColor: 'rgba(38, 198, 218, 0.55)',
  nakedPocColor: 'rgba(255, 152, 0, 0.85)',
  textColor: '#000000',
  fontFamily: 'sans-serif',
  maxWidthRatio: 0.22,          // widest bar, as a share of the pane width (or range width)
  barHeight: 16,
  showText: true,
  showHVN: false,
  showLVN: false,
  showDeveloping: false,
  showNakedPOC: false,
  formatVolume: formatCompact,
};

function drawSingleProfile(ctx, series, profile, o, xStart, maxBarWidth, vpr, bitmapHeight) {
  const { bins, maxVolume, priceLow, binSize } = profile;
  if (!bins || bins.length === 0 || !(maxVolume > 0) || !(maxBarWidth > 0)) return;

  const naturalBarH = o.barHeight * vpr;
  const topY = series.priceToCoordinate(priceLow + bins.length * binSize);
  const botY = series.priceToCoordinate(priceLow);
  const spanPx = topY != null && botY != null ? Math.abs(botY - topY) * vpr : 0;
  const barHeight = spanPx > 0 ? Math.min(naturalBarH, Math.max(2 * vpr, spanPx / bins.length)) : naturalBarH;
  const barGap = Math.min(2 * vpr, barHeight * 0.15);

  bins.forEach((bin, i) => {
    const yCoord = series.priceToCoordinate(priceLow + (i + 0.5) * binSize);
    if (yCoord === null) return;
    const y = yCoord * vpr - barHeight / 2;
    if (y + barHeight < 0 || y > bitmapHeight) return;

    const totalWidth = (bin.totalVolume / maxVolume) * maxBarWidth;
    const buyWidth = bin.totalVolume > 0 ? (bin.buyVolume / bin.totalVolume) * totalWidth : 0;
    const sellWidth = totalWidth - buyWidth;
    const alpha = bin.isPOC ? 0.95 : bin.inValueArea ? 0.8 : 0.5;

    if (buyWidth > 0) {
      ctx.fillStyle = `rgba(${o.buyColor}, ${alpha})`;
      ctx.fillRect(xStart, y, buyWidth, Math.max(1, barHeight - barGap));
    }
    if (sellWidth > 0) {
      ctx.fillStyle = `rgba(${o.sellColor}, ${alpha})`;
      ctx.fillRect(xStart + buyWidth, y, sellWidth, Math.max(1, barHeight - barGap));
    }

    if (o.showText && totalWidth > 60 * vpr && barHeight >= 10 * vpr) {
      ctx.font = `bold ${Math.round(9 * vpr)}px ${o.fontFamily}`;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      ctx.fillStyle = o.textColor;
      const text = `${o.formatVolume(bin.buyVolume)} x ${o.formatVolume(bin.sellVolume)}`;
      ctx.fillText(text, xStart + 4 * vpr, y + (barHeight - barGap) / 2);
    }

    if (bin.isPOC) {
      ctx.fillStyle = o.pocColor;
      ctx.fillRect(xStart + totalWidth + 2, y, 3 * vpr, Math.max(1, barHeight - barGap));
    } else if (o.showHVN && bin.isHVN) {
      ctx.fillStyle = o.hvnColor;
      ctx.fillRect(xStart + totalWidth + 2, y, 2 * vpr, Math.max(1, barHeight - barGap));
    } else if (o.showLVN && bin.isLVN) {
      ctx.fillStyle = o.lvnColor;
      ctx.fillRect(xStart + totalWidth + 2, y, 2 * vpr, Math.max(1, barHeight - barGap));
    }
  });
}

function drawPolyline(ctx, timeScale, series, points, key, color, lineWidth, hpr, vpr, dashed) {
  if (!Array.isArray(points) || points.length < 2) return;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth * vpr;
  ctx.setLineDash(dashed ? [4 * hpr, 3 * hpr] : []);
  ctx.beginPath();
  let started = false;
  for (let i = 0; i < points.length; i += 1) {
    const pt = points[i];
    const xCoord = timeScale.timeToCoordinate(pt.time);
    const yCoord = series.priceToCoordinate(pt[key]);
    if (xCoord == null || yCoord == null) continue;
    if (!started) {
      ctx.moveTo(xCoord * hpr, yCoord * vpr);
      started = true;
    } else {
      ctx.lineTo(xCoord * hpr, yCoord * vpr);
    }
  }
  if (started) ctx.stroke();
  ctx.restore();
}

class VolumeProfilePaneView {
  constructor(source) { this._source = source; }

  update() {}

  zOrder() { return 'bottom'; }

  renderer() {
    const source = this._source;
    const series = source._series;
    const chart = source._chart;
    if (!series) return null;
    if (!source._data && !source._sessions && !source._developing && !source._nakedPOCs) return null;

    return {
      draw: (target) => {
        const o = source._options;
        const timeScale = chart && typeof chart.timeScale === 'function' ? chart.timeScale() : null;

        target.useBitmapCoordinateSpace((scope) => {
          const { context: ctx, bitmapSize, horizontalPixelRatio: hpr, verticalPixelRatio: vpr } = scope;

          // 1. Single profile (left-aligned or anchored to [startTime, endTime])
          if (source._data) {
            const anchor = source._anchorRange;
            if (anchor && timeScale && typeof timeScale.timeToCoordinate === 'function') {
              const x0 = timeScale.timeToCoordinate(anchor.startTime);
              const x1 = timeScale.timeToCoordinate(anchor.endTime);
              if (x0 != null && x1 != null) {
                const left = Math.min(x0, x1) * hpr;
                const width = Math.max(24 * hpr, Math.abs(x1 - x0) * hpr * Math.min(1, Math.max(0.15, o.maxWidthRatio * 2.2)));
                drawSingleProfile(ctx, series, source._data, o, left, width, vpr, bitmapSize.height);
              } else {
                drawSingleProfile(ctx, series, source._data, o, 0, bitmapSize.width * o.maxWidthRatio, vpr, bitmapSize.height);
              }
            } else {
              drawSingleProfile(ctx, series, source._data, o, 0, bitmapSize.width * o.maxWidthRatio, vpr, bitmapSize.height);
            }
          }

          // 2. Session profiles anchored inside each session window
          if (Array.isArray(source._sessions) && timeScale && typeof timeScale.timeToCoordinate === 'function') {
            for (let i = 0; i < source._sessions.length; i += 1) {
              const s = source._sessions[i];
              if (!s?.profile) continue;
              const x0 = timeScale.timeToCoordinate(s.startTime);
              const x1 = timeScale.timeToCoordinate(s.endTime);
              if (x0 == null || x1 == null) continue;
              const left = Math.min(x0, x1) * hpr;
              const right = Math.max(x0, x1) * hpr;
              if (right < 0 || left > bitmapSize.width) continue;
              const maxW = Math.max(12 * hpr, (right - left) * 0.42);
              drawSingleProfile(ctx, series, s.profile, { ...o, showText: false }, left, maxW, vpr, bitmapSize.height);
            }
          }

          // 3. Developing POC / VAH / VAL polylines
          if (o.showDeveloping && Array.isArray(source._developing) && timeScale && typeof timeScale.timeToCoordinate === 'function') {
            drawPolyline(ctx, timeScale, series, source._developing, 'vah', o.developingVaColor, 1, hpr, vpr, true);
            drawPolyline(ctx, timeScale, series, source._developing, 'val', o.developingVaColor, 1, hpr, vpr, true);
            drawPolyline(ctx, timeScale, series, source._developing, 'poc', o.developingPocColor, 1.6, hpr, vpr, false);
          }

          // 4. Naked POC extended horizontal rays
          if (o.showNakedPOC && Array.isArray(source._nakedPOCs) && timeScale && typeof timeScale.timeToCoordinate === 'function') {
            ctx.save();
            ctx.strokeStyle = o.nakedPocColor;
            ctx.lineWidth = 1.25 * vpr;
            ctx.setLineDash([6 * hpr, 4 * hpr]);
            for (let i = 0; i < source._nakedPOCs.length; i += 1) {
              const np = source._nakedPOCs[i];
              const yCoord = series.priceToCoordinate(np.price);
              if (yCoord == null) continue;
              const x0Coord = timeScale.timeToCoordinate(np.endTime ?? np.startTime);
              const x0 = x0Coord != null ? x0Coord * hpr : 0;
              ctx.beginPath();
              ctx.moveTo(x0, yCoord * vpr);
              ctx.lineTo(bitmapSize.width, yCoord * vpr);
              ctx.stroke();
            }
            ctx.restore();
          }
        });
      },
    };
  }
}

export class VolumeProfilePrimitive {
  /** @param {Partial<typeof DEFAULT_OPTIONS>} [options] */
  constructor(options = {}) {
    this._options = { ...DEFAULT_OPTIONS, ...options };
    this._data = null;
    this._anchorRange = null;
    this._sessions = null;
    this._developing = null;
    this._nakedPOCs = null;
    this._chart = null;
    this._series = null;
    this._requestUpdate = null;
    this._paneViews = [new VolumeProfilePaneView(this)];
  }

  attached({ chart, series, requestUpdate }) {
    this._chart = chart || null;
    this._series = series;
    this._requestUpdate = requestUpdate;
  }

  detached() {
    this._chart = null;
    this._series = null;
    this._requestUpdate = null;
  }

  updateAllViews() {}

  paneViews() { return this._paneViews; }

  /** @param {ReturnType<import('../indicators/volumeProfile.js').computeVolumeProfile>} profile */
  setData(profile, anchorRange = null) {
    this._data = profile || null;
    this._anchorRange = anchorRange || null;
    if (this._requestUpdate) this._requestUpdate();
  }

  setSessions(sessions) {
    this._sessions = Array.isArray(sessions) ? sessions : null;
    if (this._requestUpdate) this._requestUpdate();
  }

  setDeveloping(points) {
    this._developing = Array.isArray(points) ? points : null;
    if (this._requestUpdate) this._requestUpdate();
  }

  setNakedPOCs(nakedPOCs) {
    this._nakedPOCs = Array.isArray(nakedPOCs) ? nakedPOCs : null;
    if (this._requestUpdate) this._requestUpdate();
  }

  setOptions(options) {
    this._options = { ...this._options, ...options };
    if (this._requestUpdate) this._requestUpdate();
  }
}
