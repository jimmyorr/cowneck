const CACHE_PREFIX = 'nonaga-';
const CACHE_NAME = `${CACHE_PREFIX}v2`;

const BASE_URL = new URL('./', self.location.href);
const HTML_URL = new URL('./nonaga.html', BASE_URL).href;

const NETWORK_FIRST_URLS = new Set([
    HTML_URL,
    new URL('./nonaga', BASE_URL).href,
    new URL('./nonaga.js', BASE_URL).href,
    new URL('./nonaga-logic.js', BASE_URL).href,
    new URL('./nonaga.webmanifest', BASE_URL).href,
]);

const ICON_URLS = new Set([
    new URL('./assets/nonaga-icon-180.png', BASE_URL).href,
    new URL('./assets/nonaga-icon-192.png', BASE_URL).href,
    new URL('./assets/nonaga-icon-512.png', BASE_URL).href,
    new URL('./assets/nonaga-favicon.svg', BASE_URL).href,
]);

const PRECACHE_URLS = [
    HTML_URL,
    new URL('./nonaga.js', BASE_URL).href,
    new URL('./nonaga-logic.js', BASE_URL).href,
    new URL('./nonaga.webmanifest', BASE_URL).href,
    ...ICON_URLS,
];

self.addEventListener('install', (event) => {
    event.waitUntil(
        caches
            .open(CACHE_NAME)
            .then((cache) =>
                Promise.all(
                    PRECACHE_URLS.map(async (url) => {
                        const res = await fetch(url, { cache: 'no-cache' });
                        if (res && res.ok && res.type === 'basic') {
                            await cache.put(url, res);
                        }
                    })
                )
            )
            .then(() => self.skipWaiting())
    );
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches
            .keys()
            .then((keys) =>
                Promise.all(
                    keys
                        .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
                        .map((key) => caches.delete(key))
                )
            )
            .then(() => self.clients.claim())
    );
});

async function networkFirst(request, fallbackUrl = null) {
    const cache = await caches.open(CACHE_NAME);
    try {
        // Revalidate ETag against GitHub Pages max-age=600 HTTP cache
        const response = await fetch(request.url, { cache: 'no-cache' });
        if (response && response.ok && response.type === 'basic') {
            cache.put(request, response.clone());
            if (fallbackUrl && request.url !== fallbackUrl) {
                cache.put(fallbackUrl, response.clone());
            }
        }
        return response;
    } catch {
        const cached = await cache.match(request, { ignoreVary: true });
        if (cached) return cached;
        if (fallbackUrl) {
            const fallback = await cache.match(fallbackUrl, { ignoreVary: true });
            if (fallback) return fallback;
        }
        throw new Error('Offline and not cached');
    }
}

async function cacheFirst(request) {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(request, { ignoreVary: true });
    if (cached) return cached;
    const response = await fetch(request);
    if (response && response.ok && response.type === 'basic') {
        cache.put(request, response.clone());
    }
    return response;
}

self.addEventListener('fetch', (event) => {
    const { request } = event;
    if (request.method !== 'GET') return;

    const url = new URL(request.url);
    if (url.origin !== self.location.origin) return;

    const normalizedHref = `${url.origin}${url.pathname}`;

    if (ICON_URLS.has(normalizedHref)) {
        event.respondWith(cacheFirst(request));
        return;
    }

    if (request.mode === 'navigate' && NETWORK_FIRST_URLS.has(normalizedHref)) {
        event.respondWith(networkFirst(request, HTML_URL));
        return;
    }

    if (NETWORK_FIRST_URLS.has(normalizedHref)) {
        event.respondWith(networkFirst(request));
    }
});
