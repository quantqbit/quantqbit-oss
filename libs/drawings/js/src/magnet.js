/**
 * Three-state OHLC magnet snapping and 45-degree Shift angle constraint.
 */

export function resolveMagnetMode(mode = 'off', invert = false) {
  if (!invert) return mode;
  return mode === 'off' ? 'weak' : 'off';
}

export function snapPoint(raw, projector, options = {}) {
  const { mode = 'off', thresholdPx = 20, invert = false } = options;
  const activeMode = resolveMagnetMode(mode, invert);
  if (activeMode === 'off' || !raw || !projector) {
    return { time: raw?.time ?? 0, price: raw?.price ?? 0, snapped: false, field: null };
  }

  const bar = projector.nearestBar(raw.time);
  if (!bar) {
    return { time: raw.time, price: raw.price, snapped: false, field: null };
  }

  const candidates = [];
  for (const field of ['open', 'high', 'low', 'close', 'value']) {
    const val = bar[field];
    if (typeof val === 'number' && Number.isFinite(val)) {
      candidates.push({ field, price: val });
    }
  }
  if (candidates.length === 0) {
    return { time: raw.time, price: raw.price, snapped: false, field: null };
  }

  const pointerY = Number.isFinite(raw.y) ? raw.y : projector.priceToY(raw.price);
  if (pointerY == null) {
    return { time: raw.time, price: raw.price, snapped: false, field: null };
  }

  let best = null;
  let bestDist = Infinity;
  for (let i = 0; i < candidates.length; i += 1) {
    const cy = projector.priceToY(candidates[i].price);
    if (cy == null) continue;
    const dist = Math.abs(cy - pointerY);
    if (dist < bestDist) {
      bestDist = dist;
      best = candidates[i];
    }
  }

  if (!best) return { time: raw.time, price: raw.price, snapped: false, field: null };
  if (activeMode === 'weak' && bestDist > thresholdPx) {
    return { time: raw.time, price: raw.price, snapped: false, field: null };
  }

  return { time: bar.time, price: best.price, snapped: true, field: best.field };
}

/**
 * Constrain a pixel point relative to an anchor pixel point to the nearest multiple of 45 degrees.
 */
export function constrainAngle(anchorPx, currentPx) {
  if (!anchorPx || !currentPx) return currentPx;
  const dx = currentPx.x - anchorPx.x;
  const dy = currentPx.y - anchorPx.y;
  const len = Math.hypot(dx, dy);
  if (!(len > 0)) return currentPx;
  const step = Math.PI / 4;
  const snappedAngle = Math.round(Math.atan2(dy, dx) / step) * step;
  return {
    x: anchorPx.x + Math.cos(snappedAngle) * len,
    y: anchorPx.y + Math.sin(snappedAngle) * len,
  };
}

