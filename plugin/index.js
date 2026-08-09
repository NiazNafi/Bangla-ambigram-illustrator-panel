/*
 * Ambigram panel (CEP).
 *
 * Two loops, per the design:
 *   SAVE  — finish a pair in Illustrator, store geometry + transform in the library.
 *   REUSE — type a word, see which pairs already exist, click one to drop it in.
 *
 * Pairing is FULLY MANUAL: the panel never guesses which letter maps to which.
 * It offers every unordered pair of the word's units and marks what's on disk.
 *
 * Panel stays thin — math and disk live in the Node service on :3179, because
 * CEP's bundled Node is far too old to run the ESM/Node-24 matcher.
 */

var SERVICE = 'http://localhost:3179';

var $ = function (id) { return document.getElementById(id); };
var logEl = $('log');

function log() {
  var parts = [];
  for (var i = 0; i < arguments.length; i++) {
    var a = arguments[i];
    parts.push(typeof a === 'string' ? a : safeStringify(a));
  }
  logEl.textContent += parts.join(' ') + '\n';
  logEl.scrollTop = logEl.scrollHeight;
}
function safeStringify(o) {
  try { return JSON.stringify(o, null, 2); } catch (e) { return String(o); }
}
function setStatus(el, msg, kind) {
  el.textContent = msg;
  el.className = 'status' + (kind ? ' ' + kind : '');
}
// Surface diagnostics automatically when something goes wrong.
function openDiag() { $('diag').open = true; }

/*
 * Call an ExtendScript function. Host functions return 'OK:<payload>' or 'ERR: msg'.
 * Resolves with the payload, or throws with the host's message.
 */
async function host(expr) {
  var res = await CEP.evalScript(expr);
  if (res === undefined || res === null || res === '') {
    throw new Error('empty response from ExtendScript (' + expr + ')');
  }
  if (res.indexOf('OK:') === 0) return res.slice(3);
  throw new Error(res.replace(/^ERR:\s*/, ''));
}

async function service(path, opts) {
  var res = await fetch(SERVICE + path, opts);
  var body = await res.json();
  if (!res.ok) throw new Error(body && body.error ? body.error : 'HTTP ' + res.status);
  return body;
}

// ---------------------------------------------------------------- geometry check

/*
 * Guard against silently losing strokes on export. Illustrator merges paths that
 * share styling into one <path> with several "M" subpaths, so element count alone
 * is misleading — compare SUBPATHS against the selected path count.
 */
function svgGeometry(svg) {
  var ds = [];
  var re = /<path[^>]*\bd\s*=\s*"([^"]*)"/gi;
  var m;
  while ((m = re.exec(svg)) !== null) ds.push(m[1]);
  var subpaths = 0;
  for (var i = 0; i < ds.length; i++) {
    var mm = ds[i].match(/[Mm]/g);
    subpaths += mm ? mm.length : 0;
  }
  // Other primitives Illustrator may emit instead of <path>.
  var prims = (svg.match(/<(rect|circle|ellipse|line|polyline|polygon)\b/gi) || []).length;
  return { elements: ds.length, subpaths: subpaths, primitives: prims };
}

function parseStats(s) {
  var o = {};
  var parts = s.split(';');
  for (var i = 0; i < parts.length; i++) {
    var kv = parts[i].split('=');
    if (kv.length === 2) o[kv[0]] = parseInt(kv[1], 10);
  }
  return o;
}

/*
 * Compare what's selected against what the SVG contains.
 * Returns { ok, message } — ok=false means geometry may have been dropped.
 */
function compareGeometry(stats, geo) {
  var expected = stats.paths;
  var got = geo.subpaths + geo.primitives;
  var detail = 'selected ' + expected + ' path(s) -> SVG has ' +
               geo.elements + ' <path> element(s), ' + geo.subpaths + ' subpath(s)' +
               (geo.primitives ? ', ' + geo.primitives + ' other primitive(s)' : '');
  if (expected === got) {
    return { ok: true, message: 'geometry intact: ' + detail };
  }
  if (got > expected) {
    // More subpaths than path items is normal (a compound path splits out).
    return { ok: true, message: 'geometry intact (expanded): ' + detail };
  }
  var lost = expected - got;
  var hint = stats.invisible
    ? ' ' + stats.invisible + ' selected path(s) have no fill and no stroke, which Illustrator omits from SVG.'
    : '';
  return { ok: false, message: 'WARNING: ' + lost + ' path(s) missing from the SVG. ' + detail + '.' + hint };
}

// ---------------------------------------------------------------- display helpers

/*
 * A dependent vowel sign or other combining mark shown on its own renders as a
 * stray floating mark. Pair it with a dotted circle for DISPLAY only — the
 * stored letter stays bare.
 */
var COMBINING = 'ঁংঃ়ািীুূৃৄ' +
                'েৈোৌ্ৗ';
function isCombining(ch) { return ch && COMBINING.indexOf(ch) >= 0; }
function displayUnit(u) {
  if (!u) return '';
  return isCombining(u.charAt(0)) ? '◌' + u : u;
}
function pairLabel(a, b) { return displayUnit(a) + '↔' + displayUnit(b); }

// ---------------------------------------------------------------- fragments

/*
 * A combination can be a fragment of either letter, or of both — "অ except the
 * straight line" pairs with something, and the pair is only meaningful if the
 * dataset records that it was partial and which part.
 *
 * One tick per letter, aligned under its field. Ticking reveals which part
 * (beginning / end / other) and a free note.
 *
 * A fragment names ITS LETTER rather than a side, because the pair key is
 * direction-independent — whichever letter was typed first isn't stable across
 * saves, so a positional field would drift out of step with the sheet's columns.
 */
var FRAG_SIDES = [
  { tick: 'fragA', detail: 'fragDetailA', who: 'fragWhoA', part: 'fragPartA', note: 'fragNoteA', letter: 'letterA' },
  { tick: 'fragB', detail: 'fragDetailB', who: 'fragWhoB', part: 'fragPartB', note: 'fragNoteB', letter: 'letterB' },
];

function syncFragUI() {
  for (var i = 0; i < FRAG_SIDES.length; i++) {
    var s = FRAG_SIDES[i];
    var on = $(s.tick).checked;
    $(s.detail).className = 'fragdetail' + (on ? ' on' : '');
    // Label the row with the letter itself once there is one — "প" beats "A".
    var letter = $(s.letter).value.trim();
    $(s.who).textContent = letter ? displayUnit(letter) : (i === 0 ? 'A' : 'B');
  }
}

// The ticked sides, as the server's `fragments` shape. Sides with no letter typed
// are skipped: a fragment that names no letter can't be recorded against one.
function readFragments() {
  var out = [];
  for (var i = 0; i < FRAG_SIDES.length; i++) {
    var s = FRAG_SIDES[i];
    if (!$(s.tick).checked) continue;
    var letter = $(s.letter).value.trim();
    if (!letter) continue;
    out.push({ letter: letter, part: $(s.part).value, note: $(s.note).value.trim() });
  }
  return out;
}

// "প beginning, শ end (upper bowl)" — for tooltips and log lines.
function fragmentSummary(fragments) {
  if (!fragments || !fragments.length) return '';
  var parts = [];
  for (var i = 0; i < fragments.length; i++) {
    var f = fragments[i];
    parts.push(displayUnit(f.letter) + ' ' + f.part + (f.note ? ' (' + f.note + ')' : ''));
  }
  return parts.join(', ');
}

/*
 * Flip control for a thumbnail.
 *
 * An ambigram has two readings and the panel only ever showed one of them. This
 * turns the thumbnail 180° so the other can be checked without placing anything —
 * and a flipped tile PLACES flipped, so the reading you're looking at is the one
 * you get.
 *
 * The turn itself is done by Illustrator when placing (ambPlaceSVG's rotateDeg),
 * not by rewriting the SVG: the stored geometry is never re-parsed or re-rounded.
 */
function flipControl(tile) {
  var el = document.createElement('div');
  el.className = 'vflip';
  el.textContent = '⟳';
  el.title = 'Flip 180° — the tile then places it flipped';
  el.onclick = function (ev) {
    ev.stopPropagation();               // don't place it, just turn it
    setFlipped(tile, !tile._flipped);
  };
  return el;
}

function setFlipped(tile, on) {
  tile._flipped = !!on;
  var cls = tile.className.replace(/\s*flipped/, '');
  tile.className = cls + (on ? ' flipped' : '');
}

// The badge shown wherever a fragment combination appears. Returns null for a
// whole-letter combination, so callers can append unconditionally.
function fragBadge(granularity, fragments) {
  if (granularity !== 'fragment') return null;
  var el = document.createElement('span');
  el.className = 'fragbadge';
  el.textContent = 'FRAG';
  var summary = fragmentSummary(fragments);
  el.title = 'Fragment' + (summary ? ': ' + summary : '');
  return el;
}

(function initFragments() {
  ['fragA', 'fragB'].forEach(function (id) {
    $(id).addEventListener('change', syncFragUI);
  });
  // The detail row is labelled with the letter, so it follows the fields.
  ['letterA', 'letterB'].forEach(function (id) {
    $(id).addEventListener('input', syncFragUI);
  });
  syncFragUI();
})();

// ---------------------------------------------------------------- staged combinations

/*
 * Combinations staged for the NEXT word saved to the dataset.
 *
 * This is what links a finished word to the combinations it was built from, and
 * it is deliberately a list you assemble by clicking — "Save & add to word" on a
 * new combination, + on a stored one. The alternative, reading amb_<a>_<b> group
 * names out of the layer, only works when every pair came from the library and
 * finds nothing for a word drawn by hand.
 *
 * Staged per VARIANT, not per pair: the dataset links to
 * combinations/<key>.<variantId>.svg, and a pair can hold several renderings, so
 * a chip has to know which one. Two different variants of one pair are both
 * allowed; the same variant twice is not.
 *
 * Persisted, because building a word takes longer than a panel reload.
 */
