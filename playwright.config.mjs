import { defineConfig } from '@playwright/test';

const baseURL = 'http://localhost:4173/coinstats-sentinel/';

export default defineConfig({
  testDir: './app/test',
  fullyParallel: true,
  workers: 2,
  forbidOnly: Boolean(process.env.CI),
  use: {
    baseURL,
    browserName: 'chromium',
  },
  webServer: {
    command: 'node scripts/serve.mjs',
    url: baseURL,
    timeout: 15_000,
    reuseExistingServer: !process.env.CI,
  },
  projects: [
    {
      name: 'chromium-desktop',
      use: { viewport: { width: 1440, height: 960 } },
    },
    {
      name: 'chromium-mobile-360',
      use: { viewport: { width: 360, height: 800 }, isMobile: true, hasTouch: true },
    },
  ],
});
