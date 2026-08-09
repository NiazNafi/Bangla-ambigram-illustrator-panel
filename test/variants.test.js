// Variants + deduplication + legacy migration.
// Run: node --test
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';

import { geometryFingerprint } from '../src/fingerprint.js';

// Each test gets its own library dir so nothing touches the real one.
function tmpLib() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'amb-test-'));
  process.env.AMBIGRAM_LIB = d;
  return d;
}

// Import lazily so AMBIGRAM_LIB is read per call (libRoot() reads it each time).
const lib = await import('../src/lib.js');

const svgOf = (...ds) => '<g>' + ds.map((d) => `<path d="${d}"/>`).join('') + '</g>';
const SHAPE_A = 'M10,20 L90,20 L90,80 Z';
const SHAPE_B = 'M0,0 C10,20 30,20 40,0 L40,60 Z';

test('fingerprint is stable, and ignores position and scale', () => {
  const base = geometryFingerprint(svgOf(SHAPE_A));
  assert.ok(base, 'expected a fingerprint');
  assert.strictEqual(base, geometryFingerprint(svgOf(SHAPE_A)), 'must be deterministic');

  // Same outline moved and scaled is the same artwork.
  const moved = geometryFingerprint(svgOf('M110,120 L190,120 L190,180 Z'));
  assert.strictEqual(moved, base, 'translation must not change the fingerprint');
  const scaled = geometryFingerprint(svgOf('M20,40 L180,40 L180,160 Z'));
  assert.strictEqual(scaled, base, 'uniform scale must not change the fingerprint');
});

test('different outlines fingerprint differently', () => {
  assert.notStrictEqual(geometryFingerprint(svgOf(SHAPE_A)), geometryFingerprint(svgOf(SHAPE_B)));
});

test('path order does not affect the fingerprint', () => {
  assert.strictEqual(
    geometryFingerprint(svgOf(SHAPE_A, SHAPE_B)),
    geometryFingerprint(svgOf(SHAPE_B, SHAPE_A)));
});

test('empty geometry yields no fingerprint', () => {
  assert.strictEqual(geometryFingerprint('<g></g>'), null);
});

test('a pair holds several versions', async () => {
  tmpLib();
  const key = 'অ|ী';
  const r1 = await lib.addVariant({ key, letters: ['অ', 'ী'], variant: { svg: svgOf(SHAPE_A) } });
  const r2 = await lib.addVariant({ key, letters: ['অ', 'ী'], variant: { svg: svgOf(SHAPE_B), label: 'other font' } });
  assert.strictEqual(r1.duplicate, false);
  assert.strictEqual(r2.duplicate, false);
  assert.strictEqual(r2.entry.variants.length, 2, 'both versions should be kept');
  assert.notStrictEqual(r1.variant.id, r2.variant.id, 'ids must differ');

  const loaded = await lib.loadPairing(key);
  assert.strictEqual(loaded.variants.length, 2);
  assert.strictEqual(loaded.variants[1].label, 'other font');
});

test('saving identical artwork again is a no-op, not a duplicate', async () => {
  tmpLib();
  const key = 'ক|খ';
  await lib.addVariant({ key, letters: ['ক', 'খ'], variant: { svg: svgOf(SHAPE_A) } });
  const again = await lib.addVariant({ key, letters: ['ক', 'খ'], variant: { svg: svgOf(SHAPE_A) } });

  assert.strictEqual(again.duplicate, true, 'should be flagged as already present');
  assert.strictEqual(again.entry.variants.length, 1, 'must not store a second copy');

  // Even when it moved on the artboard.
  const moved = await lib.addVariant({
    key, letters: ['ক', 'খ'],
    variant: { svg: svgOf('M110,120 L190,120 L190,180 Z') },
  });
  assert.strictEqual(moved.duplicate, true, 'same shape at a new position is still the same');
  assert.strictEqual(moved.entry.variants.length, 1);
});