var STAGE_KEY = 'ambigram.stagedCombinations';
var staged = [];

function stageStore() {
  // localStorage is absent in the DOM stub the panel is tested under, and could
  // be disabled in a CEP host; staging must degrade to memory, not throw.
  try { return typeof localStorage !== 'undefined' ? localStorage : null; }
  catch (e) { return null; }
}

function stageLoad() {
  var s = stageStore();
  if (!s) return [];
  try {
    var raw = s.getItem(STAGE_KEY);
    var list = raw ? JSON.parse(raw) : [];
    return Object.prototype.toString.call(list) === '[object Array]' ? list : [];
  } catch (e) { return []; }
}

function stageSave() {
  var s = stageStore();
  if (!s) return;
  try { s.setItem(STAGE_KEY, JSON.stringify(staged)); } catch (e) { /* quota/disabled */ }
}

function stagedIndexOf(key, variantId) {
  for (var i = 0; i < staged.length; i++) {
    if (staged[i].key === key && staged[i].variantId === variantId) return i;
  }
  return -1;
}

function isStaged(key, variantId) { return stagedIndexOf(key, variantId) >= 0; }

/*
 * Add one combination. `letters` is kept alongside the key so a chip can be
 * labelled without a lookup — the key is sorted, so it can't be relied on for
 * which letter was the source.
 */
function stageAdd(combo) {
  if (!combo || !combo.key || !combo.variantId) return false;
  if (isStaged(combo.key, combo.variantId)) {
    // No re-render: nothing changed, and renderStaged() owns the hint — calling
    // it here would immediately overwrite this warning with the count, leaving a
    // duplicate click looking like it did nothing.
    setStatus($('chipHint'), 'Already staged for this word.', 'warn');
    return false;
  }
  staged.push({
    key: combo.key,
    letters: combo.letters || [],
    variantId: combo.variantId,
    label: combo.label || '',
    // Carried so the chip can badge a fragment, and so the word's row records
    // which of its combinations were partial.
    granularity: combo.granularity === 'fragment' ? 'fragment' : 'letter',
    fragments: combo.fragments || [],
  });
  stageSave();
  renderStaged();
  return true;
}

function stageRemove(i) {
  staged.splice(i, 1);
  stageSave();
  renderStaged();
}

/*
 * Move a staged chip to another position.
 *
 * The order matters: the word's `combinations` column is written in this order,
 * and it is meant to be the word's own reading chronology. Getting a combination
 * in the wrong slot is easy — you rarely build a word strictly left to right — so
 * the chips have to be rearrangeable after the fact.
 *
 * `to` is the index the chip should END UP at, after removal. Returns false when
 * the move is a no-op, so callers can skip a re-render.
 */
function stageMove(from, to) {
  if (from === to) return false;
  if (from < 0 || from >= staged.length) return false;
  if (to < 0 || to > staged.length - 1) return false;

  var moved = staged.splice(from, 1)[0];
  staged.splice(to, 0, moved);
  stageSave();
  renderStaged();
  return true;
}

function stageClear() {
  staged = [];
  stageSave();
  renderStaged();
}

/*
 * Replace the whole staging list at once — used when a stored word is loaded for
 * correction, where the chips must end up being exactly that word's combinations
 * rather than whatever was left over from before.
 *
 * Order is preserved because it IS the word's reading order.
 */
function stageSet(list) {
  staged = [];
  (list || []).forEach(function (c) {
    if (!c) return;
    var variantId = c.variantId || c.variant_id;
    if (!c.key || !variantId) return;
    if (isStaged(c.key, variantId)) return;
    staged.push({
      key: c.key,
      letters: (c.letters && c.letters.length === 2) ? [c.letters[0], c.letters[1]] : [],
      variantId: variantId,
      label: c.label || '',
      granularity: c.granularity === 'fragment' ? 'fragment' : 'letter',
      fragments: c.fragments || [],
    });
  });
  stageSave();
  renderStaged();
  return staged.length;
}

/*
 * Drag a chip to another position.
 *
 * HTML5 drag and drop rather than mouse bookkeeping: CEP runs on CEF, so the
 * native events are there, and the browser handles the drag image and autoscroll
 * for free.
 *
 * Which side of the target you drop on decides where it lands — left half means
 * before, right half means after — so a chip can be moved to either end rather
 * than only ever swapping with a neighbour.
 *
 * `dragIndex` is module-level rather than carried in dataTransfer, because
 * dataTransfer.getData() is unreadable during dragover in most engines, and the
 * drop marker has to be drawn during dragover to be any use.
 */
var dragIndex = null;

function makeChipDraggable(chip, i) {
  chip.draggable = true;

  chip.addEventListener('dragstart', function (ev) {
    dragIndex = i;
    chip.className = 'wchip dragging';
    if (ev.dataTransfer) {
      ev.dataTransfer.effectAllowed = 'move';
      // Some engines refuse to start a drag with nothing set.
      try { ev.dataTransfer.setData('text/plain', String(i)); } catch (e) {}
    }
  });

  chip.addEventListener('dragover', function (ev) {
    if (dragIndex === null || dragIndex === i) return;
    if (ev.preventDefault) ev.preventDefault();   // without this, no drop fires
    if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'move';
    chip.className = 'wchip ' + (dropAfter(chip, ev) ? 'dropafter' : 'dropbefore');
  });

  chip.addEventListener('dragleave', function () {
    if (chip.className.indexOf('dragging') < 0) chip.className = 'wchip';
  });

  chip.addEventListener('drop', function (ev) {
    if (ev.preventDefault) ev.preventDefault();
    if (dragIndex === null || dragIndex === i) return;
    var from = dragIndex;
    dragIndex = null;
    /*
     * The target index is read AFTER the dragged chip is notionally removed, so a
     * left-to-right move lands one slot earlier than the raw target index. Getting
     * this wrong makes dropping on the last chip do nothing.
     */
    var to = i;
    if (dropAfter(chip, ev) && from > i) to = i + 1;
    if (!dropAfter(chip, ev) && from < i) to = i - 1;
    stageMove(from, to);
  });

  chip.addEventListener('dragend', function () {
    dragIndex = null;
    renderStaged();      // clears any leftover drop marker
  });
}

// Right half of the chip means "put it after this one".
function dropAfter(chip, ev) {
  if (!chip.getBoundingClientRect || typeof ev.clientX !== 'number') return false;
  var r = chip.getBoundingClientRect();
  return ev.clientX > r.left + r.width / 2;
}

/*
 * One letter of a staged chip, as a key that types into the current field.
 *
 * Deliberately no mousedown preventDefault here (unlike the keyboard keys): the
 * chip itself is draggable, and swallowing mousedown on its letters would stop a
 * drag that starts there. The caret survives anyway — selectionStart is still
 * readable after the field blurs, and kbInsert re-focuses.
 */
function chipKey(unit) {
  var k = document.createElement('span');
  k.className = 'ckey';
  k.textContent = displayUnit(unit);
  k.title = 'Type ' + unit;
  k.onclick = function (ev) {
    if (ev && ev.stopPropagation) ev.stopPropagation();
    kbInsert(unit);
  };
  return k;
}

function renderStaged() {
  var box = $('wordChips');
  box.innerHTML = '';
  staged.forEach(function (c, i) {
    var a = c.letters[0] || c.key.split('|')[0];
    var b = c.letters[1] || c.key.split('|')[1];

    var chip = document.createElement('div');
    chip.className = 'wchip';
    chip.title = 'Combination ' + c.key +
      '\nversion ' + c.variantId + (c.label ? ' (' + c.label + ')' : '') +
      (c.granularity === 'fragment' ? '\nFRAGMENT: ' + fragmentSummary(c.fragments) : '') +
      '\n#' + (i + 1) + ' in this word — click a letter to type it, drag to reorder, × to remove.';

    var chipBadge = fragBadge(c.granularity, c.fragments);
    if (chipBadge) chip.appendChild(chipBadge);

    /*
     * The two letters are TYPING KEYS, not just a label.
     *
     * A staged chip already holds the letters the word is being built from, so it
     * is the shortest path to typing them — closer to hand than finding them on
     * the keyboard, and it can't pick the wrong lookalike. Each letter inserts on
     * its own; inserting the whole chip label would put a "↔" in the word.
     */
    var label = document.createElement('span');
    label.className = 'wlabel';
    label.appendChild(chipKey(a));
    label.appendChild(document.createTextNode('↔'));
    label.appendChild(chipKey(b));
    if (c.label) label.appendChild(document.createTextNode(' ' + c.label));
    chip.appendChild(label);

    var x = document.createElement('div');
    x.className = 'wx';
    x.textContent = '×';
    x.title = 'Remove from this word';
    x.onclick = function () { stageRemove(i); };
    chip.appendChild(x);

    makeChipDraggable(chip, i);
    box.appendChild(chip);
  });

  if (!staged.length) {
    setStatus($('chipHint'), '');
  } else {
    setStatus($('chipHint'),
      staged.length + ' combination(s) staged, in this order — click a letter to type it, drag to rearrange.',
      'ok');
  }
  // Stored versions show whether they're staged, so the state is visible from
  // both places it can be changed.
  markStagedVariants();
}

function markStagedVariants() {
  var tiles = $('variants').children;
  for (var i = 0; i < tiles.length; i++) {
    var t = tiles[i];
    if (!t._combo) continue;
    var on = isStaged(t._combo.key, t._combo.variantId);
    // Rebuilt from both flags: writing 'variant' + staged alone would silently
    // drop a flip the user had turned on.
    t.className = 'variant' + (on ? ' staged' : '') + (t._flipped ? ' flipped' : '');
  }
}

// ---------------------------------------------------------------- pair lookup

/*
 * Show every stored version of the specified pair. This is the reliable route
 * to any pair, including ones a word can never surface (combining marks).
 */
/*
 * With ONE letter filled in, list every pair that uses it.
 *
 * With a few hundred pairs, remembering which second letter you paired something
 * with is harder than remembering the letter itself — so one letter is a search,
 * and two are an exact lookup. Same tiles either way.
 */
