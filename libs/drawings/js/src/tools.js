import {
  computeAnchoredVWAP,
  computeMeasureStats,
  computePositionMetrics,
  computeRangeVolumeProfile,
} from './analytics.js';

export const DEFAULT_FIB_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
export const DEFAULT_FIB_EXT_LEVELS = [0, 0.618, 1, 1.272, 1.618, 2.618];

const DEFAULT_COLOR = '#4C9AFF';

function distToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (!(lenSq > 0)) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function projectPoint(pt, proj) {
  const x = proj.timeToX(pt.time);
  const y = proj.priceToY(pt.price);
  if (x == null || y == null) return null;
  return { x, y };
}

function drawBadge(ctx, text, x, y, bg, color, vpr, align = 'left') {
  ctx.save();
  ctx.setLineDash([]);
  ctx.font = `600 ${Math.round(10 * vpr)}px sans-serif`;
  const padX = 5 * vpr;
  const w = ctx.measureText(text).width + padX * 2;
  const h = 15 * vpr;
  const left = align === 'center' ? x - w / 2 : (align === 'right' ? x - w : x);
  const top = y - h / 2;
  ctx.fillStyle = bg;
  ctx.fillRect(left, top, w, h);
  ctx.strokeStyle = color;
  ctx.lineWidth = 1 * vpr;
  ctx.strokeRect(left, top, w, h);
  ctx.fillStyle = color;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, left + padX, top + h / 2 + 0.5 * vpr);
  ctx.restore();
}

