// Finished-ambigram store — the "words" half of the dataset.
//
// The pairing library (lib.js) holds the raw material: letter combinations and
// their geometry. This holds the OUTPUT: a completed ambigram word, as it was
// drawn, with the combinations it was built from recorded alongside it.
//
// Layout:
//   <LIB>/words/index.json         fast listing for the panel (no svg/png payloads)
//   <LIB>/words/প্রকাশ-1.json      metadata: word text, combinations, layer, hash
//   <LIB>/words/প্রকাশ-1.svg       the vector, exactly as Illustrator exported it
//   <LIB>/words/প্রকাশ-1.png       the rendered image
//
// The id IS the filename, and it is the word plus a number: `প্রকাশ-1`. A folder
// of these can be skimmed; a folder of `w0001` cannot. The number distinguishes
// several designs of one word and is never reused, so an old reference to
// প্রকাশ-2 never silently points at different artwork.
//
// (This replaced opaque `w0001` ids. Those were chosen on the theory that Unicode
// filenames break downstream tooling — but Windows, macOS, Linux, Excel and pandas
// all handle UTF-8 paths, and being able to read the folder wins.)
//
// Identical artwork saved twice is a no-op, same as pair variants: the geometry
// fingerprint is the duplicate test, so a re-save after a nudge-free pass does
// not add a second row to the dataset.
//
// A word records the combinations it was built from, as staged in the panel: the
// user clicks "Save & add to word" on a new combination, or + on a stored one,
// and those chips arrive here as `combinations`.
//
// It is an explicit list on purpose. The alternative — scanning the layer for
// amb_<a>_<b> group names — only finds anything when every pair was placed from
// the library and finds nothing for a word drawn by hand, so the column would be
// empty or partial most of the time. Clicks are data; group names are a guess.
//
// Stored per VARIANT, because the dataset links to a specific
// combinations/<key>.<variant>.svg and a pair can hold several renderings.

import fs from 'fs/promises';
import path from 'path';
import { libRoot, fileBase, loadIndex } from './lib.js';
import { geometryFingerprint } from './fingerprint.js';
import { renderThumb } from './thumb.js';

export function wordsDir(root = libRoot()) { return path.join(root, 'words'); }
function wordsIndexPath(root = libRoot()) { return path.join(wordsDir(root), 'index.json'); }
function wordFile(id, ext, root = libRoot()) { return path.join(wordsDir(root), `${id}.${ext}`); }

const today = () => new Date().toISOString().slice(0, 10);

export async function ensureWords(root = libRoot()) {
  await fs.mkdir(wordsDir(root), { recursive: true });
  try { await fs.access(wordsIndexPath(root)); }
  catch { await fs.writeFile(wordsIndexPath(root), '{}\n', 'utf8'); }
  return wordsDir(root);
}

// ---------------------------------------------------------------- shapes

/*
 * The staged combinations, as { key, variant_id, svg_file }.
 *
 * Accepts variantId or variant_id, since the panel sends the former and stored
 * records hold the latter. Entries without both a key and a variant are dropped
 * rather than stored half-formed — a row that names no file is worse than a
 * shorter list. The same variant twice collapses to one; two different variants
 * of the same pair are both kept, since using two renderings is legitimate.
 *
 * `granularity` rides along from the staged chip so a word's row can say which of
 * its combinations were fragments without joining back to combinations.csv.
 *
 * `letters` is the order THIS WORD reads them in, which is not always the order
 * the combination was saved in: a stored ক↔রু can be used flipped, as রু then ক.
 * The file keeps its own name; this is what lets the word's row list its
 * combinations in the word's own chronology.
 *
 * The combination's FILENAME is deliberately not stored here. It is derived from
 * the variant's version number, which lives on the pairing — so the sheet resolves
 * it at write time and a renumbered or deleted version can never leave a stale
 * path frozen into a word record.
 */