async function searchByLetter(letter, quiet) {
  $('variants').innerHTML = '';
  try {
    var res = await service('/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ letter: letter })
    });
    renderSearchResults(res);
    if (!quiet) {
      if (res.count) {
        setStatus($('saveStatus'),
          res.count + ' pair(s) using ' + displayUnit(letter) + ', ' +
          res.variantCount + ' version(s) — click one to place, or fill both letters for one pair.',
          'ok');
      } else {
        setStatus($('saveStatus'),
          'Nothing uses ' + displayUnit(letter) + ' yet.', 'warn');
      }
    }
    log('[search] ' + letter + ' -> ' + res.count + ' pair(s), ' + res.variantCount + ' version(s)');
    return res;
  } catch (e) {
    setStatus($('saveStatus'), e.message, 'err');
    log('[search] ERROR ' + e.message);
    openDiag();
    return null;
  }
}

// What the last Find did, so a refresh after a save or delete repeats it rather
// than silently falling back to something else.
var lastFind = null;

async function findPairs(quiet) {
  var a = $('letterA').value.trim();
  var b = $('letterB').value.trim();
  if (a && b) { lastFind = { mode: 'pair' }; return lookupPair(quiet); }
  if (a || b) {
    var one = a || b;
    lastFind = { mode: 'search', letter: one };
    return searchByLetter(one, quiet);
  }
  $('variants').innerHTML = '';
  lastFind = null;
  if (!quiet) {
    setStatus($('saveStatus'),
      'Type one letter to see every pair using it, or both for a single pair.', 'warn');
  }
  return null;
}

// Repeat whatever the last Find was — used after a save or a delete.
async function refreshFind(quiet) {
  if (lastFind && lastFind.mode === 'search') return searchByLetter(lastFind.letter, quiet);
  return lookupPair(quiet);
}

async function lookupPair(quiet) {
  var a = $('letterA').value.trim();
  var b = $('letterB').value.trim();
  $('variants').innerHTML = '';
  if (!a || !b) {
    if (!quiet) setStatus($('saveStatus'), 'Enter both letters, then Find.', 'warn');
    return null;
  }
  if (!quiet) setStatus($('saveStatus'), 'Looking up…');
  try {
    var out = await service('/lookup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ a: a, b: b })
    });
    renderVariants(out);
    /*
     * A quiet lookup refreshes the tiles WITHOUT touching the status line. It runs
     * straight after a save, and the save's own message is the one worth reading —
     * "Saved … (FRAGMENT …)" or "Staged for the next word". Reporting the version
     * count here would overwrite it a moment after it appeared.
     */
    if (!quiet) {
      if (out.have) {
        setStatus($('saveStatus'),
          pairLabel(a, b) + ': ' + out.variants.length +
          (out.variants.length === 1 ? ' version stored — click to place.' : ' versions stored — click one to place.'),
          'ok');
      } else {
        setStatus($('saveStatus'),
          'No ' + pairLabel(a, b) + ' yet. Build it, select it, then Save selection.', 'warn');
      }
    }
    return out;
  } catch (e) {
    setStatus($('saveStatus'), e.message, 'err');
    log('[lookup] ERROR ' + e.message);
    openDiag();
    return null;
  }
}

/*
 * One stored version, as a tile.
 *
 * Shared by the exact pair lookup and the one-letter search, because they show
 * the same thing — the only difference is what the caption says. In a search the
 * results span many pairs, so the caption has to name the pair; for a single pair
 * that is already on screen, so the caption names the version instead.
 */
function variantTile(out, v, i, showPair) {
    var tile = document.createElement('div');
    tile.className = 'variant';
    // Remembered on the element so staging state can be re-marked without a
    // re-render, and so + knows exactly which version it is adding.
    tile._combo = {
      key: out.key, letters: out.letters, variantId: v.id, label: v.label,
      // So + stages the fragment detail along with the combination.
      granularity: v.granularity, fragments: v.fragments,
    };
    var pa = (out.letters || [])[0] || '', pb = (out.letters || [])[1] || '';
    tile.title = (showPair ? pairLabel(pa, pb) + '\n' : '') + 'Click to place'
      + (v.label ? '\nlabel: ' + v.label : '')
      + (v.font ? '\nfont: ' + v.font : '')
      + (v.source_word ? '\nfrom: ' + v.source_word : '')
      + (v.created ? '\nsaved: ' + v.created : '')
      + (v.granularity === 'fragment'
          ? '\nFRAGMENT: ' + (fragmentSummary(v.fragments) || 'part unspecified')
          : (v.granularity ? '\n' + v.granularity : ''));

    if (v.thumb) {
      var img = document.createElement('img');
      img.src = v.thumb;
      tile.appendChild(img);
    }
    var cap = document.createElement('div');
    cap.className = 'vlabel';
    // In a search the results span many pairs, so the caption has to name the
    // pair. For a single pair that's already on screen, name the version instead.
    cap.textContent = showPair ? pairLabel(pa, pb) : (v.label || ('v' + (i + 1)));
    tile.appendChild(cap);

    var del = document.createElement('div');
    del.className = 'vdel';
    del.textContent = '×';
    del.title = 'Delete this version';
    del.onclick = function (ev) {
      ev.stopPropagation();          // don't also place it
      deleteVariant(out.key, v, i + 1);
    };
    tile.appendChild(del);

    var tileBadge = fragBadge(v.granularity, v.fragments);
    if (tileBadge) tile.appendChild(tileBadge);

    tile.appendChild(flipControl(tile));

    var add = document.createElement('div');
    add.className = 'vadd';
    add.textContent = '+';
    add.title = 'Add this version to the next word';
    add.onclick = function (ev) {
      ev.stopPropagation();          // don't also place it
      /*
       * A FLIPPED tile is being used the other way round, so stage the letters
       * reversed: that is the order this word reads them in, and it's what the
       * word's row will list. The stored combination and its file are untouched.
       */
      var combo = tile._combo;
      if (tile._flipped && combo.letters && combo.letters.length === 2) {
        combo = {
          key: combo.key, variantId: combo.variantId, label: combo.label,
          granularity: combo.granularity, fragments: combo.fragments,
          letters: [combo.letters[1], combo.letters[0]],
        };
      }
      // renderStaged reports the count and the tile picks up .staged, so the
      // result is already visible — no extra message to overwrite it with.
      stageAdd(combo);
    };
    tile.appendChild(add);

    tile.onclick = function () {
      placeVariant(out.key, out.letters, v, tile._flipped ? 180 : 0);
    };
    return tile;
}

function renderVariants(out) {
  var box = $('variants');
  box.innerHTML = '';
  if (!out || !out.variants || !out.variants.length) return;
  out.variants.forEach(function (v, i) {
    box.appendChild(variantTile(out, v, i, false));
  });
  markStagedVariants();
}

/*
 * Results of a one-letter search: every version of every pair using that letter,
 * flattened into the same tiles and captioned with the pair — which is the only
 * thing telling a few hundred of them apart.
 */
function renderSearchResults(res) {
  var box = $('variants');
  box.innerHTML = '';
  if (!res || !res.pairs) return;
  res.pairs.forEach(function (p) {
    (p.variants || []).forEach(function (v, i) {
      box.appendChild(variantTile(p, v, i, true));
    });
  });
  markStagedVariants();
}

async function placeVariant(key, letters, v, rotate) {
  setStatus($('saveStatus'), rotate ? 'Placing flipped…' : 'Placing…');
  try {
    var full = await service('/pairing/' + encodeURIComponent(key) + '/' + encodeURIComponent(v.id));
    if (!full.svg) throw new Error('stored version has no SVG');
    var a = (letters && letters[0]) || $('letterA').value.trim();
    var b = (letters && letters[1]) || $('letterB').value.trim();
    // Flipped, the pair reads the other way round — so name the group that way.
    var groupName = rotate ? 'amb_' + b + '_' + a : 'amb_' + a + '_' + b;
    var msg = await host("ambPlaceSVG('" + CEP.esc(full.svg) + "', '" +
                         CEP.esc(groupName) + "', " + (rotate || 0) + ")");
    setStatus($('saveStatus'), msg || ('Placed ' + groupName), 'ok');
    log('[place] ' + key + ' ' + v.id + (rotate ? ' flipped' : '') + ' -> ' + msg);
  } catch (e) {
    setStatus($('saveStatus'), e.message, 'err');
    log('[place] ERROR ' + e.message);
    openDiag();
  }
}

async function deleteVariant(key, v, n) {
  if (!confirm('Delete version ' + (v.label || 'v' + n) + ' of this pair?')) return;
  try {
    var out = await service('/pairing/' + encodeURIComponent(key) + '/' + encodeURIComponent(v.id),
      { method: 'DELETE' });
    log('[delete] ' + key + ' ' + v.id + ' remaining=' + out.remaining);
    await refreshFind(true);
    setStatus($('saveStatus'), 'Deleted. ' + out.remaining + ' version(s) left.', 'ok');
  } catch (e) {
    setStatus($('saveStatus'), e.message, 'err');
    openDiag();
  }
}

$('btnLookup').onclick = function () { return findPairs(false); };
['letterA', 'letterB'].forEach(function (id) {
  $(id).addEventListener('keydown', function (e) {
    if (e.key === 'Enter') findPairs(false);
  });
});

// ---------------------------------------------------------------- save loop

$('btnFromName').onclick = async function () {
  try {
    var pair = await host('ambGetPairName()');
    if (!pair) {
      setStatus($('saveStatus'), 'Selection is not in an amb_<a>_<b> group — type the letters.', 'warn');
      return;
    }
    var bits = pair.split('|');
    $('letterA').value = bits[0];
    $('letterB').value = bits[1];
    setStatus($('saveStatus'), 'Read from group name: ' + bits[0] + ' \u2194 ' + bits[1], 'ok');
  } catch (e) {
    setStatus($('saveStatus'), e.message, 'err');
  }
};

