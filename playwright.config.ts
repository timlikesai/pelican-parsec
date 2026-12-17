import { defineConfig } from '@playwright/test';

/**
 * End-to-end tests run against the Vite dev server with software WebGL so they
 * work on CI machines without a GPU. Override PELICAN_BASE_URL to test a
 * deployed build instead; the server block is skipped when a URL is supplied.
 */
const externalBase = process.env.PELICAN_BASE_URL;
const baseURL = externalBase ?? 'http://127.0.0.1:5173';

export default defineConfig({
  testDir: './e2e',
  timeout: 120_000, // CI software-GL frames can stall for seconds on cold shaders
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list'], ['html', { outputFolder: 'playwright-report', open: 'never' }]],
  use: {
    baseURL,
    headless: true,
    // 1152×720 keeps the 16:10 aspect/desktop CSS while cutting SwiftShader pixels ~36%.
    viewport: { width: 1152, height: 720 },
    actionTimeout: 20_000,
    navigationTimeout: 30_000,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
    launchOptions: {
      args: ['--enable-webgl', '--ignore-gpu-blocklist', '--use-angle=swiftshader'],
    },
  },
  webServer: externalBase
    ? undefined
    : {
        command: 'npm run dev -- --host 127.0.0.1 --port 5173',
        url: baseURL,
        reuseExistingServer: true,
        timeout: 30_000,
        stdout: 'ignore',
        stderr: 'pipe',
      },
});
