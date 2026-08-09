// Pairing library — on-disk store + index.
//
// Layout:
//   <LIB>/index.json           fast lookup table loaded by the panel
//   <LIB>/pairings/<key>.json   one file per pair, holding MANY variants
//   <LIB>/combinations/<key>.<variant>.svg   the same geometry as a loose file
//
// The loose .svg per variant exists for the dataset: combinations.csv names it,
// so a row in the sheet leads straight to the artwork without anything having to
// parse a pairing JSON. The JSON stays the source of truth; the .svg is a copy.
//
// A single letter pair legitimately has several renderings — different fonts or
// styles — so a pairing file stores a LIST of variants. Variants are identified
// by their geometry fingerprint, which makes re-saving the identical artwork a
// no-op instead of a duplicate suggestion.
//
// LIB defaults to <repo>/ambigram-lib — the dataset lives with the tool, so the
// whole thing moves, backs up and copies to another machine as one folder.
// Overridable with AMBIGRAM_LIB (tests and the service demo set it to a temp dir
// so they never touch the real dataset).
//
// Resolved from this file's location rather than process.cwd(), so the service
// finds the same dataset no matter which directory it was started from.

import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import { geometryFingerprint } from './fingerprint.js';

const REPO_ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

export function libRoot() {
  return process.env.AMBIGRAM_LIB || path.join(REPO_ROOT, 'ambigram-lib');
}

function pairingsDir(root = libRoot()) { return path.join(root, 'pairings'); }
function indexPath(root = libRoot()) { return path.join(root, 'index.json'); }
function pairingPath(key, root = libRoot()) {
  return path.join(pairingsDir(root), `${fileBase(key)}.json`);
}

// Percent-encoded form. No longer used for naming files — kept because pre-2026-07-30
// libraries are full of it and reindex has to recognise those names to rename them.
export function encodeKey(key) { return encodeURIComponent(key); }

/*
 * FILENAMES ARE MEANT TO BE READ.
 *
 * The key is `অ|বা`, and "|" is illegal in a Windows filename — which is why this
 * used to percent-encode the whole thing into `%E0%A6%85%7C%E0%A6%AC%E0%A6%BE`.
 * Unreadable, and a folder of those tells you nothing.
 *
 * So: keep the Bangla, swap only the separator. `অ|বা` becomes `অ_বা`. Modern
 * Windows, macOS and Linux all take Unicode filenames, and the letters are the
 * whole point of being able to skim the folder.
 *
 * Anything Windows actually forbids is replaced rather than encoded, so a name
 * stays readable even in the cases this will never see with Bangla input.
 */