/*
 * The selection's geometry as SVG, plus the counts the geometry check needs.
 * Both come from the host; kept together so every caller checks geometry the
 * same way.
 */
async function exportSelection() {
  return {
    stats: parseStats(await host('ambSelectionStats()')),
    svg: await host('ambExportSelectionSVG()'),
  };
}

/*
 * Capturing the pre-outline stroke alongside this was tried and reverted: saving the
 * selection as a native .ai and outlining a copy from script hung Illustrator. See
 * the note in plugin/host/ambigram.jsx for what would have to change first.
 *
 * So outlining stays a manual step before the save, as it always was.
 */

$('btnCheck').onclick = async function () {
  setStatus($('saveStatus'), 'Checking geometry…');
  try {
    var got = await exportSelection();
    var stats = got.stats, svg = got.svg;
    var cmp = compareGeometry(stats, svgGeometry(svg));
    setStatus($('saveStatus'), cmp.message, cmp.ok ? 'ok' : 'warn');
    log('[check] ' + cmp.message);
    log('[check] anchor points in selection: ' + stats.points + ', SVG length ' + svg.length);
    if (!cmp.ok) openDiag();
  } catch (e) {
    setStatus($('saveStatus'), e.message, 'err');
    log('[check] ERROR ' + e.message);
    openDiag();
  }
};

/*
 * Save the selection as a version of the specified pair.
 *
 * `alsoStage` is the "Save & add to word" arm of the split button: the same save,
 * plus the resulting combination staged for the next word. Staging happens on a
 * duplicate too — you meant to use this combination in this word regardless of
 * whether the geometry was already on disk.
 */
async function savePair(alsoStage) {
  var a = $('letterA').value.trim();
  var b = $('letterB').value.trim();
  if (!a || !b) {
    setStatus($('saveStatus'), 'Enter both letters (or use "From name").', 'warn');
    return;
  }
  $('btnSave').disabled = true;
  setStatus($('saveStatus'), 'Exporting selection…');
  try {
    var got = await exportSelection();
    var stats = got.stats, svg = got.svg;

    // Never store geometry we know is incomplete without saying so.
    var cmp = compareGeometry(stats, svgGeometry(svg));
    if (!cmp.ok) {
      log('[save] ' + cmp.message);
      openDiag();
      if (!confirm(cmp.message + '\n\nSave anyway?')) {
        setStatus($('saveStatus'), 'Save cancelled — geometry incomplete.', 'warn');
        $('btnSave').disabled = false;
        return;
      }
    }

    setStatus($('saveStatus'), 'Saving to library…');
    // source_word is provenance only — a note of what was being built. The word's
    // combination list comes from the staged chips, not from this.
    var forWord = $('ambWord').value.trim() || $('word').value.trim();
    // granularity is derived server-side from `fragments`, so the two can't
    // disagree — the panel says which letters are partial, not what to call it.
    var fragments = readFragments();
    // The font field is shared with the dataset save below it — a pair variant is
    // legitimately drawn in more than one font/style, same reason a pairing holds
    // a LIST of variants rather than one. Optional here: unlike a word's filename,
    // a pair's filename has never depended on it, so older saves without one still
    // work.
    var font = $('fontName').value.trim();
    var saved = await service('/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        a: a, b: b, svg: svg,
        fragments: fragments,
        font: font || undefined,
        source_word: forWord || undefined
      })
    });
    if (font) rememberFont(font);
    // Identical artwork is recognised by geometry and not stored twice, so the
    // same version can never come back as two separate suggestions.
    if (saved.duplicate) {
      setStatus($('saveStatus'),
        'Already saved \u2014 identical geometry matches an existing version. Still '
        + saved.variantCount + ' version(s) of ' + pairLabel(a, b) + '.', 'warn');
    } else {
      // Say out loud that it went in as a fragment: a stray tick would otherwise
      // mislabel a row silently, and the sheet is the last place you'd notice.
      setStatus($('saveStatus'),
        'Saved ' + pairLabel(a, b) +
        (saved.granularity === 'fragment' ? ' (FRAGMENT — ' + fragmentSummary(saved.fragments) + ')' : '') +
        ' as version ' + saved.variantCount + '. '
        + cmp.message.replace(/^geometry intact[^:]*: /, ''), 'ok');
    }
    log('[save] key=' + saved.key + ' variant=' + saved.variantId +
        ' granularity=' + saved.granularity +
        (saved.granularity === 'fragment' ? ' [' + fragmentSummary(saved.fragments) + ']' : '') +
        ' duplicate=' + saved.duplicate + ' total=' + saved.variantCount + '  ' + cmp.message);
    if (!saved.duplicate) {
      log('[save] combinations/' + saved.svgFile + ' written; combinations.csv updated');
    }
    // The pair is on disk either way; say so when only the CSV didn't get written.
    if (saved.sheetWarning) {
      setStatus($('saveStatus'), $('saveStatus').textContent +
        ' SHEET NOT UPDATED: ' + saved.sheetWarning, 'warn');
      log('[save] sheet not rewritten: ' + saved.sheetWarning);
    }

    if (alsoStage) {
      var added = stageAdd({
        key: saved.key, letters: [a, b], variantId: saved.variantId,
        granularity: saved.granularity, fragments: saved.fragments,
      });
      log('[save] ' + (added ? 'staged' : 'already staged') + ' for the next word: ' + saved.key);
      setStatus($('saveStatus'), $('saveStatus').textContent +
        ' Staged for the next word.', saved.duplicate ? 'warn' : 'ok');
    }

    // Show the pair's stored versions so the result is immediately visible.
    await refreshFind(true);
    // Refresh word chips too, if any are on screen.
    if ($('chips').children.length) $('btnFind').click();
  } catch (e) {
    setStatus($('saveStatus'), e.message, 'err');
    log('[save] ERROR ' + e.message);
    openDiag();
  } finally {
    $('btnSave').disabled = false;
  }
}

/*
 * Split button: the caret CHOOSES what the button does, it doesn't fire actions
 * of its own. Pick "Save & add to word" once and the button becomes that, so the
 * common case stays a single click. The label always states the current mode, so
 * a sticky choice can't surprise you.
 */
var SAVE_MODE_KEY = 'ambigram.saveMode';
var SAVE_MODES = {
  save: {
    button: 'Save selection',
    menu: 'Save selection',
    title: 'Save the current selection as a version of this pair',
    stage: false,
  },
  saveAdd: {
    // Shorter on the button than in the menu: at 260px the panel has no room for
    // the full phrase, and the menu is where the choice is explained.
    button: 'Save & add',
    menu: 'Save & add to word',
    title: 'Save the selection AND stage this combination for the next word',
    stage: true,
  },
};
var saveMode = 'save';

var MODE_ITEM = { save: 'miSave', saveAdd: 'miSaveAdd' };

function setSaveMode(mode, persist) {
  if (!SAVE_MODES[mode]) mode = 'save';
  saveMode = mode;

  var m = SAVE_MODES[mode];
  $('btnSave').textContent = m.button;
  $('btnSave').title = m.title;

  // Mark which one is live, so the menu shows the current mode rather than
  // leaving you to infer it from the button label.
  for (var key in MODE_ITEM) {
    if (!Object.prototype.hasOwnProperty.call(MODE_ITEM, key)) continue;
    var el = $(MODE_ITEM[key]);
    el.textContent = SAVE_MODES[key].menu;
    el.className = 'menuitem' + (key === mode ? ' active' : '');
  }

  if (persist) {
    var s = stageStore();
    if (s) { try { s.setItem(SAVE_MODE_KEY, mode); } catch (e) { /* quota/disabled */ } }
  }
}

function loadSaveMode() {
  var s = stageStore();
  if (!s) return 'save';
  try { return s.getItem(SAVE_MODE_KEY) || 'save'; } catch (e) { return 'save'; }
}

// Returns the promise so callers can await the save — the panel ignores it, the
// tests don't.
$('btnSave').onclick = function () { return savePair(SAVE_MODES[saveMode].stage); };

function closeSaveMenu() { $('saveMenu').className = 'menu'; }

$('btnSaveMenu').onclick = function (ev) {
  ev.stopPropagation();
  var open = $('saveMenu').className.indexOf('open') >= 0;
  $('saveMenu').className = open ? 'menu' : 'menu open';
};
$('miSave').onclick = function () { closeSaveMenu(); setSaveMode('save', true); };
$('miSaveAdd').onclick = function () { closeSaveMenu(); setSaveMode('saveAdd', true); };
// Any click elsewhere dismisses it, so the menu can't be left hanging over the UI.
document.addEventListener('click', closeSaveMenu);

// ---------------------------------------------------------------- dataset loop

/*
 * The dataset's unit is a LAYER: one finished ambigram per layer, the layer named
 * with the word. A layer survives closing the file where a selection doesn't, and
 * it means saving a finished word is one click with no selection fiddling.
 *
 * Three things get recorded per word: the text, the SVG, and a rendered PNG. The
 * combinations it used come from the amb_<a>_<b> group names inside the layer —
 * which the reuse loop already applies when it places a pair, so the link between
 * a finished word and its combinations costs the user nothing.
 */

/*
 * Two kinds of finished piece:
 *
 *   ambigram      flipped, it reads the SAME word     — word 2 left blank
 *   symbiotogram  flipped, it reads a DIFFERENT word  — word 2 filled in
 *
 * The panel never sends the type. The server derives it from the two words, so
 * the label and the words can't contradict each other. This only mirrors that
 * rule so you can see which one you're about to save.
 */
function currentType() {
  var w1 = $('ambWord').value.trim();
  var w2 = $('readsAs').value.trim();
  return w2 && w2 !== w1 ? 'symbiotogram' : 'ambigram';
}

function syncTypeTag() {
  var t = currentType();
  var el = $('typeTag');
  el.textContent = t === 'symbiotogram' ? 'SYMBIOTOGRAM' : 'AMBIGRAM';
  el.className = 'typetag ' + (t === 'symbiotogram' ? 'sym' : 'amb');
}

