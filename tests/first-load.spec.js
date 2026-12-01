// Red-first spec for MUCHANECOM-18 (slow and broken first load). Run with:
//   npx --package=@playwright/test playwright test tests/first-load.spec.js
// No package.json on purpose; see playwright.config.js.
//
// Every context Playwright creates starts with an empty HTTP cache, so each
// test is a cold first visit. "Background" is emulated with an init script
// that makes document.hidden true from the first line of the page and holds
// requestAnimationFrame, as a real background tab does. Playwright keeps its
// pages focused and visible, and starfield.js reads only document.hidden, so
// the init script is the faithful lever (CDP focus emulation would not flip
// document.hidden). "Via /r/" mocks the n8n redirect as a 302 to the landing
// page with ?r=<code>; no real code and no request leaves the machine.
//
// Red before the fix: a hidden load with motion allowed draws nothing, the
// canvas is not redrawn when it is resized while the loop is stopped, and no
// pageshow handler repaints it. The rest of the matrix is a guard: it must be
// green today and stay green.
const { test, expect } = require('@playwright/test');

const CODE = 'abcdefgh'; // matches ^[a-hjkmnp-z2-9]{8}$
const VIEWPORTS = [
    { name: '1280', width: 1280, height: 800 },
    { name: '390', width: 390, height: 844 },
];
const MOTIONS = ['no-preference', 'reduce'];

async function hideAtLoad(page) {
    await page.addInitScript(() => {
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
        // A hidden tab runs no animation frames. Hold them.
        window.requestAnimationFrame = function () { return 0; };
    });
}

async function mockResumeRedirect(page) {
    await page.route(`**/r/${CODE}`, (route) =>
        route.fulfill({ status: 302, headers: { location: `/muchane-cloud?r=${CODE}` } }));
    await page.route('**/r/*/engaged', (route) => route.fulfill({ status: 204, body: '' }));
}

function lit(page) {
    return page.evaluate(() => {
        var c = document.getElementById('starfield');
        var data = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        var n = 0;
        for (var i = 3; i < data.length; i += 4) if (data[i] > 0) n++;
        return n;
    });
}

// Wait for DOMContentLoaded, then give the star field 500 ms to light pixels.
async function expectStarsWithin500(page) {
    await expect.poll(() => lit(page), { timeout: 500, intervals: [50] }).toBeGreaterThan(0);
}

async function expectRendered(page, headingId) {
    expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(10, 10, 10)');
    const heading = page.getByTestId(headingId);
    await expect(heading).toBeVisible();
    const topmost = await heading.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return !!hit && (hit === el || el.contains(hit));
    });
    expect(topmost).toBe(true);
    const overlays = await page.evaluate(() => {
        var vw = window.innerWidth, vh = window.innerHeight, found = 0;
        document.querySelectorAll('body *').forEach((el) => {
            var cs = getComputedStyle(el);
            if (cs.position !== 'fixed' || el.tagName === 'CANVAS') return;
            var bg = cs.backgroundColor.match(/[\d.]+/g) || [];
            var opaque = bg.length >= 3 && (bg.length === 3 || parseFloat(bg[3]) > 0.9);
            var r = el.getBoundingClientRect();
            if (opaque && (r.width * r.height) / (vw * vh) > 0.4 && cs.visibility !== 'hidden' && cs.display !== 'none') found++;
        });
        return found;
    });
    expect(overlays).toBe(0);
}

for (const vp of VIEWPORTS) {
    for (const motion of MOTIONS) {
        test.describe(`first load ${vp.name} ${motion}`, () => {
            test.use({ viewport: { width: vp.width, height: vp.height }, reducedMotion: motion });

            for (const path of ['/', '/muchane-cloud']) {
                const headingId = path === '/' ? 'hero-heading' : 'page-heading';

                test(`cold visit ${path} renders styled, readable, with stars`, async ({ page }) => {
                    await page.goto(path, { waitUntil: 'domcontentloaded' });
                    await expectStarsWithin500(page);
                    await expectRendered(page, headingId);
                });

                test(`background tab ${path} paints stars while still hidden`, async ({ page }) => {
                    await hideAtLoad(page);
                    await page.goto(path, { waitUntil: 'domcontentloaded' });
                    expect(await page.evaluate(() => document.hidden)).toBe(true);
                    await expectStarsWithin500(page);
                    await expectRendered(page, headingId);
                });
            }

            test('via /r/ lands styled, strips ?r=, with stars', async ({ page }) => {
                await mockResumeRedirect(page);
                await page.goto(`/r/${CODE}`, { waitUntil: 'domcontentloaded' });
                await expectStarsWithin500(page);
                await expectRendered(page, 'page-heading');
                expect(await page.evaluate(() => location.search)).toBe('');
                expect(await page.evaluate(() => location.pathname)).toBe('/muchane-cloud');
            });

            test('background tab via /r/ paints stars while still hidden', async ({ page }) => {
                await hideAtLoad(page);
                await mockResumeRedirect(page);
                await page.goto(`/r/${CODE}`, { waitUntil: 'domcontentloaded' });
                expect(await page.evaluate(() => document.hidden)).toBe(true);
                await expectStarsWithin500(page);
                await expectRendered(page, 'page-heading');
                expect(await page.evaluate(() => location.search)).toBe('');
            });
        });
    }
}

test.describe('loop stopped, canvas must still be repainted', () => {
    test('resizing a hidden page repaints the stars', async ({ page }) => {
        await hideAtLoad(page);
        await page.goto('/', { waitUntil: 'domcontentloaded' });
        await expectStarsWithin500(page);
        // Resizing a canvas clears it. With the loop stopped nothing repaints
        // it unless resize() does.
        await page.setViewportSize({ width: 900, height: 700 });
        await expect.poll(() => lit(page), { timeout: 500, intervals: [50] }).toBeGreaterThan(0);
    });

    for (const motion of MOTIONS) {
        test.describe(`pageshow ${motion}`, () => {
            test.use({ reducedMotion: motion });

            test('a persisted pageshow repaints a blanked canvas', async ({ page }) => {
                await page.goto('/');
                await expect.poll(() => lit(page), { timeout: 1000 }).toBeGreaterThan(0);
                // Blank, dispatch and read in one task: the repaint must be
                // synchronous, not a frame later (a running loop would hide a
                // missing handler), because a restored page may show a blank frame.
                const after = await page.evaluate(() => {
                    var c = document.getElementById('starfield');
                    c.width = c.width; // blank the bitmap, as a discarded canvas would be
                    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
                    var data = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
                    var n = 0;
                    for (var i = 3; i < data.length; i += 4) if (data[i] > 0) n++;
                    return n;
                });
                expect(after).toBeGreaterThan(0);
            });
        });
    }
});
