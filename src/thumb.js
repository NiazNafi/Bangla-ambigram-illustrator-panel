// Thumbnail generation.
//
// The handoff schema names a base64 PNG, but rendering SVG→PNG needs a native
// module (sharp/canvas/resvg) that complicates a zero-native-dep Windows setup.
// UXP panels render SVG directly, so we store a self-contained SVG data URI
// instead — same purpose (preview without re-rendering), no native build.
// Swap in @resvg/resvg-js later if a real raster PNG is ever needed.

import { samplePath, bbox } from './svgpath.js';

// Build a viewBox that fits all stroke paths in an SVG group string or a list
// of path 'd' strings, then wrap into a small square thumbnail data URI.
export function renderThumb(svgOrPaths, size = 96) {
  const paths = Array.isArray(svgOrPaths) ? svgOrPaths : extractPaths(svgOrPaths);
  const all = [];
  for (const d of paths) for (const p of samplePath(d, 8)) all.push(p);

  let vb = '0 0 100 100';
  if (all.length) {
    const b = bbox(all);
    const pad = Math.max(b.w, b.h) * 0.08 || 1;
    vb = `${b.minX - pad} ${b.minY - pad} ${b.w + 2 * pad} ${b.h + 2 * pad}`;
  }

  const body = paths
    .map((d) => `<path d="${escapeAttr(d)}" fill="none" stroke="#111" stroke-width="1.5" vector-effect="non-scaling-stroke"/>`)
    .join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="${vb}">${body}</svg>`;
  return 'data:image/svg+xml;base64,' + Buffer.from(svg, 'utf8').toString('base64');
}

// Pull path 'd' attributes out of an SVG/group string.
export function extractPaths(svg) {
  if (!svg) return [];
  const out = [];
  const re = /<path[^>]*\bd\s*=\s*"([^"]*)"/gi;
  let m;
  while ((m = re.exec(svg)) !== null) out.push(m[1]);
  return out;
}

function escapeAttr(s) {
  return String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}