/*
 * The font is part of the filename, so it has to be filled in every time — and
 * it's the same handful of values over and over. The datalist offers what's
 * already in the dataset; the last one used is remembered and prefilled, so after
 * the first save it's normally already correct.
 */
var FONT_KEY = 'ambigram.lastFont';

function rememberFont(name) {
  if (!name) return;
  var s = stageStore();
  if (s) { try { s.setItem(FONT_KEY, name); } catch (e) { /* quota/disabled */ } }
}

function fillFontChoices(fonts) {
  var list = $('fontList');
  list.innerHTML = '';
  (fonts || []).forEach(function (f) {
    var o = document.createElement('option');
    o.value = f;
    list.appendChild(o);
  });
  // Prefill only when empty, so a value being typed is never overwritten.
  if (!$('fontName').value) {
    var s = stageStore();
    var last = '';
    if (s) { try { last = s.getItem(FONT_KEY) || ''; } catch (e) { last = ''; } }
    $('fontName').value = last || (fonts && fonts.length === 1 ? fonts[0] : '');
  }
}

(function initWordFields() {
  ['ambWord', 'readsAs'].forEach(function (id) {
    $(id).addEventListener('input', syncTypeTag);
  });
  syncTypeTag();
})();

/*
 * The name to prefill the word field from: the selected item's own name, else the
 * layer it sits on. Line 1 is the item name, line 2 the layer — either may be
 * empty, and both are only a convenience. The field itself is the authority.
 */
async function selectionName() {
  var raw = await host('ambSelectionName()');
  var nl = raw.indexOf('\n');
  return {
    name: nl < 0 ? raw : raw.slice(0, nl),
    layer: nl < 0 ? '' : raw.slice(nl + 1),
  };
}

$('btnWordFromName').onclick = async function () {
  try {
    var n = await selectionName();
    var pick = n.name || n.layer;
    if (!pick) {
      setStatus($('wordStatus'),
        'The selection and its layer are both unnamed — type the word instead.', 'warn');
      return;
    }
    $('ambWord').value = pick;
    syncTypeTag();
    setStatus($('wordStatus'),
      'Read from the ' + (n.name ? 'selected group' : 'layer') + ' name: ' + pick, 'ok');
  } catch (e) {
    setStatus($('wordStatus'), e.message, 'err');
    log('[word] name read failed: ' + e.message);
    openDiag();
  }
};

/*
 * Save the SELECTION as a finished ambigram word.
 *
 * Selection rather than layer: it's the same export route the pair save uses (so
 * one proven path, not two), it needs no layer-per-word convention, and it saves
 * exactly what you highlighted — which is what you want when several words share a
 * layer or a word is only part of one.
 *
 * Three things get recorded: the word text, the SVG, and a rendered PNG. The
 * combinations come from the staged chips.
 */
async function saveWordFromSelection() {
  var btn = $('btnSaveWord');
  btn.disabled = true;
  try {
    var word1 = $('ambWord').value.trim();
    var word2 = $('readsAs').value.trim();
    var font = $('fontName').value.trim();

    // The layer is useful provenance even though it no longer drives anything.
    var layerName = '';
    try { layerName = (await selectionName()).layer; } catch (eN) { /* optional */ }

    if (!word1) {
      setStatus($('wordStatus'),
        'Type word 1 above first (or use "From name"), then select it and save.', 'warn');
      return;
    }
    // Checked before exporting: the font is part of the filename, and finding out
    // after a temp-document export would waste the whole round trip.
    if (!font) {
      setStatus($('wordStatus'),
        'Name the font — it goes in the filename. Pick one from the list or type a new one.', 'warn');
      $('fontName').focus();
      return;
    }

    setStatus($('wordStatus'), 'Exporting selection…');
    var got = await exportSelection();
    var stats = got.stats, svg = got.svg;

    // Same guard as the pair save: never store geometry we know is incomplete
    // without saying so out loud.
    var cmp = compareGeometry(stats, svgGeometry(svg));
    if (!cmp.ok) {
      log('[word] ' + cmp.message);
      openDiag();
      if (!confirm(cmp.message + '\n\nSave this word anyway?')) {
        setStatus($('wordStatus'), 'Save cancelled — geometry incomplete.', 'warn');
        return;
      }
    }

    /*
     * The image is optional on purpose: a build without ExportOptionsPNG24, or art
     * the rasteriser chokes on, should still get the word into the dataset with
     * its vector rather than losing the whole save.
     */
    setStatus($('wordStatus'), 'Rendering image…');
    var png = '';
    try {
      png = await host('ambExportSelectionPNG(600)');
    } catch (ePng) {
      log('[word] PNG export failed, saving the vector only: ' + ePng.message);
    }

    setStatus($('wordStatus'), 'Saving to dataset…');
    var saved = await service('/word', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        word_1: word1,
        // Blank means it reads the same flipped, which is what makes it an
        // ambigram. The server derives the type; the panel never sends it.
        word_2: word2 || undefined,
        font: font,
        svg: svg,
        png: png || undefined,
        layer: layerName || undefined,
        // The staged chips — this word's combinations, in the words sheet row.
        combinations: staged.map(function (c) {
          return {
            key: c.key, variantId: c.variantId, granularity: c.granularity,
            // The order this word reads them in — reversed when the chip came
            // from a flipped tile. The stored file keeps its own order.
            letters: c.letters,
          };
        })
      })
    });

    if (saved.duplicate) {
      setStatus($('wordStatus'),
        'Already in the dataset as ' + saved.id + ' — identical geometry. ' +
        'Staged combinations kept.', 'warn');
    } else {
      rememberFont(saved.font);
      setStatus($('wordStatus'),
        'Saved ' + saved.ambigramType + ' ' + saved.id + ' with ' +
        saved.combinationCount + ' combination(s)' +
        (saved.png ? ' and its image.' : ' — NO image (see the log).'), 'ok');
    }
    if (saved.sheetWarning) {
      setStatus($('wordStatus'), $('wordStatus').textContent +
        ' SHEET NOT UPDATED: ' + saved.sheetWarning, 'warn');
      log('[word] sheet not rewritten: ' + saved.sheetWarning);
    }
    log('[word] id=' + saved.id + ' type=' + saved.ambigramType +
        ' word_1=' + saved.word1 + ' word_2=' + saved.word2 + ' font=' + saved.font +
        ' combinations=' + saved.combinationCount +
        ' png=' + saved.png + ' duplicate=' + saved.duplicate +
        ' svg=' + svg.length + 'ch png=' + (png ? png.length + 'ch b64' : 'none'));

    /*
     * Clear the staging list only on a real save, so the next word starts empty.
     * A duplicate keeps it: nothing was recorded, so throwing away the list would
     * lose work for no reason.
     */
    if (!saved.duplicate) stageClear();

    await loadWords();
  } catch (e) {
    setStatus($('wordStatus'), e.message, 'err');
    log('[word] ERROR ' + e.message);
    openDiag();
  } finally {
    btn.disabled = false;
  }
}

$('btnSaveWord').onclick = function () { return saveWordFromSelection(); };

/*
 * ------------------------------------------------------- correcting a saved word
 *
 * A dataset accumulates mistakes: a typo in the word, a font typed two ways, a
 * combination staged that wasn't used in the end. There was no way to fix one —
 * re-saving the same artwork fingerprints identical and reports `duplicate`,
 * changing nothing — so ✎ on a word tile loads that row back into these fields and
 * "Save changes" writes it back to the SAME row.
 *
 * The artwork is not touched. This corrects the record of a drawing, not the
 * drawing: a redrawn word is a different design and gets its own numbered row.
 *
 * Persisted like the staging list, and for the same reason: a panel reload
 * mid-correction must not silently turn "update this row" into "add another one".
 */
var EDIT_KEY = 'ambigram.editingWord';
var editingId = null;

function editStore() { return stageStore(); }

function setEditing(id) {
  editingId = id || null;
  var s = editStore();
  if (s) {
    try { id ? s.setItem(EDIT_KEY, id) : s.removeItem(EDIT_KEY); }
    catch (e) { /* quota/disabled */ }
  }
  $('editBar').className = 'row editbar' + (editingId ? ' on' : '');
  $('editWhat').textContent = editingId ? 'Correcting ' + editingId : '';
  // Only one of the two save buttons is ever available, so "update this row" and
  // "add a new row" can't be confused for one another.
  $('btnSaveWord').disabled = !!editingId;
  markEditingTile();
}

// Mark the tile being corrected, so which row will be written is visible on the
// list itself and not only in the edit bar.
function markEditingTile() {
  var tiles = $('wordTiles').children;
  for (var i = 0; i < tiles.length; i++) {
    var t = tiles[i];
    var isEd = !!editingId && t._wordId === editingId;
    // Rebuilt from the flags rather than toggled, so this and the flip state
    // can't overwrite each other.
    t.className = 'wordtile' + (t._flipped ? ' flipped' : '') + (isEd ? ' editing' : '');
  }
}

/*
 * Load a stored word into the fields for correction.
 *
 * The full record is fetched rather than read off the tile: the index row carries
 * only the combination KEYS, and the chips need the variant, the reading order and
 * the fragment flag to come back the way they were staged.
 */
async function editWord(w) {
  try {
    setStatus($('wordStatus'), 'Loading ' + w.id + ' to correct…');
    var full = await service('/word/' + encodeURIComponent(w.id));

    $('ambWord').value = full.word_1 || '';
    /*
     * Blank when the two readings are the same. The store fills word_2 in with
     * word_1 for an ambigram, but the FIELD means "reads as something else" — put
     * the repeat back and every ambigram would look like a symbiotogram of itself.
     */
    $('readsAs').value = (full.word_2 && full.word_2 !== full.word_1) ? full.word_2 : '';
    $('fontName').value = full.font || '';
    syncTypeTag();

    var n = stageSet(full.combinations);
    setEditing(full.id);
    $('datasetWrap').open = true;
    $('ambWord').focus();
    setStatus($('wordStatus'),
      'Correcting ' + full.id + ' — ' + n + ' combination(s) loaded. ' +
      'Fix the fields, then Save changes. The artwork is not touched.', 'warn');
    log('[word edit] loaded ' + full.id + ' word_1=' + full.word_1 +
        ' word_2=' + full.word_2 + ' font=' + full.font + ' combinations=' + n);
  } catch (e) {
    setStatus($('wordStatus'), e.message, 'err');
    log('[word edit] ERROR ' + e.message);
    openDiag();
  }
}

