// Staging combinations for the next word — the real panel code, executed.
//
// This is the flow: "Save & add to word" on a new combination, or + on a stored
// one, collects green chips under the word field; "Save selection as word" sends
// them as the word's combination list. All of it is panel JS, so unlike the
// Illustrator export path it can be driven here rather than only in the app.
//
// Run: node --test test/staging.test.js
import { test } from 'node:test';
import assert from 'node:assert';

import { loadPanel, makeStorage, makeFetch } from './panel-harness.js';

const STAGE_KEY = 'ambigram.stagedCombinations';
const MODE_KEY = 'ambigram.saveMode';

// Reach the panel's staging functions. They're top-level declarations in the
// panel script, so the sandbox exposes them directly.
function panel(opts) {
  const p = loadPanel(opts);
  return {
    ...p,
    add: p.sandbox.stageAdd,
    remove: p.sandbox.stageRemove,
    clear: p.sandbox.stageClear,
    isStaged: p.sandbox.isStaged,
    get staged() { return p.sandbox.staged; },
    chips: () => p.doc.getElementById('wordChips').children,
    hint: () => p.doc.getElementById('chipHint').textContent,
  };
}

const KX = { key: 'ক|খ', letters: ['ক', 'খ'], variantId: 'v1' };
const GG = { key: 'গ|ঘ', letters: ['গ', 'ঘ'], variantId: 'v2' };

// Chip parts by class rather than position: a fragment chip carries a badge too,
// which shifts everything after it.
const chipX = (chip) => chip.children.find((c) => c.className === 'wx');
const chipBadge = (chip) => chip.children.find((c) => c.className === 'fragbadge');
// The label is built from parts (each letter is its own clickable key), so its
// text has to be gathered from the descendants rather than read off one node.
const textOf = (el) => (el.children.length ? el.children.map(textOf).join('') : el.textContent);
const chipLabelEl = (chip) => chip.children.find((c) => c.className === 'wlabel');
const chipLabel = (chip) => textOf(chipLabelEl(chip));
const chipKeys = (chip) => chipLabelEl(chip).children.filter((c) => c.className === 'ckey');

test('adding a combination renders a chip', () => {
  const p = panel();
  assert.strictEqual(p.chips().length, 0, 'starts empty');

  assert.strictEqual(p.add(KX), true);
  assert.strictEqual(p.chips().length, 1);
  assert.strictEqual(p.staged.length, 1);
  assert.ok(p.hint().includes('1 combination'), `hint was: ${p.hint()}`);
});

test('the chip is labelled with the letters, not the sorted key', () => {
  const p = panel();
  // keyOf sorts, so the key alone can't say which letter was which. The chip
  // carries letters so the label matches what the user selected.
  p.add({ key: 'অ|বা', letters: ['বা', 'অ'], variantId: 'v1' });
  const label = chipLabel(p.chips()[0]);
  assert.strictEqual(label, 'বা↔অ');
});

test('a combining mark in a chip label gets a dotted circle', () => {
  const p = panel();
  p.add({ key: 'ক|ী', letters: ['ক', 'ী'], variantId: 'v1' });
  const label = chipLabel(p.chips()[0]);
  assert.strictEqual(label, 'ক↔◌ী', 'a lone vowel sign needs the dotted circle');
});

/*
 * The chips hold exactly the letters the word is made of, so they double as the
 * fastest keyboard for typing that word — and, unlike hunting on the keyboard,
 * they can't pick a lookalike letter.
 */
test('clicking a letter in a chip types it into the word field', () => {
  const p = panel();
  p.add({ key: 'ক|রু', letters: ['রু', 'ক'], variantId: 'v1' });
  const keys = chipKeys(p.chips()[0]);
  assert.strictEqual(keys.length, 2, 'both letters are keys');

  const word = p.doc.getElementById('ambWord');
  keys[0].onclick({});
  keys[1].onclick({});
  assert.strictEqual(word.value, 'রুক', 'letters land in the dataset word, in click order');
});

test('a chip key inserts the bare letter, not the dotted-circle display form', () => {
  const p = panel();
  p.add({ key: 'ক|ী', letters: ['ক', 'ী'], variantId: 'v1' });
  const keys = chipKeys(p.chips()[0]);
  assert.strictEqual(keys[1].textContent, '◌ী', 'shown against a dotted circle');
  keys[1].onclick({});
  assert.strictEqual(p.doc.getElementById('ambWord').value, 'ী', 'inserts bare');
});

test('a chip key follows the focused field and respects the caret', () => {
  const p = panel();
  p.add(KX);
  const word = p.doc.getElementById('word');
  word.dispatch('focus');
  word.value = 'গঘ';
  word.setSelectionRange(1, 1);
  chipKeys(p.chips()[0])[0].onclick({});
  assert.strictEqual(word.value, 'গকঘ', 'inserted at the caret of the focused field');
  assert.strictEqual(p.doc.getElementById('ambWord').value, '', 'dataset word untouched');
});

test('a chip key click does not reach the chip itself', () => {
  const p = panel();
  p.add(KX);
  let stopped = false;
  chipKeys(p.chips()[0])[0].onclick({ stopPropagation: () => { stopped = true; } });
  assert.ok(stopped, 'typing a letter must not double as a chip interaction');
});

/*
 * The keyboard's keys swallow mousedown to hold the caret; a chip key must NOT,
 * because the chip around it is the drag handle and the order of chips is the
 * word's reading order. Verified in the browser too: a drag started on a letter
 * still moves the chip.
 */
test('a chip key leaves mousedown alone, so a drag can start on a letter', () => {
  const p = panel();
  p.add(KX);
  let prevented = false;
  chipKeys(p.chips()[0])[0].dispatch('mousedown', {
    preventDefault: () => { prevented = true; },
  });
  assert.ok(!prevented, 'swallowing mousedown here would make the chip undraggable');
});

test('the same version cannot be staged twice', () => {
  const p = panel();
  assert.strictEqual(p.add(KX), true);
  assert.strictEqual(p.add(KX), false, 'second add is refused');
  assert.strictEqual(p.staged.length, 1);
  assert.ok(p.hint().toLowerCase().includes('already'), `hint was: ${p.hint()}`);
});

test('two different versions of one pair can both be staged', () => {
  const p = panel();
  p.add({ key: 'ক|খ', letters: ['ক', 'খ'], variantId: 'v1' });
  p.add({ key: 'ক|খ', letters: ['ক', 'খ'], variantId: 'v2' });
  assert.strictEqual(p.staged.length, 2, 'using two renderings is legitimate');
});

test('an entry without a key or version is refused', () => {
  const p = panel();
  assert.strictEqual(p.add({ key: 'ক|খ' }), false, 'no variant → names no file');
  assert.strictEqual(p.add({ variantId: 'v1' }), false, 'no key');
  assert.strictEqual(p.add(null), false);
  assert.strictEqual(p.staged.length, 0);
});

test('the × on a chip removes just that one', () => {
  const p = panel();
  p.add(KX);
  p.add(GG);
  assert.strictEqual(p.chips().length, 2);

  // Find × by class, not position — a fragment chip carries a badge too.
  chipX(p.chips()[0]).onclick();
  assert.strictEqual(p.staged.length, 1);
  assert.strictEqual(p.staged[0].key, 'গ|ঘ', 'the other one survived');
  assert.strictEqual(p.chips().length, 1);
});

test('clearing empties the list and the hint', () => {
  const p = panel();
  p.add(KX);
  p.clear();
  assert.strictEqual(p.staged.length, 0);
  assert.strictEqual(p.chips().length, 0);
  assert.strictEqual(p.hint(), '', 'no dangling count');
});

// ---------------------------------------------------------------- fragment badge

const FRAG = {
  key: 'ক|খ', letters: ['ক', 'খ'], variantId: 'v9',
  granularity: 'fragment',
  fragments: [{ letter: 'ক', part: 'beginning', note: 'upper bowl' }],
};

test('a staged fragment chip carries a badge', () => {
  const p = panel();
  p.add(FRAG);
  const chip = p.chips()[0];
  const badge = chipBadge(chip);
  assert.ok(badge, 'badge rendered');
  assert.strictEqual(badge.textContent, 'FRAG');
  assert.ok(badge.title.includes('beginning'), `title was: ${badge.title}`);
  assert.ok(badge.title.includes('upper bowl'), 'the note reaches the tooltip');
  // The label still reads normally alongside it.
  assert.strictEqual(chipLabel(chip), 'ক↔খ');
});

test('a whole-letter chip gets no badge', () => {
  const p = panel();
  p.add(KX);
  assert.strictEqual(chipBadge(p.chips()[0]), undefined);
});

test('the badge survives a panel reload', () => {
  const store = makeStorage();
  const first = panel({ localStorage: store });
  first.add(FRAG);

  const second = panel({ localStorage: store });
  assert.ok(chipBadge(second.chips()[0]), 'fragment-ness persisted with the chip');
  assert.strictEqual(second.staged[0].granularity, 'fragment');
});

test('the × still works on a chip that has a badge', () => {
  const p = panel();
  p.add(FRAG);
  chipX(p.chips()[0]).onclick();
  assert.strictEqual(p.staged.length, 0, 'badge must not shift the × out of reach');
});

// ---------------------------------------------------------------- fragment inputs

/*
 * The ticks live under each letter field, so a combination can be marked a
 * fragment of either letter or of both.
 */
function fragPanel() {
  const p = loadPanel({ host: HOST_OK });
  p.doc.getElementById('letterA').value = 'ক';
  p.doc.getElementById('letterB').value = 'খ';
  return p;
}

