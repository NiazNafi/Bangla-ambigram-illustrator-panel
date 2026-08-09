# Bangla Ambigram Tool — Project Handoff

> This file is the full context for building the tool. It was written to hand off from a
> planning conversation to a Claude Code session. Read it top to bottom before starting.
> When you (Claude Code) begin, confirm the two OPEN QUESTIONS at the bottom with the user
> if they haven't already answered them — they block real code.

---

## 1. Who this is for / what we're building

The user is a Bangla ambigram artist producing **thousands** of ambigrams. They work in
**Adobe Illustrator 2026** (legit license). They want to stop re-solving the same
letter-pair problems by hand every time.

The tool is a **pairing library + suggestion system** wired into Illustrator:

- Make an ambigram for a word once in Illustrator.
- Save each letter-pair combination (the vectors + how it was transformed) to a library.
- Next time they type a word, the tool tells them which pairs they already have and lets
  them drop the saved vectors straight onto the artboard.
- Over thousands of words the library saturates: new words become mostly assembly plus a
  few novel pairs.

An "ambigram pair" = two Bangla letters whose glyphs are designed so that one reads as the
other under a transform (almost always **180° rotation**).

---

## 2. Core data model

### 2a. Glyphs decompose into named strokes (NOT atomic characters)

The unit of storage is a **stroke set with a transform**, not a character. This is what makes
partial glyphs representable. Example: অ is not one atom, it's something like
`{matra_bar, left_bowl, right_hook, vertical_stem}`.

A **partial glyph** ("অ except the straight line") is just a **subset of stroke IDs** over a
base glyph — e.g. `{matra_bar, left_bowl, right_hook}` with `vertical_stem` excluded. Never
store a mutated character; store the base glyph once and reference stroke subsets. Keeps the
dataset normalized.

```
Glyph {
  id: "অ",
  strokes: [
    { id: "অ.matra",  path: <svg/bezier>, bbox: [...] },
    { id: "অ.bowl_l", path: <...> },
    { id: "অ.stem_v", path: <...> },   // "the straight line"
    { id: "অ.hook_r", path: <...> },
  ]
}
```

### 2b. A pairing is a rendered-form correspondence

