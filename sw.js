// A deployed build installs a complete, versioned shell before serving it.
const BUILD_REV = '';
const BUILD_ASSETS = [];
const CACHE_NAME = 'moneytracker-shell-' + (BUILD_REV || 'dev');
const SDK_CACHE = 'moneytracker-firebase-sdk-10.7.1';
const scope = self.registration.scope;
const buildIndex = new URL('./index.html', scope).href;

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    if (BUILD_REV) {
      const cache = await caches.open(CACHE_NAME);
      await cache.addAll(BUILD_ASSETS.map(url => new Request(new URL(url, scope), {cache:'reload'})));
    }
    await self.skipWaiting();
  })());
});

self.addEventListener('message', event => {
  if (event.data?.action === 'skipWaiting') event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    // Keep one previous shell for a tab opened before activation.
    const old = (await caches.keys()).filter(n => n.startsWith('moneytracker-shell-') && n !== CACHE_NAME);
    await Promise.all(old.slice(0, -1).map(n => caches.delete(n)));
    await self.clients.claim();
  })());
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil(clients.matchAll({type:'window', includeUncontrolled:true}).then(list => {
    const tab = list.find(client => client.url.startsWith(scope));
    return tab ? tab.focus() : clients.openWindow(scope);
  }));
});

async function cacheCode(request, name) {
  const cache = await caches.open(name);
  const saved = await cache.match(request);
  if (saved) return saved;
  const fresh = await fetch(request);
  if (fresh.ok && /javascript/i.test(fresh.headers.get('content-type') || '')) {
    try { await cache.put(request, fresh.clone()); } catch (_) {}
  }
  return fresh;
}

self.addEventListener('fetch', event => {
  const req = event.request, url = new URL(req.url);
  if (req.method !== 'GET') return;
  // Cache only the public, version-pinned SDK files, never requests with user data.
  if (url.origin === 'https://www.gstatic.com' && /^\/firebasejs\/10\.7\.1\/[\w.-]+\.js$/.test(url.pathname)) {
    event.respondWith(cacheCode(req, SDK_CACHE));
    return;
  }
  if (url.origin !== self.location.origin || !url.href.startsWith(scope)) return;
  if (url.pathname.endsWith('/version.json')) {
    event.respondWith(fetch(new Request(req,{cache:'no-store'})).catch(() => new Response('{}')));
    return;
  }
  const appEntry = url.pathname === new URL(scope).pathname || url.pathname === new URL(buildIndex).pathname;
  if (BUILD_REV && req.mode === 'navigate' && appEntry) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      const cached = await cache.match(buildIndex);
      if (!cached) return fetch(req, {cache:'no-store'});
      // A connected WebView must not keep serving an older shell forever.
      // Don't replace the installed offline shell with an unverified response.
      const network = fetch(req, {cache:'no-store'}).then(response =>
        response.ok && /^text\/html\b/i.test(response.headers.get('content-type') || '') ? response : null
      ).catch(() => null);
      let timeout;
      try {
        const fresh = await Promise.race([network, new Promise(resolve => {
          timeout = setTimeout(() => resolve(null), 650);
        })]);
        return fresh || cached;
      } finally {
        clearTimeout(timeout);
      }
    })());
    return;
  }
  // Signed-in redirects, auth.html and arbitrary filenames must not receive the app shell.
  if (req.mode === 'navigate') return;
  if (url.searchParams.has('build')) {
    event.respondWith((async () => (await caches.match(req)) || fetch(req))());
    return;
  }
  if (BUILD_REV && /\/js\/vendor\/firebase\/10\.7\.1\/firebase-(?:app|auth|firestore)\.js$/.test(url.pathname)) {
    event.respondWith(cacheCode(req, CACHE_NAME));
    return;
  }
  if (BUILD_REV && /\/(?:ai_parser\.js|js\/[\w.-]+\.js)$/.test(url.pathname)) {
    event.respondWith(cacheCode(req, CACHE_NAME));
  }
});
