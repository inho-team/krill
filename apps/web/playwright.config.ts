import { defineConfig } from '@playwright/test'
import { E2E_PORT, E2E_SCRATCH } from './e2e/real-env.js'

// 화면 시험. 기본은 가짜 API(?mock=1)로 띄운 Vite 개발 서버를 1440×900에서 연다.
// PITTER_E2E_HOST가 있으면 실제 Pitter 서버(적합성 시험 기기의 orca)도 띄워 터미널 시험을 돌린다.
const real = process.env.PITTER_E2E_HOST
// 다른 워크트리도 시험 중이면 PITTER_E2E_PORT로 개발 서버까지 나눈다. 남의 서버를 다시 쓰면 남의 코드를 시험하게 된다.
const own = process.env.PITTER_E2E_PORT !== undefined
const devPort = own ? E2E_PORT + 2 : 5174
const devUrl = `http://127.0.0.1:${devPort}`
export default defineConfig({
  testDir: 'e2e',
  workers: 1,
  use: { baseURL: devUrl, viewport: { width: 1440, height: 900 } },
  projects: [
    { name: 'chromium', use: { browserName: 'chromium' } },
    // 채팅, 터미널 전환, 원격 관리와 지식도 WebKit에서 확인한다.
    {
      name: 'webkit',
      use: { browserName: 'webkit' },
      testMatch: /(visual-.*|admin-mock|agent-empty|agent-mock|knowledge-mock|terminal-chat-mock)\.spec\.ts/,
    },
  ],
  webServer: [
    { command: `pnpm dev --port ${devPort}`, url: devUrl, reuseExistingServer: !own, timeout: 60_000 },
    ...(real
      ? [
          {
            // exec로 셸을 바꿔 SIGTERM이 서버까지 가게 한다(종료 때 시험 워크트리 정리).
            command: 'pnpm build >/dev/null && exec ../../node_modules/.bin/tsx e2e/real-server.ts',
            env: { PITTER_SCRATCH_PREFIX: E2E_SCRATCH },
            url: `http://127.0.0.1:${E2E_PORT}/api/v1/hosts`,
            ignoreHTTPSErrors: true,
            reuseExistingServer: false,
            timeout: 120_000,
            gracefulShutdown: { signal: 'SIGTERM' as const, timeout: 20_000 },
            stdout: 'pipe' as const,
          },
        ]
      : []),
  ],
})
