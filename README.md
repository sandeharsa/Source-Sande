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
| Node | `>=22.12.0` (enforced via `engines`) |
| Package manager | pnpm |

Renamed from `source` so it installs *alongside* the stock Source theme rather than over it. **Ghost identifies themes by the `name` field in `package.json`, not by the zip filename** — reverting this name would silently overwrite the stock Source theme on any site that has it.

## 2. Content model

Post segmentation is tag-driven. There is no separate content type.

| Tag | Post type |
| --- | --- |
| `photography` | Photography |
| `video` | Video |
| *(neither)* | Writing |

Photography is no longer published as posts — the homepage grid and `/jpeg/` are galleries authored in the editor (§3). The `photography` tag stays in the writing filter so that any surviving or future photo *post* is still kept out of the writing feed.

**Canonical writing filter:**

```
tag:-[photography,video,hash-photography,hash-video]
```

Both the public (`photography`) and internal (`hash-photography`) tag forms must be excluded. This filter is duplicated in two places — `partials/components/home-writing.hbs` and `routes.yaml`. **Changing one requires changing the other.**

**Canonical video filter:**

```
tag:[video,hash-video]
```

Also matches both tag forms, so that a post tagged `#video` is neither writing nor missing from the video archive. Duplicated in `partials/components/home-videos.hbs` and `routes.yaml` — **change both.**

## 3. Homepage composition

`home.hbs` no longer uses the stock site header or post feed. It composes five partials:

| Partial | Purpose | Query | "See all" target |
| --- | --- | --- | --- |
| `components/home-hero.hbs` | Lead writing post | latest 1, writing filter | — |
| `components/home-bio.hbs` | Short bio block | `@custom.about_bio` | — |
| `components/home-writing.hbs` | Writing list | latest 7, writing filter | `/txt/` |
| `components/home-photography.hbs` | Photography grid | content of the `home-jpeg` page | `/jpeg/` |
| `components/home-videos.hbs` | Video block | latest 2, video filter | `/mov/` |

The hero is a **two-column** block — feature image left, tag/reading-time, title and excerpt right. It collapses to one column below 768px and, via `.is-textonly`, whenever the lead post has no feature image.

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

**HTML cards cannot carry dynamic content.** Ghost's `renderHtmlNode` emits the card's markup verbatim inside `<!--kg-card-begin: html-->` — it is never passed through Handlebars, so theme helpers written into an HTML card render as literal text. Ghost 6 also has no Collection card (leftover CSS ships at `core/frontend/src/cards/css/collection.css`, but there is no matching node or renderer). Any homepage list that must stay in sync with published posts therefore has to live in a template, not in the editor.

## 4. Templates

| Template | Route | Notes |
| --- | --- | --- |
| `txt.hbs` | `/txt/` | Full paginated writing archive. |
| `mov.hbs` | `/mov/` | Full paginated video archive. |

Both render `components/post-list` with `feed="archive"`, which iterates `posts` and reads `pagination` — they therefore **require a paginated post context** and will not work as plain routes.

## 5. URL scheme

Section slugs are file-extension shorthand. Two are theme routes, two are ordinary Ghost pages:

| Slug | Section | Provided by |
| --- | --- | --- |
| `/jpeg/` | Images | Ghost page |
| `/txt/` | Writing | `routes.yaml` channel + `txt.hbs` |
| `/mov/` | Video | `routes.yaml` channel + `mov.hbs` |
| `/readme/` | About | Ghost page |

Do not add a `/jpeg/` or `/readme/` route — a route and a page at the same path collide, and the route wins, hiding the page.

`routes.yaml` defines both archives as **channels**:

```yaml
routes:
  /txt/:
    controller: channel
    filter: 'tag:-[photography,video,hash-photography,hash-video]'
    template: txt
  /mov/:
    controller: channel
    filter: 'tag:[video,hash-video]'
    template: mov
```

| Constraint | Detail |
| --- | --- |
| Channel, not collection | A second **collection** takes permalink ownership of every post it matches and rewrites those post URLs. A **channel** supplies the paginated context `txt.hbs` and `mov.hbs` need while leaving existing `/{slug}/` permalinks untouched. Do not convert these to collections. |
| Upload is manual | `routes.yaml` **cannot** be uploaded through the Admin API. `POST /ghost/api/admin/settings/routes/yaml/` returns `403 NoPermissionError` for API-token auth; the endpoint requires a logged-in Owner/Admin session. `GET` on the same endpoint *does* work with a token. |
| Where to upload | Ghost Admin → Settings → Advanced → Labs → Routes |
| Failure mode | Until `routes.yaml` is uploaded, `/txt/` and `/mov/` return 404 even though the templates ship in the theme. Uploading the theme does **not** upload routes. |

## 6. Site chrome

This site has **no members/subscribe flow in the theme**. There is no signup form, no Sign in / Subscribe button, and no search toggle in any reachable template.

| Region | Contents |
| --- | --- |
| Header (`components/navigation.hbs`) | Nav menu left, site title hard right. Fixed layout class `is-right-logo`. Burger menu below 768px, where the title moves left and the burger sits right. |
| Footer (`components/footer.hbs`) | One bar: social links left, site title right. Nothing in the middle — no signup block, no secondary nav, no "Powered by Ghost". |

`partials/search-toggle.hbs` still ships but is no longer included anywhere; Ghost's search remains reachable at `#/search`.

Removing the members markup is what forces the `config.custom` deletions in §7 — the settings that fed it no longer have a reachable reference.

## 7. Custom settings

**Removed from `config.custom`:**

| Setting | Why |
| --- | --- |
| `header_text`, `background_image` | Reachable only from `partials/components/header-content.hbs` → `partials/components/header.hbs`, which no template includes since the homepage rewrite. |
| `navigation_layout` | The three upstream layouts (logo left / middle / stacked) were replaced by the single fixed right-aligned title in §6. `default.hbs` no longer passes `navigationLayout`. |
| `signup_heading`, `signup_subheading` | Fed only the footer signup block and `components/cta.hbs`, both removed. |

| Rule | Detail |
| --- | --- |
| Reachability | gscan resolves a custom setting as "used" only if it is referenced from a template **reachable from a real entry template**. A reference inside an orphaned partial does not count. |
| Consequence | Every entry in `config.custom` must be referenced from a reachable template, or the theme fails validation with `GS100-NO-UNUSED-CUSTOM-THEME-SETTING`. |

**Deleted partial:** `components/cta.hbs`. It referenced `signup_heading` / `signup_subheading`, so leaving it would have pointed at settings no longer declared.

**Known orphans (still shipped, currently unreferenced):** `partials/components/header.hbs`, `partials/components/header-content.hbs`, `partials/components/featured.hbs`, `partials/search-toggle.hbs`, `partials/email-subscription.hbs`. Retained deliberately.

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
