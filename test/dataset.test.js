// Dataset: finished words + the two tracking sheets.
// Run: node --test
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';

// Each test gets its own library dir so nothing touches the real one.
function tmpLib() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'amb-ds-'));
  process.env.AMBIGRAM_LIB = d;
  return d;
}

const lib = await import('../src/lib.js');
const words = await import('../src/words.js');
const sheets = await import('../src/sheets.js');
const { renderThumb } = await import('../src/thumb.js');
const { keyOf } = await import('../src/segment.js');

const svgOf = (...ds) => '<g>' + ds.map((d) => `<path d="${d}"/>`).join('') + '</g>';
const WORD_A = svgOf('M10,20 L90,20 L90,80 Z');
const WORD_B = svgOf('M0,0 C10,20 30,20 40,0 L40,60 Z');

// A 1x1 PNG, so the base64 decode path is exercised with real bytes.
const PNG_1PX =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';

// ---------------------------------------------------------------- words

test('a word is saved with its svg, image and metadata', async () => {
  const root = tmpLib();
  const out = await words.saveWord({
    word_1: 'প্রকাশ',
    font: 'strokes',
    svg: WORD_A,
    png: PNG_1PX,
    layer: 'প্রকাশ',
  });

  assert.strictEqual(out.duplicate, false);
  // The id IS the filename, and it reads as the word — not an opaque w0001.
  assert.strictEqual(out.entry.id, 'amb_প্রকাশ_strokes', 'amb_<word>_<font>');
  assert.strictEqual(out.entry.word_1, 'প্রকাশ');
  assert.strictEqual(out.entry.word_2, 'প্রকাশ', 'an ambigram reads as itself');
  assert.strictEqual(out.entry.ambigram_type, 'ambigram');

  const dir = path.join(root, 'words');
  assert.ok(fs.existsSync(path.join(dir, 'amb_প্রকাশ_strokes.svg')), 'svg file written');
  assert.ok(fs.existsSync(path.join(dir, 'amb_প্রকাশ_strokes.png')), 'png file written');
  assert.ok(fs.existsSync(path.join(dir, 'amb_প্রকাশ_strokes.json')), 'metadata written');

  // The PNG must be real bytes on disk, not a base64 string in a text file.
  const png = fs.readFileSync(path.join(dir, 'amb_প্রকাশ_strokes.png'));
  assert.deepStrictEqual(
    Array.from(png.subarray(0, 4)), [0x89, 0x50, 0x4e, 0x47], 'PNG magic bytes');

  assert.strictEqual(fs.readFileSync(path.join(dir, 'amb_প্রকাশ_strokes.svg'), 'utf8'), WORD_A);
});

test('a data: URI prefix on the image is accepted', async () => {
  tmpLib();
  const out = await words.saveWord({
    word_1: 'কক', font: 'strokes', svg: WORD_A, png: 'data:image/png;base64,' + PNG_1PX,
  });
  assert.strictEqual(out.entry.png_file, 'amb_কক_strokes.png');
});

test('a word saved without an image still lands in the dataset', async () => {
  const root = tmpLib();
  const out = await words.saveWord({ word_1: 'কক', font: 'strokes', svg: WORD_A });
  assert.strictEqual(out.entry.png_file, '', 'no image recorded');
  assert.ok(fs.existsSync(path.join(root, 'words', 'amb_কক_strokes.svg')), 'svg still written');
  assert.ok(out.entry.thumb.indexOf('data:image/svg+xml') === 0, 'panel thumb generated');
});

test('the id is amb_<word>_<font>', async () => {
  tmpLib();
  const a = await words.saveWord({ word_1: 'এক', font: 'strokes', svg: WORD_A });
  const b = await words.saveWord({ word_1: 'দুই', font: 'strokes', svg: WORD_B });
  assert.strictEqual(a.entry.id, 'amb_এক_strokes');
  assert.strictEqual(b.entry.id, 'amb_দুই_strokes');
});

test('re-saving identical artwork is a no-op, not a second dataset row', async () => {
  tmpLib();
  const first = await words.saveWord({ word_1: 'প্রকাশ', font: 'strokes', svg: WORD_A });
  const again = await words.saveWord({ word_1: 'প্রকাশ', font: 'strokes', svg: WORD_A });
  assert.strictEqual(again.duplicate, true);
  assert.strictEqual(again.entry.id, first.entry.id);
  assert.strictEqual((await words.listWords()).length, 1);
});

test('the same word drawn differently is a separate row', async () => {
  tmpLib();
  await words.saveWord({ word_1: 'প্রকাশ', font: 'strokes', svg: WORD_A });
  const second = await words.saveWord({ word_1: 'প্রকাশ', font: 'strokes', svg: WORD_B });
  assert.strictEqual(second.duplicate, false, 'a redesign is new data');
  assert.strictEqual((await words.listWords()).length, 2);
});

/*
 * The combination list is whatever was staged in the panel, stored per variant so
 * each entry resolves to one combinations/*.svg.
 */
test('a word stores the combinations staged for it', async () => {
  tmpLib();
  const out = await words.saveWord({
    word_1: 'প্রকাশ', font: 'strokes',
    svg: WORD_A,
    combinations: [{ key: 'ক|খ', variantId: 'v1' }, { key: 'গ|ঘ', variantId: 'v2' }],
  });
  // No filename cached here: it depends on the variant's version number, which
  // lives with the pairing, so the sheet resolves it at write time instead.
  assert.deepStrictEqual(out.entry.combinations, [
    { key: 'ক|খ', variant_id: 'v1', granularity: 'letter', letters: null },
    { key: 'গ|ঘ', variant_id: 'v2', granularity: 'letter', letters: null },
  ]);

  const listed = (await words.listWords())[0];
  assert.deepStrictEqual(listed.combinations, ['ক|খ', 'গ|ঘ'], 'index row carries keys');
  assert.strictEqual(listed.combination_count, 2);
});

test('staging the same version twice collapses to one', async () => {
  tmpLib();
  const out = await words.saveWord({
    word_1: 'কক', font: 'strokes', svg: WORD_A,
    combinations: [{ key: 'ক|খ', variantId: 'v1' }, { key: 'ক|খ', variantId: 'v1' }],
  });
  assert.strictEqual(out.entry.combinations.length, 1);
});

test('two different versions of one pair are both kept', async () => {
  tmpLib();
  const out = await words.saveWord({
    word_1: 'কক', font: 'strokes', svg: WORD_A,
    combinations: [{ key: 'ক|খ', variantId: 'v1' }, { key: 'ক|খ', variantId: 'v2' }],
  });
  assert.strictEqual(out.entry.combinations.length, 2, 'using two renderings is legitimate');
});

test('a half-formed staged entry is dropped, not stored', async () => {
  tmpLib();
  const out = await words.saveWord({
    word_1: 'কক', font: 'strokes', svg: WORD_A,
    combinations: [
      { key: 'ক|খ', variantId: 'v1' },
      { key: 'গ|ঘ' },                    // no variant → names no file
      { variantId: 'v9' },               // no key
      null,
    ],
  });
  assert.deepStrictEqual(out.entry.combinations.map((c) => c.key), ['ক|খ']);
});

test('a stored word round-trips its combinations', async () => {
  tmpLib();
  await words.saveWord({
    word_1: 'কক', font: 'strokes', svg: WORD_A, combinations: [{ key: 'ক|খ', variantId: 'v1' }],
  });
  const full = await words.loadWord('amb_কক_strokes');
  assert.deepStrictEqual(full.combinations, [
    { key: 'ক|খ', variant_id: 'v1', granularity: 'letter', letters: null },
  ]);
});

test('a word without text or svg is refused', async () => {
  tmpLib();
  await assert.rejects(() => words.saveWord({ svg: WORD_A, font: 'strokes' }), /word text/);
  await assert.rejects(() => words.saveWord({ word_1: 'কক', font: 'strokes' }), /svg/);
});

test('loading a word brings its svg back', async () => {
  tmpLib();
  await words.saveWord({ word_1: 'প্রকাশ', font: 'strokes', svg: WORD_A, layer: 'প্রকাশ' });
  const full = await words.loadWord('amb_প্রকাশ_strokes');
  assert.strictEqual(full.svg, WORD_A);
  assert.strictEqual(full.layer, 'প্রকাশ');
});