test('the detail row appears only when its tick is on', () => {
  const { doc, sandbox } = fragPanel();
  assert.ok(!doc.getElementById('fragDetailA').className.includes('on'), 'starts hidden');

  doc.getElementById('fragA').checked = true;
  doc.getElementById('fragA').dispatch('change');
  assert.ok(doc.getElementById('fragDetailA').className.includes('on'), 'revealed');
  assert.ok(!doc.getElementById('fragDetailB').className.includes('on'), 'the other side untouched');

  doc.getElementById('fragA').checked = false;
  doc.getElementById('fragA').dispatch('change');
  assert.ok(!doc.getElementById('fragDetailA').className.includes('on'), 'hidden again');
  assert.strictEqual(sandbox.readFragments().length, 0);
});

test('the detail row is labelled with the letter, and follows the field', () => {
  const { doc } = fragPanel();
  doc.getElementById('letterA').dispatch('input');
  assert.strictEqual(doc.getElementById('fragWhoA').textContent, 'ক', 'the letter, not "A"');

  doc.getElementById('letterA').value = 'ী';
  doc.getElementById('letterA').dispatch('input');
  assert.strictEqual(doc.getElementById('fragWhoA').textContent, '◌ী',
    'a lone vowel sign gets its dotted circle here too');
});

test('an empty letter field falls back to the A/B label', () => {
  const { doc } = loadPanel();
  assert.strictEqual(doc.getElementById('fragWhoA').textContent, 'A');
  assert.strictEqual(doc.getElementById('fragWhoB').textContent, 'B');
});

test('readFragments reports the ticked sides, naming their letters', () => {
  const { doc, sandbox } = fragPanel();
  doc.getElementById('fragA').checked = true;
  doc.getElementById('fragPartA').value = 'beginning';
  doc.getElementById('fragNoteA').value = 'upper bowl';
  doc.getElementById('fragB').checked = true;
  doc.getElementById('fragPartB').value = 'end';

  // Through JSON: the objects are built inside the vm, so their prototypes come
  // from that realm and deepStrictEqual counts them as different.
  assert.deepStrictEqual(JSON.parse(JSON.stringify(sandbox.readFragments())), [
    { letter: 'ক', part: 'beginning', note: 'upper bowl' },
    { letter: 'খ', part: 'end', note: '' },
  ]);
});

test('a ticked side with no letter typed is skipped', () => {
  const { doc, sandbox } = fragPanel();
  doc.getElementById('letterB').value = '';
  doc.getElementById('fragB').checked = true;
  doc.getElementById('fragPartB').value = 'end';
  assert.strictEqual(sandbox.readFragments().length, 0,
    'a fragment that names no letter cannot be recorded against one');
});

test('the save sends the fragments, and lets the server name the granularity', async () => {
  const fetch = makeFetch({
    '/health': { ok: true },
    '/words': { count: 0, words: [] },
    '/save': {
      ok: true, key: 'ক|খ', variantId: 'v1', variantCount: 1, duplicate: false,
      svgFile: 'k.svg', granularity: 'fragment',
      fragments: [{ letter: 'ক', part: 'beginning', note: 'upper bowl' }],
    },
    '/lookup': { have: true, key: 'ক|খ', letters: ['ক', 'খ'], variants: [] },
  });
  const p = loadPanel({ fetch, host: HOST_OK });
  p.doc.getElementById('letterA').value = 'ক';
  p.doc.getElementById('letterB').value = 'খ';
  p.doc.getElementById('fragA').checked = true;
  p.doc.getElementById('fragPartA').value = 'beginning';
  p.doc.getElementById('fragNoteA').value = 'upper bowl';

  await p.doc.getElementById('btnSave').onclick();

  const body = fetch.calls.find(([u]) => u.includes('/save'))[1];
  assert.deepStrictEqual(body.fragments, [
    { letter: 'ক', part: 'beginning', note: 'upper bowl' },
  ]);
  assert.strictEqual(body.granularity, undefined,
    'the server derives it; sending it too could disagree');
  assert.ok(p.doc.getElementById('saveStatus').textContent.includes('FRAGMENT'),
    `a stray tick must be visible: ${p.doc.getElementById('saveStatus').textContent}`);
});

test('Save & add stages the fragment detail with the combination', async () => {
  const fetch = makeFetch({
    '/health': { ok: true },
    '/words': { count: 0, words: [] },
    '/save': {
      ok: true, key: 'ক|খ', variantId: 'v1', variantCount: 1, duplicate: false,
      svgFile: 'k.svg', granularity: 'fragment',
      fragments: [{ letter: 'ক', part: 'end', note: '' }],
    },
    '/lookup': { have: true, key: 'ক|খ', letters: ['ক', 'খ'], variants: [] },
  });
  const p = loadPanel({ fetch, host: HOST_OK });
  p.doc.getElementById('letterA').value = 'ক';
  p.doc.getElementById('letterB').value = 'খ';
  p.doc.getElementById('fragA').checked = true;
  p.doc.getElementById('fragPartA').value = 'end';
  p.doc.getElementById('miSaveAdd').onclick();

  await p.doc.getElementById('btnSave').onclick();

  assert.strictEqual(p.sandbox.staged.length, 1);
  assert.strictEqual(p.sandbox.staged[0].granularity, 'fragment');
  assert.ok(chipBadge(p.doc.getElementById('wordChips').children[0]), 'chip badged');
});

// ---------------------------------------------------------------- reordering

/*
 * The chip order IS the word's reading order — it gets written to the sheet that
 * way — and you rarely build a word strictly left to right, so it has to be
 * rearrangeable after the fact.
 */
const CH = (k, a, b, v) => ({ key: k, letters: [a, b], variantId: v });
// Spread into this realm first: mapping the vm's array returns a vm array, which
// deepStrictEqual rejects as "same structure but not reference-equal".
const keysOf = (p) => [...p.staged].map((c) => c.key);

test('a chip can be moved later in the order', () => {
  const p = panel();
  p.add(CH('ক|খ', 'ক', 'খ', 'v1'));
  p.add(CH('গ|ঘ', 'গ', 'ঘ', 'v2'));
  p.add(CH('চ|ছ', 'চ', 'ছ', 'v3'));

  assert.strictEqual(p.sandbox.stageMove(0, 2), true);
  assert.deepStrictEqual(keysOf(p), ['গ|ঘ', 'চ|ছ', 'ক|খ']);
});

test('a chip can be moved earlier in the order', () => {
  const p = panel();
  p.add(CH('ক|খ', 'ক', 'খ', 'v1'));
  p.add(CH('গ|ঘ', 'গ', 'ঘ', 'v2'));
  p.add(CH('চ|ছ', 'চ', 'ছ', 'v3'));

  p.sandbox.stageMove(2, 0);
  assert.deepStrictEqual(keysOf(p), ['চ|ছ', 'ক|খ', 'গ|ঘ']);
});

test('moving a chip onto itself changes nothing', () => {
  const p = panel();
  p.add(CH('ক|খ', 'ক', 'খ', 'v1'));
  p.add(CH('গ|ঘ', 'গ', 'ঘ', 'v2'));
  assert.strictEqual(p.sandbox.stageMove(1, 1), false, 'reported as a no-op');
  assert.deepStrictEqual(keysOf(p), ['ক|খ', 'গ|ঘ']);
});

test('an out-of-range move is refused rather than corrupting the list', () => {
  const p = panel();
  p.add(CH('ক|খ', 'ক', 'খ', 'v1'));
  p.add(CH('গ|ঘ', 'গ', 'ঘ', 'v2'));
  for (const [from, to] of [[-1, 0], [5, 0], [0, 9], [0, -2]]) {
    assert.strictEqual(p.sandbox.stageMove(from, to), false, `${from}->${to}`);
  }
  assert.deepStrictEqual(keysOf(p), ['ক|খ', 'গ|ঘ'], 'untouched');
  assert.strictEqual(p.chips().length, 2);
});

test('reordering persists, so the order survives a panel reload', () => {
  const store = makeStorage();
  const first = panel({ localStorage: store });
  first.add(CH('ক|খ', 'ক', 'খ', 'v1'));
  first.add(CH('গ|ঘ', 'গ', 'ঘ', 'v2'));
  first.sandbox.stageMove(0, 1);

  const second = panel({ localStorage: store });
  assert.deepStrictEqual(keysOf(second), ['গ|ঘ', 'ক|খ']);
});

test('the × still removes the right chip after a reorder', () => {
  const p = panel();
  p.add(CH('ক|খ', 'ক', 'খ', 'v1'));
  p.add(CH('গ|ঘ', 'গ', 'ঘ', 'v2'));
  p.add(CH('চ|ছ', 'চ', 'ছ', 'v3'));
  p.sandbox.stageMove(2, 0);           // চ|ছ first

  // Remove what is now the middle chip.
  chipX(p.chips()[1]).onclick();
  assert.deepStrictEqual(keysOf(p), ['চ|ছ', 'গ|ঘ'],
    'indices were rebuilt by the re-render, not left stale');
});

test('chips are marked draggable and carry the drag handlers', () => {
  const p = panel();
  p.add(CH('ক|খ', 'ক', 'খ', 'v1'));
  const chip = p.chips()[0];
  assert.strictEqual(chip.draggable, true);
  for (const ev of ['dragstart', 'dragover', 'drop', 'dragend', 'dragleave']) {
    assert.ok(chip.listeners[ev] && chip.listeners[ev].length, `${ev} wired`);
  }
});

