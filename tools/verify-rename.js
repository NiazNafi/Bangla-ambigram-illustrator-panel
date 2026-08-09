// Check a renamed library against a pre-rename backup, by CONTENT rather than by
// filename — the names are exactly what changed, so names prove nothing.
//
// For every pairing in the backup: find the migrated file for the same key, and
// confirm the geometry of every variant came across unchanged. Then confirm each
// variant's loose SVG exists under its new name with the same bytes.
//
// Run:  node tools/verify-rename.js <backup-dir>

import fs from 'fs';
import path from 'path';
import { libRoot, fileBase, variantSvgName } from '../src/lib.js';

const backup = process.argv[2];
if (!backup) { console.error('usage: node tools/verify-rename.js <backup-dir>'); process.exit(2); }

const root = libRoot();
let checked = 0, problems = 0;
const fail = (msg) => { console.log('  FAIL ' + msg); problems++; };

const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));

// ---- pairings ----
const oldPairings = path.join(backup, 'pairings');
for (const f of fs.readdirSync(oldPairings)) {
  if (!f.endsWith('.json')) continue;
  const before = readJson(path.join(oldPairings, f));
  const key = before.key;
  if (!key) { fail(`${f} has no key`); continue; }

  const nowPath = path.join(root, 'pairings', `${fileBase(key)}.json`);
  if (!fs.existsSync(nowPath)) { fail(`${key}: no migrated file at ${path.basename(nowPath)}`); continue; }
  const after = readJson(nowPath);

  const beforeVariants = before.variants || (before.svg ? [before] : []);
  if (after.variants.length !== beforeVariants.length) {
    fail(`${key}: ${beforeVariants.length} version(s) before, ${after.variants.length} after`);
    continue;
  }

  for (const bv of beforeVariants) {
    const av = after.variants.find((v) => v.svg === bv.svg);
    if (!av) { fail(`${key}: a version's SVG is missing after the rename`); continue; }
    if (av.seq === null || av.seq === undefined) { fail(`${key}: version has no number`); continue; }

    // The loose SVG must exist under its new name, byte for byte. The name now
    // encodes each side's part, so it is derived from the migrated record.
    const svgPath = path.join(root, 'combinations',
      variantSvgName(key, av.seq, after.letters, av.fragments));
    if (!fs.existsSync(svgPath)) { fail(`${key}: no ${path.basename(svgPath)}`); continue; }
    if (fs.readFileSync(svgPath, 'utf8') !== bv.svg) {
      fail(`${key}: ${path.basename(svgPath)} does not match the stored geometry`);
      continue;
    }
    checked++;
  }
}

// ---- words ----
// Matched on the geometry hash, not the name: the name is what changed.
const oldWords = path.join(backup, 'words');
if (fs.existsSync(oldWords)) {
  const now = {};
  for (const f of fs.readdirSync(path.join(root, 'words'))) {
    if (!f.endsWith('.json') || f === 'index.json') continue;
    const w = readJson(path.join(root, 'words', f));
    if (w.hash) now[w.hash] = { ...w, file: f };
  }

  for (const f of fs.readdirSync(oldWords)) {
    if (!f.endsWith('.json') || f === 'index.json') continue;
    const before = readJson(path.join(oldWords, f));
    const after = before.hash ? now[before.hash] : null;
    if (!after) { fail(`word ${f}: no migrated record with the same geometry`); continue; }

    const w1 = before.word_1 || before.word || '';
    const w2 = before.word_2 || before.reads_as || w1;
    const wantType = w2 && w2 !== w1 ? 'symbiotogram' : 'ambigram';

    if (after.word_1 !== w1) fail(`${after.id}: word_1 is "${after.word_1}", was "${w1}"`);
    if (after.word_2 !== w2) fail(`${after.id}: word_2 is "${after.word_2}", was "${w2}"`);
    if (after.ambigram_type !== wantType) {
      fail(`${after.id}: typed ${after.ambigram_type}, should be ${wantType}`);
      continue;
    }
    // The id must actually spell out what the record says it is.
    const wantId = wantType === 'symbiotogram'
      ? `sym_${w1}_${w2}_${after.font}` : `amb_${w1}_${after.font}`;
    if (after.id !== wantId && !after.id.startsWith(wantId + '-')) {
      fail(`${after.id}: expected ${wantId}`);
      continue;
    }
    // And the artwork must have come with it.
    for (const [ext, had] of [['svg', true], ['png', !!before.png_file]]) {
      if (!had) continue;
      const p = path.join(root, 'words', `${after.id}.${ext}`);
      if (!fs.existsSync(p)) { fail(`${after.id}: missing ${ext}`); continue; }
      const oldPath = path.join(oldWords, `${before.id}.${ext}`);
      if (fs.existsSync(oldPath)
          && Buffer.compare(fs.readFileSync(p), fs.readFileSync(oldPath)) !== 0) {
        fail(`${after.id}: ${ext} bytes differ from before`);
        continue;
      }
    }
    checked++;
  }
}

// ---- version numbers must be unique within a pair ----
for (const f of fs.readdirSync(path.join(root, 'pairings'))) {
  if (!f.endsWith('.json')) continue;
  const entry = readJson(path.join(root, 'pairings', f));
  const seqs = entry.variants.map((v) => v.seq);
  if (new Set(seqs).size !== seqs.length) {
    fail(`${entry.key}: duplicate version numbers ${seqs.join(',')} — svgs would overwrite`);
  }
}

/*
 * No two variants may resolve to the same filename. The name now encodes the
 * parts as well as the version, so a collision would mean one variant's artwork
 * silently overwriting another's.
 */
const claimed = new Map();
for (const f of fs.readdirSync(path.join(root, 'pairings'))) {
  if (!f.endsWith('.json')) continue;
  const entry = readJson(path.join(root, 'pairings', f));
  for (const v of entry.variants) {
    const name = variantSvgName(entry.key, v.seq, entry.letters, v.fragments);
    if (claimed.has(name)) fail(`${name} claimed by both ${claimed.get(name)} and ${entry.key}`);
    else claimed.set(name, entry.key);
  }
}

// Every file on disk should be one a record claims, and vice versa.
const onDisk = new Set(fs.readdirSync(path.join(root, 'combinations')));
for (const name of claimed.keys()) {
  if (!onDisk.has(name)) fail(`${name} is named by a record but missing from disk`);
}
for (const name of onDisk) {
  if (!claimed.has(name)) fail(`${name} is on disk but no record names it (stale rename?)`);
}

// ---- nothing left percent-encoded ----
const walk = (dir, acc = []) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) walk(path.join(dir, e.name), acc);
    else acc.push(e.name);
  }
  return acc;
};
const encoded = walk(root).filter((n) => /%[0-9A-F]{2}/i.test(n));
if (encoded.length) fail(`still percent-encoded: ${encoded.join(', ')}`);

console.log(`\n${checked} variant(s) verified by content`);
console.log(problems ? `${problems} PROBLEM(S)` : 'all intact');
process.exit(problems ? 1 : 0);
