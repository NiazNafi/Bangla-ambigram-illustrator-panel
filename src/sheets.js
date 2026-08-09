// Dataset sheets — two CSVs, regenerated from disk whenever the library changes.
//
//   <LIB>/sheets/combinations.csv   one row per SAVED COMBINATION (pair variant)
//   <LIB>/sheets/words.csv          one row per FINISHED WORD
//
// They are derived views, never a source of truth: every write rebuilds them
// from the pairing files and word files, so hand-editing a sheet is pointless
// but also harmless.
//
// Each row names the file holding its artwork (`svg_file`, and `png_file` for a
// word) rather than inlining the markup. An Illustrator SVG routinely runs past
// Excel's 32,767-character cell limit, where it would be truncated on open with
// no warning — a sheet full of quietly corrupt geometry. The files sit next to
// the sheet, so a row still leads straight to its artwork.
//
// The relationship between them is presented from the WORD's side: words.csv
// lists the combinations that went into each word and links to each one's file.
// combinations.csv stays a plain inventory of what has been saved.
//
// That list is staged in the panel by clicking, and stored on the word record —
// so this file only formats it, it never derives it. See the note in words.js.
//
// UTF-8 BOM and CRLF are deliberate. Without the BOM, Excel opens a UTF-8 CSV as
// the system codepage and every Bangla column turns to mojibake — the single
// most likely way this dataset would look broken on arrival.

import fs from 'fs/promises';
import path from 'path';
import {
  libRoot, loadIndex, variantSvgName, variantFileBase, fileBase, fragmentSlots,
} from './lib.js';
import { loadWordsIndex } from './words.js';

const BOM = '﻿';
const EOL = '\r\n';

export function sheetsDir(root = libRoot()) { return path.join(root, 'sheets'); }
export function sheetPath(name, root = libRoot()) {
  return path.join(sheetsDir(root), `${name}.csv`);
}

export const SHEET_NAMES = ['combinations', 'words'];

// ---------------------------------------------------------------- csv

