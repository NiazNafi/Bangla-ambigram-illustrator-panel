// Local Node service the CEP panel talks to over fetch (localhost:3179).
// Keeps disk I/O + the matcher out of the panel, whose bundled Node is ancient.

import express from 'express';
import {
  ensureLib, addVariant, removeVariant, loadPairing, loadVariant,
  loadIndex, hasPairing, reindex,
} from './lib.js';
import { variantSvgName } from './lib.js';
import { renderThumb } from './thumb.js';
import { enumeratePairs, keyOf } from './segment.js';
import { matchGlyphs } from './match.js';
import { geometryFingerprint } from './fingerprint.js';
import {
  ensureWords, saveWord, loadWord, updateWord, listWords, listFonts, removeWord,
  reindexWords, readWordPng,
} from './words.js';
import { writeSheets, readSheet, SHEET_NAMES } from './sheets.js';

const PORT = process.env.PORT || 3179;
const app = express();
app.use(express.json({ limit: '20mb' }));

// CORS so the panel (different origin) can call us.
app.use((req, res, next) => {
  res.set('Access-Control-Allow-Origin', '*');
  res.set('Access-Control-Allow-Headers', 'Content-Type');
  res.set('Access-Control-Allow-Methods', 'GET,POST,DELETE,OPTIONS');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

const fail = (res, e) => res.status(500).json({ error: String(e.message || e) });

/*
 * Rebuild the sheets, but never let that failure lose a save.
 *
 * The sheets are a derived view; the library on disk is the real thing. And the
 * most common reason the write fails is the most ordinary thing in the world —
 * the CSV is open in Excel, which locks it. Throwing here turned a successful
 * save into a 500 and an error in the panel, with the pair actually on disk.
 *
 * Returns a warning string to hand back to the caller, or null.
 */
async function refreshSheets() {
  try {
    await writeSheets();
    return null;
  } catch (e) {
    const locked = e.code === 'EBUSY' || e.code === 'EPERM';
    const why = locked
      ? 'the sheet is open in another program (Excel locks it) — close it and hit Sheets'
      : String(e.message || e);
    console.warn(`[sheets] not rewritten: ${why}`);
    return why;
  }
}

app.get('/health', (_req, res) => res.json({ ok: true, service: 'ambigram', port: PORT }));

/*
 * Save a rendering of a pair.
 *
 * Many variants per pair are expected (different fonts/styles). Identical
 * artwork saved twice is detected by geometry fingerprint and NOT stored again,
 * so the panel never shows the same thing twice.
 */
app.post('/save', async (req, res) => {
  try {
    const { a, b, svg, label } = req.body;
    if (!a || !b) return res.status(400).json({ error: 'need letters a and b' });
    if (!svg) return res.status(400).json({ error: 'need svg' });

    const key = keyOf(a, b);
    const hash = geometryFingerprint(svg);
    const result = await addVariant({
      key,
      letters: [a, b],
      variant: { ...req.body, hash, label: label || '', thumb: renderThumb(svg) },
    });

    // Sheets are a derived view; keep them in step with the library on every
    // change so the dataset is never stale by the time it's opened.
    const sheetWarning = result.duplicate ? null : await refreshSheets();

    res.json({
      ok: true,
      key,
      duplicate: result.duplicate,
      variantId: result.variant.id,
      variantCount: result.entry.variants.length,
      // Derived from `fragments`, so the panel badges what was actually stored
      // rather than what it thought it sent.
      granularity: result.variant.granularity,
      fragments: result.variant.fragments,
      // Where the combination's geometry landed, which is what the sheet names.
      svgFile: result.variant.seq === null ? ''
        : variantSvgName(key, result.variant.seq, result.entry.letters, result.variant.fragments),
      font: result.variant.font || '',
      sourceWord: result.variant.source_word || '',
      // Non-null when the pair saved but the CSV couldn't be rewritten.
      sheetWarning,
    });
  } catch (e) { fail(res, e); }
});

/*
 * Direct pair lookup — the primary way to retrieve a pair.
 *
 * Word-based suggestion can't reach every pair: a dependent vowel sign like ী
 * is a combining mark and never appears as a standalone unit, so pairs
 * involving one are unreachable that way. Specifying the two letters always
 * works. Returns variant metadata + thumbnails, no SVG (fetch that per variant).
 */
app.post('/lookup', async (req, res) => {
  try {
    const { a, b } = req.body;
    if (!a || !b) return res.status(400).json({ error: 'need letters a and b' });
    const key = keyOf(a, b);
    if (!(await hasPairing(key))) return res.json({ have: false, key, letters: [a, b], variants: [] });
    const entry = await loadPairing(key);
    res.json({
      have: entry.variants.length > 0,
      key,
      letters: entry.letters,
      variants: entry.variants.map((v) => ({
        id: v.id, label: v.label, thumb: v.thumb, font: v.font,
        granularity: v.granularity, fragments: v.fragments, created: v.created,
        source_word: v.source_word, fit_score: v.fit_score,
      })),
    });
  } catch (e) { fail(res, e); }
});

/*
 * Every pair that uses a given letter.
 *
 * The point of one-letter search: with a few hundred pairs, remembering which
 * second letter you paired something with is harder than remembering the letter
 * itself. Typing আ should show everything আ takes part in.
 *
 * A unit matches if it EQUALS the query or CONTAINS it, because units are
 * multi-codepoint — searching আ should reach আম and ছের too, not just bare আ.
 * Exact matches sort first so the precise answer is never buried under partials.
 */
app.post('/search', async (req, res) => {
  try {
    const q = String((req.body && req.body.letter) || '').trim();
    if (!q) return res.status(400).json({ error: 'need a letter to search for' });

    const index = await loadIndex();
    const hits = [];
    for (const key of Object.keys(index)) {
      const row = index[key];
      const [a = '', b = ''] = row.letters || [];
      const exact = a === q || b === q;
      if (!exact && !(a.includes(q) || b.includes(q))) continue;
      hits.push({ ...row, exact });
    }
    hits.sort((x, y) => (y.exact ? 1 : 0) - (x.exact ? 1 : 0) || x.key.localeCompare(y.key));

    res.json({
      query: q,
      count: hits.length,
      variantCount: hits.reduce((n, h) => n + (h.variants || []).length, 0),
      pairs: hits,
    });
  } catch (e) { fail(res, e); }
});

/*
 * Which pairs from a typed word are already in the library.
 * Offers every unordered pair of units — no correspondence is guessed.
 */
app.post('/suggest', async (req, res) => {
  try {
    const { word } = req.body;
    const { units, pairs } = enumeratePairs(word || '');
    const index = await loadIndex();
    const result = pairs.map((p) => {
      const hit = index[p.key];
      return {
        ...p,
        have: !!hit,
        count: hit ? hit.count : 0,
        thumb: hit ? hit.thumb : undefined,
      };
    });
    res.json({ units, pairs: result });
  } catch (e) { fail(res, e); }
});

// Full pairing (all variants, including SVG).
app.get('/pairing/:key', async (req, res) => {
  try {
    const key = decodeURIComponent(req.params.key);
    if (!(await hasPairing(key))) return res.status(404).json({ error: 'not found', key });
    res.json(await loadPairing(key));
  } catch (e) { fail(res, e); }
});

// One variant's SVG — what the panel fetches when placing.
app.get('/pairing/:key/:variantId', async (req, res) => {
  try {
    const key = decodeURIComponent(req.params.key);
    const v = await loadVariant(key, decodeURIComponent(req.params.variantId));
    if (!v) return res.status(404).json({ error: 'variant not found', key, variantId: req.params.variantId });
    res.json(v);
  } catch (e) { fail(res, e); }
});

// Drop a variant (e.g. a bad save).
app.delete('/pairing/:key/:variantId', async (req, res) => {
  try {
    const key = decodeURIComponent(req.params.key);
    const out = await removeVariant(key, decodeURIComponent(req.params.variantId));
    if (!out.removed) return res.status(404).json({ error: 'variant not found', key });
    const sheetWarning = await refreshSheets();
    res.json({ ok: true, key, remaining: out.entry.variants.length, sheetWarning });
  } catch (e) { fail(res, e); }
});

// Every pair in the library, for browsing.
app.get('/pairs', async (_req, res) => {
  try {
    const index = await loadIndex();
    const rows = Object.keys(index).map((k) => index[k]);
    res.json({ count: rows.length, pairs: rows });
  } catch (e) { fail(res, e); }
});

// Rebuild index.json from disk — also migrates pre-variant files.
app.post('/reindex', async (req, res) => {
  try {
    /*
     * `font` fills in a font for records saved before there was such a field —
     * pair variants and words both. Passed in rather than defaulted, because which
     * font those records were actually drawn in is a fact about one library's
     * history, not about the code. Only ever fills a blank; an existing font is
     * never overwritten.
     */
    const defaultFont = String((req.body && req.body.font) || '').trim();
    const pairs = await reindex(undefined, { defaultFont });
    const words = await reindexWords(undefined, { defaultFont });
    const sheets = await writeSheets();
    res.json({ ok: true, ...pairs, ...words, sheets });
  } catch (e) { fail(res, e); }
});

/*
 * ---------------------------------------------------------------- dataset
 *
 * A finished ambigram word, as drawn. This is the other half of the dataset:
 * /save records the letter combinations that go IN, /word records what came OUT
 * — the word text, its vector, its rendered image, and which combinations it
 * was assembled from.
 */
app.post('/word', async (req, res) => {
  try {
    const { word_1: w1, word, svg, font } = req.body;
    if (!(w1 || word)) return res.status(400).json({ error: 'need the word text' });
    if (!svg) return res.status(400).json({ error: 'need svg' });
    if (!font) return res.status(400).json({ error: 'need the font name' });

    const result = await saveWord(req.body);
    const sheetWarning = result.duplicate ? null : await refreshSheets();

    res.json({
      ok: true,
      id: result.entry.id,
      // Derived server-side, so the panel reports what was stored rather than
      // what it guessed.
      ambigramType: result.entry.ambigram_type,
      word1: result.entry.word_1,
      word2: result.entry.word_2,
      font: result.entry.font,
      duplicate: result.duplicate,
      combinationCount: result.entry.combinations.length,
      png: !!result.entry.png_file,
      // Non-null when the word saved but the CSV couldn't be rewritten.
      sheetWarning,
    });
  } catch (e) { fail(res, e); }
});

// Every saved word, newest first — no svg/png payloads. `fonts` is every font
// already used, which is what fills the panel's font combobox.
app.get('/words', async (_req, res) => {
  try {
    const words = await listWords();
    res.json({ count: words.length, words, fonts: await listFonts() });
  } catch (e) { fail(res, e); }
});

/*
 * Just the font names. The panel needs these on every open to fill the combobox,
 * but the word list carries a thumbnail per row — a six-figure payload to answer
 * a question about a handful of short strings.
 */
app.get('/fonts', async (_req, res) => {
  try {
    const fonts = await listFonts();
    res.json({ count: fonts.length, fonts });
  } catch (e) { fail(res, e); }
});

// One word including its SVG (what the panel places).
app.get('/word/:id', async (req, res) => {
  try { res.json(await loadWord(req.params.id)); }
  catch { res.status(404).json({ error: 'word not found', id: req.params.id }); }
});

/*
 * Correct a word already in the dataset: its text, font or combination list.
 *
 * PUT rather than another POST /word, because this is the one route that changes a
 * record instead of adding one. The artwork is untouched — see updateWord. Renames
 * the files when the new text or font changes what the id should be, and reports
 * the old id so the panel can say what happened.
 */
app.put('/word/:id', async (req, res) => {
  try {
    let out;
    try {
      out = await updateWord(req.params.id, req.body || {});
    } catch (e) {
      /*
       * The two refusals are about the REQUEST, not the server: an edit that would
       * leave the word or the font blank. They can only be detected after merging
       * the patch onto the stored record, so the route can't pre-validate the way
       * POST /word does — it re-classifies them here instead of reporting a client
       * mistake as a 500.
       */
      if (/need the (word text|font name)/.test(e.message || '')) {
        return res.status(400).json({ error: e.message, id: req.params.id });
      }
      throw e;
    }
    if (!out.updated) return res.status(404).json({ error: 'word not found', id: req.params.id });
    const sheetWarning = await refreshSheets();
    res.json({
      ok: true,
      id: out.entry.id,
      previousId: out.previousId,
      renamed: out.renamed,
      ambigramType: out.entry.ambigram_type,
      word1: out.entry.word_1,
      word2: out.entry.word_2,
      font: out.entry.font,
      combinationCount: out.entry.combinations.length,
      sheetWarning,
    });
  } catch (e) { fail(res, e); }
});

// The rendered image as a real PNG, so a browser or notebook can load it directly.
app.get('/word/:id/png', async (req, res) => {
  try {
    const buf = await readWordPng(req.params.id);
    res.set('Content-Type', 'image/png').send(buf);
  } catch { res.status(404).json({ error: 'no png for this word', id: req.params.id }); }
});

app.delete('/word/:id', async (req, res) => {
  try {
    const out = await removeWord(req.params.id);
    if (!out.removed) return res.status(404).json({ error: 'word not found', id: req.params.id });
    const sheetWarning = await refreshSheets();
    res.json({ ok: true, id: req.params.id, sheetWarning });
  } catch (e) { fail(res, e); }
});

// Where the sheets are and how much is in them.
app.get('/sheets', async (_req, res) => {
  try { res.json(await writeSheets()); }
  catch (e) { fail(res, e); }
});

/*
 * A sheet as CSV. Served as a download so the panel can hand the user a file
 * without needing filesystem access of its own.
 */
app.get('/sheets/:name', async (req, res) => {
  try {
    const name = String(req.params.name).replace(/\.csv$/i, '');
    if (SHEET_NAMES.indexOf(name) < 0) {
      return res.status(404).json({ error: `unknown sheet "${name}"`, available: SHEET_NAMES });
    }
    res.set('Content-Type', 'text/csv; charset=utf-8')
       .set('Content-Disposition', `inline; filename="${name}.csv"`)
       .send(await readSheet(name));
  } catch (e) { fail(res, e); }
});

// Score a candidate pair on demand (used when building fragments by hand).
app.post('/match', async (req, res) => {
  try {
    const { source, target } = req.body;
    if (!source || !target) return res.status(400).json({ error: 'need source and target glyphs' });
    res.json(matchGlyphs(source, target, req.body));
  } catch (e) { fail(res, e); }
});

const server = app.listen(PORT, async () => {
  await ensureLib();
  await ensureWords();
  console.log(`ambigram service listening on http://localhost:${PORT}`);
});

export { app, server };
