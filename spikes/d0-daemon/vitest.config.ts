import { defineConfig } from 'vitest/config'

// 시험마다 폴더와 호스트를 따로 쓰므로 파일끼리, 파일 안에서도 함께 돌 수 있다.
export default defineConfig({
  test: { dir: 'test', sequence: { concurrent: true }, maxConcurrency: 4, testTimeout: 30_000, hookTimeout: 30_000 },
})