function cancelEdit() {
  var was = editingId;
  setEditing(null);
  stageClear();
  setStatus($('wordStatus'), was ? 'Left ' + was + ' as it was.' : '');
}

async function saveWordEdits() {
  if (!editingId) return;
  var btn = $('btnSaveEdit');
  btn.disabled = true;
  try {
    var word1 = $('ambWord').value.trim();
    var word2 = $('readsAs').value.trim();
    var font = $('fontName').value.trim();

    // The same two refusals as a fresh save: both are part of the filename, and
    // the record already on disk is valid — a half-filled edit must not replace it.
    if (!word1) {
      setStatus($('wordStatus'), 'Word 1 cannot be empty.', 'warn');
      $('ambWord').focus();
      return;
    }
    if (!font) {
      setStatus($('wordStatus'), 'The font cannot be empty — it is part of the filename.', 'warn');
      $('fontName').focus();
      return;
    }

    setStatus($('wordStatus'), 'Updating ' + editingId + '…');
    var out = await service('/word/' + encodeURIComponent(editingId), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        word_1: word1,
        // Always sent, blank included: a cleared field means "it reads the same
        // flipped", which is a real edit from symbiotogram back to ambigram.
        word_2: word2,
        font: font,
        combinations: staged.map(function (c) {
          return {
            key: c.key, variantId: c.variantId,
            granularity: c.granularity, letters: c.letters,
          };
        })
      })
    });

    rememberFont(out.font);
    setStatus($('wordStatus'),
      'Updated ' + out.id + ' — ' + out.ambigramType + ', ' +
      out.combinationCount + ' combination(s).' +
      (out.renamed ? ' Renamed from ' + out.previousId + '.' : ''), 'ok');
    if (out.sheetWarning) {
      setStatus($('wordStatus'), $('wordStatus').textContent +
        ' SHEET NOT UPDATED: ' + out.sheetWarning, 'warn');
      log('[word edit] sheet not rewritten: ' + out.sheetWarning);
    }
    log('[word edit] ' + out.previousId + ' -> ' + out.id + ' renamed=' + out.renamed +
        ' type=' + out.ambigramType + ' font=' + out.font +
        ' combinations=' + out.combinationCount);

    setEditing(null);
    stageClear();
    await loadWords();
  } catch (e) {
    setStatus($('wordStatus'), e.message, 'err');
    log('[word edit] ERROR ' + e.message);
    openDiag();
  } finally {
    btn.disabled = false;
  }
}

$('btnSaveEdit').onclick = function () { return saveWordEdits(); };
$('btnCancelEdit').onclick = cancelEdit;

async function loadWords() {
  try {
    var out = await service('/words');
    renderWords(out.words);
    // Fonts already in the dataset feed the combobox, so the same name is picked
    // rather than retyped (and mistyped) across thousands of rows.
    fillFontChoices(out.fonts);
    return out;
  } catch (e) {
    log('[words] ERROR ' + e.message);
    return null;
  }
}

/*
 * The word list is loaded ON DEMAND, not when the panel opens.
 *
 * Every row carries a base64 thumbnail, so the listing is already six figures of
 * JSON at fourteen words and grows with the dataset — too much to fetch and draw
 * on every open for something you may not be looking at. The button toggles, so
 * pressing it again puts the tiles away.
 */
$('btnWords').onclick = async function () {
  if ($('wordTiles').children.length) {
    $('wordTiles').innerHTML = '';
    $('btnWords').textContent = 'Show words';
    setStatus($('wordStatus'), '');
    return;
  }
  setStatus($('wordStatus'), 'Loading dataset…');
  var out = await loadWords();
  if (!out) { setStatus($('wordStatus'), 'Could not read the dataset.', 'err'); return; }
  $('btnWords').textContent = out.count ? 'Hide words' : 'Show words';
  setStatus($('wordStatus'),
    out.count + ' word(s) in the dataset.' +
    (out.count ? ' Click one to place it, ⟳ to flip it first.' : ''),
    out.count ? 'ok' : 'warn');
};

function renderWords(words) {
  var box = $('wordTiles');
  box.innerHTML = '';
  (words || []).forEach(function (w) {
    var tile = document.createElement('div');
    tile.className = 'wordtile';
    var isSym = w.ambigram_type === 'symbiotogram';
    tile.title = w.word_1 + (isSym ? ' ↕ ' + w.word_2 : '')
      + '\n' + w.ambigram_type + (w.font ? ' · ' + w.font : '')
      + '\n' + w.id
      + '\ncombinations: ' + ((w.combinations && w.combinations.length)
          ? w.combinations.join(', ') : 'none recorded')
      + (w.created ? '\nsaved: ' + w.created : '')
      + (w.has_png ? '' : '\n(no image)')
      + '\nClick to place on the artboard, ✎ to correct its text/font/combinations';

    if (w.thumb) {
      var img = document.createElement('img');
      img.src = w.thumb;
      tile.appendChild(img);
    }
    var text = document.createElement('div');
    text.className = 'wtext';
    // A symbiotogram is two words; showing only the first would hide half of it.
    text.textContent = isSym ? w.word_1 + '↕' + w.word_2 : w.word_1;
    tile.appendChild(text);

    var meta = document.createElement('div');
    meta.className = 'wmeta';
    meta.textContent = (isSym ? 'sym' : 'amb') + ' · ' + (w.combination_count || 0) + 'c' +
                       (w.fragment_count ? ' · ' + w.fragment_count + 'f' : '') +
                       (w.has_png ? '' : ' · no img');
    tile.appendChild(meta);

    var del = document.createElement('div');
    del.className = 'vdel';
    del.textContent = '×';
    del.title = 'Remove from the dataset';
    del.onclick = function (ev) {
      ev.stopPropagation();
      return deleteWord(w);
    };
    tile.appendChild(del);

    var ed = document.createElement('div');
    ed.className = 'wedit';
    ed.textContent = '✎';
    ed.title = 'Correct this row — word, font, combinations. The artwork is kept.';
    ed.onclick = function (ev) {
      ev.stopPropagation();          // ✎ corrects; it must not also place the art
      // Returned so a caller (and the tests) can wait for the load to finish.
      return editWord(w);
    };
    tile.appendChild(ed);

    // For a symbiotogram, flipping the thumbnail is how you read the other word.
    tile.appendChild(flipControl(tile));

    // Held on the element so markEditingTile can find the row being corrected
    // after the list is redrawn.
    tile._wordId = w.id;
    tile.onclick = function () { placeWord(w, tile._flipped ? 180 : 0); };
    box.appendChild(tile);
  });
  markEditingTile();
}

async function placeWord(w, rotate) {
  // Flipped, a symbiotogram reads its second word — say which one is going down.
  var reading = rotate ? (w.word_2 || w.word_1) : w.word_1;
  setStatus($('wordStatus'), 'Placing ' + reading + (rotate ? ' (flipped)' : '') + '…');
  try {
    var full = await service('/word/' + encodeURIComponent(w.id));
    if (!full.svg) throw new Error('stored word has no SVG');
    // Named with the record's own id, so the group on the artboard says which
    // dataset row it came from.
    var msg = await host("ambPlaceSVG('" + CEP.esc(full.svg) + "', '" +
                         CEP.esc(w.id + (rotate ? '_flipped' : '')) + "', " + (rotate || 0) + ")");
    setStatus($('wordStatus'), msg || ('Placed ' + reading), 'ok');
    log('[word place] ' + w.id + (rotate ? ' flipped' : '') + ' -> ' + msg);
  } catch (e) {
    setStatus($('wordStatus'), e.message, 'err');
    log('[word place] ERROR ' + e.message);
    openDiag();
  }
}

async function deleteWord(w) {
  if (!confirm('Remove "' + w.word_1 + '" (' + w.id + ') from the dataset?\n\n' +
               'Its SVG and image files are deleted. Saved pair combinations are not touched.')) return;
  try {
    await service('/word/' + encodeURIComponent(w.id), { method: 'DELETE' });
    log('[word] deleted ' + w.id);
    // Deleting the row being corrected leaves nothing to write the edit back to.
    if (editingId === w.id) {
      setEditing(null);
      stageClear();
    }
    var out = await loadWords();
    setStatus($('wordStatus'), 'Removed ' + w.id + '. ' + (out ? out.count : '?') + ' word(s) left.', 'ok');
  } catch (e) {
    setStatus($('wordStatus'), e.message, 'err');
    openDiag();
  }
}

/*
 * The two tracking sheets. The panel can't read the filesystem, so it asks the
 * service to rebuild them, reports the row counts, and hands the folder to the OS.
 */
$('btnSheets').onclick = async function () {
  setStatus($('wordStatus'), 'Rebuilding sheets…');
  try {
    var s = await service('/sheets');
    setStatus($('wordStatus'),
      'combinations.csv: ' + s.combinations.rows + ' row(s) across ' + s.combinations.pairs +
      ' pair(s). words.csv: ' + s.words.rows + ' row(s).', 'ok');
    log('=== SHEETS ===');
    log('folder: ' + s.dir);
    log('combinations: ' + s.combinations.path + '  (' + s.combinations.rows + ' rows)');
    log('words:        ' + s.words.path + '  (' + s.words.rows + ' rows)');
    log('or over HTTP: ' + SERVICE + '/sheets/combinations.csv  |  ' + SERVICE + '/sheets/words.csv');
    if (!CEP.openURL('file:///' + s.dir.replace(/\\/g, '/'))) {
      log('(could not open the folder from here — the path above is in the log)');
    }
  } catch (e) {
    setStatus($('wordStatus'), e.message, 'err');
    log('[sheets] ERROR ' + e.message);
    openDiag();
  }
};

