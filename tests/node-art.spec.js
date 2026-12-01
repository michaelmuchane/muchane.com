// MUCHANECOM-8: watermark art on the four L0 constellation cards.
// Table-driven (NODES / BASELINE) so it ports to a future specs/ runner.
const { test, expect } = require('@playwright/test');
const crypto = require('crypto');

const NODES = [
    { slug: 'daas-platform', art: 'node-art-daas-platform', kind: 'svg' },
    { slug: 'muchane-cloud', art: 'node-art-muchane-cloud', kind: 'svg' },
    { slug: 'workday', art: 'node-art-workday', kind: 'img', src: '/media/brand/workday-dub.png' },
    { slug: 'education', art: 'node-art-education', kind: 'img2' },
];

// Card boxes measured before any edit (.tmp/node-card-baseline.json).
const BASELINE = {
    1280: { 'node-daas-platform': [196.17, 96.64, 87.96, 54.71], 'node-muchane-cloud': [208.48, 96.64, 670.6, 187.29], 'node-workday': [143.13, 96.64, 252.27, 442.13], 'node-education': [203.19, 96.64, 973.55, 545.18] },
    1440: { 'node-daas-platform': [196.17, 96.64, 111.23, 67.59], 'node-muchane-cloud': [208.48, 96.64, 767.46, 216.74], 'node-workday': [143.13, 96.64, 292.75, 503.45], 'node-education': [203.19, 96.64, 1107.94, 619.37] },
    1920: { 'node-daas-platform': [196.17, 96.64, 154.71, 91.66], 'node-muchane-cloud': [208.48, 96.64, 948.55, 271.8], 'node-workday': [143.13, 96.64, 368.44, 618.07], 'node-education': [203.19, 96.64, 1359.2, 758.07] },
    390: { 'node-daas-platform': [294, 125.69, 56, 23.5], 'node-muchane-cloud': [294, 125.69, 56, 171.19], 'node-workday': [294, 125.69, 56, 318.88], 'node-education': [294, 125.69, 56, 466.56] },
};

const HASHES = {
    '/media/brand/workday-dub.png': '6681aeff974c55af480f965a8cf036f5891ecad674a16e2747798aae1198bca6',
    '/media/brand/wfu-demon-deacon.png': 'a38c5b26f603acd2660f9fcff0dcf9a5d247584e56a3b64cf3cdafb5777192e9',
    '/media/brand/bu-rhett.svg': '56c10032bfac24d149adfc697a8da68e23852bffab418aec439245210251d4ca',
};

async function open(page) {
    await page.goto('/');
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(600);
}
const opacity = (loc) => loc.evaluate((e) => parseFloat(getComputedStyle(e).opacity));

