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

// After DOMContentLoaded the star field must light pixels without any visibility
// change. The bug is "never, until visibilitychange", so 1500 ms is a generous
// budget that stays stable when the suite runs many workers in parallel.
async function expectStarsLit(page) {
    await expect.poll(() => lit(page), { timeout: 1500, intervals: [50] }).toBeGreaterThan(0);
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
                    await expectStarsLit(page);
                    await expectRendered(page, headingId);
                });

                test(`background tab ${path} paints stars while still hidden`, async ({ page }) => {
                    await hideAtLoad(page);
                    await page.goto(path, { waitUntil: 'domcontentloaded' });
                    expect(await page.evaluate(() => document.hidden)).toBe(true);
                    await expectStarsLit(page);
                    await expectRendered(page, headingId);
                });
            }

            test('via /r/ lands styled, strips ?r=, with stars', async ({ page }) => {
                await mockResumeRedirect(page);
                await page.goto(`/r/${CODE}`, { waitUntil: 'domcontentloaded' });
                await expectStarsLit(page);
                await expectRendered(page, 'page-heading');
                expect(await page.evaluate(() => location.search)).toBe('');
                expect(await page.evaluate(() => location.pathname)).toBe('/muchane-cloud');
            });

            test('background tab via /r/ paints stars while still hidden', async ({ page }) => {
                await hideAtLoad(page);
                await mockResumeRedirect(page);
                await page.goto(`/r/${CODE}`, { waitUntil: 'domcontentloaded' });
                expect(await page.evaluate(() => document.hidden)).toBe(true);
                await expectStarsLit(page);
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
        await expectStarsLit(page);
        // Resizing a canvas clears it. With the loop stopped nothing repaints
        // it unless resize() does.
        await page.setViewportSize({ width: 900, height: 700 });
        await expect.poll(() => lit(page), { timeout: 1500, intervals: [50] }).toBeGreaterThan(0);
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

// ---- cache-busting guard (scripts/check-cache-token.mjs) ----
// The first test runs the guard on the real tree. The rest run it on a copy
// with one deliberate mistake each, so the guard cannot pass vacuously. Copies
// live under .tmp/ (gitignored, inside the repo).
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const REPO = path.resolve(__dirname, '..');
// The token currently recorded in the manifest, so these tests survive bumps.
const TOKEN = JSON.parse(fs.readFileSync(path.join(REPO, 'scripts', 'cache-manifest.json'), 'utf8')).token;
const NEXT = String(Number(TOKEN) + 1);

function runGuard(root, args = []) {
    const r = spawnSync(process.execPath, [path.join(root, 'scripts', 'check-cache-token.mjs'), ...args], { encoding: 'utf8' });
    return { code: r.status, out: (r.stdout || '') + (r.stderr || '') };
}

const tmpRoots = [];
function tmpRoot(prefix) {
    // .tmp/ is gitignored, so it does not exist on a fresh clone.
    fs.mkdirSync(path.join(REPO, '.tmp'), { recursive: true });
    const root = fs.mkdtempSync(path.join(REPO, '.tmp', prefix));
    tmpRoots.push(root);
    return root;
}
test.afterAll(() => {
    for (const r of tmpRoots) fs.rmSync(r, { recursive: true, force: true });
});

function copyTree() {
    const root = tmpRoot('guard-');
    fs.cpSync(path.join(REPO, 'public'), path.join(root, 'public'), { recursive: true });
    fs.mkdirSync(path.join(root, 'scripts'));
    for (const f of ['check-cache-token.mjs', 'cache-manifest.json']) {
        fs.copyFileSync(path.join(REPO, 'scripts', f), path.join(root, 'scripts', f));
    }
    return root;
}

function allFiles(dir, ext) {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
        d.isDirectory() ? allFiles(path.join(dir, d.name), ext) : d.name.endsWith(ext) ? [path.join(dir, d.name)] : []);
}

test.describe('cache guard', () => {
    test('the real tree passes: one token, nothing changed without a bump', () => {
        const r = runGuard(REPO);
        expect(r.out).toContain('Cache guard OK');
        expect(r.code).toBe(0);
    });

    test('fails when one page references a different token', () => {
        const root = copyTree();
        const f = path.join(root, 'public', 'education', 'index.html');
        fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(`/style.css?v=${TOKEN}`, `/style.css?v=${NEXT}`));
        const r = runGuard(root);
        expect(r.code).toBe(1);
        expect(r.out).toMatch(/more than one \?v= token/);
    });

    test('fails when a local asset has no token', () => {
        const root = copyTree();
        const f = path.join(root, 'public', 'education', 'index.html');
        fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/\/starfield\.js\?v=\w+/, '/starfield.js'));
        const r = runGuard(root);
        expect(r.code).toBe(1);
        expect(r.out).toMatch(/without \?v=/);
    });

    test('fails on an unversioned stylesheet even when href comes before rel', () => {
        const root = copyTree();
        const f = path.join(root, 'public', 'education', 'index.html');
        fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/<link rel="stylesheet" href="\/style\.css\?v=[\w.-]+">/, '<link href="/style.css" rel="stylesheet">'));
        const r = runGuard(root);
        expect(r.code).toBe(1);
        expect(r.out).toMatch(/local asset without \?v=: \/style\.css/);
    });

    test('refuses --record with a token that is not newer', () => {
        const root = copyTree();
        fs.appendFileSync(path.join(root, 'public', 'style.css'), '\n/* edit */\n');
        for (const f of [...allFiles(path.join(root, 'public'), '.html'), path.join(root, 'public', 'app.js')]) {
            fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(new RegExp('\\?v=' + TOKEN, 'g'), '?v=1'));
        }
        const r = runGuard(root, ['--record']);
        expect(r.code).toBe(1);
        expect(r.out).toMatch(/not newer than the recorded/);
    });

    test('a changed favicon is treated as an unversioned in-place change', () => {
        const root = copyTree();
        fs.appendFileSync(path.join(root, 'public', 'favicon.svg'), '<!-- x -->');
        const r = runGuard(root);
        expect(r.code).toBe(1);
        expect(r.out).toMatch(/favicon\.svg changed in place/);
    });

    test('fails when a versioned asset changes and the token does not', () => {
        const root = copyTree();
        fs.appendFileSync(path.join(root, 'public', 'style.css'), '\n/* edit */\n');
        const r = runGuard(root);
        expect(r.code).toBe(1);
        expect(r.out).toMatch(/style\.css changed but the token is still/);
    });

    test('refuses --record when an asset changed at the same token', () => {
        const root = copyTree();
        fs.appendFileSync(path.join(root, 'public', 'style.css'), '\n/* edit */\n');
        const r = runGuard(root, ['--record']);
        expect(r.code).toBe(1);
        expect(r.out).toMatch(/Refusing to record/);
    });

    test('fails when a media file changes in place', () => {
        const root = copyTree();
        const media = allFiles(path.join(root, 'public', 'media'), '')[0];
        fs.appendFileSync(media, 'x');
        const r = runGuard(root);
        expect(r.code).toBe(1);
        expect(r.out).toMatch(/changed in place/);
    });

    test('a bump everywhere needs --record, then passes', () => {
        const root = copyTree();
        fs.appendFileSync(path.join(root, 'public', 'style.css'), '\n/* edit */\n');
        for (const f of [...allFiles(path.join(root, 'public'), '.html'), path.join(root, 'public', 'app.js')]) {
            fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(new RegExp('\\?v=' + TOKEN, 'g'), '?v=' + NEXT));
        }
        const stale = runGuard(root);
        expect(stale.code).toBe(1);
        expect(stale.out).toContain(`manifest records ?v=${TOKEN}`);
        expect(runGuard(root, ['--record']).code).toBe(0);
        const ok = runGuard(root);
        expect(ok.out).toContain(`Cache guard OK: ?v=${NEXT}`);
        expect(ok.code).toBe(0);
    });
});

