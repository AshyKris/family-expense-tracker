const scope = self.registration.scope;
const prefix = 'family-expenses:' + new URL(scope).pathname + ':';
const cacheName = prefix + '__BUILD_ID__';
const resolve = path => new URL(path, scope).href;
const resources = /* bundle resources */ {};
self.addEventListener('message', event => {
  if (event.data?.type==='ACTIVATE_UPDATE') event.waitUntil(self.skipWaiting());
});

self.addEventListener('install', event => event.waitUntil((async () => {
  const cache = await caches.open(cacheName);
  // A partial deployment must not replace the last complete offline shell.
  const requests = Object.entries(resources).map(([url,integrity]) =>
    new Request(resolve(url), {cache:'reload',integrity}));
  if (requests.length < 5) throw Error('Incomplete application shell');
  await cache.addAll(requests);
})()));

self.addEventListener('activate', event => event.waitUntil((async () => {
  for (const name of await caches.keys()) {
    if (name.startsWith(prefix) && name !== cacheName) await caches.delete(name);
  }
  await self.clients.claim();
})()));

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET' || !event.request.url.startsWith(scope)) return;
  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    const response = await cache.match(event.request.mode === 'navigate' ? resolve('./index.html') : event.request);
    return response || fetch(event.request);
  })());
});
