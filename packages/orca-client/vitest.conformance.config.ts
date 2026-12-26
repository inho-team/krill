import { defineConfig } from 'vitest/config'

// Conformance tests that attach to a real orca. Choose the device with PITTER_CONFORMANCE_HOST (pair it first with conformance/pair-dev.ts).
export default defineConfig({
  test: {
    include: ['conformance/**/*.test.ts'],
    globalSetup: ['test/global-setup.ts'],
    testTimeout: 60_000,
    hookTimeout: 120_000,
    fileParallelism: false,
  },
})