export function normalizeCombinations(list) {
  const out = [];
  const seen = new Set();
  for (const c of list || []) {
    if (!c) continue;
    const key = c.key;
    const variantId = c.variant_id || c.variantId;
    if (!key || !variantId) continue;
    const dedupe = `${key} ${variantId}`;
    if (seen.has(dedupe)) continue;
    seen.add(dedupe);
    const used = Array.isArray(c.letters) && c.letters.length === 2
      ? [String(c.letters[0]), String(c.letters[1])] : null;
    out.push({
      key,
      variant_id: variantId,
      granularity: c.granularity === 'fragment' ? 'fragment' : 'letter',
      // Null for records saved before order was tracked; the sheet then falls
      // back to the pairing's own order rather than inventing one.
      letters: used,
    });
  }
  return out;
}

/*
 * Two kinds of piece, told apart by what the flipped reading says:
 *
 *   ambigram      flipped, it reads the SAME word          word_2 === word_1
 *   symbiotogram  flipped, it reads a DIFFERENT word       word_2 !== word_1
 *
 * DERIVED, never accepted from the caller — exactly like `granularity` on a
 * combination. The type and the two words cannot then contradict each other.
 */
export function ambigramType(word1, word2) {
  return word2 && word2 !== word1 ? 'symbiotogram' : 'ambigram';
}

export function normalizeWord(w) {
  // word/reads_as are the pre-2026-07-31 field names; still read so an existing
  // record migrates without a separate conversion pass.
  const word1 = (w.word_1 || w.word || '').trim();
  const word2 = (w.word_2 || w.reads_as || '').trim() || word1;

  return {
    id: w.id,
    ambigram_type: ambigramType(word1, word2),
    word_1: word1,                     // as it reads upright
    word_2: word2,                     // as it reads flipped; same as word_1 for an ambigram
    font: (w.font || '').trim(),
    transform: w.transform || { type: 'rotate', deg: 180, center: [0, 0] },
    combinations: normalizeCombinations(w.combinations),
    layer: w.layer || '',
    hash: w.hash || null,
    svg_file: w.svg_file || '',
    png_file: w.png_file || '',
    thumb: w.thumb || '',
    note: w.note || '',
    created: w.created || today(),
    approved: w.approved ?? true,
  };
}

// Index row: everything the panel needs to draw a tile, no file payloads.
function indexRow(entry) {
  return {
    id: entry.id,
    ambigram_type: entry.ambigram_type,
    word_1: entry.word_1,
    word_2: entry.word_2,
    font: entry.font,
    // Keys only — enough for the panel tile's tooltip, without the file paths.
    combinations: entry.combinations.map((c) => c.key),
    combination_count: entry.combinations.length,
    fragment_count: entry.combinations.filter((c) => c.granularity === 'fragment').length,
    thumb: entry.thumb,
    has_png: !!entry.png_file,
    created: entry.created,
  };
}

// ---------------------------------------------------------------- read

export async function loadWordsIndex(root = libRoot()) {
  try { return JSON.parse(await fs.readFile(wordsIndexPath(root), 'utf8')); }
  catch { return {}; }
}

export async function loadWord(id, root = libRoot()) {
  const meta = JSON.parse(await fs.readFile(wordFile(id, 'json', root), 'utf8'));
  const entry = normalizeWord(meta);
  let svg = '';
  try { svg = await fs.readFile(wordFile(id, 'svg', root), 'utf8'); } catch { /* metadata only */ }
  return { ...entry, svg };
}

export async function readWordPng(id, root = libRoot()) {
  return fs.readFile(wordFile(id, 'png', root));
}

// ---------------------------------------------------------------- write

/*
 * The id, which is also the filename. It says what the piece is at a glance:
 *
 *   amb_<word_1>_<font>              an ambigram
 *   sym_<word_1>_<word_2>_<font>     a symbiotogram
 *
 * The prefix is worth the four characters: it sorts the two kinds apart in the
 * folder, and a symbiotogram's two words can't be mistaken for one hyphenated one.
 */
export function wordIdBase(entry) {
  const parts = entry.ambigram_type === 'symbiotogram'
    ? ['sym', entry.word_1, entry.word_2, entry.font]
    : ['amb', entry.word_1, entry.font];
  return parts.filter(Boolean).map((p) => fileBase(p)).join('_');
}

// Does this id belong to that base — either the bare base or a numbered design of
// it? Used to tell "the name is already right" from "the name has to move".
export function idMatchesBase(id, base) {
  const esc = base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return id === base || new RegExp(`^${esc}-\\d+$`).test(id);
}

