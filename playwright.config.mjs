// Browser tests run against this worktree's local Ghost mirror (README §10), so
// the base URL is resolved the same way every `local:*` command resolves it —
// never hardcoded, or a second worktree would test the primary checkout's site.
import {defineConfig, devices} from '@playwright/test';

import {resolveInstance} from './scripts/local-instance.mjs';

const baseURL = process.env.GHOST_LOCAL_URL || `http://localhost:${resolveInstance().port}`;

export default defineConfig({
    testDir: './test',
    fullyParallel: true,
    forbidOnly: !!process.env.CI,
    retries: process.env.CI ? 1 : 0,
    reporter: process.env.CI ? [['github'], ['list']] : [['list']],
    use: {
        baseURL,
        trace: 'retain-on-failure',
    },
    projects: [{name: 'chromium', use: {...devices['Desktop Chrome']}}],
});
