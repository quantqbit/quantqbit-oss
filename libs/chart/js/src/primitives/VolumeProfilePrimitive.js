import { formatCompact } from '../format/numbers.js';

/**
 * Draws a volume profile as horizontal bars along the left edge of the price pane.
 * Feed it the result of computeVolumeProfile().
 *
 *   const profile = new VolumeProfilePrimitive();
 *   series.attachPrimitive(profile);
 *   profile.setData(computeVolumeProfile(candles));
 */

const DEFAULT_OPTIONS = {
  buyColor: '0, 188, 212',      // "r, g, b" - the bar's see-through level is set per slice
  sellColor: '233, 30, 99',
  pocColor: 'rgba(255, 193, 7, 0.9)',
  textColor: '#000000',
  fontFamily: 'sans-serif',
  maxWidthRatio: 0.22,          // widest bar, as a share of the pane width
  barHeight: 16,
  showText: true,
  formatVolume: formatCompact,
};

class VolumeProfilePaneView {
  constructor(source) { this._source = source; }

  update() {}

  zOrder() { return 'bottom'; }

  renderer() {
    const source = this._source;
    const data = source._data;
    const series = source._series;
    if (!data || !series) return null;

    return {
      draw: (target) => {
        const { bins, maxVolume, priceLow, binSize } = data;
        if (!bins || bins.length === 0 || !(maxVolume > 0)) return;
        const o = source._options;

        target.useBitmapCoordinateSpace((scope) => {
          const { context: ctx, bitmapSize, verticalPixelRatio } = scope;
          const maxBarWidth = bitmapSize.width * o.maxWidthRatio;
          const barHeight = o.barHeight * verticalPixelRatio;
          const barGap = 2 * verticalPixelRatio;

          bins.forEach((bin, i) => {
            const yCoord = series.priceToCoordinate(priceLow + (i + 0.5) * binSize);
            if (yCoord === null) return;
            const y = yCoord * verticalPixelRatio - barHeight / 2;

            const totalWidth = (bin.totalVolume / maxVolume) * maxBarWidth;
            const buyWidth = bin.totalVolume > 0 ? (bin.buyVolume / bin.totalVolume) * totalWidth : 0;
            const sellWidth = totalWidth - buyWidth;
            const alpha = bin.isPOC ? 0.95 : bin.inValueArea ? 0.8 : 0.5;

            if (buyWidth > 0) {
              ctx.fillStyle = `rgba(${o.buyColor}, ${alpha})`;
              ctx.fillRect(0, y, buyWidth, barHeight - barGap);
            }
            if (sellWidth > 0) {
              ctx.fillStyle = `rgba(${o.sellColor}, ${alpha})`;
              ctx.fillRect(buyWidth, y, sellWidth, barHeight - barGap);
            }

            if (o.showText && totalWidth > 60 * verticalPixelRatio) {
              ctx.font = `bold ${Math.round(9 * verticalPixelRatio)}px ${o.fontFamily}`;
              ctx.textBaseline = 'middle';
              ctx.textAlign = 'left';
              ctx.fillStyle = o.textColor;
              const text = `${o.formatVolume(bin.buyVolume)} x ${o.formatVolume(bin.sellVolume)}`;
              ctx.fillText(text, 4 * verticalPixelRatio, y + (barHeight - barGap) / 2);
            }

            if (bin.isPOC) {
              ctx.fillStyle = o.pocColor;
              ctx.fillRect(totalWidth + 2, y, 3 * verticalPixelRatio, barHeight - barGap);
            }
          });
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
    this._series = null;
    this._requestUpdate = null;
    this._paneViews = [new VolumeProfilePaneView(this)];
  }

  attached({ series, requestUpdate }) {
    this._series = series;
    this._requestUpdate = requestUpdate;
  }

  detached() {
    this._series = null;
    this._requestUpdate = null;
  }

  updateAllViews() {}

  paneViews() { return this._paneViews; }

  /** @param {ReturnType<import('../indicators/volumeProfile.js').computeVolumeProfile>} profile */
  setData(profile) {
    this._data = profile || null;
    if (this._requestUpdate) this._requestUpdate();
  }

  setOptions(options) {
    this._options = { ...this._options, ...options };
    if (this._requestUpdate) this._requestUpdate();
  }
}
