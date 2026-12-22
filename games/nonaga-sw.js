const CACHE_PREFIX = 'nonaga-';
const CACHE_NAME = `${CACHE_PREFIX}v3`;
// Holds a complete newer copy of the app until the next launch can switch to it.
const STAGED_CACHE_NAME = `${CACHE_PREFIX}staged`;

// How long a launch waits for the latest version before opening the saved one.
const LAUNCH_WAIT_MS = 1000;
// When to give up on a refresh that is still running in the background.
const REFRESH_TIMEOUT_MS = 20000;
// How long an install waits for the icons, which the app can start without.
const ICON_WAIT_MS = 5000;

const BASE_URL = new URL('./', self.location.href);
const HTML_URL = new URL('./nonaga.html', BASE_URL).href;
const HTML_ALIAS_URL = new URL('./nonaga', BASE_URL).href;

// These files must all come from the same release, so they are only ever replaced together.
const APP_URLS = [
    HTML_URL,
    new URL('./nonaga.js', BASE_URL).href,
    new URL('./nonaga-logic.js', BASE_URL).href,
    new URL('./nonaga.webmanifest', BASE_URL).href,
];

const ICON_URLS = [
    new URL('./assets/nonaga-icon-180.png', BASE_URL).href,
    new URL('./assets/nonaga-icon-192.png', BASE_URL).href,
    new URL('./assets/nonaga-icon-512.png', BASE_URL).href,
    new URL('./assets/nonaga-favicon.svg', BASE_URL).href,
];

function isUsable(response) {
    return response.ok && response.type === 'basic' && !response.redirected;
}

// Downloads every app file in full, or throws. Reading the bodies here means a
// connection that drops midway can't leave a partial file in the cache.
async function downloadApp(signal) {
    return Promise.all(
        APP_URLS.map(async (url) => {
            // Revalidate ETag against GitHub Pages max-age=600 HTTP cache
            const response = await fetch(url, { cache: 'no-cache', signal });
            if (!isUsable(response)) throw new Error(`Unusable response for ${url}`);
            const body = await response.blob();
            const type = response.headers.get('Content-Type');
            return [url, new Response(body, { headers: type ? { 'Content-Type': type } : {} })];
        })
    );
}

async function putAll(cacheName, entries) {
    const cache = await caches.open(cacheName);
    await Promise.all(entries.map(([url, response]) => cache.put(url, response)));
}

async function readApp(cacheName) {
    const cache = await caches.open(cacheName);
    const entries = await Promise.all(
        APP_URLS.map(async (url) => [url, await cache.match(url, { ignoreVary: true })])
    );
    return entries.every(([, response]) => response) ? entries : null;
}

async function promoteStaged() {
    if (!(await caches.has(STAGED_CACHE_NAME))) return;
    const entries = await readApp(STAGED_CACHE_NAME);
    if (entries) await putAll(CACHE_NAME, entries);
    await caches.delete(STAGED_CACHE_NAME);
}

let refreshing = null;

function refreshApp() {
    refreshing ??= (async () => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), REFRESH_TIMEOUT_MS);
        try {
            const entries = await downloadApp(controller.signal);
            await caches.delete(STAGED_CACHE_NAME);
            await putAll(STAGED_CACHE_NAME, entries);
        } finally {
            clearTimeout(timer);
            controller.abort();
            refreshing = null;
        }
    })();
    return refreshing;
}

// Opens the latest version if it arrives quickly, otherwise the saved one. A late
// download stays staged for the next launch, so a running page never changes version.
async function launch(event) {
    try {
        if (!refreshing) await promoteStaged();
        const saved = await readApp(CACHE_NAME);
        const refresh = refreshApp();
        event.waitUntil(refresh.catch(() => {}));
        if (!saved) return await fetch(event.request);

        let timer;
        const fresh = await Promise.race([
            refresh.then(
                () => true,
                () => false
            ),
            new Promise((resolve) => {
                timer = setTimeout(resolve, LAUNCH_WAIT_MS, false);
            }),
        ]);
        clearTimeout(timer);
        if (fresh) await promoteStaged();

        const cache = await caches.open(CACHE_NAME);
        return (await cache.match(HTML_URL, { ignoreVary: true })) || (await fetch(event.request));
    } catch {
        // Cache storage itself can fail, for example when the device is out of space.
        const saved = await caches.match(HTML_URL, { ignoreVary: true }).catch(() => null);
        return saved || fetch(event.request);
    }
}

async function cacheFirst(event, url) {
    const { request } = event;
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(url, { ignoreVary: true });
    if (cached) return cached;
    const response = await fetch(request);
    // App files are only cached as a complete set, by refreshApp().
    if (ICON_URLS.includes(url) && isUsable(response)) {
        event.waitUntil(cache.put(url, response.clone()).catch(() => {}));
    }
    return response;
}

self.addEventListener('install', (event) => {
    event.waitUntil(
        (async () => {
            // If any app file is missing the install fails, and the browser keeps the
            // previous worker and its working cache until it can try again.
            await putAll(CACHE_NAME, await downloadApp());
            const cache = await caches.open(CACHE_NAME);
            // Icons are optional, so a stalled one mustn't hold up the install.
            await Promise.race([
                Promise.allSettled(ICON_URLS.map((url) => cache.add(url))),
                new Promise((resolve) => setTimeout(resolve, ICON_WAIT_MS)),
            ]);
            await self.skipWaiting();
        })()
    );
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        (async () => {
            const keys = await caches.keys();
            await Promise.all(
                keys
                    .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
                    .map((key) => caches.delete(key))
            );
            await self.clients.claim();
        })()
    );
});

self.addEventListener('fetch', (event) => {
    const { request } = event;
    if (request.method !== 'GET') return;

    const url = new URL(request.url);
    if (url.origin !== self.location.origin) return;

    const normalizedHref = `${url.origin}${url.pathname}`;

    if (request.mode === 'navigate') {
        if (normalizedHref === HTML_URL || normalizedHref === HTML_ALIAS_URL) {
            event.respondWith(launch(event));
        }
        return;
    }

    if (APP_URLS.includes(normalizedHref) || ICON_URLS.includes(normalizedHref)) {
        event.respondWith(cacheFirst(event, normalizedHref));
    }
});
