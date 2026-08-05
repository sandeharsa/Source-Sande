#!/usr/bin/env node
// Deploys the built theme zip to a Ghost site via the Admin API, and
// optionally syncs routes.yaml. Reads credentials from .env (gitignored) —
// never pass the API key on the command line or print it.
//
// Usage:
//   node scripts/deploy-theme.mjs upload-theme
//   node scripts/deploy-theme.mjs activate-theme
//   node scripts/deploy-theme.mjs fetch-routes      # downloads live routes.yaml -> routes.local.yaml for review
//   node scripts/deploy-theme.mjs upload-routes      # uploads routes.local.yaml (review it first!)

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createHmac } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

function loadEnv() {
    // Real environment variables win, so CI can pass secrets without ever
    // writing the Admin key to disk in the runner. Locally, .env is the source.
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
    const GHOST_URL = process.env.GHOST_URL || env.GHOST_URL;
    const GHOST_ADMIN_KEY = process.env.GHOST_ADMIN_KEY || env.GHOST_ADMIN_KEY;
    if (!GHOST_URL || !GHOST_ADMIN_KEY) {
        console.error('Set GHOST_URL and GHOST_ADMIN_KEY, via environment variables or .env.');
        console.error('Locally: copy .env.example to .env and fill in your Ghost Admin API key.');
        process.exit(1);
    }
    const [id, secret] = GHOST_ADMIN_KEY.split(':');
    if (!id || !secret) {
        console.error('GHOST_ADMIN_KEY looks malformed (expected "id:secret").');
        process.exit(1);
    }
    return { url: GHOST_URL.replace(/\/$/, ''), id, secret };
}

