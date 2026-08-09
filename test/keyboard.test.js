// Keyboard behaviour of the real panel script, executed against the shared DOM
// stub (see panel-harness.js for why that harness exists).
//
// Run: node --test test/keyboard.test.js
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import path from 'path';

import { PANEL, PANEL_HTML, loadPanel, IDS } from './panel-harness.js';

const HASANTA = '্';
const DOTTED = '◌';
const TABS = 3;                 // বর্ণ (merged), যুক্ত, ১২৩

// The key box also holds section headings now, so "the keys" is a filter, not
// simply the children of #keys.
const keysIn = (doc) => doc.getElementById('keys').children
  .filter((c) => c.className === 'key' || c.className === 'key wide');
const headingsIn = (doc) => doc.getElementById('keys').children
  .filter((c) => c.className === 'ksec');
// Tabs are re-created on every render, so they must be re-read, never held.
const tab = (doc, i) => doc.getElementById('kbTabs').children[i];

// The field under test: focus it so the keys type there rather than into the
// default target.
function typeInto(doc, id) {
  const el = doc.getElementById(id);
  el.dispatch('focus');
  return el;
}

// ---- tests --------------------------------------------------------------

test('every id the panel script looks up exists in the HTML', () => {
  const js = fs.readFileSync(PANEL, 'utf8');
  const html = fs.readFileSync(path.join(import.meta.dirname, '..', 'plugin', 'index.html'), 'utf8');

  const declared = new Set();
  for (const m of html.matchAll(/\bid\s*=\s*"([^"]+)"/g)) declared.add(m[1]);

  const referenced = new Set();
  for (const m of js.matchAll(/\$\(\s*'([^']+)'\s*\)/g)) referenced.add(m[1]);
  // ids built from a list, e.g. ['kbSpace','kbBack',...].forEach($)
  for (const m of js.matchAll(/getElementById\(\s*'([^']+)'\s*\)/g)) referenced.add(m[1]);

  const missing = [...referenced].filter((id) => !declared.has(id));
  assert.deepStrictEqual(missing, [],
    `panel references ids absent from index.html: ${missing.join(', ')}`);

  // And the stub must cover them, or every panel test fails on load.
  const uncovered = [...referenced].filter((id) => !IDS.includes(id));
  assert.deepStrictEqual(uncovered, [],
    `add these to the test stub's IDS: ${uncovered.join(', ')}`);
});

test('panel script runs and opens on the merged letters tab', () => {
  const { doc } = loadPanel();
  assert.strictEqual(doc.getElementById('kbTabs').children.length, TABS,
    `expected ${TABS} tabs`);
  // স্বর 11 + ব্যঞ্জন 36 + কার 14 + ফলা 6 — all reachable without a tab switch.
  assert.strictEqual(keysIn(doc).length, 67, `letter keys: ${keysIn(doc).length}`);
  // Four labelled sections, so the inventory is still organised.
  assert.deepStrictEqual(headingsIn(doc).map((h) => h._text),
    ['স্বর', 'ব্যঞ্জন', 'কার', 'ফলা']);
  // Typing lands in the dataset word by default: that is the field being filled
  // while combinations are staged.
  assert.strictEqual(doc.getElementById('kbTarget').textContent, '→ dataset word');
});

test('a single-group tab is not captioned with its own name', () => {
  const { doc } = loadPanel();
  tab(doc, 2).onclick();                       // ১২৩
  assert.strictEqual(keysIn(doc).length, 10);
  assert.deepStrictEqual(headingsIn(doc), [], 'digits tab should carry no heading');
});

test('every tab renders a non-empty key set', () => {
  const { doc } = loadPanel();
  const counts = {};
  for (let i = 0; i < TABS; i++) {
    const label = tab(doc, i)._text;
    tab(doc, i).onclick();
    counts[label] = keysIn(doc).length;
    assert.ok(counts[label] > 0, `tab ${label} rendered no keys`);
  }
  assert.ok(Object.values(counts).reduce((a, b) => a + b, 0) > 100,
    `total keys across tabs: ${JSON.stringify(counts)}`);
});

test('clicking a key inserts at the caret, not just appends', () => {
  const { doc } = loadPanel();
  const word = typeInto(doc, 'word');
  word.value = 'কখ';
  word.setSelectionRange(1, 1);          // caret between ক and খ
  keysIn(doc).find((k) => k._text === 'ক').onclick();
  // Must land BETWEEN the two existing letters, not at the end.
  assert.strictEqual(word.value, 'ককখ', `got ${word.value}`);
  assert.strictEqual(word.selectionStart, 2, 'caret should advance past the insert');
});

test('keys follow the focused field (word / letterA / letterB)', () => {
  const { doc } = loadPanel();
  const a = typeInto(doc, 'letterA');
  assert.strictEqual(doc.getElementById('kbTarget').textContent, '→ letter A');
  keysIn(doc).find((k) => k._text === 'ক').onclick();
  assert.strictEqual(a.value, 'ক', 'insert should land in letter A');
  assert.strictEqual(doc.getElementById('word').value, '', 'word must be untouched');
});

/*
 * Typing via a virtual key looks identical to typing on the OS keyboard — the
 * one thing that told you where letters were about to land used to be a small
 * text label under a whole different section (the keyboard header), easy to
 * miss and easy to have gone stale. A visible outline on the field itself is a
 * second, harder-to-miss signal, and only one field should ever carry it.
 */
test('the field the keyboard targets carries a visible marker, and only one does', () => {
  const { doc } = loadPanel();
  const word = doc.getElementById('word');
  const letterA = doc.getElementById('letterA');

  assert.ok(!word.className.includes('kbtarget'), 'nothing focused yet');

  word.dispatch('focus');
  assert.ok(word.className.includes('kbtarget'));

  letterA.dispatch('focus');
  assert.ok(letterA.className.includes('kbtarget'), 'the new target is marked');
  assert.ok(!word.className.includes('kbtarget'), 'and the old one is unmarked');
});

test('a conjunct can be built by hand without leaving the letters tab', () => {
  const { doc } = loadPanel();
  const word = typeInto(doc, 'word');
  const keys = () => keysIn(doc);

  // প, hasanta and র all live on the one tab now — this is the point of merging.
  keys().find((k) => k._text === 'প').onclick();
  const hk = keys().find((k) => k._text === DOTTED + HASANTA);
  assert.ok(hk, 'hasanta key not found');
  hk.onclick();
  keys().find((k) => k._text === 'র').onclick();

  assert.strictEqual(word.value, 'প' + HASANTA + 'র', `built: ${JSON.stringify(word.value)}`);
  // And it must be a single grapheme cluster, i.e. a real conjunct.
  const units = [...new Intl.Segmenter('bn', { granularity: 'grapheme' }).segment(word.value)];
  assert.strictEqual(units.length, 1, 'প্র should be one unit');
});

test('combining-mark keys insert bare, without the dotted circle', () => {
  const { doc } = loadPanel();
  const word = typeInto(doc, 'word');
  for (const k of keysIn(doc)) {
    k.onclick();
    assert.ok(!word.value.includes(DOTTED),
      `dotted circle leaked into the field from key ${JSON.stringify(k._text)}`);
  }
});

test('backspace removes one code point', () => {
  const { doc } = loadPanel();
  const word = typeInto(doc, 'word');
  word.value = 'প' + HASANTA + 'র';
  word.setSelectionRange(3, 3);
  doc.getElementById('kbBack').onclick();
  assert.strictEqual(word.value, 'প' + HASANTA, 'should peel off র');
  doc.getElementById('kbBack').onclick();
  assert.strictEqual(word.value, 'প', 'should peel off the hasanta, leaving প');
});

test('backspace deletes a selected range, and clear empties the target', () => {
  const { doc } = loadPanel();
  const word = typeInto(doc, 'word');
  word.value = 'কখগঘ';
  word.setSelectionRange(1, 3);
  doc.getElementById('kbBack').onclick();
  assert.strictEqual(word.value, 'কঘ');
  doc.getElementById('kbClear').onclick();
  assert.strictEqual(word.value, '');
});

test('space key inserts a space', () => {
  const { doc } = loadPanel();
  const word = typeInto(doc, 'word');
  word.value = 'ক';
  word.setSelectionRange(1, 1);
  doc.getElementById('kbSpace').onclick();
  assert.strictEqual(word.value, 'ক ');
});

test('key clicks suppress mousedown so the caret survives', () => {
  const { doc } = loadPanel();
  let prevented = false;
  keysIn(doc)[0].dispatch('mousedown', { preventDefault: () => { prevented = true; } });
  assert.ok(prevented, 'mousedown must be prevented or the field loses focus/caret');
});

test('every insertable string stays inside the Bengali block', () => {
  const { doc } = loadPanel();
  const word = typeInto(doc, 'word');
  let checked = 0;
  for (let t = 0; t < TABS; t++) {
    tab(doc, t).onclick();
    for (const k of keysIn(doc)) {
      word.value = '';
      word.setSelectionRange(0, 0);
      k.onclick();
      checked++;
      for (const ch of word.value) {
        const c = ch.codePointAt(0);
        assert.ok(c >= 0x0980 && c <= 0x09FF,
          `key ${JSON.stringify(k._text)} inserted U+${c.toString(16).toUpperCase()}`);
      }
    }
  }
  assert.ok(checked > 100, `only checked ${checked} keys`);
});
