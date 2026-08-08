# Theme Specification

This repository is a customised fork of Ghost's default **Source** theme. This section is the authoritative record of every deviation from upstream. The unmodified upstream README follows below the separator.

> **Required reading for any agent or contributor.** Read this section in full before changing anything in this repository, and update it in the same change whenever the behaviour described here changes. Enforcement pointers live in [AGENTS.md](AGENTS.md) and [CLAUDE.md](CLAUDE.md).

## 1. Identity

| Field | Value |
| --- | --- |
| Theme name (`package.json` → `name`) | `source-sande` |
| Upstream base | Ghost Source |
| Build artifact | `dist/source-sande.zip` |
| Ghost compatibility | 6.x |
| Node | `>=22.12.0` (enforced via `engines`), pinned to `22.14.0` in `.nvmrc` — run `nvm use` first. An older Node fails at corepack rather than at a version check: pnpm dies with `ERR_VM_DYNAMIC_IMPORT_CALLBACK_MISSING` before any script runs. `.nvmrc` is a dotfile, so the zip glob already excludes it. |
| Package manager | pnpm |

Renamed from `source` so it installs *alongside* the stock Source theme rather than over it. **Ghost identifies themes by the `name` field in `package.json`, not by the zip filename** — reverting this name would silently overwrite the stock Source theme on any site that has it.

## 2. Content model

**There is no post segmentation.** Every post is writing: it appears in the homepage lead (`home-hero.hbs`), the homepage writing list (`home-writing.hbs`) and the `/txt/` archive, regardless of its tags. Tags are ordinary taxonomy — they surface as the hero's `primary_tag` badge and at `/tag/{slug}/`, and nothing more.

**There is no writing filter.** The three post queries — `partials/components/home-hero.hbs`, `partials/components/home-writing.hbs` and `routes.yaml` — are deliberately unfiltered. They still have to stay **identical to each other**: `home-writing.hbs` uses `from="2"` to skip the post the hero already shows, so any filter added to one and not the others duplicates or drops the lead post. Verify no exclusion has crept back in with:

```bash
grep -rn "tag:-" --include="*.hbs" --include="*.yaml" .
```

### History

The queries previously excluded `tag:-[photography,hash-photography]`, from a plan to publish single photos as `photography`-tagged posts kept out of the writing feed. That plan was dropped — photography ships as editor-authored galleries instead (§3) — and the filter was removed on 2026-08-07 because it was silently hiding ordinary posts that happened to carry the `photography` tag. Do not reinstate it: the tag is now used as a normal topic tag, so excluding it hides real writing.

A `video` tag was excluded too, and was dropped earlier when `/mov/` was removed — leaving it would have meant a post tagged `video` was excluded from the writing feed while having no archive to appear in, i.e. reachable only by direct URL. Video is not Ghost content at all: the homepage row is baked from the YouTube channel feed (§3). Audited at the time of removal: **0 posts carried `video`/`hash-video`**.

## 3. Homepage composition

`home.hbs` no longer uses the stock site header or post feed. It composes seven partials:

| Partial | Purpose | Query | "See all" target |
| --- | --- | --- | --- |
| `components/home-hero.hbs` | Lead writing post | latest 1, unfiltered | — |
| `components/home-writing.hbs` | Writing list | latest 10, unfiltered | `/txt/` |
| `components/home-about.hbs` | About row — wraps the two partials below into one 50/50 grid | — | — |
| `components/home-bio.hbs` | About block — photo, bio, link | `@custom.about_image`, `@custom.about_bio` | `/readme/` |
| `components/home-photography.hbs` | Photography grid | content of the `home-jpeg` page | `/jpeg/` |
| `components/home-videos.hbs` | Video row | latest 3 YouTube uploads, baked at build time | `youtube.com/@sandeharsa` |
| `components/home-newsletter.hbs` | Newsletter signup — heading, description, email form | `@custom.newsletter_heading`, `@custom.newsletter_description` | — |

**The hero and the writing list share one row.** `home.hbs` wraps them in `section.gh-home-lead`, which owns the `gh-outer`/`gh-inner` container and splits it 1.5fr / 1fr; both partials render as bare columns and must **not** carry their own container classes. The row stacks below 900px.

**The bio and the newsletter card also share one row.** `components/home-about.hbs` wraps them in `section.gh-home-about`, which owns the `gh-outer`/`gh-inner` container and splits it 50/50; like the lead row's partials, `home-bio.hbs` and `home-newsletter.hbs` render as bare columns and must **not** carry their own container classes. The grid is `repeat(auto-fit, minmax(min(100%, 480px), 1fr))` rather than a fixed pair, because **either column can be absent at runtime** — the bio until `about_bio` is set, the newsletter for a signed-in member — and the empty track has to collapse so the survivor fills the row. With both absent the wrapper would still take section spacing, so `.gh-home-about:not(:has(...))` hides it. The columns stack below ~1060px, where half the container is too narrow for the inline email field and button.

Inside its column the lead post is a single stack — meta (`Latest · YYYY/MM/DD · tag`), title, excerpt, feature image, reading time. The writing list is title-left / date-right, `YYYY/MM/DD`, and shows posts 2–10 via `from="2"`, so its `{{#get}}` filter has to stay identical to the hero's or the lead post appears twice.

**The three stacked blocks below the lead row are reorderable in Design & branding** via `@custom.section_order` (§7). Ghost custom settings offer no drag-to-reorder control and no list type — only `select`, `boolean`, `color`, `image`, `text` — so all six permutations of About / Photography / Video are spelled out as select options and matched in `home.hbs`, one `{{#match}}` branch per order. The `{{else}}` branch is the default order and also covers an unset value. **Adding a fourth stacked block means rewriting this as something other than an exhaustive match** — four blocks is 24 permutations, which is not a usable dropdown.

The lead row is deliberately **not** part of the ordering: it is a two-column grid with its own container, structurally unlike the three full-width blocks, and including it would multiply the option count.

Every section heading is editable in Design & branding — see the `*_heading` settings in §7. The `Latest` label and the "see all" link labels are not; they are translation strings.

`/jpeg/` is an ordinary Ghost **page**, not a route defined here — see §5.

### The editable photo grid

Photography is **not** tag-driven. `home-photography.hbs` renders the entire content of the page with slug **`home-jpeg`**, so the photos are chosen in the Ghost editor and changing them needs no deploy.