test('the reordered order is what goes to the word save', async () => {
  const p = wordPanel();
  p.sandbox.stageAdd(CH('ক|খ', 'ক', 'খ', 'v1'));
  p.sandbox.stageAdd(CH('গ|ঘ', 'গ', 'ঘ', 'v2'));
  p.sandbox.stageMove(1, 0);

  await p.doc.getElementById('btnSaveWord').onclick();
  await settle();
  assert.deepStrictEqual([...p.body().combinations].map((c) => c.key), ['গ|ঘ', 'ক|খ'],
    'the sheet gets the order shown on screen');
});

// ---------------------------------------------------------------- persistence

test('staged combinations survive a panel reload', () => {
  const store = makeStorage();
  const first = panel({ localStorage: store });
  first.add(KX);
  first.add(GG);

  // Same storage, fresh panel — as after closing and reopening the panel.
  const second = panel({ localStorage: store });
  assert.strictEqual(second.staged.length, 2, 'restored from storage');
  assert.strictEqual(second.chips().length, 2, 'and re-rendered');
  assert.deepStrictEqual(second.staged.map((c) => c.key), ['ক|খ', 'গ|ঘ']);
});

test('removing a chip persists too', () => {
  const store = makeStorage();
  const first = panel({ localStorage: store });
  first.add(KX);
  first.add(GG);
  chipX(first.chips()[0]).onclick();

  const second = panel({ localStorage: store });
  assert.deepStrictEqual(second.staged.map((c) => c.key), ['গ|ঘ']);
});

test('clearing persists, so the next word starts empty', () => {
  const store = makeStorage();
  const first = panel({ localStorage: store });
  first.add(KX);
  first.clear();

  const second = panel({ localStorage: store });
  assert.strictEqual(second.staged.length, 0);
});

test('a host without localStorage still stages, just without persisting', () => {
  const p = panel({ localStorage: null });
  assert.strictEqual(p.add(KX), true, 'must not throw or refuse');
  assert.strictEqual(p.staged.length, 1);
  assert.strictEqual(p.chips().length, 1);
});

test('corrupt stored state is ignored rather than crashing the panel', () => {
  // A truncated write, or something else using the key.
  for (const junk of ['not json', '{"not":"an array"}', '[', '3']) {
    const store = makeStorage({ [STAGE_KEY]: junk });
    const p = panel({ localStorage: store });
    assert.strictEqual(p.staged.length, 0, `should reset on: ${junk}`);
    assert.strictEqual(p.add(KX), true, 'and still work afterwards');
  }
});

// ---------------------------------------------------------------- split button

test('the caret toggles the save menu, and a document click closes it', () => {
  const { doc } = loadPanel();
  const menu = doc.getElementById('saveMenu');
  assert.ok(!menu.className.includes('open'), 'starts closed');

  doc.getElementById('btnSaveMenu').onclick({ stopPropagation() {} });
  assert.ok(menu.className.includes('open'), 'caret opens it');

  doc.getElementById('btnSaveMenu').onclick({ stopPropagation() {} });
  assert.ok(!menu.className.includes('open'), 'caret closes it again');

  doc.getElementById('btnSaveMenu').onclick({ stopPropagation() {} });
  doc.dispatch('click');
  assert.ok(!menu.className.includes('open'), 'a click elsewhere dismisses it');
});

/*
 * The menu SELECTS the button's mode; it does not fire the action itself. So
 * picking an item must relabel the button and tick the item, and nothing else.
 */
test('the button defaults to plain Save selection', () => {
  const { doc, sandbox } = loadPanel();
  assert.strictEqual(sandbox.saveMode, 'save');
  assert.strictEqual(doc.getElementById('btnSave').textContent, 'Save selection');
  assert.ok(doc.getElementById('miSave').className.includes('active'), 'ticked in the menu');
  assert.ok(!doc.getElementById('miSaveAdd').className.includes('active'));
});

test('picking a mode replaces what the button is', () => {
  const { doc, sandbox } = loadPanel();
  doc.getElementById('miSaveAdd').onclick();

  assert.strictEqual(sandbox.saveMode, 'saveAdd');
  assert.strictEqual(doc.getElementById('btnSave').textContent, 'Save & add',
    'the button becomes the chosen action');
  assert.ok(doc.getElementById('btnSave').title.includes('stage'),
    `title should explain it: ${doc.getElementById('btnSave').title}`);
  assert.ok(doc.getElementById('miSaveAdd').className.includes('active'), 'tick moved');
  assert.ok(!doc.getElementById('miSave').className.includes('active'), 'tick left the other');
  assert.ok(!doc.getElementById('saveMenu').className.includes('open'), 'menu closed');
});

test('picking a mode does not itself save', async () => {
  const fetch = makeFetch({ '/health': { ok: true }, '/words': { count: 0, words: [] } });
  const { doc } = loadPanel({ fetch });
  await Promise.resolve();
  const before = fetch.calls.length;

  doc.getElementById('miSaveAdd').onclick();
  doc.getElementById('miSave').onclick();

  assert.strictEqual(fetch.calls.length, before, 'menu items are choices, not buttons');
});

test('switching back to plain save restores the label', () => {
  const { doc, sandbox } = loadPanel();
  doc.getElementById('miSaveAdd').onclick();
  doc.getElementById('miSave').onclick();
  assert.strictEqual(sandbox.saveMode, 'save');
  assert.strictEqual(doc.getElementById('btnSave').textContent, 'Save selection');
});

test('the chosen mode survives a panel reload', () => {
  const store = makeStorage();
  const first = loadPanel({ localStorage: store });
  first.doc.getElementById('miSaveAdd').onclick();
  assert.strictEqual(store.getItem(MODE_KEY), 'saveAdd');

  const second = loadPanel({ localStorage: store });
  assert.strictEqual(second.sandbox.saveMode, 'saveAdd');
  assert.strictEqual(second.doc.getElementById('btnSave').textContent, 'Save & add',
    'label reflects the restored mode, so a sticky choice is never hidden');
});

test('a nonsense stored mode falls back to plain save', () => {
  const store = makeStorage({ [MODE_KEY]: 'launchTheMissiles' });
  const { doc, sandbox } = loadPanel({ localStorage: store });
  assert.strictEqual(sandbox.saveMode, 'save');
  assert.strictEqual(doc.getElementById('btnSave').textContent, 'Save selection');
});

test('a host without localStorage still switches mode, just without persisting', () => {
  const { doc, sandbox } = loadPanel({ localStorage: null });
  doc.getElementById('miSaveAdd').onclick();
  assert.strictEqual(sandbox.saveMode, 'saveAdd', 'must not throw');
});

// ---------------------------------------------------------------- the mode acts

/*
 * The point of the mode: one click on the main button does whatever the label
 * says. Driven end to end through the panel — stubbed Illustrator replies and a
 * stubbed service — because the branch that matters is which flag savePair gets.
 */
const PAIR_SVG = '<svg viewBox="0 0 30 30"><path d="M0,0 L10,0 L10,10 Z"/><path d="M20,20 L30,20 L30,30 Z"/></svg>';
const PAIR_STATS = 'selected=2;paths=2;points=8;invisible=0;other=0';

const HOST_OK = {
  'ambSelectionStats()': 'OK:' + PAIR_STATS,
  'ambExportSelectionSVG()': 'OK:' + PAIR_SVG,
};
const SAVE_REPLY = {
  ok: true, key: 'ক|খ', variantId: 'v1', variantCount: 1,
  duplicate: false, svgFile: 'k.svg', sourceWord: '',
};

function savePanel(store) {
  const fetch = makeFetch({
    '/health': { ok: true },
    '/words': { count: 0, words: [] },
    '/save': SAVE_REPLY,
    '/lookup': { have: true, key: 'ক|খ', letters: ['ক', 'খ'], variants: [] },
  });
  const p = loadPanel({ fetch, host: HOST_OK, localStorage: store || makeStorage() });
  p.doc.getElementById('letterA').value = 'ক';
  p.doc.getElementById('letterB').value = 'খ';
  return { ...p, fetch };
}

test('in plain mode the button saves without staging', async () => {
  const p = savePanel();
  await p.doc.getElementById('btnSave').onclick();

  assert.ok(p.fetch.calls.some(([u]) => u.includes('/save')), 'it saved');
  assert.strictEqual(p.sandbox.staged.length, 0, 'and staged nothing');
});

test('in Save & add mode the same button also stages the combination', async () => {
  const p = savePanel();
  p.doc.getElementById('miSaveAdd').onclick();
  await p.doc.getElementById('btnSave').onclick();

  assert.ok(p.fetch.calls.some(([u]) => u.includes('/save')), 'it still saved');
  assert.strictEqual(p.sandbox.staged.length, 1, 'and staged it');
  assert.strictEqual(p.sandbox.staged[0].key, 'ক|খ');
  assert.strictEqual(p.sandbox.staged[0].variantId, 'v1',
    'the version just written, so the sheet links to the right file');
  // Spread into this realm's Array: values built inside the vm carry the vm's
  // Array.prototype, which deepStrictEqual counts as a mismatch.
  assert.deepStrictEqual([...p.sandbox.staged[0].letters], ['ক', 'খ'],
    'letters kept for the chip label');
  assert.strictEqual(p.doc.getElementById('wordChips').children.length, 1, 'chip rendered');
});

