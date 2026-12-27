import { defineConfig } from '@playwright/test';
import { groupFiles } from './infrastructure/checks/browser-groups.mjs';
import { BASE_URL } from './e2e/config.mjs';

export default defineConfig({
  testDir: './e2e',
  globalSetup: './e2e/run.mjs',
  workers: 1,
  // Временно: снимок operations-768x1024-light иногда расходится на 0.01%.
  // Артефакты падения сохраняет checks.yml; после стабилизации retries убрать.
  retries: process.env.CI ? 1 : 0,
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
      testMatch: process.env.E2E_GROUP ? groupFiles(process.env.E2E_GROUP) : undefined,
      testIgnore: /first-admin\.spec\.mjs/,
      dependencies: ['setup'],
    },
  ],
});
