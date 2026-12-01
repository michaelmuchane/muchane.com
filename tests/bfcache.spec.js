// MUCHANECOM-18: the star field must be lit after a back/forward-cache return.
// Own file because Playwright launches Chrome with --disable-back-forward-cache;
// ignoreDefaultArgs below is the only way to let a real bfcache restore happen.
// Run with: npx --package=@playwright/test playwright test tests/bfcache.spec.js
const { test, expect } = require('@playwright/test');

test.use({ launchOptions: { ignoreDefaultArgs: ['--disable-back-forward-cache'] } });

function lit(page) {
    return page.evaluate(() => {
        var c = document.getElementById('starfield');
        var data = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        var n = 0;
        for (var i = 3; i < data.length; i += 4) if (data[i] > 0) n++;
        return n;
    });
}

for (const motion of ['no-preference', 'reduce']) {
    test.describe(`bfcache ${motion}`, () => {
        test.use({ reducedMotion: motion });

        test('back navigation restores from bfcache with a lit star field', async ({ page, context }) => {
            const cdp = await context.newCDPSession(page);
            await cdp.send('Page.enable');
            const notRestored = [];
            cdp.on('Page.backForwardCacheNotUsed', (e) => notRestored.push(...(e.notRestoredExplanations || []).map((x) => x.reason)));

            await page.addInitScript(() => {
                window.__pageshows = [];
                window.addEventListener('pageshow', (e) => window.__pageshows.push(e.persisted));
            });
            await page.goto('/muchane-cloud');
            await expect.poll(() => lit(page), { timeout: 2000 }).toBeGreaterThan(0);
            await page.goto('/education');
            // A bfcache restore fires no DOMContentLoaded or load, so wait for
            // the commit and then for pageshow itself.
            await page.goBack({ waitUntil: 'commit' });
            await expect.poll(() => page.evaluate(() => (window.__pageshows || []).length), { timeout: 5000 }).toBeGreaterThan(0);

            // If the page was not restored from bfcache this test proves nothing,
            // so it fails and says why instead of passing vacuously.
            const shows = await page.evaluate(() => window.__pageshows);
            expect(shows[shows.length - 1], `bfcache not used: ${notRestored.join(', ') || 'no reason reported'}`).toBe(true);
            await expect.poll(() => lit(page), { timeout: 1000 }).toBeGreaterThan(0);
            expect(await page.evaluate(() => location.pathname)).toBe('/muchane-cloud');
        });
    });
}
