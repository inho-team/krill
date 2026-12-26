import { expect, test } from 'vitest'
import { mergedWorktrees } from '../src/index.js'
import { loadDevHost, prepareDevHome } from './dev-hosts.js'
import { raw } from './raw.js'

// Only reads. Checks that the saved cleanup rules are unchanged after asking with hypothetical rules.
const hostName = process.env.PITTER_CONFORMANCE_HOST
if (!hostName) throw new Error('Set the device name with PITTER_CONFORMANCE_HOST (for example macbook).')

test("asking about merged worktrees does not change the device's cleanup rules", { timeout: 150_000 }, async () => {
  prepareDevHome()
  const conn = loadDevHost(hostName)
  const rules = async () =>
    ((await raw(conn, 'settings.get')) as { settings: { workspaceCleanupPolicy?: unknown } }).settings
      .workspaceCleanupPolicy
  const before = await rules()
  const started = Date.now()
  const found = await mergedWorktrees(conn)
  console.log(`${found.length} candidate(s), ${Date.now() - started}ms`)
  for (const w of found) expect(w.worktreeId && w.branch).toBeTruthy()
  expect(await rules()).toEqual(before)
})