test('a duplicate save still stages — you meant to use it in this word', async () => {
  const fetch = makeFetch({
    '/health': { ok: true },
    '/words': { count: 0, words: [] },
    '/save': { ...SAVE_REPLY, duplicate: true, variantCount: 3 },
    '/lookup': { have: true, key: 'ক|খ', letters: ['ক', 'খ'], variants: [] },
  });
  const p = loadPanel({ fetch, host: HOST_OK });
  p.doc.getElementById('letterA').value = 'ক';
  p.doc.getElementById('letterB').value = 'খ';
  p.doc.getElementById('miSaveAdd').onclick();

  await p.doc.getElementById('btnSave').onclick();
  assert.strictEqual(p.sandbox.staged.length, 1,
    'nothing new was written, but the combination still belongs to this word');
});

test('the mode carries into the word save it feeds', async () => {
  const p = savePanel();
  p.doc.getElementById('miSaveAdd').onclick();
  await p.doc.getElementById('btnSave').onclick();

  // What Save layer as word would send. Spread first, so the array belongs to
  // this realm rather than the vm's.
  const payload = [...p.sandbox.staged].map((c) => ({ key: c.key, variantId: c.variantId }));
  assert.deepStrictEqual(payload, [{ key: 'ক|খ', variantId: 'v1' }]);
});

/*
 * The letters must be filled in before either save arm does anything — otherwise
 * a click would export the selection only to be rejected by the service.
 */
// ---------------------------------------------------------------- word save

/*
 * A word saves from the SELECTION, through the same export route as a pair. These
 * drive it end to end: stubbed Illustrator replies, stubbed service.
 */
const WORD_SVG = '<g>\n<path d="M0,0 L10,0 L10,10 Z"/>\n<path d="M20,20 L30,20 L30,30 Z"/>\n</g>';
const WORD_PNG = 'iVBORw0KGgoAAAANSUhEUg==';
const SEL_STATS = 'selected=2;paths=2;points=8;invisible=0;other=0';

const WORD_HOST = {
  'ambSelectionStats()': 'OK:' + SEL_STATS,
  'ambExportSelectionSVG()': 'OK:' + WORD_SVG,
  'ambExportSelectionPNG(600)': 'OK:' + WORD_PNG,
  'ambSelectionName()': 'OK:amb_word\nলেখা',
};

// The word save chains several awaits; let the microtask queue drain.
const settle = () => new Promise((r) => setImmediate(r));

const WORD_REPLY = {
  ok: true, id: 'amb_লেখা_strokes', ambigramType: 'ambigram',
  word1: 'লেখা', word2: 'লেখা', font: 'strokes',
  duplicate: false, png: true, combinationCount: 1,
};

function wordPanel(host, extraRoutes) {
  const fetch = makeFetch({
    '/health': { ok: true },
    '/words': { count: 0, words: [], fonts: ['strokes'] },
    '/word': WORD_REPLY,
    ...(extraRoutes || {}),
  });
  const p = loadPanel({ fetch, host: host || WORD_HOST });
  // Both fields are required before a save will export anything.
  p.doc.getElementById('ambWord').value = 'লেখা';
  p.doc.getElementById('fontName').value = 'strokes';
  return { ...p, fetch, body: () => (fetch.calls.find(([u]) => u.endsWith('/word')) || [])[1] };
}

test('the word saves what is selected, with its image', async () => {
  const p = wordPanel();
  await p.doc.getElementById('btnSaveWord').onclick();
  await settle();

  const body = p.body();
  assert.ok(body, 'posted to /word');
  assert.strictEqual(body.word_1, 'লেখা');
  assert.strictEqual(body.word_2, undefined, 'blank means it reads the same flipped');
  assert.strictEqual(body.font, 'strokes');
  assert.strictEqual(body.ambigram_type, undefined,
    'the server derives the type; sending it too could disagree');
  assert.strictEqual(body.svg, WORD_SVG, 'the selection export, verbatim');
  assert.strictEqual(body.png, WORD_PNG);
  assert.strictEqual(body.layer, 'লেখা', 'layer kept as provenance');
});

test('a second word makes it a symbiotogram', async () => {
  const p = wordPanel();
  p.doc.getElementById('readsAs').value = 'পৃথিবী';
  p.doc.getElementById('readsAs').dispatch('input');
  assert.strictEqual(p.doc.getElementById('typeTag').textContent, 'SYMBIOTOGRAM',
    'the panel says which kind before you save');

  await p.doc.getElementById('btnSaveWord').onclick();
  await settle();
  assert.strictEqual(p.body().word_2, 'পৃথিবী');
});

test('the type tag tracks the two words', () => {
  const { doc } = loadPanel();
  const tag = doc.getElementById('typeTag');
  assert.strictEqual(tag.textContent, 'AMBIGRAM', 'nothing typed yet');

  doc.getElementById('ambWord').value = 'লেখা';
  doc.getElementById('ambWord').dispatch('input');
  assert.strictEqual(tag.textContent, 'AMBIGRAM');

  doc.getElementById('readsAs').value = 'পৃথিবী';
  doc.getElementById('readsAs').dispatch('input');
  assert.strictEqual(tag.textContent, 'SYMBIOTOGRAM');

  // The same word in both boxes is still an ambigram, not a symbiotogram.
  doc.getElementById('readsAs').value = 'লেখা';
  doc.getElementById('readsAs').dispatch('input');
  assert.strictEqual(tag.textContent, 'AMBIGRAM');
});

/*
 * The bug: typing via the on-screen keyboard or a chip's letter keys sets
 * .value directly and never fired a real 'input' event, so the AMBIGRAM /
 * SYMBIOTOGRAM tag stayed on whatever it showed before — even once word 2 held
 * real text. That silent staleness was the only feedback the panel gave, and it
 * lied: a word intended as a symbiotogram could get its second reading typed
 * this way and still show (and, if the tag was trusted over the field, get saved
 * as) an ambigram. kbInsert/kbBackspace/kbClear now fire the field's own 'input'
 * listeners themselves — no test-only dispatch() call standing in for a real
 * keystroke.
 */
test('typing word 2 via the on-screen keyboard updates the type tag by itself', () => {
  const { doc } = loadPanel();
  const readsAs = doc.getElementById('readsAs');
  readsAs.dispatch('focus');                    // aims the keyboard at readsAs
  assert.strictEqual(doc.getElementById('typeTag').textContent, 'AMBIGRAM');

  var keys = doc.getElementById('keys').children.filter(
    (k) => k.className === 'key' || k.className === 'key wide');
  keys.find((k) => k._text === 'ক').onclick();   // no manual dispatch here
  assert.strictEqual(readsAs.value, 'ক', 'the letter did land');
  assert.strictEqual(doc.getElementById('typeTag').textContent, 'SYMBIOTOGRAM',
    'the tag must follow a virtual keystroke exactly like a real one');
});

test('typing word 2 via a chip letter updates the type tag by itself', () => {
  const p = panel();
  p.doc.getElementById('ambWord').value = 'ক';
  p.add({ key: 'ক|রু', letters: ['রু', 'ক'], variantId: 'v1' });

  p.doc.getElementById('readsAs').dispatch('focus');
  chipKeys(p.chips()[0])[0].onclick({});         // the "রু" key
  assert.strictEqual(p.doc.getElementById('readsAs').value, 'রু');
  assert.strictEqual(p.doc.getElementById('typeTag').textContent, 'SYMBIOTOGRAM',
    `word 2 was typed but the tag says: ${p.doc.getElementById('typeTag').textContent}`);
});

test('backspace and clear from the virtual keyboard also update the tag', () => {
  const { doc } = loadPanel();
  doc.getElementById('ambWord').value = 'ক';
  doc.getElementById('ambWord').dispatch('input');
  doc.getElementById('readsAs').dispatch('focus');
  doc.getElementById('readsAs').value = 'খখ';
  doc.getElementById('readsAs').dispatch('input');
  assert.strictEqual(doc.getElementById('typeTag').textContent, 'SYMBIOTOGRAM');

  doc.getElementById('readsAs').setSelectionRange(2, 2);
  doc.getElementById('kbBack').onclick();
  doc.getElementById('kbBack').onclick();
  assert.strictEqual(doc.getElementById('readsAs').value, '');
  assert.strictEqual(doc.getElementById('typeTag').textContent, 'AMBIGRAM',
    'an empty word 2 (however it got that way) is an ambigram');

  doc.getElementById('readsAs').value = 'গঘ';
  doc.getElementById('readsAs').dispatch('input');
  assert.strictEqual(doc.getElementById('typeTag').textContent, 'SYMBIOTOGRAM');
  doc.getElementById('kbClear').onclick();
  assert.strictEqual(doc.getElementById('typeTag').textContent, 'AMBIGRAM');
});

// ------------------------------------------------- shared font field

/*
 * The font field used to live only inside the Dataset section, but a pair
 * variant can legitimately be drawn in more than one font too — the same reason
 * a pairing holds a LIST of variants. One field, used by both saves.
 */
test('saving a pair sends the shared font field', async () => {
  const p = savePanel();
  p.doc.getElementById('fontName').value = 'brush';
  await p.doc.getElementById('btnSave').onclick();

  const body = p.fetch.calls.find(([u]) => u.includes('/save'))[1];
  assert.strictEqual(body.font, 'brush');
});

test('a pair saved with no font sends none, rather than an empty string', async () => {
  const p = savePanel();
  await p.doc.getElementById('btnSave').onclick();
  const body = p.fetch.calls.find(([u]) => u.includes('/save'))[1];
  assert.strictEqual(body.font, undefined);
});

test('the font just used in a pair save is remembered like a word save remembers it', async () => {
  const store = makeStorage();
  const p = savePanel(store);
  p.doc.getElementById('fontName').value = 'brush';
  await p.doc.getElementById('btnSave').onclick();
  assert.strictEqual(store.getItem('ambigram.lastFont'), 'brush');
});

