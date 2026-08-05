#!/usr/bin/env node
//
// Bakes the latest YouTube uploads into a generated Handlebars partial.
//
// Why build time and not runtime: a Ghost theme is server-rendered Handlebars
// with no server-side fetch, and YouTube's feed endpoint sends no
// Access-Control-Allow-Origin header, so the browser cannot read it either.
// Fetching here and committing the result keeps the homepage free of API keys,
// third-party proxies and client-side JS.
//
// Deliberately not wired into `pnpm zip` / `pnpm verify` — CI must stay
// hermetic. Run it explicitly with `pnpm videos:refresh` and commit the result.
//
// Usage: node scripts/fetch-youtube.mjs [--count N] [--check]
//   --check  exit 1 if the generated partial is out of date, write nothing

import {readFile, writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';

const CHANNEL_ID = 'UC8Cdr0w20qVlk7dvKVUTdtw';
const CHANNEL_HANDLE = 'sandeharsa';
const DEFAULT_COUNT = 3;
const BLURB_MAX = 160;

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_FILE = path.join(ROOT, 'partials', 'components', 'youtube-latest.hbs');
const FEED_URL = `https://www.youtube.com/feeds/videos.xml?channel_id=${CHANNEL_ID}`;

// --- tiny Atom reader -------------------------------------------------------
// The feed is a fixed, machine-generated shape, so a full XML parser (and the
// dependency it would add) buys nothing here.

const XML_ENTITIES = {amp: '&', lt: '<', gt: '>', quot: '"', apos: '\''};

function decodeXml(value) {
    return value.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (match, entity) => {
        if (entity[0] === '#') {
            const code = entity[1] === 'x' || entity[1] === 'X'
                ? parseInt(entity.slice(2), 16)
                : parseInt(entity.slice(1), 10);
            return Number.isFinite(code) ? String.fromCodePoint(code) : match;
        }
        const named = XML_ENTITIES[entity.toLowerCase()];
        return named === undefined ? match : named;
    });
}