test('removing a word deletes its files', async () => {
  const root = tmpLib();
  await words.saveWord({ word_1: 'কক', font: 'strokes', svg: WORD_A, png: PNG_1PX });
  const out = await words.removeWord('amb_কক_strokes');
  assert.strictEqual(out.removed, true);
  for (const ext of ['json', 'svg', 'png']) {
    assert.ok(!fs.existsSync(path.join(root, 'words', `amb_কক_strokes.${ext}`)), `${ext} deleted`);
  }
  assert.strictEqual((await words.listWords()).length, 0);
  assert.strictEqual((await words.removeWord('amb_কক_strokes')).removed, false, 'second removal is a no-op');
});

// ------------------------------------------------- correcting a saved word

/*
 * The gap this closes: before updateWord, a mistake was permanent. Re-saving the
 * same artwork fingerprints identical and returns `duplicate`, writing nothing —
 * so a typo could only be fixed by deleting the row, which also loses its created
 * date and its design number.
 */
test('a typo in a saved word can be corrected in place', async () => {
  const root = tmpLib();
  const first = await words.saveWord({
    word_1: 'প্রকস', font: 'strokes', svg: WORD_A, png: PNG_1PX, layer: 'L1',
  });
  const created = first.entry.created;

  const out = await words.updateWord('amb_প্রকস_strokes', { word_1: 'প্রকাশ' });
  assert.strictEqual(out.updated, true);
  assert.strictEqual(out.previousId, 'amb_প্রকস_strokes');
  assert.strictEqual(out.entry.id, 'amb_প্রকাশ_strokes', 'the id follows the corrected word');
  assert.strictEqual(out.renamed, true);
  assert.strictEqual(out.entry.word_1, 'প্রকাশ');
  assert.strictEqual(out.entry.word_2, 'প্রকাশ', 'still an ambigram, so word_2 tracks word_1');

  // Renamed, not copied: exactly one row, under the new name.
  const dir = path.join(root, 'words');
  for (const ext of ['json', 'svg', 'png']) {
    assert.ok(fs.existsSync(path.join(dir, `amb_প্রকাশ_strokes.${ext}`)), `${ext} moved`);
    assert.ok(!fs.existsSync(path.join(dir, `amb_প্রকস_strokes.${ext}`)), `old ${ext} gone`);
  }
  const list = await words.listWords();
  assert.strictEqual(list.length, 1, 'corrected, not duplicated');
  assert.strictEqual(list[0].id, 'amb_প্রকাশ_strokes');

  // The provenance survives the edit — this is a correction, not a new record.
  assert.strictEqual(out.entry.created, created, 'created date kept');
  assert.strictEqual(out.entry.layer, 'L1', 'layer kept');
});

test('the artwork is carried across untouched, geometry hash included', async () => {
  const root = tmpLib();
  const first = await words.saveWord({ word_1: 'কক', font: 'strokes', svg: WORD_A, png: PNG_1PX });
  const out = await words.updateWord('amb_কক_strokes', { word_1: 'খখ' });

  assert.strictEqual(out.entry.hash, first.entry.hash, 'same drawing, same fingerprint');
  assert.strictEqual(out.entry.thumb, first.entry.thumb, 'thumbnail kept');
  const dir = path.join(root, 'words');
  assert.strictEqual(fs.readFileSync(path.join(dir, 'amb_খখ_strokes.svg'), 'utf8'), WORD_A);
  assert.deepStrictEqual(
    Array.from(fs.readFileSync(path.join(dir, 'amb_খখ_strokes.png')).subarray(0, 4)),
    [0x89, 0x50, 0x4e, 0x47], 'the real png moved, not a re-encode');

  // And re-saving that same artwork is still recognised as already present, i.e.
  // the rename didn't orphan the duplicate check.
  const again = await words.saveWord({ word_1: 'খখ', font: 'strokes', svg: WORD_A });
  assert.strictEqual(again.duplicate, true);
  assert.strictEqual(again.entry.id, 'amb_খখ_strokes');
});

test('correcting the font renames the files too', async () => {
  const root = tmpLib();
  await words.saveWord({ word_1: 'কক', font: 'strokes', svg: WORD_A });
  const out = await words.updateWord('amb_কক_strokes', { font: 'brush' });
  assert.strictEqual(out.entry.id, 'amb_কক_brush');
  assert.ok(fs.existsSync(path.join(root, 'words', 'amb_কক_brush.svg')));
  assert.deepStrictEqual((await words.listFonts()), ['brush'], 'the old font is gone from the list');
});

/*
 * The two kinds are derived from whether word_2 differs, so an edit has to be able
 * to cross between them in both directions — including back, which means a blank
 * word_2 must be honoured rather than treated as "no change".
 */
test('adding word 2 turns an ambigram into a symbiotogram, and clearing it turns it back', async () => {
  tmpLib();
  await words.saveWord({ word_1: 'আমার', font: 'strokes', svg: WORD_A });

  const sym = await words.updateWord('amb_আমার_strokes', { word_2: 'পৃথিবী' });
  assert.strictEqual(sym.entry.ambigram_type, 'symbiotogram');
  assert.strictEqual(sym.entry.id, 'sym_আমার_পৃথিবী_strokes');

  const back = await words.updateWord('sym_আমার_পৃথিবী_strokes', { word_2: '' });
  assert.strictEqual(back.entry.ambigram_type, 'ambigram', 'a cleared word_2 is a real edit');
  assert.strictEqual(back.entry.word_2, 'আমার');
  assert.strictEqual(back.entry.id, 'amb_আমার_strokes');
});

test('the combination list can be corrected', async () => {
  tmpLib();
  const kx = keyOf('ক', 'খ');
  const gg = keyOf('গ', 'ঘ');
  await words.saveWord({
    word_1: 'কক', font: 'strokes', svg: WORD_A,
    combinations: [{ key: kx, variantId: 'v1', letters: ['ক', 'খ'] }],
  });

  // Drop the wrong one, add the right one, in the word's own reading order.
  const out = await words.updateWord('amb_কক_strokes', {
    combinations: [
      { key: gg, variantId: 'v2', letters: ['ঘ', 'গ'], granularity: 'fragment' },
    ],
  });
  assert.strictEqual(out.entry.combinations.length, 1);
  assert.strictEqual(out.entry.combinations[0].key, gg);
  assert.strictEqual(out.entry.combinations[0].variant_id, 'v2');
  assert.strictEqual(out.entry.combinations[0].granularity, 'fragment');
  assert.deepStrictEqual([...out.entry.combinations[0].letters], ['ঘ', 'গ'],
    'the reading order comes along');

  // The panel's tile reads the index, so that has to follow too.
  const row = (await words.listWords())[0];
  assert.strictEqual(row.combination_count, 1);
  assert.strictEqual(row.fragment_count, 1);
  assert.deepStrictEqual([...row.combinations], [gg]);
});

test('an edit leaves fields it does not mention alone', async () => {
  tmpLib();
  await words.saveWord({
    word_1: 'কক', font: 'strokes', svg: WORD_A, note: 'first pass',
    combinations: [{ key: keyOf('ক', 'খ'), variantId: 'v1' }],
  });
  const out = await words.updateWord('amb_কক_strokes', { font: 'brush' });
  assert.strictEqual(out.entry.note, 'first pass');
  assert.strictEqual(out.entry.combinations.length, 1, 'combinations untouched');
  assert.strictEqual(out.entry.word_1, 'কক');
});

// Identity is not editable: the id, files, hash and created date are derived or
// carried, so a caller handing back a whole record can't rewrite them.
test('an edit cannot forge the id, files, hash or created date', async () => {
  tmpLib();
  const first = await words.saveWord({ word_1: 'কক', font: 'strokes', svg: WORD_A, png: PNG_1PX });
  const out = await words.updateWord('amb_কক_strokes', {
    id: 'amb_something_else', hash: 'deadbeef', created: '1999-01-01',
    svg_file: 'elsewhere.svg', png_file: 'elsewhere.png', thumb: 'data:,x',
  });
  assert.strictEqual(out.entry.id, 'amb_কক_strokes');
  assert.strictEqual(out.entry.hash, first.entry.hash);
  assert.strictEqual(out.entry.created, first.entry.created);
  assert.strictEqual(out.entry.svg_file, 'amb_কক_strokes.svg');
  assert.strictEqual(out.entry.png_file, 'amb_কক_strokes.png');
  assert.strictEqual(out.entry.thumb, first.entry.thumb);
});