| Constraint | Detail |
| --- | --- |
| Why a page | Ghost **snippets are editor-only** — no snippet data reaches the theme or the Content API. A page is the smallest unit a theme can read. |
| Why a dedicated page | Rendering `/jpeg/` itself would pull in every gallery on it, forcing the section to be trimmed back to one card in CSS *and* JS — the lightbox walks sibling gallery cards, so hiding them is not enough. A page holding only what belongs on the homepage removes that problem. |
| If the page is missing | `{{#get}}` returns nothing and the section does not render at all. |
| Gallery layout | Supplied by Ghost's `cards.min.css`, which ships on every page (`card_assets: true`). The theme adds only `object-fit: cover` — Ghost 6 renders gallery images **without** the per-image flex ratios its row layout assumes, so a row mixing portrait and landscape stretches the landscape images to a shared height. The same distortion is visible on `/jpeg/` itself, which the theme does not currently correct. |
| Lightbox | `default.hbs` includes `lightbox.hbs` for `home` as well as `post, page`; `main.js` binds PhotoSwipe to `.kg-gallery-image > img` document-wide, so it needs no extra wiring. |

### The YouTube video row

The homepage video row shows the **latest 3 uploads from `@sandeharsa`** (channel `UC8Cdr0w20qVlk7dvKVUTdtw`), as thumbnails linking out to YouTube. It is **not** tag-driven and no longer reads Ghost posts at all.

| Constraint | Detail |
| --- | --- |
| Why build time | A Ghost theme is server-rendered Handlebars with **no server-side fetch**. YouTube's feed at `youtube.com/feeds/videos.xml?channel_id=…` also sends **no `Access-Control-Allow-Origin` header**, so the browser cannot read it either. Verified with a live request. Baking the result at build time is what avoids an API key, a third-party CORS proxy, and client-side JS all at once. |
| Split of concerns | `components/home-videos.hbs` is hand-written and holds the section chrome (heading, "See all on YouTube" link, grid wrapper). `components/youtube-latest.hbs` is **generated — do not edit it by hand**; it holds only the three `<a class="gh-home-video-tile">` blocks. |
| Generator | `scripts/fetch-youtube.mjs`. No dependencies — Node's built-in `fetch`, plus a minimal Atom reader (the feed is a fixed machine-generated shape, so a full XML parser earns nothing). |
| Deliberately not in `pnpm zip` | Wiring the fetch into the build would make `pnpm verify` and CI network-dependent, so a YouTube outage would fail an unrelated PR. It is an explicit command; the generated partial is committed. |
| Thumbnails | Hotlinked from `i.ytimg.com`. `maxresdefault.jpg` is the only high-res variant in a true 16:9 crop but is missing for some uploads, so the script sends a `HEAD` probe per video and falls back to `hqdefault.jpg` (4:3, cropped to fill by `object-fit: cover`). |
| Blurbs | First paragraph of the video description, with URLs and leading emoji stripped, truncated to 160 chars on a word boundary. |
| Escaping | Titles and blurbs are HTML-escaped, and `{{` is neutralised — the generated file is parsed by Handlebars, so an unescaped brace in a video title would otherwise break the homepage at render time. |

| Command | Action |
| --- | --- |
| `pnpm videos:refresh` | Refetch the feed and rewrite the generated partial. **Commit the result.** |
| `pnpm videos:check` | Exit 1 if the partial is stale. Writes nothing. |

**Freshness is deploy-bound.** A new upload does not appear until someone runs `pnpm videos:refresh` and redeploys. There is currently no scheduled job doing this.

`{{t "See all on YouTube"}}` is deliberately **absent from `locales/`**. Ghost's `{{t}}` falls back to the key when a string is missing, and `locales/` is regenerated by `mergeLocales()` from `@tryghost/theme-translations` on every build — a hand-added key there is not guaranteed to survive.

### The newsletter form

The right half of the About row is a signup card — heading, optional description, and an email field with a `Subscribe` button. It is the **only** members UI in the theme (§6).

| Constraint | Detail |
| --- | --- |
| Travels with About | The card is the right column of `components/home-about.hbs`, so it moves with the About block through `@custom.section_order` instead of being pinned last. It is still not an ordering option of its own — that would take the permutation count from 6 to 24. |
| Guarded twice | Renders only inside `{{#if @site.members_enabled}}` and `{{#unless @member}}`. With members off Ghost injects no `members.js`, so the form would post nowhere; a signed-in member is already subscribed. |
| Wiring | Plain Ghost members markup — `data-members-form` on the `<form>`, `data-members-email` on the input, `data-members-error` on the message. Ghost's own `members.js` (injected by `{{ghost_foot}}`) does the submit and toggles `.loading` / `.success` / `.error` on the form element. The theme ships no JS for it. |
| Styling | Self-contained `.gh-home-newsletter-*` rules in §23.7 of `assets/css/screen.css`, not the pill-shaped `.gh-form` used by the orphaned `partials/email-subscription.hbs`. The card is a squared panel — bordered field, inset dark button — and duplicates the `.gh-form` state machine rather than inheriting it. It fills its column of the About row, so it is half the container above ~1060px and full width below. Below 600px the field and button stack. |
| Placeholder | `your@email.com`, hardcoded rather than run through `{{t}}` — `locales/` is regenerated on every build (§3), so a hand-added key would not survive. |
| Copy | Heading and description are `@custom` settings (§7). Clearing the heading falls back to `{{t "The newsletter"}}`; clearing the description drops the paragraph. |

**HTML cards cannot carry dynamic content.** Ghost's `renderHtmlNode` emits the card's markup verbatim inside `<!--kg-card-begin: html-->` — it is never passed through Handlebars, so theme helpers written into an HTML card render as literal text. Ghost 6 also has no Collection card (leftover CSS ships at `core/frontend/src/cards/css/collection.css`, but there is no matching node or renderer). Any homepage list that must stay in sync with published posts therefore has to live in a template, not in the editor.

## 4. Templates

| Template | Route | Notes |
| --- | --- | --- |
| `txt.hbs` | `/txt/` | Full paginated writing archive. |

It renders `components/post-list` with `feed="archive"`, which iterates `posts` and reads `pagination` — it therefore **requires a paginated post context** and will not work as a plain route.

`post-list.hbs` handles two feeds, `index` and `archive`. Its upstream `feed="home"` branch was **deleted**: no caller passes it, and it was the last thing reading `header_style` / `show_featured_posts` (§7).

`mov.hbs` and the `/mov/` route were **removed**: with video sourced from YouTube there is no video post type left for an archive to list (§2).

