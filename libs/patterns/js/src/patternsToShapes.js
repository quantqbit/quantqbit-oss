import { PATTERN_PALETTE, formatPatternName } from './labels.js';

const HARMONIC_LETTERS = ['X', 'A', 'B', 'C', 'D'];
const GAP_COLOR = '#FFD740';

const isPairList = (v, min = 2) => Array.isArray(v) && v.length >= min;

/**
 * Turn chart patterns from a `quantqbit-patterns` report into drawable shapes.
 *
 * Works with both forms of the report:
 * - time form (after Python `to_drawable()` / `scan()`): geometry points are `[time, price]`.
 *   No candles needed, except for patterns that carry no geometry.
 * - bar-number form (raw detector output): geometry points are `[bar, price]`.
 *   Pass the candles the detector ran on so each bar number can be given its time.
 *
 * @param {Array<object>} patterns  `report.chart_patterns`
 * @param {object} [options]
 * @param {Array<{time:number, high:number, low:number}>} [options.candles]  the scanned candles, oldest first
 * @param {Array<{stroke:string, fill:string}>} [options.palette]  colours, used in turn
 * @param {boolean} [options.showHarmonics=true]  set false to leave harmonic patterns out
 * @param {number} [options.minBars=3]  patterns shorter than this many bars are left out (islands are kept)
 * @param {(pattern:object) => string} [options.label]  label text for a pattern
 * @returns {Array<object>} shapes for `PatternShapesPrimitive`
 */
