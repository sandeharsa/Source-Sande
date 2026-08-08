// Ghost's comments-ui renders into an iframe the theme cannot style. It picks
// light or dark for itself, once, from the computed `color` of the element it
// mounts into (.gh-comments) — and re-runs that only for a MutationObserver on
// that element's own `class`/`style`. The theme's toggle writes its class to
// <html>, so keeping the two in step is the theme's job, not Ghost's.
//
// See assets/js/color-scheme.js and README §11.
import {expect, test} from '@playwright/test';

import {
    COMMENTS_FRAME,
    anyPostPath,
    clickSchemeToggle,
    loadComments,
    useScheme,
} from './helpers.mjs';

/** comments-ui marks its own root `dark`; that class is the whole contract. */
function commentsRoot(page) {
    return page.frameLocator(COMMENTS_FRAME).locator('section.ghost-display');
}

async function commentsAreDark(page) {
    return commentsRoot(page).evaluate((el) => el.classList.contains('dark'));
}

/** What a visitor actually reads — the widget's own heading. */
async function headingColor(page) {
    return commentsRoot(page).evaluate((el) => {
        const heading = el.querySelector('h1, h2, h3');
        return heading && getComputedStyle(heading).color;
    });
}

test.describe('comments colour scheme', () => {
    for (const scheme of ['light', 'dark']) {
        test(`follows the page on first paint in ${scheme} mode`, async ({page}) => {
            await useScheme(page, scheme);
            await page.goto(await anyPostPath(page));

            // Assert on the fully rendered widget, not the spinner: the class
            // is set before the content loads, so the loading state alone
            // would not catch the widget rendering in the wrong palette.
            await loadComments(page, expect);
            expect(await commentsAreDark(page)).toBe(scheme === 'dark');

            const heading = await headingColor(page);
            expect(heading, 'the widget heading should match the page palette').toBe(
                scheme === 'dark' ? 'rgb(255, 255, 255)' : 'rgb(23, 23, 23)'
            );
        });
    }

    // The regression: the scheme toggle repainted the page but left the
    // comments box in the mode the page had loaded in — a white slab at the
    // end of every post once the visitor switched to dark.
    for (const [from, to] of [
        ['light', 'dark'],
        ['dark', 'light'],
    ]) {
        test(`follows the toggle from ${from} to ${to} without a reload`, async ({page}) => {
            await useScheme(page, from);
            await page.goto(await anyPostPath(page));

            await loadComments(page, expect);
            expect(await commentsAreDark(page)).toBe(from === 'dark');

            await clickSchemeToggle(page);

            await expect
                .poll(() => commentsAreDark(page), {message: `comments should be ${to}`})
                .toBe(to === 'dark');
            expect(await headingColor(page)).toBe(
                to === 'dark' ? 'rgb(255, 255, 255)' : 'rgb(23, 23, 23)'
            );
        });
    }

    // comments-ui leaves its iframe document transparent, so the canvas behind
    // it is painted by the browser from the *embedder's* used color-scheme. Let
    // that resolve light and the box is a white slab however the widget itself
    // has decided to render.
    test('the iframe canvas inherits the dark color-scheme', async ({page}) => {
        await useScheme(page, 'dark');
        await page.goto(await anyPostPath(page));

        await expect(page.locator(COMMENTS_FRAME)).toBeAttached();
        const scheme = await page
            .locator(COMMENTS_FRAME)
            .evaluate((el) => getComputedStyle(el).colorScheme);
        expect(scheme).toBe('dark');
    });

    test('the toggle marks the comments container so comments-ui re-reads it', async ({page}) => {
        await useScheme(page, 'light');
        await page.goto(await anyPostPath(page));

        const box = page.locator('.gh-comments');
        await expect(box).not.toHaveClass(/is-dark-mode/);

        await clickSchemeToggle(page);

        // Both halves of the contract: the observed attribute changed, and the
        // colour it will re-read has flipped to the light-text palette.
        await expect(box).toHaveClass(/is-dark-mode/);
        const color = await box.evaluate((el) => getComputedStyle(el).color);
        expect(color).toBe('rgb(255, 255, 255)');
    });
});
