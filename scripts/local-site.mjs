#!/usr/bin/env node
// Builds and fills a local mirror of the live Ghost site so theme changes can
// be tested against real content without deploying. See README §10.
//
//   node scripts/local-site.mjs snapshot   # live site -> local/snapshot/ (needs .env)
//   node scripts/local-site.mjs wait       # block until the local container answers
//   node scripts/local-site.mjs seed       # local/snapshot/ -> local Ghost
//   node scripts/local-site.mjs status     # what is in the local copy right now
//
// Two auth models are in play, and the split is not incidental:
//   - Live site: Admin API key (JWT). Read-only here; this script never writes
//     to production. The key is read from .env and never printed.
//   - Local site: owner session (cookie), created by this script. Ghost blocks
//     API tokens from db export, custom_theme_settings and routes upload; a
//     session has none of those limits, which is why seeding can do in one pass
//     what deployment has to do by hand (README §5, §8).

import {readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, statSync} from 'node:fs';
import {createHmac} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import path from 'node:path';

import {resolveInstance} from './local-instance.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const localDir = path.join(root, 'local');

// One instance per worktree — container name, port and snapshot location all
// come from the same resolver the compose wrapper uses, so these can never
// drift apart. The snapshot itself is shared: it mirrors production, not a
// branch, so it always resolves to the primary checkout's `local/snapshot/`.
const instance = resolveInstance();
const snapshotDir = instance.snapshotDir;
const snapshotFile = path.join(snapshotDir, 'content.json');
const CONTAINER = instance.container;

// The port has to match what docker-compose.yml published, since Ghost's own
// `url` is built from it — a mismatch means every generated link is wrong.
const LOCAL_PORT = process.env.GHOST_LOCAL_PORT || String(instance.port);
const LOCAL_URL = (process.env.GHOST_LOCAL_URL || `http://localhost:${LOCAL_PORT}`).replace(/\/$/, '');

// Throwaway credentials for the local container's owner account. Not a secret:
// the instance is on localhost, holds a copy of already-public content, and is
// recreated by `pnpm local:reset`.
//
// The password is "adminadmin" rather than "admin" because Ghost enforces a
// 10-character minimum at setup ("Your password must be at least 10 characters
// long") and separately rejects anything it considers insecure — including
// strings containing "ghost", the site title, or the site url.
const OWNER = {
    email: 'admin@dmin.com',
    password: 'adminadmin',
};

const API_VERSION = 'v6.0';

/* ------------------------------------------------------------------ helpers */

const log = (...a) => console.log(...a);
const die = (msg) => {
    console.error(`\n✗ ${msg}`);
    process.exit(1);
};

function loadEnv() {
    // Same contract as scripts/deploy-theme.mjs: real env wins, .env is the
    // local fallback, and the key never leaves this process.
    const env = {};
    const envPath = path.join(root, '.env');
    if (existsSync(envPath)) {
        for (const line of readFileSync(envPath, 'utf8').split('\n')) {
            const trimmed = line.trim();
            if (!trimmed || trimmed.startsWith('#')) continue;
            const idx = trimmed.indexOf('=');
            if (idx === -1) continue;
            env[trimmed.slice(0, idx).trim()] = trimmed.slice(idx + 1).trim();
        }
    }
    const url = process.env.GHOST_URL || env.GHOST_URL;
    const key = process.env.GHOST_ADMIN_KEY || env.GHOST_ADMIN_KEY;
    if (!url || !key) die('Set GHOST_URL and GHOST_ADMIN_KEY in .env (copy .env.example).');
    const [id, secret] = key.split(':');
    if (!id || !secret) die('GHOST_ADMIN_KEY looks malformed (expected "id:secret").');
    return {url: url.replace(/\/$/, ''), id, secret};
}

const b64url = (input) => Buffer.from(input).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');