test.describe('node art: structure', () => {
    test.beforeEach(async ({ page }) => { await page.setViewportSize({ width: 1440, height: 900 }); await open(page); });

    for (const n of NODES) {
        test(`${n.slug}: one art layer, first child of .node__inner, decorative`, async ({ page }) => {
            const art = page.getByTestId(n.art);
            await expect(art).toHaveCount(1);
            const info = await art.evaluate((e) => ({
                first: e.parentElement.firstElementChild === e,
                inInner: e.parentElement.classList.contains('node__inner'),
                aria: e.getAttribute('aria-hidden'),
                pe: getComputedStyle(e).pointerEvents,
                pos: getComputedStyle(e).position,
            }));
            expect(info).toEqual({ first: true, inInner: true, aria: 'true', pe: 'none', pos: 'absolute' });
        });
    }

    test('glyphs are inline svg in the accent colour', async ({ page }) => {
        for (const id of ['node-art-daas-platform', 'node-art-muchane-cloud']) {
            const svg = page.getByTestId(id).locator('svg');
            await expect(svg).toHaveCount(1);
            expect(await svg.evaluate((e) => getComputedStyle(e).color)).toBe('rgb(176, 127, 255)');
        }
    });

    test('logos are unmodified imgs: decorative, loaded, no filter or flip', async ({ page }) => {
        const wanted = [
            ['node-art-workday', '/media/brand/workday-dub.png'],
            ['node-art-education', '/media/brand/wfu-demon-deacon.png'],
            ['node-art-education', '/media/brand/bu-rhett.svg'],
        ];
        for (const [id, src] of wanted) {
            const img = page.getByTestId(id).locator(`img[src="${src}"]`);
            await expect(img).toHaveCount(1);
            const i = await img.evaluate((e) => {
                const cs = getComputedStyle(e);
                const r = e.getBoundingClientRect();
                return { alt: e.getAttribute('alt'), aria: e.getAttribute('aria-hidden'), ok: e.complete && e.naturalWidth > 0, filter: cs.filter, transform: cs.transform, ratioErr: Math.abs(r.width / r.height - e.naturalWidth / e.naturalHeight) / (e.naturalWidth / e.naturalHeight) };
            });
            expect(i.alt).toBe('');
            expect(i.aria).toBe('true');
            expect(i.ok).toBe(true);
            expect(i.filter).toBe('none');
            expect(i.transform).not.toMatch(/matrix\(-/);
            expect(i.ratioErr).toBeLessThan(0.01);
        }
    });

    test('education duel: Deacon left of Rhett', async ({ page }) => {
        const l = await page.locator('[data-testid="node-art-education"] img[src$="wfu-demon-deacon.png"]').boundingBox();
        const r = await page.locator('[data-testid="node-art-education"] img[src$="bu-rhett.svg"]').boundingBox();
        expect(l.x).toBeLessThan(r.x);
    });

    test('art never exceeds its card and the card clips it', async ({ page }) => {
        for (const n of NODES) {
            const r = await page.getByTestId(`node-${n.slug}`).evaluate((card) => {
                const inner = card.querySelector('.node__inner');
                const cs = getComputedStyle(inner);
                const marks = [...card.querySelectorAll('.node__art > *')].map((m) => m.getBoundingClientRect().height);
                const title = getComputedStyle(card.querySelector('.node__title')).position;
                return { overflow: cs.overflow, pos: cs.position, maxH: Math.max(...marks), cardH: card.getBoundingClientRect().height, title, sw: document.documentElement.scrollWidth, iw: innerWidth };
            });
            expect(r.overflow).toBe('hidden');
            expect(r.pos).toBe('relative');
            expect(r.title).toBe('relative');
            expect(r.maxH).toBeLessThanOrEqual(r.cardH);
            expect(r.sw).toBe(r.iw);
        }
    });
});

test.describe('node art: opacity states', () => {
    test.beforeEach(async ({ page }) => { await page.setViewportSize({ width: 1440, height: 900 }); await open(page); });

    test('variables resolve on :root', async ({ page }) => {
        const v = await page.evaluate(() => { const s = getComputedStyle(document.documentElement); return [s.getPropertyValue('--node-art-opacity').trim(), s.getPropertyValue('--node-art-opacity-hover').trim()]; });
        expect(v).toEqual(['0.24', '0.5']);
    });

    for (const n of NODES) {
        test(`${n.slug}: 0.24 at rest, 0.5 on hover, focus-visible and flagged`, async ({ page }) => {
            const art = page.getByTestId(n.art);
            const card = page.getByTestId(`node-${n.slug}`);
            await page.mouse.move(0, 0);
            expect(await opacity(art)).toBeCloseTo(0.24, 2);
            await card.hover();
            await expect.poll(() => opacity(art)).toBeCloseTo(0.5, 2);
            await page.mouse.move(0, 0);
            await expect.poll(() => opacity(art)).toBeCloseTo(0.24, 2);
            await card.focus();
            await page.keyboard.press('Shift+Tab');
            await page.keyboard.press('Tab');
            await expect.poll(() => opacity(art)).toBeCloseTo(0.5, 2);
            await card.evaluate((e) => e.blur());
            await expect.poll(() => opacity(art)).toBeCloseTo(0.24, 2);
            await card.evaluate((e) => e.classList.add('node--flagged'));
            await expect.poll(() => opacity(art)).toBeCloseTo(0.5, 2);
        });
    }

    test('art transition matches the border transition (0.2s)', async ({ page }) => {
        const d = await page.getByTestId('node-art-workday').evaluate((e) => getComputedStyle(e).transitionDuration);
        expect(d).toBe('0.2s');
    });
});

test.describe('node art: reduced motion', () => {
    test.use({ reducedMotion: 'reduce', viewport: { width: 1440, height: 900 } });
    test('no transition on the art', async ({ page }) => {
        await open(page);
        const art = page.getByTestId('node-art-workday');
        expect(await art.evaluate((e) => getComputedStyle(e).transitionDuration)).toBe('0s');
        await page.getByTestId('node-workday').hover();
        expect(await opacity(art)).toBeCloseTo(0.5, 2);
    });
});

test.describe('node art: guards', () => {
    for (const w of [1280, 1440, 1920, 390]) {
        test(`card boxes equal the baseline at ${w}`, async ({ page }) => {
            await page.setViewportSize({ width: w, height: w === 390 ? 844 : w === 1920 ? 1080 : w === 1440 ? 900 : 800 });
            await open(page);
            const got = await page.evaluate(() => {
                const c = document.querySelector('.constellation').getBoundingClientRect();
                const o = {};
                document.querySelectorAll('.constellation-wrap .node__card').forEach((el) => { const b = el.getBoundingClientRect(); o[el.dataset.testid] = [b.width, b.height, b.left - c.left, b.top - c.top]; });
                return o;
            });
            for (const [id, exp] of Object.entries(BASELINE[w])) {
                exp.forEach((v, i) => expect(Math.abs(got[id][i] - v), `${id}[${i}] at ${w}`).toBeLessThan(0.1));
            }
        });
    }

    test('brand files are byte-identical to the supplied originals', async ({ request }) => {
        for (const [p, h] of Object.entries(HASHES)) {
            const res = await request.get(p);
            expect(res.ok()).toBe(true);
            expect(crypto.createHash('sha256').update(await res.body()).digest('hex')).toBe(h);
        }
    });

    test('narrow spine pseudo-elements keep their geometry', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await open(page);
        const g = await page.locator('.constellation-wrap .node').first().evaluate((n) => {
            const f = (p) => { const s = getComputedStyle(n, p); return [s.left, s.top, s.width, s.height]; };
            return { b: f('::before'), a: f('::after') };
        });
        expect(g.b).toEqual(['25px', '16px', '13px', '13px']);
        expect(g.a).toEqual(['38px', '22px', '18px', '1px']);
    });

    test('/workday sub-constellation has no art and no clipping', async ({ page }) => {
        await page.goto('/workday');
        expect(await page.locator('.node__art').count()).toBe(0);
        expect(await page.locator('.constellation--sub .node__inner').first().evaluate((e) => getComputedStyle(e).overflow)).toBe('visible');
    });

    test('clicking an art-bearing card still navigates', async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        await open(page);
        await page.getByTestId('node-education').click();
        await expect(page).toHaveURL(/\/education/);
    });
});

