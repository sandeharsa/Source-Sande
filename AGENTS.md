# AGENTS.md

## Read this first

**Before making any change, read the "Theme Specification" section at the top of [README.md](README.md).** It is the authoritative record of how this theme deviates from upstream Ghost Source, and it documents constraints that are not discoverable from the code alone. If your change alters anything described there, update that section in the same commit.

Non-obvious constraints that have already caused breakage — do not rediscover these the hard way:

- **`gscan --fatal` is not a gate.** It exits 0 on `level: "error"` / `fatal: false` findings. Gate with `pnpm verify`. See README §9.
- **Every `config.custom` setting must be referenced from a *reachable* template.** A reference inside an orphaned partial does not count. See README §7.
- **`routes.yaml` cannot be uploaded via the Admin API** (403); it is a manual step in Ghost Admin, separate from uploading the theme. See README §5.
- **`/txt/` must stay a `channel`, not a `collection`** — a collection rewrites existing post permalinks. `/mov/` and `mov.hbs` were removed; video lives on YouTube. See README §5.
- **`/jpeg/` and `/readme/` are Ghost pages, not routes.** Do not add routes for them. See README §5.
- **The writing filter is duplicated in three places** — `partials/components/home-hero.hbs`, `partials/components/home-writing.hbs` and `routes.yaml`; change all three. There is no video filter any more. See README §2.
- **`partials/components/youtube-latest.hbs` is generated — never hand-edit it.** Run `pnpm videos:refresh` and commit the result. The fetch is deliberately kept out of `pnpm zip`/`verify` so CI stays hermetic. See README §3.
- **The theme has no members/subscribe UI.** Don't reintroduce signup forms, portal buttons, or the search toggle without also re-adding the settings they need. See README §6.

## Scope

This repository is a customised fork of the default Ghost theme. Keep changes focused on theme source, generated assets, CI, and repo-level metadata for this repository.

## Commands

Use pnpm for this repo.

```bash
pnpm install --frozen-lockfile
pnpm dev
pnpm verify
pnpm zip
```

Run `pnpm verify` before opening a PR when theme files, generated assets, dependencies, or CI change. It must exit 0.

## Boundaries

- Edit source CSS, JavaScript, Handlebars templates, partials, and package metadata intentionally.
- Keep generated assets/built/ files in sync when source assets change and the repo tracks those outputs.
- Do not commit node_modules/, local Ghost content, generated zip files outside tracked release expectations, or secrets.
- `.env` holds the Ghost Admin API key and is gitignored. Never commit it, never print its contents, and never paste the key into an agent transcript — read it only from inside a script.
- Repo settings, descriptions, and branch rules belong on the GitHub repository; internal clean-repos metadata stays in TryGhost/cleanrepos.
