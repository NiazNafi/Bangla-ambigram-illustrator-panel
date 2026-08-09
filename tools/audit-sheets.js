// Trace every file path the SHEETS name and check it is really there.
//
// Deliberately reads the CSVs rather than the JSON records: the sheets are what
// gets opened, shared and fed to other tools, so a path that is right in the
// records but wrong in the sheet is still a broken dataset. This is the check
// that would catch that disagreement.
//
// For each row it verifies the file exists, is non-empty, and actually looks like
// what it claims to be — an SVG with drawable geometry, a PNG with PNG magic
// bytes. A zero-byte or truncated file passes an existence check and fails here.
//
// Run:  node tools/audit-sheets.js [library-dir]
//
// The optional directory is what makes this checkable: point it at a deliberately
// damaged copy and confirm the audit still reports the damage. A check that has
// never failed is not evidence of anything.

import fs from 'fs';
import path from 'path';
import { libRoot } from '../src/lib.js';

const root = process.argv[2] || libRoot();
const problems = [];
const note = (msg) => problems.push(msg);

// ---- a CSV reader that respects quoting ----
// The note columns can hold commas and quotes, so splitting on ',' would
// mis-align every column after them and invent failures.
function parseCsv(text) {
  const rows = [];
  let row = [], field = '', quoted = false;
  const s = text.replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"') {
        if (s[i + 1] === '"') { field += '"'; i++; }
        else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\r') { /* handled with \n */ }
    else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.length > 1 || (r[0] || '').trim() !== '');
}

function readSheet(name) {
  const p = path.join(root, 'sheets', `${name}.csv`);
  if (!fs.existsSync(p)) { note(`sheets/${name}.csv is missing entirely`); return null; }
  const rows = parseCsv(fs.readFileSync(p, 'utf8'));
  const header = rows.shift();
  return { header, rows: rows.map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? '']))) };
}

// ---- what a file should look like ----
function checkSvg(abs, label) {
  if (!fs.existsSync(abs)) { note(`${label}: MISSING ${path.relative(root, abs)}`); return false; }
  const buf = fs.readFileSync(abs);
  if (buf.length === 0) { note(`${label}: EMPTY ${path.relative(root, abs)}`); return false; }
  const text = buf.toString('utf8');
  // Illustrator writes a full <svg> document; the loose copies are whatever was
  // stored. Either way it has to contain drawable geometry to be worth anything.
  const drawable = /<(path|rect|circle|ellipse|line|polyline|polygon)\b/i.test(text);
  if (!drawable) { note(`${label}: NO GEOMETRY in ${path.relative(root, abs)} (${buf.length} bytes)`); return false; }
  return { bytes: buf.length, chars: text.length };
}

function checkPng(abs, label) {
  if (!fs.existsSync(abs)) { note(`${label}: MISSING ${path.relative(root, abs)}`); return false; }
  const buf = fs.readFileSync(abs);
  if (buf.length < 8) { note(`${label}: TRUNCATED ${path.relative(root, abs)}`); return false; }
  const magic = buf.subarray(0, 8).toString('hex');
  if (magic !== '89504e470d0a1a0a') {
    note(`${label}: NOT A PNG ${path.relative(root, abs)} (starts ${magic})`);
    return false;
  }
  return { bytes: buf.length };
}

// ---- combinations.csv ----
const combos = readSheet('combinations');
const namedByCombos = new Set();
let comboOk = 0;

if (combos) {
  for (const r of combos.rows) {
    const label = `combinations.csv ${r.key} v${r.variant_id}`;
    if (!r.svg_file) { note(`${label}: svg_file is blank`); continue; }
    namedByCombos.add(r.svg_file);
    const res = checkSvg(path.join(root, 'combinations', r.svg_file), label);
    if (!res) continue;

    // svg_chars is meant to be the stored SVG's length; a mismatch means the
    // sheet and the file have drifted apart.
    const claimed = Number(r.svg_chars);
    if (Number.isFinite(claimed) && claimed !== res.chars) {
      note(`${label}: svg_chars says ${claimed}, file has ${res.chars}`);
      continue;
    }
    comboOk++;
  }
}

// ---- words.csv ----
const words = readSheet('words');
let wordOk = 0;

if (words) {
  for (const r of words.rows) {
    const label = `words.csv ${r.id}`;
    let ok = true;

    if (!r.svg_file) { note(`${label}: svg_file is blank`); ok = false; }
    else if (!checkSvg(path.join(root, 'words', r.svg_file), label)) ok = false;

    // png_file is legitimately blank when the image export failed.
    if (r.png_file && !checkPng(path.join(root, 'words', r.png_file), label)) ok = false;

    // Every combination this word claims to be built from.
    const files = r.combination_files ? r.combination_files.split(';').filter(Boolean) : [];
    const kinds = r.combination_kinds ? r.combination_kinds.split(';').filter(Boolean) : [];
    const names = r.combinations ? r.combinations.split(';').filter(Boolean) : [];
    const count = Number(r.combination_count);

    if (Number.isFinite(count) && count !== files.length) {
      note(`${label}: combination_count ${count} but ${files.length} file(s) listed`);
      ok = false;
    }
    if (names.length !== files.length || kinds.length !== files.length) {
      note(`${label}: columns out of step — ${names.length} names, ${kinds.length} kinds, ${files.length} files`);
      ok = false;
    }
    for (const rel of files) {
      if (!checkSvg(path.join(root, rel), `${label} → ${rel}`)) { ok = false; continue; }
      // The path must point into combinations/, and at a file the other sheet
      // also knows about — otherwise the two sheets disagree.
      const base = path.basename(rel);
      if (!rel.startsWith('combinations/')) { note(`${label}: ${rel} is not under combinations/`); ok = false; }
      else if (combos && !namedByCombos.has(base)) {
        note(`${label}: ${base} is not listed in combinations.csv`);
        ok = false;
      }
    }
    if (ok) wordOk++;
  }
}

// ---- orphans: on disk but named by nothing ----
const onDisk = fs.existsSync(path.join(root, 'combinations'))
  ? fs.readdirSync(path.join(root, 'combinations')) : [];
for (const f of onDisk) {
  if (!namedByCombos.has(f)) note(`orphan: combinations/${f} is on disk but no sheet row names it`);
}

// ---- report ----
console.log(`library: ${root}\n`);
console.log(`combinations.csv : ${comboOk}/${combos ? combos.rows.length : 0} rows fully verified`);
console.log(`words.csv        : ${wordOk}/${words ? words.rows.length : 0} rows fully verified`);
console.log(`files on disk    : ${onDisk.length} in combinations/`);

if (problems.length) {
  console.log(`\n${problems.length} PROBLEM(S):`);
  for (const p of problems) console.log('  ' + p);
} else {
  console.log('\nEvery path in both sheets resolves to a real, non-empty file with the right shape.');
}
process.exit(problems.length ? 1 : 0);