const UNSAFE = /[-<>:"/\\|?*\s]/g;

export function fileBase(key) {
  const withSep = String(key).split('|').join('_');
  const safe = withSep.replace(UNSAFE, '-').replace(/[. ]+$/, '');
  // A key of nothing but unsafe characters would collapse and collide.
  return safe.replace(/^-+$/, '') || 'pair-' + Math.abs(hashString(String(key)));
}

export function combinationsDir(root = libRoot()) { return path.join(root, 'combinations'); }

/*
 * Name for one saved combination: BOTH LETTERS FIRST, then both parts.
 *
 *   অ_ী_beg_full      অ is the BEGINNING of the letter; ী is the whole letter
 *   ক_খ_full_full     both whole
 *   ক_ক_mid_end       the same letter twice, different parts of it
 *
 * Letters lead so that typing the pair narrows the list immediately — every
 * version of অ↔ী sorts together whatever its parts are, and the parts read after.
 * Interleaving them (`অ_beg_ী_full`) split that group apart.
 *
 * `letters` decides the order. Pass the pairing's own letters for the stored
 * filename; pass the order a particular word uses them in for that word's label.
 * The fragments name their own letter, so the parts follow whichever order is
 * given without any swapping here. Falls back to splitting the key.
 */
export function variantFileBase(key, letters, fragments) {
  const pair = (letters && letters.length === 2 ? letters : String(key).split('|'));
  const slots = fragmentSlots(fragments, pair);
  const part = (f) => (f ? (PART_ABBREV[f.part] || PART_ABBREV.other) : WHOLE_LETTER);
  return `${fileBase(pair[0] || '')}_${fileBase(pair[1] || '')}` +
         `_${part(slots.a)}_${part(slots.b)}`;
}

/*
 * …plus the version number: `অ_ী_beg_full.1.svg`.
 *
 * The number is the variant's `seq`, assigned once when it is first saved and
 * never reused — not its position in the list, so deleting version 1 doesn't
 * silently renumber version 2 out from under a sheet you already exported.
 *
 * It replaces the 16-hex-character geometry fingerprint that used to be in here.
 * The fingerprint is still the variant's id and still does the dedupe work; it
 * just has no business being in a filename a human reads.
 */
export function variantSvgName(key, seq, letters, fragments) {
  return `${variantFileBase(key, letters, fragments)}.${seq}.svg`;
}

// Write (or refresh) the loose SVG for one variant. Returns its filename.
export async function writeVariantSvg(key, seq, svg, root = libRoot(), letters, fragments) {
  if (!svg) return '';
  const name = variantSvgName(key, seq, letters, fragments);
  await fs.mkdir(combinationsDir(root), { recursive: true });
  await fs.writeFile(path.join(combinationsDir(root), name), svg, 'utf8');
  return name;
}

async function removeVariantSvg(key, seq, root, letters, fragments) {
  const name = variantSvgName(key, seq, letters, fragments);
  try { await fs.unlink(path.join(combinationsDir(root), name)); }
  catch { /* never written, or already gone */ }
}

/*
 * Storing the EDITABLE pre-outline original (the selection as a native .ai, before
 * Outline Stroke) was built here and reverted: producing it hung Illustrator. See
 * the note in plugin/host/ambigram.jsx. A combination is its outlined geometry.
 */

/*
 * Every filename this variant has ever been written under, so reindex can clear
 * the old copies. Listed rather than guessed, because an orphan left behind looks
 * exactly like a real combination in a folder listing.
 *
 * BOTH LETTER ORDERS are listed, not just the pairing's current one. `letters` is
 * the order the two letters were typed in, and it has been edited/normalised over
 * this library's life — so a variant's file can be sitting under the reverse of
 * today's order. Listing only naming *schemes* missed that: reindex wrote the
 * correct name and left the old one behind, which is how 10 combinations ended up
 * with a sheet row pointing at a file that wasn't there and a byte-identical
 * duplicate under the swapped name.
 *
 * Reversing is safe. The pair key is sorted, so a key has exactly one pairing file
 * and one `letters` order — the swapped name can therefore only ever be a stale
 * copy of THIS variant, never another variant's live file. `seq` is unique within
 * the pairing, so the version number can't collide either. For a letter paired with
 * itself the two orders are the same string, and reindex skips a stale name equal
 * to the current one.
 */
function staleSvgNames(entry, v) {
  const pair = (entry.letters && entry.letters.length === 2
    ? entry.letters : String(entry.key).split('|'));
  const slots = fragmentSlots(v.fragments, pair);
  const part = (f) => (f ? (PART_ABBREV[f.part] || PART_ABBREV.other) : WHOLE_LETTER);
  const a = fileBase(pair[0] || ''), b = fileBase(pair[1] || '');
  const pa = part(slots.a), pb = part(slots.b);
  return [
    `${encodeKey(entry.key)}.${encodeURIComponent(v.id)}.svg`,
    `${fileBase(entry.key)}.${v.seq}.svg`,
    // parts interleaved with their letters — the scheme before letters led
    `${a}_${pa}_${b}_${pb}.${v.seq}.svg`,
    `${b}_${pb}_${a}_${pa}.${v.seq}.svg`,
    // letters first (current scheme), under the swapped letter order
    `${b}_${a}_${pb}_${pa}.${v.seq}.svg`,
  ];
}


// A version number, or null when there isn't one. Idempotent: feeding its own
// output back in returns the same value.
function seqOf(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

// Next unused version number for a pair. max+1 rather than length+1, so numbers
// are never handed out twice after a deletion.
function nextSeq(variants) {
  let max = 0;
  for (const v of variants || []) {
    const n = seqOf(v.seq);
    if (n !== null && n > max) max = n;
  }
  return max + 1;
}

export async function ensureLib(root = libRoot()) {
  await fs.mkdir(pairingsDir(root), { recursive: true });
  try { await fs.access(indexPath(root)); }
  catch { await fs.writeFile(indexPath(root), '{}\n', 'utf8'); }
  return root;
}

const today = () => new Date().toISOString().slice(0, 10);

// ---------------------------------------------------------------- shapes

/*
 * Which part of the letter a fragment covers. Ordered as you'd read the stroke:
 * beginning, middle, end — then `other` for anything that isn't a span along it.
 *
 * The panel's dropdowns are checked against this list by a test, because a value
 * offered in the UI but missing here would be silently downgraded to 'other' and
 * the mislabelling would only ever show up in the sheet.
 */
export const FRAGMENT_PARTS = ['beginning', 'middle', 'end', 'other'];

/*
 * Short forms for filenames. A name has to stay readable at a glance in a folder
 * listing, and `আ_beginning_ী_full` is already long before the version number.
 */
export const PART_ABBREV = {
  beginning: 'beg', middle: 'mid', end: 'end', other: 'oth',
};
export const WHOLE_LETTER = 'full';

/*
 * Which fragment belongs to which side of the pair.
 *
 * Fragments name their letter rather than a side, so they have to be matched back
 * against the pair's own letter order — the same order as the sheet's
 * letter_a/letter_b columns and the filename.
 *
 * A letter paired with itself (ক↔ক, common enough) makes matching ambiguous, so a
 * second fragment on the same letter falls into the free slot. Both slots name the
 * same letter there, so nothing is lost either way.
 *
 * Shared with the sheet writer so the two can't disagree about which side is which.
 */
export function fragmentSlots(fragments, letters) {
  const slots = { a: null, b: null };
  const la = (letters && letters[0]) || '';
  const lb = (letters && letters[1]) || '';
  for (const f of fragments || []) {
    if (f.letter === la && !slots.a) slots.a = f;
    else if (f.letter === lb && !slots.b) slots.b = f;
    else if (!slots.a) slots.a = f;
    else if (!slots.b) slots.b = f;
  }
  return slots;
}

/*
 * Which letters of this combination are only a FRAGMENT of the letter, and which
 * part of it.
 *
 * Each entry NAMES ITS LETTER rather than saying "side a" or "side b". The pair
 * key is direction-independent (keyOf sorts), so whichever of the two letters was
 * typed first is not stable across saves — a positional field would drift out of
 * step with the sheet's letter_a/letter_b columns. Naming the letter can't drift.
 *
 * Capped at two, because a combination has two sides. `part` falls back to
 * 'other' rather than being rejected: a fragment recorded with a vague part is
 * still worth having, an empty row is not.
 */
export function normalizeFragments(list) {
  const out = [];
  for (const f of list || []) {
    if (!f || !f.letter) continue;
    const part = FRAGMENT_PARTS.indexOf(f.part) >= 0 ? f.part : 'other';
    out.push({ letter: String(f.letter), part, note: f.note ? String(f.note) : '' });
    if (out.length === 2) break;
  }
  return out;
}

// One rendering of a pair. `id` is the geometry fingerprint, so identical art
// always lands on the same id.
export function normalizeVariant(v) {
  const hash = v.hash || geometryFingerprint(v.svg || '') || null;
  const fragments = normalizeFragments(v.fragments);
  return {
    id: v.id || hash || 'v' + Math.abs(hashString(v.svg || String(Math.random()))),
    hash,
    // Version number, used for this variant's readable filename. Assigned by
    // addVariant (or backfilled by reindex) — null here means "not yet given one".
    //
    // The null check is explicit because Number(null) is 0, not NaN: testing
    // finiteness alone turned an already-normalized `seq: null` into `seq: 0` on
    // a second pass, so every unnumbered variant collapsed onto version 0 and
    // their SVGs overwrote each other.
    seq: seqOf(v.seq),
    label: v.label || '',
    // The font/lettering style this rendering was drawn in. A single pair
    // legitimately has several — see the note at the top of this file — so it
    // lives on the VARIANT, the same level as the geometry itself.
    font: (v.font || '').trim(),
    fragments,
    // Derived, so the two can never disagree. An explicit 'fragment' with no
    // detail is honoured, which is what keeps pre-fragment-UI saves readable.
    granularity: fragments.length ? 'fragment' : (v.granularity || 'letter'),
    source_strokes: v.source_strokes || [],
    transform: v.transform || { type: 'rotate', deg: 180, center: [0, 0] },
    stroke_map: v.stroke_map || [],
    unmatched_source: v.unmatched_source || [],
    unmatched_target: v.unmatched_target || [],
    svg: v.svg || '',
    thumb: v.thumb || '',
    fit_score: v.fit_score ?? null,
    source_word: v.source_word || '',
    created: v.created || today(),
    approved: v.approved ?? true,
  };
}

function hashString(s) {
  let h = 0;
  for (let i = 0; i < s.length; i++) { h = (h * 31 + s.charCodeAt(i)) | 0; }
  return h;
}

/*
 * Accept both shapes. Files written before variants existed have a single
 * top-level `svg`; wrap those into one variant so old data keeps working.
 */
export function normalizeEntry(e) {
  const variants = Array.isArray(e.variants) && e.variants.length
    ? e.variants
    : (e.svg ? [e] : []);
  return {
    key: e.key,
    letters: e.letters || [],
    variants: variants.map(normalizeVariant),
    created: e.created || today(),
  };
}

// Compact index row — enough to draw chips and variant thumbnails, no SVG.
function indexRow(entry) {
  return {
    key: entry.key,
    letters: entry.letters,
    count: entry.variants.length,
    thumb: entry.variants.length ? entry.variants[0].thumb : '',
    variants: entry.variants.map((v) => ({
      id: v.id, seq: v.seq, label: v.label, thumb: v.thumb, font: v.font,
      // Carried so the panel can badge a fragment straight from the index, and so
      // the sheets can name each variant's file without loading every pairing.
      granularity: v.granularity, fragments: v.fragments, created: v.created,
    })),
  };
}

// Tolerate index rows written by the pre-variant version.
export function normalizeIndexRow(row) {
  if (!row) return row;
  if (Array.isArray(row.variants)) return row;
  return {
    key: row.key,
    letters: row.letters || [],
    count: 1,
    thumb: row.thumb || '',
    variants: [{
      id: row.id || 'legacy', seq: 1, label: '', thumb: row.thumb || '',
      granularity: row.granularity || 'letter', fragments: [],
      created: row.created || '',
    }],
  };
}

// ---------------------------------------------------------------- index

export async function loadIndex(root = libRoot()) {
  let raw = {};
  try { raw = JSON.parse(await fs.readFile(indexPath(root), 'utf8')); } catch { return {}; }
  const out = {};
  for (const k of Object.keys(raw)) out[k] = normalizeIndexRow(raw[k]);
  return out;
}

async function writeIndexRow(entry, root) {
  const index = await loadIndex(root);
  index[entry.key] = indexRow(entry);
  await fs.writeFile(indexPath(root), JSON.stringify(index, null, 2), 'utf8');
}

// ---------------------------------------------------------------- read

/*
 * Reads fall back to the old percent-encoded filename when the readable one isn't
 * there, so a library written before the rename keeps working the moment the code
 * is updated — no reindex required first. Without this, upgrading would make every
 * existing pair look absent: lookups empty, and re-saving the same artwork would
 * fail to dedupe and quietly fork the pair into a second file.
 *
 * `reindex` is what actually renames them; this only stops the gap from hurting.
 */
function legacyPairingPath(key, root = libRoot()) {
  return path.join(pairingsDir(root), `${encodeKey(key)}.json`);
}

// After writing the readable filename, drop the old one so a pair never sits in
// two files where the next read could pick the stale one.
async function retireLegacyPairing(key, root) {
  const legacy = legacyPairingPath(key, root);
  if (legacy === pairingPath(key, root)) return;
  await fs.unlink(legacy).catch(() => {});
}

async function readPairingFile(key, root) {
  try { return await fs.readFile(pairingPath(key, root), 'utf8'); }
  catch (e) {
    if (e.code !== 'ENOENT') throw e;
    return fs.readFile(legacyPairingPath(key, root), 'utf8');
  }
}

export async function loadPairing(key, root = libRoot()) {
  return normalizeEntry(JSON.parse(await readPairingFile(key, root)));
}

export async function hasPairing(key, root = libRoot()) {
  for (const p of [pairingPath(key, root), legacyPairingPath(key, root)]) {
    try { await fs.access(p); return true; } catch { /* try the other */ }
  }
  return false;
}

export async function loadVariant(key, variantId, root = libRoot()) {
  const entry = await loadPairing(key, root);
  return entry.variants.find((v) => v.id === variantId) || null;
}

// ---------------------------------------------------------------- write

/*
 * Add a variant to a pair, or report it as a duplicate.
 *
 * Returns { entry, variant, duplicate }. When duplicate is true nothing was
 * written and `variant` is the one already on disk — so saving the same artwork
 * twice can't produce two identical suggestions.
 */
export async function addVariant({ key, letters, variant }, root = libRoot()) {
  await ensureLib(root);

  let entry;
  try { entry = await loadPairing(key, root); }
  catch { entry = { key, letters, variants: [], created: today() }; }
  entry = normalizeEntry({ ...entry, key, letters: letters || entry.letters });

  const incoming = normalizeVariant(variant);

  if (incoming.hash) {
    const existing = entry.variants.find((v) => v.hash === incoming.hash);
    if (existing) return { entry, variant: existing, duplicate: true };
  }

  // Version number for the readable filename, handed out here so it is fixed for
  // the life of the variant.
  incoming.seq = nextSeq(entry.variants);

  entry.variants.push(incoming);
  await fs.writeFile(pairingPath(key, root), JSON.stringify(entry, null, 2), 'utf8');
  await retireLegacyPairing(key, root);
  await writeVariantSvg(key, incoming.seq, incoming.svg, root, entry.letters, incoming.fragments);
  await writeIndexRow(entry, root);
  return { entry, variant: incoming, duplicate: false };
}

// Remove one variant; deletes the pairing file when it was the last one.
export async function removeVariant(key, variantId, root = libRoot()) {
  const entry = await loadPairing(key, root);
  const before = entry.variants.length;
  const going = entry.variants.find((v) => v.id === variantId);
  entry.variants = entry.variants.filter((v) => v.id !== variantId);
  if (entry.variants.length === before) return { removed: false, entry };

  if (going && going.seq !== null) {
    await removeVariantSvg(key, going.seq, root, entry.letters, going.fragments);
  }

  if (entry.variants.length === 0) {
    await fs.unlink(pairingPath(key, root)).catch(() => {});
    await retireLegacyPairing(key, root);
    const index = await loadIndex(root);
    delete index[key];
    await fs.writeFile(indexPath(root), JSON.stringify(index, null, 2), 'utf8');
  } else {
    await fs.writeFile(pairingPath(key, root), JSON.stringify(entry, null, 2), 'utf8');
    await retireLegacyPairing(key, root);
    await writeIndexRow(entry, root);
  }
  return { removed: true, entry };
}

/*
 * Rebuild index.json from the pairing files, and MIGRATE anything written by an
 * older layout. Safe to run repeatedly; on an up-to-date library it changes
 * nothing and the `renamed` counts come back zero.
 *
 * What it fixes:
 *   - percent-encoded pairing filenames  →  readable `অ_বা.json`
 *   - variants with no version number    →  numbered in list order
 *   - loose SVGs under any older name    →  `আ_beg_ী_full.1.svg`, old ones removed
 *   - variants saved before hashing      →  fingerprints backfilled
 *   - variants saved before `font`       →  filled in from `defaultFont`
 *
 * `defaultFont` is an ARGUMENT rather than a constant for the same reason it is on
 * reindexWords: which font un-fonted records were actually drawn in is a fact about
 * one library's history, not about the code. A default baked in here would quietly
 * stamp the wrong font on someone else's records — and unlike a filename, a wrong
 * font is invisible in a folder listing.
 *
 * It only ever FILLS A BLANK. A variant that already names a font keeps it, so
 * running this after some combinations have real fonts can't flatten them.
 */
export async function reindex(root = libRoot(), { defaultFont = '' } = {}) {
  await ensureLib(root);
  let files = [];
  try { files = await fs.readdir(pairingsDir(root)); } catch { files = []; }

  const index = {};
  let pairs = 0, variants = 0, renamedPairings = 0, renamedSvgs = 0, numbered = 0;
  let variantFontsFilled = 0;

  for (const f of files) {
    if (!f.endsWith('.json')) continue;
    try {
      const entry = normalizeEntry(JSON.parse(await fs.readFile(path.join(pairingsDir(root), f), 'utf8')));
      if (!entry.key) continue;

      entry.variants = entry.variants.map((v) => normalizeVariant(v));

      if (defaultFont) {
        for (const v of entry.variants) {
          if (!v.font) { v.font = defaultFont; variantFontsFilled++; }
        }
      }

      // Number anything that predates version numbers, in list order, then keep
      // going from the highest so a partly-numbered pair stays consistent.
      let next = nextSeq(entry.variants);
      for (const v of entry.variants) {
        if (v.seq === null) { v.seq = next++; numbered++; }
      }

      /*
       * The loose SVG for each variant, under its current name — then clear every
       * older name it has lived under. There have been four:
       *   <encoded key>.<fingerprint>.svg      the original
       *   <key>.<seq>.svg                      readable, before parts
       *   <a>_<partA>_<b>_<partB>.<seq>.svg    parts interleaved
       *   <a>_<b>_<partA>_<partB>.<seq>.svg    what it is now — letters lead
       * Written before the deletes, so a crash mid-way leaves a copy either way.
       */
      for (const v of entry.variants) {
        const current = await writeVariantSvg(
          entry.key, v.seq, v.svg, root, entry.letters, v.fragments);
        for (const old of staleSvgNames(entry, v)) {
          if (old === current) continue;
          await fs.unlink(path.join(combinationsDir(root), old))
            .then(() => { renamedSvgs++; })
            .catch(() => {});
        }
      }

      // The JSON under its readable name; the old filename is dropped only after
      // the new one is on disk, so the data is never only in the file about to go.
      const wanted = `${fileBase(entry.key)}.json`;
      await fs.writeFile(path.join(pairingsDir(root), wanted), JSON.stringify(entry, null, 2), 'utf8');
      if (f !== wanted) {
        await fs.unlink(path.join(pairingsDir(root), f)).catch(() => {});
        renamedPairings++;
      }

      index[entry.key] = indexRow(entry);
      pairs++;
      variants += entry.variants.length;
    } catch { /* skip unreadable file */ }
  }

  await fs.writeFile(indexPath(root), JSON.stringify(index, null, 2), 'utf8');
  return { pairs, variants, renamedPairings, renamedSvgs, numbered, variantFontsFilled };
}