**`post.hbs` renders neither the excerpt nor the feature image.** Both duplicated what followed them — the excerpt restates the opening paragraph, and the feature image is normally the post's own first image — so the header is tag, title, then author, date, reading time and share. `custom_excerpt` and `feature_image` are untouched as data and still drive cards, feeds and social previews; `partials/feature-image.hbs` is still used by `page.hbs` and `tag.hbs`, so it is not an orphan.

## 5. URL scheme

Section slugs are file-extension shorthand. One is a theme route, two are ordinary Ghost pages:

| Slug | Section | Provided by |
| --- | --- | --- |
| `/jpeg/` | Images | Ghost page |
| `/txt/` | Writing | `routes.yaml` channel + `txt.hbs` |
| `/readme/` | About | Ghost page |
| ~~`/mov/`~~ | Video | **Removed** — video is on YouTube (§3). Retired route; do not reinstate. |

Do not add a `/jpeg/` or `/readme/` route — a route and a page at the same path collide, and the route wins, hiding the page.

`routes.yaml` defines the archive as a **channel**:

```yaml
routes:
  /txt/:
    controller: channel
    template: txt
```

It carries **no filter** — every post appears in the archive, matching the homepage queries (§2).

| Constraint | Detail |
| --- | --- |
| Channel, not collection | A second **collection** takes permalink ownership of every post it matches and rewrites those post URLs. A **channel** supplies the paginated context `txt.hbs` needs while leaving existing `/{slug}/` permalinks untouched. Do not convert this to a collection. |
| Upload is manual | `routes.yaml` **cannot** be uploaded through the Admin API. `POST /ghost/api/admin/settings/routes/yaml/` returns `403 NoPermissionError` for API-token auth; the endpoint requires a logged-in Owner/Admin session. `GET` on the same endpoint *does* work with a token, which is enough to check that production matches this repo. **This is not a plan limitation** — retested on a paid Ghost Pro subscription on 2026-08-08 and it still 403s. (The local mirror seeds routes automatically — it holds an owner session rather than a token. See §10.) |
| Where to upload | Ghost Admin → Settings → Advanced → Labs → Routes |
| Failure mode | Until `routes.yaml` is uploaded, `/txt/` returns 404 even though the template ships in the theme. Uploading the theme does **not** upload routes. |
| Removing a route | Same manual step, and the theme cannot do it for you. Until the new `routes.yaml` is uploaded, `/mov/` keeps resolving against the live route table; with `mov.hbs` gone Ghost falls back to `index.hbs`, so the URL lingers as an empty post feed rather than 404ing. **Upload the theme and the routes together.** |

### Hiding the container page

`home-jpeg` is a **content container**, not a destination — `home-photography.hbs` renders its whole body into the homepage grid (§3), so it has no reason to exist as its own URL. It cannot be hidden by unpublishing: `{{#get "pages" filter="slug:home-jpeg"}}` reads the Content API, which returns published content only, so a draft blanks the homepage grid. Members-gating fails for the same reason — Ghost strips `html` from gated content inside `{{#get}}` too (and there is no members UI, §6).

`redirects.yaml` handles it instead. Ghost's redirect middleware runs **before** site routing, so the public URL 301s to `/jpeg/` while the internal `{{#get}}` lookup — which never goes through HTTP — is unaffected.

```yaml
301:
  ^/home-jpeg/?$: /jpeg/
```

| Constraint | Detail |
| --- | --- |
| Upload is manual | Same as `routes.yaml`: uploading the theme does **not** upload redirects. Ghost Admin → Settings → Advanced → Labs → Redirects. |
| Regex, not literal | The literal key `/home-jpeg/` only matches the trailing-slash form. The `^…/?$` pattern catches both, so `/home-jpeg` does not slip through Ghost's trailing-slash normaliser first. |
| Not a 404 | The page still exists and is still listed in `sitemap-pages.xml`; crawlers follow the 301 and drop the old URL. Anyone with the site's Content API key can still read it. This hides the URL, it does not make the content private. |

## 6. Site chrome

The site chrome carries **no members UI**. There is no Sign in / Subscribe button in the header or footer, and no portal entry point anywhere. The single exception is the homepage newsletter card (§3) — the only place a visitor can subscribe. The header search toggle is not members UI and is unaffected by any of this.

| Region | Contents |
| --- | --- |
| Header (`components/navigation.hbs`) | Search toggle hard left, then the nav menu, site title hard right. Fixed layout class `is-right-logo`, whose grid is `auto 1fr auto`. Burger menu below 768px, where the search stays in the top row to the left of the title and the burger sits right. |
| Footer (`components/footer.hbs`) | One bar: social links left, click-to-copy email address right (§6.2). Nothing in the middle — no signup block, no secondary nav, no "Powered by Ghost". |
| Floating (`components/color-scheme-toggle.hbs`) | Light/dark switch, fixed bottom right on every template (§6.1). |
| Homepage (`components/home-newsletter.hbs`) | Signup card, right half of the About row. Members-gated; see §3. |

`partials/search-toggle.hbs` is included as the **first** child of `.gh-navigation-inner`, so the search button is the left-most item in the header. It carries `data-ghost-search`, which Ghost's own sodo-search binds to — it needs **no `config.custom` setting**, which matters because that list is full at 20 (§7). Below 768px the nav menu collapses into the burger overlay, so the button is pinned to the top row instead: it must stay reachable with the menu closed.

The one piece of theme code the search needs is a **stylesheet warm-up** in `default.hbs`, immediately after `{{ghost_head}}`. sodo-search renders its popup into a `srcdoc` iframe and links its stylesheet in that iframe's head at the same moment it mounts the markup; Safari paints the iframe body without waiting on that link, so a cold CDN fetch shows as a flash of unstyled search UI on first click. The script reads the URL sodo-search advertises on its own script tag (`data-styles`) and preloads it, so the in-iframe link resolves from cache. It must stay **after** `{{ghost_head}}` — that is what emits the script tag it reads — and it no-ops if the attribute ever goes away. Do not hardcode the CDN URL; a self-hosted Ghost can serve sodo-search from its own origin.

The burger menu in `assets/js/main.js` scroll-locks the page with `overflow-y: hidden` on `<html>`, and **must release that lock when the viewport crosses back above 768px** — it listens on `matchMedia('(max-width: 767px)')` to do so. Without that, widening the window with the menu open leaves the page unscrollable until a reload, and it corrupts the search popup too: sodo-search locks with `body { overflow: hidden }` plus a `margin-right` equal to the scrollbar width, so with `<html>` already locked the compensation is applied against a scrollbar that is no longer taking space and the whole layout squeezes sideways.

