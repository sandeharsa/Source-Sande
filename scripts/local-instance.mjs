// One local Ghost per git worktree. See README §10.
//
//   node scripts/local-instance.mjs up        # start this worktree's instance
//   node scripts/local-instance.mjs down      # stop it, keep its content
//   node scripts/local-instance.mjs destroy   # stop it and drop its content
//   node scripts/local-instance.mjs prune     # drop instances whose worktree is gone
//   node scripts/local-instance.mjs env       # print the resolved settings
//   node scripts/local-instance.mjs compose … # docker compose, wired to this instance
//
// Everything here exists so that `pnpm local` does the right thing from any
// worktree without anyone having to remember to set GHOST_LOCAL_PORT.

import {execFileSync, spawnSync} from 'node:child_process';
import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import path from 'node:path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const localDir = path.join(root, 'local');
const composeFile = path.join(localDir, 'docker-compose.yml');

// Written per worktree, gitignored. Only the port needs remembering: it is
// chosen by probing, and a different port on the next boot would invalidate
// every URL Ghost has already stored (it builds them from its own `url`).
const stateFile = path.join(localDir, '.instance.json');
const overrideFile = path.join(localDir, '.compose.worktree.yml');
const gitMaskFile = path.join(localDir, '.gitmask');

const PRIMARY_PORT = 2368;

function git(...args) {
    return execFileSync('git', args, {cwd: root, encoding: 'utf8'}).trim();
}

/* ------------------------------------------------------------------ identity */

// The primary checkout keeps the original project name, container name and
// port, so an existing local copy is not orphaned by this becoming
// worktree-aware. Only additional worktrees get suffixed names.
export function resolveInstance() {
    const gitDir = git('rev-parse', '--path-format=absolute', '--git-dir');
    const commonDir = git('rev-parse', '--path-format=absolute', '--git-common-dir');
    const isPrimary = path.resolve(gitDir) === path.resolve(commonDir);
    const primaryRoot = path.dirname(path.resolve(commonDir));

    const slug = isPrimary ? 'main' : slugify(path.basename(root));
    const project = isPrimary ? 'source-sande-local' : `source-sande-local-${slug}`;
    const container = isPrimary ? 'source-sande-ghost' : `source-sande-ghost-${slug}`;

    return {
        root,
        slug,
        isPrimary,
        project,
        container,
        port: isPrimary ? PRIMARY_PORT : resolvePort(container),
        // The snapshot is a mirror of production, not of a branch, so there is
        // one of them and it lives in the primary checkout. Keeping it per
        // worktree would mean every new worktree either re-pulls the whole
        // 14MB from the live site or has nothing to seed from.
        snapshotDir: path.join(primaryRoot, 'local', 'snapshot'),
    };
}

function slugify(name) {
    // Docker object names allow [a-zA-Z0-9][a-zA-Z0-9_.-]*; compose lowercases
    // project names itself, so do it here to keep the two in agreement.
    return (
        name
            .toLowerCase()
            .replace(/[^a-z0-9_.-]+/g, '-')
            .replace(/^[^a-z0-9]+/, '')
            .slice(0, 40) || 'worktree'
    );
}

/* ---------------------------------------------------------------------- port */

function resolvePort(container) {
    const saved = readState().port;
    if (saved && (isFree(saved) || isPublishedBy(container, saved))) return saved;

    for (let port = PRIMARY_PORT + 1; port < PRIMARY_PORT + 200; port++) {
        if (isFree(port)) {
            writeState({...readState(), port});
            return port;
        }
    }
    return fail('No free port in 2369-2567.');
}

// A port already published by this worktree's own container counts as available
// — otherwise a second `local:up` would move the instance to a new port, and
// every URL Ghost has already stored would point at the old one.
function isPublishedBy(container, port) {
    const published = docker(['port', container], {quiet: true});
    return published.status === 0 && published.stdout.includes(`:${port}`);
}

function isFree(port) {
    const inUse = spawnSync('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN'], {encoding: 'utf8'});
    // lsof exits 1 with no output when nothing is listening. If lsof is missing
    // altogether it exits non-zero too, which errs toward "free" — Docker will
    // then refuse the bind with a clear message of its own.
    return !inUse.stdout?.trim();
}

function readState() {
    if (!existsSync(stateFile)) return {};
    try {
        return JSON.parse(readFileSync(stateFile, 'utf8'));
    } catch {
        return {};
    }
}

function writeState(state) {
    mkdirSync(localDir, {recursive: true});
    writeFileSync(stateFile, `${JSON.stringify(state, null, 4)}\n`);
}

/* ------------------------------------------------------------------- compose */

