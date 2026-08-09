#!/usr/bin/env node
/*
 * One-command install of the Ambigram CEP panel.
 *
 *   node tools/setup.mjs                      normal Illustrator install
 *   node tools/setup.mjs --portable "<dir>"   a portable/sandboxed build
 *   node tools/setup.mjs --check              report what is installed, change nothing
 *   node tools/setup.mjs --uninstall          remove the panel, restore the debug flag
 *
 * Why Node and not the PowerShell script this replaces: the PS1 needed
 * `-ExecutionPolicy Bypass`, only handled the portable case, only ran on Windows,
 * and carried one machine's absolute path as its default. Everything it did is
 * doable from Node without admin rights — HKCU writes and directory junctions both
 * work unelevated — so the whole install is one command with no policy flags and no
 * paths to edit.
 *
 * Installing a CEP panel is three things, and this does all three plus a check that
 * they actually took:
 *
 *   1. put `plugin/` where CEP scans for extensions,
 *   2. allow UNSIGNED extensions (PlayerDebugMode), because this panel is not
 *      signed by Adobe — without it CEP silently ignores the folder,
 *   3. prove CSXS/manifest.xml is readable *through* the install path, since a
 *      folder CEP can't read a manifest in is a folder CEP skips.
 *
 * A link is used rather than a copy, so editing the panel needs no re-install —
 * just reload it. `--copy` takes a snapshot instead, for hosts that refuse to
 * follow a reparse point.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';

const REPO = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const SOURCE = path.join(REPO, 'plugin');
const BUNDLE = 'com.niaz.ambigram';

/*
 * CEP keys its debug flag by runtime version, and which runtime a given
 * Illustrator ships is not worth detecting: the flag is harmless where it doesn't
 * apply, so the whole plausible range is set. Illustrator 2026 uses CSXS.12.
 */
const CSXS_VERSIONS = [10, 11, 12, 13];

const WIN = process.platform === 'win32';
const MAC = process.platform === 'darwin';

// ---------------------------------------------------------------- output

const ok = (m) => console.log(`  ok    ${m}`);
const info = (m) => console.log(`        ${m}`);
const warn = (m) => console.log(`  warn  ${m}`);
const step = (m) => console.log(`\n${m}`);
function fail(m, hint) {
  console.error(`\n  FAIL  ${m}`);
  if (hint) console.error(`        ${hint}`);
  process.exit(1);
}

// ---------------------------------------------------------------- args

const argv = process.argv.slice(2);
const has = (f) => argv.includes(f);
function value(flag) {
  // Accept both `--portable X` and `--portable=X`, since npm passes them either way.
  const joined = argv.find((a) => a.startsWith(`${flag}=`));
  if (joined) return joined.slice(flag.length + 1);
  const i = argv.indexOf(flag);
  return i >= 0 ? argv[i + 1] : undefined;
}

const opts = {
  // AMBIGRAM_PORTABLE lets a portable path be set once per machine instead of
  // typed on every command — and keeps it out of the repo.
  portable: value('--portable') || process.env.AMBIGRAM_PORTABLE,
  copy: has('--copy'),
  perUser: has('--per-user'),
  uninstall: has('--uninstall'),
  check: has('--check'),
};

if (has('--help') || has('-h')) {
  console.log(`
Install the Ambigram panel into Illustrator.

  node tools/setup.mjs                       normal Illustrator install
  node tools/setup.mjs --portable "<dir>"    portable build (folder with the .exe)
  node tools/setup.mjs --check               report state, change nothing
  node tools/setup.mjs --uninstall           remove it again

  --copy       install a snapshot instead of a link (then re-run after edits)
  --per-user   portable only: use the sandbox's APPDATA folder, not the system one
`);
  process.exit(0);
}

// ---------------------------------------------------------------- locate

/*
 * Where CEP looks for extensions.
 *
 * A PORTABLE build (Turbo Studio / Xenocode repack) virtualises the filesystem, so
 * the real per-user folder is not the one it reads. Its sandbox mirrors real paths
 * under `@PROGRAMFILESCOMMONX86@`-style names; that folder already holds Adobe's own
 * CEP extensions, which is the evidence CEP scans it.
 */
