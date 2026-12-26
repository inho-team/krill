import { defineConfig } from 'vitest/config'

// Most of the time goes to starting the real host and waiting, so the tests run concurrently.
export default defineConfig({
  test: {
    globalSetup: ['test/global-setup.ts'],
    sequence: { concurrent: true },
    testTimeout: process.platform === 'win32' ? 180_000 : 60_000,
  },
})