// ---- tab left open across a deploy ----
// An old tab runs the old app.js. When it zoom-navigates it fetches the page
// HTML, which is new once the origin sends Cache-Control: no-cache for HTML
// (pending on the VPS; see DECISIONS.md). If that HTML carries a newer
// ?v= token, injecting it under the old renderer is the Oct 1 failure class,
// so app.js must fall back to a real navigation, which loads the new assets.
test('a zoom navigation to HTML with a newer token does a full page load', async ({ page }) => {
    await page.route('**/education', async (route) => {
        const res = await route.fetch();
        const body = (await res.text()).replace(new RegExp('\\?v=' + TOKEN, 'g'), '?v=' + NEXT);
        await route.fulfill({ response: res, body });
    });
    await page.goto('/');
    await page.evaluate(() => { window.__alive = 1; });
    await page.getByTestId('node-education').click();
    await page.waitForURL('**/education');
    await page.waitForLoadState('load');
    await page.waitForTimeout(1200);
    expect(await page.evaluate(() => window.__alive)).toBeUndefined();
});

test('a zoom navigation to HTML with the same token stays in-page', async ({ page }) => {
    await page.goto('/');
    await page.evaluate(() => { window.__alive = 1; });
    await page.getByTestId('node-education').click();
    await page.waitForURL('**/education');
    await page.waitForTimeout(1200);
    expect(await page.evaluate(() => window.__alive)).toBe(1);
});

