// SVG path parsing + flattening to polylines (point samples).
// Pure JS, no dependencies. Supports the command subset Illustrator emits for
// outlines: M/m, L/l, H/h, V/v, C/c, Q/q, Z/z. Arcs (A) are rare in glyph
// outlines exported from AI (it emits cubics); if seen we approximate with a line.

const NUM = /[+-]?(?:\d*\.\d+|\d+\.?)(?:[eE][+-]?\d+)?/g;

function tokenize(d) {
  // Split into [command, ...numbers] runs.
  const tokens = [];
  const re = /([MmLlHhVvCcSsQqTtAaZz])|([+-]?(?:\d*\.\d+|\d+\.?)(?:[eE][+-]?\d+)?)/g;
  let m;
  while ((m = re.exec(d)) !== null) {
    if (m[1]) tokens.push({ cmd: m[1] });
    else tokens.push({ num: parseFloat(m[2]) });
  }
  return tokens;
}

function cubic(p0, p1, p2, p3, steps, out) {
  for (let i = 1; i <= steps; i++) {
    const t = i / steps, u = 1 - t;
    const a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, e = t * t * t;
    out.push([
      a * p0[0] + b * p1[0] + c * p2[0] + e * p3[0],
      a * p0[1] + b * p1[1] + c * p2[1] + e * p3[1],
    ]);
  }
}

function quad(p0, p1, p2, steps, out) {
  for (let i = 1; i <= steps; i++) {
    const t = i / steps, u = 1 - t;
    const a = u * u, b = 2 * u * t, c = t * t;
    out.push([a * p0[0] + b * p1[0] + c * p2[0], a * p0[1] + b * p1[1] + c * p2[1]]);
  }
}

// Flatten one path 'd' string into an array of [x,y] sample points.
// curveSteps controls bezier subdivision density.
export function samplePath(d, curveSteps = 12) {
  const toks = tokenize(d);
  const pts = [];
  let i = 0, cur = [0, 0], start = [0, 0];
  let prevCtrl = null; // for S/T smooth curves
  let cmd = null;

  // Read exactly n numbers. Returns null at a command boundary or end of input
  // rather than reading past it — consuming numbers from the NEXT command would
  // silently corrupt geometry, which matters more here than salvaging a bad path.
  const readNums = (n) => {
    const arr = [];
    for (let k = 0; k < n; k++) {
      if (i >= toks.length || toks[i].cmd) return null;
      arr.push(toks[i++].num);
    }
    return arr;
  };

  while (i < toks.length) {
    if (toks[i].cmd) { cmd = toks[i].cmd; i++; }
    const rel = cmd === cmd.toLowerCase();
    const C = cmd.toUpperCase();

    if (C === 'Z') { if (start) pts.push([start[0], start[1]]); cur = [...start]; prevCtrl = null; continue; }

    if (C === 'M') {
      const a = readNums(2); if (!a) break;
      cur = rel ? [cur[0] + a[0], cur[1] + a[1]] : a;
      start = [...cur]; pts.push([...cur]); prevCtrl = null;
      cmd = rel ? 'l' : 'L'; // subsequent implicit coords are lineto
    } else if (C === 'L') {
      const a = readNums(2); if (!a) break;
      cur = rel ? [cur[0] + a[0], cur[1] + a[1]] : a;
      pts.push([...cur]); prevCtrl = null;
    } else if (C === 'H') {
      const a = readNums(1); if (!a) break;
      cur = [rel ? cur[0] + a[0] : a[0], cur[1]]; pts.push([...cur]); prevCtrl = null;
    } else if (C === 'V') {
      const a = readNums(1); if (!a) break;
      cur = [cur[0], rel ? cur[1] + a[0] : a[0]]; pts.push([...cur]); prevCtrl = null;
    } else if (C === 'C') {
      const a = readNums(6); if (!a) break;
      const p1 = rel ? [cur[0] + a[0], cur[1] + a[1]] : [a[0], a[1]];
      const p2 = rel ? [cur[0] + a[2], cur[1] + a[3]] : [a[2], a[3]];
      const p3 = rel ? [cur[0] + a[4], cur[1] + a[5]] : [a[4], a[5]];
      cubic(cur, p1, p2, p3, curveSteps, pts); prevCtrl = p2; cur = p3;
    } else if (C === 'S') {
      const a = readNums(4); if (!a) break;
      const p1 = prevCtrl ? [2 * cur[0] - prevCtrl[0], 2 * cur[1] - prevCtrl[1]] : [...cur];
      const p2 = rel ? [cur[0] + a[0], cur[1] + a[1]] : [a[0], a[1]];
      const p3 = rel ? [cur[0] + a[2], cur[1] + a[3]] : [a[2], a[3]];
      cubic(cur, p1, p2, p3, curveSteps, pts); prevCtrl = p2; cur = p3;
    } else if (C === 'Q') {
      const a = readNums(4); if (!a) break;
      const p1 = rel ? [cur[0] + a[0], cur[1] + a[1]] : [a[0], a[1]];
      const p2 = rel ? [cur[0] + a[2], cur[1] + a[3]] : [a[2], a[3]];
      quad(cur, p1, p2, curveSteps, pts); prevCtrl = p1; cur = p2;
    } else if (C === 'T') {
      const a = readNums(2); if (!a) break;
      const p1 = prevCtrl ? [2 * cur[0] - prevCtrl[0], 2 * cur[1] - prevCtrl[1]] : [...cur];
      const p2 = rel ? [cur[0] + a[0], cur[1] + a[1]] : [a[0], a[1]];
      quad(cur, p1, p2, curveSteps, pts); prevCtrl = p1; cur = p2;
    } else if (C === 'A') {
      const a = readNums(7); if (!a) break; // rx ry rot large sweep x y
      const p = rel ? [cur[0] + a[5], cur[1] + a[6]] : [a[5], a[6]];
      pts.push([...p]); cur = p; prevCtrl = null; // line approximation
    } else {
      i++; // unknown, skip
    }
  }
  return pts;
}

// Bounding box of a point array.
export function bbox(points) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of points) {
    if (x < minX) minX = x; if (y < minY) minY = y;
    if (x > maxX) maxX = x; if (y > maxY) maxY = y;
  }
  return { minX, minY, maxX, maxY, w: maxX - minX, h: maxY - minY };
}
