import { defineConfig } from 'vitest/config'

// 서버는 @pitter/orca-client를 불러오므로 orca 묶음이 먼저 있어야 한다.
export default defineConfig({ test: { globalSetup: ['../orca-client/test/global-setup.ts'], testTimeout: 15_000 } })
