import { defineConfig } from '@playwright/test'
import { E2E_PORT, E2E_SCRATCH } from './e2e/real-env.js'

// Screen tests. By default, opens a Vite dev server with the mock API (?mock=1) at 1440×900.
// With PITTER_E2E_HOST, also starts a real Pitter server (with the orca on a conformance test device) and runs the terminal tests.
const real = process.env.PITTER_E2E_HOST
// If another worktree is testing too, PITTER_E2E_PORT separates the dev server as well. Reusing someone else's server would test their code.
const own = process.env.PITTER_E2E_PORT !== undefined
const devPort = own ? E2E_PORT + 2 : 5174
const devUrl = `http://127.0.0.1:${devPort}`
export default defineConfig({
  testDir: 'e2e',
  workers: 1,
  use: { baseURL: devUrl, viewport: { width: 1440, height: 900 } },
  projects: [
    { name: 'chromium', use: { browserName: 'chromium' } },
    // Chat, terminal switching, remote management and knowledge are also checked in WebKit.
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
            // Replaces the shell with exec so SIGTERM reaches the server (it cleans up the test worktree on exit).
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
