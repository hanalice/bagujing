import { defineConfig, devices } from '@playwright/test'

/**
 * 真实全栈冒烟：不 mock 业务接口，目标为 scripts/smoke/run-real-smoke.mjs 拉起的构建产物 + 真实后端。
 * 与 playwright.config.ts（mock 主路径 E2E，dev server）分开，避免互相污染。
 */
export default defineConfig({
  testDir: './smoke',
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: 'list',
  timeout: 60 * 1000,
  use: {
    baseURL: process.env.SMOKE_BASE_URL || 'http://127.0.0.1:4174',
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
})
