// Stroke matcher: transform → normalize → Chamfer cost matrix → Hungarian
// assignment → fit_score. Works at BOTH granularities — a "glyph" here is just a
// list of strokes, so a fragment (stroke subset) is matched by the same code.
//
// Pure JS, no dependencies.

import { samplePath, bbox } from './svgpath.js';

// ---- transforms -----------------------------------------------------------

// Apply an ambigram transform to a point. Currently: 180° rotation about center.
// Extensible: add mirror/scale here later without touching callers.
export function applyTransform(pt, transform) {
  const t = transform || { type: 'rotate', deg: 180, center: [0, 0] };
  if (t.type === 'rotate') {
    const rad = (t.deg * Math.PI) / 180;
    const c = t.center || [0, 0];
    const cos = Math.cos(rad), sin = Math.sin(rad);
    const dx = pt[0] - c[0], dy = pt[1] - c[1];
    return [c[0] + dx * cos - dy * sin, c[1] + dx * sin + dy * cos];
  }
  if (t.type === 'mirror') {
    // mirror across vertical line x = center
    const cx = (t.center && t.center[0]) || 0;
    return [2 * cx - pt[0], pt[1]];
  }
  return [...pt];
}

// ---- normalization --------------------------------------------------------

// Normalize a set of strokes as a WHOLE (preserving inter-stroke geometry):
// translate the glyph's bbox center to origin and scale so the larger extent = 1.
// Returns strokes with normalized point arrays.
function normalizeStrokes(strokes) {
  const all = [];
  for (const s of strokes) for (const p of s.points) all.push(p);
  if (all.length === 0) return strokes.map((s) => ({ ...s, points: [] }));
  const b = bbox(all);
  const cx = (b.minX + b.maxX) / 2, cy = (b.minY + b.maxY) / 2;
  const scale = Math.max(b.w, b.h) || 1;
  return strokes.map((s) => ({
    ...s,
    points: s.points.map(([x, y]) => [(x - cx) / scale, (y - cy) / scale]),
  }));
}

// ---- distance -------------------------------------------------------------

// Symmetric Chamfer distance between two point sets (mean nearest-neighbour
// both directions). O(|A|·|B|) — fine for sampled glyph strokes.
export function chamfer(A, B) {
  if (!A.length || !B.length) return 1e6;
  const dir = (P, Q) => {
    let sum = 0;
    for (const p of P) {
      let best = Infinity;
      for (const q of Q) {
        const dx = p[0] - q[0], dy = p[1] - q[1];
        const d = dx * dx + dy * dy;
        if (d < best) best = d;
      }
      sum += Math.sqrt(best);
    }
    return sum / P.length;
  };
  return 0.5 * (dir(A, B) + dir(B, A));
}

// ---- Hungarian (min-cost assignment) -------------------------------------

// Square-matrix Hungarian algorithm (Kuhn–Munkres, O(n^3)).
// Rectangular inputs are padded with a large constant (PAD) so that the extra
// rows/cols represent "unmatched". Returns { assign, total } where assign[r]=c
// (or -1 for a padded row) and total excludes PAD-only rows.
export function hungarian(costIn) {
  const rows = costIn.length;
  const cols = costIn[0] ? costIn[0].length : 0;
  const n = Math.max(rows, cols);
  const PAD = 1e6;
  const cost = Array.from({ length: n }, (_, r) =>
    Array.from({ length: n }, (_, c) =>
      r < rows && c < cols ? costIn[r][c] : PAD));

  const u = new Array(n + 1).fill(0);
  const v = new Array(n + 1).fill(0);
  const p = new Array(n + 1).fill(0);
  const way = new Array(n + 1).fill(0);
  for (let i = 1; i <= n; i++) {
    p[0] = i;
    let j0 = 0;
    const minv = new Array(n + 1).fill(Infinity);
    const used = new Array(n + 1).fill(false);
    do {
      used[j0] = true;
      const i0 = p[j0];
      let delta = Infinity, j1 = -1;
      for (let j = 1; j <= n; j++) {
        if (!used[j]) {
          const cur = cost[i0 - 1][j - 1] - u[i0] - v[j];
          if (cur < minv[j]) { minv[j] = cur; way[j] = j0; }
          if (minv[j] < delta) { delta = minv[j]; j1 = j; }
        }
      }
      for (let j = 0; j <= n; j++) {
        if (used[j]) { u[p[j]] += delta; v[j] -= delta; }
        else minv[j] -= delta;
      }
      j0 = j1;
    } while (p[j0] !== 0);
    do { const j1 = way[j0]; p[j0] = p[j1]; j0 = j1; } while (j0);
  }

  const assign = new Array(rows).fill(-1);
  let total = 0, matched = 0;
  for (let j = 1; j <= n; j++) {
    const r = p[j] - 1, c = j - 1;
    if (r < rows && c < cols) {
      assign[r] = c;
      total += costIn[r][c];
      matched++;
    }
  }
  return { assign, total, matched };
}

