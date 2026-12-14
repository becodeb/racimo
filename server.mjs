// Zero-dependency static server for ./public.
//
// Every static file is served under /v/<BUILD>/..., where BUILD is a content hash of everything under
// public/ (+ the package.json version). Those URLs are immutable: a CDN or the browser may keep them for
// a year, and every deploy gets fresh URLs, so old and new modules can never mix.
//   - /v/<OTHER BUILD>/x answers with the current file but `no-store` (an old page, or the old container
//     during the container swap): nobody may keep wrong bytes under a versioned URL.
//   - index.html and sw.js are templated (__BUILD__, modulepreload links, precache list) and never cached.
//   - unversioned asset paths (/src/..., /styles.css) still work, with no-store.
import { createServer } from 'node:http';
import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { extname, join, posix, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleApi } from './api.mjs';

const ROOT = resolve(fileURLToPath(new URL('./public', import.meta.url)));
const PORT = Number(process.env.PORT) || 3000;
const ENTRY = 'src/ui/main.js';
const IMMUTABLE = 'public, max-age=31536000, immutable';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};
const COMPRESSIBLE = /^(text\/|application\/(json|manifest\+json)|image\/svg\+xml)/;

// ---------- build: load every file once, hash it ----------
let VERSION = '0';
try { VERSION = String(JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version || VERSION); } catch { /* keep default */ }

/** rel path (posix) -> Buffer, for everything under public/. */
const files = new Map();
(function walk(dir) {
  for (const ent of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const full = join(dir, ent.name);
    if (ent.isDirectory()) walk(full);
    else if (ent.isFile()) files.set(relative(ROOT, full).split(sep).join('/'), readFileSync(full));
  }
})(ROOT);

const BUILD = (() => {
  const h = createHash('sha1');
  h.update(`version:${VERSION}\0`);
  for (const [rel, buf] of files) { h.update(rel); h.update('\0'); h.update(buf); h.update('\0'); }
  return h.digest('hex').slice(0, 10);
})();

// ---------- main-thread import graph (for modulepreload) ----------
const IMPORT_RE = /(?:^|[\n;}])\s*(?:import|export)\s+(?:[^'"`;]*?\s+from\s+)?['"]([^'"]+)['"]/g;
function moduleGraph(entry) {
  const seen = new Set();
  const order = [];
  const visit = (rel) => {
    if (seen.has(rel) || !files.has(rel)) return;
    seen.add(rel);
    order.push(rel);
    const src = files.get(rel).toString('utf8');
    for (const m of src.matchAll(IMPORT_RE)) {
      const spec = m[1];
      if (!spec.startsWith('.')) continue;
      visit(posix.normalize(posix.join(posix.dirname(rel), spec)));
    }
  };
  visit(entry);
  return order;
}
const GRAPH = moduleGraph(ENTRY);

// ---------- templated files ----------
const PRECACHE = [
  '/', '/manifest.webmanifest',
  ...[...files.keys()].filter((r) => r.startsWith('icons/')).map((r) => `/${r}`),
  ...[...files.keys()].filter((r) => r !== 'sw.js' && r !== 'index.html').map((r) => `/v/${BUILD}/${r}`),
];
const preloadTags = GRAPH.map((r) => `<link rel="modulepreload" href="/v/${BUILD}/${r}">`).join('\n  ');
const TEMPLATES = {
  'index.html': (s) => s.replace('<!--MODULEPRELOAD-->', preloadTags).replaceAll('__BUILD__', BUILD),
  'sw.js': (s) => s.replaceAll('__BUILD__', BUILD).replace('"__PRECACHE__"', JSON.stringify(PRECACHE)),
};
/** rel -> {type, raw, gz|null}; templated files already rendered. */
const assets = new Map();
for (const [rel, buf] of files) {
  const tpl = TEMPLATES[rel];
  assets.set(rel, { type: MIME[extname(rel).toLowerCase()] || 'application/octet-stream', raw: tpl ? Buffer.from(tpl(buf.toString('utf8'))) : buf, gz: null });
}
files.clear();

function send(req, res, rel, cacheControl) {
  const a = assets.get(rel);
  const gz = COMPRESSIBLE.test(a.type) && /\bgzip\b/.test(req.headers['accept-encoding'] || '');
  if (gz && !a.gz) a.gz = gzipSync(a.raw);
  const body = gz ? a.gz : a.raw;
  const headers = { 'Content-Type': a.type, 'Content-Length': body.length, 'Cache-Control': cacheControl, Vary: 'Accept-Encoding' };
  if (gz) headers['Content-Encoding'] = 'gzip';
  if (rel === 'sw.js') headers['Service-Worker-Allowed'] = '/';
  res.writeHead(200, headers);
  res.end(req.method === 'HEAD' ? undefined : body);
}

function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  let versioned = false;
  let foreign = false;
  const vm = /^\/v\/([^/]+)\/(.*)$/.exec(rel);
  if (vm) { versioned = true; foreign = vm[1] !== BUILD; rel = '/' + vm[2]; }
  rel = posix.normalize(rel).replace(/^\/+/, '');
  if (rel === '' || rel.endsWith('/')) rel += 'index.html';
  if (rel.startsWith('..') || rel.includes('\0') || !assets.has(rel)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end('not found');
    return;
  }
  let cc;
  if (rel === 'sw.js') cc = 'no-cache, no-store, must-revalidate';
  else if (rel === 'index.html') cc = versioned ? 'no-store' : 'no-cache';
  else if (foreign) cc = 'no-store';
  else if (versioned) cc = IMMUTABLE;
  else if (rel === 'manifest.webmanifest') cc = 'no-cache';
  else if (rel.startsWith('icons/')) cc = 'public, max-age=86400';
  else cc = 'no-store'; // old unversioned URL: works, but nobody may keep it
  send(req, res, rel, cc);
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/health') {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end('ok');
      return;
    }
    if (url.pathname.startsWith('/api/')) {
      await handleApi(req, res, url);
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD' });
      res.end();
      return;
    }
    serveStatic(req, res, url.pathname);
  } catch {
    if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('server error');
  }
});

server.listen(PORT, '0.0.0.0', () => console.log(`Racimo listening on :${PORT} build ${BUILD} (${GRAPH.length} modules preloaded)`));
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => server.close(() => process.exit(0)));
