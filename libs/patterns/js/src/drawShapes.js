import { createTimeToXResolver, estimateBarStepSec, extractSortedBarTimes } from './timeToX.js';

export const DEFAULT_DRAW_OPTIONS = {
  /** Font family for every label. */
  fontFamily: 'sans-serif',
  /** Background of the label pills. */
  labelBackground: 'rgba(11, 15, 23, 0.92)',
  /** Stroke colour for shapes that give none. */
  defaultColor: '#00E5FF',
  /** Set false to draw shapes without their label pills. */
  showLabels: true,
  /**
   * A shape whose newest point lies more than this many bars past the last
   * candle is not drawn (it belongs to data the chart does not have yet).
   * `null` turns the check off.
   */
  futureGraceBars: 5,
  /**
   * The same check counted in seconds instead of bars. When set (a number), it is used
   * in place of `futureGraceBars`. Useful when the allowance must not grow with the candle size.
   */
  futureGraceSeconds: null,
  /** Extra drawing functions by shape `kind`: `(shape, tools) => void`. */
  renderers: {},
};

/**
 * Draw shapes onto a Lightweight Charts bitmap scope.
 *
 * @param {object} scope  what `target.useBitmapCoordinateSpace` hands over:
 *   `{ context, bitmapSize, horizontalPixelRatio, verticalPixelRatio }`
 * @param {{ timeScale: object, series: object }} env  the chart's time scale and the series the shapes belong to
 * @param {Array<object>} shapes
 * @param {object} [userOptions]  see DEFAULT_DRAW_OPTIONS
 */
export function drawShapes(scope, env, shapes, userOptions = {}) {
  const { timeScale, series } = env || {};
  if (!Array.isArray(shapes) || shapes.length === 0 || !timeScale || !series) return;
  const options = { ...DEFAULT_DRAW_OPTIONS, ...userOptions };
  const { context: ctx, bitmapSize, horizontalPixelRatio: hpr, verticalPixelRatio: vpr } = scope;

  const visRange = typeof timeScale.getVisibleRange === 'function' ? timeScale.getVisibleRange() : null;
  const visFrom = visRange && typeof visRange.from === 'number' ? visRange.from : null;
  const visTo = visRange && typeof visRange.to === 'number' ? visRange.to : null;

  const resolveTimeX = createTimeToXResolver(timeScale, series);
  const barTimes = extractSortedBarTimes(series);
  const lastBarTime = barTimes.length > 0 ? barTimes[barTimes.length - 1] : null;
  let futureLimit = null;
  if (lastBarTime != null) {
    if (Number.isFinite(options.futureGraceSeconds)) futureLimit = lastBarTime + options.futureGraceSeconds;
    else if (options.futureGraceBars != null) futureLimit = lastBarTime + options.futureGraceBars * estimateBarStepSec(barTimes);
  }

  /** time -> x in bitmap pixels, or null when it cannot be placed. */
  const timeToX = (time) => {
    const x = resolveTimeX(time);
    return x == null ? null : x * hpr;
  };
  /** price -> y in bitmap pixels, or null when it cannot be placed. */
  const priceToY = (price) => {
    const y = series.priceToCoordinate(price);
    return y == null ? null : y * vpr;
  };
  const toCoords = (points) => {
    const out = [];
    for (let i = 0; i < points.length; i += 1) {
      const x = timeToX(points[i].time);
      const y = priceToY(points[i].price);
      if (x == null || y == null) return null;
      out.push({ x, y });
    }
    return out;
  };

  const pendingLabels = [];
  const addLabel = (label) => {
    if (label && label.text) pendingLabels.push(label);
  };
  const tools = {
    ctx, hpr, vpr, bitmapSize, timeToX, priceToY, toCoords, addLabel,
    visibleRange: { from: visFrom, to: visTo },
    lastBarTime,
    timeScale,
    series,
    options,
  };

  shapes.forEach((shape) => {
    if (!shape) return;
    const custom = shape.kind ? options.renderers?.[shape.kind] : null;
    if (typeof custom === 'function') {
      ctx.save();
      try {
        custom(shape, tools);
      } finally {
        ctx.restore();
      }
      return;
    }
    drawPolygonShape(shape, tools, { visFrom, futureLimit });
  });

  if (options.showLabels) drawLabelPills(pendingLabels, tools);
}