test('an edit that empties the word or the font is refused', async () => {
  tmpLib();
  await words.saveWord({ word_1: 'কক', font: 'strokes', svg: WORD_A });
  await assert.rejects(() => words.updateWord('amb_কক_strokes', { word_1: '  ' }),
    /need the word text/, 'a valid row must not be replaced by a nameless one');
  await assert.rejects(() => words.updateWord('amb_কক_strokes', { font: '' }),
    /need the font name/);
  // And nothing moved.
  assert.strictEqual((await words.listWords())[0].id, 'amb_কক_strokes');
});

test('editing an unknown word reports it rather than creating one', async () => {
  tmpLib();
  const out = await words.updateWord('amb_nope_strokes', { word_1: 'কক' });
  assert.strictEqual(out.updated, false);
  assert.strictEqual((await words.listWords()).length, 0, 'no row invented');
});

test('a rename onto a name already in use gets its own number', async () => {
  tmpLib();
  await words.saveWord({ word_1: 'কক', font: 'strokes', svg: WORD_A });
  await words.saveWord({ word_1: 'খখ', font: 'strokes', svg: WORD_B });
  // Correct খখ to কক — a name that already belongs to different artwork.
  const out = await words.updateWord('amb_খখ_strokes', { word_1: 'কক' });
  assert.strictEqual(out.entry.id, 'amb_কক_strokes-2', 'numbered, never overwritten');
  const ids = (await words.listWords()).map((w) => w.id).sort();
  assert.deepStrictEqual(ids, ['amb_কক_strokes', 'amb_কক_strokes-2']);
});

test('a numbered design keeps its number when something else is corrected', async () => {
  tmpLib();
  await words.saveWord({ word_1: 'কক', font: 'strokes', svg: WORD_A });
  const second = await words.saveWord({ word_1: 'কক', font: 'strokes', svg: WORD_B });
  assert.strictEqual(second.entry.id, 'amb_কক_strokes-2');

  const out = await words.updateWord('amb_কক_strokes-2', { note: 'second attempt' });
  assert.strictEqual(out.renamed, false, 'the name is already right');
  assert.strictEqual(out.entry.id, 'amb_কক_strokes-2');
});

test('the sheet follows a correction', async () => {
  const root = tmpLib();
  await words.saveWord({ word_1: 'প্রকস', font: 'strokes', svg: WORD_A });
  await words.updateWord('amb_প্রকস_strokes', { word_1: 'প্রকাশ' });
  await sheets.writeSheets(root);

  const csv = fs.readFileSync(path.join(root, 'sheets', 'words.csv'), 'utf8');
  assert.ok(csv.includes('প্রকাশ'), 'the corrected word is in the sheet');
  assert.ok(!csv.includes('প্রকস'), 'the typo is not');
  assert.ok(csv.includes('amb_প্রকাশ_strokes.svg'), 'and the file column follows the rename');
});

test('reindex rebuilds the word index from the files on disk', async () => {
  const root = tmpLib();
  await words.saveWord({ word_1: 'এক', font: 'strokes', svg: WORD_A });
  await words.saveWord({ word_1: 'দুই', font: 'strokes', svg: WORD_B });
  // Corrupt the index the way a half-finished write would.
  fs.writeFileSync(path.join(root, 'words', 'index.json'), '{}\n');
  assert.strictEqual((await words.listWords()).length, 0, 'index really was cleared');

  const out = await words.reindexWords();
  assert.strictEqual(out.words, 2);
  assert.strictEqual((await words.listWords()).length, 2);
});

// ---------------------------------------------------------------- sheets

test('csv quoting handles commas, quotes and Bangla', () => {
  assert.strictEqual(sheets.csvCell('প্রকাশ'), 'প্রকাশ', 'Bangla needs no quoting');
  assert.strictEqual(sheets.csvCell('a,b'), '"a,b"');
  assert.strictEqual(sheets.csvCell('say "hi"'), '"say ""hi"""');
  assert.strictEqual(sheets.csvCell('line\nbreak'), '"line\nbreak"');
  assert.strictEqual(sheets.csvCell(' padded '), '" padded "');
  assert.strictEqual(sheets.csvCell(null), '');
  assert.strictEqual(sheets.csvCell(0), '0', 'zero is a value, not blank');
});

test('sheets carry a UTF-8 BOM so Excel reads Bangla instead of mojibake', async () => {
  tmpLib();
  await words.saveWord({ word_1: 'প্রকাশ', font: 'strokes', svg: WORD_A });
  await sheets.writeSheets();

  const csv = await sheets.readSheet('words');
  assert.strictEqual(csv.charCodeAt(0), 0xfeff, 'BOM must be the first character');
  assert.ok(csv.indexOf('প্রকাশ') > 0, 'the word survives round-tripping');
  assert.ok(csv.indexOf('\r\n') > 0, 'CRLF line endings');
});

test('the words sheet has one row per word with its files named', async () => {
  tmpLib();
  await words.saveWord({ word_1: 'এক', font: 'strokes', svg: WORD_A, png: PNG_1PX, layer: 'এক' });
  await words.saveWord({ word_1: 'দুই', font: 'strokes', svg: WORD_B });
  const out = await sheets.writeSheets();
  assert.strictEqual(out.words.rows, 2);

  const lines = (await sheets.readSheet('words')).trim().split('\r\n');
  assert.strictEqual(lines.length, 3, 'header + 2 rows');
  assert.strictEqual(lines[0].replace('﻿', ''), sheets.WORD_HEADERS.join(','));

  const col = (line, name) => line.split(',')[sheets.WORD_HEADERS.indexOf(name)];
  assert.strictEqual(col(lines[1], 'id'), 'amb_এক_strokes');
  assert.strictEqual(col(lines[1], 'ambigram_type'), 'ambigram');
  assert.strictEqual(col(lines[1], 'word_1'), 'এক');
  assert.strictEqual(col(lines[1], 'word_2'), 'এক', 'an ambigram reads as itself');
  assert.strictEqual(col(lines[1], 'font'), 'strokes');
  assert.strictEqual(col(lines[1], 'svg_file'), 'amb_এক_strokes.svg');
  assert.strictEqual(col(lines[1], 'png_file'), 'amb_এক_strokes.png');
  assert.strictEqual(col(lines[1], 'layer'), 'এক');

  // The word saved without an image must show an empty png_file, not a filename.
  assert.strictEqual(col(lines[2], 'png_file'), '', 'no png_file for an imageless word');
});

// ---------------------------------------------------------------- migration

/*
 * These run against a REAL library, so they matter more than most: the filenames
 * changed under data that already exists on disk.
 */
test('an old percent-encoded library still reads before any migration', async () => {
  const root = tmpLib();
  fs.mkdirSync(path.join(root, 'pairings'), { recursive: true });
  // Exactly what the previous version wrote.
  fs.writeFileSync(
    path.join(root, 'pairings', `${lib.encodeKey('অ|বা')}.json`),
    JSON.stringify({ key: 'অ|বা', letters: ['বা', 'অ'], variants: [{ id: 'abc', svg: WORD_A }] }),
    'utf8');

  assert.strictEqual(await lib.hasPairing('অ|বা'), true, 'found under the old name');
  const entry = await lib.loadPairing('অ|বা');
  assert.strictEqual(entry.variants[0].svg, WORD_A);
});

