// Runs the REAL panel script (plugin/index.js) against a minimal DOM stub.
//
// The CEP preview pane can't run scripts and Illustrator can't be automated from
// here, so this harness is the only place the panel's own logic gets executed
// rather than assumed. Shared by keyboard.test.js and staging.test.js.

import fs from 'fs';
import vm from 'node:vm';
import path from 'path';

export const PANEL = path.join(import.meta.dirname, '..', 'plugin', 'index.js');
export const PANEL_HTML = path.join(import.meta.dirname, '..', 'plugin', 'index.html');

export function makeEl(tag) {
  const el = {
    tagName: tag, _text: '', className: '', title: '', value: '',
    children: [], style: {}, listeners: {}, onclick: null, open: false,
    selectionStart: null, selectionEnd: null, focused: false,
    checked: false,                      // fragment ticks read this
    get textContent() { return this._text; },
    set textContent(v) { this._text = String(v); this.children.length = 0; },
    get innerHTML() { return this._text; },
    set innerHTML(v) { this._text = String(v); this.children.length = 0; },
    appendChild(c) { this.children.push(c); return c; },
    removeChild(c) {
      const i = this.children.indexOf(c);
      if (i >= 0) this.children.splice(i, 1);
      return c;
    },
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); },
    dispatch(type, ev) { for (const fn of this.listeners[type] || []) fn(ev || {}); },
    setSelectionRange(a, b) { this.selectionStart = a; this.selectionEnd = b; },
    focus() { this.focused = true; },
    select() {},
    getBoundingClientRect() { return { top: 0, right: 0, width: 34, height: 34 }; },
  };
  return el;
}

export function makeDoc(ids) {
  const map = new Map(ids.map((id) => [id, Object.assign(makeEl('div'), { id })]));
  const listeners = {};
  return {
    _map: map,
    _listeners: listeners,
    getElementById: (id) => map.get(id) || null,
    createElement: (t) => makeEl(t),
    // Chip labels mix clickable letters with plain separators.
    createTextNode: (t) => Object.assign(makeEl('#text'), { _text: String(t) }),
    // The split-button menu closes on a document-level click.
    addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
    dispatch(type, ev) { for (const fn of listeners[type] || []) fn(ev || {}); },
    body: Object.assign(makeEl('body'), { appendChild() {}, removeChild() {} }),
    execCommand: () => true,
  };
}

/*
 * Staged combinations persist through localStorage. The panel feature-detects it
 * and must degrade to memory when absent, but the stub provides one by default so
 * the staging code is exercised on the path it actually takes in CEP.
 */
export function makeStorage(initial) {
  const store = new Map(Object.entries(initial || {}));
  return {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    _store: store,
  };
}

/*
 * A fetch stand-in that routes on URL. `routes` maps a substring of the path to a
 * response body; anything unmatched rejects, so a call the test didn't plan for
 * shows up as a failure rather than passing silently.
 *
 * A route value may be a FUNCTION, called with { url, method, body }, for the
 * routes where the reply depends on the request — GET and PUT of /word/:id are the
 * same URL, so a static body can't tell them apart.
 *
 * The longest matching key wins, so '/word/' beats '/word' whichever order they
 * were declared in. Declaration order silently deciding which route answers is the
 * kind of thing that makes a test pass for the wrong reason.
 *
 * Returns the fetch function with a `.calls` array of [url, parsedBody, method].
 */
export function makeFetch(routes) {
  const keys = Object.keys(routes).sort((a, b) => b.length - a.length);
  const fn = (url, opts) => {
    let body = null;
    try { body = opts && opts.body ? JSON.parse(opts.body) : null; } catch { /* not json */ }
    const method = (opts && opts.method) || 'GET';
    fn.calls.push([String(url), body, method]);
    for (const path of keys) {
      if (String(url).includes(path)) {
        const route = routes[path];
        const payload = typeof route === 'function'
          ? route({ url: String(url), method, body }) : route;
        return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(payload) });
      }
    }
    return Promise.reject(new Error(`no stub route for ${method} ${url}`));
  };
  fn.calls = [];
  return fn;
}

// Must stay in step with plugin/index.html — a missing id makes the panel script
// throw on load, which is exactly the regression this list caught.
export const IDS = [
  'log', 'saveStatus', 'findStatus', 'chips', 'units', 'diag',
  'letterA', 'letterB', 'word', 'variants', 'wordWrap', 'pairWrap', 'datasetWrap',
  'fragA', 'fragB', 'fragDetailA', 'fragDetailB', 'fragWhoA', 'fragWhoB',
  'fragPartA', 'fragPartB', 'fragNoteA', 'fragNoteB',
  'ambWord', 'readsAs', 'fontName', 'fontList', 'typeTag',
  'wordStatus', 'wordTiles', 'wordChips', 'chipHint',
  'editBar', 'editWhat', 'btnSaveEdit', 'btnCancelEdit',
  'btnWordFromName', 'btnSaveWord', 'btnWords', 'btnSheets',
  'btnFromName', 'btnCheck', 'btnSave', 'btnFind', 'btnLookup',
  'btnSaveMenu', 'saveMenu', 'miSave', 'miSaveAdd',
  'btnEnv', 'btnSel', 'btnExport', 'btnPing', 'btnClear', 'btnCopy',
  'kbWrap', 'kbTarget', 'kbTabs', 'keys', 'kbSpace', 'kbBack', 'kbClear', 'kbHint',
];

/*
 * Load and run the panel script in a sandbox.
 *
 * opts.localStorage — pass an object to seed persisted state, or null to simulate
 *   a host without localStorage.
 * opts.fetch — replace the service. The default rejects, which is what the panel
 *   sees with no service running; it must survive that.
 * opts.host — map of ExtendScript call -> reply, to stand in for Illustrator.
 *   Replies need the panel's own 'OK:'/'ERR:' prefix, since host() parses it.
 * opts.onHost — called with each ExtendScript expression the panel evaluates.
 *   Lets a test assert WHICH host route ran, not just what came back.
 */
export function loadPanel(opts) {
  const o = opts || {};
  const doc = makeDoc(IDS);
  const localStorage = o.localStorage !== undefined ? o.localStorage : makeStorage();
  const hostReplies = o.host || null;
  const sandbox = {
    document: doc,
    localStorage,
    fetch: o.fetch || (() => Promise.reject(new Error('no service in test'))),
    CEP: {
      // available() gates the bridge; only claim it when replies were supplied.
      available: () => !!hostReplies,
      evalScript: (expr) => {
        if (o.onHost) o.onHost(expr);
        return Promise.resolve(
          hostReplies && hostReplies[expr] !== undefined ? hostReplies[expr] : '');
      },
      esc: (s) => s, hostEnv: () => null, openURL: () => false,
    },
    confirm: o.confirm || (() => true),
    console,
    Array, JSON, String, Number, Math, Object, Promise, Error, Set, Date,
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(PANEL, 'utf8'), sandbox, { filename: 'index.js' });
  return { doc, sandbox, localStorage };
}
