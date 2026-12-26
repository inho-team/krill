import { defineConfig } from 'vitest/config'

// Each test uses its own folder and host, so files and the tests inside a file can run together.
export default defineConfig({
  test: { dir: 'test', sequence: { concurrent: true }, maxConcurrency: 4, testTimeout: 30_000, hookTimeout: 30_000 },
})