test('a failed image export still saves the vector', async () => {
  // A build without ExportOptionsPNG24 is the realistic case here.
  const host = { ...WORD_HOST, 'ambExportSelectionPNG(600)': 'ERR: ExportOptionsPNG24 is undefined' };
  const p = wordPanel(host);
  await p.doc.getElementById('btnSaveWord').onclick();
  await settle();

  const body = p.body();
  assert.ok(body, 'still posted');
  assert.strictEqual(body.svg, WORD_SVG, 'vector intact');
  assert.strictEqual(body.png, undefined, 'no image, rather than a broken one');
});

test('the word save insists on a typed word', async () => {
  const p = wordPanel();
  // Let the panel's startup /words call land first: it writes the dataset count
  // into wordStatus, which would otherwise overwrite the warning asserted below.
  await settle();
  p.doc.getElementById('ambWord').value = '';
  await p.doc.getElementById('btnSaveWord').onclick();
  await settle();

  assert.strictEqual(p.body(), undefined, 'nothing posted');
  assert.ok(p.doc.getElementById('wordStatus').textContent.includes('word 1'),
    p.doc.getElementById('wordStatus').textContent);
});

/*
 * The font is part of the filename, so it is checked BEFORE the export — finding
 * out afterwards would waste a temp-document round trip in Illustrator.
 */
test('the word save insists on a font, before exporting anything', async () => {
  const p = wordPanel();
  await settle();
  p.doc.getElementById('fontName').value = '';
  await p.doc.getElementById('btnSaveWord').onclick();
  await settle();

  assert.strictEqual(p.body(), undefined, 'nothing posted');
  assert.ok(!p.fetch.calls.some(([u]) => u.includes('/word') && !u.includes('/words')),
    'and no export was attempted');
  assert.ok(p.doc.getElementById('wordStatus').textContent.toLowerCase().includes('font'),
    p.doc.getElementById('wordStatus').textContent);
});

test('fonts already used fill the combobox, and the last one is remembered', async () => {
  const store = makeStorage();
  const fetch = makeFetch({
    '/health': { ok: true },
    // Startup asks for the fonts alone; the word list is only fetched on demand.
    '/fonts': { count: 2, fonts: ['brush', 'strokes'] },
    '/words': { count: 0, words: [], fonts: ['brush', 'strokes'] },
    '/word': WORD_REPLY,
  });
  const p = loadPanel({ fetch, host: WORD_HOST, localStorage: store });
  await settle();

  const options = p.doc.getElementById('fontList').children.map((o) => o.value);
  assert.deepStrictEqual(options, ['brush', 'strokes'], 'offered as choices');

  // Saving remembers the font, so the next panel opens with it prefilled.
  p.doc.getElementById('ambWord').value = 'লেখা';
  p.doc.getElementById('fontName').value = 'strokes';
  await p.doc.getElementById('btnSaveWord').onclick();
  await settle();
  assert.strictEqual(store.getItem('ambigram.lastFont'), 'strokes');

  const next = loadPanel({ fetch, host: WORD_HOST, localStorage: store });
  await settle();
  assert.strictEqual(next.doc.getElementById('fontName').value, 'strokes', 'prefilled');
});

test('From name prefills from the selected group, falling back to its layer', async () => {
  const p = wordPanel();
  await settle();                      // let startup's /words write land first
  await p.doc.getElementById('btnWordFromName').onclick();
  await settle();
  assert.strictEqual(p.doc.getElementById('ambWord').value, 'amb_word', 'group name wins');

  const p2 = wordPanel({ ...WORD_HOST, 'ambSelectionName()': 'OK:\nলেখা' });
  await p2.doc.getElementById('btnWordFromName').onclick();
  await settle();
  assert.strictEqual(p2.doc.getElementById('ambWord').value, 'লেখা', 'layer name as fallback');

  const p3 = wordPanel({ ...WORD_HOST, 'ambSelectionName()': 'OK:\n' });
  await settle();
  p3.doc.getElementById('ambWord').value = '';   // wordPanel prefills it; start empty
  await p3.doc.getElementById('btnWordFromName').onclick();
  await settle();
  assert.strictEqual(p3.doc.getElementById('ambWord').value, '', 'nothing to read → left alone');
  assert.ok(p3.doc.getElementById('wordStatus').textContent.includes('unnamed'),
    p3.doc.getElementById('wordStatus').textContent);
});

test('the staged combinations go with the word, and the list then clears', async () => {
  const p = wordPanel();
  p.sandbox.stageAdd(KX);
  p.sandbox.stageAdd(GG);
  await p.doc.getElementById('btnSaveWord').onclick();
  await settle();

  // granularity rides along so the word's row can say which were fragments.
  assert.deepStrictEqual([...p.body().combinations], [
    { key: 'ক|খ', variantId: 'v1', granularity: 'letter', letters: ['ক', 'খ'] },
    { key: 'গ|ঘ', variantId: 'v2', granularity: 'letter', letters: ['গ', 'ঘ'] },
  ]);
  assert.strictEqual(p.sandbox.staged.length, 0, 'cleared for the next word');
  assert.strictEqual(p.doc.getElementById('wordChips').children.length, 0);
});

test('a duplicate word save keeps the staging list', async () => {
  const p = wordPanel(null, {
    '/word': { ok: true, id: 'amb_লেখা_strokes', ambigramType: 'ambigram', word1: 'লেখা', word2: 'লেখা', font: 'strokes', duplicate: true, png: true, combinationCount: 1 },
  });
  p.sandbox.stageAdd(KX);
  await p.doc.getElementById('btnSaveWord').onclick();
  await settle();

  assert.strictEqual(p.sandbox.staged.length, 1,
    'nothing was recorded, so discarding the list would lose work');
  assert.ok(p.doc.getElementById('wordStatus').textContent.includes('Already in the dataset'),
    p.doc.getElementById('wordStatus').textContent);
});

// ---------------------------------------------------------------- on demand

/*
 * Every word row carries a base64 thumbnail, so the listing is already six
 * figures of JSON and grows with the dataset. Loading it on open would spend that
 * on something you may not be looking at.
 */
test('the panel does not fetch the word list on open', async () => {
  const fetch = makeFetch({
    '/health': { ok: true },
    '/fonts': { count: 1, fonts: ['strokes'] },
    '/words': { count: 1, words: [], fonts: [] },
  });
  const p = loadPanel({ fetch, host: WORD_HOST });
  await settle();

  const asked = p.fetch ? [] : fetch.calls.map(([u]) => u);
  assert.ok(!asked.some((u) => /\/words$/.test(u)), `startup asked for: ${asked.join(', ')}`);
  assert.ok(asked.some((u) => /\/fonts$/.test(u)), 'but it does ask for the fonts');
  assert.strictEqual(p.doc.getElementById('wordTiles').children.length, 0, 'no tiles drawn');
});

test('Show words fetches and draws them, and toggles back off', async () => {
  const w = {
    id: 'sym_আমার_পৃথিবী_strokes', ambigram_type: 'symbiotogram',
    word_1: 'আমার', word_2: 'পৃথিবী', font: 'strokes',
    combinations: ['ক|খ'], combination_count: 1, fragment_count: 0,
    thumb: 'data:image/svg+xml;base64,PHN2Zy8+', has_png: true, created: '2026-08-01',
  };
  const fetch = makeFetch({
    '/health': { ok: true },
    '/fonts': { count: 1, fonts: ['strokes'] },
    '/words': { count: 1, words: [w], fonts: ['strokes'] },
  });
  const { doc } = loadPanel({ fetch, host: WORD_HOST });
  await settle();
  // The stub carries no text from the HTML, so the label is only checked once
  // the panel has set it.
  assert.strictEqual(doc.getElementById('wordTiles').children.length, 0);

  await doc.getElementById('btnWords').onclick();
  await settle();
  assert.strictEqual(doc.getElementById('wordTiles').children.length, 1, 'drawn on demand');
  assert.strictEqual(doc.getElementById('btnWords').textContent, 'Hide words');

  await doc.getElementById('btnWords').onclick();
  await settle();
  assert.strictEqual(doc.getElementById('wordTiles').children.length, 0, 'put away again');
  assert.strictEqual(doc.getElementById('btnWords').textContent, 'Show words');
});

// ------------------------------------------------- correcting a saved word

/*
 * ✎ on a word tile loads that row back into the dataset fields for correction, and
 * "Save changes" PUTs it to the same row. The point is that a mistake is fixable at
 * all: re-saving the same artwork fingerprints identical and changes nothing, so
 * without this a typo was permanent.
 */
const STORED_WORD = {
  id: 'sym_আমার_পৃথিবি_strokes', ambigram_type: 'symbiotogram',
  word_1: 'আমার', word_2: 'পৃথিবি', font: 'strokes',
  combinations: ['ক|খ', 'গ|ঘ'], combination_count: 2, fragment_count: 1,
  thumb: 'data:image/svg+xml;base64,PHN2Zy8+', has_png: true, created: '2026-08-01',
};
// What GET /word/:id adds over the index row: the variant, the reading order and
// the fragment flag, none of which the tile carries.
const STORED_FULL = {
  ...STORED_WORD,
  combinations: [
    { key: 'ক|খ', variant_id: 'v1', granularity: 'letter', letters: ['খ', 'ক'] },
    { key: 'গ|ঘ', variant_id: 'v2', granularity: 'fragment', letters: ['গ', 'ঘ'] },
  ],
  svg: WORD_SVG,
};

