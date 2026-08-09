// Geometry fingerprint — used to spot "I already saved this exact thing".
//
// Hashing the raw SVG string is useless: Illustrator writes a generator comment,
// element ids and whitespace that can differ between exports of identical art,
// and the art may sit at a different spot on the artboard. So fingerprint the
// GEOMETRY instead:
//
//   1. sample every path into points
//   2. normalize as a whole — bbox centre to origin, longest extent to 1
//      (so the same pair re-saved at a different size/position matches)
//   3. round hard, to absorb float noise
//   4. order paths canonically, so export order doesn't matter
//   5. sha256 the result
//
// Two different fonts produce genuinely different outlines, so they survive as
// separate variants — which is the point.

import crypto from 'crypto';
import { samplePath, bbox } from './svgpath.js';
import { extractPaths } from './thumb.js';

const PRECISION = 3;
const CURVE_STEPS = 12;

// Round, and fold -0 into 0 so it can't produce a different string.
function r(n) {
  const f = Math.pow(10, PRECISION);
  const v = Math.round(n * f) / f;
  return v === 0 ? 0 : v;
}

export function geometryFingerprint(svgOrPaths) {
  const paths = Array.isArray(svgOrPaths) ? svgOrPaths : extractPaths(svgOrPaths);
  const sampled = paths.map((d) => samplePath(d, CURVE_STEPS)).filter((p) => p.length > 0);
  if (!sampled.length) return null;

  const all = [];
  for (const p of sampled) for (const pt of p) all.push(pt);
  const b = bbox(all);
  const cx = (b.minX + b.maxX) / 2;
  const cy = (b.minY + b.maxY) / 2;
  const scale = Math.max(b.w, b.h) || 1;

  const encoded = sampled
    .map((pts) => pts.map(([x, y]) => `${r((x - cx) / scale)},${r((y - cy) / scale)}`).join(' '))
    .sort();                    // canonical order, independent of export order

  return crypto.createHash('sha256').update(encoded.join(';')).digest('hex').slice(0, 16);
}
