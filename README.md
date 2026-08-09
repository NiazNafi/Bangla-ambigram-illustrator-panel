# Bangla Ambigram Tool

A working library for **Bangla ambigrams** — words hand-lettered so they read as
something when turned upside down — built as an Adobe Illustrator panel plus a small
local service. You draw a letter pairing once; the tool stores it, finds it again by
letter, places it back on the artboard, and records which pairings each finished word
was built from. Everything lands on disk as readable files and two spreadsheets.

Illustrator panel (CEP + ExtendScript) · Node service on `localhost:3179` · dataset
as plain SVG/PNG/JSON + CSV. Windows and macOS.

## Why this is useful

**A Bangla ambigram is mostly a search problem, and the search is in your head.**
The craft is finding a shape that reads as `ক` one way up and `রু` the other. That
shape takes real work to find, it is reusable across many words, and until now the
only place it lived was old `.ai` files and memory. This is the part the tool exists
for:

- **Solved pairings stop being lost.** Every pairing you find is saved with both
  letters recorded, so `ক↔রু` is a thing you *have* rather than something you
  half-remember solving last year.
- **You can ask "what do I already have for this letter?"** Type one letter and get
  every pairing that uses it — because with a few hundred pairings, the letter you
  can't remember is the *second* one. Type both for one exact pairing.
- **Reuse is one click.** Clicking a stored pairing places its real vectors on the
  artboard, correctly sized and centred. Clicking a flipped thumbnail places it
  flipped. No hunting through old files.
- **Half-letters count.** Much of the craft is a *fragment* — the beginning of one
  letter doing the work of the end of another. Fragments are first-class: which
  letter, which part (beginning / middle / end / other), and a free note.
- **Finished words keep their provenance.** Saving a word records the pairings that
  went into it, in the word's own reading order, each linked to its file. Months
  later the record still says how the piece was assembled.
- **The output is a dataset, not a lock-in.** Readable filenames (`অ_ী_beg_full.1.svg`),
  plain SVG and PNG, and two CSVs that open in Excel with Bangla intact. Nothing is
  trapped in a proprietary index — delete the tool and the work is still there.
- **Typing Bangla is handled.** An on-screen Bangla keyboard with vowels,
  consonants, kars, folas and conjuncts, so no OS layout is needed and conjuncts can
  be composed by hand.

**Who it's for:** anyone doing ambigram or hand-lettering work in a script where the
same letter combinations recur — Bangla first, but nothing in the storage or search
is Bangla-specific. It is also a straightforward, working example of a **CEP panel
talking to a local Node service**, if that is what you came for.

**What it deliberately does not do:** it never guesses. Pairing is fully manual — the
tool tells you what you already have and never invents a correspondence between
letters, because a wrong suggestion costs more than no suggestion.

## Install

Three steps. You need **Node.js 18+** and **Illustrator 2026** (or any CEP-era
Illustrator). No Adobe developer account, no UXP Developer Tool, no admin rights.

```bash
npm install
```

```bash
npm run setup
```

```bash
npm start
```

Then **quit Illustrator fully**, start it again, and open
**Window → Extensions → Ambigram Library**. Leave `npm start` running — the panel
talks to it.

`npm run setup` puts the panel where Illustrator looks for it, allows unsigned
extensions (this panel isn't signed by Adobe, and without that CEP ignores it
silently), and verifies both actually took. It installs a **link**, so editing the
panel needs no re-install — just reload it.

**Running Illustrator from a portable build?** Point setup at the folder holding
the `.exe`; it finds the sandbox itself:

```bash
npm run setup -- --portable "C:\path\to\portable"
```

Set `AMBIGRAM_PORTABLE` once and plain `npm run setup` will use it.

**Check it any time** — reports what's installed and changes nothing:

```bash
npm run setup -- --check
```

Other flags: `--copy` installs a snapshot instead of a link (for hosts that won't
follow one; re-run after editing the panel), `--uninstall` removes it and clears the
debug flag, `--per-user` targets a portable's `APPDATA` folder instead of the
system one.

