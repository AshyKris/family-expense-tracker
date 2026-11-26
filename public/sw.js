const scope = self.registration.scope;
const prefix = 'family-expenses:' + new URL(scope).pathname + ':';
const cacheName = prefix + '__BUILD_ID__';
const resolve = path => new URL(path, scope).href;

self.addEventListener('install', event => event.waitUntil((async () => {
  const cache = await caches.open(cacheName);
  const request = path => new Request(resolve(path), {cache:'reload'});
  await cache.addAll(['./','./index.html','./manifest.webmanifest','./icon.svg'].map(request));
  const html = await (await cache.match(resolve('./index.html'))).text();
  const assets = Array.from(html.matchAll(/(?:src|href)="([^"]+)"/g), match => resolve(match[1]))
    .filter(url => url.startsWith(resolve('./assets/')));
  if (!assets.length) throw Error('Missing application assets');
  await cache.addAll(assets.map(url => new Request(url,{cache:'reload'})));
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