/*
 * A single pair legitimately has several renderings — different fonts or styles,
 * per the note at the top of lib.js — so font lives on the VARIANT, the same
 * level as the geometry. This is the field the panel now shares between the pair
 * save and the dataset word save.
 */
test('a variant records its font, and it survives a reload', async () => {
  tmpLib();
  const key = 'ক|খ';
  const saved = await lib.addVariant({
    key, letters: ['ক', 'খ'], variant: { svg: svgOf(SHAPE_A), font: 'strokes' },
  });
  assert.strictEqual(saved.variant.font, 'strokes');

  const loaded = await lib.loadPairing(key);
  assert.strictEqual(loaded.variants[0].font, 'strokes', 'round-trips through disk');
});

test('a variant with no font is blank, not undefined or a crash', async () => {
  tmpLib();
  const key = 'গ|ঘ';
  const saved = await lib.addVariant({ key, letters: ['গ', 'ঘ'], variant: { svg: svgOf(SHAPE_A) } });
  assert.strictEqual(saved.variant.font, '');
  assert.strictEqual((await lib.loadPairing(key)).variants[0].font, '');
});

test('two versions of one pair can carry different fonts', async () => {
  tmpLib();
  const key = 'চ|ছ';
  await lib.addVariant({ key, letters: ['চ', 'ছ'], variant: { svg: svgOf(SHAPE_A), font: 'strokes' } });
  await lib.addVariant({ key, letters: ['চ', 'ছ'], variant: { svg: svgOf(SHAPE_B), font: 'brush' } });
  const loaded = await lib.loadPairing(key);
  assert.deepStrictEqual(loaded.variants.map((v) => v.font), ['strokes', 'brush']);
});

test('font is stripped of surrounding whitespace, same as elsewhere', async () => {
  tmpLib();
  const key = 'জ|ঝ';
  const saved = await lib.addVariant({
    key, letters: ['জ', 'ঝ'], variant: { svg: svgOf(SHAPE_A), font: '  strokes  ' },
  });
  assert.strictEqual(saved.variant.font, 'strokes');
});

test('the index carries font too, so a search or lookup tile can show it', async () => {
  tmpLib();
  const key = 'ট|ঠ';
  await lib.addVariant({ key, letters: ['ট', 'ঠ'], variant: { svg: svgOf(SHAPE_A), font: 'strokes' } });
  const index = await lib.loadIndex();
  assert.strictEqual(index[key].variants[0].font, 'strokes');
});

test('reindex leaves an existing font alone', async () => {
  const root = tmpLib();
  const key = 'ড|ঢ';
  await lib.addVariant({ key, letters: ['ড', 'ঢ'], variant: { svg: svgOf(SHAPE_A), font: 'strokes' } });
  await lib.reindex(root);
  assert.strictEqual((await lib.loadPairing(key)).variants[0].font, 'strokes');
});

/*
 * Backfilling the real library: every combination saved before `font` existed was
 * drawn in "strokes", and nothing else can know that — hence an argument, not a
 * default baked into the code. Unlike a filename, a wrong font is invisible in a
 * folder listing, so getting this wrong would be quiet.
 */
test('reindex fills a font into variants saved before the field existed', async () => {
  const root = tmpLib();
  await lib.addVariant({ key: 'ক|খ', letters: ['ক', 'খ'], variant: { svg: svgOf(SHAPE_A) } });
  await lib.addVariant({ key: 'ক|খ', letters: ['ক', 'খ'], variant: { svg: svgOf(SHAPE_B) } });
  await lib.addVariant({ key: 'গ|ঘ', letters: ['গ', 'ঘ'], variant: { svg: svgOf(SHAPE_A) } });

  const out = await lib.reindex(root, { defaultFont: 'strokes' });
  assert.strictEqual(out.variantFontsFilled, 3, 'every variant across every pair');

  for (const key of ['ক|খ', 'গ|ঘ']) {
    for (const v of (await lib.loadPairing(key)).variants) {
      assert.strictEqual(v.font, 'strokes', `${key} variant ${v.seq}`);
    }
  }
  // The index the panel reads has to agree, or a tile would show a blank font.
  assert.strictEqual((await lib.loadIndex())['ক|খ'].variants[0].font, 'strokes');
});

