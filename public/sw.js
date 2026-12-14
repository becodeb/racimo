// Service worker for the build __BUILD__. The server renders this file per build: the precache list is
// generated from public/, so nothing has to be bumped or listed by hand.
const BUILD = '__BUILD__';
const CACHE = `racimo-${BUILD}`;
const PRECACHE = "__PRECACHE__";
const PREFIX = `/v/${BUILD}/`;
const NAV_TIMEOUT_MS = 5000;

// A versioned file is only trustworthy when the server marked it immutable: during a container swap the
// old container answers /v/<new build>/ with other bytes and `no-store`. Never keep those.
const trusted = (res) => res.ok && /\bimmutable\b/.test(res.headers.get('cache-control') || '');

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await Promise.all(PRECACHE.map(async (url) => {
      const res = await fetch(new Request(url, { cache: 'reload' }));
      if (!res.ok || (url.startsWith(PREFIX) && !trusted(res))) throw new Error(`precache failed: ${url}`);
      await cache.put(url, res);
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('racimo-') && k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

async function navigate(req) {
  const cache = await caches.open(CACHE);
  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), NAV_TIMEOUT_MS);
    const res = await fetch(req.url, { cache: 'no-store', signal: ctl.signal }).finally(() => clearTimeout(timer));
    if (res.ok) {
      // Keep the offline fallback only when the page belongs to this build (not an old container's).
      const copy = res.clone();
      copy.text().then((t) => { if (t.includes(PREFIX)) cache.put('/', new Response(t, { headers: { 'Content-Type': 'text/html; charset=utf-8' } })); }).catch(() => {});
    }
    return res;
  } catch (err) {
    const hit = await cache.match('/');
    if (hit) return hit;
    throw err;
  }
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // /api/* (progress sync) and /health are never touched: offline must fail fast.
  if (url.origin !== self.location.origin || url.pathname === '/health' || url.pathname.startsWith('/api/')) return;
  if (req.mode === 'navigate') { e.respondWith(navigate(req)); return; }
  if (url.pathname.startsWith(PREFIX)) {
    e.respondWith((async () => {
      const cache = await caches.open(CACHE);
      const hit = await cache.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (trusted(res)) cache.put(req, res.clone());
      return res;
    })());
  }
  // anything else (manifest, icons, other builds): plain network
});
