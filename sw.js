// خامە — service worker
// هەر جارێک فایلەکانی ئەپەکە دەگۆڕیت، ژمارەی وەشانی خوارەوە زیاد بکە (بۆ نموونە khama-v15).
const VERSION = 'khama-v15';
const SHARE = 'khama-share';
// Without these the app cannot run, so the worker only installs when all of them load.
const CORE = ['./', 'index.html', 'manifest.webmanifest', 'lib/pdf.min.js', 'lib/pdf.worker.min.js', 'lib/pdf-lib.min.js'];
// Nice to have offline; a missing one must never stop the worker from installing
// (otherwise "Share → خامە" falls through to GitHub and shows 404).
const EXTRA = [
  'lib/standard_fonts/LiberationSans-Regular.ttf', 'guide/khama-guide.pdf',
  'fonts/Vazirmatn-Regular.woff2', 'fonts/Vazirmatn-SemiBold.woff2', 'fonts/Vazirmatn-ExtraBold.woff2',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png', 'icons/apple-touch-icon.png', 'icons/favicon-32.png', 'icons/telegram.png'
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION)
    .then(c => c.addAll(CORE).then(() => Promise.allSettled(EXTRA.map(u => c.add(u)))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== VERSION && k !== SHARE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Only keep real, successful answers from our own site (never a 404 page or a redirect).
const good = res => res && res.ok && res.type === 'basic';

self.addEventListener('fetch', e => {
  const req = e.request;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;

  // "Share → خامە" on Android: keep the files for a moment, then open the app, which picks them up.
  if (req.method === 'POST' && /\/share-target\/?$/.test(url.pathname)) {
    e.respondWith((async () => {
      try {
        const form = await req.formData();
        const files = form.getAll('files').filter(f => f && typeof f !== 'string');
        await caches.delete(SHARE);
        const c = await caches.open(SHARE);
        for (let i = 0; i < files.length; i++) {
          const f = files[i];
          await c.put(new Request('./share-file/' + i), new Response(f, {
            headers: { 'content-type': f.type || 'application/octet-stream', 'x-name': encodeURIComponent(f.name || 'file') }
          }));
        }
      } catch (err) {}
      return Response.redirect(new URL('./?share=1', self.registration.scope).href, 303);
    })());
    return;
  }

  if (req.method !== 'GET') return;

  // Pages: network first so updates arrive. Offline, or after 3 seconds on a slow connection, use the saved copy.
  if (req.mode === 'navigate') {
    let saving = null;
    const net = fetch(req).then(res => {
      if (good(res)) {
        const copy = res.clone();
        saving = caches.open(VERSION).then(c => c.put('index.html', copy));
      }
      return res;
    });
    // Keep the worker alive until the new copy is saved, even when the old copy was shown first.
    e.waitUntil(net.then(() => saving).catch(() => {}));
    e.respondWith((async () => {
      const cached = await caches.match('index.html');
      if (!cached) return net;
      const slow = new Promise(r => setTimeout(() => r(cached), 3000));
      return Promise.race([net.catch(() => cached), slow]);
    })());
    return;
  }

  // Everything else: saved copy first, network if missing.
  e.respondWith(
    caches.match(req).then(hit => hit || fetch(req).then(res => {
      if (good(res)) {
        const copy = res.clone();
        e.waitUntil(caches.open(VERSION).then(c => c.put(req, copy)));
      }
      return res;
    }))
  );
});
