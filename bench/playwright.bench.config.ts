import { defineConfig } from '@playwright/test'

// 起動時間の計測専用。E2E (`tests/e2e`) とは別に走らせる
export default defineConfig({
  testDir: '.',
  testMatch: '**/*.spec.ts',
  timeout: 180_000,
  fullyParallel: false,
  workers: 1,
  reporter: 'list',
})
