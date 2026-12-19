import { defineConfig } from '@playwright/test'

// PWA 시험. 서비스 워커는 빌드본에서만 등록되므로 vite preview(5175)로 띄운다. API는 시험에서 page.route로 정한다.
export default defineConfig({
  testDir: 'e2e-pwa',
  workers: 1,
  use: { baseURL: 'http://127.0.0.1:5175', viewport: { width: 390, height: 844 } },
  webServer: {
    command: 'pnpm build >/dev/null && pnpm preview',
    url: 'http://127.0.0.1:5175',
    reuseExistingServer: false,
    timeout: 60_000,
  },
})