function extensionsDir() {
  if (opts.portable) {
    const root = path.resolve(opts.portable);
    if (!fs.existsSync(root)) fail(`portable folder not found: ${root}`);

    const sandbox = path.join(root, 'Sandbox');
    if (!fs.existsSync(sandbox)) {
      fail(`no Sandbox folder in ${root}`,
        'launch the portable .exe once — it creates Sandbox on first run');
    }
    const app = fs.readdirSync(sandbox, { withFileTypes: true })
      .filter((e) => e.isDirectory() && /illustrator/i.test(e.name))
      .map((e) => e.name)[0];
    if (!app) fail(`no Illustrator folder under ${sandbox}`);

    const virtual = opts.perUser ? '@APPDATA@' : '@PROGRAMFILESCOMMONX86@';
    const dir = path.join(sandbox, app, 'roaming', 'modified', virtual,
      'Adobe', 'CEP', 'extensions');
    return { dir, kind: `portable (${app})`, maps: virtual };
  }

  if (WIN) {
    return {
      dir: path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'),
        'Adobe', 'CEP', 'extensions'),
      kind: 'Illustrator (per-user)',
    };
  }
  if (MAC) {
    return {
      dir: path.join(os.homedir(), 'Library', 'Application Support',
        'Adobe', 'CEP', 'extensions'),
      kind: 'Illustrator (per-user)',
    };
  }
  fail(`unsupported platform: ${process.platform}`,
    'CEP panels run on Windows and macOS only');
}

// ---------------------------------------------------------------- debug flag

/*
 * Allow unsigned extensions. This panel is not signed by Adobe, and without the
 * flag CEP skips it without saying anything — the single most common reason a
 * freshly installed panel never appears in the menu.
 *
 * On a portable build the value goes into the REAL HKCU and is picked up through
 * the sandbox's registry merge; there is no supported way to write into its
 * xregistry.bin. If a build isolates HKCU instead of merging it, this is the step
 * that fails — see the README.
 */
function setDebugMode(on) {
  for (const v of CSXS_VERSIONS) {
    try {
      if (WIN) {
        const key = `HKCU\\Software\\Adobe\\CSXS.${v}`;
        if (on) {
          execFileSync('reg', ['add', key, '/v', 'PlayerDebugMode', '/t', 'REG_SZ',
            '/d', '1', '/f'], { stdio: 'ignore' });
        } else {
          execFileSync('reg', ['delete', key, '/v', 'PlayerDebugMode', '/f'], { stdio: 'ignore' });
        }
      } else if (MAC) {
        const domain = `com.adobe.CSXS.${v}`;
        if (on) execFileSync('defaults', ['write', domain, 'PlayerDebugMode', '1'], { stdio: 'ignore' });
        else execFileSync('defaults', ['delete', domain, 'PlayerDebugMode'], { stdio: 'ignore' });
      }
    } catch {
      // A version that was never present has nothing to delete, and one key
      // failing must not stop the others — the range is deliberately wider than
      // any one Illustrator needs.
    }
  }
}