// The base compose masks `.git` with an anonymous volume, which is only valid
// when `.git` is a directory. In a linked worktree it is a FILE, and Docker
// refuses to mount a directory onto a file — the container never starts. The
// override swaps that one entry for a bind of an empty file. Compose merges
// `volumes` by target path, so this replaces rather than appends.
function composeFiles(instance) {
    if (instance.isPrimary) return [composeFile];

    if (!existsSync(gitMaskFile)) {
        mkdirSync(localDir, {recursive: true});
        writeFileSync(gitMaskFile, '');
    }
    writeFileSync(
        overrideFile,
        [
            '# Generated by scripts/local-instance.mjs — do not edit.',
            '# Replaces the .git mask for linked worktrees, where .git is a file.',
            'services:',
            '    ghost:',
            '        volumes:',
            `            - ${gitMaskFile}:/var/lib/ghost/content/themes/source-sande/.git`,
            '',
        ].join('\n'),
    );
    return [composeFile, overrideFile];
}

export function composeEnv(instance) {
    return {
        ...process.env,
        COMPOSE_PROJECT_NAME: instance.project,
        GHOST_LOCAL_PORT: String(instance.port),
        GHOST_LOCAL_CONTAINER: instance.container,
        GHOST_LOCAL_SNAPSHOT: instance.snapshotDir,
    };
}

function compose(instance, args, opts = {}) {
    const files = composeFiles(instance).flatMap((f) => ['-f', f]);
    return spawnSync('docker', ['compose', ...files, ...args], {
        stdio: opts.quiet ? 'pipe' : 'inherit',
        encoding: 'utf8',
        env: composeEnv(instance),
    });
}

function docker(args, opts = {}) {
    return spawnSync('docker', args, {stdio: opts.quiet ? 'pipe' : 'inherit', encoding: 'utf8'});
}

/* ------------------------------------------------------------------ commands */

function up(instance) {
    prune({quiet: true});
    const r = compose(instance, ['up', '-d', '--wait']);
    if (r.status !== 0) fail(`docker compose up failed (exit ${r.status}).`);
    console.log(`\n✓ ${instance.slug} → http://localhost:${instance.port}  (project ${instance.project})`);
}

function down(instance) {
    compose(instance, ['down']);
}

function destroy(instance) {
    compose(instance, ['down', '-v']);
    console.log(`✓ removed ${instance.project} and its content volume.`);
}

function logs(instance) {
    compose(instance, ['logs', '-f', 'ghost']);
}

function env(instance) {
    for (const [k, v] of Object.entries(composeEnv(instance))) {
        if (k.startsWith('GHOST_LOCAL_') || k === 'COMPOSE_PROJECT_NAME') console.log(`${k}=${v}`);
    }
}

// Worktrees are usually deleted with `git worktree remove` or from a GUI, which
// runs nothing in the repo — so teardown cannot be a hook. Every `local:up`
// sweeps instead.
//
// Staleness is decided by matching the volume name against `git worktree list`,
// not by a label on the volume: Compose treats any change to a volume's
// declared labels as "doesn't match configuration" and prompts "Recreate (data
// will be lost)?" on the next up, which would put the primary checkout's seeded
// copy at risk the first time this ran.
function prune({quiet = false} = {}) {
    const live = liveWorktreeSlugs();
    const listed = docker(['volume', 'ls', '--format', '{{.Name}}'], {quiet: true});
    let removed = 0;

    for (const volume of (listed.stdout || '').split('\n').filter(Boolean)) {
        // The primary checkout's volume is `source-sande-local_ghost-content`,
        // with no slug — the pattern cannot match it, so it is never swept.
        const slug = volume.match(/^source-sande-local-(.+)_ghost-content$/)?.[1];
        if (!slug || live.has(slug)) continue;

        const project = `source-sande-local-${slug}`;
        const ids = docker(['ps', '-aq', '--filter', `label=com.docker.compose.project=${project}`], {quiet: true})
            .stdout.split('\n')
            .filter(Boolean);
        if (ids.length) docker(['rm', '-f', ...ids], {quiet: true});

        if (docker(['volume', 'rm', volume], {quiet: true}).status === 0) {
            removed++;
            if (!quiet) console.log(`  removed ${project} (no worktree named "${slug}")`);
        }
    }

    if (!quiet) console.log(removed ? `✓ pruned ${removed} instance(s).` : 'Nothing to prune.');
}

function liveWorktreeSlugs() {
    const slugs = new Set();
    for (const line of git('worktree', 'list', '--porcelain').split('\n')) {
        const dir = line.startsWith('worktree ') ? line.slice('worktree '.length) : null;
        if (dir) slugs.add(slugify(path.basename(dir)));
    }
    return slugs;
}

function fail(message) {
    console.error(message);
    process.exit(1);
}

/* ---------------------------------------------------------------------- main */

const commands = {
    up,
    down,
    destroy,
    logs,
    env,
    prune: () => prune(),
    compose: (instance) => {
        const r = compose(instance, process.argv.slice(3));
        process.exit(r.status ?? 1);
    },
};

// Importable for scripts/local-site.mjs, which needs the same container name,
// port and snapshot directory.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const cmd = process.argv[2];
    if (!commands[cmd]) fail(`Usage: node scripts/local-instance.mjs <${Object.keys(commands).join('|')}>`);
    commands[cmd](resolveInstance());
}
