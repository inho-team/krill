import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    testTimeout: 60_000,
    hookTimeout: 60_000,
    fileParallelism: false,
    // CI의 macOS 러너는 느려서 Electron 시험이 가끔 시간을 넘긴다(12-24 하루에 서로 다른 시험 넷).
    // 같은 시험이 두 번 연달아 실패할 때만 실패로 본다. 로컬에서는 다시 돌리지 않는다.
    retry: process.env.CI ? 1 : 0,
    // CI의 macOS는 페이지 이동이 기본 1초를 넘기도 한다.
    expect: { poll: { timeout: 10_000 } },
  },
})
