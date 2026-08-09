// End-to-end service check over real HTTP.
//
// Self-isolating on purpose: it picks its own throwaway library dir and a port
// away from the default 3179, so running it can never write to the real
// the real ambigram-lib/ and never clashes with a service already running.
import fs from 'fs';
import os from 'os';
import path from 'path';

process.env.AMBIGRAM_LIB = process.env.AMBIGRAM_LIB
  || fs.mkdtempSync(path.join(os.tmpdir(), 'ambigram-demo-'));
process.env.PORT = process.env.PORT || '3199';
console.log(`library: ${process.env.AMBIGRAM_LIB}`);

import { glyphP, glyphA, TRANSFORM_180 } from './glyphs.js';

const BASE = `http://localhost:${process.env.PORT || 3179}`;
const j = async (r) => ({ status: r.status, body: await r.json() });
const post = (p, b) => fetch(BASE + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then(j);
const get = (p) => fetch(BASE + p).then(j);

// Start the server in-process.
const mod = await import('../src/server.js');
await new Promise((r) => setTimeout(r, 300));

let fail = 0;
const check = (name, cond, detail) => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`);
  if (!cond) fail++;
};

// health
const h = await get('/health');
check('GET /health', h.status === 200 && h.body.ok);

// build an SVG group from প's strokes to save
const svg = '<g>' + glyphP.strokes.map((s) => `<path d="${s.path}"/>`).join('') + '</g>';

// save a whole-letter pair প|অ
const saved = await post('/save', {
  a: 'প', b: 'অ', svg, granularity: 'letter', source_word: 'প্রকাশ',
  transform: TRANSFORM_180,
});
check('POST /save', saved.status === 200 && saved.body.ok, `key=${saved.body.key}`);

// suggest on a word containing both units → পঅ pair should read have:true
const sug = await post('/suggest', { word: 'পঅ' });
const hit = sug.body.pairs.find((p) => p.have);
check('POST /suggest finds saved pair', sug.status === 200 && !!hit,
  `units=[${sug.body.units.join(',')}] havePairs=${sug.body.pairs.filter(p=>p.have).length}`);
check('  suggest returns a thumb', !!(hit && hit.thumb && hit.thumb.startsWith('data:image/svg+xml')));

// fetch the full pairing back — now shaped as a list of versions
const key = saved.body.key;
const got = await get('/pairing/' + encodeURIComponent(key));
check('GET /pairing/:key round-trips',
  got.status === 200 && got.body.key === key &&
  got.body.variants.length === 1 && got.body.variants[0].svg === svg);

// one specific version, by id
const vid = saved.body.variantId;
const one = await get(`/pairing/${encodeURIComponent(key)}/${encodeURIComponent(vid)}`);
check('GET /pairing/:key/:variantId', one.status === 200 && one.body.svg === svg);

// direct pair lookup — the route that works for combining marks too
const look = await post('/lookup', { a: 'প', b: 'অ' });
check('POST /lookup finds the pair', look.status === 200 && look.body.have &&
  look.body.variants.length === 1, `variants=${look.body.variants?.length}`);
check('  lookup omits SVG (stays light)', !('svg' in (look.body.variants[0] || {})));

const missing = await post('/lookup', { a: 'ক', b: 'ৎ' });
check('POST /lookup reports a pair it does not have',
  missing.status === 200 && missing.body.have === false);

// a second, different rendering of the SAME pair is kept
const svg2 = '<g><path d="M0,0 C10,20 30,20 40,0 L40,60 Z"/></g>';
const v2 = await post('/save', { a: 'প', b: 'অ', svg: svg2, label: 'second font' });
check('POST /save keeps a different version', v2.status === 200 && !v2.body.duplicate &&
  v2.body.variantCount === 2, `count=${v2.body.variantCount}`);

// re-saving identical artwork does NOT create a duplicate suggestion
const dup = await post('/save', { a: 'প', b: 'অ', svg: svg });
check('POST /save dedupes identical geometry', dup.status === 200 && dup.body.duplicate === true &&
  dup.body.variantCount === 2, `duplicate=${dup.body.duplicate} count=${dup.body.variantCount}`);

// deleting a version
const del = await fetch(`${BASE}/pairing/${encodeURIComponent(key)}/${encodeURIComponent(v2.body.variantId)}`,
  { method: 'DELETE' }).then(j);
check('DELETE removes one version', del.status === 200 && del.body.remaining === 1);

// on-demand match scoring via the service
const matched = await post('/match', { source: glyphP, target: glyphA, transform: TRANSFORM_180 });
check('POST /match scores correct pair ~1.0', matched.status === 200 && matched.body.fit_score >= 0.99,
  `fit=${matched.body.fit_score}`);

// ---------------------------------------------------------------- dataset
//
// The panel reaches all of this over HTTP, so HTTP is where it has to be checked:
// unit tests call the modules directly and would miss a routing or encoding bug.

console.log('\n--- dataset ---');

// The saved combination gets a loose SVG file, named in the sheet.
check('POST /save names the combination svg file', !!saved.body.svgFile, saved.body.svgFile);
check('  and records the word it was saved for', saved.body.sourceWord === 'প্রকাশ',
  `source_word=${saved.body.sourceWord}`);

// A 1x1 PNG, so the base64 → real-bytes path is exercised for real.
const PNG_1PX = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';
const wordSvg = '<g><path d="M0,0 C10,20 30,20 40,0 L40,60 Z"/></g>';

// The combinations staged in the panel arrive as { key, variantId } pairs.
const w = await post('/word', {
  word: 'প্রকাশ', svg: wordSvg, png: PNG_1PX, layer: 'প্রকাশ',
  combinations: [{ key, variantId: saved.body.variantId }],
});
check('POST /word saves a finished word', w.status === 200 && w.body.id === 'w0001',
  `id=${w.body.id}`);
check('  with its image', w.body.png === true);
check('  and the staged combinations', w.body.combinationCount === 1,
  `count=${w.body.combinationCount}`);

const wDup = await post('/word', { word: 'প্রকাশ', svg: wordSvg });
check('POST /word dedupes identical geometry', wDup.body.duplicate === true);

const wList = await get('/words');
check('GET /words lists it', wList.body.count === 1 && wList.body.words[0].word === 'প্রকাশ');
check('  index row carries no svg payload', !('svg' in (wList.body.words[0] || {})));

const wFull = await get('/word/w0001');
check('GET /word/:id returns the svg', wFull.body.svg === wordSvg);

// The image must come back as real PNG bytes, not base64 in JSON.
const pngRes = await fetch(`${BASE}/word/w0001/png`);
const pngBytes = Buffer.from(await pngRes.arrayBuffer());
check('GET /word/:id/png serves real PNG bytes',
  pngRes.headers.get('content-type') === 'image/png' &&
  pngBytes[0] === 0x89 && pngBytes.subarray(1, 4).toString() === 'PNG');

// Both sheets, as bytes — fetch's text() strips a BOM on decode, so checking the
// decoded string would pass even if the BOM were missing. Excel reads bytes.
for (const name of ['combinations', 'words']) {
  const res = await fetch(`${BASE}/sheets/${name}.csv`);
  const raw = Buffer.from(await res.arrayBuffer());
  check(`GET /sheets/${name}.csv`, res.status === 200 &&
    (res.headers.get('content-type') || '').startsWith('text/csv'));
  check('  starts with a UTF-8 BOM (Excel reads Bangla, not mojibake)',
    raw[0] === 0xef && raw[1] === 0xbb && raw[2] === 0xbf,
    `first bytes=${raw.subarray(0, 3).toString('hex')}`);
  const text = raw.toString('utf8').replace('﻿', '');
  // Bangla must survive the round-trip in both, but they carry different things:
  // the inventory holds letters, the word sheet holds the word.
  check('  Bangla survives the round-trip',
    text.includes(name === 'words' ? 'প্রকাশ' : 'প'));
  for (const line of text.trim().split('\r\n')) console.log('      ' + line);
}

// The relationship, which is the whole point of tracking: the WORD row lists the
// combinations that went into it and links to each one's file.
const wordCsv = await fetch(`${BASE}/sheets/words.csv`).then((r) => r.text());
const wordRow = wordCsv.replace('﻿', '').trim().split('\r\n')[1];
check('the word row lists its combinations', wordRow.includes(key), wordRow);
check('  and links to the combination file',
  wordRow.includes(`combinations/${saved.body.svgFile}`));

// The combinations sheet stays an inventory — no word column on that side.
const comboHeader = (await fetch(`${BASE}/sheets/combinations.csv`).then((r) => r.text()))
  .replace('﻿', '').trim().split('\r\n')[0];
check('the combinations sheet has no word column',
  !comboHeader.includes('source_word') && !comboHeader.includes('word_ids'), comboHeader);

const badSheet = await fetch(`${BASE}/sheets/nope.csv`);
check('an unknown sheet 404s', badSheet.status === 404);

// Deleting the word must take its row with it, leaving the combination alone.
const wDel = await fetch(`${BASE}/word/w0001`, { method: 'DELETE' }).then(j);
check('DELETE /word/:id', wDel.status === 200);
const afterWords = await fetch(`${BASE}/sheets/words.csv`).then((r) => r.text());
check('  the word row is gone', afterWords.replace('﻿', '').trim().split('\r\n').length === 1);
const afterCombos = await fetch(`${BASE}/sheets/combinations.csv`).then((r) => r.text());
check('  the combination survives it',
  afterCombos.replace('﻿', '').trim().split('\r\n').length === 2);

console.log(`\n${fail === 0 ? 'ALL PASSED' : fail + ' FAILED'}`);
// Close the listening socket before exit so libuv doesn't assert on Windows.
await new Promise((r) => mod.server.close(r));
process.exitCode = fail === 0 ? 0 : 1;
