import { defineConfig } from '@playwright/test'

// PWA tests. The service worker registers only in a build, so this uses vite preview (5175). The tests define the API with page.route.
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