// ---- changelog slug vs reserved ids ----
test('the changelog validator rejects a slug equal to an id a page already uses', () => {
    const root = tmpRoot('vc-');
    fs.cpSync(path.join(REPO, 'public'), path.join(root, 'public'), { recursive: true });
    fs.mkdirSync(path.join(root, 'scripts'));
    fs.copyFileSync(path.join(REPO, 'scripts', 'validate-changelog.mjs'), path.join(root, 'scripts', 'validate-changelog.mjs'));
    const json = path.join(root, 'public', 'muchane-cloud', 'changelog.json');
    fs.writeFileSync(json, fs.readFileSync(json, 'utf8').replace(/comet-tail/g, 'cursor-trail'));
    const r = spawnSync(process.execPath, [path.join(root, 'scripts', 'validate-changelog.mjs')], { encoding: 'utf8' });
    fs.rmSync(root, { recursive: true, force: true });
    expect(r.status).toBe(1);
    expect(r.stdout + r.stderr).toMatch(/collides with an id already used/);
    expect(spawnSync(process.execPath, [path.join(REPO, 'scripts', 'validate-changelog.mjs')], { encoding: 'utf8' }).status).toBe(0);
});

test('Back to a #hash URL after a deploy reloads instead of only scrolling', async ({ page }) => {
    await page.route('**/education', async (route) => {
        const res = await route.fetch();
        const body = (await res.text()).replace(new RegExp('\\?v=' + TOKEN, 'g'), '?v=' + NEXT);
        await route.fulfill({ response: res, body });
    });
    await page.goto('/');
    // History: /education#frag, then /. Going back lands on a hashed URL the
    // browser has already committed, so a plain location.href = same-url only scrolls.
    await page.evaluate(() => {
        history.pushState({ via: 'load', depth: 1 }, '', '/education#frag');
        history.pushState({ via: 'load', depth: 0 }, '', '/');
        window.__alive = 1;
    });
    await page.goBack({ waitUntil: 'commit' });
    await page.waitForLoadState('load');
    await page.waitForTimeout(1200);
    expect(await page.evaluate(() => location.pathname + location.hash)).toBe('/education#frag');
    expect(await page.evaluate(() => window.__alive)).toBeUndefined();
});
