// Guards for the light/dark work. Everything here is a rule that has broken at
// least once: an accent that vanishes on the dark palette, native controls left
// painting themselves light, a focus ring removed with a blanket `outline:
// none`. See README §6 and §11.
import {expect, test} from '@playwright/test';

import {
    clickSchemeToggle,
    contrast,
    contrastAgainstPage,
    isDark,
    postWithContentLink,
    useScheme,
} from './helpers.mjs';

test.describe('the toggle', () => {
    test('dark is applied before first paint, not after load', async ({page}) => {
        await useScheme(page, 'dark');
        // `commit` resolves on the navigation response, before scripts at the
        // end of body have run — if the class were set by main.js instead of
        // the inline script in default.hbs, the page would flash light here.
        await page.goto('/', {waitUntil: 'commit'});
        await expect(page.locator('html')).toHaveClass(/is-dark-mode/);
    });

    test('a click flips the scheme and persists the choice', async ({page}) => {
        await useScheme(page, 'light');
        await page.goto('/');
        expect(await isDark(page)).toBe(false);

        await clickSchemeToggle(page);
        expect(await isDark(page)).toBe(true);
        expect(await page.evaluate(() => localStorage.getItem('color-scheme'))).toBe('dark');

        await page.reload();
        expect(await isDark(page)).toBe(true);
    });

    test('exposes its state to assistive technology', async ({page}) => {
        await useScheme(page, 'light');
        await page.goto('/');

        const toggle = page.locator('.gh-color-scheme-toggle').first();
        await expect(toggle).toHaveAttribute('aria-pressed', 'false');
        await clickSchemeToggle(page);
        await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    });
});

test.describe('dark palette', () => {
    test('declares color-scheme so the browser paints native UI dark', async ({page}) => {
        await useScheme(page, 'dark');
        await page.goto('/');
        const scheme = await page.locator('html').evaluate((el) => getComputedStyle(el).colorScheme);
        expect(scheme).toBe('dark');
    });

    test('body text stays legible in both schemes', async ({page}) => {
        for (const scheme of ['light', 'dark']) {
            await useScheme(page, scheme);
            await page.goto('/');
            const {ratio, color, background} = await contrastAgainstPage(page, 'body');
            expect(ratio, `${scheme}: ${color} on ${background}`).toBeGreaterThanOrEqual(4.5);
        }
    });

    // The accent colour is picked against a light background, so a near-black
    // accent is the one colour that can disappear on the dark palette. Anything
    // painting it straight onto the page background goes through
    // --color-accent-fg instead; these are the reachable cases.
    for (const [name, selector, minimum] of [
        ['content links', '.gh-content a', 4.5],
        ['the article tag', '.gh-article-tag', 3],
    ]) {
        test(`${name} stay visible on the dark page background`, async ({page}) => {
            await useScheme(page, 'dark');
            await page.goto(await postWithContentLink(page));

            const target = page.locator(selector).first();
            await expect(target).toBeAttached();
            const {ratio, color, background} = await contrastAgainstPage(page, selector);
            expect(ratio, `${color} on ${background}`).toBeGreaterThanOrEqual(minimum);
        });
    }

    test('an accent callout keeps an edge against the dark page', async ({page}) => {
        await useScheme(page, 'dark');
        await page.goto('/');
        const declared = await page.evaluate(() => {
            const probe = document.createElement('div');
            probe.className = 'kg-callout-card-accent';
            document.body.append(probe);
            const shadow = getComputedStyle(probe).boxShadow;
            probe.remove();
            return shadow;
        });
        expect(declared, 'a near-black accent card loses its edge without a hairline').not.toBe(
            'none'
        );
    });
});

test.describe('keyboard focus', () => {
    // A blanket `outline: none` on .gh-icon-button once left the search toggle
    // and the burger — the only way into search and the mobile menu — with no
    // visible focus at all.
    test('the search toggle takes a visible ring', async ({page}) => {
        await useScheme(page, 'dark');
        await page.goto('/');

        const button = page.locator('.gh-icon-button').first();
        await button.focus();
        const {outline, background} = await button.evaluate((el) => ({
            outline: getComputedStyle(el).outlineColor,
            background: getComputedStyle(document.body).backgroundColor,
        }));
        const width = await button.evaluate((el) => getComputedStyle(el).outlineWidth);

        expect(parseFloat(width)).toBeGreaterThan(0);
        expect(contrast(outline, background)).toBeGreaterThanOrEqual(3);
    });
});