/*
 * The same word in the same font, drawn twice, would collide — so a second design
 * gets `-2`, a third `-3`. max+1 over what is already there, so a number is never
 * handed out twice after a deletion.
 *
 * The plain base carries no number, which keeps the common case clean:
 * `sym_আমার_পৃথিবী_strokes`, not `…_strokes-1`.
 */
export async function nextWordId(entry, root = libRoot()) {
  const base = wordIdBase(entry);
  let files = [];
  try { files = await fs.readdir(wordsDir(root)); } catch { /* first save */ }

  const esc = base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const taken = new RegExp(`^${esc}\\.json$`);
  const numbered = new RegExp(`^${esc}-(\\d+)\\.json$`);

  let max = 0, baseTaken = false;
  for (const f of files) {
    if (taken.test(f)) baseTaken = true;
    const m = f.match(numbered);
    if (m) max = Math.max(max, parseInt(m[1], 10));
  }
  if (!baseTaken && max === 0) return base;
  return `${base}-${Math.max(max, 1) + 1}`;
}

/*
 * Save a finished ambigram.
 *
 * `png` is a base64 string (with or without a data: prefix) because that is the
 * only channel out of Illustrator: the panel gets it back through evalScript,
 * which returns strings. Decoding here keeps a real .png on disk for the dataset
 * rather than a base64 blob buried in JSON.
 *
 * Returns { entry, duplicate }. On a duplicate nothing is written and `entry` is
 * the row already on disk.
 */
export async function saveWord(input, root = libRoot()) {
  await ensureWords(root);

  const svg = input.svg || '';
  const draft = normalizeWord(input);
  if (!draft.word_1) throw new Error('need the word text');
  if (!svg) throw new Error('need svg');
  // The font is part of the filename, so a blank one would leave a name with a
  // dangling separator. Refused here rather than silently filled in, because a
  // placeholder font in a dataset outlives the intention to correct it.
  if (!draft.font) throw new Error('need the font name');

  const hash = geometryFingerprint(svg) || null;
  if (hash) {
    const index = await loadWordsIndex(root);
    for (const id of Object.keys(index)) {
      try {
        const existing = JSON.parse(await fs.readFile(wordFile(id, 'json', root), 'utf8'));
        if (existing.hash && existing.hash === hash) {
          return { entry: normalizeWord(existing), duplicate: true };
        }
      } catch { /* unreadable row: treat as absent */ }
    }
  }

  const id = await nextWordId(draft, root);
  const png = decodePng(input.png);

  const entry = normalizeWord({
    ...input,
    id,
    hash,
    svg_file: `${id}.svg`,
    png_file: png ? `${id}.png` : '',
    thumb: input.thumb || renderThumb(svg),
  });

  await fs.writeFile(wordFile(id, 'svg', root), svg, 'utf8');
  if (png) await fs.writeFile(wordFile(id, 'png', root), png);
  await fs.writeFile(wordFile(id, 'json', root), JSON.stringify(entry, null, 2), 'utf8');
  await writeIndexRow(entry, root);

  return { entry, duplicate: false };
}

// Accept a bare base64 string or a full data: URI; ignore anything unusable.
function decodePng(png) {
  if (!png || typeof png !== 'string') return null;
  const b64 = png.replace(/^data:[^,]*,/, '').replace(/\s+/g, '');
  if (!b64) return null;
  const buf = Buffer.from(b64, 'base64');
  return buf.length ? buf : null;
}

async function writeIndexRow(entry, root) {
  const index = await loadWordsIndex(root);
  index[entry.id] = indexRow(entry);
  await fs.writeFile(wordsIndexPath(root), JSON.stringify(index, null, 2), 'utf8');
}