function tagText(xml, tag) {
    const match = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`).exec(xml);
    return match ? decodeXml(match[1]).trim() : '';
}

function parseFeed(xml) {
    return [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map(([, entry]) => ({
        id: tagText(entry, 'yt:videoId'),
        title: tagText(entry, 'title'),
        published: tagText(entry, 'published'),
        description: tagText(entry, 'media:description')
    })).filter(video => video.id && video.title);
}

// --- formatting -------------------------------------------------------------

function toBlurb(description) {
    const firstParagraph = description.split(/\n\s*\n/)[0] || '';
    const text = firstParagraph
        .replace(/\s*\n\s*/g, ' ')
        .replace(/https?:\/\/\S+/g, '')
        // Leading decoration: YouTube descriptions often open with an emoji.
        .replace(/^[^\p{L}\p{N}"'(]+/u, '')
        .replace(/\s{2,}/g, ' ')
        .trim();

    if (text.length <= BLURB_MAX) {
        return text;
    }
    const clipped = text.slice(0, BLURB_MAX);
    const lastSpace = clipped.lastIndexOf(' ');
    return `${(lastSpace > 40 ? clipped.slice(0, lastSpace) : clipped).replace(/[\s.,;:—-]+$/, '')}…`;
}

function escapeHtml(value) {
    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;')
        // The output is parsed by Handlebars, so neutralise anything that could
        // be read as an expression if a video title ever contains braces.
        .replace(/\{\{/g, '&#123;&#123;');
}

async function bestThumbnail(id) {
    // maxresdefault is the only high-res variant in a true 16:9 crop, but it is
    // absent for some uploads — probe rather than risk a broken image.
    const maxres = `https://i.ytimg.com/vi/${id}/maxresdefault.jpg`;
    try {
        const response = await fetch(maxres, {method: 'HEAD'});
        if (response.ok) {
            return {
                src: maxres,
                srcset: `https://i.ytimg.com/vi/${id}/mqdefault.jpg 320w, ${maxres} 1280w`
            };
        }
    } catch {
        // Fall through to the variant that always exists.
    }
    // hqdefault is 4:3 with letterboxing; .gh-home-video-thumb crops it to fill.
    return {src: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`, srcset: ''};
}

function renderTile(video) {
    const title = escapeHtml(video.title);
    const blurb = escapeHtml(video.blurb);
    const date = video.published.slice(0, 10);
    const srcset = video.thumb.srcset
        ? `\n                    srcset="${video.thumb.srcset}"
                    sizes="(max-width: 767px) 100vw, (max-width: 1399px) 31vw, 420px"`
        : '';

    return `        <a class="gh-home-video-tile" href="https://www.youtube.com/watch?v=${video.id}" target="_blank" rel="noopener">
            <div class="gh-home-video-thumb-wrap">
                <img class="gh-home-video-thumb"
                    src="${video.thumb.src}"${srcset}
                    width="1280" height="720"
                    loading="lazy" decoding="async"
                    alt="${title}">
                <span class="gh-home-video-play" aria-hidden="true"></span>
            </div>
            <div class="gh-home-video-meta">
                <h3 class="gh-home-video-title is-title">${title}</h3>
                <time class="gh-home-video-date" datetime="${date}">${new Date(video.published).toLocaleDateString('en-GB', {month: 'long', year: 'numeric', timeZone: 'UTC'})}</time>
${blurb ? `                <p class="gh-home-video-excerpt is-body">${blurb}</p>\n` : ''}            </div>
        </a>`;
}

function renderPartial(videos) {
    return `{{!-- GENERATED FILE — DO NOT EDIT.
    Written by scripts/fetch-youtube.mjs from the YouTube feed for
    @${CHANNEL_HANDLE} (channel ${CHANNEL_ID}). Regenerate with:

        pnpm videos:refresh

    Included by partials/components/home-videos.hbs. --}}
${videos.map(renderTile).join('\n')}
`;
}

// --- main -------------------------------------------------------------------

async function main() {
    const args = process.argv.slice(2);
    const checkOnly = args.includes('--check');
    const countFlag = args.indexOf('--count');
    const count = countFlag === -1 ? DEFAULT_COUNT : Number(args[countFlag + 1]);

    if (!Number.isInteger(count) || count < 1) {
        throw new Error(`--count must be a positive integer, got "${args[countFlag + 1]}"`);
    }

    const response = await fetch(FEED_URL, {headers: {'user-agent': 'source-sande-theme-build'}});
    if (!response.ok) {
        throw new Error(`Feed request failed: ${response.status} ${response.statusText}`);
    }

    const videos = parseFeed(await response.text()).slice(0, count);
    if (videos.length < count) {
        throw new Error(`Feed returned ${videos.length} usable entries, expected ${count}`);
    }

    for (const video of videos) {
        video.blurb = toBlurb(video.description);
        video.thumb = await bestThumbnail(video.id);
    }

    const output = renderPartial(videos);
    const current = await readFile(OUT_FILE, 'utf8').catch(() => null);

    if (current === output) {
        console.log(`Up to date — latest is "${videos[0].title}"`);
        return;
    }

    if (checkOnly) {
        console.error('Generated partial is out of date. Run: pnpm videos:refresh');
        process.exitCode = 1;
        return;
    }

    await writeFile(OUT_FILE, output, 'utf8');
    console.log(`Wrote ${count} video${count === 1 ? '' : 's'} to ${path.relative(ROOT, OUT_FILE)}:`);
    for (const video of videos) {
        console.log(`  ${video.published.slice(0, 10)}  ${video.title}`);
    }
}

main().catch((error) => {
    console.error(`fetch-youtube: ${error.message}`);
    console.error('The existing generated partial was left unchanged.');
    process.exitCode = 1;
});
