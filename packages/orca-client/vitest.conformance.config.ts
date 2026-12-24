import { defineConfig } from 'vitest/config'

// 실제 orca에 붙는 적합성 시험. PITTER_CONFORMANCE_HOST로 기기를 고른다(conformance/pair-dev.ts로 먼저 페어링).
export default defineConfig({
  test: {
    include: ['conformance/**/*.test.ts'],
    globalSetup: ['test/global-setup.ts'],
    testTimeout: 60_000,
    hookTimeout: 120_000,
    fileParallelism: false,
  },
})