/*
 * Correct a word already in the dataset, in place.
 *
 * A dataset gets typos: the wrong word text, a font named two ways, a combination
 * staged that wasn't used. Before this, there was no way to fix one — a re-save
 * from the same artwork fingerprints identical and returns `duplicate`, changing
 * nothing, so the mistake was permanent short of deleting the row and losing its
 * created date and its number.
 *
 * ARTWORK IS NOT TOUCHED. The svg, png, thumbnail and geometry hash are carried
 * across untouched, and `created` with them: this edits the record OF a drawing,
 * not the drawing. A redrawn word is a different design and gets its own row —
 * that is what the `-2` numbering is for.
 *
 * Only these fields may change; anything else in `patch` is ignored, so a caller
 * can hand back a whole record without overwriting its identity:
 *   word_1, word_2, font, combinations, layer, note, approved
 *
 * The id is derived from word_1/word_2/font, so changing any of them RENAMES the
 * files to match. Nothing else is allowed to leave a name disagreeing with its
 * contents — that was the whole point of readable ids.
 */
const EDITABLE = ['word_1', 'word_2', 'font', 'combinations', 'layer', 'note', 'approved'];

export async function updateWord(id, patch, root = libRoot()) {
  await ensureWords(root);
  let raw;
  try { raw = JSON.parse(await fs.readFile(wordFile(id, 'json', root), 'utf8')); }
  catch { return { updated: false }; }

  // Normalising the stored record first drops any legacy field names, so an edit
  // to an old record also finishes migrating it rather than preserving both spellings.
  const current = normalizeWord({ ...raw, id });
  const has = (k) => Object.prototype.hasOwnProperty.call(patch || {}, k);
  const changes = {};
  for (const k of EDITABLE) if (has(k)) changes[k] = patch[k];

  const base = { ...current };
  /*
   * On an AMBIGRAM the stored word_2 is a derived repeat of word_1, not a value of
   * its own. Carrying it across a word_1 correction would declare the record a
   * symbiotogram of its own typo — `amb_প্রকস` corrected to প্রকাশ became
   * `sym_প্রকাশ_প্রকস`. Blanked so normalizeWord re-derives it from the new word_1.
   */
  if (current.word_2 === current.word_1 && !has('word_2')) base.word_2 = '';

  const draft = normalizeWord({ ...base, ...changes });

  // Same two refusals as a fresh save, for the same reason: both are part of the
  // filename, and a blank one leaves a name with a dangling separator.
  if (!draft.word_1) throw new Error('need the word text');
  if (!draft.font) throw new Error('need the font name');

  const wanted = wordIdBase(draft);
  let newId = id;
  if (!idMatchesBase(id, wanted)) {
    newId = await nextWordId(draft, root);
    // Artwork moves BEFORE the metadata is rewritten, so a failure here leaves the
    // old record whole rather than a record naming files that aren't there.
    for (const ext of ['svg', 'png']) {
      try { await fs.rename(wordFile(id, ext, root), wordFile(newId, ext, root)); }
      catch { /* may not exist */ }
    }
  }

  const entry = normalizeWord({
    ...draft,
    id: newId,
    // Keep the blank when there was no file, so a word saved without an image
    // doesn't start claiming one.
    svg_file: current.svg_file ? `${newId}.svg` : '',
    png_file: current.png_file ? `${newId}.png` : '',
  });

  await fs.writeFile(wordFile(newId, 'json', root), JSON.stringify(entry, null, 2), 'utf8');
  if (newId !== id) {
    await fs.unlink(wordFile(id, 'json', root)).catch(() => {});
    const index = await loadWordsIndex(root);
    delete index[id];
    await fs.writeFile(wordsIndexPath(root), JSON.stringify(index, null, 2), 'utf8');
  }
  await writeIndexRow(entry, root);

  return { updated: true, entry, previousId: id, renamed: newId !== id };
}

export async function removeWord(id, root = libRoot()) {
  const index = await loadWordsIndex(root);
  if (!index[id]) {
    try { await fs.access(wordFile(id, 'json', root)); }
    catch { return { removed: false }; }
  }
  for (const ext of ['json', 'svg', 'png']) {
    try { await fs.unlink(wordFile(id, ext, root)); } catch { /* may not exist */ }
  }
  delete index[id];
  await fs.writeFile(wordsIndexPath(root), JSON.stringify(index, null, 2), 'utf8');
  return { removed: true };
}