// ---- glyph matching -------------------------------------------------------

// Prepare a glyph: sample every stroke path into points.
// glyph = { id, strokes: [{ id, path }] }; selectIds optionally restricts to a
// fragment (subset of stroke ids).
export function prepareGlyph(glyph, selectIds, curveSteps = 12) {
  const chosen = selectIds
    ? glyph.strokes.filter((s) => selectIds.includes(s.id))
    : glyph.strokes;
  return chosen.map((s) => ({ id: s.id, points: samplePath(s.path, curveSteps) }));
}

// Map a raw Chamfer cost to a fit_score in (0,1]. Tuned so a near-perfect
// overlap (~0.0 cost in normalized space) → ~1.0 and a poor match → ~0.
const K = 6;
export function costToFit(avgCost) {
  return Math.exp(-K * avgCost);
}

// Match source strokes (after transform) against target strokes.
// source/target: arrays of { id, points } (from prepareGlyph).
// Returns stroke_map, unmatched lists, per-stroke costs, avg cost, fit_score.
export function matchStrokes(source, target, transform) {
  const src = source.map((s) => ({
    id: s.id,
    points: s.points.map((pt) => applyTransform(pt, transform)),
  }));
  const nsrc = normalizeStrokes(src);
  const ntgt = normalizeStrokes(target);

  const cost = nsrc.map((s) => ntgt.map((t) => chamfer(s.points, t.points)));
  const { assign, matched } = cost.length && cost[0].length
    ? hungarian(cost)
    : { assign: nsrc.map(() => -1), matched: 0 };

  const stroke_map = [];
  const perStroke = [];
  const matchedTargets = new Set();
  let sum = 0;
  for (let r = 0; r < nsrc.length; r++) {
    const c = assign[r];
    if (c >= 0) {
      stroke_map.push({ from: nsrc[r].id, to: ntgt[c].id, cost: cost[r][c] });
      perStroke.push(cost[r][c]);
      matchedTargets.add(c);
      sum += cost[r][c];
    }
  }
  const unmatched_source = nsrc.filter((_, r) => assign[r] < 0).map((s) => s.id);
  const unmatched_target = ntgt.filter((_, c) => !matchedTargets.has(c)).map((s) => s.id);
  const avg = matched ? sum / matched : 1e6;

  // Penalty for count mismatch: unmatched strokes drag the score down.
  const total = Math.max(nsrc.length, ntgt.length);
  const coverage = total ? matched / total : 0;
  const fit_score = +(costToFit(avg) * coverage).toFixed(4);

  return {
    stroke_map,
    unmatched_source,
    unmatched_target,
    avg_cost: +avg.toFixed(4),
    coverage: +coverage.toFixed(4),
    fit_score,
  };
}

// Convenience: match two glyph objects (optionally as fragments).
export function matchGlyphs(sourceGlyph, targetGlyph, opts = {}) {
  const transform = opts.transform || { type: 'rotate', deg: 180, center: [0, 0] };
  const src = prepareGlyph(sourceGlyph, opts.sourceStrokes, opts.curveSteps);
  const tgt = prepareGlyph(targetGlyph, opts.targetStrokes, opts.curveSteps);
  return matchStrokes(src, tgt, transform);
}