function editPanel(putReply) {
  const fetch = makeFetch({
    '/health': { ok: true },
    '/fonts': { count: 1, fonts: ['strokes'] },
    '/words': { count: 1, words: [STORED_WORD], fonts: ['strokes'] },
    // Same URL, two methods — this is why routes can be functions.
    '/word/': ({ method }) => (method === 'PUT'
      ? (putReply || {
        ok: true, id: 'sym_আমার_পৃথিবী_strokes', previousId: STORED_WORD.id,
        renamed: true, ambigramType: 'symbiotogram',
        word1: 'আমার', word2: 'পৃথিবী', font: 'strokes', combinationCount: 2,
      })
      : STORED_FULL),
  });
  const hostCalls = [];
  const p = loadPanel({ fetch, host: WORD_HOST, onHost: (e) => hostCalls.push(e) });
  return {
    ...p, fetch, hostCalls,
    tiles: () => p.doc.getElementById('wordTiles').children,
  };
}

const tileEdit = (tile) => tile.children.find((c) => c.className === 'wedit');
const showWords = async (p) => {
  await p.doc.getElementById('btnWords').onclick();
  await settle();
};

test('the pencil on a word tile loads it back into the fields and chips', async () => {
  const p = editPanel();
  await settle();
  await showWords(p);

  await tileEdit(p.tiles()[0]).onclick({ stopPropagation() {} });
  await settle();

  const doc = p.doc;
  assert.strictEqual(doc.getElementById('ambWord').value, 'আমার');
  assert.strictEqual(doc.getElementById('readsAs').value, 'পৃথিবি');
  assert.strictEqual(doc.getElementById('fontName').value, 'strokes');
  assert.strictEqual(p.sandbox.editingId, STORED_WORD.id, 'the target row is remembered');

  // Its combinations come back as chips, in the word's own order, badge included.
  assert.strictEqual(p.sandbox.staged.length, 2);
  assert.deepStrictEqual([...p.sandbox.staged].map((c) => c.variantId), ['v1', 'v2']);
  assert.deepStrictEqual([...p.sandbox.staged[0].letters], ['খ', 'ক'],
    'the reading order is restored, not the sorted key order');
  assert.strictEqual(p.sandbox.staged[1].granularity, 'fragment');
  const chips = doc.getElementById('wordChips').children;
  assert.strictEqual(chips.length, 2);
  assert.ok(chipBadge(chips[1]), 'the fragment chip is still badged');
});

test('an ambigram loads with word 2 blank, not repeating itself', async () => {
  const amb = {
    ...STORED_FULL, id: 'amb_লেখা_strokes', ambigram_type: 'ambigram',
    word_1: 'লেখা', word_2: 'লেখা', combinations: [],
  };
  const fetch = makeFetch({
    '/health': { ok: true },
    '/fonts': { count: 1, fonts: ['strokes'] },
    '/words': { count: 1, words: [{ ...amb, combinations: [] }], fonts: ['strokes'] },
    '/word/': ({ method }) => (method === 'PUT' ? { ok: true, id: amb.id } : amb),
  });
  const p = { ...loadPanel({ fetch, host: WORD_HOST }), fetch };
  await settle();
  await showWords(p);
  await tileEdit(p.doc.getElementById('wordTiles').children[0]).onclick({ stopPropagation() {} });
  await settle();

  // The store fills word_2 in with word_1 for an ambigram, but the FIELD means
  // "reads as something else" — echoing it back would make it a symbiotogram of
  // itself on the next save.
  assert.strictEqual(p.doc.getElementById('readsAs').value, '');
  assert.strictEqual(p.doc.getElementById('typeTag').textContent, 'AMBIGRAM');
});

test('the pencil corrects rather than placing the artwork', async () => {
  const p = editPanel();
  await settle();
  await showWords(p);
  await tileEdit(p.tiles()[0]).onclick({ stopPropagation() {} });
  await settle();
  assert.ok(!p.hostCalls.some((e) => e.includes('ambPlaceSVG')),
    `the tile click places; the pencil must not: ${p.hostCalls.join(' | ')}`);
});

test('Save changes PUTs to the same row, with the edited fields', async () => {
  const p = editPanel();
  await settle();
  await showWords(p);
  await tileEdit(p.tiles()[0]).onclick({ stopPropagation() {} });
  await settle();

  p.doc.getElementById('readsAs').value = 'পৃথিবী';       // the typo, fixed
  await p.doc.getElementById('btnSaveEdit').onclick();
  await settle();

  const call = p.fetch.calls.find(([, , m]) => m === 'PUT');
  assert.ok(call, 'a PUT was sent');
  assert.ok(call[0].endsWith(encodeURIComponent(STORED_WORD.id)),
    `PUT went to the row being corrected: ${call[0]}`);
  const body = call[1];
  assert.strictEqual(body.word_1, 'আমার');
  assert.strictEqual(body.word_2, 'পৃথিবী');
  assert.strictEqual(body.font, 'strokes');
  assert.strictEqual(body.svg, undefined, 'an edit never touches the artwork');
  assert.strictEqual(body.png, undefined);
  assert.deepStrictEqual(body.combinations.map((c) => c.variantId), ['v1', 'v2']);
  assert.deepStrictEqual(body.combinations[0].letters, ['খ', 'ক'], 'reading order sent');
});

test('a cleared word 2 is sent as blank, so a symbiotogram can become an ambigram', async () => {
  const p = editPanel();
  await settle();
  await showWords(p);
  await tileEdit(p.tiles()[0]).onclick({ stopPropagation() {} });
  await settle();

  p.doc.getElementById('readsAs').value = '';
  await p.doc.getElementById('btnSaveEdit').onclick();
  await settle();

  // Not `undefined`: an omitted field would read as "no change" server-side, and
  // clearing it is a real edit.
  assert.strictEqual(p.fetch.calls.find(([, , m]) => m === 'PUT')[1].word_2, '');
});

test('finishing an edit leaves edit mode and empties the chips', async () => {
  const p = editPanel();
  await settle();
  await showWords(p);
  await tileEdit(p.tiles()[0]).onclick({ stopPropagation() {} });
  await settle();
  assert.strictEqual(p.sandbox.staged.length, 2);

  await p.doc.getElementById('btnSaveEdit').onclick();
  await settle();
  assert.strictEqual(p.sandbox.editingId, null, 'out of edit mode');
  assert.strictEqual(p.sandbox.staged.length, 0, 'chips belong to the row that was written');
  assert.ok(p.doc.getElementById('wordStatus').textContent.includes('Renamed from'),
    `the rename should be reported: ${p.doc.getElementById('wordStatus').textContent}`);
});

test('cancelling puts everything back without a PUT', async () => {
  const p = editPanel();
  await settle();
  await showWords(p);
  await tileEdit(p.tiles()[0]).onclick({ stopPropagation() {} });
  await settle();

  p.doc.getElementById('btnCancelEdit').onclick();
  assert.strictEqual(p.sandbox.editingId, null);
  assert.strictEqual(p.sandbox.staged.length, 0);
  assert.ok(!p.fetch.calls.some(([, , m]) => m === 'PUT'), 'nothing was written');
});

/*
 * The two save buttons must never both be live: one adds a row, the other rewrites
 * one. Offering both is how you get a duplicate instead of a correction.
 */
test('the new-word save is disabled while a correction is open', async () => {
  const p = editPanel();
  await settle();
  assert.strictEqual(p.doc.getElementById('btnSaveWord').disabled, false);
  assert.ok(!p.doc.getElementById('editBar').className.includes('on'), 'edit bar hidden');

  await showWords(p);
  await tileEdit(p.tiles()[0]).onclick({ stopPropagation() {} });
  await settle();
  assert.strictEqual(p.doc.getElementById('btnSaveWord').disabled, true);
  assert.ok(p.doc.getElementById('editBar').className.includes('on'), 'edit bar shown');
  assert.ok(p.doc.getElementById('editWhat').textContent.includes(STORED_WORD.id));

  p.doc.getElementById('btnCancelEdit').onclick();
  assert.strictEqual(p.doc.getElementById('btnSaveWord').disabled, false, 'handed back');
});

test('an empty word or font is refused without writing anything', async () => {
  const p = editPanel();
  await settle();
  await showWords(p);
  await tileEdit(p.tiles()[0]).onclick({ stopPropagation() {} });
  await settle();

  p.doc.getElementById('ambWord').value = '   ';
  await p.doc.getElementById('btnSaveEdit').onclick();
  assert.ok(!p.fetch.calls.some(([, , m]) => m === 'PUT'),
    'the row on disk is valid; a half-filled edit must not replace it');
  assert.strictEqual(p.sandbox.editingId, STORED_WORD.id, 'still editing, so it can be fixed');

  p.doc.getElementById('ambWord').value = 'আমার';
  p.doc.getElementById('fontName').value = '';
  await p.doc.getElementById('btnSaveEdit').onclick();
  assert.ok(!p.fetch.calls.some(([, , m]) => m === 'PUT'), 'and the font is required too');
});

test('the tile being corrected is marked, and keeps its flip state', async () => {
  const p = editPanel();
  await settle();
  await showWords(p);
  const tile = p.tiles()[0];
  tile.children.find((c) => c.className === 'vflip').onclick({ stopPropagation() {} });
  assert.ok(tile.className.includes('flipped'));

  await tileEdit(tile).onclick({ stopPropagation() {} });
  await settle();
  const now = p.tiles()[0];
  assert.ok(now.className.includes('editing'), 'the row being written is marked');
  assert.ok(now.className.includes('flipped'), 'and the flip state survived');
});

