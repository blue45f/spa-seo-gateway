import { defineConfig, devices } from '@playwright/test'

// Gateway build artifacts are produced by the existing quality gate before this suite runs.
// Tests own ephemeral loopback ports and do not start a rendering browser pool or API service.
export default defineConfig({
  testDir: './tests/gateway',
  retries: 0,
  workers: 1,
  forbidOnly: !!process.env.CI,
  reporter: [['list']],
  use: {
    viewport: { width: 1280, height: 800 },
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
})