test('reindex renames pairings, numbers versions and renames loose svgs', async () => {
  const root = tmpLib();
  fs.mkdirSync(path.join(root, 'pairings'), { recursive: true });
  fs.mkdirSync(path.join(root, 'combinations'), { recursive: true });

  const oldJson = path.join(root, 'pairings', `${lib.encodeKey('অ|বা')}.json`);
  fs.writeFileSync(oldJson, JSON.stringify({
    key: 'অ|বা', letters: ['বা', 'অ'],
    variants: [{ id: 'aaa', hash: 'aaa', svg: WORD_A }, { id: 'bbb', hash: 'bbb', svg: WORD_B }],
  }), 'utf8');
  // And the fingerprint-named loose svg the old code wrote.
  const oldSvg = path.join(root, 'combinations', `${lib.encodeKey('অ|বা')}.aaa.svg`);
  fs.writeFileSync(oldSvg, WORD_A, 'utf8');

  const out = await lib.reindex();
  assert.strictEqual(out.renamedPairings, 1);
  assert.strictEqual(out.numbered, 2, 'both versions got a number');

  // The PAIRING file is named from the sorted key: it holds every version, and
  // two versions can be marked up differently, so it can't carry parts.
  assert.ok(fs.existsSync(path.join(root, 'pairings', 'অ_বা.json')), 'readable name');
  assert.ok(!fs.existsSync(oldJson), 'old name gone, not left as a duplicate');

  // The COMBINATION files follow the pair's own letters — ['বা','অ'] here, which
  // is the order the sheet's letter_a/letter_b columns use, not the sorted key.
  assert.ok(fs.existsSync(path.join(root, 'combinations', 'বা_অ_full_full.1.svg')));
  assert.ok(fs.existsSync(path.join(root, 'combinations', 'বা_অ_full_full.2.svg')));
  assert.ok(!fs.existsSync(oldSvg), 'fingerprint-named svg cleared');

  // Versions numbered in list order, so .1 is the first one saved.
  assert.strictEqual(
    fs.readFileSync(path.join(root, 'combinations', 'বা_অ_full_full.1.svg'), 'utf8'), WORD_A);
});

/*
 * The real migration: old records carry `word`/`reads_as` and no font at all, and
 * the two kinds have to be told apart by whether the second word differs.
 */
test('reindex migrates an ambigram: old fields, no font, opaque id', async () => {
  const root = tmpLib();
  const dir = path.join(root, 'words');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'w0001.json'), JSON.stringify({
    id: 'w0001', word: 'প্রকাশ', reads_as: 'প্রকাশ',   // reads the same flipped
    svg_file: 'w0001.svg', png_file: 'w0001.png', hash: 'h1', created: '2026-07-30',
  }), 'utf8');
  fs.writeFileSync(path.join(dir, 'w0001.svg'), WORD_A, 'utf8');
  fs.writeFileSync(path.join(dir, 'w0001.png'), Buffer.from(PNG_1PX, 'base64'));

  const out = await words.reindexWords(undefined, { defaultFont: 'strokes' });
  assert.strictEqual(out.renamedWords, 1);
  assert.strictEqual(out.fontsFilled, 1);

  for (const ext of ['json', 'svg', 'png']) {
    assert.ok(fs.existsSync(path.join(dir, `amb_প্রকাশ_strokes.${ext}`)), `${ext} renamed`);
    assert.ok(!fs.existsSync(path.join(dir, `w0001.${ext}`)), `old ${ext} gone`);
  }
  const moved = await words.loadWord('amb_প্রকাশ_strokes');
  assert.strictEqual(moved.ambigram_type, 'ambigram');
  assert.strictEqual(moved.word_1, 'প্রকাশ');
  assert.strictEqual(moved.word_2, 'প্রকাশ');
  assert.strictEqual(moved.font, 'strokes');
  assert.strictEqual(moved.svg, WORD_A, 'artwork followed the rename');
  assert.strictEqual(moved.svg_file, 'amb_প্রকাশ_strokes.svg', 'metadata points at the new name');
  assert.strictEqual(moved.png_file, 'amb_প্রকাশ_strokes.png');
});

test('reindex migrates a symbiotogram, keeping both words', async () => {
  const root = tmpLib();
  const dir = path.join(root, 'words');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'w0001.json'), JSON.stringify({
    id: 'w0001', word: 'আমার', reads_as: 'পৃথিবী',   // reads a DIFFERENT word flipped
    svg_file: 'w0001.svg', hash: 'h2', created: '2026-07-30',
  }), 'utf8');
  fs.writeFileSync(path.join(dir, 'w0001.svg'), WORD_A, 'utf8');

  await words.reindexWords(undefined, { defaultFont: 'strokes' });

  const moved = await words.loadWord('sym_আমার_পৃথিবী_strokes');
  assert.strictEqual(moved.ambigram_type, 'symbiotogram');
  assert.strictEqual(moved.word_1, 'আমার');
  assert.strictEqual(moved.word_2, 'পৃথিবী');
  assert.ok(fs.existsSync(path.join(dir, 'sym_আমার_পৃথিবী_strokes.svg')));
});

test('a record that already has a font keeps it through migration', async () => {
  const root = tmpLib();
  const dir = path.join(root, 'words');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'w0001.json'), JSON.stringify({
    id: 'w0001', word: 'কক', font: 'brush', hash: 'h3', created: '2026-07-30',
  }), 'utf8');
  fs.writeFileSync(path.join(dir, 'w0001.svg'), WORD_A, 'utf8');

  const out = await words.reindexWords(undefined, { defaultFont: 'strokes' });
  assert.strictEqual(out.fontsFilled, 0, 'the default is only for records with none');
  const moved = await words.loadWord('amb_কক_brush');
  assert.strictEqual(moved.font, 'brush');
});

test('migrating twice changes nothing the second time', async () => {
  const root = tmpLib();
  fs.mkdirSync(path.join(root, 'pairings'), { recursive: true });
  fs.writeFileSync(
    path.join(root, 'pairings', `${lib.encodeKey('অ|বা')}.json`),
    JSON.stringify({ key: 'অ|বা', letters: ['বা', 'অ'], variants: [{ id: 'aaa', svg: WORD_A }] }),
    'utf8');
  fs.mkdirSync(path.join(root, 'words'), { recursive: true });
  fs.writeFileSync(path.join(root, 'words', 'w0001.json'), JSON.stringify({
    id: 'w0001', word: 'প্রকাশ', hash: 'h1', created: '2026-07-30',
  }), 'utf8');
  fs.writeFileSync(path.join(root, 'words', 'w0001.svg'), WORD_A, 'utf8');

  await lib.reindex();
  await words.reindexWords(undefined, { defaultFont: 'strokes' });

  const second = await lib.reindex();
  const secondWords = await words.reindexWords(undefined, { defaultFont: 'strokes' });
  assert.strictEqual(second.renamedPairings, 0, 'nothing left to rename');
  assert.strictEqual(second.numbered, 0, 'nothing left to number');
  assert.strictEqual(secondWords.renamedWords, 0);
  assert.strictEqual(secondWords.fontsFilled, 0);
  // And no second copy appeared under amb_প্রকাশ_strokes-2.
  assert.strictEqual((await words.listWords()).length, 1);
});

// ---------------------------------------------------------------- fragments

/*
 * A combination can be a fragment of either letter or of both. Fragments name
 * their letter rather than a side, because keyOf sorts the key — a positional
 * field would drift out of step with the sheet's letter_a/letter_b columns.
 */
test('a fragment on one letter makes the combination a fragment', async () => {
  tmpLib();
  const out = await lib.addVariant({
    key: 'ক|খ', letters: ['ক', 'খ'],
    variant: { svg: WORD_A, fragments: [{ letter: 'ক', part: 'beginning', note: 'upper bowl only' }] },
  });
  assert.strictEqual(out.variant.granularity, 'fragment', 'derived, not passed in');
  assert.deepStrictEqual(out.variant.fragments, [
    { letter: 'ক', part: 'beginning', note: 'upper bowl only' },
  ]);
});

test('both letters can be fragments', async () => {
  tmpLib();
  const out = await lib.addVariant({
    key: 'ক|খ', letters: ['ক', 'খ'],
    variant: { svg: WORD_A, fragments: [
      { letter: 'ক', part: 'beginning', note: '' },
      { letter: 'খ', part: 'end', note: 'tail' },
    ] },
  });
  assert.strictEqual(out.variant.fragments.length, 2);
  assert.strictEqual(out.variant.granularity, 'fragment');
});

