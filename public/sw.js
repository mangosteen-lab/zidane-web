/**
 * The console's service worker.
 *
 * It exists to make the console installable and to survive a phone's network, not to
 * make it work offline in any deeper sense: an operations console showing an hour-old
 * fleet is worse than one saying it cannot reach the server. So the rule throughout is
 * that **the shell is cached and the data never is**.
 *
 *   /api/…, /ws/…    untouched — no `respondWith` at all, so polling, SSE and uploads
 *                    behave exactly as they would with no worker installed
 *   navigations      network first, falling back to the cached shell, so a cold launch
 *                    on a dead signal opens the app rather than the browser's dinosaur
 *   /assets/…        cache first, because Vite fingerprints every one of them: a name
 *                    that is already in the cache can never have different contents
 *
 * No build step and no library. The asset cache is bounded by count rather than by a
 * manifest of what the current build uses — after a deploy the new files are fetched
 * once and the old ones fall off the end, which is the same outcome a generated
 * precache list would reach with none of the machinery.
 */

const SHELL = "zidane-shell-v1";
const ASSETS = "zidane-assets-v1";
const KEEP = [SHELL, ASSETS];
/** Roughly three deploys' worth of fingerprinted files before the oldest fall off. */
const ASSET_LIMIT = 60;
const SHELL_URL = "/index.html";

self.addEventListener("install", (event) => {
  // `cache: "reload"` so installing a new worker cannot pick the shell it is replacing
  // out of the browser's own HTTP cache.
  event.waitUntil(
    caches.open(SHELL).then((cache) => cache.add(new Request(SHELL_URL, { cache: "reload" }))),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (!KEEP.includes(name)) await caches.delete(name);
    }
    // Take over the pages that are already open, so the first launch after installing
    // is already served the way every later one will be.
    await self.clients.claim();
  })());
});

// The page asks for the update it has been told about; until it does, a worker that is
// waiting stays waiting rather than swapping the code under somebody mid-sentence.
self.addEventListener("message", (event) => {
  if (event.data === "skip-waiting") void self.skipWaiting();
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  // Another origin is somebody else's to answer, and the API is never cached: a reply
  // that is thirty seconds old is a lie about an agent that might be offline by now.
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/ws/")) return;
  if (request.mode === "navigate") {
    event.respondWith(shell(request));
  } else if (url.pathname.startsWith("/assets/")) {
    event.respondWith(fingerprinted(request));
  }
});

/**
 * A navigation: the network, and the last shell that worked if there is no network.
 *
 * Network first rather than cache first because the shell names the bundle: serving a
 * stale `index.html` after a deploy would ask for files that are no longer there.
 */
async function shell(request) {
  try {
    const response = await fetch(request);
    if (response.ok) {
      const cache = await caches.open(SHELL);
      await cache.put(SHELL_URL, response.clone());
    }
    return response;
  } catch (error) {
    const cached = await caches.match(SHELL_URL);
    if (cached) return cached;
    throw error;
  }
}

/** A fingerprinted asset: once seen, it is the same file forever. */
async function fingerprinted(request) {
  const cache = await caches.open(ASSETS);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  // Only a real answer. An opaque or failed response cached here would be served as
  // the file itself for as long as the cache lasts.
  if (response.ok && response.type === "basic") {
    await cache.put(request, response.clone());
    await trim(cache);
  }
  return response;
}

/** Keep the asset cache bounded, oldest first — `keys()` answers in insertion order. */
async function trim(cache) {
  const keys = await cache.keys();
  for (let index = 0; index < keys.length - ASSET_LIMIT; index += 1) {
    await cache.delete(keys[index]);
  }
}
