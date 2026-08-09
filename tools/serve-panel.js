// Serve plugin/ over HTTP so the panel's real CSS and JS run in a browser.
//
// Why this exists: the panel is only ever loaded by CEP inside Illustrator, which
// can't be automated from a dev machine, and opening index.html as a file:// URL
// renders it as a static snapshot with no scripts. Over HTTP the real thing runs,
// so layout at panel widths and anything DOM-dependent can actually be checked.
//
// The service calls fail (there's no service on 3179 from here) and the panel
// reports that in its log — which is itself worth seeing, since that is exactly
// what a user with no service running gets.
//
// Not part of the tool. Start it with the "panel" config in .claude/launch.json.

import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const ROOT = path.join(path.dirname(path.dirname(fileURLToPath(import.meta.url))), 'plugin');
const PORT = process.env.PORT || 3188;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };

http.createServer((req, res) => {
  const rel = decodeURIComponent(req.url.split('?')[0]);
  const file = path.join(ROOT, rel === '/' ? 'index.html' : rel);
  // Don't serve outside plugin/, even if the URL tries to climb out.
  if (!path.resolve(file).startsWith(path.resolve(ROOT))) {
    res.writeHead(403).end('forbidden');
    return;
  }
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404).end('not found'); return; }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    res.end(buf);
  });
}).listen(PORT, () => console.log(`panel on http://localhost:${PORT}`));
