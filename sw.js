/** @file sw.js @brief Cache only versioned application shell resources. */
'use strict';

const SCOPE = self.registration.scope;
const CACHE_PREFIX = 'modit-shell:' + SCOPE + ':';
const CACHE_NAME = CACHE_PREFIX + '1.3.1';
const SHELL = [
  'index.html', 'style.css', 'app.mjs', 'core.mjs', 'workspace.mjs', 'samples.mjs',
  'manifest.webmanifest', 'LICENSE', 'icons/icon.svg', 'icons/icon-192.png',
  'icons/icon-512.png', 'icons/icon-maskable-512.png', 'icons/apple-touch-icon.png'
];
const SHELL_URLS = new Set(SHELL.map(path => new URL(path, SCOPE).href));
const INDEX_URL = new URL('index.html', SCOPE).href;
const LICENSE_URL = new URL('LICENSE', SCOPE).href;
const RESOURCE_DESTINATIONS = new Set(['script', 'style', 'manifest', 'image']);

/** @brief Install a complete shell before activation.
 * @param [in] event Service worker install event.
 * @note Do not skip the waiting state; open editing sessions keep their current version.
 */
self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await cache.addAll(SHELL.map(path => new Request(new URL(path, SCOPE), {cache: 'reload'})));
  })());
});

/** @brief Remove only previous modit caches for this application scope.
 * @param [in] event Service worker activate event.
 */
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME).map(key => caches.delete(key)));
  })());
});

/** @brief Serve exact shell resources and root navigation from the active version.
 * @param [in] event Fetch event.
 * @note User-selected URLs (fetch destination empty), blobs and other resources are never intercepted or cached.
 */
self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  const navigation = request.mode === 'navigate' && (url.href === SCOPE || url.href === INDEX_URL);
  const resource = RESOURCE_DESTINATIONS.has(request.destination) && SHELL_URLS.has(url.href);
  const license = request.mode === 'navigate' && url.href === LICENSE_URL;
  if (!navigation && !resource && !license) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(navigation ? INDEX_URL : request.url);
    return cached || fetch(request);
  })());
});