// ---------------------------------------------------------------- reuse loop

$('btnFind').onclick = async function () {
  var word = $('word').value.trim();
  if (!word) { setStatus($('findStatus'), 'Type a word first.', 'warn'); return; }
  setStatus($('findStatus'), 'Looking up…');
  $('chips').innerHTML = '';
  $('units').textContent = '';
  try {
    var out = await service('/suggest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ word: word })
    });
    renderChips(out.pairs);
    $('units').textContent = 'units: ' + out.units.join('  ·  ');
    var haveCount = 0;
    for (var i = 0; i < out.pairs.length; i++) if (out.pairs[i].have) haveCount++;
    setStatus($('findStatus'),
      haveCount + ' of ' + out.pairs.length + ' possible pairs in library — click a green one to place it.',
      haveCount ? 'ok' : null);
  } catch (e) {
    setStatus($('findStatus'), e.message, 'err');
    log('[find] ERROR ' + e.message);
    openDiag();
  }
};

$('word').addEventListener('keydown', function (e) {
  if (e.key === 'Enter') $('btnFind').click();
});

function renderChips(pairs) {
  var box = $('chips');
  box.innerHTML = '';
  // Pairs we have first, so the useful ones are up front.
  pairs.sort(function (x, y) { return (y.have ? 1 : 0) - (x.have ? 1 : 0); });
  for (var i = 0; i < pairs.length; i++) {
    (function (p) {
      var el = document.createElement('div');
      el.className = 'chip ' + (p.have ? 'have' : 'missing');
      if (p.thumb) {
        var img = document.createElement('img');
        img.src = p.thumb;
        el.appendChild(img);
      }
      var label = document.createElement('span');
      label.textContent = pairLabel(p.a, p.b) + (p.count > 1 ? ' \u00d7' + p.count : '');
      el.appendChild(label);
      // A pair can hold several versions now, so a chip loads it into the Pair
      // section instead of guessing which one to drop on the artboard.
      if (p.have) {
        el.title = p.count + ' version(s) stored - click to show them';
        el.onclick = function () {
          $('letterA').value = p.a;
          $('letterB').value = p.b;
          findPairs(false);
        };
      } else {
        el.title = 'Not in the library yet — build it, then Save selection';
        el.onclick = function () {
          $('variants').innerHTML = '';
          $('letterA').value = p.a;
          $('letterB').value = p.b;
          setStatus($('saveStatus'), 'Ready to save ' + p.a + ' \u2194 ' + p.b + ' once you select it.', null);
        };
      }
      box.appendChild(el);
    })(pairs[i]);
  }
}


// ---------------------------------------------------------------- bangla keyboard

/*
 * On-screen Bangla input. Needed because the panel can't rely on a Bangla OS
 * layout being installed, and because building units by hand (consonant +
 * hasanta + consonant) is exactly how conjuncts are formed — which suits the
 * manual pairing model: no unit is imposed, you compose whatever the glyph needs.
 *
 * DOTTED CIRCLE (U+25CC) is the standard way to show a combining mark on its
 * own, so vowel signs are LABELLED with it but INSERT bare.
 */
var DOTTED = '◌';
var HASANTA = '্';           // ্  virama — the conjunct former

// Build a key that displays a combining mark against a dotted circle.
function mark(ch, title) { return { label: DOTTED + ch, insert: ch, title: title }; }
function key(ch, title) { return { label: ch, insert: ch, title: title }; }

var KB_GROUPS = [
  {
    id: 'vowel', name: 'স্বর', hint: 'Independent vowels',
    keys: [
      key('অ', 'a'), key('আ', 'aa'), key('ই', 'i'), key('ঈ', 'ii'),
      key('উ', 'u'), key('ঊ', 'uu'), key('ঋ', 'ri'),
      key('এ', 'e'), key('ঐ', 'oi'), key('ও', 'o'), key('ঔ', 'ou')
    ]
  },
  {
    id: 'cons', name: 'ব্যঞ্জন', hint: 'Consonants',
    keys: [
      key('ক', 'ka'), key('খ', 'kha'), key('গ', 'ga'), key('ঘ', 'gha'), key('ঙ', 'unga'),
      key('চ', 'cha'), key('ছ', 'chha'), key('জ', 'ja'), key('ঝ', 'jha'), key('ঞ', 'nya'),
      key('ট', 'tta'), key('ঠ', 'ttha'), key('ড', 'dda'), key('ঢ', 'ddha'), key('ণ', 'nna'),
      key('ত', 'ta'), key('থ', 'tha'), key('দ', 'da'), key('ধ', 'dha'), key('ন', 'na'),
      key('প', 'pa'), key('ফ', 'pha'), key('ব', 'ba'), key('ভ', 'bha'), key('ম', 'ma'),
      key('য', 'ya'), key('র', 'ra'), key('ল', 'la'),
      key('শ', 'sha'), key('ষ', 'ssa'), key('স', 'sa'), key('হ', 'ha'),
      key('ড়', 'rra'), key('ঢ়', 'rha'), key('য়', 'yya'), key('ৎ', 'khanda ta')
    ]
  },
  {
    id: 'matra', name: 'কার', hint: 'Vowel signs and diacritics',
    keys: [
      mark('া', 'aa-kar'), mark('ি', 'i-kar'), mark('ী', 'ii-kar'),
      mark('ু', 'u-kar'), mark('ূ', 'uu-kar'), mark('ৃ', 'ri-kar'),
      mark('ে', 'e-kar'), mark('ৈ', 'oi-kar'), mark('ো', 'o-kar'), mark('ৌ', 'ou-kar'),
      mark('ং', 'anusvara'), mark('ঃ', 'visarga'), mark('ঁ', 'candrabindu'),
      mark(HASANTA, 'hasanta / virama — joins consonants into a conjunct')
    ]
  },
  {
    id: 'fola', name: 'ফলা', hint: 'Attachments: add after a consonant',
    keys: [
      { label: DOTTED + HASANTA + 'য', insert: HASANTA + 'য', title: 'jo-fola' },
      { label: DOTTED + HASANTA + 'র', insert: HASANTA + 'র', title: 'ro-fola' },
      { label: DOTTED + HASANTA + 'ব', insert: HASANTA + 'ব', title: 'bo-fola' },
      { label: DOTTED + HASANTA + 'ম', insert: HASANTA + 'ম', title: 'mo-fola' },
      { label: DOTTED + HASANTA + 'ন', insert: HASANTA + 'ন', title: 'no-fola' },
      { label: 'র' + HASANTA + DOTTED, insert: 'র' + HASANTA, title: 'reph — type BEFORE the consonant' }
    ]
  },
  {
    id: 'jukto', name: 'যুক্ত', hint: 'Common conjuncts (juktakkhor)',
    keys: [
      'ক্ষ', 'জ্ঞ', 'ঙ্গ', 'ঞ্চ',
      'ক্ত', 'ক্ক', 'ক্র', 'গ্র',
      'ত্র', 'প্র', 'ব্র', 'ভ্র',
      'শ্র', 'স্র', 'দ্র', 'ব্দ',
      'দ্ব', 'দ্ধ', 'ন্ত', 'ন্দ',
      'ন্ধ', 'ন্ন', 'ণ্ড', 'ম্প',
      'ম্ব', 'ম্ম', 'স্থ', 'স্ট',
      'ষ্ট', 'ট্ট', 'ল্ল', 'হ্ম',
      'চ্ছ', 'জ্জ', 'ত্ত', 'স্ব',
      'ত্ব', 'হ্র'
    ].map(function (s) { return { label: s, insert: s, title: 'conjunct', wide: true }; })
  },
  {
    id: 'digit', name: '১২৩', hint: 'Bangla digits',
    keys: ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯']
      .map(function (s, n) { return { label: s, insert: s, title: String(n) }; })
  }
];

/*
 * TABS are a view over the groups above, not the groups themselves.
 *
 * স্বর, ব্যঞ্জন, কার and ফলা share one tab: typing a Bangla word moves between all
 * four constantly, and a tab switch per letter was the slowest part of using this.
 * They stay separate groups in the data and appear as labelled sections, so the
 * letter inventory is still organised — only the navigation changed.
 *
 * যুক্ত and ১২৩ keep their own tabs: they're occasional, and যুক্ত alone is 38 wide
 * keys that would bury everything else.
 *
 */
var KB_TABS = [
  {
    id: 'letters',
    name: 'বর্ণ',                  // "letters"
    hint: 'Vowels, consonants, vowel signs and folas',
    from: ['vowel', 'cons', 'matra', 'fola'],
  },
  { id: 'jukto', from: ['jukto'] },
  { id: 'digit', from: ['digit'] },
];

function kbGroup(id) {
  for (var i = 0; i < KB_GROUPS.length; i++) {
    if (KB_GROUPS[i].id === id) return KB_GROUPS[i];
  }
  return null;
}

// A tab's own label/hint, falling back to its single source group's.
function kbTabMeta(tab) {
  var only = tab.from.length === 1 ? kbGroup(tab.from[0]) : null;
  return {
    name: tab.name || (only && only.name) || tab.id,
    hint: tab.hint || (only && only.hint) || '',
  };
}

// Which field the keys type into. Defaults to the dataset word, which is the one
// being filled in most of the time now.
var kbTarget = null;

function setKbTarget(el) {
  // Un-highlight the field losing the target before marking the new one, so
  // exactly one field ever carries the outline.
  if (kbTarget && kbTarget !== el) removeClass(kbTarget, 'kbtarget');
  kbTarget = el;
  var names = {
    word: 'word', letterA: 'letter A', letterB: 'letter B',
    ambWord: 'dataset word', readsAs: 'reads as',
  };
  $('kbTarget').textContent = '→ ' + (names[el.id] || el.id);
  addClass(el, 'kbtarget');
}