test('no fragments means a whole-letter combination', async () => {
  tmpLib();
  const out = await lib.addVariant({
    key: 'ক|খ', letters: ['ক', 'খ'], variant: { svg: WORD_A },
  });
  assert.strictEqual(out.variant.granularity, 'letter');
  assert.deepStrictEqual(out.variant.fragments, []);
});

test('granularity cannot disagree with the fragment list', async () => {
  tmpLib();
  // Claiming 'letter' while naming a fragment must not produce a mislabelled row.
  const out = await lib.addVariant({
    key: 'ক|খ', letters: ['ক', 'খ'],
    variant: { svg: WORD_A, granularity: 'letter', fragments: [{ letter: 'ক', part: 'end' }] },
  });
  assert.strictEqual(out.variant.granularity, 'fragment', 'the list wins');
});

test('an explicit fragment with no detail is still honoured', async () => {
  tmpLib();
  // How a pre-fragment-UI save reads back.
  const out = await lib.addVariant({
    key: 'ক|খ', letters: ['ক', 'খ'],
    variant: { svg: WORD_A, granularity: 'fragment' },
  });
  assert.strictEqual(out.variant.granularity, 'fragment');
  assert.deepStrictEqual(out.variant.fragments, []);
});

test('a fragment can be the middle of a letter', async () => {
  tmpLib();
  const out = await lib.addVariant({
    key: 'ক|খ', letters: ['ক', 'খ'],
    variant: { svg: WORD_A, fragments: [{ letter: 'ক', part: 'middle', note: 'the bar only' }] },
  });
  assert.strictEqual(out.variant.fragments[0].part, 'middle', 'kept, not downgraded');
  assert.strictEqual(out.variant.granularity, 'fragment');

  await sheets.writeSheets();
  const row = (await sheets.readSheet('combinations')).trim().split('\r\n')[1].split(',');
  assert.strictEqual(row[sheets.COMBINATION_HEADERS.indexOf('fragment_a_part')], 'middle');
});

test('the parts are ordered as you read the stroke', () => {
  assert.deepStrictEqual(lib.FRAGMENT_PARTS, ['beginning', 'middle', 'end', 'other']);
});

/*
 * The panel offers these in a dropdown and the store validates against the same
 * list. If they drift, a part the UI offers gets silently stored as 'other' and
 * the mislabelling only surfaces in the sheet — so tie them together here.
 */
test('the panel dropdowns offer exactly the parts the store accepts', () => {
  const html = fs.readFileSync(
    path.join(import.meta.dirname, '..', 'plugin', 'index.html'), 'utf8');

  const selects = [...html.matchAll(/<select id="(fragPart[AB])"[\s\S]*?<\/select>/g)];
  assert.strictEqual(selects.length, 2, 'one dropdown per letter');

  for (const [block, id] of selects.map((m) => [m[0], m[1]])) {
    const offered = [...block.matchAll(/<option value="([^"]+)"/g)].map((m) => m[1]);
    assert.deepStrictEqual(offered, lib.FRAGMENT_PARTS,
      `${id} must offer exactly FRAGMENT_PARTS, in the same order`);
  }
});

test('a fragment part outside the known set falls back to other', () => {
  assert.deepStrictEqual(
    lib.normalizeFragments([{ letter: 'ক', part: 'sideways' }]),
    [{ letter: 'ক', part: 'other', note: '' }],
    'a vague part is still worth recording');
});

test('fragments without a letter are dropped, and the list caps at two', () => {
  assert.deepStrictEqual(lib.normalizeFragments([{ part: 'end' }, null]), []);
  assert.strictEqual(lib.normalizeFragments([
    { letter: 'ক' }, { letter: 'খ' }, { letter: 'গ' },
  ]).length, 2, 'a combination has two sides');
});

/*
 * The filename says what each side of the combination actually is, so a folder
 * listing answers "is this a whole letter or part of one" without opening
 * anything or joining back to the sheet.
 */
test('the combination filename spells out each side', () => {
  assert.strictEqual(
    lib.variantFileBase('আ|ী', ['আ', 'ী'], [{ letter: 'আ', part: 'beginning' }]),
    'আ_ী_beg_full');
  assert.strictEqual(
    lib.variantFileBase('ক|খ', ['ক', 'খ'], []),
    'ক_খ_full_full', 'no fragments means both sides are whole');
  assert.strictEqual(
    lib.variantFileBase('ক|খ', ['ক', 'খ'],
      [{ letter: 'ক', part: 'middle' }, { letter: 'খ', part: 'end' }]),
    'ক_খ_mid_end', 'both sides can be parts');
  assert.strictEqual(
    lib.variantFileBase('ক|খ', ['ক', 'খ'], [{ letter: 'খ', part: 'other' }]),
    'ক_খ_full_oth', 'other abbreviates too');
});

test('the filename follows the pair\'s letter order, not the fragment list order', () => {
  // Fragments given b-first must still produce a-first in the name.
  assert.strictEqual(
    lib.variantFileBase('ক|খ', ['ক', 'খ'],
      [{ letter: 'খ', part: 'end' }, { letter: 'ক', part: 'beginning' }]),
    'ক_খ_beg_end');
});

test('a letter paired with itself gets a part per side', () => {
  assert.strictEqual(
    lib.variantFileBase('ক|ক', ['ক', 'ক'],
      [{ letter: 'ক', part: 'middle' }, { letter: 'ক', part: 'end' }]),
    'ক_ক_mid_end');
});

test('saving a fragment names its file after the parts', async () => {
  const root = tmpLib();
  const out = await lib.addVariant({
    key: 'আ|ী', letters: ['আ', 'ী'],
    variant: { svg: WORD_A, fragments: [{ letter: 'আ', part: 'beginning', note: '' }] },
  });
  assert.ok(fs.existsSync(path.join(root, 'combinations', 'আ_ী_beg_full.1.svg')),
    'written under the part-aware name');

  await sheets.writeSheets();
  const row = (await sheets.readSheet('combinations')).trim().split('\r\n')[1].split(',');
  assert.strictEqual(row[sheets.COMBINATION_HEADERS.indexOf('svg_file')], 'আ_ী_beg_full.1.svg',
    'and the sheet names the same file');
});

test('deleting a fragment version deletes the part-named file', async () => {
  const root = tmpLib();
  const out = await lib.addVariant({
    key: 'আ|ী', letters: ['আ', 'ী'],
    variant: { svg: WORD_A, fragments: [{ letter: 'আ', part: 'beginning' }] },
  });
  const file = path.join(root, 'combinations', 'আ_ী_beg_full.1.svg');
  assert.ok(fs.existsSync(file));
  await lib.removeVariant('আ|ী', out.variant.id);
  assert.ok(!fs.existsSync(file), 'no orphan left under the part-aware name');
});

/*
 * The real failure this covers: `letters` is the order the two letters were typed
 * in, and it has changed over this library's life. A variant's loose SVG could
 * therefore be sitting under the REVERSE of today's order — and because
 * staleSvgNames only listed naming schemes, reindex wrote the correct name and left
 * the old one behind. Result on the real dataset: 10 sheet rows naming a file that
 * wasn't on disk, plus 10 byte-identical orphans under the swapped name.
 */
test('reindex clears a loose svg left under the reversed letter order', async () => {
  const root = tmpLib();
  const out = await lib.addVariant({
    key: 'অ|র', letters: ['অ', 'র'],
    variant: { svg: WORD_A, fragments: [{ letter: 'র', part: 'beginning' }] },
  });
  const dir = path.join(root, 'combinations');
  const current = lib.variantSvgName('অ|র', out.variant.seq, ['অ', 'র'], out.variant.fragments);
  assert.strictEqual(current, 'অ_র_full_beg.1.svg');

  // Plant the file the older letter order would have written, as if the pair had
  // once been stored as র↔অ.
  const swapped = path.join(dir, 'র_অ_beg_full.1.svg');
  fs.writeFileSync(swapped, WORD_A, 'utf8');
  assert.strictEqual(fs.readdirSync(dir).length, 2, 'both names present');

  await lib.reindex(root);

  assert.ok(fs.existsSync(path.join(dir, current)), 'the current name survives');
  assert.ok(!fs.existsSync(swapped), 'the swapped-order copy is cleaned up');
  assert.strictEqual(fs.readdirSync(dir).length, 1, 'no orphan left behind');
});

