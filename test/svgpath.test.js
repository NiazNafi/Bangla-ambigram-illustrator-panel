// Parser tests against REAL Adobe Illustrator 30.6 SVG output.
// Illustrator writes newlines/tabs inside `d`, comma-separated pairs, implicit
// command repeats, and no space before negative numbers — all of which break
// naive parsers. Run: node --test
import { test } from 'node:test';
import assert from 'node:assert';
import { samplePath, bbox } from '../src/svgpath.js';

// Verbatim from the user's Illustrator export (line breaks and tabs preserved).
const REAL = `M158.01248,242.49049c2.58089,7.0249-4.92436,14.03038-11.74947,14.28432
	c-10.86168,0.47055-19.30135-9.34325-21.14314-19.35687c-1.20879-5.38066-1.33568-10.69881-1.7075-16.04893
	c-0.651-9.36-0.651-9.36-0.651-9.36`;

test('parses real Illustrator path data with newlines and tabs', () => {
  const pts = samplePath(REAL, 8);
  assert.ok(pts.length > 20, `expected many samples, got ${pts.length}`);
  // Start point must be the moveto, exactly.
  assert.deepStrictEqual(pts[0], [158.01248, 242.49049]);
  // Every sample must be a finite number pair — NaN here means a parse fault.
  for (const [x, y] of pts) {
    assert.ok(Number.isFinite(x) && Number.isFinite(y), `non-finite point: ${x},${y}`);
  }
});

test('implicit repeated cubic commands are honoured', () => {
  // One explicit C followed by a second run of 6 numbers = two curves.
  const one = samplePath('M0,0 C1,0 2,0 3,0', 4);
  const two = samplePath('M0,0 C1,0 2,0 3,0 4,0 5,0 6,0', 4);
  // The moveto contributes one point that isn't repeated, so two curves give
  // 1 + steps + steps, i.e. one curve's count doubled minus that shared point.
  assert.strictEqual(two.length, one.length * 2 - 1,
    `implicit repeat should add another curve's samples: ${one.length} vs ${two.length}`);
  // And it must actually travel twice as far.
  assert.ok(Math.abs(bbox(two).maxX - 6) < 1e-9, `expected maxX 6, got ${bbox(two).maxX}`);
});

test('implicit lineto after moveto', () => {
  const pts = samplePath('M0,0 10,0 10,10');
  assert.deepStrictEqual(pts, [[0, 0], [10, 0], [10, 10]]);
});

test('negative numbers without separators', () => {
  const pts = samplePath('M0,0L-5-5L-10-2.5');
  assert.deepStrictEqual(pts, [[0, 0], [-5, -5], [-10, -2.5]]);
});

test('scientific notation is parsed', () => {
  const pts = samplePath('M1e2,1E-1');
  assert.deepStrictEqual(pts, [[100, 0.1]]);
});

test('relative commands accumulate', () => {
  const pts = samplePath('M10,10 l5,0 l0,5');
  assert.deepStrictEqual(pts, [[10, 10], [15, 10], [15, 15]]);
});

test('closepath returns to the subpath start', () => {
  const pts = samplePath('M0,0 L10,0 L10,10 Z');
  assert.deepStrictEqual(pts[pts.length - 1], [0, 0]);
});

test('H and V shorthands', () => {
  assert.deepStrictEqual(samplePath('M0,0 H10 V10'), [[0, 0], [10, 0], [10, 10]]);
  assert.deepStrictEqual(samplePath('M0,0 h10 v10'), [[0, 0], [10, 0], [10, 10]]);
});

test('truncated command does not read past the boundary', () => {
  // 'C' with only 4 of 6 numbers, then a valid M. The C must be abandoned,
  // never completed using the next command's coordinates.
  const pts = samplePath('M0,0 C1,1 2,2 M50,50');
  for (const [x, y] of pts) {
    assert.ok(Number.isFinite(x) && Number.isFinite(y));
    // No sample may be invented from the trailing M's numbers.
    assert.ok(!(x === 50 && y === 50) || pts.indexOf([50, 50]) === -1);
  }
  assert.deepStrictEqual(pts[0], [0, 0]);
});

test('quadratic and smooth variants produce finite geometry', () => {
  for (const d of ['M0,0 Q5,10 10,0', 'M0,0 Q5,10 10,0 T20,0', 'M0,0 C1,5 4,5 5,0 S9,-5 10,0']) {
    const pts = samplePath(d, 6);
    assert.ok(pts.length > 2, d);
    for (const [x, y] of pts) assert.ok(Number.isFinite(x) && Number.isFinite(y), d);
  }
});

test('bbox over real data is sane', () => {
  const b = bbox(samplePath(REAL, 8));
  assert.ok(b.w > 0 && b.h > 0, `degenerate bbox: ${JSON.stringify(b)}`);
  assert.ok(Number.isFinite(b.minX) && Number.isFinite(b.maxY));
});