function addClass(el, cls) {
  var cur = (el.className || '').split(/\s+/).filter(Boolean);
  if (cur.indexOf(cls) < 0) cur.push(cls);
  el.className = cur.join(' ');
}

function removeClass(el, cls) {
  el.className = (el.className || '').split(/\s+/).filter(function (c) { return c && c !== cls; }).join(' ');
}

/*
 * Fire the field's own 'input' listeners after a virtual key changes .value.
 *
 * Setting .value directly does not raise a real 'input' event, so anything that
 * listens for typing — the fragment label, and critically the ambigram/
 * symbiotogram tag — went stale whenever text arrived from the on-screen
 * keyboard or a chip's letter keys instead of the OS keyboard. That silent staleness
 * is how a symbiotogram got saved as an ambigram: word 2 was typed via a chip
 * letter, the tag kept showing AMBIGRAM, and the tag was the only feedback there
 * was that anything had registered.
 *
 * Real DOM gets a real Event; the test harness's own elements have no
 * dispatchEvent (there is no global Event to construct in that vm sandbox
 * either), so they fall back to the stub's own dispatch(), which drives the
 * same addEventListener-registered handlers.
 */
function fireInput(el) {
  if (typeof Event === 'function' && typeof el.dispatchEvent === 'function') {
    el.dispatchEvent(new Event('input', { bubbles: true }));
  } else if (typeof el.dispatch === 'function') {
    el.dispatch('input');
  }
}

/*
 * Insert text at the caret of the target field, keeping the caret after it so a
 * sequence like consonant + hasanta + consonant can be typed straight through.
 */
function kbInsert(text) {
  var el = kbTarget || $('ambWord');
  var start = el.selectionStart, end = el.selectionEnd;
  // selectionStart is null for some input states; fall back to appending.
  if (start === null || start === undefined) { el.value += text; }
  else {
    el.value = el.value.slice(0, start) + text + el.value.slice(end);
    var caret = start + text.length;
    el.setSelectionRange(caret, caret);
  }
  fireInput(el);
  el.focus();
}

// Delete one code point before the caret (not one UTF-16 unit).
function kbBackspace() {
  var el = kbTarget || $('ambWord');
  var start = el.selectionStart, end = el.selectionEnd;
  if (start === null || start === undefined) {
    el.value = Array.from(el.value).slice(0, -1).join('');
    fireInput(el);
    el.focus();
    return;
  }
  if (start !== end) {
    el.value = el.value.slice(0, start) + el.value.slice(end);
    el.setSelectionRange(start, start);
  } else if (start > 0) {
    // Step back over a full code point so surrogate pairs stay intact.
    var cut = start - 1;
    var code = el.value.charCodeAt(cut);
    if (cut > 0 && code >= 0xDC00 && code <= 0xDFFF) cut--;
    el.value = el.value.slice(0, cut) + el.value.slice(start);
    el.setSelectionRange(cut, cut);
  }
  fireInput(el);
  el.focus();
}

function keyButton(k) {
  var b = document.createElement('div');
  b.className = 'key' + (k.wide ? ' wide' : '');
  b.textContent = k.label;
  b.title = k.title || '';
  // Stop the click from stealing focus, so the caret position survives.
  b.addEventListener('mousedown', function (e) { e.preventDefault(); });
  b.onclick = function () { kbInsert(k.insert); };
  return b;
}

function renderKeyboard(tabId) {
  var tab = null;
  for (var i = 0; i < KB_TABS.length; i++) if (KB_TABS[i].id === tabId) tab = KB_TABS[i];
  if (!tab) return;

  var tabs = $('kbTabs');
  tabs.innerHTML = '';
  KB_TABS.forEach(function (t) {
    var meta = kbTabMeta(t);
    var el = document.createElement('button');
    el.className = 'tab' + (t.id === tabId ? ' active' : '');
    el.textContent = meta.name;
    el.title = meta.hint;
    el.onclick = function () { renderKeyboard(t.id); };
    tabs.appendChild(el);
  });

  var box = $('keys');
  box.innerHTML = '';
  // Heading each source group only when the tab holds more than one, so a
  // single-group tab isn't captioned with its own name twice.
  var labelled = tab.from.length > 1;
  tab.from.forEach(function (gid) {
    var g = kbGroup(gid);
    if (!g) return;
    if (labelled) {
      var h = document.createElement('div');
      h.className = 'ksec';
      h.textContent = g.name;
      h.title = g.hint || '';
      box.appendChild(h);
    }
    g.keys.forEach(function (k) { box.appendChild(keyButton(k)); });
  });

  setStatus($('kbHint'), kbTabMeta(tab).hint);
}

(function initKeyboard() {
  ['word', 'letterA', 'letterB', 'ambWord', 'readsAs'].forEach(function (id) {
    $(id).addEventListener('focus', function () { setKbTarget($(id)); });
  });
  setKbTarget($('ambWord'));

  ['kbSpace', 'kbBack', 'kbClear'].forEach(function (id) {
    $(id).addEventListener('mousedown', function (e) { e.preventDefault(); });
  });
  $('kbSpace').onclick = function () { kbInsert(' '); };
  $('kbBack').onclick = kbBackspace;
  $('kbClear').onclick = function () {
    var el = kbTarget || $('ambWord');
    el.value = '';
    fireInput(el);
    el.focus();
  };

  renderKeyboard('letters');
})();

// ---------------------------------------------------------------- diagnostics

$('btnEnv').onclick = async function () {
  log('=== API ===');
  if (!CEP.available()) { log('CEP bridge unavailable — not running inside Illustrator?'); return; }
  var env = CEP.hostEnv();
  if (env) log('host: ' + env.appName + ' ' + env.appVersion + ' (' + env.appLocale + ')');
  try { log(await host('ambProbeEnv()')); } catch (e) { log('ERROR ' + e.message); }
};

$('btnSel').onclick = async function () {
  log('=== SELECTION ===');
  try {
    log(await host('ambProbeSelection()'));
    log('stats: ' + await host('ambSelectionStats()'));
  } catch (e) { log('ERROR ' + e.message); }
};

$('btnExport').onclick = async function () {
  log('=== EXPORT ===');
  try {
    var stats = parseStats(await host('ambSelectionStats()'));
    var svg = await host('ambExportSelectionSVG()');
    var geo = svgGeometry(svg);
    log('SVG length: ' + svg.length);
    log('elements=' + geo.elements + ' subpaths=' + geo.subpaths + ' primitives=' + geo.primitives);
    log(compareGeometry(stats, geo).message);
    log('head:\n' + svg.slice(0, 400));
  } catch (e) { log('ERROR ' + e.message); }
};

$('btnPing').onclick = async function () {
  log('=== PING ' + SERVICE + ' ===');
  try {
    var h = await service('/health');
    log('OK ' + safeStringify(h));
  } catch (e) {
    log('FAILED ' + e.message + '  — is `npm start` running in the repo?');
  }
};

$('btnClear').onclick = function () { logEl.textContent = ''; };
$('btnCopy').onclick = function () {
  var ta = document.createElement('textarea');
  ta.value = logEl.textContent;
  document.body.appendChild(ta);
  ta.select();
  try { document.execCommand('copy'); log('(copied)'); }
  catch (e) { log('copy failed: ' + e.message); }
  document.body.removeChild(ta);
};

// Restore combinations staged before the panel was last closed, so a word part
// way through building survives a reload.
(function initStaging() {
  staged = stageLoad();
  renderStaged();
  if (staged.length) {
    log('[stage] restored ' + staged.length + ' staged combination(s) for the next word');
  }
  // Restore the chosen save mode, and label the button either way.
  setSaveMode(loadSaveMode(), false);

  /*
   * And whether those chips belong to a word being CORRECTED rather than a new
   * one. Without this a reload mid-correction would leave the chips in place but
   * lose the target row, so "Save changes" would become "add another row" —
   * exactly the duplicate this feature exists to prevent.
   */
  var s = editStore();
  var wasEditing = '';
  if (s) { try { wasEditing = s.getItem(EDIT_KEY) || ''; } catch (e) { wasEditing = ''; } }
  setEditing(wasEditing);
  if (wasEditing) {
    setStatus($('wordStatus'),
      'Still correcting ' + wasEditing + ' — Save changes to write it, or Cancel.', 'warn');
    log('[word edit] resumed correcting ' + wasEditing);
  }
})();

/*
 * Which sections are open is remembered, so the panel comes back the way it was
 * left rather than re-expanding everything on every reload.
 */
var OPEN_KEY = 'ambigram.openSections';

(function initSections() {
  var ids = ['pairWrap', 'datasetWrap', 'wordWrap', 'kbWrap', 'diag'];
  var s = stageStore();
  var saved = null;
  if (s) {
    try { saved = JSON.parse(s.getItem(OPEN_KEY) || 'null'); } catch (e) { saved = null; }
  }

  ids.forEach(function (id) {
    var el = $(id);
    if (!el) return;
    if (saved && Object.prototype.hasOwnProperty.call(saved, id)) el.open = !!saved[id];
    el.addEventListener('toggle', function () {
      if (!s) return;
      var state = {};
      ids.forEach(function (other) {
        var o = $(other);
        if (o) state[other] = !!o.open;
      });
      try { s.setItem(OPEN_KEY, JSON.stringify(state)); } catch (e) { /* quota/disabled */ }
    });
  });
})();

/*
 * Confirm the service is reachable at load so failures aren't a surprise later.
 *
 * Only the font names are fetched — not the word list, which carries a thumbnail
 * per row. The words load when you ask for them.
 */
(async function () {
  try {
    await service('/health');
    setStatus($('findStatus'), 'Service connected.', 'ok');
    try {
      var f = await service('/fonts');
      fillFontChoices(f.fonts);
    } catch (eF) { log('font list unavailable: ' + eF.message); }
  } catch (e) {
    setStatus($('findStatus'), 'Service not reachable — run `npm start`.', 'err');
    openDiag();
    log('startup ping failed: ' + e.message);
  }
})();
