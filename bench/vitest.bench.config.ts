import { defineConfig } from 'vitest/config'

// DB・スキャンの計測専用。通常のテスト (`vitest.config.ts`) には含めない
export default defineConfig({
  test: {
    environment: 'node',
    include: ['bench/**/*.bench.ts'],
    testTimeout: 600_000,
    hookTimeout: 600_000,
    reporters: ['verbose'],
  },
})