/*
 * Rebuild words/index.json from the per-word JSON files, and migrate older
 * records: `word`/`reads_as` become `word_1`/`word_2`, the type is derived, and
 * the id/filenames move to `amb_…` / `sym_…`.
 *
 * `defaultFont` fills in a font for records saved before there was such a field.
 * It is an ARGUMENT rather than a constant because it is true of one particular
 * library's history, not of the code — a default baked in here would quietly
 * stamp the wrong font on someone else's un-fonted records.
 *
 * Idempotent: a record whose id already matches what it should be is left alone.
 */
export async function reindexWords(root = libRoot(), { defaultFont = '' } = {}) {
  await ensureWords(root);
  const files = await fs.readdir(wordsDir(root));
  // The pair index says what each combination currently is, which is how a stale
  // stored `granularity` gets corrected below.
  const pairIndex = await loadIndex(root);
  const index = {};
  let words = 0, renamed = 0, fonted = 0, kindsFixed = 0;

  for (const f of files) {
    if (!f.endsWith('.json') || f === 'index.json') continue;
    try {
      const raw = JSON.parse(await fs.readFile(path.join(wordsDir(root), f), 'utf8'));
      let entry = normalizeWord(raw);
      if (!entry.word_1) continue;

      const oldId = entry.id || f.replace(/\.json$/, '');

      if (!entry.font && defaultFont) {
        entry = normalizeWord({ ...raw, font: defaultFont });
        fonted++;
      }

      /*
       * Refresh each combination's kind from the combination itself. The stored
       * value is a copy taken when the chip was staged, and marking a combination
       * as a fragment afterwards leaves it saying "letter" — the sheet resolves
       * this live, and this keeps the panel's own count honest too.
       */
      for (const c of entry.combinations) {
        const p = pairIndex[c.key];
        const v = p && (p.variants || []).find((x) => x.id === c.variant_id);
        if (v && v.granularity && v.granularity !== c.granularity) {
          c.granularity = v.granularity;
          kindsFixed++;
        }
      }

      // Where this record's files SHOULD live. Compared against where they are,
      // so an already-migrated library is untouched and this stays idempotent.
      const alreadyRight = idMatchesBase(oldId, wordIdBase(entry));

      let id = oldId;
      if (!alreadyRight) {
        id = await nextWordId(entry, root);
        // Move the artwork before rewriting metadata, so a failure leaves the old
        // complete record rather than a record pointing at nothing.
        for (const ext of ['svg', 'png']) {
          try { await fs.rename(wordFile(oldId, ext, root), wordFile(id, ext, root)); }
          catch { /* may not exist */ }
        }
        renamed++;
      }

      entry = normalizeWord({
        ...raw,
        font: entry.font,
        combinations: entry.combinations,   // carries the refreshed kinds
        id,
        svg_file: `${id}.svg`,
        png_file: raw.png_file ? `${id}.png` : '',
      });
      await fs.writeFile(wordFile(id, 'json', root), JSON.stringify(entry, null, 2), 'utf8');
      if (id !== oldId) await fs.unlink(path.join(wordsDir(root), f)).catch(() => {});

      index[id] = indexRow(entry);
      words++;
    } catch { /* skip unreadable file */ }
  }

  await fs.writeFile(wordsIndexPath(root), JSON.stringify(index, null, 2), 'utf8');
  return { words, renamedWords: renamed, fontsFilled: fonted, kindsFixed };
}

/*
 * Every font already used, for the panel's combobox — so a font is typed once and
 * picked from a list thereafter, which is what keeps the names consistent across
 * thousands of rows.
 */
export async function listFonts(root = libRoot()) {
  const index = await loadWordsIndex(root);
  const seen = new Set();
  for (const id of Object.keys(index)) {
    const f = index[id].font;
    if (f) seen.add(f);
  }
  return [...seen].sort((a, b) => a.localeCompare(b));
}

/*
 * Every word row, newest first.
 *
 * Sorted by created-date then id, because ids are now word-based: sorting them
 * alphabetically would order the dataset by Bangla collation rather than by when
 * the work was done.
 */
export async function listWords(root = libRoot()) {
  const index = await loadWordsIndex(root);
  return Object.keys(index)
    .map((id) => index[id])
    .sort((x, y) => String(y.created).localeCompare(String(x.created))
                 || String(y.id).localeCompare(String(x.id)));
}