Removing the members markup is what forces the `config.custom` deletions in §7 — the settings that fed it no longer have a reachable reference.

### 6.1. Dark mode

Dark mode is a **visitor** preference, not a site setting — it adds no entry to `config.custom`. The whole mechanism is one class, `is-dark-mode`, on `<html>`.

| Piece | File | Role |
| --- | --- | --- |
| Initial state | inline `<script>` in `default.hbs` | Sets the class **before first paint**, so there is no flash of the light palette. |
| Palette | `:root.is-dark-mode` in `assets/css/screen.css` §1 | Joins the existing `has-light-text` variable block and overrides `--background-color` to `#15171a`. |
| Switch | `components/color-scheme-toggle.hbs` + `assets/js/color-scheme.js` | Click flips the class and writes `localStorage['color-scheme']`. |

**Resolution order — the inline script and `color-scheme.js` must stay in agreement:**

1. `localStorage['color-scheme']` (`dark` / `light`) if set — an explicit choice always wins, and once set the site stops following the system.
2. Otherwise `prefers-color-scheme: dark`, **but only when the configured background is light**. A site whose owner set a dark `site_background_color` keeps the color they picked; dark mode would otherwise silently replace it with `#15171a`. The trade-off is that on such a site the switch starts in the "offer dark" state while already looking dark.

| Constraint | Detail |
| --- | --- |
| Specificity, not order | `--background-color` is written into a `:root` rule inside `default.hbs`, which comes *after* the stylesheet. `:root.is-dark-mode` only wins because a class outranks it. Do not "simplify" that override into a plain `:root`. |
| Light mode is not white | It is whatever `site_background_color` is. Dark mode is the only fixed palette. |
| Two classes, one paint | The stock contrast script assigns `has-{dark,light}-text` with `className =`, which wipes the element's classes. `is-dark-mode` is added with `classList.add` *after* it — never reorder those two blocks. |
| Descendant rules | CSS keyed on `.has-light-text ...` does not match in dark mode, so every reachable case needs an `.is-dark-mode` twin: currently `.gh-button-share` and `.gh-home-newsletter-card`. The `.gh-form` rules are the exception — the newsletter form does not use them and no other reachable template renders a form (§7 orphans). |
| Hard-coded light surfaces | `.gh-dropdown` (§6.3 of the stylesheet) is a `#fff` card with `color: #15171a !important`. It has an explicit dark override in §24. Anything else added with a literal light color needs the same. |
| Accent as foreground | The accent color is chosen against a light background, so a near-black accent — which is what this site uses — is invisible on `#15171a`. **Never paint `var(--ghost-accent-color)` straight onto the page background.** Use `--color-accent-fg`: it is `var(--ghost-accent-color)` in `:root` and falls back to `var(--color-primary-text)` in the light-text/dark-mode block. Current users: `.gh-content a`, `figcaption a`, `.gh-article-tag`, the plain-`blockquote` rule, and the three focus rings (`.gh-footer-email-button`, `.gh-color-scheme-toggle`, `.gh-icon-button`). The trade-off is that a site with a genuinely colorful accent loses that color on light-text surfaces; links still read as links because they keep their underline, exactly as they do in light mode where the accent already matches the body text. |
| Accent as background | The mirror image, and the reason `--color-accent-fg` is not simply "the link color": on an accent *background* the accent is the one color guaranteed to be invisible, so `.kg-callout-card-accent a` takes `color: inherit` rather than the link color. Those cards also lose their edge when the accent is near-black on the dark palette, so §16 gives `.kg-callout-card-accent` and `.kg-btn-accent` a `--color-border` hairline on light-text surfaces. |
| Native UI | `color-scheme` is declared alongside the palette (`light` in `:root`, `dark` in the light-text/dark-mode rule). Scrollbars, the caret, autofill and native form controls are painted by the browser and stay light without it — the newsletter input is the reachable case. |
| Comments — the widget | Ghost's `comments-ui` renders into an iframe the theme cannot reach with CSS. On its default `auto` it picks light or dark for itself **once**, at mount, by reading the computed `color` of the element it mounts into — `.gh-comments` — and re-runs that only for a `MutationObserver` watching `class` and `style` on that same element. The class on `<html>` is invisible to it. `color-scheme.js` therefore mirrors the state onto every `.gh-comments` as `is-dark-mode`: **that class is not styled anywhere and does not need to be** — it exists to trip the observer, and the colour re-read is already correct by the time it fires. Delete it and the comments box keeps whatever scheme the page first loaded in. `{{comments}}` also takes `mode="dark"`/`"light"`, but that is fixed at render time and cannot follow a visitor's toggle. |
| Comments — the accent | The accent-as-foreground rule below applies *inside* the frame too. comments-ui paints its "Sign in" link with the site accent, and a near-black accent vanishes on the dark palette exactly as it would on the page. It sets that colour **inline**, so only `!important` beats it: `color-scheme.js` injects a stylesheet into the frame matching `:is(a, button)[style^="color:"]` and falls the colour back to the body text colour. The `^=` is load-bearing — it matches an inline `color:` and so misses the signup button, whose inline style starts `background-color:`. Accent *backgrounds* are left alone; they bring their own contrast. Light mode gets no rule at all: accent on white is the design. |
| Comments — the canvas | Getting the widget into dark mode is only half of it, and the half that is easy to mistake for the whole. **Every element comments-ui renders is transparent** — the one opaque thing in that iframe is the signup button — so what fills the box is the frame's *canvas*, which the browser paints from the **embedded** document's `color-scheme`. A `srcdoc` iframe starts at `normal` and does **not** inherit the embedder's, so the canvas comes out white and the widget's white-on-transparent text lands on it invisibly: the white slab with a floating "Sign up now" button. The frame is srcdoc, so it is same-origin; `color-scheme.js` reaches in and sets both `colorScheme` and an explicit `backgroundColor` on its root — the background because the UA's dark canvas (`#121212` in Chrome) is not this theme's `#15171a`. Because comments-ui mounts lazily, a `MutationObserver` on `.gh-comments` paints each frame as it appears, and every frame gets a `load` listener for content still parsing. **Only a painted-pixel assertion catches a regression here** — `getComputedStyle(iframe).colorScheme` reads `dark` and proves nothing. Both halves are covered by `test/comments.spec.mjs` (§11). |
| Label | `{{t "Toggle dark mode"}}` is deliberately absent from `locales/` for the reason given in §3 — it falls back to the English key. |
| No JS, no switch | The button renders but does nothing, exactly like the existing burger menu. |