function signJwt(id, secretHex) {
    const now = Math.floor(Date.now() / 1000);
    const head = b64url(JSON.stringify({alg: 'HS256', typ: 'JWT', kid: id}));
    const body = b64url(JSON.stringify({iat: now, exp: now + 300, aud: '/admin/'}));
    const sig = createHmac('sha256', Buffer.from(secretHex, 'hex'))
        .update(`${head}.${body}`)
        .digest('base64')
        .replace(/=/g, '')
        .replace(/\+/g, '-')
        .replace(/\//g, '_');
    return `${head}.${body}.${sig}`;
}

const themeName = () => JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).name;

function ghostErrors(body) {
    if (!body?.errors) return '';
    return body.errors.map((e) => `${e.message}${e.context ? ` — ${e.context}` : ''}`).join('; ');
}

/* ------------------------------------------------------- live site (read-only) */

function liveClient() {
    const {url, id, secret} = loadEnv();
    return {
        url,
        async get(pathname) {
            const res = await fetch(`${url}${pathname}`, {
                headers: {Authorization: `Ghost ${signJwt(id, secret)}`, 'Accept-Version': API_VERSION},
            });
            const body = await res.json().catch(() => ({}));
            if (!res.ok) die(`GET ${pathname} on live site failed (HTTP ${res.status}): ${ghostErrors(body)}`);
            return body;
        },
    };
}

/* ------------------------------------------------------------- local site (rw) */

function localClient() {
    let cookie = null;
    const headers = (extra = {}) => ({
        'Accept-Version': API_VERSION,
        Origin: LOCAL_URL,
        ...(cookie ? {Cookie: cookie} : {}),
        ...extra,
    });

    const call = async (method, pathname, {json, form, raw = false} = {}) => {
        const init = {method, headers: headers(json ? {'Content-Type': 'application/json'} : {})};
        if (json) init.body = JSON.stringify(json);
        if (form) init.body = form;
        const res = await fetch(`${LOCAL_URL}${pathname}`, init);
        const text = await res.text();
        let body = {};
        try {
            body = text ? JSON.parse(text) : {};
        } catch {
            body = {raw: text};
        }
        return {ok: res.ok, status: res.status, body, res, text: raw ? text : undefined};
    };

    return {
        get url() {
            return LOCAL_URL;
        },
        call,
        async isUp() {
            try {
                const r = await fetch(`${LOCAL_URL}/ghost/api/admin/site/`, {signal: AbortSignal.timeout(4000)});
                return r.ok;
            } catch {
                return false;
            }
        },
        async isSetUp() {
            const {body} = await call('GET', '/ghost/api/admin/authentication/setup/');
            return Boolean(body.setup?.[0]?.status);
        },
        async login(blogTitle) {
            if (!(await this.isSetUp())) {
                log('  creating owner account…');
                const {ok, status, body} = await call('POST', '/ghost/api/admin/authentication/setup/', {
                    json: {
                        setup: [
                            {
                                name: 'Local Dev',
                                email: OWNER.email,
                                password: OWNER.password,
                                blogTitle: blogTitle || 'Local',
                            },
                        ],
                    },
                });
                if (!ok) die(`Owner setup failed (HTTP ${status}): ${ghostErrors(body)}`);
            }
            const {ok, status, body, res} = await call('POST', '/ghost/api/admin/session/', {
                json: {username: OWNER.email, password: OWNER.password},
            });
            if (!ok) die(`Local login failed (HTTP ${status}): ${ghostErrors(body)}`);
            const set = res.headers.getSetCookie?.() ?? [res.headers.get('set-cookie')].filter(Boolean);
            const session = set.map((c) => c.split(';')[0]).find((c) => c.startsWith('ghost-admin-api-session'));
            if (!session) die('Local login succeeded but returned no session cookie.');
            cookie = session;
        },
    };
}

/* --------------------------------------------------------------- url rewriting */

// Ghost object storage lays images out as
//   https://storage.ghost.io/c/<a>/<b>/<site-uuid>/content/images/...
// while a self-hosted/served path is just <site>/content/images/... Both have to
// collapse to the local origin so the copy serves its own files and works offline.
const STORAGE_RE = /https?:\/\/storage\.ghost\.io\/c\/[^/]+\/[^/]+\/[^/]+\/content\//g;