function drawHandles(ctx, handles, color, hpr, vpr) {
  ctx.save();
  ctx.setLineDash([]);
  for (let i = 0; i < handles.length; i += 1) {
    const h = handles[i];
    ctx.fillStyle = '#FFFFFF';
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.6 * vpr;
    ctx.beginPath();
    ctx.arc(h.x * hpr, h.y * vpr, 4.5 * hpr, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}

function pointHandles(drawing, proj) {
  const out = [];
  for (let i = 0; i < drawing.points.length; i += 1) {
    const p = projectPoint(drawing.points[i], proj);
    if (p) out.push({ index: i, x: p.x, y: p.y });
  }
  return out;
}

function defaultDrag(drawing, handleIndex, newAnchor) {
  const pts = drawing.points.map((p) => ({ ...p }));
  if (handleIndex >= 0 && handleIndex < pts.length) {
    pts[handleIndex] = { time: newAnchor.time, price: newAnchor.price };
  }
  return { ...drawing, points: pts };
}

function moveAllPoints(drawing, deltaTime, deltaPrice) {
  return {
    ...drawing,
    points: drawing.points.map((p) => ({
      time: p.time + deltaTime,
      price: p.price + deltaPrice,
    })),
  };
}

function extendLineToBounds(p0, p1, width, mode) {
  const dx = p1.x - p0.x;
  const dy = p1.y - p0.y;
  if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6) return [p0, p1];
  const scale = Math.max(width, 2000) * 2 / Math.max(Math.hypot(dx, dy), 1);
  const a = mode === 'extended' ? { x: p0.x - dx * scale, y: p0.y - dy * scale } : p0;
  const b = (mode === 'ray' || mode === 'extended') ? { x: p1.x + dx * scale, y: p1.y + dy * scale } : p1;
  return [a, b];
}

function makeLineTool(type, mode) {
  return {
    type,
    requiredPoints: 2,
    getHandles: pointHandles,
    applyHandleDrag: defaultDrag,
    move: moveAllPoints,
    hitTest(drawing, ptPx, proj, radiusPx) {
      if (drawing.points.length < 2) return false;
      const p0 = projectPoint(drawing.points[0], proj);
      const p1 = projectPoint(drawing.points[1], proj);
      if (!p0 || !p1) return false;
      const [a, b] = extendLineToBounds(p0, p1, proj.width || 1200, mode);
      return distToSegment(ptPx.x, ptPx.y, a.x, a.y, b.x, b.y) <= radiusPx;
    },
    draw(drawing, scope, proj, state) {
      if (drawing.points.length < 2) return;
      const p0 = projectPoint(drawing.points[0], proj);
      const p1 = projectPoint(drawing.points[1], proj);
      if (!p0 || !p1) return;
      const { context: ctx, bitmapSize, horizontalPixelRatio: hpr, verticalPixelRatio: vpr } = scope;
      const color = drawing.style?.color || DEFAULT_COLOR;
      const [a, b] = extendLineToBounds(p0, p1, bitmapSize.width / hpr, mode);
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = (drawing.style?.lineWidth || 1.8) * vpr;
      ctx.setLineDash(drawing.style?.dashed ? [6 * hpr, 4 * hpr] : []);
      ctx.beginPath();
      ctx.moveTo(a.x * hpr, a.y * vpr);
      ctx.lineTo(b.x * hpr, b.y * vpr);
      ctx.stroke();
      ctx.restore();
      if (state.showHandles) drawHandles(ctx, pointHandles(drawing, proj), color, hpr, vpr);
    },
  };
}

const hlineTool = {
  type: 'hline',
  requiredPoints: 1,
  getHandles: pointHandles,
  applyHandleDrag: defaultDrag,
  move: moveAllPoints,
  hitTest(drawing, ptPx, proj, radiusPx) {
    const y = proj.priceToY(drawing.points[0]?.price);
    return y != null && Math.abs(ptPx.y - y) <= radiusPx;
  },
  draw(drawing, scope, proj, state) {
    const y = proj.priceToY(drawing.points[0]?.price);
    if (y == null) return;
    const { context: ctx, bitmapSize, horizontalPixelRatio: hpr, verticalPixelRatio: vpr } = scope;
    const color = drawing.style?.color || DEFAULT_COLOR;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = (drawing.style?.lineWidth || 1.5) * vpr;
    ctx.setLineDash(drawing.style?.dashed === false ? [] : [5 * hpr, 4 * hpr]);
    ctx.beginPath();
    ctx.moveTo(0, y * vpr);
    ctx.lineTo(bitmapSize.width, y * vpr);
    ctx.stroke();
    ctx.restore();
    drawBadge(ctx, drawing.points[0].price.toFixed(2), bitmapSize.width - 4 * hpr, y * vpr, 'rgba(15,19,28,0.9)', color, vpr, 'right');
    if (state.showHandles) drawHandles(ctx, pointHandles(drawing, proj), color, hpr, vpr);
  },
};

const hrayTool = {
  type: 'hray',
  requiredPoints: 1,
  getHandles: pointHandles,
  applyHandleDrag: defaultDrag,
  move: moveAllPoints,
  hitTest(drawing, ptPx, proj, radiusPx) {
    const p0 = projectPoint(drawing.points[0], proj);
    return p0 != null && ptPx.x >= p0.x - radiusPx && Math.abs(ptPx.y - p0.y) <= radiusPx;
  },
  draw(drawing, scope, proj, state) {
    const p0 = projectPoint(drawing.points[0], proj);
    if (!p0) return;
    const { context: ctx, bitmapSize, horizontalPixelRatio: hpr, verticalPixelRatio: vpr } = scope;
    const color = drawing.style?.color || DEFAULT_COLOR;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = (drawing.style?.lineWidth || 1.5) * vpr;
    ctx.beginPath();
    ctx.moveTo(p0.x * hpr, p0.y * vpr);
    ctx.lineTo(bitmapSize.width, p0.y * vpr);
    ctx.stroke();
    ctx.restore();
    if (state.showHandles) drawHandles(ctx, [p0].map((p) => ({ index: 0, ...p })), color, hpr, vpr);
  },
};

const vlineTool = {
  type: 'vline',
  requiredPoints: 1,
  getHandles: pointHandles,
  applyHandleDrag: defaultDrag,
  move: moveAllPoints,
  hitTest(drawing, ptPx, proj, radiusPx) {
    const x = proj.timeToX(drawing.points[0]?.time);
    return x != null && Math.abs(ptPx.x - x) <= radiusPx;
  },
  draw(drawing, scope, proj, state) {
    const x = proj.timeToX(drawing.points[0]?.time);
    if (x == null) return;
    const { context: ctx, bitmapSize, horizontalPixelRatio: hpr, verticalPixelRatio: vpr } = scope;
    const color = drawing.style?.color || DEFAULT_COLOR;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = (drawing.style?.lineWidth || 1.5) * vpr;
    ctx.setLineDash([5 * hpr, 4 * hpr]);
    ctx.beginPath();
    ctx.moveTo(x * hpr, 0);
    ctx.lineTo(x * hpr, bitmapSize.height);
    ctx.stroke();
    ctx.restore();
    if (state.showHandles) drawHandles(ctx, pointHandles(drawing, proj), color, hpr, vpr);
  },
};

const channelTool = {
  type: 'channel',
  requiredPoints: 3,
  getHandles: pointHandles,
  applyHandleDrag: defaultDrag,
  move: moveAllPoints,
  hitTest(drawing, ptPx, proj, radiusPx) {
    if (drawing.points.length < 2) return false;
    const p0 = projectPoint(drawing.points[0], proj);
    const p1 = projectPoint(drawing.points[1], proj);
    if (!p0 || !p1) return false;
    if (distToSegment(ptPx.x, ptPx.y, p0.x, p0.y, p1.x, p1.y) <= radiusPx) return true;
    if (drawing.points.length >= 3) {
      const p2 = projectPoint(drawing.points[2], proj);
      if (p2) {
        const dy = p2.y - (p0.y + ((p1.y - p0.y) * (p2.x - p0.x)) / (Math.abs(p1.x - p0.x) < 1e-6 ? 1 : p1.x - p0.x));
        if (distToSegment(ptPx.x, ptPx.y, p0.x, p0.y + dy, p1.x, p1.y + dy) <= radiusPx) return true;
      }
    }
    return false;
  },
  draw(drawing, scope, proj, state) {
    if (drawing.points.length < 2) return;
    const p0 = projectPoint(drawing.points[0], proj);
    const p1 = projectPoint(drawing.points[1], proj);
    if (!p0 || !p1) return;
    const { context: ctx, horizontalPixelRatio: hpr, verticalPixelRatio: vpr } = scope;
    const color = drawing.style?.color || DEFAULT_COLOR;
    const fill = drawing.style?.fillColor || 'rgba(76, 154, 255, 0.14)';

    let dy = 0;
    if (drawing.points.length >= 3) {
      const p2 = projectPoint(drawing.points[2], proj);
      if (p2) {
        const baseY = p0.y + ((p1.y - p0.y) * (p2.x - p0.x)) / (Math.abs(p1.x - p0.x) < 1e-6 ? 1 : p1.x - p0.x);
        dy = p2.y - baseY;
      }
    }
    ctx.save();
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.moveTo(p0.x * hpr, p0.y * vpr);
    ctx.lineTo(p1.x * hpr, p1.y * vpr);
    ctx.lineTo(p1.x * hpr, (p1.y + dy) * vpr);
    ctx.lineTo(p0.x * hpr, (p0.y + dy) * vpr);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = color;
    ctx.lineWidth = (drawing.style?.lineWidth || 1.6) * vpr;
    ctx.beginPath();
    ctx.moveTo(p0.x * hpr, p0.y * vpr);
    ctx.lineTo(p1.x * hpr, p1.y * vpr);
    ctx.moveTo(p0.x * hpr, (p0.y + dy) * vpr);
    ctx.lineTo(p1.x * hpr, (p1.y + dy) * vpr);
    ctx.stroke();

    ctx.setLineDash([4 * hpr, 4 * hpr]);
    ctx.globalAlpha = 0.7;
    ctx.beginPath();
    ctx.moveTo(p0.x * hpr, (p0.y + dy / 2) * vpr);
    ctx.lineTo(p1.x * hpr, (p1.y + dy / 2) * vpr);
    ctx.stroke();
    ctx.restore();

    if (state.showHandles) drawHandles(ctx, pointHandles(drawing, proj), color, hpr, vpr);
  },
};

function rectHandles(drawing, proj) {
  if (drawing.points.length < 2) return pointHandles(drawing, proj);
  const p0 = projectPoint(drawing.points[0], proj);
  const p1 = projectPoint(drawing.points[1], proj);
  if (!p0 || !p1) return [];
  const mx = (p0.x + p1.x) / 2;
  const my = (p0.y + p1.y) / 2;
  return [
    { index: 0, x: p0.x, y: p0.y },
    { index: 1, x: p1.x, y: p1.y },
    { index: 2, x: p1.x, y: p0.y },
    { index: 3, x: p0.x, y: p1.y },
    { index: 4, x: mx, y: p0.y },
    { index: 5, x: mx, y: p1.y },
    { index: 6, x: p0.x, y: my },
    { index: 7, x: p1.x, y: my },
  ];
}

const rectTool = {
  type: 'rect',
  requiredPoints: 2,
  getHandles: rectHandles,
  applyHandleDrag(drawing, handleIndex, newAnchor) {
    const [a, b] = drawing.points.map((p) => ({ ...p }));
    if (handleIndex === 0) return { ...drawing, points: [newAnchor, b] };
    if (handleIndex === 1) return { ...drawing, points: [a, newAnchor] };
    if (handleIndex === 2) return { ...drawing, points: [{ time: a.time, price: newAnchor.price }, { time: newAnchor.time, price: b.price }] };
    if (handleIndex === 3) return { ...drawing, points: [{ time: newAnchor.time, price: a.price }, { time: b.time, price: newAnchor.price }] };
    if (handleIndex === 4) return { ...drawing, points: [{ time: a.time, price: newAnchor.price }, b] };
    if (handleIndex === 5) return { ...drawing, points: [a, { time: b.time, price: newAnchor.price }] };
    if (handleIndex === 6) return { ...drawing, points: [{ time: newAnchor.time, price: a.price }, b] };
    if (handleIndex === 7) return { ...drawing, points: [a, { time: newAnchor.time, price: b.price }] };
    return drawing;
  },
  move: moveAllPoints,
  hitTest(drawing, ptPx, proj, radiusPx) {
    if (drawing.points.length < 2) return false;
    const p0 = projectPoint(drawing.points[0], proj);
    const p1 = projectPoint(drawing.points[1], proj);
    if (!p0 || !p1) return false;
    const minX = Math.min(p0.x, p1.x);
    const maxX = Math.max(p0.x, p1.x);
    const minY = Math.min(p0.y, p1.y);
    const maxY = Math.max(p0.y, p1.y);
    return ptPx.x >= minX - radiusPx && ptPx.x <= maxX + radiusPx && ptPx.y >= minY - radiusPx && ptPx.y <= maxY + radiusPx;
  },
  draw(drawing, scope, proj, state) {
    if (drawing.points.length < 2) return;
    const p0 = projectPoint(drawing.points[0], proj);
    const p1 = projectPoint(drawing.points[1], proj);
    if (!p0 || !p1) return;
    const { context: ctx, horizontalPixelRatio: hpr, verticalPixelRatio: vpr } = scope;
    const color = drawing.style?.color || DEFAULT_COLOR;
    const fill = drawing.style?.fillColor || 'rgba(76, 154, 255, 0.14)';
    const x = Math.min(p0.x, p1.x) * hpr;
    const y = Math.min(p0.y, p1.y) * vpr;
    const w = Math.abs(p1.x - p0.x) * hpr;
    const h = Math.abs(p1.y - p0.y) * vpr;
    ctx.save();
    ctx.fillStyle = fill;
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = color;
    ctx.lineWidth = (drawing.style?.lineWidth || 1.5) * vpr;
    ctx.strokeRect(x, y, w, h);
    ctx.restore();
    if (state.showHandles) drawHandles(ctx, rectHandles(drawing, proj), color, hpr, vpr);
  },
};

const fibRetracementTool = {
  type: 'fib_retracement',
  requiredPoints: 2,
  getHandles: pointHandles,
  applyHandleDrag: defaultDrag,
  move: moveAllPoints,
  hitTest(drawing, ptPx, proj, radiusPx) {
    if (drawing.points.length < 2) return false;
    const p0 = projectPoint(drawing.points[0], proj);
    const p1 = projectPoint(drawing.points[1], proj);
    if (!p0 || !p1) return false;
    const minX = Math.min(p0.x, p1.x);
    const maxX = Math.max(p0.x, p1.x);
    if (ptPx.x < minX - radiusPx || ptPx.x > maxX + radiusPx) return false;
    const levels = drawing.options?.levels || DEFAULT_FIB_LEVELS;
    const diff = drawing.points[1].price - drawing.points[0].price;
    return levels.some((lvl) => {
      const y = proj.priceToY(drawing.points[1].price - diff * lvl);
      return y != null && Math.abs(ptPx.y - y) <= radiusPx;
    });
  },
  draw(drawing, scope, proj, state) {
    if (drawing.points.length < 2) return;
    const p0 = projectPoint(drawing.points[0], proj);
    const p1 = projectPoint(drawing.points[1], proj);
    if (!p0 || !p1) return;
    const { context: ctx, horizontalPixelRatio: hpr, verticalPixelRatio: vpr } = scope;
    const color = drawing.style?.color || '#FFD54F';
    const levels = drawing.options?.levels || DEFAULT_FIB_LEVELS;
    const diff = drawing.points[1].price - drawing.points[0].price;
    const left = Math.min(p0.x, p1.x) * hpr;
    const right = Math.max(p0.x, p1.x) * hpr;

    ctx.save();
    ctx.setLineDash([4 * hpr, 3 * hpr]);
    ctx.strokeStyle = color;
    ctx.globalAlpha = 0.5;
    ctx.lineWidth = 1 * vpr;
    ctx.beginPath();
    ctx.moveTo(p0.x * hpr, p0.y * vpr);
    ctx.lineTo(p1.x * hpr, p1.y * vpr);
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.setLineDash([]);

    for (let i = 0; i < levels.length; i += 1) {
      const lvl = levels[i];
      const price = drawing.points[1].price - diff * lvl;
      const y = proj.priceToY(price);
      if (y == null) continue;
      ctx.strokeStyle = color;
      ctx.lineWidth = (lvl === 0.618 || lvl === 0.5 ? 1.6 : 1.1) * vpr;
      ctx.beginPath();
      ctx.moveTo(left, y * vpr);
      ctx.lineTo(right, y * vpr);
      ctx.stroke();
      ctx.font = `600 ${Math.round(9.5 * vpr)}px sans-serif`;
      ctx.fillStyle = color;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'bottom';
      ctx.fillText(`${lvl} (${price.toFixed(2)})`, left + 4 * hpr, y * vpr - 2 * vpr);
    }
    ctx.restore();
    if (state.showHandles) drawHandles(ctx, pointHandles(drawing, proj), color, hpr, vpr);
  },
};

const fibExtensionTool = {
  type: 'fib_extension',
  requiredPoints: 3,
  getHandles: pointHandles,
  applyHandleDrag: defaultDrag,
  move: moveAllPoints,
  hitTest(drawing, ptPx, proj, radiusPx) {
    if (drawing.points.length < 3) return false;
    const p0 = projectPoint(drawing.points[0], proj);
    const p1 = projectPoint(drawing.points[1], proj);
    const p2 = projectPoint(drawing.points[2], proj);
    if (!p0 || !p1 || !p2) return false;
    return (
      distToSegment(ptPx.x, ptPx.y, p0.x, p0.y, p1.x, p1.y) <= radiusPx
      || distToSegment(ptPx.x, ptPx.y, p1.x, p1.y, p2.x, p2.y) <= radiusPx
    );
  },
  draw(drawing, scope, proj, state) {
    if (drawing.points.length < 2) return;
    const p0 = projectPoint(drawing.points[0], proj);
    const p1 = projectPoint(drawing.points[1], proj);
    const p2 = drawing.points.length >= 3 ? projectPoint(drawing.points[2], proj) : null;
    if (!p0 || !p1) return;
    const { context: ctx, horizontalPixelRatio: hpr, verticalPixelRatio: vpr } = scope;
    const color = drawing.style?.color || '#BA68C8';
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.4 * vpr;
    ctx.setLineDash([4 * hpr, 3 * hpr]);
    ctx.beginPath();
    ctx.moveTo(p0.x * hpr, p0.y * vpr);
    ctx.lineTo(p1.x * hpr, p1.y * vpr);
    if (p2) ctx.lineTo(p2.x * hpr, p2.y * vpr);
    ctx.stroke();
    ctx.setLineDash([]);

    if (p2) {
      const leg = drawing.points[1].price - drawing.points[0].price;
      const levels = drawing.options?.levels || DEFAULT_FIB_EXT_LEVELS;
      const right = Math.max(p2.x + 160, p1.x + 80) * hpr;
      for (let i = 0; i < levels.length; i += 1) {
        const lvl = levels[i];
        const price = drawing.points[2].price + leg * lvl;
        const y = proj.priceToY(price);
        if (y == null) continue;
        ctx.beginPath();
        ctx.moveTo(p2.x * hpr, y * vpr);
        ctx.lineTo(right, y * vpr);
        ctx.stroke();
        ctx.font = `600 ${Math.round(9.5 * vpr)}px sans-serif`;
        ctx.fillStyle = color;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'bottom';
        ctx.fillText(`${lvl} (${price.toFixed(2)})`, p2.x * hpr + 4 * hpr, y * vpr - 2 * vpr);
      }
    }
    ctx.restore();
    if (state.showHandles) drawHandles(ctx, pointHandles(drawing, proj), color, hpr, vpr);
  },
};

const calloutTool = {
  type: 'callout',
  requiredPoints: 2,
  getHandles: pointHandles,
  applyHandleDrag: defaultDrag,
  move: moveAllPoints,
  hitTest(drawing, ptPx, proj, radiusPx) {
    if (drawing.points.length < 2) return false;
    const p0 = projectPoint(drawing.points[0], proj);
    const p1 = projectPoint(drawing.points[1], proj);
    if (!p0 || !p1) return false;
    return distToSegment(ptPx.x, ptPx.y, p0.x, p0.y, p1.x, p1.y) <= radiusPx || Math.hypot(ptPx.x - p1.x, ptPx.y - p1.y) <= radiusPx + 18;
  },
  draw(drawing, scope, proj, state) {
    if (drawing.points.length < 2) return;
    const p0 = projectPoint(drawing.points[0], proj);
    const p1 = projectPoint(drawing.points[1], proj);
    if (!p0 || !p1) return;
    const { context: ctx, horizontalPixelRatio: hpr, verticalPixelRatio: vpr } = scope;
    const color = drawing.style?.color || '#FFD54F';
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.4 * vpr;
    ctx.beginPath();
    ctx.moveTo(p0.x * hpr, p0.y * vpr);
    ctx.lineTo(p1.x * hpr, p1.y * vpr);
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(p0.x * hpr, p0.y * vpr, 3 * hpr, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    drawBadge(ctx, drawing.text || 'Note', p1.x * hpr, p1.y * vpr, 'rgba(15,19,28,0.92)', color, vpr, 'center');
    if (state.showHandles) drawHandles(ctx, pointHandles(drawing, proj), color, hpr, vpr);
  },
};

const anchoredVwapTool = {
  type: 'anchored_vwap',
  requiredPoints: 1,
  getHandles: pointHandles,
  applyHandleDrag: defaultDrag,
  move: moveAllPoints,
  hitTest(drawing, ptPx, proj, radiusPx) {
    const p0 = projectPoint(drawing.points[0], proj);
    if (!p0) return false;
    if (Math.hypot(ptPx.x - p0.x, ptPx.y - p0.y) <= radiusPx + 4) return true;
    const res = computeAnchoredVWAP(proj.bars, drawing.points[0].time, drawing.options);
    for (let i = 1; i < res.points.length; i += 1) {
      const aX = proj.timeToX(res.points[i - 1].time);
      const aY = proj.priceToY(res.points[i - 1].vwap);
      const bX = proj.timeToX(res.points[i].time);
      const bY = proj.priceToY(res.points[i].vwap);
      if (aX == null || aY == null || bX == null || bY == null) continue;
      if (distToSegment(ptPx.x, ptPx.y, aX, aY, bX, bY) <= radiusPx) return true;
    }
    return false;
  },
  draw(drawing, scope, proj, state) {
    if (drawing.points.length < 1) return;
    const res = computeAnchoredVWAP(proj.bars, drawing.points[0].time, {
      ...drawing.options,
      volumeSource: drawing.options?.volumeSource ?? state.volumeSource,
    });
    if (res.points.length === 0) return;
    const { context: ctx, horizontalPixelRatio: hpr, verticalPixelRatio: vpr } = scope;
    const color = drawing.style?.color || '#FF9800';
    const bandColor = drawing.style?.bandColor || 'rgba(255, 152, 0, 0.45)';

    const strokeLine = (getter, stroke, width, dashed) => {
      ctx.save();
      ctx.strokeStyle = stroke;
      ctx.lineWidth = width * vpr;
      ctx.setLineDash(dashed ? [4 * hpr, 3 * hpr] : []);
      ctx.beginPath();
      let started = false;
      for (let i = 0; i < res.points.length; i += 1) {
        const pt = res.points[i];
        const x = proj.timeToX(pt.time);
        const y = proj.priceToY(getter(pt));
        if (x == null || y == null) continue;
        if (!started) {
          ctx.moveTo(x * hpr, y * vpr);
          started = true;
        } else {
          ctx.lineTo(x * hpr, y * vpr);
        }
      }
      if (started) ctx.stroke();
      ctx.restore();
    };

    const mults = res.points[0].bands.length;
    for (let b = 0; b < mults; b += 1) {
      strokeLine((pt) => pt.bands[b].upper, bandColor, 1.0, true);
      strokeLine((pt) => pt.bands[b].lower, bandColor, 1.0, true);
    }
    strokeLine((pt) => pt.vwap, color, 2.0, false);

    const last = res.points[res.points.length - 1];
    const lx = proj.timeToX(last.time);
    const ly = proj.priceToY(last.vwap);
    if (lx != null && ly != null) {
      const tag = res.isTwapFallback ? `TWAP ${last.vwap.toFixed(2)}` : `AVWAP ${last.vwap.toFixed(2)}`;
      drawBadge(ctx, tag, lx * hpr + 6 * hpr, ly * vpr, 'rgba(15,19,28,0.9)', color, vpr, 'left');
    }
    if (state.showHandles) drawHandles(ctx, pointHandles(drawing, proj), color, hpr, vpr);
  },
};

const fixedRangeVpTool = {
  type: 'fixed_range_vp',
  requiredPoints: 2,
  getHandles: pointHandles,
  applyHandleDrag: defaultDrag,
  move: moveAllPoints,
  hitTest(drawing, ptPx, proj, radiusPx) {
    if (drawing.points.length < 2) return false;
    const x0 = proj.timeToX(drawing.points[0].time);
    const x1 = proj.timeToX(drawing.points[1].time);
    if (x0 == null || x1 == null) return false;
    return Math.abs(ptPx.x - x0) <= radiusPx + 4 || Math.abs(ptPx.x - x1) <= radiusPx + 4;
  },
  draw(drawing, scope, proj, state) {
    if (drawing.points.length < 2) return;
    const x0Raw = proj.timeToX(drawing.points[0].time);
    const x1Raw = proj.timeToX(drawing.points[1].time);
    if (x0Raw == null || x1Raw == null) return;
    const { context: ctx, horizontalPixelRatio: hpr, verticalPixelRatio: vpr, bitmapSize } = scope;
    const profile = computeRangeVolumeProfile(proj.bars, drawing.points[0].time, drawing.points[1].time, {
      ...drawing.options,
      volumeSource: drawing.options?.volumeSource ?? state.volumeSource,
    });
    if (!profile || !(profile.maxVolume > 0)) {
      const left = Math.min(x0Raw, x1Raw) * hpr;
      const right = Math.max(x0Raw, x1Raw) * hpr;
      const width = Math.max(20 * hpr, right - left);
      ctx.save();
      ctx.fillStyle = 'rgba(76, 154, 255, 0.06)';
      ctx.fillRect(left, 0, width, bitmapSize.height);
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.6)';
      ctx.lineWidth = 1.2 * hpr;
      ctx.setLineDash([4 * hpr, 4 * hpr]);
      ctx.strokeRect(left, 1 * vpr, width, Math.max(1, bitmapSize.height - 2 * vpr));
      ctx.restore();
      const yMid = proj.priceToY(drawing.points[0].price);
      drawBadge(
        ctx,
        'FRVP: No volume',
        left + width / 2,
        yMid != null ? yMid * vpr : bitmapSize.height * 0.25,
        'rgba(15,19,28,0.88)',
        '#94A3B8',
        vpr,
        'center',
      );
      if (state.showHandles) drawHandles(ctx, pointHandles(drawing, proj), '#94A3B8', hpr, vpr);
      return;
    }
    const x0 = proj.timeToX(profile.startTime);
    const x1 = proj.timeToX(profile.endTime);
    if (x0 == null || x1 == null) return;
    const left = Math.min(x0, x1) * hpr;
    const right = Math.max(x0, x1) * hpr;
    const width = Math.max(20 * hpr, right - left);
    const maxBarW = width * 0.45;
    const topY = proj.priceToY(profile.priceHigh);
    const botY = proj.priceToY(profile.priceLow);
    const barH = topY != null && botY != null
      ? Math.max(2 * vpr, (Math.abs(botY - topY) * vpr) / profile.bins.length)
      : 6 * vpr;

    ctx.save();
    ctx.fillStyle = 'rgba(76, 154, 255, 0.06)';
    if (topY != null && botY != null) {
      ctx.fillRect(left, Math.min(topY, botY) * vpr, width, Math.abs(botY - topY) * vpr);
    }

    for (let i = 0; i < profile.bins.length; i += 1) {
      const bin = profile.bins[i];
      const y = proj.priceToY(profile.priceLow + (i + 0.5) * profile.binSize);
      if (y == null) continue;
      const totalW = (bin.totalVolume / profile.maxVolume) * maxBarW;
      const buyW = bin.totalVolume > 0 ? (bin.buyVolume / bin.totalVolume) * totalW : 0;
      const sellW = totalW - buyW;
      const alpha = bin.isPOC ? 0.92 : bin.inValueArea ? 0.72 : 0.42;
      if (buyW > 0) {
        ctx.fillStyle = `rgba(0, 188, 212, ${alpha})`;
        ctx.fillRect(left, y * vpr - barH / 2, buyW, Math.max(1, barH - 1 * vpr));
      }
      if (sellW > 0) {
        ctx.fillStyle = `rgba(233, 30, 99, ${alpha})`;
        ctx.fillRect(left + buyW, y * vpr - barH / 2, sellW, Math.max(1, barH - 1 * vpr));
      }
    }

    const pocY = proj.priceToY(profile.poc);
    if (pocY != null) {
      ctx.strokeStyle = '#FFD54F';
      ctx.lineWidth = 1.6 * vpr;
      ctx.beginPath();
      ctx.moveTo(left, pocY * vpr);
      ctx.lineTo(right, pocY * vpr);
      ctx.stroke();
    }
    ctx.restore();
    if (state.showHandles) drawHandles(ctx, pointHandles(drawing, proj), '#FFD54F', hpr, vpr);
  },
};

function makePositionTool(direction) {
  const type = direction === 'short' ? 'short_position' : 'long_position';
  return {
    type,
    requiredPoints: 3,
    getHandles(drawing, proj) {
      if (drawing.points.length < 3) return pointHandles(drawing, proj);
      const entry = drawing.points[0];
      const target = drawing.points[1];
      const stop = drawing.points[2];
      const endT = Math.max(entry.time, target.time, stop.time);
      const midT = (entry.time + endT) / 2;
      const candidates = [
        { index: 0, pt: { time: midT, price: entry.price } },
        { index: 1, pt: { time: entry.time, price: target.price } },
        { index: 2, pt: { time: entry.time, price: stop.price } },
        { index: 3, pt: { time: endT, price: entry.price } },
      ];
      return candidates.map((c) => {
        const p = projectPoint(c.pt, proj);
        return p ? { index: c.index, x: p.x, y: p.y } : null;
      }).filter(Boolean);
    },
    applyHandleDrag(drawing, handleIndex, newAnchor) {
      const pts = drawing.points.map((p) => ({ ...p }));
      if (pts.length < 3) return defaultDrag(drawing, handleIndex, newAnchor);
      if (handleIndex === 0) {
        pts[0] = { time: pts[0].time, price: newAnchor.price };
      } else if (handleIndex === 1) {
        pts[1] = { time: pts[1].time, price: newAnchor.price };
      } else if (handleIndex === 2) {
        pts[2] = { time: pts[2].time, price: newAnchor.price };
      } else if (handleIndex === 3) {
        const nextEnd = Math.max(pts[0].time + 1, newAnchor.time);
        pts[1] = { time: nextEnd, price: pts[1].price };
        pts[2] = { time: nextEnd, price: pts[2].price };
      }
      return { ...drawing, points: pts };
    },
    move: moveAllPoints,
    hitTest(drawing, ptPx, proj, radiusPx) {
      if (drawing.points.length < 3) return false;
      const x0 = proj.timeToX(drawing.points[0].time);
      const x1 = proj.timeToX(Math.max(drawing.points[0].time, drawing.points[1].time, drawing.points[2].time));
      const yT = proj.priceToY(drawing.points[1].price);
      const yS = proj.priceToY(drawing.points[2].price);
      if ([x0, x1, yT, yS].some((v) => v == null)) return false;
      return (
        ptPx.x >= Math.min(x0, x1) - radiusPx
        && ptPx.x <= Math.max(x0, x1) + radiusPx
        && ptPx.y >= Math.min(yT, yS) - radiusPx
        && ptPx.y <= Math.max(yT, yS) + radiusPx
      );
    },
    draw(drawing, scope, proj, state) {
      if (drawing.points.length < 3) return;
      const metrics = computePositionMetrics(direction, drawing.points, drawing.options);
      if (!metrics) return;
      const x0 = proj.timeToX(drawing.points[0].time);
      const endT = Math.max(drawing.points[0].time, drawing.points[1].time, drawing.points[2].time);
      const x1 = proj.timeToX(endT);
      const yE = proj.priceToY(metrics.entry);
      const yT = proj.priceToY(metrics.target);
      const yS = proj.priceToY(metrics.stop);
      if ([x0, x1, yE, yT, yS].some((v) => v == null)) return;

      const { context: ctx, horizontalPixelRatio: hpr, verticalPixelRatio: vpr } = scope;
      const left = Math.min(x0, x1) * hpr;
      const width = Math.max(24 * hpr, Math.abs(x1 - x0) * hpr);

      ctx.save();
      ctx.fillStyle = 'rgba(38, 166, 154, 0.20)';
      ctx.fillRect(left, Math.min(yE, yT) * vpr, width, Math.abs(yT - yE) * vpr);
      ctx.fillStyle = 'rgba(239, 83, 80, 0.20)';
      ctx.fillRect(left, Math.min(yE, yS) * vpr, width, Math.abs(yS - yE) * vpr);

      ctx.strokeStyle = '#90A4AE';
      ctx.lineWidth = 1.4 * vpr;
      ctx.beginPath();
      ctx.moveTo(left, yE * vpr);
      ctx.lineTo(left + width, yE * vpr);
      ctx.stroke();
      ctx.restore();

      const validRisk = metrics.riskPerUnit > 1e-6;
      const rrText = !validRisk ? '—' : (metrics.rrRatio > 999 ? '>999' : metrics.rrRatio.toFixed(2));
      const qtyText = validRisk ? String(metrics.quantity) : '—';
      const label = `R:R ${rrText} | Qty ${qtyText}`;
      drawBadge(ctx, label, left + width / 2, yE * vpr, 'rgba(15,19,28,0.92)', '#E0E6ED', vpr, 'center');
      if (state.showHandles) drawHandles(ctx, this.getHandles(drawing, proj), '#E0E6ED', hpr, vpr);
    },
  };
}

const rulerTool = {
  type: 'ruler',
  requiredPoints: 2,
  transient: true,
  getHandles: pointHandles,
  applyHandleDrag: defaultDrag,
  move: moveAllPoints,
  hitTest: () => false,
  draw(drawing, scope, proj) {
    if (drawing.points.length < 2) return;
    const p0 = projectPoint(drawing.points[0], proj);
    const p1 = projectPoint(drawing.points[1], proj);
    if (!p0 || !p1) return;
    const stats = computeMeasureStats(proj.bars, drawing.points[0], drawing.points[1]);
    if (!stats) return;
    const { context: ctx, horizontalPixelRatio: hpr, verticalPixelRatio: vpr } = scope;
    const up = stats.priceDelta >= 0;
    const color = up ? '#26A69A' : '#EF5350';
    const left = Math.min(p0.x, p1.x) * hpr;
    const top = Math.min(p0.y, p1.y) * vpr;
    const w = Math.abs(p1.x - p0.x) * hpr;
    const h = Math.abs(p1.y - p0.y) * vpr;
    ctx.save();
    ctx.fillStyle = up ? 'rgba(38, 166, 154, 0.14)' : 'rgba(239, 83, 80, 0.14)';
    ctx.fillRect(left, top, w, h);
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.2 * vpr;
    ctx.setLineDash([4 * hpr, 3 * hpr]);
    ctx.strokeRect(left, top, w, h);
    ctx.restore();
    const sign = up ? '+' : '';
    const text = `${sign}${stats.priceDelta.toFixed(2)} (${sign}${stats.pctChange.toFixed(2)}%) | ${stats.barCount} bars`;
    drawBadge(ctx, text, left + w / 2, (up ? top : top + h) + (up ? -12 : 12) * vpr, 'rgba(15,19,28,0.94)', color, vpr, 'center');
  },
};

const BUILT_IN_TOOLS = [
  makeLineTool('trend', 'segment'),
  makeLineTool('ray', 'ray'),
  makeLineTool('extended_line', 'extended'),
  hlineTool,
  hrayTool,
  vlineTool,
  channelTool,
  rectTool,
  fibRetracementTool,
  fibExtensionTool,
  calloutTool,
  anchoredVwapTool,
  fixedRangeVpTool,
  makePositionTool('long'),
  makePositionTool('short'),
  rulerTool,
];

const globalRegistry = new Map();
for (let i = 0; i < BUILT_IN_TOOLS.length; i += 1) {
  globalRegistry.set(BUILT_IN_TOOLS[i].type, BUILT_IN_TOOLS[i]);
}

export function registerDrawingTool(toolDef) {
  if (!toolDef || typeof toolDef.type !== 'string' || !toolDef.type.trim()) {
    throw new Error('Drawing tool definition requires a non-empty string `type`');
  }
  if (typeof toolDef.draw !== 'function') {
    throw new Error(`Drawing tool "${toolDef.type}" requires a draw() function`);
  }
  globalRegistry.set(toolDef.type, toolDef);
  return toolDef;
}

export function createToolRegistry(customTools = []) {
  const map = new Map(globalRegistry);
  if (Array.isArray(customTools)) {
    for (let i = 0; i < customTools.length; i += 1) {
      const def = customTools[i];
      if (def && typeof def.type === 'string' && typeof def.draw === 'function') {
        map.set(def.type, def);
      }
    }
  }
  return {
    get: (type) => map.get(type) || null,
    list: () => Array.from(map.keys()),
    register: (def) => {
      if (!def || typeof def.type !== 'string' || typeof def.draw !== 'function') {
        throw new Error('Drawing tool requires `type` and `draw()`');
      }
      map.set(def.type, def);
    },
  };
}

export const BUILT_IN_TOOL_TYPES = BUILT_IN_TOOLS.map((t) => t.type);