test('the backfill only fills blanks — a real font is never flattened', async () => {
  const root = tmpLib();
  const key = 'চ|ছ';
  await lib.addVariant({ key, letters: ['চ', 'ছ'], variant: { svg: svgOf(SHAPE_A), font: 'brush' } });
  await lib.addVariant({ key, letters: ['চ', 'ছ'], variant: { svg: svgOf(SHAPE_B) } });

  const out = await lib.reindex(root, { defaultFont: 'strokes' });
  assert.strictEqual(out.variantFontsFilled, 1, 'only the blank one');
  assert.deepStrictEqual(
    (await lib.loadPairing(key)).variants.map((v) => v.font), ['brush', 'strokes']);
});

test('reindex without a font leaves blanks blank rather than inventing one', async () => {
  const root = tmpLib();
  await lib.addVariant({ key: 'ক|খ', letters: ['ক', 'খ'], variant: { svg: svgOf(SHAPE_A) } });
  const out = await lib.reindex(root);
  assert.strictEqual(out.variantFontsFilled, 0);
  assert.strictEqual((await lib.loadPairing('ক|খ')).variants[0].font, '');
});

test('backfilling twice changes nothing the second time', async () => {
  const root = tmpLib();
  await lib.addVariant({ key: 'ক|খ', letters: ['ক', 'খ'], variant: { svg: svgOf(SHAPE_A) } });
  await lib.reindex(root, { defaultFont: 'strokes' });
  const again = await lib.reindex(root, { defaultFont: 'strokes' });
  assert.strictEqual(again.variantFontsFilled, 0, 'idempotent');
  assert.strictEqual((await lib.loadPairing('ক|খ')).variants[0].font, 'strokes');
});

test('index tracks the version count and one thumbnail', async () => {
  tmpLib();
  const key = 'গ|ঘ';
  await lib.addVariant({ key, letters: ['গ', 'ঘ'], variant: { svg: svgOf(SHAPE_A), thumb: 'data:x' } });
  await lib.addVariant({ key, letters: ['গ', 'ঘ'], variant: { svg: svgOf(SHAPE_B), thumb: 'data:y' } });
  const index = await lib.loadIndex();
  assert.strictEqual(index[key].count, 2);
  assert.strictEqual(index[key].variants.length, 2);
  assert.ok(!('svg' in index[key]), 'index must stay lightweight (no SVG)');
});

test('a specific version can be fetched and removed', async () => {
  tmpLib();
  const key = 'চ|ছ';
  const a = await lib.addVariant({ key, letters: ['চ', 'ছ'], variant: { svg: svgOf(SHAPE_A) } });
  const b = await lib.addVariant({ key, letters: ['চ', 'ছ'], variant: { svg: svgOf(SHAPE_B) } });

  const got = await lib.loadVariant(key, b.variant.id);
  assert.ok(got && got.svg.includes('C10,20'), 'should fetch the right version');

  const rm = await lib.removeVariant(key, a.variant.id);
  assert.strictEqual(rm.removed, true);
  assert.strictEqual(rm.entry.variants.length, 1);
  assert.strictEqual((await lib.loadIndex())[key].count, 1);
});

test('removing the last version deletes the pair entirely', async () => {
  tmpLib();
  const key = 'জ|ঝ';
  const only = await lib.addVariant({ key, letters: ['জ', 'ঝ'], variant: { svg: svgOf(SHAPE_A) } });
  await lib.removeVariant(key, only.variant.id);
  assert.strictEqual(await lib.hasPairing(key), false, 'pairing file should be gone');
  assert.strictEqual((await lib.loadIndex())[key], undefined, 'index row should be gone');
});

