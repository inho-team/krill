import { defineConfig } from 'vitest/config'

// The server imports @pitter/orca-client, so the orca bundle must exist first.
export default defineConfig({ test: { globalSetup: ['../orca-client/test/global-setup.ts'], testTimeout: 15_000 } })