### 6.2. Footer email

The right-hand slot in the footer bar is the address **`sande@edn.as`**, not the site title. It is **hardcoded in `components/footer.hbs`** — `config.custom` is full at 20 (§7), so there is no setting to hold it, and changing the address means a theme edit and a redeploy. That is the main argument for keeping a forwarding alias there rather than a real mailbox.

`.gh-footer-logo` and its `@site.logo` branch are gone with it: the footer no longer renders the site logo or title in any form. The button keeps the old slot's typography and its `is-title` class, so the title-font design setting still applies and the bar keeps its balance.

| Constraint | Detail |
| --- | --- |
| Not a `mailto:` | Clicking copies the address instead of opening a mail client. There is no `<a href="mailto:">` anywhere in the theme. |
| **Not obfuscation** | The address is plain text in the served HTML, on **every** page, because the footer is in `default.hbs`. Click-to-copy is an ergonomic choice, not an anti-harvesting one — a scraper reads it exactly as easily as a `mailto:` link. The protection is that the address is a disposable alias, not that it is hidden. Assembling it in JS instead would hide it from plain-HTTP scrapers but would leave no-JS visitors with an empty footer. |
| Copy path | `assets/js/footer-email.js` → `navigator.clipboard.writeText`, falling back to a throwaway `<textarea>` + `document.execCommand('copy')` on a non-secure origin or a rejected promise. If both fail it selects the address so it can still be copied by hand — the click is never a no-op. |
| Confirmation chip | `.gh-footer-email-copied`, absolutely positioned so revealing it cannot reflow the bar. It sits to the **left** of the address, in the empty middle of the bar, and flips to the right below 600px where the bar is a single start-aligned column — stacking it above the address instead puts it across the bar's top rule, because the chip is taller than the bar's padding. `role="status"`, and it is filled **from empty** by JS on every copy — a live region that already holds its text does not reliably re-announce. The text comes from `data-copied-label` on the wrapper so it stays a `{{t}}` string. |
| Accessible name | The address alone would not say what the button does, so a visually-hidden `.gh-footer-email-action` span adds the verb. |
| Strings | `{{t "Copied"}}` and `{{t "Copy email address"}}` are deliberately absent from `locales/`, for the reason in §3 — they fall back to the English key. |
| No JS, no copy | The button renders and is inert, like the burger menu and the dark-mode switch. The address is still readable, which is why it stays in the markup as text. |

## 7. Custom settings

**Removed from `config.custom`:**

| Setting | Why |
| --- | --- |
| `header_text`, `background_image` | Reachable only from `partials/components/header-content.hbs` → `partials/components/header.hbs`, which no template includes since the homepage rewrite. |
| `navigation_layout` | The three upstream layouts (logo left / middle / stacked) were replaced by the single fixed right-aligned title in §6. `default.hbs` no longer passes `navigationLayout`. |
| `signup_heading`, `signup_subheading` | Fed only the footer signup block and `components/cta.hbs`, both removed. |
| `show_publication_info_sidebar` | Nothing was wrong with it — the theme was at the hard cap of 20 settings, so `section_order` could only be added by spending its slot. It was the cheapest of the 20: it defaulted to `false`, and it only toggled the archive-page sidebar (site icon, title, description, recommendations) on `index`, `author` and `tag`. |
| `header_style`, `show_featured_posts` | Read only from the `{{#match feed "home"}}` branch of `components/post-list.hbs`, and **nothing passes `feed="home"`** since the homepage rewrite — the four callers (`index`, `txt`, `tag`, `author`) pass `index` or `archive`. gscan still counted them as used, because the reference sat in a reachable *template* even though the branch was unreachable at runtime. The dead branch was deleted with them, and their two slots paid for the newsletter settings. |

| Rule | Detail |
| --- | --- |
| Reachability | gscan resolves a custom setting as "used" only if it is referenced from a template **reachable from a real entry template**. A reference inside an orphaned partial does not count. |
| Consequence | Every entry in `config.custom` must be referenced from a reachable template, or the theme fails validation with `GS100-NO-UNUSED-CUSTOM-THEME-SETTING`. |
| Hard cap of 20 | gscan fails above 20 entries (`gscan/lib/checks/010-package-json.js`); the finding it prints is `GS010-PJ-CUST-THEME-TOTAL-SETTINGS`, and `pnpm verify` exits 1 on it. **The theme sits at exactly 20** — every new setting has to buy out an existing one. That is what happened to `show_publication_info_sidebar` for `section_order`, and to `header_style` / `show_featured_posts` for the two newsletter settings. |
| No reorder control | Setting types are limited to `select`, `boolean`, `color`, `image`, `text`. There is no drag-to-reorder, list or repeater type; ordering has to be encoded as select options (§3). |

**Deleted partial:** `components/cta.hbs`. It referenced `signup_heading` / `signup_subheading`, so leaving it would have pointed at settings no longer declared.

**Added to `config.custom`** (all in the `homepage` group):

| Setting | Type | Read by |
| --- | --- | --- |
| `about_bio`, `about_image` | text, image | `components/home-bio.hbs` |
| `writing_heading` | text | `components/home-writing.hbs` |
| `about_heading` | text | `components/home-bio.hbs` |
| `photography_heading` | text | `components/home-photography.hbs` |
| `video_heading` | text | `components/home-videos.hbs` |
| `section_order` | select | `home.hbs` — six permutations, see §3 |
| `newsletter_heading`, `newsletter_description` | text, text | `components/home-newsletter.hbs` |

`components/post-list.hbs` still accepts a `showSidebar` parameter and still contains the `aside.gh-sidebar` block, but **no reachable template passes it a truthy value any more**, so `.has-sidebar` can no longer be produced. The matching CSS is left in place: the live layout rules are written as `:not(.has-sidebar)`, so removing the class would mean rewriting selectors across `assets/css/screen.css` rather than deleting a block.

The `*_heading` and `about_*` settings are each read by exactly one partial, and every one of those partials is reachable only through `home.hbs` — drop an include and its settings become unused, which fails validation.