/*
 * A reload mid-correction must not turn "update this row" into "add another": the
 * chips persist, so the target row has to persist with them.
 */
test('a correction survives a panel reload', async () => {
  const store = makeStorage();
  const fetch = makeFetch({
    '/health': { ok: true },
    '/fonts': { count: 1, fonts: ['strokes'] },
    '/words': { count: 1, words: [STORED_WORD], fonts: ['strokes'] },
    '/word/': ({ method }) => (method === 'PUT' ? { ok: true, id: 'x' } : STORED_FULL),
  });
  const first = loadPanel({ fetch, host: WORD_HOST, localStorage: store });
  await settle();
  await first.doc.getElementById('btnWords').onclick();
  await settle();
  await tileEdit(first.doc.getElementById('wordTiles').children[0]).onclick({ stopPropagation() {} });
  await settle();

  const again = loadPanel({ fetch, host: WORD_HOST, localStorage: store });
  await settle();
  assert.strictEqual(again.sandbox.editingId, STORED_WORD.id, 'still aimed at the same row');
  assert.strictEqual(again.sandbox.staged.length, 2, 'with its chips');
  assert.strictEqual(again.doc.getElementById('btnSaveWord').disabled, true);
});

test('deleting the row being corrected leaves edit mode', async () => {
  const p = editPanel();
  await settle();
  await showWords(p);
  await tileEdit(p.tiles()[0]).onclick({ stopPropagation() {} });
  await settle();

  await p.tiles()[0].children.find((c) => c.className === 'vdel')
    .onclick({ stopPropagation() {} });
  await settle();
  assert.strictEqual(p.sandbox.editingId, null, 'nothing left to write the edit back to');
  assert.strictEqual(p.sandbox.staged.length, 0);
});

// ---------------------------------------------------------------- find / search

/*
 * One letter searches, two letters look up an exact pair. With a few hundred
 * pairs, the second letter is the part you don't remember.
 */
const SEARCH_HIT = {
  query: 'আ', count: 2, variantCount: 3,
  pairs: [
    {
      key: 'আ|ী', letters: ['আ', 'ী'], count: 2, exact: true,
      variants: [
        { id: 'v1', label: '', thumb: 'data:x', granularity: 'letter', fragments: [] },
        { id: 'v2', label: '', thumb: 'data:x', granularity: 'fragment',
          fragments: [{ letter: 'আ', part: 'beginning', note: '' }] },
      ],
    },
    {
      key: 'আম|ব', letters: ['আম', 'ব'], count: 1, exact: false,
      variants: [{ id: 'v3', label: '', thumb: 'data:x', granularity: 'letter', fragments: [] }],
    },
  ],
};

function findPanel(routes) {
  const fetch = makeFetch({
    '/health': { ok: true },
    '/fonts': { count: 0, fonts: [] },
    '/search': SEARCH_HIT,
    '/lookup': {
      have: true, key: 'আ|ী', letters: ['আ', 'ী'],
      variants: [{ id: 'v1', label: '', thumb: 'data:x', granularity: 'letter', fragments: [] }],
    },
    ...(routes || {}),
  });
  return { ...loadPanel({ fetch, host: HOST_OK }), fetch };
}

test('one letter searches, and lists every version of every pair using it', async () => {
  const p = findPanel();
  p.doc.getElementById('letterA').value = 'আ';
  p.doc.getElementById('letterB').value = '';
  await p.doc.getElementById('btnLookup').onclick();
  await settle();

  const asked = p.fetch.calls.map(([u]) => u);
  assert.ok(asked.some((u) => u.endsWith('/search')), `should search: ${asked.join(', ')}`);
  assert.ok(!asked.some((u) => u.endsWith('/lookup')), 'not an exact lookup');

  // All three versions across both pairs, flattened into tiles.
  assert.strictEqual(p.doc.getElementById('variants').children.length, 3);
  const status = p.doc.getElementById('saveStatus').textContent;
  assert.ok(status.includes('2 pair'), status);
  assert.ok(status.includes('3 version'), status);
});

test('the letter in the second box searches just the same', async () => {
  const p = findPanel();
  p.doc.getElementById('letterA').value = '';
  p.doc.getElementById('letterB').value = 'আ';
  await p.doc.getElementById('btnLookup').onclick();
  await settle();

  const body = p.fetch.calls.find(([u]) => u.endsWith('/search'))[1];
  assert.strictEqual(body.letter, 'আ');
});

test('search tiles are captioned with the pair, so they can be told apart', async () => {
  const p = findPanel();
  p.doc.getElementById('letterA').value = 'আ';
  await p.doc.getElementById('btnLookup').onclick();
  await settle();

  const caps = p.doc.getElementById('variants').children
    .map((t) => t.children.find((c) => c.className === 'vlabel').textContent);
  assert.deepStrictEqual(caps, ['আ↔◌ী', 'আ↔◌ী', 'আম↔ব'],
    'the pair, not v1/v2 — which would be meaningless across pairs');
});

test('a search tile carries its own pair, so placing and staging use the right one', async () => {
  const p = findPanel();
  p.doc.getElementById('letterA').value = 'আ';
  await p.doc.getElementById('btnLookup').onclick();
  await settle();

  const third = p.doc.getElementById('variants').children[2];
  assert.strictEqual(third._combo.key, 'আম|ব', 'the second pair, not the searched-for one');
  assert.strictEqual(third._combo.variantId, 'v3');

  // And a fragment among the results still badges.
  const second = p.doc.getElementById('variants').children[1];
  assert.ok(second.children.some((c) => c.className === 'fragbadge'), 'fragment badged');
});

test('both letters still do an exact pair lookup', async () => {
  const p = findPanel();
  p.doc.getElementById('letterA').value = 'আ';
  p.doc.getElementById('letterB').value = 'ী';
  await p.doc.getElementById('btnLookup').onclick();
  await settle();

  const asked = p.fetch.calls.map(([u]) => u);
  assert.ok(asked.some((u) => u.endsWith('/lookup')), 'exact lookup');
  assert.ok(!asked.some((u) => u.endsWith('/search')), 'not a search');
  assert.strictEqual(p.doc.getElementById('variants').children.length, 1);
});

test('neither letter asks for one rather than searching everything', async () => {
  const p = findPanel();
  await settle();
  const before = p.fetch.calls.length;
  await p.doc.getElementById('btnLookup').onclick();
  await settle();

  assert.strictEqual(p.fetch.calls.length, before, 'nothing fetched');
  assert.ok(p.doc.getElementById('saveStatus').textContent.includes('one letter'),
    p.doc.getElementById('saveStatus').textContent);
});

test('a save refreshes the search, not an exact lookup', async () => {
  const p = findPanel({
    '/save': {
      ok: true, key: 'আ|ী', variantId: 'v9', variantCount: 1, duplicate: false,
      svgFile: 'আ_ী_full_full.1.svg', granularity: 'letter', fragments: [],
    },
  });
  p.doc.getElementById('letterA').value = 'আ';
  await p.doc.getElementById('btnLookup').onclick();
  await settle();

  // A save needs both letters, so fill the second in only now.
  p.doc.getElementById('letterB').value = 'ী';
  const before = p.fetch.calls.filter(([u]) => u.endsWith('/search')).length;
  await p.doc.getElementById('btnSave').onclick();
  await settle();

  const after = p.fetch.calls.filter(([u]) => u.endsWith('/search')).length;
  assert.strictEqual(after, before + 1, 'the search was repeated, not replaced by a lookup');
});

// ---------------------------------------------------------------- flip

const flipOf = (tile) => tile.children.find((c) => c.className === 'vflip');

test('flipping a stored version turns the thumbnail and places it turned', async () => {
  const fetch = makeFetch({
    '/health': { ok: true },
    '/fonts': { count: 0, fonts: [] },
    '/lookup': {
      have: true, key: 'ক|খ', letters: ['ক', 'খ'],
      variants: [{ id: 'v1', label: '', thumb: 'data:x', granularity: 'letter', fragments: [] }],
    },
    '/pairing/': { id: 'v1', svg: '<g/>' },
  });
  const evalCalls = [];
  const p = loadPanel({
    fetch,
    host: new Proxy({}, {
      get: (_t, k) => (k === 'toString' ? undefined : undefined),
      has: () => true,
      ownKeys: () => [],
    }),
  });
  // Simpler than a proxy: capture what the panel asks the host to run.
  p.sandbox.CEP.evalScript = (expr) => { evalCalls.push(expr); return Promise.resolve('OK: placed'); };
  p.sandbox.CEP.available = () => true;

  p.doc.getElementById('letterA').value = 'ক';
  p.doc.getElementById('letterB').value = 'খ';
  await p.doc.getElementById('btnLookup').onclick();
  await settle();

  const tile = p.doc.getElementById('variants').children[0];
  assert.ok(tile, 'a version tile was drawn');
  assert.ok(!tile.className.includes('flipped'), 'starts upright');

  flipOf(tile).onclick({ stopPropagation() {} });
  assert.ok(tile.className.includes('flipped'), 'thumbnail turned');

  await tile.onclick();
  await settle();
  const place = evalCalls.find((e) => e.includes('ambPlaceSVG'));
  assert.ok(place, `expected a place call, got: ${evalCalls.join(' | ')}`);
  assert.ok(/,\s*180\)$/.test(place), `placed with 180: ${place}`);
  // Flipped, the pair reads the other way round.
  assert.ok(place.includes('amb_খ_ক'), `group named for the flipped reading: ${place}`);
});

