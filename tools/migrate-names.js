// One-shot migration to readable filenames.
//
// Renames what the old layout wrote:
//   pairings/%E0%A6%85%7C%E0%A6%AC%E0%A6%BE.json  ->  pairings/অ_বা.json
//   combinations/<encoded>.<fingerprint>.svg      ->  combinations/অ_বা.1.svg
//   words/w0001.{json,svg,png}                    ->  words/প্রকাশ-1.{json,svg,png}
// then rebuilds index.json, words/index.json and both sheets.
//
// It is just reindex() + reindexWords() + writeSheets(), which are idempotent — the
// same thing `POST /reindex` does. This wrapper exists to print a before/after so
// the rename can be eyeballed rather than trusted.
//
// Run:  node tools/migrate-names.js

import fs from 'fs';
import path from 'path';
import { libRoot, reindex } from '../src/lib.js';
import { reindexWords } from '../src/words.js';
import { writeSheets } from '../src/sheets.js';

const root = libRoot();

function listing() {
  const out = [];
  const walk = (dir, prefix) => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (e.isDirectory()) walk(path.join(dir, e.name), `${prefix}${e.name}/`);
      else out.push(prefix + e.name);
    }
  };
  walk(root, '');
  return out;
}

console.log(`library: ${root}\n`);

const before = listing();
console.log(`--- before (${before.length} files) ---`);
for (const f of before) console.log('  ' + f);

/*
 * `--font=<name>` fills in a font for records saved before there was such a field
 * — both PAIR VARIANTS and words. It is passed in rather than defaulted in the
 * library, because it is a fact about one particular library's history: this one's
 * first 14 words and every combination behind them were drawn in "strokes".
 *
 * Only ever fills a blank, so re-running it after some combinations have real
 * fonts can't flatten them.
 */
const fontArg = process.argv.find((a) => a.startsWith('--font='));
const defaultFont = fontArg ? fontArg.slice('--font='.length) : '';
if (defaultFont) console.log(`default font for un-fonted records: ${defaultFont}\n`);

const pairs = await reindex(undefined, { defaultFont });
const words = await reindexWords(undefined, { defaultFont });
const sheets = await writeSheets();

const after = listing();
console.log(`\n--- after (${after.length} files) ---`);
for (const f of after) console.log('  ' + f);

console.log('\n--- what changed ---');
console.log(`pairings renamed:   ${pairs.renamedPairings}`);
console.log(`versions numbered:  ${pairs.numbered}`);
console.log(`loose svgs renamed: ${pairs.renamedSvgs}`);
console.log(`words renamed:      ${words.renamedWords}`);
console.log(`variant fonts set:  ${pairs.variantFontsFilled}`);
console.log(`word fonts set:     ${words.fontsFilled}`);
console.log(`pairs / variants:   ${pairs.pairs} / ${pairs.variants}`);
console.log(`words:              ${words.words}`);
console.log(`sheet rows:         combinations ${sheets.combinations.rows}, words ${sheets.words.rows}`);

// A file count that shrank means something was deleted rather than renamed.
const lost = before.length - after.length;
if (lost > 0) console.log(`\nWARNING: ${lost} fewer files than before — check the backup.`);

const leftovers = after.filter((f) => f.includes('%'));
if (leftovers.length) {
  console.log('\nSTILL ENCODED:');
  for (const f of leftovers) console.log('  ' + f);
} else {
  console.log('\nNo percent-encoded names left.');
}