The five `*_heading` settings carry the English string as their `default` and the templates fall back to `{{t "..."}}` when the field is blank, so clearing one in Admin restores the translated heading rather than rendering an empty `<h2>`.

`newsletter_heading` and `newsletter_description` are **not** revivals of the deleted `signup_heading` / `signup_subheading`: those fed the footer block and `components/cta.hbs`, which stay gone. Reachability is unaffected by the members guard around the form — gscan reads the template statically, so the reference counts whether or not members are enabled at runtime.

**Known orphans (still shipped, currently unreferenced):** `partials/components/header.hbs`, `partials/components/header-content.hbs`, `partials/components/featured.hbs`, `partials/email-subscription.hbs`. Retained deliberately. (`partials/search-toggle.hbs` is no longer an orphan — see §6.)

`header-content.hbs` now reads three settings that no longer exist (`header_text`, `background_image`, `show_featured_posts`). That is inert — gscan never traverses orphans and Ghost never renders it — but it means the orphan tree cannot simply be re-included; it would have to be rewritten first.

`email-subscription.hbs` has no reachable caller left, but `header-content.hbs` still includes it — deleting it would leave that orphan with a broken `{{> }}`, which gscan does not catch because it never traverses orphans. Delete this whole orphan tree together or not at all.

## 8. Deployment tooling

`scripts/deploy-theme.mjs` — no runtime dependencies beyond `gscan`; uses Node's built-in `fetch` and `crypto` to sign a short-lived (5 min) Ghost Admin JWT.

| Command | Auth | Action |
| --- | --- | --- |
| `verify` | none | Validates the built zip with gscan. Purely local. |
| `upload-theme` | Admin API key | Runs `verify` first, aborts on error, then uploads. `--force` overrides. |
| `activate-theme` | Admin API key | Activates by `package.json` name. |
| `fetch-routes` | Admin API key | Downloads live `routes.yaml` → `routes.local.yaml` for review. |
| `upload-routes` | — | Present but **non-functional**; Ghost returns 403 (see §5). |

### Credentials

| Item | Detail |
| --- | --- |
| Location | `.env` in repo root, gitignored. Template: `.env.example`. |
| Keys | `GHOST_URL`, `GHOST_ADMIN_KEY` |
| Key format | `id:secret` — two hex strings joined by one colon. This is the **Admin** API key, not the Content API key and not a staff token. |
| Handling | Never commit `.env`, never echo the key into logs or terminal output, never paste it into an agent transcript. Read it only from within a script. |

## 9. Validation gate

> **Do not gate on `gscan --fatal`.** It exits **0** for findings with `level: "error"` and `fatal: false` — which includes `GS100-NO-UNUSED-CUSTOM-THEME-SETTING`. A `--fatal`-based gate reports success while shipping a theme that Ghost flags as broken on activation. This was verified by injecting a known-bad setting.

The gate in `scripts/deploy-theme.mjs` instead calls gscan's `checkZip` Node API and fails on `results.error.length > 0`, validating **the built zip** rather than the source directory.

| Command | Purpose |
| --- | --- |
| `pnpm verify` | Zip, then gate. Exit 1 on any error. |
| `pnpm deploy` | Zip, gate, upload, activate. |
| `pnpm test` | Quick human-readable `gscan .` (informational only — not a gate). |

CI (`.github/workflows/test.yml`) runs `pnpm test:ci`, which is wired to the same gate as `pnpm verify`.

### Standard change workflow

```bash
pnpm verify   # must pass before upload
pnpm deploy   # zip → gate → upload → activate
```

Routing changes additionally require the manual upload step in §5.

To pick up new YouTube uploads, run `pnpm videos:refresh` first and commit the regenerated partial — it is not part of `zip`, `verify` or `deploy` (§3).

## 10. Local mirror

A disposable copy of the live site in Docker, so theme changes can be tried against real content — the actual galleries, the real post lengths, the tag mix — without deploying. `local/docker-compose.yml` runs Ghost; `scripts/local-site.mjs` fills it.

```bash
pnpm local            # up + seed if empty  → http://localhost:2368 in the primary checkout
pnpm local:snapshot   # refresh the mirror from production (needs .env)
pnpm local:reset      # destroy the copy and rebuild it from the snapshot
```

| Command | Action |
| --- | --- |
| `local` | `local:up`, then seed only if the copy is empty. |
| `local:up` / `local:down` | Start / stop this worktree's container. `up` prunes stale instances first. |
| `local:snapshot` | Live site → `local/snapshot/`. The only command that touches production, and it only ever reads. |
| `local:seed` | `local/snapshot/` → local Ghost. Wipes the local content first. |
| `local:status` | What the local copy currently holds. |
| `local:logs` | Follow Ghost's log. |
| `local:reset` | `destroy`, up, seed. |
| `local:destroy` | Stop this worktree's instance and drop its content volume. |
| `local:prune` | Drop instances whose worktree no longer exists. |
| `local:env` | Print the resolved project name, port, container and snapshot path. |

### One instance per worktree

`scripts/local-instance.mjs` resolves the instance identity from the git worktree and passes it to Compose as environment. Nothing has to be set by hand — `pnpm local` in a fresh worktree brings up its own Ghost on its own port against its own content volume, so two branches can be compared side by side.

| Value | Primary checkout | Any other worktree |
| --- | --- | --- |
| Project (`COMPOSE_PROJECT_NAME`) | `source-sande-local` | `source-sande-local-<dir>` |
| Container | `source-sande-ghost` | `source-sande-ghost-<dir>` |
| Port | 2368 | first free from 2369, then remembered |
| Content volume | `source-sande-local_ghost-content` | `source-sande-local-<dir>_ghost-content` |
| Snapshot | `local/snapshot/` | **the primary checkout's** `local/snapshot/` |

Creation and teardown are wired to the editor through **`supacode.json`** at the repo root. Supacode reads *and writes* repository settings there when the file exists, and falls back to `~/.supacode/settings.json` otherwise — so committing it means the hooks travel with the repo instead of living in one person's app preferences.

| Key | Runs | Command |
| --- | --- | --- |
| `setup` | once after worktree creation | `nvm use` if available, then `pnpm install --frozen-lockfile && pnpm local` |
| `archive` | before a worktree is archived | `pnpm local:down` — stops the container, keeps its content |
| `delete` | before a worktree is deleted | `pnpm local:destroy` — drops the content volume too |
| `run` | the primary repeatable command | `pnpm dev` |