test('flipping is a toggle, and an unflipped tile places upright', async () => {
  const { doc, sandbox } = loadPanel({
    fetch: makeFetch({
      '/health': { ok: true },
      '/fonts': { count: 0, fonts: [] },
      '/lookup': {
        have: true, key: 'ক|খ', letters: ['ক', 'খ'],
        variants: [{ id: 'v1', label: '', thumb: 'data:x', granularity: 'letter', fragments: [] }],
      },
      '/pairing/': { id: 'v1', svg: '<g/>' },
    }),
  });
  const calls = [];
  sandbox.CEP.evalScript = (expr) => { calls.push(expr); return Promise.resolve('OK: placed'); };
  sandbox.CEP.available = () => true;

  doc.getElementById('letterA').value = 'ক';
  doc.getElementById('letterB').value = 'খ';
  await doc.getElementById('btnLookup').onclick();
  await settle();

  const tile = doc.getElementById('variants').children[0];
  flipOf(tile).onclick({ stopPropagation() {} });
  flipOf(tile).onclick({ stopPropagation() {} });
  assert.ok(!tile.className.includes('flipped'), 'toggled back');

  await tile.onclick();
  await settle();
  const place = calls.find((e) => e.includes('ambPlaceSVG'));
  assert.ok(/,\s*0\)$/.test(place), `placed upright: ${place}`);
});

test('the flip control does not place the tile it sits on', async () => {
  const { doc, sandbox } = loadPanel({
    fetch: makeFetch({
      '/health': { ok: true },
      '/fonts': { count: 0, fonts: [] },
      '/lookup': {
        have: true, key: 'ক|খ', letters: ['ক', 'খ'],
        variants: [{ id: 'v1', label: '', thumb: 'data:x', granularity: 'letter', fragments: [] }],
      },
    }),
  });
  const calls = [];
  sandbox.CEP.evalScript = (expr) => { calls.push(expr); return Promise.resolve('OK'); };
  sandbox.CEP.available = () => true;

  doc.getElementById('letterA').value = 'ক';
  doc.getElementById('letterB').value = 'খ';
  await doc.getElementById('btnLookup').onclick();
  await settle();

  let stopped = false;
  flipOf(doc.getElementById('variants').children[0])
    .onclick({ stopPropagation() { stopped = true; } });
  assert.ok(stopped, 'the click is stopped from reaching the tile');
  assert.ok(!calls.some((e) => e.includes('ambPlaceSVG')), 'nothing was placed');
});

/*
 * Adding from a FLIPPED tile means this word uses the combination the other way
 * round, so the staged chip records the reversed reading order. The stored
 * combination and its file are untouched — only the word's own label changes.
 */
test('+ on a flipped tile stages the reversed reading order', async () => {
  const { doc, sandbox } = loadPanel({
    fetch: makeFetch({
      '/health': { ok: true },
      '/fonts': { count: 0, fonts: [] },
      '/lookup': {
        have: true, key: 'ক|রু', letters: ['ক', 'রু'],
        variants: [{ id: 'v1', label: '', thumb: 'data:x', granularity: 'letter', fragments: [] }],
      },
    }),
  });
  doc.getElementById('letterA').value = 'ক';
  doc.getElementById('letterB').value = 'রু';
  await doc.getElementById('btnLookup').onclick();
  await settle();

  const tile = doc.getElementById('variants').children[0];
  flipOf(tile).onclick({ stopPropagation() {} });
  tile.children.find((c) => c.className === 'vadd').onclick({ stopPropagation() {} });

  assert.strictEqual(sandbox.staged.length, 1);
  assert.deepStrictEqual([...sandbox.staged[0].letters], ['রু', 'ক'], 'reversed');
  assert.strictEqual(sandbox.staged[0].key, 'ক|রু', 'the combination itself is unchanged');
});

test('+ on an unflipped tile stages the stored order', async () => {
  const { doc, sandbox } = loadPanel({
    fetch: makeFetch({
      '/health': { ok: true },
      '/fonts': { count: 0, fonts: [] },
      '/lookup': {
        have: true, key: 'ক|রু', letters: ['ক', 'রু'],
        variants: [{ id: 'v1', label: '', thumb: 'data:x', granularity: 'letter', fragments: [] }],
      },
    }),
  });
  doc.getElementById('letterA').value = 'ক';
  doc.getElementById('letterB').value = 'রু';
  await doc.getElementById('btnLookup').onclick();
  await settle();

  const tile = doc.getElementById('variants').children[0];
  tile.children.find((c) => c.className === 'vadd').onclick({ stopPropagation() {} });
  assert.deepStrictEqual([...sandbox.staged[0].letters], ['ক', 'রু']);
});

test('the reading order goes with the word save', async () => {
  const p = wordPanel();
  p.sandbox.stageAdd({
    key: 'ক|রু', letters: ['রু', 'ক'], variantId: 'v1', granularity: 'letter',
  });
  await p.doc.getElementById('btnSaveWord').onclick();
  await settle();

  assert.deepStrictEqual([...p.body().combinations[0].letters], ['রু', 'ক']);
});

/*
 * A locked CSV (Excel holds one open) used to turn a successful save into an
 * error, with the pair actually on disk. The save must stand and the panel must
 * say what didn't happen.
 */
test('a locked sheet warns without failing the save', async () => {
  const fetch = makeFetch({
    '/health': { ok: true },
    '/fonts': { count: 0, fonts: [] },
    '/save': {
      ok: true, key: 'ক|খ', variantId: 'v1', variantCount: 1, duplicate: false,
      svgFile: 'ক_খ_full_full.1.svg', granularity: 'letter', fragments: [],
      sheetWarning: 'the sheet is open in another program (Excel locks it)',
    },
    '/lookup': { have: true, key: 'ক|খ', letters: ['ক', 'খ'], variants: [] },
  });
  const p = loadPanel({ fetch, host: HOST_OK });
  p.doc.getElementById('letterA').value = 'ক';
  p.doc.getElementById('letterB').value = 'খ';

  await p.doc.getElementById('btnSave').onclick();
  await settle();

  const status = p.doc.getElementById('saveStatus').textContent;
  assert.ok(status.includes('Saved'), `the save still counts: ${status}`);
  assert.ok(status.includes('SHEET NOT UPDATED'), `and says what didn't: ${status}`);
});

test('staging state and flip state do not overwrite each other', async () => {
  const { doc, sandbox } = loadPanel({
    fetch: makeFetch({
      '/health': { ok: true },
      '/fonts': { count: 0, fonts: [] },
      '/lookup': {
        have: true, key: 'ক|খ', letters: ['ক', 'খ'],
        variants: [{ id: 'v1', label: '', thumb: 'data:x', granularity: 'letter', fragments: [] }],
      },
    }),
  });
  doc.getElementById('letterA').value = 'ক';
  doc.getElementById('letterB').value = 'খ';
  await doc.getElementById('btnLookup').onclick();
  await settle();

  const tile = doc.getElementById('variants').children[0];
  flipOf(tile).onclick({ stopPropagation() {} });
  // Staging re-marks every tile's class; the flip must survive it.
  sandbox.stageAdd(tile._combo);
  assert.ok(tile.className.includes('flipped'), 'flip survived the staging re-mark');
  assert.ok(tile.className.includes('staged'), 'and it is marked staged');
});

// ---------------------------------------------------------------- sections

test('sections remember whether they were open', () => {
  const store = makeStorage();
  const first = loadPanel({ localStorage: store });
  // Set both explicitly: the DOM stub does not carry the HTML `open` attribute,
  // so the starting state has to be established rather than assumed.
  first.doc.getElementById('pairWrap').open = false;
  first.doc.getElementById('datasetWrap').open = true;
  first.doc.getElementById('pairWrap').dispatch('toggle');

  const second = loadPanel({ localStorage: store });
  assert.strictEqual(second.doc.getElementById('pairWrap').open, false, 'restored closed');
  assert.strictEqual(second.doc.getElementById('datasetWrap').open, true, 'restored open');
});

test('one section closing does not close the others', () => {
  const store = makeStorage();
  const first = loadPanel({ localStorage: store });
  ['pairWrap', 'datasetWrap', 'kbWrap'].forEach((id) => { first.doc.getElementById(id).open = true; });
  first.doc.getElementById('datasetWrap').open = false;
  first.doc.getElementById('datasetWrap').dispatch('toggle');

  const second = loadPanel({ localStorage: store });
  assert.strictEqual(second.doc.getElementById('datasetWrap').open, false);
  assert.strictEqual(second.doc.getElementById('pairWrap').open, true);
  assert.strictEqual(second.doc.getElementById('kbWrap').open, true);
});

test('a host without localStorage still opens, with the HTML defaults', () => {
  const { doc } = loadPanel({ localStorage: null });
  assert.strictEqual(doc.getElementById('pairWrap').open, false,
    'the stub has no open attribute; the point is it does not throw');
});

test('saving with no letters warns instead of exporting', async () => {
  let calls = 0;
  const { doc, sandbox } = loadPanel({ fetch: () => { calls++; return Promise.reject(new Error('x')); } });
  doc.getElementById('letterA').value = '';
  doc.getElementById('letterB').value = '';

  // The panel pings /health and lists words on load, so count only what happens
  // from here on rather than from the start.
  await Promise.resolve();
  calls = 0;

  await sandbox.savePair(true);
  assert.strictEqual(calls, 0, 'no service call');
  assert.ok(doc.getElementById('saveStatus').textContent.includes('Enter both letters'),
    doc.getElementById('saveStatus').textContent);
  assert.strictEqual(sandbox.staged.length, 0, 'and nothing staged');
});