If the panel doesn't appear, see
[If the panel doesn't appear](#if-the-panel-doesnt-appear).

## First run

The panel is two halves: **Pair** (the raw material) and **Dataset — finished word**
(what you made from it). A typical session:

**Save a pairing you just solved.**
1. Draw it, and outline the strokes (`Object → Path → Outline Stroke`).
2. Select it. Type the two letters into **Pair** — use the on-screen Bangla keyboard
   if you don't have an OS layout. Tick **frag** under a letter if that side is only
   part of it, and say which part.
3. Fill in **Font** once (it's shared by both halves — it goes in the filenames).
4. **Save selection.** Identical artwork saved twice is recognised and not stored
   again, so re-saving is safe.

**Reuse one.**
1. Type one letter and press **Find** — every pairing using it. Two letters gives
   that one pair.
2. Click a thumbnail to place its vectors on the artboard. `⟳` flips the thumbnail,
   and a flipped tile **places flipped**.

**Record a finished word.**
1. As you place each pairing, press `+` on its tile (or set the save button to
   *Save & add to word*). They collect as green chips under the word field, in
   reading order — **drag to reorder**, and click a chip's letters to type them.
2. Type the word. Leave **word 2** blank if it reads the same upside down (an
   ambigram); fill it in if it reads something else (a symbiotogram). The tag next to
   it shows which you're about to save.
3. Select the finished piece and press **Save selection as word**.

Then **Sheets** rebuilds `combinations.csv` and `words.csv`. Made a mistake? `✎` on a
saved word tile loads it back for correction — see
[correcting a saved word](#panel-correcting-a-saved-word).

Expect the screen to flash a document open and shut on each save;
[here is why](#why-the-export-flashes-a-document-at-you).

## Platform: why CEP and not UXP

**Illustrator has no public UXP.** Adobe uses UXP internally for a few built-in
Illustrator features, but there is no public API, no developer docs, and no
announced timeline for third parties — `developer.adobe.com/illustrator/uxp/`
404s. **That is why Illustrator never appears in the UXP Developer Tool (UDT):
the host isn't there.** UXP shipped publicly for Photoshop (2021) and InDesign
(2022) only.

So this project uses **CEP** for the panel (the only public option for a
persistent Illustrator panel in 2026; not deprecated for Illustrator) and
**ExtendScript** for document work. PROJECT.md's original "use UXP, CEP is
deprecated" call was backwards and is corrected in §4 there.

The panel stays thin and a local Node service does math + disk. That split
matters *more* under CEP, since CEP's bundled Node is far too old to run the
ESM/Node-24 matcher.

**Resolved design decisions (2026-07-25):** pairing is *fully manual* per word
(no auto-decomposition — the panel only tells you which pairs you already have);
units are segmented permissively (grapheme clusters by default, splittable);
*fragment* (stroke-subset) support is built in from the start; suggestions are
shown as simple have / don't-have chips.

## Status

In daily use. The library it was written for holds ~250 saved pairings across ~210
letter pairs and 29 finished words.

| What | State |
|------|-------|
| Pairing library — schema, index, versions per pair, dedupe by geometry | ✅ built + tested |
| Node service — save, lookup, one-letter search, suggest, reindex | ✅ built + tested |
| CEP panel — save, find, place, flip, Bangla keyboard, staging chips | ✅ in use |
| Dataset — finished words, provenance, two CSV sheets | ✅ built + tested |
| Stroke matcher (Hungarian + Chamfer, fragment-aware) | ✅ built + tested, not yet wired into the panel |

The matcher scores how well one glyph maps onto another and is reachable at
`POST /match`, but the panel doesn't call it — pairing is manual by design, so
nothing in the UI needs a score yet.

## Where your work is stored

The dataset lives at **`ambigram-lib/` inside the repo**, so the tool and the data
move, back up and copy to another machine as one folder:

```
ambigram-lib/
  index.json                      pair lookup table
  pairings/অ_বা.json              one file per pair, holding many versions
  combinations/অ_ী_beg_full.1.svg every saved version, named for what it is
  words/amb_নদী_strokes.{json,svg,png}
  sheets/combinations.csv         one row per saved pairing
  sheets/words.csv                one row per finished word
```

Override the location with `AMBIGRAM_LIB`. The path resolves from `src/lib.js`'s own
location rather than the working directory, so the service finds the same dataset
whatever folder it started from. Tests and the service demo point it at a temp dir,
so they never touch real work.

> **Publishing note.** `ambigram-lib/` is **tracked in git** in this repo, which was
> the right call for a private backup: pushing backs up the artwork. If you fork or
> publish this, that folder is *your original lettering* — decide deliberately
> whether it should be public. To stop tracking it going forward:
> `git rm -r --cached ambigram-lib` and add `ambigram-lib/` to `.gitignore`. Note
> that history keeps the old blobs, so removing it from a repo that already pushed
> means rewriting history.

## Verify the core (no Illustrator needed)

```bash
npm test
```

232 assertions, no Illustrator required: SVG parser against real Illustrator output,
pair versions and geometry dedupe, per-variant font, the dataset and both sheets,
fragments, ambigram vs symbiotogram, filename migration (including a reversed letter
order), correcting a saved word, ExtendScript static checks, and the panel's own
logic — keyboard, staging chips, chip typing, flip, search, the shared font field.

```bash
npm run demo       # matcher: prints real fit_scores (correct=1.0, wrong≈0.1, fragment=0.75)
```

```bash
npm run demo:service   # end-to-end HTTP round-trip; picks its own temp library and port
```

`test/` holds assertions (`npm test`); `demo/` holds runnable scripts that print
results. The service demo isolates itself — its own temp library and port 3199 —
so it never writes to the real `ambigram-lib/` or clashes with a live service.

`test/panel-harness.js` loads the **actual** `plugin/index.js` in a DOM stub, so
the panel's own logic — keyboard, staging, the save-mode selector — is executed
rather than assumed. Neither the CEP preview pane (no script execution) nor
Illustrator (not automatable from here) can do that.

## Endpoints

- `GET  /health` — liveness.
- `POST /save` — `{ a, b, svg, label?, font?, fragments?, source_strokes?, stroke_map?, transform?, source_word? }` → `{ key, variantId, variantCount, duplicate, svgFile, font, sourceWord, granularity, fragments }`. `fragments` is `[{ letter, part, note }]` with `part` one of `beginning`/`middle`/`end`/`other`; `granularity` is **derived** from it, never accepted. Adds a **version** to the pair; identical geometry is detected and **not stored twice**. Also writes the loose `combinations/*.svg` and refreshes both sheets. `font` is optional — a single pair can be drawn in more than one, which is why a pairing holds a list of variants at all — and is trimmed like everywhere else it's stored. `source_word` is provenance only — a word's combination list comes from the panel's staged chips, not from this.
- `POST /lookup` — `{ a, b }` → `{ have, key, letters, variants[] }`. **The primary retrieval route.** Variants carry `id`/`label`/`thumb`/`created` but no SVG, to stay light.
- `POST /search` — `{ letter }` → `{ query, count, variantCount, pairs[] }`. Every pair that uses one letter. A unit matches if it **equals or contains** the query, so `আ` reaches `আম` and `ছের` too; exact matches sort first, each row flagged `exact`.
- `POST /suggest` — `{ word }` → `{ units[], pairs[] }`; each pair has `have`, `count`, `thumb`. **No correspondence is guessed** — every unordered unit-pair is offered.
- `GET  /pairs` — every pair in the library, for browsing.
- `GET  /pairing/:key/:variantId` — one version, **including its SVG** (what the panel places).
- `DELETE /pairing/:key/:variantId` — drop a bad version; removes the pair when it was the last.
- `POST /reindex` — `{ font? }`. Rebuild `index.json` from disk, and migrate older layouts: pre-variant files, percent-encoded filenames, unnumbered versions, loose SVGs under a superseded name *or letter order*. `font` backfills a font onto variants and words that have none — it only ever fills a blank. Idempotent.
- `GET  /pairing/:key` — full pairing JSON (key is URL-encoded `a|b`).
- `POST /match` — `{ source, target, transform?, sourceStrokes?, targetStrokes? }` → `{ fit_score, stroke_map, unmatched_*, coverage }`. Used when building fragments by hand.

A glyph = `{ id, strokes: [{ id, path }] }`. A *fragment* is the same glyph with
`sourceStrokes`/`targetStrokes` restricting to a subset of stroke ids.

Dataset routes:

- `POST /word` — `{ word_1, font, svg, png?, word_2?, layer?, note?, combinations? }` → `{ id, ambigramType, word1, word2, font, duplicate, png, combinationCount }`. One finished piece. `word_2` blank means it reads the same flipped; `ambigram_type` is **derived** from the two, never accepted. `font` is required — it's part of the id. `combinations` is the staged list as `[{ key, variantId, granularity? }]`. Identical geometry is a **no-op**, so re-saving doesn't add a row.
- `GET /words` — every word, newest first, no file payloads. Also returns `fonts`. Fetched only when you press **Show words**, since each row carries a thumbnail.
- `GET /fonts` — just the font names, for the panel's combobox on open.
- `GET /word/:id` — one word **including its SVG** (what the panel places).
- `GET /word/:id/png` — the rendered image as real `image/png` bytes.
- `PUT /word/:id` — **correct** a row: `{ word_1?, word_2?, font?, combinations?, layer?, note?, approved? }` → `{ id, previousId, renamed, ambigramType, word1, word2, font, combinationCount }`. Nothing else in the body is read, so the id, files, geometry hash and created date can't be rewritten. **The artwork is never touched.** Changing the word or the font renames the `.json`/`.svg`/`.png` to match; a name already in use gets its own `-2`. 404 for an unknown id, 400 if the edit would leave the word or the font blank.
- `DELETE /word/:id` — drops the row and its `.svg`/`.png`/`.json`.
- `GET /sheets` — rebuilds both sheets, returns their paths and row counts.
- `GET /sheets/combinations.csv`, `GET /sheets/words.csv` — the sheets themselves.

## The dataset

Two things are tracked, in two sheets, both regenerated from disk on every save:

```
ambigram-lib/                   (in the repo; override with AMBIGRAM_LIB)
  index.json                    pair lookup table (panel loads this)
  pairings/অ_বা.json            one file per pair, holding many versions
  combinations/আ_ী_beg_full.1.svg   each version, named for what each side is
  words/
    index.json                        word listing (panel loads this)
    amb_নদী_strokes.json              an ambigram: reads the same flipped
    amb_নদী_strokes.svg
    amb_নদী_strokes.png
    sym_আমার_পৃথিবী_strokes.json      a symbiotogram: reads a different word
    sym_আমার_পৃথিবী_strokes.svg
    sym_আমার_পৃথিবী_strokes.png
  sheets/
    combinations.csv            one row per saved combination
    words.csv                   one row per finished word
```

### Filenames are meant to be read

The key is `অ|বা` and `|` is illegal in a Windows filename, so only the separator
is swapped: **`অ_বা`**. The Bangla stays, because being able to skim the folder is
the whole point. (This replaced `%E0%A6%85%7C%E0%A6%AC%E0%A6%BE`.)

A combination's file **spells out what each side is**, then its version number:

```
আ_beg_ী_full.1.svg     আ is the BEGINNING of the letter; ী is the whole letter
ক_full_খ_full.1.svg    both whole
স_beg_জ্ব_end.3.svg      both partial — and this is version 3
```

`beg` / `mid` / `end` / `oth` for a fragment, `full` for a whole letter. So a
folder listing answers "is this a whole letter or part of one" without opening
anything or joining back to the sheet.

Letter order follows the pairing's own `letters` — the same order as the sheet's
`letter_a`/`letter_b` columns — not the sorted key, so a filename and a row always
agree about which side is which.

The trailing number is the **version**, not the 16-character geometry fingerprint.
The fingerprint is still the variant's id and still does the deduplication; it just
has no business in a filename. Numbers are assigned once and never reused, so
deleting version 1 doesn't renumber version 2 out from under a sheet you already
exported.

**The pairing JSON keeps the plain key name** (`অ_বা.json`) and carries no parts.
It holds *every* version of a pair, and two versions can be marked up differently —
one whole-letter, one a fragment — so there is no single answer to put in its name.

A word's **id is its filename**, and it says what the piece is:

```
amb_<word_1>_<font>            amb_নদী_strokes
sym_<word_1>_<word_2>_<font>   sym_আমার_পৃথিবী_strokes
```

The prefix sorts the two kinds apart in the folder, and a symbiotogram's two words
can't be mistaken for one. The same word in the same font drawn twice gets `-2`,
`-3` — the plain name carries no number, so the common case stays clean.

**`font` is required for a word**, because it's part of that name. A save with the
box empty is refused *before* the export runs, rather than wasting a temp-document
round trip in Illustrator. It's **optional for a pair variant** — a pairing's
filename has never depended on it, so older saves without one still work.

**The font field is shared by both saves.** It used to live only inside the
Dataset section, but a pair variant legitimately gets drawn in more than one font
too — the same reason a pairing holds a *list* of variants. One combobox, above
both Pair and Dataset and outside either's collapsible, so it's visible and usable
whichever section is open: pick a font already used, or type a new one. The last
one used — by *either* save — is remembered and prefilled.

Anything Windows forbids (and whitespace) becomes `-`, so a stray space in a letter
field shows up as `পৃ-ি_ার` rather than breaking the write.

**Migration is automatic and idempotent.** `POST /reindex` renames files from any
older scheme — there have been three for combinations (`%E0%A6…<fingerprint>`,
then `<key>.<n>`, now `<a>_<partA>_<b>_<partB>.<n>`) — numbers unnumbered versions,
and rebuilds both sheets. Running it twice does nothing the second time. Reads also fall back to the old percent-encoded name, so
an un-migrated library keeps working the moment the code is updated.

Cleanup covers **both letter orders**, not just the pairing's current one. `letters`
is the order the two letters were typed in and it has been edited over this library's
life, so a variant's SVG can be sitting under the reverse of today's order. Listing
only naming *schemes* missed that: reindex wrote the correct name and left the old
one behind — which on the real dataset left **10 sheet rows pointing at files that
weren't on disk**, each with a byte-identical duplicate under the swapped name.
Reversing is safe because the key is sorted: one key has one pairing file and one
letters order, so a swapped name can only ever be a stale copy of the same variant.

```bash
node tools/migrate-names.js --font=strokes
```

`--font` fills in a font for records saved before that field existed — **pair
variants and words both**. It's a flag rather than a default in the code, because
it's a fact about one library's history: this one's first 14 words and all 251
combinations behind them were drawn in `strokes`. It only ever fills a blank, so
re-running it can't flatten a variant that already names a real font. `POST /reindex`
takes the same value as `{ "font": "strokes" }`.

prints a before/after listing, and `node tools/verify-rename.js <backup-dir>`
checks a migrated library against a copy taken beforehand **by content**, since
filenames are exactly what changed and so prove nothing.

## Keeping the pre-outline stroke — tried, reverted

These letterforms are drawn as **live variable-width strokes**, and outlining is a
manual step before each save, which discards the editable original. Capturing it was
built and then **reverted: it hung Illustrator.**

What it did: saved the selection as a native `.ai` and ran Outline Stroke on a copy,
so the stroke survived alongside the outlined geometry. Two things in it block
Illustrator's main thread long enough to look like a freeze:

- `_base64` in the host script is an **ES3 character loop**. Fine for the small PNG
  it was written for; pathological for a whole `.ai`, one to two orders of magnitude
  larger.
- **Outline Stroke has no scripting API** — only `executeMenuCommand` with internal
  ids that have moved between Illustrator versions. Several candidates were tried in
  sequence, and an id a build doesn't recognise doesn't reliably fail fast.

Neither is fixed by tuning. A second attempt needs a different shape:

- the file must cross as a **file** — written where the Node service can read it —
  not as base64 through `evalScript`;
- the outline command must be **confirmed on the actual build first**, outside a
  save, rather than probed inside one.

Also worth knowing for any retry: SVG cannot hold a variable-width stroke at all
(Illustrator flattens the taper on export), and the scripting DOM exposes
`strokeWidth` but no width profile and no way to read an applied art brush — so
`.ai` really is the only lossless container. Nothing cheaper will do.

## Auditing the dataset

```bash
node tools/audit-sheets.js
```

Traces every path the **sheets** name and confirms the file is there, non-empty,
and the right shape — SVGs must contain drawable geometry, PNGs must start with
PNG magic bytes. A zero-byte or truncated file passes an existence check and fails
this one. It also cross-checks `svg_chars` against the file, that every
`combination_files` entry appears in `combinations.csv`, that the three
`combination_*` columns are the same length, and reports orphan SVGs on disk that
no row names.

It reads the CSVs, not the JSON records, because the sheets are what actually gets
opened and shared — a path that is right in the records but wrong in the sheet is
still a broken dataset, and only this catches that disagreement.

Pass a directory to audit a different library: `node tools/audit-sheets.js <dir>`.
That exists so the audit itself can be checked — point it at a deliberately
damaged copy and confirm it still reports the damage.

**combinations.csv** — a plain inventory of what has been saved:
`key, letter_a, letter_b, variant_id, label, font, granularity, fragment_a_part,
fragment_a_note, fragment_b_part, fragment_b_note, fit_score, svg_file,
svg_chars, created`. One row per *variant*, because two renderings of ক↔খ are two
saved combinations — and `font` is exactly why a pairing holds a *list* of
variants rather than one: the same pair legitimately gets drawn in more than one
font or style. Written whenever you hit **Save selection**.

**words.csv** — one row per finished word: `id, ambigram_type, word_1, word_2,
font, svg_file, png_file, combination_count, combinations, combination_kinds,
combination_files, fragment_count, layer, created, approved, note`. Written
whenever you hit **Save selection as word**.

### Two kinds of piece

| | flipped, it reads | fields |
|---|---|---|
| **ambigram** | the SAME word | `word_2` = `word_1` |
| **symbiotogram** | a DIFFERENT word | `word_2` ≠ `word_1` |

`word_1` is the upright reading, `word_2` the flipped one. `ambigram_type` is
**derived** from whether they differ — never accepted from the panel, so the label
and the words cannot contradict each other. Leave word 2 blank and you have an
ambigram; fill it in and you have a symbiotogram. The panel shows which one you're
about to save, live, next to word 2's own field.

That tag has to actually track word 2 for this to be trustworthy, which for a
while it didn't when word 2 was typed via the on-screen keyboard or a chip's
letter keys (see the next section) — those set the field's value directly without
raising the 'input' event the tag listens for, so it kept showing whatever it
showed before. A few symbiotograms got saved as ambigrams this way before the
listeners were wired to fire on a virtual keystroke too, same as a real one.

```
combinations       ক|খ;গ|ঘ                                the pair keys
combination_kinds  letter;fragment                            same order, one per key
combination_files  combinations/<a>.svg;combinations/<b>.svg   same order, one per key
```

`fragment_count` is a plain number, so "words that used a fragment" is a filter
rather than a cell you have to parse.

Semicolon-separated so a cell stays one cell in Excel, and paths are relative to
the library root so the sheet survives the folder being moved or shared.

Rows **name their artwork file** rather than inlining the markup. An Illustrator
SVG routinely exceeds Excel's 32,767-character cell limit, where it would be
truncated on open with no warning — a sheet full of quietly corrupt geometry. The
files sit beside the sheet, so a row still leads straight to its artwork. (If you
do want the raw SVG in a column, that's a one-line change — say so.)

Both sheets are written with a **UTF-8 BOM**. Without it Excel reads a UTF-8 CSV
as the system codepage and every Bangla column becomes mojibake.

### Fragments

Some combinations are only *part* of a letter — "অ except the straight line". Each
letter field has its own **frag** tick beneath it, so a combination can be a
fragment of either letter or of both. Ticking reveals which part it is —
**beginning / middle / end**, ordered as you read the stroke, plus **other** for
anything that isn't a span along it — and a free-text note.

The dropdown values and the store's accepted list are tied together by a test: a
part offered in the UI but missing from `FRAGMENT_PARTS` would be silently stored
as `other`, and the mislabelling would only ever surface in the sheet.

`granularity` is **derived** from that, server-side: any fragment marked makes the
combination `fragment`, and the panel never sends the label itself — the two can't
disagree. A successful save says `(FRAGMENT — ক beginning (upper bowl))` in the
status line, so a tick left on by accident is visible immediately rather than
discovered in the sheet later.

A fragment **names its letter** rather than recording "side A". The pair key is
direction-independent (`keyOf` sorts it), so whichever letter you typed first isn't
stable between saves — a positional field would drift out of step with the sheet's
`letter_a`/`letter_b` columns. The sheet writer matches each fragment to its column
by letter.

Wherever a fragment combination appears, it carries a **FRAG** badge: on the stored
version tiles, and on the staged chip when you add it to a word. The badge's
tooltip spells out the part and note.

### How a word gets its combination list — staging

You build the list by clicking, as you work. Two ways in:

- **The save button's mode.** The `▾` beside *Save selection* picks what that
  button **is**, it doesn't fire anything itself:

  | Mode | Button reads | One click does |
  |---|---|---|
  | `Save selection` (default) | Save selection | saves to the library |
  | `Save & add to word` | Save & add | saves **and** stages the combination |

  The chosen mode ticks in the menu, relabels the button, and persists — so the
  common case is one click, and the label always says which one you're in. Set it
  to *Save & add to word* while building a word and every save stages itself.
- **+ on a stored version** — after *Find this pair*, each version tile has a `+`
  in its top-left corner (`×` to delete is still top-right, deliberately the
  opposite corner). Adds that exact version.

Staged combinations appear as **green chips under the word field**, each with an
`×` to drop it. A staged version's tile also picks up a green border, so the state
is visible from both places it can be changed.

**The letters in a chip are typing keys.** Clicking `রু` or `ক` inserts that letter
into the field you last focused — by default the dataset word. A chip already holds
exactly the letters the word is being built from, so it's a shorter reach than the
keyboard *and* it can't pick a lookalike letter. Each letter inserts on its own; the
`↔` between them is only a separator. Combining marks are shown against a dotted
circle (`◌ী`) and insert bare, same as on the keyboard — and it goes through the
same insertion path as the keyboard, so it fires a real `input` event too. Typing
word 2 this way updates the AMBIGRAM/SYMBIOTOGRAM tag live, the same as typing it
on the OS keyboard.

Unlike a keyboard key, a chip letter doesn't swallow `mousedown` — the chip around
it is the drag handle, so a drag that starts on a letter still moves the chip.

**Drag the chips to reorder them.** Their order *is* the word's reading order —
it's what goes into the `combinations` column — and you rarely build a word
strictly left to right, so it has to be fixable after the fact. Dropping on the
**left half** of a chip puts it before, the **right half** after, so a chip can
reach either end rather than only swapping with a neighbour. Each chip's tooltip
gives its position (`#1 in this word`). The order persists with the chips.

**Save selection as word** then writes them into that word's row and clears the
staging list for the next word. A duplicate word save keeps the list, since
nothing was recorded.

The chips also come *back*: `✎` on a saved word restages that word's combinations
for correction — see [Panel: correcting a saved word](#panel-correcting-a-saved-word).

Chips are staged per *version*, not per pair: the row links to a specific
`combinations/<key>.<variant>.svg`, and a pair can hold several renderings. Adding
the same version twice is refused (with a message); staging two different versions
of one pair is allowed, because using two renderings is a real thing to do.

The list persists in the panel's `localStorage` (as does the save mode), so
closing the panel or restarting Illustrator part-way through a word doesn't lose
it. Corrupt stored state is ignored rather than breaking the panel.

**Nothing is inferred from the document.** The tempting alternative — scanning the
layer for the `amb_<a>_<b>` group names the reuse loop applies — only finds
anything when *every* pair was placed from the library, and finds nothing at all
for a word drawn by hand. Clicks are data; group names are a guess. A word saved
with nothing staged reads `combination_count = 0` rather than something wrong.

`source_word` is still recorded on each combination as provenance, but it no
longer drives anything.

### Saving a word

**Save selection as word**: type the word, select the finished ambigram, click.
One button, and the same export route the pair save uses — so there is one path to
get right rather than two, and it's the one already proven on this machine.

**From name** prefills the word field from the selected group's own name, falling
back to the layer it sits on. It's only a shortcut; the field is what gets saved,
and an unnamed selection just means typing.

The layer is still recorded as provenance in the `layer` column, even though
nothing keys off it.

## Why the export flashes a document at you

Illustrator has no "export selection" call. The route is to duplicate the art into
a temp document, export that, and close it — and `app.documents.add()` both creates
**and activates** that document, so the screen visibly switches away and back.
There is no supported way to create a hidden document from ExtendScript.

That happens on every pair save and every word save. The word save costs two of
them, since SVG and PNG are separate calls.

It is worth fixing and hasn't been. Two things would help, in order of payoff:

1. **Read the geometry off the DOM instead.** `pathPoints` are readable without any
   document, so an SVG can be written directly — no switch, no file I/O. The catch
   is that it must bail out for anything it can't reproduce exactly (live text,
   placed images, clipping masks, gradients, meshes) and defer to Illustrator's own
   exporter, because emitting partial geometry would quietly put the wrong artwork
   in the dataset.
2. **One temp document for both formats** in the word save, instead of two.

Neither is implemented. Ask if the flashing gets annoying enough to be worth it.

## How the install works, and the portable case

[Install](#install) is the short version. This is what it's doing and why the
portable case needs anything special.

A CEP panel is installed by putting its folder where CEP scans, and allowing
unsigned extensions. On a normal install that's `%APPDATA%\Adobe\CEP\extensions`
(Windows) or `~/Library/Application Support/Adobe/CEP/extensions` (macOS), plus
`PlayerDebugMode` in `HKCU\Software\Adobe\CSXS.<n>` or the `com.adobe.CSXS.<n>`
defaults domain.

A **portable build** (Turbo Studio / Xenocode repack) virtualises both the
filesystem and the registry, so neither of those reaches it. `npm run setup
--portable` handles the difference:

1. Links `plugin/` into the sandbox path that maps to CEP's real system-wide scan
   folder:
   `Sandbox\<app>\roaming\modified\@PROGRAMFILESCOMMONX86@\Adobe\CEP\extensions\com.niaz.ambigram`
   → `C:\Program Files (x86)\Common Files\Adobe\CEP\extensions\…` inside the
   portable. That folder already holds Adobe's own CEP extensions
   (`com.adobe.ccx.start`, `com.adobe.ccx.fnft`), which is the proof CEP scans it.
2. Sets `PlayerDebugMode=1` in the **real** `HKCU\Software\Adobe\CSXS.10…13`. The
   sandbox's CEP runtime is **CSXS.12** (readable in `roaming\xregistry.bin`, where
   the key exists but is empty). The value has to come from the real hive and be
   picked up through the sandbox's registry merge — there is no supported way to
   inject a value into `xregistry.bin`.
3. Verifies `CSXS/manifest.xml` is readable *through* the install path, because a
   folder CEP can't read a manifest in is a folder CEP skips.

A **link install means panel edits are live** — reload the panel and they're in.
There is nothing to re-run. (Only `--copy` installs are snapshots, and those are
refreshed by re-running setup.)

Start the service and launch a portable Illustrator together with:

```bash
npm run launch
```

It brings the service up first and waits for `/health`, because the panel pings on
load — so the panel opens green instead of needing a manual re-ping. It reads
`AMBIGRAM_PORTABLE`, or takes `-Portable "<dir>"`.

Because `Folder.temp` is virtualised inside the sandbox, it's worth stating why
that's harmless: `host/ambigram.jsx` both *writes and reads* its temp SVG on the
same side of the boundary and hands the content to the panel as a string over
`evalScript`. No file crosses between the sandbox and the Node service — only
HTTP on loopback does.

### If the panel doesn't appear

In likelihood order:

First, ask setup what it thinks:

```bash
npm run setup -- --check
```

That distinguishes "not installed" from "installed but the debug flag didn't take".
Then, in likelihood order:

1. **Illustrator wasn't fully quit** before installing — CEP reads the extension
   folder once at startup. Quit it completely, not just the document.
2. **The debug flag didn't take.** Without it CEP refuses an unsigned extension
   *silently*. `--check` reports this. On a **portable** build this is the one
   genuinely uncertain step: if the sandbox isolates `HKCU\Software\Adobe` instead
   of merging it, CEP inside never sees the flag. The fix is to sign the extension
   into a ZXP with a self-signed certificate (Adobe's `ZXPSignCmd`), after which no
   flag is needed.
3. **Wrong scan folder** — on a portable build try
   `npm run setup -- --portable "<dir>" --per-user`.
4. **The link wasn't followed** — try `npm run setup -- --copy`.

To tell 1 from 2: with the panel installed, `http://localhost:8089` in a browser
serves DevTools for it while Illustrator runs (`plugin/.debug`). If that port
answers, CEP loaded the extension and the problem is in the panel, not the install.

For the record, CEP panels do run in Illustrator 2026: Adobe's own CC Libraries
panel declares `<Host Name="ILST" Version="[29.2,99.9]" />`.

## Panel: finding a pair

**Find** adapts to how much you've typed:

| Filled in | What it does |
|---|---|
| both letters | every stored version of that one pair |
| **one letter** | **every pair that uses it** |
| neither | says so, rather than dumping the library |

One-letter search exists because with a few hundred pairs the *second* letter is
the part you don't remember. A unit matches if it **equals or contains** what you
typed — so `আ` reaches `আম` and `ছের` as well as bare `আ` — and exact matches sort
first so the precise answer is never buried under partials.

Search results are the same tiles, so flip, `+`, `×` and click-to-place all work
on them. The caption shows the **pair** rather than the version number, since a
version number means nothing when the results span two hundred pairs. Each tile
carries its own pair, so placing or staging from a search uses the right one.

For reference, on this library: `আ` → 10 pairs, `া` → 49 pairs / 55 versions (22
exact, the rest partial matches like `বা` and `ছের`).

## Panel: flipping, and what loads when

**Every section collapses.** Pair, Dataset, Find pairs (left column), the keyboard
(right column) and
Diagnostics are all `<details>`; which ones you left open is remembered, so the
panel comes back the way you had it instead of re-expanding everything.

**The word list loads on demand.** *Show words* fetches and draws it; pressing it
again puts it away. It isn't loaded when the panel opens, because every row
carries a base64 thumbnail — already six figures of JSON at fourteen words, and
growing. Only the font names are fetched on open (`GET /fonts`), which is a
handful of short strings.

**Thumbnails flip.** Every stored version and every saved word has a `⟳` in its
bottom-left corner. It turns the thumbnail 180° so you can read the other way up
without placing anything — and a flipped tile **places flipped**:

- a pair placed flipped is named for the reversed reading, `amb_খ_ক`
- a word placed flipped gets `_flipped` on its group name, and the status line
  names the reading going down — for a symbiotogram, that's `word_2`

The turn is done by Illustrator's own `rotate()` after the group is placed, not by
rewriting the SVG, so the stored geometry is never re-parsed or re-rounded. The
group is rotated *before* it's centred, since rotating changes its bounding box.

Tile controls sit in different corners on purpose, so a misaimed click can't delete
what you meant to flip. Verified 15×15 px each with no overlap:

| Corner | Version tile | Word tile |
|---|---|---|
| top-left | `+` stage it | `✎` correct it |
| top-right | `×` delete | `×` delete |
| bottom-left | `⟳` flip | `⟳` flip |

## Panel: correcting a saved word

A dataset gets typos — the wrong word text, a font typed two ways, a combination
staged that wasn't used in the end. **`✎` on a word tile** loads that row back into
the dataset fields: word 1, word 2, the font, and its combinations restaged as green
chips in the word's own reading order, fragment badges included. Fix them and press
**Save changes**; it writes back to that same row.

This exists because a mistake used to be *permanent*. Re-saving the same artwork
fingerprints identical, so `POST /word` reports `duplicate` and changes nothing —
the only way to fix a typo was to delete the row, losing its created date and its
design number.

- **The artwork is never touched.** The `.svg`, `.png`, thumbnail and geometry hash
  are carried across, and `created` with them. This edits the record *of* a drawing,
  not the drawing. A redrawn word is a different design and gets its own numbered
  row — that's what `-2` is for.
- **Renaming follows.** The id is derived from word 1 / word 2 / font, so changing
  any of them moves the three files to match. A name already in use gets `-2` rather
  than overwriting anything, and the sheet is rewritten.
- **A blank word 2 is a real edit**, taking a symbiotogram back to an ambigram. On an
  ambigram the stored `word_2` is only a repeat of `word_1`, so it loads *blank* —
  echoing it back would make every ambigram a symbiotogram of itself. (That was a
  real bug: correcting `amb_প্রকস` to প্রকাশ produced `sym_প্রকাশ_প্রকস`. Caught by the
  store tests, which is why they assert the id rather than just the fields.)
- **Only one save button is live at a time.** While a correction is open, *Save
  selection as word* is disabled and an amber bar names the row being written; the
  tile itself is outlined amber too. Offering both is how you get a duplicate
  instead of a correction.
- **It survives a panel reload.** The target row persists next to the staged chips —
  otherwise a reload mid-correction would silently turn "update this row" into "add
  another one". Deleting the row being corrected leaves edit mode.
- The fields can't be emptied: an edit that would blank the word or the font is
  refused before anything is written, because the row on disk is already valid.

Plain-clicking a tile still places the word on the artboard; `✎` doesn't.

## Panel: layout

**Two columns**, side by side from about **290 px** of panel width up:

| Column | Holds |
|---|---|
| left | Pair, Dataset — finished word, Find pairs in a word |
| right | Bangla keyboard |

Diagnostics stays full width underneath. The keyboard sits *beside* the word field
rather than below it, so typing a word no longer means scrolling between the two.

The 290 px threshold is the point: a docked CEP panel is only ~310 px wide, so the
columns are sized from the **narrowest** thing in each — 128 px, which is the letter
row (two 52 px fields, the 12 px ↔, two 6 px gaps) and four keyboard keys. A basis
picked for comfort instead wraps back to one column at panel width, which defeats
the whole arrangement. Everything else in either column — buttons, variant tiles,
the font combobox — wraps on its own.

It's flex-wrap on a flex-basis, not a media query: a media query measures the
*viewport* while these columns measure their container, and the panel is resized
freely.

Measured, with every section open and fragment details showing: two columns and no
horizontal overflow at 290/300/310/325/360/420/520/700 px, wrapping to one at 280.

## Panel: on-screen Bangla keyboard

The panel has a click-based Bangla keyboard, so no OS Bangla layout is needed and
units can be composed by hand. Three tabs:

| Tab | Contents |
|---|---|
| বর্ণ | **স্বর** vowels (অ আ ই …), **ব্যঞ্জন** consonants incl. ড় ঢ় য় ৎ, **কার** vowel signs + ং ঃ ঁ + **্** (hasanta), **ফলা** jo/ro/bo/mo/no-fola and reph (র্) |
| যুক্ত | 38 common conjuncts (ক্ষ জ্ঞ ঙ্গ প্র …) |
| ১২৩ | Bangla digits |

Those four letter groups **share one tab**, each under its own small heading.
Typing a Bangla word moves between vowels, consonants, matras and folas
constantly, and a tab switch per letter was the slowest part of using this — a
conjunct like প্র is now three clicks on one tab. যুক্ত and ১২৩ keep their own tabs:
they're occasional, and যুক্ত alone is 38 wide keys that would bury the rest.

The groups are still separate *in the data* (`KB_GROUPS`); the tabs are a view
over them (`KB_TABS`), so the letter inventory can be regrouped without retyping
any of it.

Notes on behaviour:

- Keys type into whichever field you last focused — **dataset word**, **word**,
  **letter A**, **letter B** or **reads as**. The current target is shown next to
  the "Bangla keyboard" header, **and the field itself gets a blue outline** —
  two signals rather than one, because the header text sits in the opposite
  column from the field in the two-column layout and is easy not to notice.
  It starts on the **dataset word**, the field being filled while combinations
  are staged.
- **Typing this way fires the field's real `input` event**, not just its value.
  Without that, anything that reacts to typing — the fragment-detail label, and
  the AMBIGRAM/SYMBIOTOGRAM tag — would silently go stale whenever text arrived
  from a virtual key instead of the OS keyboard: the value was correct, nothing
  watching it found out. That's a real incident, not a hypothetical one — see
  [Two kinds of piece](#two-kinds-of-piece).
- Combining marks are *labelled* against a dotted circle (◌া, ◌্) but insert
  bare, which is the standard way to show a mark in isolation.
- Insertion respects the caret, so consonant + ্ + consonant can be typed
  straight through to build any conjunct not on the যুক্ত tab.
- Backspace deletes one **code point**, not one UTF-16 unit — so you can peel a
  hasanta back off a half-built conjunct.
- Verified: all 115 insertable strings are inside the Bengali block
  (U+0980–U+09FF), and the grid reflows with no horizontal overflow — 4 key columns
  in the narrow side-by-side layout (290–325 px panel), 5 at 360 px, 7 at 520 px,
  10 at 700 px. Keys stretch to fill, so a wider panel gets wider keys rather than
  a gap at the end.
- Key rows are deliberately tight (26 px minimum, 3 px padding, the glyph still at
  16 px). Four groups share the বর্ণ tab, so at four keys per row it is ~22 rows —
  every pixel of row height costs 20 px of scrolling. As it stands স্বর, ব্যঞ্জন and
  কার all start within a 600 px-tall panel.

Because `/suggest` segments on grapheme clusters, a word's units come out as
কা, বাং, র্ক etc. (matras and reph stay attached). If you want to pair a *bare*
consonant instead, type it directly into the letter fields with the keyboard —
the fields are free-form, which is what keeps pairing fully manual.

## Layout

```
src/
  server.js    Express service (endpoints above)
  lib.js       pairing file I/O + index + schema + loose combination SVGs
  words.js     finished-word store (svg + png + metadata)
  sheets.js    the two tracking CSVs, derived from disk
  match.js     transform → normalize → Chamfer → Hungarian → fit_score
  svgpath.js   SVG path parsing / flattening to point samples
  segment.js   permissive Bangla segmentation + pair enumeration
  fingerprint.js  geometry hash — the duplicate test for pairs and words
  thumb.js     SVG data-URI thumbnails (no native deps)
test/
  svgpath.test.js    SVG parser against real Illustrator output
  variants.test.js   pair variants, dedup, legacy migration
  dataset.test.js    words + sheets (CSV quoting, BOM, combination links)
  panel-harness.js   runs the real plugin/index.js in a DOM stub
  keyboard.test.js   Bangla keyboard behaviour, via that harness
  staging.test.js    staging chips, save-mode selector, flip, on-demand loading
  host.test.js       ExtendScript: parses, stays ES3, every call has a definition
demo/
  glyphs.js         synthetic test glyphs (honest stand-ins, not real fonts)
  matcher.demo.js   prints real fit_scores
  service.demo.js   end-to-end HTTP checks, including the dataset routes
plugin/
  CSXS/manifest.xml   CEP extension manifest (host ILST)
  .debug              remote-debug port 8089 → DevTools for the panel
  index.html          panel UI
  index.js            panel logic: probe buttons + service calls
  cep-shim.js         minimal evalScript bridge (no full CSInterface.js needed)
  host/ambigram.jsx   ExtendScript: env/selection probes, export SVG, place SVG
tools/
  setup.mjs             install/check/uninstall the panel — normal or portable
  audit-sheets.js       trace every path the sheets name, verify the files
  migrate-names.js      reindex + rename to the current scheme, print before/after
  verify-rename.js      compare a migrated library against a backup, by content
  serve-panel.js        serve plugin/ in a browser, for layout work
  launch-portable.ps1   start the service, then a portable Illustrator (Windows)
```

ExtendScript is **ES3** — no `let`/`const`, arrow functions, `JSON`, or
`Array.map`. Violating that fails silently or returns `EvalScript error.`
"# Bangla-ambigram-illustrator-panel" 