function makeRewriter(snapshot, target = LOCAL_URL) {
    const hosts = [...new Set([snapshot.source, snapshot.site?.url].filter(Boolean).map((u) => u.replace(/\/$/, '')))];
    return function rewrite(value) {
        if (typeof value !== 'string' || !value) return value;
        let out = value.replace(STORAGE_RE, `${target}/content/`);
        for (const host of hosts) out = out.split(host).join(target);
        return out;
    };
}

// Every string that can carry a URL, so the image sweep and the rewrite agree.
function* urlBearingStrings(snapshot) {
    for (const p of [...snapshot.posts, ...snapshot.pages]) {
        yield* [p.lexical, p.html, p.feature_image, p.og_image, p.twitter_image, p.codeinjection_head, p.codeinjection_foot];
    }
    for (const t of snapshot.tags) yield* [t.feature_image, t.og_image, t.twitter_image];
    if (snapshot.owner) yield* [snapshot.owner.profile_image, snapshot.owner.cover_image];
    for (const v of Object.values(snapshot.settings || {})) yield v;
    for (const v of Object.values(snapshot.theme_settings || {})) yield v;
}

// url -> path relative to Ghost's content dir ("content/images/2026/08/x.jpeg")
function collectAssets(snapshot) {
    const assets = new Map();
    const hosts = [...new Set([snapshot.source, snapshot.site?.url].filter(Boolean).map((u) => u.replace(/\/$/, '')))];
    const patterns = [
        STORAGE_RE,
        ...hosts.map((h) => new RegExp(`${h.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/content/`, 'g')),
    ];
    for (const str of urlBearingStrings(snapshot)) {
        if (typeof str !== 'string') continue;
        for (const re of patterns) {
            re.lastIndex = 0;
            let m;
            while ((m = re.exec(str)) !== null) {
                // Take everything up to the first character that cannot be in a URL.
                const rest = str.slice(m.index + m[0].length).match(/^[^"'\\\s)<>]+/);
                if (!rest) continue;
                const rel = `content/${decodeURIComponent(rest[0])}`;
                // Skip Ghost's own derivatives (content/images/size/w600/…). They
                // are regenerated from the original on first request, and mirroring
                // them would bake in whatever sizes the *live* theme asked for.
                if (rel.startsWith('content/images/size/')) continue;
                assets.set(`${m[0]}${rest[0]}`, rel);
            }
        }
    }
    return assets;
}

/* -------------------------------------------------------------------- snapshot */

const SETTINGS_MIRRORED = [
    'title', 'description', 'logo', 'icon', 'cover_image', 'accent_color',
    'navigation', 'secondary_navigation', 'timezone', 'locale',
    'meta_title', 'meta_description', 'og_image', 'og_title', 'og_description',
    'twitter_image', 'twitter_title', 'twitter_description', 'facebook', 'twitter',
    'codeinjection_head', 'codeinjection_foot',
];

async function snapshot() {
    const live = liveClient();
    log(`Mirroring ${live.url} → local/snapshot/`);

    const site = (await live.get('/ghost/api/admin/site/')).site;
    const settingsRaw = (await live.get('/ghost/api/admin/settings/')).settings || [];
    const settings = Object.fromEntries(
        settingsRaw.filter((s) => SETTINGS_MIRRORED.includes(s.key)).map((s) => [s.key, s.value])
    );
    const users = (await live.get('/ghost/api/admin/users/?limit=all&include=roles')).users || [];
    const tags = (await live.get('/ghost/api/admin/tags/?limit=all&include=count.posts')).tags || [];
    const posts =
        (await live.get('/ghost/api/admin/posts/?limit=all&formats=lexical,html&include=tags,authors')).posts || [];
    const pages =
        (await live.get('/ghost/api/admin/pages/?limit=all&formats=lexical,html&include=tags,authors')).pages || [];

    // The owner drives bylines and /author/<slug>/, so it is worth mirroring —
    // minus the email address, which the local instance has its own value for.
    const src = users.find((u) => (u.roles || []).some((r) => r.name === 'Owner')) || users[0] || null;
    const owner = src && {
        name: src.name,
        slug: src.slug,
        bio: src.bio,
        website: src.website,
        location: src.location,
        facebook: src.facebook,
        twitter: src.twitter,
        profile_image: src.profile_image,
        cover_image: src.cover_image,
    };

    const snap = {
        source: live.url,
        fetched_at: new Date().toISOString(),
        ghost_version: site.version,
        site,
        settings,
        owner,
        tags,
        posts,
        pages,
    };

    mkdirSync(snapshotDir, {recursive: true});

    const assets = collectAssets(snap);
    snap.assets = Object.fromEntries(assets);
    writeFileSync(snapshotFile, JSON.stringify(snap, null, 2));

    log(`  ${posts.length} posts, ${pages.length} pages, ${tags.length} tags, ${Object.keys(settings).length} settings`);
    log(`  ${assets.size} images/files referenced — downloading…`);

    let downloaded = 0;
    let skipped = 0;
    let failed = 0;
    const entries = [...assets];
    const workers = Array.from({length: 8}, async () => {
        for (;;) {
            const next = entries.pop();
            if (!next) return;
            const [url, rel] = next;
            const dest = path.join(snapshotDir, rel);
            if (existsSync(dest)) {
                skipped++;
                continue;
            }
            try {
                const res = await fetch(url);
                if (!res.ok) throw new Error(`HTTP ${res.status}`);
                mkdirSync(path.dirname(dest), {recursive: true});
                writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
                downloaded++;
            } catch (err) {
                failed++;
                console.warn(`    ! ${rel}: ${err.message}`);
            }
        }
    });
    await Promise.all(workers);

    log(`  downloaded ${downloaded}, already present ${skipped}${failed ? `, failed ${failed}` : ''}`);
    log(`\n✓ Snapshot written to local/snapshot/. Next: pnpm local:seed`);
}

/* ------------------------------------------------------------------------ seed */

const POST_FIELDS = [
    'title', 'slug', 'lexical', 'feature_image', 'feature_image_alt', 'feature_image_caption',
    'featured', 'status', 'visibility', 'created_at', 'published_at', 'custom_excerpt',
    'codeinjection_head', 'codeinjection_foot', 'custom_template', 'canonical_url',
    'meta_title', 'meta_description', 'og_image', 'og_title', 'og_description',
    'twitter_image', 'twitter_title', 'twitter_description',
];

async function seed() {
    const ifEmpty = process.argv.includes('--if-empty');

    if (!existsSync(snapshotFile)) {
        die('No snapshot found. Run "pnpm local:snapshot" first (it needs .env).');
    }
    const snap = JSON.parse(readFileSync(snapshotFile, 'utf8'));
    const local = localClient();

    if (!(await local.isUp())) {
        die(`Nothing answering at ${LOCAL_URL}. Run "pnpm local:up" first.`);
    }

    log(`Seeding ${LOCAL_URL} from a snapshot of ${snap.source} taken ${snap.fetched_at}`);
    if (snap.ghost_version && !snap.ghost_version.startsWith(ghostImageVersion())) {
        console.warn(
            `  ! Live Ghost is ${snap.ghost_version} but local/docker-compose.yml pins ${ghostImageVersion()}. ` +
                'Bump the image tag to keep the copy faithful.'
        );
    }

    await local.login(snap.settings?.title);

    if (ifEmpty && (await isAlreadySeeded(local, snap))) {
        log('  already seeded — nothing to do.');
        return;
    }

    // Copy mirrored files into Ghost's content dir. Ghost serves anything under
    // content/images by path and derives its responsive sizes from the original
    // on request, so dropping the files in is enough — no uploads needed.
    copyAssets();

    // A fresh Ghost seeds its own demo posts, pages and tags. They are not part
    // of the mirror, so they go. This only ever runs against LOCAL_URL.
    await wipeContent(local);

    const rewrite = makeRewriter(snap);

    // Theme first: custom settings can only be written for the active theme.
    await activateTheme(local);
    await applySettings(local, snap, rewrite);
    await applyOwner(local, snap, rewrite);
    const tagsBySlug = await createTags(local, snap, rewrite);
    await createContent(local, snap, rewrite, tagsBySlug, 'posts');
    await createContent(local, snap, rewrite, tagsBySlug, 'pages');
    await applyThemeSettings(local);
    await uploadRoutes(local);

    log(`\n✓ Local copy ready: ${LOCAL_URL}`);
    log(`  Ghost Admin: ${LOCAL_URL}/ghost/  (${OWNER.email} / ${OWNER.password})`);
    log('  Edit any .hbs and refresh — Ghost runs in development mode, so templates are not cached.');
    log('  CSS: run "pnpm dev" alongside this to rebuild assets/built/ on save.');
}

function ghostImageVersion() {
    const compose = readFileSync(path.join(localDir, 'docker-compose.yml'), 'utf8');
    return compose.match(/image:\s*ghost:([\d.]+)/)?.[1] ?? '';
}

async function isAlreadySeeded(local, snap) {
    const slug = snap.posts.find((p) => p.status === 'published')?.slug;
    if (!slug) return false;
    const {body} = await local.call('GET', `/ghost/api/admin/posts/slug/${slug}/?fields=id`);
    return Boolean(body.posts?.[0]);
}

// The mirrored files have to end up inside the content volume owned by the user
// Ghost runs as, or Ghost cannot write its generated size variants alongside
// them. Copying from within the container (which is already `node`) gets the
// ownership right without needing root or a host-side bind mount.
function copyAssets() {
    const from = path.join(snapshotDir, 'content');
    if (!existsSync(from)) {
        console.warn('  ! No mirrored files in the snapshot — images will 404 locally.');
        return;
    }
    try {
        execFileSync('docker', ['exec', CONTAINER, 'cp', '-r', '/snapshot/content/.', '/var/lib/ghost/content/'], {
            stdio: 'pipe',
        });
    } catch (err) {
        const detail = (err.stderr?.toString() || err.message).trim();
        die(`Could not copy mirrored files into the container: ${detail}`);
    }
    log(`  copied ${countFiles(from)} files into the content volume`);
}

function countFiles(dir) {
    let n = 0;
    for (const entry of readdirSync(dir)) {
        const p = path.join(dir, entry);
        n += statSync(p).isDirectory() ? countFiles(p) : 1;
    }
    return n;
}

async function wipeContent(local) {
    const removed = {posts: 0, pages: 0, tags: 0};
    for (const type of ['posts', 'pages']) {
        const {body} = await local.call('GET', `/ghost/api/admin/${type}/?limit=all&fields=id,slug`);
        for (const item of body[type] || []) {
            const r = await local.call('DELETE', `/ghost/api/admin/${type}/${item.id}/`);
            if (r.ok) removed[type]++;
        }
    }
    const {body: tagBody} = await local.call('GET', '/ghost/api/admin/tags/?limit=all&fields=id,slug');
    for (const tag of tagBody.tags || []) {
        const r = await local.call('DELETE', `/ghost/api/admin/tags/${tag.id}/`);
        if (r.ok) removed.tags++;
    }
    if (removed.posts || removed.pages || removed.tags) {
        log(`  cleared existing content: ${removed.posts} posts, ${removed.pages} pages, ${removed.tags} tags`);
    }
}

async function activateTheme(local) {
    const name = themeName();
    const {ok, status, body} = await local.call('PUT', `/ghost/api/admin/themes/${name}/activate/`);
    if (!ok) {
        // Ghost runs gscan on activation and returns the failures in errors[].details.
        // Print them — "not compatible or contains errors" alone is unactionable.
        for (const err of body.errors ?? []) {
            for (const d of err.details?.errors ?? []) {
                console.error(`    [${d.code ?? d.rule}] ${String(d.rule ?? '').replace(/<[^>]+>/g, '')}`);
                for (const f of d.failures ?? []) {
                    console.error(`      ${f.ref ?? '?'}: ${String(f.message ?? '').replace(/<[^>]+>/g, '')}`);
                }
            }
        }
        die(
            `Could not activate theme "${name}" (HTTP ${status}): ${ghostErrors(body)}\n` +
                '  Run "pnpm verify" to reproduce this against the built zip.'
        );
    }
    const theme = body.themes?.[0];
    const errors = theme?.gscan_errors?.length ?? theme?.errors?.length ?? 0;
    log(`  activated theme "${theme?.name}"${errors ? ` (gscan errors: ${errors})` : ''}`);
}

async function applySettings(local, snap, rewrite) {
    const settings = Object.entries(snap.settings || {}).map(([key, value]) => ({key, value: rewrite(value)}));
    // The live site is in private mode; a local copy behind a password is just
    // friction, so the mirror is deliberately public.
    settings.push({key: 'is_private', value: false});

    const attempt = async (batch) => local.call('PUT', '/ghost/api/admin/settings/', {json: {settings: batch}});
    const first = await attempt(settings);
    if (first.ok) {
        log(`  applied ${settings.length} settings`);
        return;
    }
    // A single rejected key fails the whole batch, so fall back to one at a time
    // and name the ones Ghost refused rather than losing all of them.
    let applied = 0;
    const rejected = [];
    for (const s of settings) {
        const r = await attempt([s]);
        if (r.ok) applied++;
        else rejected.push(`${s.key} (${ghostErrors(r.body) || `HTTP ${r.status}`})`);
    }
    log(`  applied ${applied}/${settings.length} settings`);
    for (const r of rejected) console.warn(`    ! skipped ${r}`);
}

async function applyOwner(local, snap, rewrite) {
    if (!snap.owner) return;
    const {body} = await local.call('GET', '/ghost/api/admin/users/me/');
    const me = body.users?.[0];
    if (!me) return;
    const payload = {...me};
    for (const [k, v] of Object.entries(snap.owner)) payload[k] = rewrite(v);
    const r = await local.call('PUT', `/ghost/api/admin/users/${me.id}/`, {json: {users: [payload]}});
    if (r.ok) log(`  owner profile set to "${snap.owner.name}" (/author/${snap.owner.slug}/)`);
    else console.warn(`    ! owner profile not applied: ${ghostErrors(r.body) || `HTTP ${r.status}`}`);
}

async function createTags(local, snap, rewrite) {
    const bySlug = new Map();
    for (const tag of snap.tags) {
        const payload = {
            name: tag.name,
            slug: tag.slug,
            description: tag.description,
            feature_image: rewrite(tag.feature_image),
            visibility: tag.visibility,
            accent_color: tag.accent_color,
            meta_title: tag.meta_title,
            meta_description: tag.meta_description,
        };
        const r = await local.call('POST', '/ghost/api/admin/tags/', {json: {tags: [payload]}});
        if (r.ok) bySlug.set(tag.slug, r.body.tags[0].id);
        else console.warn(`    ! tag ${tag.slug}: ${ghostErrors(r.body) || `HTTP ${r.status}`}`);
    }
    log(`  created ${bySlug.size}/${snap.tags.length} tags`);
    return bySlug;
}

async function createContent(local, snap, rewrite, tagsBySlug, type) {
    const items = snap[type] || [];
    let created = 0;
    const failures = [];
    for (const item of items) {
        const payload = {};
        for (const field of POST_FIELDS) {
            if (item[field] === undefined) continue;
            payload[field] = rewrite(item[field]);
        }
        // Match by id where the tag was just created, so Ghost reuses it rather
        // than resolving by name and risking a duplicate.
        payload.tags = (item.tags || []).map((t) =>
            tagsBySlug.has(t.slug) ? {id: tagsBySlug.get(t.slug)} : {slug: t.slug, name: t.name}
        );
        const r = await local.call('POST', `/ghost/api/admin/${type}/`, {json: {[type]: [payload]}});
        if (r.ok) {
            created++;
        } else {
            failures.push(`${item.slug}: ${ghostErrors(r.body) || `HTTP ${r.status}`}`);
        }
    }
    log(`  created ${created}/${items.length} ${type}`);
    for (const f of failures) console.warn(`    ! ${f}`);
}

async function applyThemeSettings(local) {
    const file = path.join(localDir, 'theme-settings.json');
    if (!existsSync(file)) return;
    const raw = JSON.parse(readFileSync(file, 'utf8'));
    const declared = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).config?.custom ?? {};
    const settings = Object.entries(raw)
        .filter(([key]) => key !== '//')
        .filter(([key]) => {
            if (declared[key]) return true;
            console.warn(`    ! "${key}" is not declared in package.json config.custom — skipping`);
            return false;
        })
        .map(([key, value]) => ({key, value}));

    const r = await local.call('PUT', '/ghost/api/admin/custom_theme_settings/', {
        json: {custom_theme_settings: settings},
    });
    if (r.ok) log(`  applied ${settings.length} theme settings from local/theme-settings.json`);
    else console.warn(`    ! theme settings not applied: ${ghostErrors(r.body) || `HTTP ${r.status}`}`);
}

async function uploadRoutes(local) {
    const file = path.join(root, 'routes.yaml');
    if (!existsSync(file)) return;
    const form = new FormData();
    form.append('routes', new Blob([readFileSync(file)], {type: 'application/yaml'}), 'routes.yaml');
    const r = await local.call('POST', '/ghost/api/admin/settings/routes/yaml/', {form});
    // Session auth clears the 403 that blocks the same call against production
    // (README §5) — locally, routes.yaml is just part of the seed.
    if (r.ok) log('  uploaded routes.yaml (/txt/ is live)');
    else console.warn(`    ! routes.yaml not uploaded: ${ghostErrors(r.body) || `HTTP ${r.status}`}`);
}

/* ------------------------------------------------------------- wait / status */

async function wait() {
    const local = localClient();
    const deadline = Date.now() + 180_000;
    process.stdout.write(`Waiting for ${LOCAL_URL} `);
    // Two consecutive hits: during a recreate the outgoing container can still be
    // holding the port, and a single 200 from it would let seeding start too early.
    let streak = 0;
    while (Date.now() < deadline) {
        streak = (await local.isUp()) ? streak + 1 : 0;
        if (streak >= 2) {
            log(' up.');
            return;
        }
        process.stdout.write('.');
        await new Promise((r) => setTimeout(r, 2000));
    }
    log('');
    die('Timed out. Check "docker compose -f local/docker-compose.yml logs".');
}

async function status() {
    const local = localClient();
    if (!(await local.isUp())) die(`Nothing answering at ${LOCAL_URL}. Run "pnpm local:up".`);
    const site = (await local.call('GET', '/ghost/api/admin/site/')).body.site;
    log(`Local Ghost ${site.version} at ${LOCAL_URL} — "${site.title}"`);
    if (!(await local.isSetUp())) {
        log('  not seeded yet. Run "pnpm local:seed".');
        return;
    }
    await local.login();
    for (const type of ['posts', 'pages', 'tags']) {
        const {body} = await local.call('GET', `/ghost/api/admin/${type}/?limit=1&fields=id`);
        log(`  ${type}: ${body.meta?.pagination?.total ?? 0}`);
    }
    const {body: themes} = await local.call('GET', '/ghost/api/admin/themes/');
    const active = (themes.themes || []).find((t) => t.active);
    log(`  active theme: ${active?.name}`);
    log(`  admin: ${LOCAL_URL}/ghost/  (${OWNER.email} / ${OWNER.password})`);
    if (existsSync(snapshotFile)) {
        const snap = JSON.parse(readFileSync(snapshotFile, 'utf8'));
        log(`  snapshot: ${snap.source} @ ${snap.fetched_at}`);
    }
}

/* ---------------------------------------------------------------------- main */

const commands = {snapshot, seed, wait, status};
const cmd = process.argv[2];
if (!commands[cmd]) {
    console.error(`Usage: node scripts/local-site.mjs <${Object.keys(commands).join('|')}>`);
    process.exit(1);
}
await commands[cmd]();
