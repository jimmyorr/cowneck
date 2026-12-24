import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 393, height: 759 }, hasTouch: true, serviceWorkers: 'block' });

test.beforeEach(async ({ page }) => {
    await page.route('**googletagmanager**', (route) => route.abort());
    await page.goto('/games/nonaga.html');
});

const saved = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('cowneck-nonaga-save-v1')));

async function playTurn(page) {
    await page.locator('.token-piece.is-selectable').first().click();
    await page.locator('[data-target-coord]').first().click();
    await page.locator('.disc-piece.is-movable').first().click();
    await page.locator('[data-ghost-coord]').first().click();
}

const boardOf = ({ discPieces, tokens, turn, step, gameMode, humanSide }) => ({
    discPieces,
    tokens,
    turn,
    step,
    gameMode,
    humanSide,
});

for (const [name, selector] of [
    ['New', '#btn-restart'],
    ['2P', '#mode-2p'],
    ['2nd', '#side-p2'],
]) {
    test(`Undo brings back a game replaced by tapping ${name}`, async ({ page }) => {
        await playTurn(page);
        await expect(page.locator('#turn-pill')).toHaveText('Turn 2');
        const before = await saved(page);

        await page.locator(selector).click();
        await expect(page.locator('#turn-pill')).toHaveText('Turn 1');
        await page.reload();
        await page.locator('#btn-undo').click();

        await expect(page.locator('#turn-pill')).toHaveText('Turn 2');
        expect(boardOf(await saved(page))).toEqual(boardOf(before));
    });
}

test('a game replaced while the AI is moving comes back and continues', async ({ page }) => {
    await playTurn(page);
    await expect(page.locator('#status-text')).toHaveText('AI is relocating a disc…');
    await page.locator('#btn-restart').click();
    await page.locator('#btn-undo').click();
    await expect(page.locator('#turn-pill')).toHaveText('Turn 2');
});

test('the first move of the new game lets go of the old one', async ({ page }) => {
    await playTurn(page);
    await expect(page.locator('#turn-pill')).toHaveText('Turn 2');
    await page.locator('#btn-restart').click();
    await playTurn(page);
    await expect(page.locator('#turn-pill')).toHaveText('Turn 2');
    await page.locator('#btn-undo').click();
    await expect(page.locator('#btn-undo')).toBeDisabled();
});

for (const [name, width, height] of [
    ['phone', 393, 759],
    ['small phone', 360, 640],
    ['landscape', 759, 360],
    ['desktop', 1280, 800],
]) {
    test(`board and placement spots stay inside the panel (${name})`, async ({ page }) => {
        await page.setViewportSize({ width, height });
        const fits = async (selector) => {
            await page.waitForTimeout(500);
            return page.evaluate((sel) => {
                const stage = document.getElementById('board-stage').getBoundingClientRect();
                return [...document.querySelectorAll(sel)].every((el) => {
                    const r = el.getBoundingClientRect();
                    return r.left >= stage.left && r.right <= stage.right && r.top >= stage.top && r.bottom <= stage.bottom;
                });
            }, selector);
        };
        expect(await fits('.disc-base')).toBe(true);
        await page.locator('.token-piece.is-selectable').first().click();
        await page.locator('[data-target-coord]').first().click();
        await page.locator('.disc-piece.is-movable').first().click();
        expect(await fits('.disc-base, .ghost-poly')).toBe(true);
    });
}

test('the view does not move while choosing and placing a disc', async ({ page }) => {
    const view = () => page.locator('#board-camera').evaluate((el) => el.style.transform);
    const start = await view();
    for (const selector of ['.token-piece.is-selectable', '[data-target-coord]', '.disc-piece.is-movable']) {
        await page.locator(selector).first().click();
        expect(await view()).toBe(start);
    }
});

test('the strip behind the status bar does not cover the header', async ({ page }) => {
    const strip = await page.locator('.top-bar-bg').boundingBox();
    const header = await page.locator('.top-bar').boundingBox();
    expect(strip.y + strip.height).toBeLessThanOrEqual(header.y);
});