export function csvCell(v) {
  if (v === null || v === undefined) return '';
  const s = String(v);
  // Quote when the value could otherwise break the row, and double any quote.
  if (/[",\r\n]/.test(s) || /^\s|\s$/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
  return s;
}

export function toCsv(headers, rows) {
  const lines = [headers.map(csvCell).join(',')];
  for (const r of rows) lines.push(headers.map((h) => csvCell(r[h])).join(','));
  return BOM + lines.join(EOL) + EOL;
}

// ---------------------------------------------------------------- rows

export const COMBINATION_HEADERS = [
  'key', 'letter_a', 'letter_b', 'variant_id', 'label', 'font', 'granularity',
  'fragment_a_part', 'fragment_a_note', 'fragment_b_part', 'fragment_b_note',
  'fit_score', 'svg_file', 'svg_chars', 'created',
];

// fragmentSlots lives in lib.js: the filename uses the same a/b assignment, and
// two implementations could disagree about which side a fragment belongs to.

/*
 * One row per saved variant — a variant IS one saved combination, so two
 * renderings of ক↔খ are two rows sharing a key.
 *
 * This sheet is a plain inventory of what has been saved. The word a combination
 * was built for is still recorded on the combination itself (source_word in the
 * pairing JSON, which is what drives the linkage below) but is not a column here
 * — the relationship is presented from the word's side, in words.csv.
 *
 * `details` maps key -> the full pairing entry, needed for svg_chars and
 * source_word (the index row deliberately carries neither).
 */
export function combinationRows(pairIndex, details) {
  const rows = [];
  for (const key of Object.keys(pairIndex).sort()) {
    const p = pairIndex[key];
    const full = (details && details[key]) || null;
    for (const v of p.variants || []) {
      const stored = full ? (full.variants || []).find((x) => x.id === v.id) : null;
      const frags = (stored && stored.fragments) || v.fragments;
      const slots = fragmentSlots(frags, p.letters);
      rows.push({
        key,
        letter_a: (p.letters && p.letters[0]) || '',
        letter_b: (p.letters && p.letters[1]) || '',
        variant_id: v.id,
        label: v.label || '',
        // Prefer the full pairing detail: the index row is a compact projection
        // and could in principle lag behind a hand-edited or partially-migrated
        // pairing file, same reasoning as fit_score/svg_chars just below.
        font: (stored && stored.font) || v.font || '',
        granularity: v.granularity || '',
        fragment_a_part: slots.a ? slots.a.part : '',
        fragment_a_note: slots.a ? slots.a.note : '',
        fragment_b_part: slots.b ? slots.b.part : '',
        fragment_b_note: slots.b ? slots.b.note : '',
        fit_score: (stored && stored.fit_score) ?? '',
        svg_file: v.seq === null || v.seq === undefined
          ? '' : variantSvgName(key, v.seq, p.letters, frags),
        svg_chars: stored && stored.svg ? stored.svg.length : '',
        created: v.created || '',
      });
    }
  }
  return rows;
}


export const WORD_HEADERS = [
  'id', 'ambigram_type', 'word_1', 'word_2', 'font', 'svg_file', 'png_file',
  'combination_count', 'combinations', 'combination_kinds', 'combination_files',
  'fragment_count', 'layer', 'created', 'approved', 'note',
];

/*
 * One row per finished word, carrying the combinations staged for it in the panel
 * and a link to each one's geometry:
 *
 *   combinations        রু_ক_full_beg;গ_ঘ_full_full   IN THIS WORD'S ORDER
 *   combination_kinds   letter;fragment               same order, one per entry
 *   combination_files   combinations/<file>.svg;…     same order, one per entry
 *
 * `combinations` reads in the word's own chronology and `combination_files` names
 * the file as stored — so the two can legitimately disagree about letter order
 * when a combination was used flipped. That is the point: one says how the word
 * reads, the other says where the artwork is.
 *
 * Semicolon-separated so a cell stays one cell in Excel, and paths are relative
 * to the library root so the sheet survives the folder being moved or shared.
 *
 * `fragment_count` is a plain number so the sheet can be filtered on "words that
 * used a fragment" without parsing a joined cell.
 *
 * The word record names each combination by key + variant id; the FILE is resolved
 * here from the pairing index, because the filename depends on the variant's
 * version number and that lives with the pairing. Resolving late means a word row
 * can't hold a path that renumbering or deletion has since invalidated — a
 * combination that has gone leaves an empty path but keeps its key, which still
 * says what was used.
 */
export function wordRows(wordsIndex, details, pairIndex) {
  const variantOf = (c) => {
    const p = pairIndex && pairIndex[c.key];
    const v = p && (p.variants || []).find((x) => x.id === c.variant_id);
    return v ? { pair: p, variant: v } : null;
  };
  const fileFor = (c) => {
    const hit = variantOf(c);
    const v = hit && hit.variant;
    return v && v.seq !== null && v.seq !== undefined
      ? `combinations/${variantSvgName(c.key, v.seq, hit.pair.letters, v.fragments)}`
      : '';
  };
  /*
   * Resolved from the COMBINATION, not from the copy taken when the chip was
   * staged. Marking a combination as a fragment afterwards is normal — the copy
   * would still say "letter" and the count would read zero, which is exactly what
   * happened to the first fourteen words here.
   */
  const kindFor = (c) => {
    const hit = variantOf(c);
    return hit ? (hit.variant.granularity || 'letter') : (c.granularity || 'letter');
  };
  /*
   * The label for this word's use of the combination — in the WORD's reading
   * order, which is not always the order the combination was saved in. A stored
   * ক↔রু used flipped reads রু_ক_full_beg here, while its file stays
   * ক_রু_beg_full.1.svg. The parts follow their own letters, because a fragment
   * names the letter it belongs to.
   *
   * Falls back to the pairing's order for records saved before order was tracked.
   */
  const labelFor = (c) => {
    const hit = variantOf(c);
    const frags = hit ? hit.variant.fragments : [];
    const order = c.letters || (hit && hit.pair.letters) || null;
    return variantFileBase(c.key, order, frags);
  };
  return Object.keys(wordsIndex).sort().map((id) => {
    const row = wordsIndex[id];
    const d = (details && details[id]) || {};
    const used = d.combinations || [];
    return {
      id,
      // ambigram: reads the same flipped. symbiotogram: reads a different word.
      ambigram_type: row.ambigram_type || '',
      word_1: row.word_1 || '',
      word_2: row.word_2 || '',
      font: row.font || '',
      svg_file: d.svg_file || `${id}.svg`,
      png_file: d.png_file !== undefined ? d.png_file : (row.has_png ? `${id}.png` : ''),
      combination_count: used.length,
      combinations: used.map(labelFor).join(';'),
      combination_kinds: used.map(kindFor).join(';'),
      combination_files: used.map(fileFor).join(';'),
      fragment_count: used.filter((u) => kindFor(u) === 'fragment').length,
      layer: d.layer || '',
      created: row.created || '',
      approved: d.approved === undefined ? '' : String(d.approved),
      note: d.note || '',
    };
  });
}

// ---------------------------------------------------------------- write

/*
 * Rebuild both sheets. Reads the per-word and per-pairing JSON files for the
 * columns the index rows deliberately don't carry (layer, note, source_word,
 * svg length) — a read per row, which is fine at library scale and keeps the
 * index small for the panel, which loads it on every open.
 */
export async function writeSheets(root = libRoot()) {
  await fs.mkdir(sheetsDir(root), { recursive: true });

  const pairIndex = await loadIndex(root);
  const wordsIndex = await loadWordsIndex(root);

  const wordDetails = {};
  for (const id of Object.keys(wordsIndex)) {
    try {
      wordDetails[id] = JSON.parse(
        await fs.readFile(path.join(root, 'words', `${id}.json`), 'utf8'));
    } catch { /* index row alone is enough */ }
  }

  const pairDetails = {};
  for (const key of Object.keys(pairIndex)) {
    try {
      pairDetails[key] = JSON.parse(
        await fs.readFile(path.join(root, 'pairings', `${fileBase(key)}.json`), 'utf8'));
    } catch { /* index row alone is enough */ }
  }

  const combos = combinationRows(pairIndex, pairDetails);
  const words = wordRows(wordsIndex, wordDetails, pairIndex);

  await fs.writeFile(sheetPath('combinations', root), toCsv(COMBINATION_HEADERS, combos), 'utf8');
  await fs.writeFile(sheetPath('words', root), toCsv(WORD_HEADERS, words), 'utf8');

  return {
    dir: sheetsDir(root),
    combinations: { path: sheetPath('combinations', root), rows: combos.length, pairs: Object.keys(pairIndex).length },
    words: { path: sheetPath('words', root), rows: words.length },
  };
}

export async function readSheet(name, root = libRoot()) {
  if (SHEET_NAMES.indexOf(name) < 0) throw new Error(`unknown sheet "${name}"`);
  try { return await fs.readFile(sheetPath(name, root), 'utf8'); }
  catch {
    // A sheet that was never generated is not an error — build it on demand.
    await writeSheets(root);
    return fs.readFile(sheetPath(name, root), 'utf8');
  }
}