test('reindex clears the interleaved scheme under the reversed order too', async () => {
  const root = tmpLib();
  const out = await lib.addVariant({
    key: 'অ|র', letters: ['অ', 'র'],
    variant: { svg: WORD_A, fragments: [{ letter: 'র', part: 'beginning' }] },
  });
  const dir = path.join(root, 'combinations');
  // `<b>_<partB>_<a>_<partA>` — the interleaved scheme, letters swapped.
  fs.writeFileSync(path.join(dir, 'র_beg_অ_full.1.svg'), WORD_A, 'utf8');
  await lib.reindex(root);
  assert.deepStrictEqual(fs.readdirSync(dir),
    [lib.variantSvgName('অ|র', out.variant.seq, ['অ', 'র'], out.variant.fragments)]);
});

/*
 * A letter paired with itself reverses to the same string. Nothing must delete the
 * file it just wrote.
 */
test('a self-paired letter is not deleted by its own reversed name', async () => {
  const root = tmpLib();
  const out = await lib.addVariant({
    key: 'ক|ক', letters: ['ক', 'ক'], variant: { svg: WORD_A },
  });
  const name = lib.variantSvgName('ক|ক', out.variant.seq, ['ক', 'ক'], out.variant.fragments);
  await lib.reindex(root);
  assert.ok(fs.existsSync(path.join(root, 'combinations', name)),
    'the reversed name IS the current name here — it must survive');
});

/*
 * The swapped name can only ever be a stale copy of the same variant: the key is
 * sorted, so one key has one pairing file and one letters order, and seq is unique
 * within it. This pins that reasoning down — a second version's live file must not
 * be collateral damage.
 */
test('cleaning a swapped name does not touch another version of the same pair', async () => {
  const root = tmpLib();
  const v1 = await lib.addVariant({ key: 'অ|র', letters: ['অ', 'র'], variant: { svg: WORD_A } });
  const v2 = await lib.addVariant({ key: 'অ|র', letters: ['অ', 'র'], variant: { svg: WORD_B } });
  const dir = path.join(root, 'combinations');
  fs.writeFileSync(path.join(dir, 'র_অ_full_full.1.svg'), WORD_A, 'utf8');   // stale, v1

  await lib.reindex(root);

  const names = fs.readdirSync(dir).sort();
  assert.deepStrictEqual(names, [
    lib.variantSvgName('অ|র', v1.variant.seq, ['অ', 'র'], []),
    lib.variantSvgName('অ|র', v2.variant.seq, ['অ', 'র'], []),
  ].sort(), 'both live versions kept, only the stale copy gone');
});

test('reindex renames from the pre-part naming', async () => {
  const root = tmpLib();
  fs.mkdirSync(path.join(root, 'pairings'), { recursive: true });
  fs.mkdirSync(path.join(root, 'combinations'), { recursive: true });
  // What the previous scheme wrote: key only, no parts.
  fs.writeFileSync(path.join(root, 'pairings', 'আ_ী.json'), JSON.stringify({
    key: 'আ|ী', letters: ['আ', 'ী'],
    variants: [{
      id: 'aaa', hash: 'aaa', seq: 1, svg: WORD_A,
      fragments: [{ letter: 'আ', part: 'beginning', note: '' }], granularity: 'fragment',
    }],
  }), 'utf8');
  const oldSvg = path.join(root, 'combinations', 'আ_ী.1.svg');
  fs.writeFileSync(oldSvg, WORD_A, 'utf8');

  const out = await lib.reindex();
  assert.ok(fs.existsSync(path.join(root, 'combinations', 'আ_ী_beg_full.1.svg')), 'renamed');
  assert.ok(!fs.existsSync(oldSvg), 'old name cleared');
  assert.ok(out.renamedSvgs >= 1);

  // And again changes nothing.
  const second = await lib.reindex();
  assert.strictEqual(second.renamedSvgs, 0);
});

test('the combinations sheet reports each fragment against its own letter', async () => {
  tmpLib();
  await lib.addVariant({
    key: 'ক|খ', letters: ['ক', 'খ'],
    variant: { svg: WORD_A, fragments: [
      { letter: 'খ', part: 'end', note: 'tail' },     // letter_b, listed first
      { letter: 'ক', part: 'beginning', note: '' },   // letter_a
    ] },
  });
  await sheets.writeSheets();
  const row = (await sheets.readSheet('combinations')).trim().split('\r\n')[1].split(',');
  const col = (name) => row[sheets.COMBINATION_HEADERS.indexOf(name)];

  assert.strictEqual(col('granularity'), 'fragment');
  // Matched by letter, so the columns line up with letter_a/letter_b regardless
  // of the order the fragments were given in.
  assert.strictEqual(col('letter_a'), 'ক');
  assert.strictEqual(col('fragment_a_part'), 'beginning');
  assert.strictEqual(col('fragment_a_note'), '');
  assert.strictEqual(col('letter_b'), 'খ');
  assert.strictEqual(col('fragment_b_part'), 'end');
  assert.strictEqual(col('fragment_b_note'), 'tail');
});

test('a whole-letter row leaves the fragment columns empty', async () => {
  tmpLib();
  await lib.addVariant({ key: 'ক|খ', letters: ['ক', 'খ'], variant: { svg: WORD_A } });
  await sheets.writeSheets();
  const row = (await sheets.readSheet('combinations')).trim().split('\r\n')[1].split(',');
  for (const name of ['fragment_a_part', 'fragment_a_note', 'fragment_b_part', 'fragment_b_note']) {
    assert.strictEqual(row[sheets.COMBINATION_HEADERS.indexOf(name)], '', `${name} empty`);
  }
});

test('a note containing a comma survives the sheet', async () => {
  tmpLib();
  await lib.addVariant({
    key: 'ক|খ', letters: ['ক', 'খ'],
    variant: { svg: WORD_A, fragments: [{ letter: 'ক', part: 'other', note: 'top, not the stem' }] },
  });
  await sheets.writeSheets();
  const line = (await sheets.readSheet('combinations')).trim().split('\r\n')[1];
  assert.ok(line.includes('"top, not the stem"'), `quoted in: ${line}`);
});

test('a letter paired with itself still records its fragment', async () => {
  tmpLib();
  // ক↔ক is a real design; both slots name the same letter, so either is true.
  await lib.addVariant({
    key: 'ক|ক', letters: ['ক', 'ক'],
    variant: { svg: WORD_A, fragments: [{ letter: 'ক', part: 'end', note: 'lower half' }] },
  });
  await sheets.writeSheets();
  const row = (await sheets.readSheet('combinations')).trim().split('\r\n')[1].split(',');
  assert.strictEqual(row[sheets.COMBINATION_HEADERS.indexOf('fragment_a_part')], 'end');
});

/*
 * The kind is a property of the COMBINATION, not a snapshot taken when the chip
 * was staged. Marking a combination as a fragment after the word was saved is
 * normal — and the stored copy would still say "letter", which is exactly what
 * went wrong across the first fourteen real words.
 */
/*
 * A combination saved as ক↔রু can be used the other way round in a word. The FILE
 * keeps the order it was saved in; the word's row lists it in the word's own
 * reading order. The two disagreeing is the correct outcome, not a bug.
 */
test('a word lists a flipped combination in its own reading order', async () => {
  tmpLib();
  const v = await lib.addVariant({
    key: 'ক|রু', letters: ['ক', 'রু'],
    variant: { svg: WORD_A, fragments: [{ letter: 'ক', part: 'beginning', note: '' }] },
  });
  await words.saveWord({
    word_1: 'এক', font: 'strokes', svg: WORD_A,
    // Used flipped: this word reads রু then ক.
    combinations: [{ key: 'ক|রু', variantId: v.variant.id, letters: ['রু', 'ক'] }],
  });

  await sheets.writeSheets();
  const row = (await sheets.readSheet('words')).trim().split('\r\n')[1].split(',');
  const col = (name) => row[sheets.WORD_HEADERS.indexOf(name)];

  assert.strictEqual(col('combinations'), 'রু_ক_full_beg',
    'the word\'s order, with each part following its own letter');
  assert.strictEqual(col('combination_files'), 'combinations/ক_রু_beg_full.1.svg',
    'the file keeps the order it was saved in');
});