function base64url(input) {
    return Buffer.from(input).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function signJwt(id, secretHex) {
    const header = { alg: 'HS256', typ: 'JWT', kid: id };
    const now = Math.floor(Date.now() / 1000);
    const payload = { iat: now, exp: now + 300, aud: '/admin/' };
    const encodedHeader = base64url(JSON.stringify(header));
    const encodedPayload = base64url(JSON.stringify(payload));
    const signingInput = `${encodedHeader}.${encodedPayload}`;
    const signature = createHmac('sha256', Buffer.from(secretHex, 'hex'))
        .update(signingInput)
        .digest('base64')
        .replace(/=/g, '')
        .replace(/\+/g, '-')
        .replace(/\//g, '_');
    return `${signingInput}.${signature}`;
}

function themeName() {
    return JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).name;
}

function zipPathFor(name) {
    const zipPath = path.join(root, 'dist', `${name}.zip`);
    if (!existsSync(zipPath)) {
        console.error(`Zip not found at ${zipPath}. Run "pnpm zip" first.`);
        process.exit(1);
    }
    return zipPath;
}

const stripHtml = (s) => String(s ?? '').replace(/<[^>]+>/g, '');

// Validates the built zip with gscan — the same engine Ghost runs server-side.
// Gate on results.error.length, NOT hasFatalErrors / `gscan --fatal`: rule
// violations like GS100-NO-UNUSED-CUSTOM-THEME-SETTING are level "error" but
// fatal:false, so a --fatal-based check exits 0 and lets them through to Ghost.
async function verifyZip({ quiet = false } = {}) {
    const gscan = require('gscan');
    const { versions } = require('gscan/lib/utils');
    const name = themeName();
    const zipPath = zipPathFor(name);

    const checked = await gscan.checkZip({ path: zipPath, name }, { checkVersion: versions.default });
    const { results } = gscan.format(checked, { checkVersion: versions.default });

    const render = (items, label) => {
        if (!items.length) return;
        console.log(`\n${label}:`);
        for (const item of items) {
            console.log(`  - [${item.code ?? item.rule}] ${stripHtml(item.rule)}`);
            for (const f of item.failures ?? []) {
                console.log(`      ${f.ref ?? '?'}: ${stripHtml(f.message) || '(no detail given by gscan)'}`);
            }
        }
    };

    render(results.error, 'ERRORS');
    if (!quiet) render(results.warning, 'WARNINGS');

    if (results.error.length) {
        console.error(`\n✗ gscan found ${results.error.length} error(s) in ${name}.zip — refusing to upload.`);
        console.error('  Fix the above, re-run "pnpm zip", then retry. Override with --force if you truly intend to ship this.');
        return false;
    }
    console.log(`\n✓ gscan clean: ${name}.zip is compatible with Ghost ${versions[versions.default].major}.`);
    return true;
}

async function verify() {
    const ok = await verifyZip();
    if (!ok) process.exit(1);
}

async function uploadTheme({ url, id, secret }) {
    const force = process.argv.includes('--force');
    const ok = await verifyZip({ quiet: true });
    if (!ok && !force) process.exit(1);
    if (!ok && force) console.warn('\n! --force given: uploading despite gscan errors.\n');

    const name = themeName();
    const zipPath = zipPathFor(name);
    const jwt = signJwt(id, secret);
    const form = new FormData();
    form.append('file', new Blob([readFileSync(zipPath)], { type: 'application/zip' }), `${name}.zip`);

    const res = await fetch(`${url}/ghost/api/admin/themes/upload/`, {
        method: 'POST',
        headers: { Authorization: `Ghost ${jwt}` },
        body: form,
    });
    const raw = await res.text();
    console.log(`HTTP ${res.status} ${res.headers.get('content-type') ?? ''}`);
    let body;
    try {
        body = JSON.parse(raw);
    } catch {
        console.error('Non-JSON response body:\n', raw);
        process.exit(1);
    }
    if (!res.ok) {
        console.error('Upload failed:', JSON.stringify(body, null, 2));
        process.exit(1);
    }
    const theme = body.themes?.[0];
    console.log(`Uploaded theme "${theme?.name}". Active: ${theme?.active}. Warnings: ${theme?.warnings?.length ?? 0}, Errors: ${theme?.errors?.length ?? 0}`);
    if (theme?.errors?.length) console.log(JSON.stringify(theme.errors, null, 2));
}

async function activateTheme({ url, id, secret }) {
    const name = themeName();
    const jwt = signJwt(id, secret);
    const res = await fetch(`${url}/ghost/api/admin/themes/${name}/activate/`, {
        method: 'PUT',
        headers: { Authorization: `Ghost ${jwt}` },
    });
    const body = await res.json();
    if (!res.ok) {
        console.error('Activate failed:', JSON.stringify(body, null, 2));
        process.exit(1);
    }
    console.log(`Activated theme "${body.themes?.[0]?.name}".`);
}

async function fetchRoutes({ url, id, secret }) {
    const jwt = signJwt(id, secret);
    const res = await fetch(`${url}/ghost/api/admin/settings/routes/yaml/`, {
        headers: { Authorization: `Ghost ${jwt}` },
    });
    if (!res.ok) {
        console.error('Fetch routes failed:', res.status, await res.text());
        process.exit(1);
    }
    const text = await res.text();
    writeFileSync(path.join(root, 'routes.local.yaml'), text);
    console.log('Wrote live routes.yaml to routes.local.yaml — review before editing/uploading.');
}

async function uploadRoutes({ url, id, secret }) {
    const localPath = path.join(root, 'routes.local.yaml');
    if (!existsSync(localPath)) {
        console.error('routes.local.yaml not found. Run "fetch-routes" first, review, then edit it.');
        process.exit(1);
    }
    const jwt = signJwt(id, secret);
    const form = new FormData();
    form.append('routes', new Blob([readFileSync(localPath)], { type: 'application/yaml' }), 'routes.yaml');
    const res = await fetch(`${url}/ghost/api/admin/settings/routes/yaml/`, {
        method: 'POST',
        headers: { Authorization: `Ghost ${jwt}` },
        body: form,
    });
    if (!res.ok) {
        console.error('Upload routes failed:', res.status, await res.text());
        if (res.status === 403) {
            console.error(
                '\nGhost restricts routes.yaml uploads to a logged-in Owner/Admin session —\n' +
                'Admin API keys cannot use this endpoint (GET works, POST does not).\n' +
                'Upload routes.yaml by hand: Ghost Admin -> Settings -> Advanced -> Labs -> Routes.'
            );
        }
        process.exit(1);
    }
    console.log('routes.yaml uploaded.');
}

const cmd = process.argv[2];

// verify is purely local — it must not require .env or any credentials.
const commands = {
    verify: { fn: verify, needsAuth: false },
    'upload-theme': { fn: uploadTheme, needsAuth: true },
    'activate-theme': { fn: activateTheme, needsAuth: true },
    'fetch-routes': { fn: fetchRoutes, needsAuth: true },
    'upload-routes': { fn: uploadRoutes, needsAuth: true },
};

if (!commands[cmd]) {
    console.error(`Usage: node scripts/deploy-theme.mjs <${Object.keys(commands).join('|')}> [--force]`);
    process.exit(1);
}

const { fn, needsAuth } = commands[cmd];
await fn(needsAuth ? loadEnv() : undefined);
