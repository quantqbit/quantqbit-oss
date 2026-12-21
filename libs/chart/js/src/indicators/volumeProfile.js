/**
 * Volume profile of a run of candles: how much volume traded at each price.
 *
 * The price range is cut into `bins` equal slices. Each candle's volume is shared equally
 * between the slices its high-low range touches. A candle that closed at or above its open
 * counts as "buy" volume, otherwise as "sell" volume (a rough split; real buy and sell volume
 * needs trade data).
 *
 * - poc (point of control): the middle of the slice with the most volume.
 * - vah / val (value area high / low): the band around the poc that holds `valueAreaPercent`
 *   of all volume (70% by default).
 *
 * @param {Array<{ open: number, high: number, low: number, close: number, volume?: number }>} candles
 * @param {number} [bins=24]
 * @param {number} [valueAreaPercent=0.7]
 * @returns {{ bins: Array<object>, vah: number, val: number, poc: number, maxVolume: number,
 *   priceLow: number, priceHigh: number, binSize: number, pocBin: number, vahBin: number, valBin: number } | null}
 */
export function computeVolumeProfile(candles, bins = 24, valueAreaPercent = 0.7) {
  if (!Array.isArray(candles) || candles.length < 2 || !(bins >= 1)) return null;

  let priceHigh = -Infinity;
  let priceLow = Infinity;
  for (const c of candles) {
    if (c.high > priceHigh) priceHigh = c.high;
    if (c.low < priceLow) priceLow = c.low;
  }
  const priceRange = priceHigh - priceLow;
  if (!(priceRange > 0)) return null;

  const numBins = Math.floor(bins);
  const binSize = priceRange / numBins;
  const slices = new Array(numBins).fill(null).map(() => ({ buyVolume: 0, sellVolume: 0, totalVolume: 0 }));

  candles.forEach((candle) => {
    const volume = candle.volume || 0;
    const isBuy = candle.close >= candle.open;
    const lowBin = Math.max(0, Math.floor((candle.low - priceLow) / binSize));
    const highBin = Math.min(numBins - 1, Math.floor((candle.high - priceLow) / binSize));
    const touched = Math.max(1, highBin - lowBin + 1);
    const share = volume / touched;
    for (let i = lowBin; i <= highBin; i += 1) {
      if (isBuy) slices[i].buyVolume += share;
      else slices[i].sellVolume += share;
      slices[i].totalVolume += share;
    }
  });

  let pocBin = 0;
  let maxVolume = slices[0].totalVolume;
  for (let i = 1; i < numBins; i += 1) {
    if (slices[i].totalVolume > maxVolume) {
      maxVolume = slices[i].totalVolume;
      pocBin = i;
    }
  }

  const totalVolume = slices.reduce((sum, b) => sum + b.totalVolume, 0);
  const targetVolume = totalVolume * valueAreaPercent;

  // Grow the value area outwards from the poc, each step taking the larger neighbour
  let valueAreaVolume = slices[pocBin].totalVolume;
  let vahBin = pocBin;
  let valBin = pocBin;
  while (valueAreaVolume < targetVolume && (vahBin < numBins - 1 || valBin > 0)) {
    const upVolume = vahBin < numBins - 1 ? slices[vahBin + 1].totalVolume : 0;
    const downVolume = valBin > 0 ? slices[valBin - 1].totalVolume : 0;
    if (upVolume >= downVolume && vahBin < numBins - 1) {
      vahBin += 1;
      valueAreaVolume += upVolume;
    } else if (valBin > 0) {
      valBin -= 1;
      valueAreaVolume += downVolume;
    } else {
      vahBin += 1;
      valueAreaVolume += upVolume;
    }
  }

  slices.forEach((slice, i) => {
    slice.inValueArea = i >= valBin && i <= vahBin;
    slice.isPOC = i === pocBin;
  });

  return {
    bins: slices,
    vah: priceLow + (vahBin + 1) * binSize,
    val: priceLow + valBin * binSize,
    poc: priceLow + (pocBin + 0.5) * binSize,
    maxVolume,
    priceLow,
    priceHigh,
    binSize,
    pocBin,
    vahBin,
    valBin,
  };
}