`run`, `setup` and `archive` are the documented keys. **`delete` is inferred** — the Scripts pane exposes a "Runs before a worktree is deleted" field and the app binary carries `deleteScript`, but the published schema does not list it. If the field reads back empty in Supacode's UI, set it there once and the app will rewrite `supacode.json` with whatever it actually calls that key.

None of this is load-bearing: `local:prune` still collects instances for worktrees removed by `git worktree remove`, by an agent, or by anything else that never runs a hook.

The primary checkout deliberately keeps the original names and port, so making this worktree-aware did not orphan an existing local copy. **With no environment set, `local/docker-compose.yml` renders byte-identical to the version before this change** — verified with `docker compose config` — which is what makes that safe.

| Constraint | Detail |
| --- | --- |
| **`.git` is a file in a linked worktree** | The compose file masks `.git` with an anonymous volume, the same trick used for `node_modules` — Ghost's theme reader walks every file under a theme dir, and the repo is mounted *as* the theme. That mask assumes `.git` is a **directory**. In a worktree it is a file, and Docker refuses to mount a directory onto a file: the container fails to start with `not a directory`, and `--wait` sits there until it gives up. `local-instance.mjs` generates `local/.compose.worktree.yml`, which replaces that one entry with a bind of an empty file. Compose merges `volumes` by target path, so it replaces rather than appends. |
| **The port is remembered, not recomputed** | Ghost builds every URL it stores from its own `url`, so an instance that moved ports would serve links to the old one. The chosen port is written to `local/.instance.json` (gitignored) and reused; a port already published by this worktree's own container counts as available. |
| **One snapshot, in the primary checkout** | It mirrors production, not a branch. A per-worktree snapshot would mean every new worktree either re-pulls ~14MB from the live site or has nothing to seed from. Seeding a fresh worktree instance from the shared snapshot takes about five seconds. |
| **Teardown is a sweep, not a hook** | Deleting a worktree — `git worktree remove`, a GUI, an agent — runs nothing in the repo, so there is nowhere to hang a teardown. `local:prune` (also run by every `local:up`) removes any `source-sande-local-*` instance whose slug is not in `git worktree list`. The primary's volume has no slug in its name, so the pattern cannot match it. |
| **`supacode.json` is excluded from `pnpm zip`** | It sits at the repo root and is not a dotfile, so `gulpfile.js`'s `**` glob picks it up and ships it inside the theme — verified before the exclusion was added. Same trap as `local/`. |
| **Do not label the content volume** | The obvious way to record which worktree an instance belongs to is a label on the volume. Don't: Compose treats *any* change to a volume's declared labels as "doesn't match configuration" and prompts **"Recreate (data will be lost)?"** on the next `up`. Adding one would have put the primary checkout's seeded copy at risk the first time anyone pulled. Staleness is derived from the volume name and `git worktree list` for exactly this reason. |

Admin sits at `/ghost/` — **`admin@dmin.com` / `adminadmin`**, defined in `scripts/local-site.mjs`. Throwaway by construction: localhost-only, holding a copy of already-published content, and destroyed by `local:reset`. The password is not `admin` because Ghost enforces a 10-character minimum at setup.

### What it reproduces, and what it cannot

`local:snapshot` pulls posts, pages, tags, the owner profile, site settings and every referenced image with the Admin API key from `.env`. Image URLs are rewritten from `storage.ghost.io` to the local origin and the originals are copied into Ghost's content dir, so the copy renders offline. Ghost regenerates its `/size/wNNN/` variants from those originals on request, so they are deliberately **not** mirrored.

| Gap | Why, and what to do |
| --- | --- |
| **Design & branding values** | Ghost returns **403** on `/custom_theme_settings/` for API-token auth — the same restriction that blocks db export and routes upload (§5, §8). Nothing readable with the key in `.env`. They live in `local/theme-settings.json`, seeded from the `config.custom` defaults; edit it to match Admin and re-seed. `about_bio` ships as an obvious placeholder because an empty value hides the whole About block. |
| **Members, tiers, newsletters** | Not mirrored — the local site keeps whatever Ghost sets up by default. The theme's one piece of members UI is the homepage newsletter card, and it renders only while members are enabled on the site it is running against (§3), so it can be present locally and absent in production, or the reverse. |
| **Private mode** | The live site is private; the copy is deliberately public, so there is no password prompt in front of every reload. |
| **Ghost version** | Pinned in `local/docker-compose.yml`. Seeding warns when production has moved ahead. Ghost Pro often leads Docker Hub by a few days, so the warning is sometimes just a wait. |

### Constraints worth knowing before changing any of this

| Constraint | Detail |
| --- | --- |
| **Ghost's content dir must not live in the repo** | Ghost fills `content/themes/` with **symlinks** to its bundled default themes. The repo is mounted *as* the theme, so a content dir inside it becomes part of the theme: gscan fails activation with `GS030-ASSET-SYM`, and gulp's zip glob dies with `ENOENT` stat-ing a symlink that only resolves inside the container. It is a named Docker volume for this reason. |
| **`local/` is excluded from `pnpm zip`** | `gulpfile.js` globs `**`, which excludes dotfiles but not `local/`. Without the exclusion the 14MB snapshot ships inside the theme zip. |
| **The theme mount is read-only, and the container runs as `node`** | The image's entrypoint, started as root, runs `chown -R` across the content dir — which fails against a read-only mount and restart-loops the container. Running as `node` skips that branch. The `init` service exists to do the one thing that genuinely needs root: a fresh named volume is root-owned, and Docker creates the `themes` parent of the nested theme mount as root at start, so it must be created and chowned *before* Ghost boots. |
| **`NODE_ENV=development` is load-bearing** | It disables Ghost's Handlebars template cache — edit a `.hbs`, refresh, see it, no restart and no upload. It is also what allows SQLite; Ghost 6 requires MySQL in production. Run `pnpm dev` alongside for CSS. |
| **Staff 2FA is off** | Ghost 6 emails a device-verification code on staff sign-in. There is no mail transport in the container, so `security__staffDeviceVerification` is disabled — otherwise every login after the first fails, seeding included. |
| **`routes.yaml` uploads cleanly here** | Seeding uses an owner **session**, not an API token, so the `POST` that returns 403 against production (§5) just works. The local copy therefore gets `/txt/` automatically; production still needs the manual step. |
| **Port** | Resolved per worktree (see above), so nothing needs setting by hand. `GHOST_LOCAL_PORT` still overrides it for both the published port and the `url` Ghost advertises; set that way it must be set for every `local:*` command in the shell, since the seeder builds its URLs from it too. |