export function patternsToShapes(patterns, options = {}) {
  const {
    candles = null,
    palette = PATTERN_PALETTE,
    showHarmonics = true,
    minBars = 3,
    label: labelFn = defaultLabel,
  } = options;
  if (!Array.isArray(patterns) || patterns.length === 0) return [];
  const hasCandles = Array.isArray(candles) && candles.length > 0;
  const clampIdx = (i) => Math.max(0, Math.min(candles.length - 1, Math.round(Number(i || 0))));
  const shapes = [];

  patterns.forEach((cp, idx) => {
    if (!cp) return;
    const geom = cp.geometry;
    const timed = geom?.unit === 'time';
    if (geom && !timed && !hasCandles) return; // bar numbers cannot be placed without candles
    if (!showHarmonics && geom?.kind === 'harmonic') return;

    const sIdx = Number(cp.start_index ?? 0);
    const eIdx = Number(cp.end_index ?? (hasCandles ? candles.length - 1 : sIdx));
    const spanBars = hasCandles ? clampIdx(eIdx) - clampIdx(sIdx) : eIdx - sIdx;
    if (spanBars < minBars && geom?.kind !== 'island') return;

    // [x, price] -> { time, price }, where x is a time or a bar number.
    const xTime = (x) => (timed ? Number(x) : candles[clampIdx(x)].time);
    const pt = ([x, price]) => ({ time: xTime(x), price: Number(price) });

    const pal = palette[idx % palette.length];
    const isBull = cp.signal === 'bullish';
    const base = {
      strokeColor: pal.stroke,
      fillColor: pal.fill,
      lineWidth: 2.2,
      label: labelFn(cp),
      labelPosition: isBull ? 'below' : 'above',
      source: cp,
    };

    // 1. Channel: triangles, wedges, rectangles, flags, pennants.
    if (geom?.kind === 'channel' && isPairList(geom.upper) && isPairList(geom.lower)) {
      const [u0, u1] = [pt(geom.upper[0]), pt(geom.upper[1])];
      const [l0, l1] = [pt(geom.lower[0]), pt(geom.lower[1])];
      if (u0.price <= l0.price || u1.price <= l1.price) return;
      const extraLines = [];
      if (isPairList(geom.pole)) {
        extraLines.push({ points: [pt(geom.pole[0]), pt(geom.pole[1])], dashed: true, lineWidth: 2 });
      }
      shapes.push({ ...base, kind: 'channel', points: [u0, u1, l1, l0], edges: [[0, 1], [3, 2]], extraLines });
      return;
    }

    // 2. Pivots: double / triple tops and bottoms, head and shoulders, with a neckline.
    if (geom?.kind === 'pivots' && isPairList(geom.pivots, 3)) {
      const pivPts = geom.pivots.map(pt);
      const nl = isPairList(geom.neckline) ? geom.neckline : null;
      const flat = Number(cp.neckline || pivPts[1].price);
      const nl0 = nl ? pt(nl[0]) : { time: pivPts[0].time, price: flat };
      const nl1 = nl ? pt(nl[1]) : { time: pivPts[pivPts.length - 1].time, price: flat };
      shapes.push({
        ...base,
        kind: 'pivots',
        // Closed fill: pivots forward, then the neckline backward.
        points: [...pivPts, nl1, nl0],
        edges: chain(pivPts.length),
        extraLines: [{ points: [nl0, nl1], dashed: true, lineWidth: 2 }],
      });
      return;
    }

    // 3. Harmonic XABCD / ABCD: two shaded wings, ratio diagonals, a letter on each pivot.
    if (geom?.kind === 'harmonic' && isPairList(geom.pivots, 4)) {
      const pivPts = geom.pivots.map(pt);
      const letters = Array.isArray(geom.labels) ? geom.labels : pivPts.map((_, k) => HARMONIC_LETTERS[k] || '');
      const ratios = geom.ratios || {};
      const text = (...keys) => {
        const key = keys.find((k) => ratios[k] != null);
        return key ? String(ratios[key]) : '';
      };
      const diag = (a, b, lineWidth, labelText) => {
        const line = { points: [pivPts[a], pivPts[b]], dashed: true, lineWidth };
        if (labelText !== undefined) line.label = labelText;
        return line;
      };
      const five = pivPts.length >= 5;
      const extraLines = five
        ? [
            diag(0, 2, 1.4, text('ab_xa')),
            diag(1, 3, 1.4, text('bc_ab', 'c_xa')),
            diag(0, 4, 1.5, text('d_xa', 'd_xc', 'c_ox')),
            diag(2, 4, 1.4),
          ]
        : [diag(0, 2, 1.4, text('bc_ab')), diag(1, 3, 1.4, text('cd_bc'))];
      shapes.push({
        ...base,
        kind: 'harmonic',
        points: pivPts,
        edges: chain(pivPts.length),
        subPolygons: five ? [[0, 1, 2], [2, 3, 4]] : [[0, 1, 2], [1, 2, 3]],
        extraLines,
        vertexLabels: pivPts.map((_, k) => ({
          index: k,
          text: letters[k] || '',
          position: (k % 2 === 1) === isBull ? 'above' : 'below',
        })),
      });
      return;
    }

    // 4. Diamond: four outer corners plus the inner swings as a dashed line.
    if (geom?.kind === 'diamond' && Array.isArray(geom.vertices) && geom.vertices.length === 4) {
      const extraLines = [];
      if (isPairList(geom.pivots)) {
        const sorted = [...geom.pivots].sort((a, b) => a[0] - b[0]);
        extraLines.push({ points: sorted.map(pt), dashed: true, lineWidth: 1.4 });
      }
      shapes.push({
        ...base,
        kind: 'diamond',
        points: geom.vertices.map(pt),
        edges: [[0, 1], [1, 2], [2, 3], [3, 0]],
        extraLines,
      });
      return;
    }

    // 5. Cup and handle: the cup curve, the handle channel and a dashed rim.
    if (geom?.kind === 'cup_handle' && isPairList(geom.cup_curve, 3)) {
      const curvePts = geom.cup_curve.map(pt);
      const rim = isPairList(geom.rim) ? geom.rim.map(pt) : [curvePts[0], curvePts[curvePts.length - 1]];
      const extraLines = [{ points: rim, dashed: true, lineWidth: 1.8 }];
      if (isPairList(geom.handle_upper)) extraLines.push({ points: geom.handle_upper.map(pt), dashed: false, lineWidth: 1.8 });
      if (isPairList(geom.handle_lower)) extraLines.push({ points: geom.handle_lower.map(pt), dashed: false, lineWidth: 1.8 });
      shapes.push({
        ...base,
        kind: 'cup_handle',
        points: [...curvePts, rim[1], rim[0]],
        edges: chain(curvePts.length),
        extraLines,
      });
      return;
    }

    // 6. Curve: scallops and rounding tops / bottoms.
    if (geom?.kind === 'curve' && isPairList(geom.curve_points, 3)) {
      const curvePts = geom.curve_points.map(pt);
      const rim = isPairList(geom.rim) ? geom.rim.map(pt) : [curvePts[0], curvePts[curvePts.length - 1]];
      shapes.push({
        ...base,
        kind: 'curve',
        points: [...curvePts, rim[1], rim[0]],
        edges: chain(curvePts.length),
        extraLines: [{ points: rim, dashed: true, lineWidth: 1.8 }],
      });
      return;
    }

    // 7. Island reversal: a box around the isolated bars and a marker on each gap.
    if (geom?.kind === 'island' && isPairList(geom.island_box)) {
      const a = pt(geom.island_box[0]);
      const b = pt(geom.island_box[1]);
      const t0 = a.time;
      const t1 = Math.max(a.time, b.time);
      const gap = (pair) => ({ points: pair.map(pt), dashed: true, lineWidth: 2, color: GAP_COLOR, label: 'GAP' });
      const extraLines = [];
      if (isPairList(geom.gap_in)) extraLines.push(gap(geom.gap_in));
      if (isPairList(geom.gap_out)) extraLines.push(gap(geom.gap_out));
      shapes.push({
        ...base,
        kind: 'island',
        points: [
          { time: t0, price: a.price },
          { time: t1, price: a.price },
          { time: t1, price: b.price },
          { time: t0, price: b.price },
        ],
        edges: [[0, 1], [1, 2], [2, 3], [3, 0]],
        extraLines,
        lineWidth: 2.0,
      });
      return;
    }

    // 8. No geometry (for example exhaustion gaps): a dashed level over the pattern's bars.
    if (!hasCandles) return;
    const s = clampIdx(sIdx);
    const e = clampIdx(eIdx);
    const slice = candles.slice(s, e + 1);
    const maxAll = Math.max(...slice.map((bar) => bar.high));
    const minAll = Math.min(...slice.map((bar) => bar.low));
    const level = Number(cp.neckline ?? cp.resistance ?? cp.support ?? (maxAll + minAll) / 2);
    const extreme = isBull ? minAll : maxAll;
    const tStart = candles[s].time;
    const tEnd = candles[e].time;
    shapes.push({
      ...base,
      kind: 'level',
      points: [
        { time: tStart, price: level },
        { time: tEnd, price: level },
        { time: tEnd, price: extreme },
        { time: tStart, price: extreme },
      ],
      edges: [[0, 1]],
      dashed: true,
    });
  });

  return shapes;
}

function chain(count) {
  const edges = [];
  for (let k = 0; k < count - 1; k += 1) edges.push([k, k + 1]);
  return edges;
}

function defaultLabel(pattern) {
  const icon = pattern.signal === 'bullish' ? '▲' : pattern.signal === 'bearish' ? '▼' : '◆';
  return `${icon} ${formatPatternName(pattern.name)}`;
}