test('used the same way round, the label and the file agree', async () => {
  tmpLib();
  const v = await lib.addVariant({
    key: 'ক|রু', letters: ['ক', 'রু'],
    variant: { svg: WORD_A, fragments: [{ letter: 'ক', part: 'beginning' }] },
  });
  await words.saveWord({
    word_1: 'এক', font: 'strokes', svg: WORD_A,
    combinations: [{ key: 'ক|রু', variantId: v.variant.id, letters: ['ক', 'রু'] }],
  });

  await sheets.writeSheets();
  const row = (await sheets.readSheet('words')).trim().split('\r\n')[1].split(',');
  assert.strictEqual(row[sheets.WORD_HEADERS.indexOf('combinations')], 'ক_রু_beg_full');
  assert.ok(row[sheets.WORD_HEADERS.indexOf('combination_files')].endsWith('ক_রু_beg_full.1.svg'));
});

test('a record saved before order was tracked falls back to the pairing order', async () => {
  tmpLib();
  const v = await lib.addVariant({
    key: 'ক|রু', letters: ['ক', 'রু'], variant: { svg: WORD_A },
  });
  await words.saveWord({
    word_1: 'এক', font: 'strokes', svg: WORD_A,
    combinations: [{ key: 'ক|রু', variantId: v.variant.id }],   // no letters
  });

  await sheets.writeSheets();
  const row = (await sheets.readSheet('words')).trim().split('\r\n')[1].split(',');
  assert.strictEqual(row[sheets.WORD_HEADERS.indexOf('combinations')], 'ক_রু_full_full',
    'the pairing\'s own order, rather than inventing one');
});

test('a word row reads the kind from the combination, not a stale copy', async () => {
  tmpLib();
  const v = await lib.addVariant({
    key: 'ক|খ', letters: ['ক', 'খ'], variant: { svg: WORD_A },   // whole letter
  });
  // Staged while it was still a whole letter.
  await words.saveWord({
    word_1: 'এক', font: 'strokes', svg: WORD_A,
    combinations: [{ key: 'ক|খ', variantId: v.variant.id, granularity: 'letter' }],
  });

  // Now the combination is re-saved as a fragment, under the same variant id.
  const pairing = await lib.loadPairing('ক|খ');
  pairing.variants[0].fragments = [{ letter: 'ক', part: 'beginning', note: '' }];
  pairing.variants[0].granularity = 'fragment';
  fs.writeFileSync(
    path.join(process.env.AMBIGRAM_LIB, 'pairings', 'ক_খ.json'),
    JSON.stringify(pairing, null, 2), 'utf8');
  await lib.reindex();

  await sheets.writeSheets();
  const row = (await sheets.readSheet('words')).trim().split('\r\n')[1].split(',');
  const col = (name) => row[sheets.WORD_HEADERS.indexOf(name)];
  assert.strictEqual(col('combination_kinds'), 'fragment', 'live, not the stored copy');
  assert.strictEqual(col('fragment_count'), '1', 'and the count follows');
});

test('reindex refreshes the stored kind too, so the panel count agrees', async () => {
  tmpLib();
  const v = await lib.addVariant({
    key: 'ক|খ', letters: ['ক', 'খ'],
    variant: { svg: WORD_A, fragments: [{ letter: 'ক', part: 'end' }] },
  });
  // Deliberately stored stale, as the pre-fix code would have.
  await words.saveWord({
    word_1: 'এক', font: 'strokes', svg: WORD_A,
    combinations: [{ key: 'ক|খ', variantId: v.variant.id, granularity: 'letter' }],
  });

  const out = await words.reindexWords();
  assert.strictEqual(out.kindsFixed, 1);
  const listed = (await words.listWords())[0];
  assert.strictEqual(listed.fragment_count, 1, 'the panel tile now says 1f');
});

test('a word row says which of its combinations were fragments', async () => {
  tmpLib();
  const frag = await lib.addVariant({
    key: 'ক|খ', letters: ['ক', 'খ'],
    variant: { svg: WORD_A, fragments: [{ letter: 'ক', part: 'beginning' }] },
  });
  const whole = await lib.addVariant({
    key: 'গ|ঘ', letters: ['গ', 'ঘ'], variant: { svg: WORD_B },
  });
  await words.saveWord({
    word_1: 'এক', font: 'strokes', svg: WORD_A,
    combinations: [
      { key: 'ক|খ', variantId: frag.variant.id, granularity: 'fragment' },
      { key: 'গ|ঘ', variantId: whole.variant.id, granularity: 'letter' },
    ],
  });

  await sheets.writeSheets();
  const row = (await sheets.readSheet('words')).trim().split('\r\n')[1].split(',');
  const col = (name) => row[sheets.WORD_HEADERS.indexOf(name)];
  assert.strictEqual(col('combination_kinds'), 'fragment;letter', 'same order as combinations');
  assert.strictEqual(col('fragment_count'), '1', 'filterable without parsing a joined cell');
});

// ---------------------------------------------------------------- combinations

test('saving a combination writes a loose svg the sheet can name', async () => {
  const root = tmpLib();
  const out = await lib.addVariant({
    key: 'ক|খ', letters: ['ক', 'খ'], variant: { svg: WORD_A },
  });
  const name = lib.variantSvgName('ক|খ', out.variant.seq, ['ক','খ'], out.variant.fragments);
  const file = path.join(root, 'combinations', name);
  assert.ok(fs.existsSync(file), 'loose svg written next to the pairing json');
  assert.strictEqual(fs.readFileSync(file, 'utf8'), WORD_A);

  await sheets.writeSheets();
  const rows = (await sheets.readSheet('combinations')).trim().split('\r\n');
  const idx = sheets.COMBINATION_HEADERS.indexOf('svg_file');
  assert.strictEqual(rows[1].split(',')[idx], name, 'the sheet names that exact file');
});

test('deleting a combination deletes its loose svg', async () => {
  const root = tmpLib();
  const out = await lib.addVariant({
    key: 'ক|খ', letters: ['ক', 'খ'], variant: { svg: WORD_A },
  });
  const file = path.join(root, 'combinations', lib.variantSvgName('ক|খ', out.variant.seq, ['ক','খ'], out.variant.fragments));
  assert.ok(fs.existsSync(file));
  await lib.removeVariant('ক|খ', out.variant.id);
  assert.ok(!fs.existsSync(file), 'no orphan svg left behind');
});

test('reindex backfills loose svgs for a library saved before they existed', async () => {
  const root = tmpLib();
  const out = await lib.addVariant({
    key: 'ক|খ', letters: ['ক', 'খ'], variant: { svg: WORD_A },
  });
  const file = path.join(root, 'combinations', lib.variantSvgName('ক|খ', out.variant.seq, ['ক','খ'], out.variant.fragments));
  fs.unlinkSync(file);
  await lib.reindex();
  assert.ok(fs.existsSync(file), 'reindex put it back');
});

test('the combinations sheet has one row per saved variant', async () => {
  tmpLib();
  await lib.addVariant({
    key: 'ক|খ', letters: ['ক', 'খ'],
    variant: { svg: WORD_A, label: 'v1', source_word: 'এক' },
  });
  await lib.addVariant({
    key: 'ক|খ', letters: ['ক', 'খ'],
    variant: { svg: WORD_B, label: 'v2' },
  });
  await lib.addVariant({
    key: 'গ|ঘ', letters: ['গ', 'ঘ'], variant: { svg: WORD_A },
  });

  const out = await sheets.writeSheets();
  assert.strictEqual(out.combinations.rows, 3, 'two variants of one pair + one of another');
  assert.strictEqual(out.combinations.pairs, 2);

  const lines = (await sheets.readSheet('combinations')).trim().split('\r\n');
  assert.strictEqual(lines[0].replace('﻿', ''), sheets.COMBINATION_HEADERS.join(','));
  assert.strictEqual(lines.length, 4);
  assert.ok(lines[1].indexOf('ক|খ') === 0, 'rows are grouped by key, sorted');

  // svg_chars lets a glance at the sheet catch an empty or truncated export.
  const chars = lines[1].split(',')[sheets.COMBINATION_HEADERS.indexOf('svg_chars')];
  assert.strictEqual(chars, String(WORD_A.length));
});

