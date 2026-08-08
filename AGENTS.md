# AGENTS.md

## Read this first

**Before making any change, read the "Theme Specification" section at the top of [README.md](README.md).** It is the authoritative record of how this theme deviates from upstream Ghost Source, and it documents constraints that are not discoverable from the code alone. If your change alters anything described there, update that section in the same commit.

Non-obvious constraints that have already caused breakage — do not rediscover these the hard way:

- **`gscan --fatal` is not a gate.** It exits 0 on `level: "error"` / `fatal: false` findings. Gate with `pnpm verify`. See README §9.
- **Every `config.custom` setting must be referenced from a *reachable* template.** A reference inside an orphaned partial does not count. See README §7.
- **`config.custom` is full: 20 of 20 settings, and gscan fails above 20.** Adding one means deleting one. There is also no reorder/list setting type — homepage section order is a `select` of all six permutations in `home.hbs`. See README §3 and §7.
- **`routes.yaml` cannot be uploaded via the Admin API** (403); it is a manual step in Ghost Admin, separate from uploading the theme. See README §5.
- **`/txt/` must stay a `channel`, not a `collection`** — a collection rewrites existing post permalinks. `/mov/` and `mov.hbs` were removed; video lives on YouTube. See README §5.
- **`/jpeg/` and `/readme/` are Ghost pages, not routes.** Do not add routes for them. See README §5.
- **There is no writing filter any more** — the post queries in `partials/components/home-hero.hbs`, `partials/components/home-writing.hbs` and `routes.yaml` are unfiltered and must stay identical to each other (the writing list uses `from="2"` to skip the hero's post). Do not reinstate the old `photography` exclusion; it hid real posts. See README §2.
- **`partials/components/youtube-latest.hbs` is generated — never hand-edit it.** Run `pnpm videos:refresh` and commit the result. The fetch is deliberately kept out of `pnpm zip`/`verify` so CI stays hermetic. See README §3.
- **The homepage newsletter card is the only members UI.** There are no portal buttons and no header/footer signup — don't reintroduce them without also re-adding the settings they need. The card itself is members-gated and styled on its own `.gh-home-newsletter-*` rules, not the orphaned `partials/email-subscription.hbs`. See README §3 and §6.
- **The header search toggle *is* wired up** (left-most item) and needs no `config.custom` setting — it is not part of the members UI above. The one bit of theme code it needs is the sodo-search stylesheet warm-up in `default.hbs`, which must stay *after* `{{ghost_head}}` and must keep reading the URL off `data-styles` rather than hardcoding it. Without it Safari flashes an unstyled search popup. The burger menu's scroll lock must also keep releasing on the 768px crossing, or it corrupts the search popup's layout. See README §6.
- **Never put a Ghost content directory inside this repo.** The repo is mounted as the theme itself, and Ghost fills `content/themes/` with symlinks to its bundled themes — which breaks theme activation (`GS030-ASSET-SYM`) *and* `pnpm zip`. The local mirror keeps content in a named Docker volume. See README §10.
- **The local mirror runs one instance per git worktree**, resolved by `scripts/local-instance.mjs` — never hardcode the port, project or container name again. Two traps live in there: `.git` is a *file* in a linked worktree, so the compose `.git` mask needs a generated override, and labelling the content volume makes Compose offer to delete it. See README §10.
- **`local/` must stay excluded from the `zip` task in `gulpfile.js`.** The glob is `**`, which skips dotfiles but not `local/`, and the snapshot is ~14MB. See README §10.
- **`local/theme-settings.json` is the only source for Design & branding values.** They cannot be read from production — the Admin API returns 403 for token auth. See README §10.
- **Check rendered behaviour with `pnpm test:browser`, not with screenshots.** Playwright specs in `test/` run against the local mirror and assert on the DOM and computed styles. Write a failing spec first when fixing a rendering bug. `test/`, `test-results/`, `playwright-report/` and `playwright.config.mjs` must stay excluded from the `zip` task in `gulpfile.js`. See README §11.
- **Ghost's comments iframe can't be styled by the theme, and dark mode needs *three* fixes there, not one.** `color-scheme.js` (1) mirrors `is-dark-mode` onto `.gh-comments` to trip comments-ui's `MutationObserver` — the class is intentionally unstyled; (2) sets `colorScheme` + `backgroundColor` on the srcdoc frame's root, because every element comments-ui renders is transparent and the canvas would otherwise paint white behind white text — the white slab at the end of every post; (3) injects an `!important` accent fallback for the inline-styled "Sign in" link, which is near-black on the dark palette. `getComputedStyle(iframe).colorScheme` reads `dark` whatever happens; only a painted-pixel assertion catches (2). See README §6.1.

## Scope

This repository is a customised fork of the default Ghost theme. Keep changes focused on theme source, generated assets, CI, and repo-level metadata for this repository.

## Commands

Use pnpm for this repo.

```bash
pnpm install --frozen-lockfile
pnpm dev
pnpm verify
pnpm zip
pnpm local          # local Ghost mirror, needed by the browser tests
pnpm test:browser   # Playwright specs in test/
```

Run `pnpm verify` before opening a PR when theme files, generated assets, dependencies, or CI change. It must exit 0.

Run `pnpm test:browser` when changing CSS, theme JavaScript or templates. It is not part of `pnpm verify` — it needs Docker and a seeded mirror.

## Boundaries

- Edit source CSS, JavaScript, Handlebars templates, partials, and package metadata intentionally.
- Keep generated assets/built/ files in sync when source assets change and the repo tracks those outputs.
- Do not commit node_modules/, local Ghost content, generated zip files outside tracked release expectations, or secrets.
- `.env` holds the Ghost Admin API key and is gitignored. Never commit it, never print its contents, and never paste the key into an agent transcript — read it only from inside a script.
- Repo settings, descriptions, and branch rules belong on the GitHub repository; internal clean-repos metadata stays in TryGhost/cleanrepos.