test.describe('node art: narrow layout', () => {
    test.use({ viewport: { width: 390, height: 844 } });
    test('art present on all four timeline cards and the foot row stays above it', async ({ page }) => {
        await open(page);
        for (const n of NODES) await expect(page.getByTestId(n.art)).toHaveCount(1);
        expect(await page.getByTestId('node-foot-workday').evaluate((e) => getComputedStyle(e).position)).toBe('relative');
    });

    test('art does not touch the spine gutter', async ({ page }) => {
        await open(page);
        await page.evaluate(() => { const s = document.getElementById('starfield'); if (s) s.style.visibility = 'hidden'; });
        for (const n of NODES) {
            const node = page.locator(`.constellation-wrap .node:has([data-testid="node-${n.slug}"])`);
            await node.scrollIntoViewIfNeeded();
            const box = await node.boundingBox();
            const sy = await page.evaluate(() => scrollY);
            const clip = { x: Math.max(0, box.x), y: box.y + sy, width: 56, height: box.height };
            const withArt = await page.screenshot({ clip, fullPage: true });
            const style = await page.addStyleTag({ content: '.node__art{display:none !important}' });
            const without = await page.screenshot({ clip, fullPage: true });
            await style.evaluate((e) => e.remove());
            expect(withArt.equals(without), `${n.slug} gutter`).toBe(true);
        }
    });
});