function debugModeSet() {
  for (const v of CSXS_VERSIONS) {
    try {
      if (WIN) {
        const out = execFileSync('reg',
          ['query', `HKCU\\Software\\Adobe\\CSXS.${v}`, '/v', 'PlayerDebugMode'],
          { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
        if (/PlayerDebugMode\s+REG_SZ\s+1/.test(out)) return v;
      } else if (MAC) {
        const out = execFileSync('defaults',
          ['read', `com.adobe.CSXS.${v}`, 'PlayerDebugMode'],
          { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
        if (out.trim() === '1') return v;
      }
    } catch { /* not set for this version */ }
  }
  return null;
}

// ---------------------------------------------------------------- link

// Remove an existing install without following a link into the repo. Deleting a
// junction recursively can take the TARGET's contents with it, which here would
// mean deleting plugin/ from the repo.
function removeExisting(target) {
  let st;
  try { st = fs.lstatSync(target); } catch { return false; }
  if (st.isSymbolicLink()) { fs.unlinkSync(target); return 'link'; }
  if (st.isDirectory()) {
    // A Windows junction reports as a directory, not a symlink, so try the
    // link-only removal first and fall back to a real recursive delete.
    try { fs.rmdirSync(target); return 'link'; }
    catch { fs.rmSync(target, { recursive: true, force: true }); return 'copy'; }
  }
  fs.unlinkSync(target);
  return 'file';
}

function link(target) {
  if (opts.copy) {
    fs.cpSync(SOURCE, target, { recursive: true });
    return 'copy';
  }
  if (WIN) {
    // A junction, not a symlink: symlinks need Developer Mode or admin on Windows,
    // junctions do not, and CEP follows both.
    execFileSync('cmd', ['/c', 'mklink', '/J', target, SOURCE], { stdio: 'ignore' });
    return 'junction';
  }
  fs.symlinkSync(SOURCE, target, 'dir');
  return 'symlink';
}

// ---------------------------------------------------------------- run

console.log('Ambigram panel setup');
info(`repo:   ${REPO}`);

if (!fs.existsSync(path.join(SOURCE, 'CSXS', 'manifest.xml'))) {
  fail(`no plugin/CSXS/manifest.xml under ${REPO}`, 'run this from inside the repo');
}

const { dir, kind, maps } = extensionsDir();
const target = path.join(dir, BUNDLE);
info(`host:   ${kind}`);
info(`target: ${target}`);
if (maps) info(`        (maps to the real Adobe CEP folder inside the portable)`);

if (opts.check) {
  step('Checking:');
  const installed = fs.existsSync(path.join(target, 'CSXS', 'manifest.xml'));
  installed ? ok('panel is installed and its manifest is readable')
            : warn('panel is NOT installed here');
  const v = debugModeSet();
  v ? ok(`unsigned extensions allowed (PlayerDebugMode via CSXS.${v})`)
    : warn('PlayerDebugMode is NOT set — CEP will ignore this unsigned panel');
  console.log(installed && v
    ? '\nLooks installed. If the panel still is not in Window > Extensions, quit Illustrator fully and reopen it.'
    : '\nRun `npm run setup` (add --portable "<dir>" for a portable build) to fix the above.');
  process.exit(installed && v ? 0 : 1);
}

if (opts.uninstall) {
  step('Removing:');
  const was = removeExisting(target);
  was ? ok(`removed the ${was} at ${target}`) : info('nothing installed at that path');
  setDebugMode(false);
  ok('cleared PlayerDebugMode');
  info('restart Illustrator for it to leave Window > Extensions');
  process.exit(0);
}

step('Installing:');
fs.mkdirSync(dir, { recursive: true });
const removed = removeExisting(target);
if (removed) info(`replaced the existing ${removed}`);

let how;
try {
  how = link(target);
} catch (e) {
  fail(`could not create the link: ${e.message}`,
    'try `npm run setup -- --copy` to install a snapshot instead');
}
ok(`${how}: ${target}`);
info(how === 'copy'
  ? 'a copy is a SNAPSHOT — re-run setup after editing the panel'
  : 'edits in the repo are live; just reload the panel');

// The one check that matters: CEP skips any folder it cannot read a manifest in.
if (!fs.existsSync(path.join(target, 'CSXS', 'manifest.xml'))) {
  fail('manifest not readable through the install path — CEP would skip this folder',
    'try `npm run setup -- --copy`');
}
ok('manifest readable through the install path');

setDebugMode(true);
const v = debugModeSet();
if (v) ok(`unsigned extensions allowed (PlayerDebugMode via CSXS.${v})`);
else warn('could not confirm PlayerDebugMode — the panel may not load; see the README');

console.log(`
Done. Next:

  1. npm start                    (leave it running — the panel talks to it)
  2. quit Illustrator FULLY, then start it again
  3. Window > Extensions > Ambigram Library

Check it any time with:  npm run setup -- --check
`);
