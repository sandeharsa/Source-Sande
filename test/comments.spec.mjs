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
    contrast,
    loadComments,
    paintedColorAt,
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

    // Every element comments-ui renders is transparent — the only opaque thing
    // in the frame is the signup button — so the box is filled by the iframe's
    // canvas, which the browser paints from the *embedded* document's
    // color-scheme. A srcdoc frame starts at `normal` and does not inherit the
    // embedder's, so left alone the canvas is white and the widget's white text
    // lands on it invisibly. Nothing but the painted pixel can catch this:
    // asserting on the embedder's computed color-scheme reads `dark` and proves
    // nothing, which is how the slab shipped in the first place.
    for (const scheme of ['light', 'dark']) {
        test(`the frame canvas matches the page in ${scheme} mode`, async ({page}) => {
            await useScheme(page, scheme);
            await page.goto(await anyPostPath(page));
            await loadComments(page, expect);
            await page.waitForTimeout(500);

            const frame = page.locator(COMMENTS_FRAME);
            await frame.scrollIntoViewIfNeeded();
            const box = await frame.boundingBox();
            const pageColor = await page.evaluate(
                () => getComputedStyle(document.body).backgroundColor
            );

            // Two points well clear of the heading, button and sign-in row.
            for (const [dx, dy] of [
                [8, 8],
                [8, Math.round(box.height / 2)],
            ]) {
                const painted = await paintedColorAt(page, box.x + dx, box.y + dy);
                expect(painted, `frame canvas at +${dx},+${dy} should match the page`).toBe(
                    pageColor
                );
            }
        });
    }

    // comments-ui paints its "Sign in" link with the site accent, inline. A
    // near-black accent is exactly the case --color-accent-fg exists for in the
    // stylesheet (§6.1) — on the dark palette it disappears into the page.
    test('the sign-in link stays legible on the dark palette', async ({page}) => {
        await useScheme(page, 'dark');
        await page.goto(await anyPostPath(page));
        await loadComments(page, expect);

        const link = page.frameLocator(COMMENTS_FRAME).getByRole('button', {name: 'Sign in'});
        await expect(link).toBeVisible();

        const color = await link.evaluate((el) => getComputedStyle(el).color);
        const background = await page.evaluate(
            () => getComputedStyle(document.body).backgroundColor
        );
        expect(contrast(color, background), `${color} on ${background}`).toBeGreaterThanOrEqual(4.5);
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
