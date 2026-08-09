// Static checks on the ExtendScript host (plugin/host/ambigram.jsx).
//
// This file can only be executed by Illustrator, and a mistake in it fails in the
// least helpful way available: ExtendScript returns the bare string
// "EvalScript error." with no line, or silently does nothing. So the things that
// CAN be checked from here are worth checking every run.
//
// Run: node --test test/host.test.js
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import vm from 'node:vm';
import path from 'path';

const HOST = path.join(import.meta.dirname, '..', 'plugin', 'host', 'ambigram.jsx');
const PANEL = path.join(import.meta.dirname, '..', 'plugin', 'index.js');
const src = fs.readFileSync(HOST, 'utf8');

test('the host script parses', () => {
  // Compile without running: it references Illustrator globals that don't exist
  // here, but a syntax error would throw at compile time.
  assert.doesNotThrow(() => new vm.Script(src, { filename: 'ambigram.jsx' }));
});

/*
 * ExtendScript is ES3. Anything newer fails at parse time — which surfaces as
 * "EvalScript error." from a function that looks unrelated, because the whole
 * file failed to load.
 *
 * Comments and string literals are stripped first, so prose about `const` or a
 * message containing "=>" doesn't trip it.
 */
function stripCommentsAndStrings(code) {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\/\/[^\n]*/g, ' ')
    .replace(/'(?:[^'\\\n]|\\.)*'/g, "''")
    .replace(/"(?:[^"\\\n]|\\.)*"/g, '""');
}

const ES3_VIOLATIONS = [
  [/=>/, 'arrow function'],
  [/\bconst\s/, 'const'],
  [/\blet\s/, 'let'],
  [/`/, 'template literal'],
  [/\bJSON\s*\./, 'JSON (absent in ExtendScript)'],
  [/\bArray\s*\.\s*isArray\b/, 'Array.isArray'],
  [/\.\s*forEach\s*\(/, '.forEach'],
  [/\.\s*trim\s*\(/, '.trim'],
  [/\bObject\s*\.\s*keys\b/, 'Object.keys'],
  [/\.\.\./, 'spread/rest'],
];

test('the host script stays inside ES3', () => {
  const code = stripCommentsAndStrings(src);
  const found = ES3_VIOLATIONS
    .filter(([re]) => re.test(code))
    .map(([, name]) => name);
  assert.deepStrictEqual(found, [],
    `ExtendScript is ES3; these fail at parse time and take the whole file with them: ${found.join(', ')}`);
});

/*
 * Every host function the panel calls has to exist, spelled identically. A typo
 * here is invisible until the button is pressed inside Illustrator, which is the
 * one place this project can't test.
 */
test('every host function the panel calls is defined', () => {
  const panel = fs.readFileSync(PANEL, 'utf8');

  const defined = new Set();
  for (const m of src.matchAll(/^function\s+(amb[A-Za-z0-9_]*)\s*\(/gm)) defined.add(m[1]);

  const called = new Set();
  for (const m of panel.matchAll(/host\(\s*['"](amb[A-Za-z0-9_]*)\s*\(/g)) called.add(m[1]);
  // Calls built by concatenation, e.g. host("ambPlaceSVG('" + … ).
  for (const m of panel.matchAll(/["'](amb[A-Za-z0-9_]*)\s*\(/g)) called.add(m[1]);

  assert.ok(called.size > 0, 'expected the panel to call the host at all');
  const missing = [...called].filter((fn) => !defined.has(fn));
  assert.deepStrictEqual(missing, [],
    `panel calls host functions that don't exist: ${missing.join(', ')}`);
});

test('placing accepts a rotation, so a flipped thumbnail can be placed flipped', () => {
  assert.match(src, /function ambPlaceSVG\(svg, groupName, rotateDeg\)/,
    'ambPlaceSVG must take the rotation');
  const body = src.slice(src.indexOf('function ambPlaceSVG'));
  assert.match(body, /\.rotate\(/, 'and actually rotate the placed group');
});