Not "অ ↔ প" as characters. An entry stores which strokes are drawn, the transform, the
target reading, and how strokes map across — including **unmatched strokes** logged
explicitly (matters for validation; don't silently drop them).

```
AmbigramPair {
  id, source_strokes[], transform, target,
  stroke_map: [ {from, to}, ... ],
  unmatched_source[], unmatched_target[],
  fit_score
}
```

### 2c. Two granularities, same schema

- **Whole-letter pairs** (`প|অ`) — the fast path, what the panel suggests first.
- **Fragment pairs** (stroke-subset level) — for recombining when a whole-letter pair
  doesn't fit a new word's context.

Distinguish with a field `granularity: "letter" | "fragment"` plus the stroke-ID list.

---

## 3. Pairing library (on-disk format)

Cache key is **direction-independent**: sort the two letters and join with `|`, so `অ→প`
and `প→অ` resolve to the same entry (`keyOf(a,b) = [a,b].sort().join("|")`).

```
~/ambigram-lib/
  index.json            # fast lookup table, loaded by the panel
  pairings/
    প|অ.json            # geometry + transform + metadata + thumbnail
    র|য.json
    ...
```

Each pairing JSON stores the actual SVG paths (Illustrator-ready) plus a base64 PNG
thumbnail so the panel previews without re-rendering.

```json
{
  "key": "প|অ",
  "letters": ["প", "অ"],
  "granularity": "letter",
  "transform": { "type": "rotate", "deg": 180, "center": [0, 0] },
  "svg": "<g>...paths for the pair...</g>",
  "thumb": "data:image/png;base64,...",
  "fit_score": 0.87,
  "source_word": "প্রকাশ",
  "created": "2026-07-25",
  "approved": true
}
```

---

## 4. Architecture

```
Illustrator 2026
  └─ UXP plugin (panel: type word → suggestions → place vectors)
        └─ talks to a local Node service on localhost (e.g. :3179)
              ├─ file I/O (pairing library)
              ├─ stroke matcher (Hungarian assignment + Chamfer/Hausdorff distance)
              └─ thumbnail rendering
```

**Why a separate local Node service instead of doing it all in the panel:** UXP's file
access is sandboxed and its JS runtime is limited (not full Node). The matcher wants real
Node modules (Hungarian algorithm, SVG parsing) and disk access. So keep the **panel thin**
(UI + Illustrator DOM manipulation) and let **Node** do math + disk. Panel calls it over
`fetch` to localhost.

**Platform decision:** ~~Illustrator 2026 → use **UXP** (not CEP — CEP is deprecated). UXP for
Illustrator is solid by the 2026 version.~~

> **CORRECTED 2026-07-28 — this was backwards.** Illustrator has **no public UXP**. Adobe
> uses UXP internally for a few built-in Illustrator features, but there is no public API, no
> developer docs, and no announced timeline for third parties; `developer.adobe.com/illustrator/uxp/`
> 404s. That is why **Illustrator never appears in UDT** — the host isn't there. UXP shipped
> publicly for Photoshop (2021) and InDesign (2022) only.
>
> **Actual platform: CEP + ExtendScript.** CEP is the only public option for a persistent
> Illustrator panel in 2026, and Adobe has *not* signalled CEP deprecation for Illustrator.
> When UXP shipped for Photoshop, CEP kept loading for years afterward. Document work is done
> in ExtendScript (`host/ambigram.jsx`) called from the panel via `evalScript` — a
> better-documented and more stable API surface than UXP would have been. The C++ SDK is only
> needed for perf-critical work or custom file formats.
>
> This does **not** change the architecture above: the panel stays thin and the local Node
> service still does math + disk. That split matters *more* under CEP, since CEP's bundled
> Node is far too old to run the ESM/Node-24 matcher.

---

## 5. The matcher

After applying the transform, compare stroke subsets **geometrically**:
- **Chamfer distance** or **Hausdorff distance** between transformed source paths and
  candidate target paths.
- **Hungarian algorithm** (bipartite assignment) to find the best stroke-to-stroke mapping
  and its total cost. `fit_score` falls out of this.

Whether this is curve-distance vs. point-set matching depends on whether strokes are stored
as vector paths (SVG/Bézier) vs. raster/point-clouds — see open questions.

---

## 6. The two workflow loops

### Save loop (finishing a word)
1. User finishes a pair group in Illustrator, selects it.
2. Hits **Save Pairing** in the panel.
3. Panel reads the two letters from a **layer/group naming convention** `amb_<a>_<b>`
   (e.g. `amb_প_অ`) — if present, skip the prompt entirely; else prompt. (Eliminating this
   one dialog compounds over thousands of words — important.)
4. Exports selection as SVG, computes/confirms the transform, renders a thumbnail, writes
   `প|অ.json`, updates `index.json`. ~3 seconds, no context switch.

### Reuse loop (starting a word)
1. User types a word in the panel.
2. Panel decomposes it into the letter pairs the ambigram needs (see `decomposeToPairs` +
   OPEN QUESTION 1).
3. Shows chips: green = have it, gray = new.
4. Click a green one → stored vectors drop onto artboard, already grouped and named
   `amb_<a>_<b>` so re-saving stays clean.
5. Build new pairs by hand → save → library grows.

---

## 7. Build order

**Can be built AND tested in a Linux env with no Illustrator (do these first, verified):**
1. Pairing library — folder structure, JSON schema, `index.json`, save/load.
2. Node service — `/save`, `/suggest`, `/pairing/:key`, actually running.
3. Stroke matcher — Hungarian + Chamfer over SVG paths, with test glyphs so we see it
   score a পঅ pair for real.
4. `decomposeToPairs` — depends on OPEN QUESTION 1.
5. Thumbnail rendering from SVG.

**Written here, but only the USER can test (in UDT with Illustrator open):**
6. UXP plugin — `manifest.json`, panel UI, the fetch calls, and the two Illustrator DOM
   helpers below.

**Start narrow:** before building the whole panel, get ONE loop working — a minimal UXP
test plugin that proves **select → export SVG → read it back** in Illustrator. This is the
riskiest unknown; de-risk it first.

---

## 8. Known-uncertain area (needs real-device verification)

The two helpers `exportSelectionSVG()` and `placeSVGOnArtboard()` do the document work. Per
the correction in §4 these are **ExtendScript**, not UXP — implemented in
`plugin/host/ambigram.jsx`. Still verify on-device; don't trust from-memory API calls:

- **Export:** Illustrator has no "export selection as SVG" call. The reliable route is
  duplicate selection → temp document → fit artboard to art → `doc.exportFile(file,
  ExportType.SVG, new ExportOptionsSVG())` → read the file back → close temp doc unsaved.
  Set `fontType = SVGFontType.OUTLINEFONT` so letterforms stay real vectors rather than text
  depending on an installed font.
- **Place:** `doc.groupItems.createFromFile(file)` imports vector art as a group — confirm it
  exists on this build (the probe reports it).

**Testing is human-in-the-loop:** the coding environment cannot see inside Illustrator. The
user loads the CEP panel (see README) and reports what happened ("panel loads but export
throws X"). Keep everything on a **git repo** so experiments roll back cleanly.

---

## 9. Skeletons to start from

### manifest.json (UXP) — **SUPERSEDED, see §4 correction**
> Illustrator has no public UXP. The real manifest is `plugin/CSXS/manifest.xml` (CEP).
> Kept only for reference.
```json
{
  "manifestVersion": 5,
  "id": "com.you.ambigram",
  "name": "Ambigram Library",
  "version": "1.0.0",
  "host": { "app": "illustrator", "minVersion": "29.0" },
  "requiredPermissions": {
    "localFileSystem": "fullAccess",
    "network": { "domains": ["http://localhost:3179"] }
  },
  "entrypoints": [
    { "type": "panel", "id": "ambigramPanel",
      "label": { "default": "Ambigram Library" },
      "minimumSize": { "width": 260, "height": 400 } }
  ]
}
```

### Node service (Express) — endpoints
```javascript
import express from "express";
import fs from "fs/promises";
import path from "path";
import { hungarian } from "./match.js";   // the matcher

const LIB = path.join(process.env.HOME, "ambigram-lib");
const app = express();
app.use(express.json({ limit: "10mb" }));

const keyOf = (a, b) => [a, b].sort().join("|");

app.post("/save", async (req, res) => {
  const { a, b, svg } = req.body;
  const key = keyOf(a, b);
  const thumb = await renderThumb(svg);
  const entry = {
    key, letters: [a, b], granularity: "letter",
    transform: { type: "rotate", deg: 180, center: [0, 0] },
    svg, thumb, created: new Date().toISOString().slice(0, 10), approved: true
  };
  await fs.writeFile(path.join(LIB, "pairings", `${key}.json`), JSON.stringify(entry));
  await updateIndex(key, entry);
  res.json({ ok: true, key });
});

app.post("/suggest", async (req, res) => {
  const { word } = req.body;
  const needed = decomposeToPairs(word);          // OPEN QUESTION 1
  const index = JSON.parse(await fs.readFile(path.join(LIB, "index.json"), "utf8"));
  const pairs = needed.map(({ a, b }) => {
    const key = keyOf(a, b);
    const hit = index[key];
    return { key, have: !!hit, thumb: hit?.thumb, fit: hit?.fit_score };
  });
  res.json({ pairs });
});

app.get("/pairing/:key", async (req, res) => {
  const p = path.join(LIB, "pairings", `${req.params.key}.json`);
  res.json(JSON.parse(await fs.readFile(p, "utf8")));
});

app.listen(3179);
```

### Panel — core ops (UXP JS)
```javascript
const { app } = require("illustrator");

async function savePairing() {
  const sel = app.activeDocument.selection;
  if (!sel.length) return alert("Select the glyph pair first");
  const name = sel[0].name || sel[0].parent?.name || "";
  const m = name.match(/^amb_(.+)_(.+)$/);
  const [a, b] = m ? [m[1], m[2]] : await promptForLetters();
  const svg = await exportSelectionSVG();          // NEEDS DEVICE VERIFICATION
  await fetch("http://localhost:3179/save", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ a, b, svg })
  });
}

async function suggest(word) {
  const res = await fetch("http://localhost:3179/suggest", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ word })
  });
  const { pairs } = await res.json();
  renderChips(pairs);   // green if have, gray if not; click → placePairing(key)
}

async function placePairing(key) {
  const res = await fetch(`http://localhost:3179/pairing/${encodeURIComponent(key)}`);
  const { svg } = await res.json();
  await placeSVGOnArtboard(svg, key);              // NEEDS DEVICE VERIFICATION; names group amb_<a>_<b>
}
```

---

## 10. OPEN QUESTIONS (resolve with the user before/at start — these block real code)

**Q1. Letter correspondence.** When building an ambigram for a word, how do letters pair up?
- Fixed rule (e.g. first↔last mirrored: for প্রকাশ, প pairs with শ, etc.)? →
  `decomposeToPairs` is a clean function.
- Decided per word by eye? → needs a manual-override UI, and `decomposeToPairs` becomes a
  suggestion the user edits.
This also has to handle Bangla specifics: conjuncts/juktakkhor (প্র), matras/vowel signs,
and whether those count as units. Clarify.

**Q2. Fragments now or later?** Whole-letter pairs (`প|অ`) for the 90% case first, with the
fragment case ("অ minus the straight line") as phase 2? Or fragment support baked in from
the start? Recommendation: whole-letter first, fragments phase 2 — but confirm.

**Q3. Stroke storage format** (affects the matcher): vector paths (SVG/Bézier) → curve
distance; or raster/point-clouds → point-set matching. Likely SVG since the source is
Illustrator, but confirm.

**Q4. Suggestion ranking:** just "have / don't have," or rank by `fit_score` from the
matcher?

---

## 11. Suggested first Claude Code session

1. `git init` and commit this file.
2. Build items 1–3 from the build order (library + Node service + matcher) with test glyphs,
   and actually run them — get a real `fit_score` on a test পঅ pair printed to console.
3. Generate the UXP test plugin (manifest + minimal panel) whose only job is
   select → export SVG → read it back. Hand it to the user to load in UDT and report results.
4. Iterate the two DOM helpers based on what the user reports from UDT.

Environment notes: needs Node.js (LTS). The user is on Illustrator 2026 + will install the
UXP Developer Tool (UDT) from the Creative Cloud desktop app to load/debug the plugin.
