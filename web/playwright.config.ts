import { defineConfig, devices } from '@playwright/test';

/** `VIGIL_E2E_BROWSERS=chromium,firefox,webkit pnpm e2e` runs the suite in more browsers (default: chromium). */
const browsers = (process.env.VIGIL_E2E_BROWSERS ?? 'chromium').split(',').map((b) => b.trim()).filter(Boolean);
const viewport = { width: 1440, height: 900 };

/**
 * Browser end-to-end and accessibility suite. `pnpm e2e` is self-contained:
 * e2e/global-setup.ts builds the UI and the binaries, generates synthetic
 * transcripts in the OS temp directory and starts its own daemon on a free
 * loopback port. The address reaches the tests through VIGIL_E2E_URL.
 *
 * One worker, no retries: the settings test changes prices for the whole
 * daemon, and the scroll measurement must not compete with other pages.
 */
export default defineConfig({
  testDir: './e2e',
  outputDir: './test-results',
  globalSetup: './e2e/global-setup.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: !!process.env.CI,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['list']],
  use: {
    // The full Chromium build in the new headless mode: the same renderer and compositor as a headed window.
    headless: true,
    viewport,
    locale: 'en-US',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: browsers.map((name) =>
    name === 'chromium'
      ? { name, use: { channel: 'chromium' } }
      : { name, use: { ...devices[name === 'firefox' ? 'Desktop Firefox' : 'Desktop Safari'], viewport } },
  ),
});