function drawPolygonShape(shape, tools, { visFrom, futureLimit }) {
  const { ctx, hpr, vpr, bitmapSize, toCoords, addLabel, options } = tools;
  const pts = shape.points || [];
  if (pts.length < 2) return;
  const maxPtTime = Math.max(...pts.map((p) => Number(p.time || 0)));
  // Entirely before the visible range.
  if (visFrom != null && maxPtTime < visFrom) return;
  // Reaches too far past the last candle.
  if (futureLimit != null && maxPtTime > futureLimit) return;

  const coords = toCoords(pts);
  if (!coords) return;
  const xs = coords.map((c) => c.x);
  const ys = coords.map((c) => c.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  // Entirely off screen.
  if (maxX < -20 * hpr || minX > bitmapSize.width + 20 * hpr) return;

  const strokeColor = shape.strokeColor || options.defaultColor;
  ctx.save();

  // 1. Light fill: the listed sub-polygons, or the whole outline.
  if (Array.isArray(shape.subPolygons) && shape.subPolygons.length > 0 && shape.fillColor) {
    ctx.fillStyle = shape.fillColor;
    shape.subPolygons.forEach((idxs) => {
      if (!Array.isArray(idxs) || idxs.length < 3) return;
      const first = coords[idxs[0]];
      if (!first) return;
      ctx.beginPath();
      ctx.moveTo(first.x, first.y);
      for (let k = 1; k < idxs.length; k += 1) {
        const pt = coords[idxs[k]];
        if (pt) ctx.lineTo(pt.x, pt.y);
      }
      ctx.closePath();
      ctx.fill();
    });
  } else if (coords.length >= 3 && shape.fillColor) {
    ctx.fillStyle = shape.fillColor;
    ctx.beginPath();
    ctx.moveTo(coords[0].x, coords[0].y);
    for (let i = 1; i < coords.length; i += 1) ctx.lineTo(coords[i].x, coords[i].y);
    ctx.closePath();
    ctx.fill();
    // Faint dotted outline so the filled area always has an edge.
    ctx.save();
    ctx.globalAlpha = 0.4;
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = 1 * hpr;
    ctx.setLineDash([3 * hpr, 3 * hpr]);
    ctx.stroke();
    ctx.restore();
  }

  // 2. Main lines: the listed edges, or the outline.
  ctx.strokeStyle = strokeColor;
  ctx.lineWidth = (shape.lineWidth || 2.2) * hpr;
  ctx.setLineDash(shape.dashed ? [6 * hpr, 4 * hpr] : []);
  const hasEdges = Array.isArray(shape.edges) && shape.edges.length > 0;
  if (hasEdges) {
    shape.edges.forEach(([aIdx, bIdx]) => {
      const a = coords[aIdx];
      const b = coords[bIdx];
      if (!a || !b) return;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    });
  } else {
    ctx.beginPath();
    ctx.moveTo(coords[0].x, coords[0].y);
    for (let i = 1; i < coords.length; i += 1) ctx.lineTo(coords[i].x, coords[i].y);
    if (coords.length >= 3) ctx.closePath();
    ctx.stroke();
  }

  // 3. Extra lines (flag pole, neckline, ratio diagonals, gap markers).
  if (Array.isArray(shape.extraLines)) {
    shape.extraLines.forEach((line) => {
      const lpts = line.points || [];
      if (lpts.length < 2) return;
      const lcoords = toCoords(lpts);
      if (!lcoords) return;
      ctx.save();
      ctx.strokeStyle = line.color || strokeColor;
      ctx.lineWidth = (line.lineWidth || 1.8) * hpr;
      ctx.setLineDash(line.dashed ? [5 * hpr, 4 * hpr] : []);
      ctx.beginPath();
      ctx.moveTo(lcoords[0].x, lcoords[0].y);
      for (let j = 1; j < lcoords.length; j += 1) ctx.lineTo(lcoords[j].x, lcoords[j].y);
      ctx.stroke();
      if (line.label) {
        const last = lcoords[lcoords.length - 1];
        ctx.setLineDash([]);
        ctx.font = `600 ${Math.round(9.5 * vpr)}px ${options.fontFamily}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = line.color || strokeColor;
        ctx.fillText(String(line.label), (lcoords[0].x + last.x) / 2, (lcoords[0].y + last.y) / 2 - 6 * vpr);
      }
      ctx.restore();
    });
  }

  // 4. A dot on every corner of the main lines.
  ctx.setLineDash([]);
  ctx.fillStyle = strokeColor;
  const corners = hasEdges ? Array.from(new Set(shape.edges.flat())) : coords.map((_, i) => i);
  corners.forEach((vi) => {
    const pt = coords[vi];
    if (!pt) return;
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, 2.5 * hpr, 0, Math.PI * 2);
    ctx.fill();
  });

  // 5. Letters on corners (X, A, B, C, D on harmonic patterns).
  if (Array.isArray(shape.vertexLabels) && shape.vertexLabels.length > 0) {
    ctx.font = `700 ${Math.round(10 * vpr)}px ${options.fontFamily}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = strokeColor;
    shape.vertexLabels.forEach((vl) => {
      const pt = coords[vl.index];
      if (!pt || !vl.text) return;
      ctx.fillText(String(vl.text), pt.x, pt.y + (vl.position === 'above' ? -10 : 10) * vpr);
    });
  }
  ctx.restore();

  if (shape.label) {
    // The label hangs off the part of the shape that is on screen.
    const visMinX = Math.max(0, minX);
    const visMaxX = Math.min(bitmapSize.width, maxX);
    const below = shape.labelPosition === 'below';
    addLabel({
      text: String(shape.label),
      color: strokeColor,
      anchorX: visMaxX > visMinX ? (visMinX + visMaxX) / 2 : (minX + maxX) / 2,
      anchorY: below ? maxY : minY,
      below,
    });
  }
}

/** Label pills, drawn last and nudged apart so none overlap. */
function drawLabelPills(labels, tools) {
  const { ctx, hpr, vpr, bitmapSize, options } = tools;
  if (labels.length === 0) return;
  const fontSize = Math.round(11 * vpr);
  const padX = 6 * hpr;
  const padY = 3 * vpr;
  const boxH = fontSize + padY * 2;
  const gap = 4 * vpr;
  const placed = [];

  labels.forEach((lbl) => {
    ctx.save();
    ctx.setLineDash([]);
    ctx.font = `700 ${fontSize}px ${options.fontFamily}`;
    const boxW = ctx.measureText(lbl.text).width + padX * 2;

    // Keep the pill inside the chart, as close to its shape as possible.
    const minLeft = 6 * hpr;
    const maxLeft = Math.max(minLeft, bitmapSize.width - boxW - 6 * hpr);
    const boxLeft = Math.min(Math.max(lbl.anchorX - boxW / 2, minLeft), maxLeft);
    const boxCenterX = boxLeft + boxW / 2;
    let boxTop = lbl.below ? lbl.anchorY + 8 * vpr : lbl.anchorY - boxH - 8 * vpr;

    const overlaps = (top) => placed.some((r) => (
      boxLeft < r.right + 3 * hpr
      && boxLeft + boxW > r.left - 3 * hpr
      && top < r.bottom + 2 * vpr
      && top + boxH > r.top - 2 * vpr
    ));
    const stepY = (boxH + gap) * (lbl.below ? 1 : -1);
    for (let tries = 0; overlaps(boxTop) && tries < 8; tries += 1) boxTop += stepY;
    boxTop = Math.min(Math.max(boxTop, 4 * vpr), Math.max(4 * vpr, bitmapSize.height - boxH - 4 * vpr));
    placed.push({ left: boxLeft, right: boxLeft + boxW, top: boxTop, bottom: boxTop + boxH });

    // Leader line from the shape to the pill, with a dot on the shape.
    ctx.strokeStyle = lbl.color;
    ctx.lineWidth = 1.25 * hpr;
    ctx.globalAlpha = 0.85;
    ctx.beginPath();
    ctx.moveTo(lbl.anchorX, lbl.anchorY);
    ctx.lineTo(boxCenterX, lbl.below ? boxTop : boxTop + boxH);
    ctx.stroke();
    ctx.fillStyle = lbl.color;
    ctx.beginPath();
    ctx.arc(lbl.anchorX, lbl.anchorY, 3 * hpr, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;

    ctx.fillStyle = options.labelBackground;
    ctx.fillRect(boxLeft, boxTop, boxW, boxH);
    ctx.strokeStyle = lbl.color;
    ctx.lineWidth = 1.25 * hpr;
    ctx.strokeRect(boxLeft, boxTop, boxW, boxH);

    ctx.fillStyle = lbl.color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(lbl.text, boxCenterX, boxTop + boxH / 2 + 0.5 * vpr);
    ctx.restore();
  });
}