/*
 * A single pair legitimately has several renderings — different fonts or styles
 * — so the sheet needs to say which is which, the same reason it already carries
 * `label`. font is a plain column, not joined into another one, so it can be
 * filtered or grouped on directly.
 */
test('the combinations sheet has a font column', async () => {
  tmpLib();
  await lib.addVariant({
    key: 'ক|খ', letters: ['ক', 'খ'], variant: { svg: WORD_A, font: 'strokes' },
  });
  await lib.addVariant({
    key: 'ক|খ', letters: ['ক', 'খ'], variant: { svg: WORD_B, font: 'brush' },
  });
  await sheets.writeSheets();
  const lines = (await sheets.readSheet('combinations')).trim().split('\r\n');
  const col = sheets.COMBINATION_HEADERS.indexOf('font');
  assert.ok(col >= 0, 'font is a real header');
  assert.strictEqual(lines[1].split(',')[col], 'strokes');
  assert.strictEqual(lines[2].split(',')[col], 'brush');
});

test('a combination with no font leaves that column blank, not literally "undefined"', async () => {
  tmpLib();
  await lib.addVariant({ key: 'ক|খ', letters: ['ক', 'খ'], variant: { svg: WORD_A } });
  await sheets.writeSheets();
  const line = (await sheets.readSheet('combinations')).trim().split('\r\n')[1];
  assert.strictEqual(line.split(',')[sheets.COMBINATION_HEADERS.indexOf('font')], '');
});

// The migration path for a library whose combinations all predate the column.
test('the sheet picks up a backfilled font', async () => {
  const root = tmpLib();
  await lib.addVariant({ key: 'ক|খ', letters: ['ক', 'খ'], variant: { svg: WORD_A } });
  await lib.addVariant({ key: 'গ|ঘ', letters: ['গ', 'ঘ'], variant: { svg: WORD_B } });
  await lib.reindex(root, { defaultFont: 'strokes' });
  await sheets.writeSheets(root);

  const col = sheets.COMBINATION_HEADERS.indexOf('font');
  const rows = (await sheets.readSheet('combinations')).trim().split('\r\n').slice(1);
  assert.strictEqual(rows.length, 2);
  for (const r of rows) assert.strictEqual(r.split(',')[col], 'strokes');
});

test('the combinations sheet is an inventory, with no word column', async () => {
  tmpLib();
  await lib.addVariant({
    key: 'ক|খ', letters: ['ক', 'খ'], variant: { svg: WORD_A, source_word: 'এক' },
  });
  await sheets.writeSheets();

  assert.ok(sheets.COMBINATION_HEADERS.indexOf('source_word') < 0, 'no source_word column');
  assert.ok(sheets.COMBINATION_HEADERS.indexOf('word_ids') < 0, 'no word_ids column');

  // The word is still RECORDED on the combination — it drives the word sheet's
  // linkage — it just isn't presented here.
  const stored = await lib.loadPairing('ক|খ');
  assert.strictEqual(stored.variants[0].source_word, 'এক');
});

/*
 * The relationship, presented from the word's side, straight from what was
 * staged in the panel.
 */
test('a word row lists its staged combinations, with links', async () => {
  tmpLib();
  const a = await lib.addVariant({
    key: 'ক|খ', letters: ['ক', 'খ'], variant: { svg: WORD_A },
  });
  const b = await lib.addVariant({
    key: 'গ|ঘ', letters: ['গ', 'ঘ'], variant: { svg: WORD_B },
  });
  // A third combination exists in the library but was NOT staged for this word.
  await lib.addVariant({ key: 'চ|ছ', letters: ['চ', 'ছ'], variant: { svg: WORD_A } });

  await words.saveWord({
    word_1: 'এক', font: 'strokes', svg: WORD_A,
    combinations: [
      { key: 'ক|খ', variantId: a.variant.id },
      { key: 'গ|ঘ', variantId: b.variant.id },
    ],
  });

  await sheets.writeSheets();
  const row = (await sheets.readSheet('words')).trim().split('\r\n')[1].split(',');
  const col = (name) => row[sheets.WORD_HEADERS.indexOf(name)];

  assert.strictEqual(col('combination_count'), '2', 'only what was staged');
  assert.strictEqual(col('combinations'), 'ক_খ_full_full;গ_ঘ_full_full', 'not the unstaged চ|ছ');
  assert.strictEqual(col('combination_files'),
    `combinations/${lib.variantSvgName('ক|খ', a.variant.seq, ['ক','খ'], a.variant.fragments)};` +
    `combinations/${lib.variantSvgName('গ|ঘ', b.variant.seq, ['গ','ঘ'], b.variant.fragments)}`,
    'one link per key, same order, relative to the library root');

  // The link resolves to a file that is actually on disk.
  const first = col('combination_files').split(';')[0];
  assert.ok(fs.existsSync(path.join(process.env.AMBIGRAM_LIB, first)),
    `${first} should exist`);
});

test('a word saved with nothing staged reads zero, not wrong', async () => {
  tmpLib();
  await lib.addVariant({ key: 'ক|খ', letters: ['ক', 'খ'], variant: { svg: WORD_A } });
  await words.saveWord({ word_1: 'এক', font: 'strokes', svg: WORD_A });   // nothing staged

  await sheets.writeSheets();
  const row = (await sheets.readSheet('words')).trim().split('\r\n')[1].split(',');
  assert.strictEqual(row[sheets.WORD_HEADERS.indexOf('combination_count')], '0');
  assert.strictEqual(row[sheets.WORD_HEADERS.indexOf('combinations')], '');
  assert.strictEqual(row[sheets.WORD_HEADERS.indexOf('combination_files')], '');
});

/*
 * Two designs of one word can legitimately use different combinations, so each
 * row carries its own list rather than sharing one derived from the word text.
 */
test('two designs of one word keep separate combination lists', async () => {
  tmpLib();
  await words.saveWord({
    word_1: 'এক', font: 'strokes', svg: WORD_A, combinations: [{ key: 'ক|খ', variantId: 'v1' }],
  });
  await words.saveWord({
    word_1: 'এক', font: 'strokes', svg: WORD_B, combinations: [{ key: 'গ|ঘ', variantId: 'v2' }],
  });

  await sheets.writeSheets();
  const rows = (await sheets.readSheet('words')).trim().split('\r\n').slice(1);
  const idx = sheets.WORD_HEADERS.indexOf('combinations');
  assert.strictEqual(rows.length, 2);
  assert.strictEqual(rows[0].split(',')[idx], 'ক_খ_full_full');
  assert.strictEqual(rows[1].split(',')[idx], 'গ_ঘ_full_full');
});

test('a sheet that was never generated is built on demand', async () => {
  const root = tmpLib();
  await words.saveWord({ word_1: 'কক', font: 'strokes', svg: WORD_A });
  assert.ok(!fs.existsSync(path.join(root, 'sheets', 'words.csv')), 'not written yet');
  const csv = await sheets.readSheet('words');
  assert.ok(csv.indexOf('কক') > 0);
  assert.ok(fs.existsSync(path.join(root, 'sheets', 'words.csv')), 'written by the read');
});

test('an unknown sheet name is refused', async () => {
  tmpLib();
  await assert.rejects(() => sheets.readSheet('everything'), /unknown sheet/);
});

test('empty sheets still have their headers', async () => {
  tmpLib();
  await sheets.writeSheets();
  const csv = await sheets.readSheet('words');
  assert.strictEqual(csv.replace('﻿', '').trim(), sheets.WORD_HEADERS.join(','));
});

// A thumb is what the panel draws; regenerating must not depend on the PNG.
test('the panel thumb comes from the svg, not the image', async () => {
  tmpLib();
  const out = await words.saveWord({ word_1: 'কক', font: 'strokes', svg: WORD_A });
  assert.strictEqual(out.entry.thumb, renderThumb(WORD_A));
});
