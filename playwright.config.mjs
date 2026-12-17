import { defineConfig } from '@playwright/test';
import { BASE_URL } from './e2e/config.mjs';

export default defineConfig({
  testDir: './e2e',
  globalSetup: './e2e/run.mjs',
  workers: 1,
  forbidOnly: !!process.env.CI,
  timeout: 60000,
  use: {
    baseURL: BASE_URL,
    channel: process.env.PLAYWRIGHT_CHANNEL || undefined,
    viewport: { width: 390, height: 844 },
  },
  projects: [
    {
      name: 'setup',
      testMatch: /first-admin\.spec\.mjs/,
    },
    {
      name: 'scenarios',
      testIgnore: /first-admin\.spec\.mjs/,
      dependencies: ['setup'],
    },
  ],
});
