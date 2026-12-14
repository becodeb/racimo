// Cache-first app shell. Bump CACHE whenever any shell file changes.
const CACHE = 'racimo-v8';
const SHELL = [
  './', 'index.html', 'styles.css', 'manifest.webmanifest',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png',
  'src/core/index.js', 'src/core/rng.js', 'src/core/score.js', 'src/core/board.js',
  'src/core/piece.js', 'src/core/garbage.js', 'src/core/game.js',
  'src/ai/tracked.js', 'src/ai/fast.js', 'src/ai/chains.js', 'src/ai/evaluate.js', 'src/ai/search.js',
  'src/ai/util.js', 'src/ai/analysis.js', 'src/ai/names.js', 'src/ai/preview.js', 'src/ai/handlers.js',
  'src/ai/worker.js', 'src/ai/client.js',
  'src/coach/text.js', 'src/coach/explain.js', 'src/coach/review.js',
  'src/coach/drills.js', 'src/coach/lessons.js', 'src/coach/pattern.js',
  'src/versus/cpu.js', 'src/versus/match.js',
  'src/ui/games.js', 'src/ui/review.js', 'src/ui/lessons.js', 'src/ui/anim.js', 'src/ui/pending.js', 'src/ui/versus.js',
  'src/path/stages.js', 'src/path/goals.js', 'src/path/progress.js', 'src/path/session.js', 'src/path/sessions.js', 'src/ui/path.js',
  'src/progress/merge.js', 'src/progress/store.js', 'src/progress/sync.js', 'src/ui/link.js',
  'src/ui/main.js', 'src/ui/app.js', 'src/ui/renderer.js', 'src/ui/input.js', 'src/ui/gestures.js', 'src/ui/storage.js',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Progress sync talks to /api/*: never cache it, never intercept it (offline must fail fast).
  if (url.origin !== self.location.origin || url.pathname === '/health' || url.pathname.startsWith('/api/')) return;
  e.respondWith(
    caches.match(req, { ignoreSearch: true }).then((hit) => {
      if (hit) return hit;
      return fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        })
        .catch(() => (req.mode === 'navigate' ? caches.match('index.html') : Response.error()));
    }),
  );
});
