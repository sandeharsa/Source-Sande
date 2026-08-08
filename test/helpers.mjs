// Shared helpers for the browser tests. See README §11.

/**
 * The theme's dark mode is a class on <html>, written before first paint from
 * localStorage by the inline script in default.hbs — not a media query. Seeding
 * storage before the document loads is therefore the only way to open a page
 * already in a scheme; setting it afterwards would exercise the toggle instead.
 *
 * Playwright re-runs init scripts on every navigation, so the seed is one-shot:
 * a test that toggles and then reloads has to see its own choice come back, not
 * the starting scheme written over it again.
 */
export async function useScheme(page, scheme) {
    await page.addInitScript((value) => {
        try {
            if (window.localStorage.getItem('color-scheme-seeded')) return;
            window.localStorage.setItem('color-scheme-seeded', '1');
            window.localStorage.setItem('color-scheme', value);
        } catch {
            /* storage can be blocked; the class just falls back to light */
        }
    }, scheme);
    await page.emulateMedia({colorScheme: scheme});
}

/** Toggle the scheme the way a visitor does — the header button, no reload. */
export async function clickSchemeToggle(page) {
    await page.locator('.gh-color-scheme-toggle').first().click();
}

export async function isDark(page) {
    return page.locator('html').evaluate((el) => el.classList.contains('is-dark-mode'));
}

async function postPaths(page) {
    const xml = await (await page.request.get('/sitemap-posts.xml')).text();
    const paths = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]).pathname);
    if (!paths.length) throw new Error('No posts in the local mirror — run `pnpm local`.');
    return paths;
}

/** Path of any published post. */
export async function anyPostPath(page) {
    return (await postPaths(page))[0];
}

/**
 * Path of a post that actually exercises the accent-coloured content styles.
 * Discovered rather than hardcoded: the mirror is reseeded from production, so
 * a pinned slug would rot the first time that post is unpublished or renamed.
 */
export async function postWithContentLink(page) {
    for (const path of await postPaths(page)) {
        const html = await (await page.request.get(path)).text();
        const content = html.match(/<section class="gh-content[\s\S]*?<\/section>/);
        if (content && /<a /.test(content[0])) return path;
    }
    throw new Error('No post in the mirror has a link in its content.');
}

/**
 * comments-ui mounts lazily, when its container scrolls into view, and sits on
 * a spinner until then. A test that asserts without scrolling is only ever
 * looking at the loading state — which carries the colour-scheme class but not
 * the rendered widget, so a bug in what a visitor actually reads would pass.
 */
export async function loadComments(page, expect) {
    await page.locator('.gh-comments').scrollIntoViewIfNeeded();
    const section = page.frameLocator(COMMENTS_FRAME).locator('section.ghost-display');
    await expect(section).toHaveAttribute('data-loaded', 'true', {timeout: 30000});
    return section;
}

export const COMMENTS_FRAME = 'iframe[title="comments-frame"]';

/**
 * The colour actually painted at a point, in `rgb(r, g, b)` form.
 *
 * Computed styles cannot answer this for an iframe: every element comments-ui
 * renders is transparent, and the box is filled by the frame's canvas, which
 * the browser paints from the embedded document's own `color-scheme`. Asserting
 * on the embedder's computed `color-scheme` instead looks right and proves
 * nothing — that mistake is what let a white slab ship.
 *
 * The screenshot is decoded inside the page, so this stays a numeric assertion
 * rather than an image anyone has to look at.
 */
export async function paintedColorAt(page, x, y) {
    const shot = (await page.screenshot()).toString('base64');
    return page.evaluate(
        ([data, px, py]) =>
            new Promise((resolve, reject) => {
                const img = new Image();
                img.onerror = () => reject(new Error('Could not decode the screenshot'));
                img.onload = () => {
                    const canvas = document.createElement('canvas');
                    canvas.width = img.width;
                    canvas.height = img.height;
                    const ctx = canvas.getContext('2d');
                    ctx.drawImage(img, 0, 0);
                    // Screenshots are in device pixels; the caller works in CSS pixels.
                    const ratio = img.width / window.innerWidth;
                    const [r, g, b] = ctx.getImageData(
                        Math.round(px * ratio),
                        Math.round(py * ratio),
                        1,
                        1
                    ).data;
                    resolve(`rgb(${r}, ${g}, ${b})`);
                };
                img.src = `data:image/png;base64,${data}`;
            }),
        [shot, x, y]
    );
}

/** `rgb(r, g, b)` / `rgba(r, g, b, a)` → `[r, g, b, a]`. */
export function parseColor(value) {
    const nums = value.match(/[\d.]+/g);
    if (!nums) throw new Error(`Unparseable color: ${value}`);
    const [r, g, b, a = '1'] = nums;
    return [Number(r), Number(g), Number(b), Number(a)];
}

const channel = (c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};

/** Flatten a possibly translucent color onto an opaque backdrop. */
function flatten([r, g, b, a], backdrop) {
    if (a >= 1) return [r, g, b];
    const [br, bg, bb] = backdrop;
    return [r * a + br * (1 - a), g * a + bg * (1 - a), b * a + bb * (1 - a)];
}

/** WCAG contrast ratio between a foreground and an opaque background. */
export function contrast(foreground, background) {
    const bg = parseColor(background).slice(0, 3);
    const fg = flatten(parseColor(foreground), bg);
    const lum = (c) => 0.2126 * channel(c[0]) + 0.7152 * channel(c[1]) + 0.0722 * channel(c[2]);
    const [l1, l2] = [lum(fg), lum(bg)];
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

/** Computed `color` of a selector, and the page background behind it. */
export async function contrastAgainstPage(page, selector) {
    const {color, background} = await page.locator(selector).first().evaluate((el) => ({
        color: getComputedStyle(el).color,
        background: getComputedStyle(document.body).backgroundColor,
    }));
    return {color, background, ratio: contrast(color, background)};
}