## 11. Browser tests

Playwright specs in `test/`, run against this worktree's local mirror (§10). **This is how rendered behaviour gets checked — not by looking at screenshots.** gscan (§9) validates theme structure and says nothing about what the page does; these cover the parts that only exist once a browser has run the JS, applied the cascade and mounted Ghost's iframes.

```bash
pnpm local          # the mirror has to be up — the tests do not start it
pnpm test:browser   # playwright test
```

`pnpm exec playwright test test/comments.spec.mjs` runs one file, `--project=webkit` one browser; `--headed` and `--ui` work as usual. First run on a new machine needs `pnpm exec playwright install chromium webkit`.

| File | Covers |
| --- | --- |
| `test/helpers.mjs` | Scheme seeding, post discovery, WCAG contrast maths. |
| `test/color-scheme.spec.mjs` | Dark applied before first paint, the toggle and its persistence and `aria-pressed`, `color-scheme` on the dark root, body contrast in both schemes, the accent-as-foreground rules (§6.1), the accent callout hairline, the icon-button focus ring. |
| `test/comments.spec.mjs` | Ghost's comments iframe follows the page — on first paint, across a toggle with no reload, in the colour its canvas is actually painted, and in the contrast of the accent-coloured sign-in link (§6.1). |

| Constraint | Detail |
| --- | --- |
| **The mirror must be seeded, and the tests never touch production** | `baseURL` comes from `resolveInstance()` in `scripts/local-instance.mjs`, the same resolver every `local:*` command uses, so a second worktree tests its own Ghost. `GHOST_LOCAL_URL` overrides it. There is no `webServer` block: starting Docker from a test run would hide a mirror that is down behind a two-minute timeout. |
| **No snapshot baselines — but pixels are fair game** | Assertions read the DOM, computed styles, or a **single decoded pixel**. Image *baselines* are what is banned: they fail on font rendering across machines and need a human to look at the diff, which is the thing these tests exist to avoid. `paintedColorAt()` is the opposite — it screenshots, decodes inside the page, and asserts one `rgb()` string. It is the only way to see a colour the browser paints rather than the stylesheet declares, which is exactly the comments-frame canvas (§6.1). Reach for it when computed styles cannot answer the question, not before. |
| **Nothing is pinned to a slug** | The mirror is reseeded from production, so posts come and go. The helpers discover a post from `/sitemap-posts.xml`, and `postWithContentLink` picks one that actually exercises the accent rules. |
| **The scheme seed is one-shot** | Playwright re-runs init scripts on every navigation. A seed that wrote `localStorage` unconditionally would overwrite the visitor's choice on reload, and the persistence test would fail against a theme that is working correctly. |
| **Both Chromium and WebKit** | Safari is where this theme's rendering bugs actually surface — the sodo-search flash (§6) — and Ghost's embedded widgets behave differently in it, so every spec runs in both. |
| **comments-ui is loaded from a CDN, and mounts lazily** | `test/comments.spec.mjs` needs network. More importantly the widget sits on a spinner until its container scrolls into view: **scroll it in and wait for `data-loaded="true"` before asserting.** The colour-scheme class is set on the loading state too, so a spec that skips the scroll passes while only ever having looked at the spinner — which is exactly how the first version of these tests missed what a visitor actually reads. `loadComments()` in `helpers.mjs` does both, and the assertions check the rendered heading colour, not just the class. |
| **`test/`, `test-results/`, `playwright-report/` and `playwright.config.mjs` are excluded from `pnpm zip`** | Same trap as `local/` and `supacode.json` (§10): `gulpfile.js` globs `**`, which skips dotfiles but not these. |
| **Not wired into `pnpm verify` or CI** | Both are hermetic; these need Docker, a seeded mirror and the CDN. Run them locally when touching CSS, theme JS or templates. |

---

# Source

The default theme for [Ghost](http://github.com/tryghost/ghost/). This is the latest development version of Source! If you're just looking to download the latest release, head over to the [releases](https://github.com/TryGhost/Source/releases) page.

&nbsp;

# First time using a Ghost theme?

Ghost uses a simple templating language called [Handlebars](http://handlebarsjs.com/) for its themes.

This theme has lots of code comments to help explain what's going on just by reading the code. Once you feel comfortable with how everything works, we also have full [theme API documentation](https://ghost.org/docs/themes/) which explains every possible Handlebars helper and template.

**The main files are:**

- `default.hbs` - The parent template file, which includes your global header/footer
- `home.hbs` - The homepage
- `index.hbs` - The main template to generate a list of posts
- `post.hbs` - The template used to render individual posts
- `page.hbs` - Used for individual pages
- `tag.hbs` - Used for tag archives, eg. "all posts tagged with `news`"
- `author.hbs` - Used for author archives, eg. "all posts written by Jamie"

One neat trick is that you can also create custom one-off templates by adding the slug of a page to a template file. For example:

- `page-about.hbs` - Custom template for an `/about/` page
- `tag-news.hbs` - Custom template for `/tag/news/` archive
- `author-ali.hbs` - Custom template for `/author/ali/` archive


# Development

Source styles are compiled using Gulp/PostCSS to polyfill future CSS spec. You'll need [Node](https://nodejs.org/) and [pnpm](https://pnpm.io/). After that, from the theme's root directory:

```bash
# install dependencies
pnpm install

# run development server
pnpm dev
```

Now you can edit `/assets/css/` files, which will be compiled to `/assets/built/` automatically.

The `zip` Gulp task packages the theme files into `dist/<theme-name>.zip`, which you can then upload to your site.

```bash
# create .zip file
pnpm zip
```

# PostCSS Features Used

- Autoprefixer - Don't worry about writing browser prefixes of any kind, it's all done automatically with support for the latest 2 major versions of every browser.


# SVG Icons

Source uses inline SVG icons, included via Handlebars partials. You can find all icons inside `/partials/icons`. To use an icon just include the name of the relevant file, eg. To include the SVG icon in `/partials/icons/rss.hbs` - use `{{> "icons/rss"}}`.

You can add your own SVG icons in the same manner.

# Translations

Please see [@TryGhost/Themes/theme-translations/README.md](https://github.com/TryGhost/Themes/blob/main/packages/theme-translations/README.md) for how to build, edit, or contribute translations.

# Copyright & License

Copyright (c) 2013-2026 Ghost Foundation - Released under the [MIT license](LICENSE).
