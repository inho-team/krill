import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    testTimeout: 60_000,
    hookTimeout: 60_000,
    fileParallelism: false,
    // CI의 macOS는 페이지 이동이 기본 1초를 넘기도 한다.
    expect: { poll: { timeout: 10_000 } },
  },
})