test('legacy single-svg files are migrated on read', async () => {
  const dir = tmpLib();
  await lib.ensureLib(dir);
  // Exactly the shape the pre-variant version wrote.
  const legacy = {
    key: 'অ|ব', letters: ['অ', 'ব'], granularity: 'letter',
    transform: { type: 'rotate', deg: 180, center: [0, 0] },
    svg: svgOf(SHAPE_A), thumb: 'data:legacy', fit_score: 0.9,
    source_word: 'অব', created: '2026-07-25', approved: true,
  };
  fs.writeFileSync(path.join(dir, 'pairings', encodeURIComponent('অ|ব') + '.json'),
    JSON.stringify(legacy), 'utf8');

  const loaded = await lib.loadPairing('অ|ব');
  assert.strictEqual(loaded.variants.length, 1, 'legacy svg should become one version');
  assert.strictEqual(loaded.variants[0].svg, legacy.svg);
  assert.strictEqual(loaded.variants[0].thumb, 'data:legacy');
  assert.strictEqual(loaded.variants[0].source_word, 'অব');

  // And a new version can be added alongside it.
  const added = await lib.addVariant({ key: 'অ|ব', letters: ['অ', 'ব'], variant: { svg: svgOf(SHAPE_B) } });
  assert.strictEqual(added.duplicate, false);
  assert.strictEqual(added.entry.variants.length, 2);
});

test('re-saving a legacy pairing is recognised as a duplicate', async () => {
  const dir = tmpLib();
  await lib.ensureLib(dir);
  // Legacy entries have no stored hash; it must be derived from the geometry.
  fs.writeFileSync(path.join(dir, 'pairings', encodeURIComponent('ট|ঠ') + '.json'),
    JSON.stringify({ key: 'ট|ঠ', letters: ['ট', 'ঠ'], svg: svgOf(SHAPE_A) }), 'utf8');

  const again = await lib.addVariant({ key: 'ট|ঠ', letters: ['ট', 'ঠ'], variant: { svg: svgOf(SHAPE_A) } });
  assert.strictEqual(again.duplicate, true, 'legacy geometry must still dedupe');
  assert.strictEqual(again.entry.variants.length, 1);
});

test('reindex rebuilds the index from disk and backfills hashes', async () => {
  const dir = tmpLib();
  await lib.ensureLib(dir);
  fs.writeFileSync(path.join(dir, 'pairings', encodeURIComponent('ড|ঢ') + '.json'),
    JSON.stringify({ key: 'ড|ঢ', letters: ['ড', 'ঢ'], svg: svgOf(SHAPE_A) }), 'utf8');
  fs.writeFileSync(path.join(dir, 'index.json'), '{}', 'utf8');   // stale/empty

  const out = await lib.reindex();
  assert.strictEqual(out.pairs, 1);
  assert.strictEqual(out.variants, 1);
  const index = await lib.loadIndex();
  assert.ok(index['ড|ঢ'], 'index should be rebuilt');
  assert.strictEqual(index['ড|ঢ'].count, 1);

  const entry = await lib.loadPairing('ড|ঢ');
  assert.ok(entry.variants[0].hash, 'hash should be backfilled on disk');
});

test('a combining-mark pair round-trips (the case word lookup cannot reach)', async () => {
  tmpLib();
  const key = 'অ|ী';        // ী is a dependent vowel sign
  await lib.addVariant({ key, letters: ['অ', 'ী'], variant: { svg: svgOf(SHAPE_A) } });
  assert.strictEqual(await lib.hasPairing(key), true);
  const entry = await lib.loadPairing(key);
  assert.deepStrictEqual(entry.letters, ['অ', 'ী']);
  assert.strictEqual(entry.variants.length, 1);
});
