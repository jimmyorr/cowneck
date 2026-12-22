import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';

const GAMES_DIR = fileURLToPath(new URL('../games/', import.meta.url));
const TYPES = {
    '.html': 'text/html',
    '.js': 'text/javascript',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.webmanifest': 'application/manifest+json',
};

// Own server, because page.route() doesn't reliably see fetches made by a service worker.
// `net.respond(name)` picks how each file answers: 'ok', 'hang', 'error' or 'truncate'.
async function startServer() {
    const net = { version: 1, respond: () => 'ok', gate: null };
    const server = http.createServer(async (req, res) => {
        const name = new URL(req.url, 'http://localhost').pathname.replace(/^\/games\//, '');
        const mode = net.respond(name);
        if (mode === 'hang') return;
        if (mode === 'error') {
            res.writeHead(503, { 'Content-Type': 'text/html' }).end('Bad gateway page');
            return;
        }
        await net.gate;
        let body;
        try {
            body = await fs.readFile(path.join(GAMES_DIR, name));
        } catch {
            res.writeHead(404).end();
            return;
        }
        // Stamp each deploy so the tests can tell which one the page is running.
        if (name === 'nonaga.html') {
            body = Buffer.from(
                body
                    .toString()
                    .replace(/<script async src="https:[^>]*><\/script>/, '')
                    .replace('<body>', `<body data-html-version="${net.version}">`)
            );
        } else if (name === 'nonaga.js') {
            body = Buffer.concat([body, Buffer.from(`\ndocument.body.dataset.jsVersion = '${net.version}';\n`)]);
        }
        res.writeHead(200, { 'Content-Type': TYPES[path.extname(name)], 'Content-Length': body.length });
        if (mode === 'truncate') {
            res.write(body.subarray(0, body.length >> 1));
            setTimeout(() => res.destroy(), 50);
            return;
        }
        res.end(body);
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    net.url = `http://127.0.0.1:${server.address().port}/games/nonaga.html`;
    net.close = () => {
        server.closeAllConnections();
        return new Promise((resolve) => server.close(resolve));
    };
    return net;
}

async function expectRunning(page, version) {
    await expect(page.locator('body')).toHaveAttribute('data-js-version', String(version), { timeout: 4000 });
    await expect(page.locator('body')).toHaveAttribute('data-html-version', String(version));
}

let net;

test.beforeEach(async ({ page }) => {
    net = await startServer();
    await page.goto(net.url);
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
        if (!navigator.serviceWorker.controller) {
            await new Promise((resolve) => {
                navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true });
            });
        }
    });
    await expectRunning(page, 1);
});

test.afterEach(async () => {
    await net.close();
});

async function launch(page) {
    await page.goto('about:blank');
    const started = Date.now();
    await page.goto(net.url, { waitUntil: 'commit', timeout: 5000 });
    return started;
}

test('starts from the saved copy when the connection hangs', async ({ page }) => {
    net.respond = () => 'hang';
    const started = await launch(page);
    await expectRunning(page, 1);
    expect(Date.now() - started).toBeLessThan(3000);
});

test('starts when the server returns errors', async ({ page }) => {
    net.respond = () => 'error';
    await launch(page);
    await expectRunning(page, 1);
});

test('starts when downloads are cut off midway', async ({ page }) => {
    net.version = 2;
    net.respond = () => 'truncate';
    await launch(page);
    await expectRunning(page, 1);
});

test('starts with no connection at all', async ({ page, context }) => {
    await context.setOffline(true);
    await launch(page);
    await expectRunning(page, 1);
});

test('runs a new release on the first launch when the connection is good', async ({ page }) => {
    net.version = 2;
    await launch(page);
    await expectRunning(page, 2);
});

test('never mixes releases when only some files arrive', async ({ page }) => {
    net.version = 2;
    net.respond = (name) => (name === 'nonaga.js' ? 'hang' : 'ok');
    await launch(page);
    await expectRunning(page, 1);
    net.respond = () => 'ok';
});

test('a release that arrives too late is used on the next launch, even offline', async ({ page, context }) => {
    net.version = 2;
    let release;
    net.gate = new Promise((resolve) => {
        release = resolve;
    });
    await launch(page);
    await expectRunning(page, 1);
    release();
    await expect
        .poll(() => page.evaluate(async () => (await (await caches.open('nonaga-staged')).keys()).length))
        .toBeGreaterThan(3);
    await context.setOffline(true);
    await launch(page);
    await expectRunning(page, 2);
});
