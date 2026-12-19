import { defineConfig } from 'vitest/config'

// 실제 호스트를 띄우고 기다리는 시간이 대부분이라 시험을 함께 돌린다.
export default defineConfig({
  test: {
    globalSetup: ['test/global-setup.ts'],
    sequence: { concurrent: true },
    testTimeout: process.platform === 'win32' ? 180_000 : 60_000,
  },
})
