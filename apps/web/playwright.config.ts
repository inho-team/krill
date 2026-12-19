import { defineConfig } from '@playwright/test'

// 화면 시험. 가짜 API(?mock=1)로 띄운 Vite 개발 서버를 1440×900에서 연다.
export default defineConfig({
  testDir: 'e2e',
  use: { baseURL: 'http://127.0.0.1:5174', viewport: { width: 1440, height: 900 } },
  webServer: { command: 'pnpm dev', url: 'http://127.0.0.1:5174', reuseExistingServer: true, timeout: 60_000 },
})
