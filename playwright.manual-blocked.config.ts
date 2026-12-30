// ============================================================
// Isolated Playwright config for the manual-blocked sync UI.
//
// Uses a synthetic Supabase origin only so AuthGuard renders the
// authenticated Settings screen. Every request to that origin is aborted in
// the spec; no hosted auth, project or real data is used.
// ============================================================

import { defineConfig } from '@playwright/test';

const PORT = 3217;

export default defineConfig({
  testDir: './e2e',
  testMatch: /(?:settings-manual-blocked|sync-ux-hardening|templates-due-manual-blocked)\.spec\.ts/,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],

  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'on-first-retry',
  },

  webServer: {
    command: `npx next dev -p ${PORT}`,
    port: PORT,
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      NEXT_PUBLIC_SUPABASE_URL: 'https://synthetic.supabase.co',
      NEXT_PUBLIC_SUPABASE_ANON_KEY: 'synthetic-anon-key',
    },
  },

  projects: [
    {
      name: 'desktop',
      use: {
        browserName: 'chromium',
        viewport: { width: 1280, height: 800 },
      },
    },
    {
      name: 'mobile',
      use: {
        browserName: 'chromium',
        viewport: { width: 375, height: 812 },
      },
    },
  ],
});
