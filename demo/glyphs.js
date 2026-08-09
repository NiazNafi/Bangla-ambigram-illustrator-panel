// Synthetic test glyphs.
//
// HONEST NOTE: these are NOT real Bangla outlines — the tool has no font data
// yet. They are hand-built stroke sets used to prove the matcher pipeline:
//  - "P" is an arbitrary 4-stroke shape.
//  - "A" is P rotated 180° about the glyph center, so a correct matcher under a
//    180° transform must score it near-perfect (ground truth = 1.0).
//  - "Y" is a genuinely different shape, so it must score low.
// Labels use প/অ/য only as stand-ins so the demo output reads naturally.

import { samplePath } from '../src/svgpath.js';
import { applyTransform } from '../src/match.js';

// --- প stand-in: matra bar + left stem + bottom bowl + right hook ---
export const glyphP = {
  id: 'প',
  strokes: [
    { id: 'প.matra',  path: 'M 10 20 L 90 20' },
    { id: 'প.stem_l', path: 'M 20 20 L 20 80' },
    { id: 'প.bowl',   path: 'M 20 80 C 35 95 65 95 80 80' },
    { id: 'প.hook_r', path: 'M 80 20 L 80 60' },
  ],
};

// Build a path string from a point list.
function pointsToPath(pts) {
  if (!pts.length) return '';
  return 'M ' + pts.map(([x, y], i) => `${i === 0 ? '' : 'L '}${round(x)} ${round(y)}`).join(' ');
}
const round = (n) => Math.round(n * 1000) / 1000;

// অ stand-in = প rotated 180° about (50,50). Ground-truth perfect match.
const rot180 = { type: 'rotate', deg: 180, center: [50, 50] };
export const glyphA = {
  id: 'অ',
  strokes: glyphP.strokes.map((s) => ({
    id: s.id.replace('প', 'অ'),
    path: pointsToPath(samplePath(s.path, 12).map((pt) => applyTransform(pt, rot180))),
  })),
};

// য stand-in: a deliberately different 4-stroke shape (should NOT match প@180°).
export const glyphY = {
  id: 'য',
  strokes: [
    { id: 'য.diag1', path: 'M 15 15 L 85 85' },
    { id: 'য.diag2', path: 'M 85 15 L 15 85' },
    { id: 'য.dot',   path: 'M 50 45 L 50 55' },
    { id: 'য.tail',  path: 'M 30 90 C 40 70 60 70 70 90' },
  ],
};

export const TRANSFORM_180 = { type: 'rotate', deg: 180, center: [50, 50] };
