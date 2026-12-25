import { expect, test } from 'vitest'
import { mergedWorktrees } from '../src/index.js'
import { loadDevHost, prepareDevHome } from './dev-hosts.js'
import { raw } from './raw.js'

// 읽기만 한다. 가정 규칙으로 물어본 뒤에도 저장된 정리 규칙이 그대로인지 확인한다.
const hostName = process.env.PITTER_CONFORMANCE_HOST
if (!hostName) throw new Error('PITTER_CONFORMANCE_HOST로 기기 이름을 정한다(예: macbook).')

test('병합된 워크트리를 물어봐도 기기의 정리 규칙은 바뀌지 않는다', { timeout: 150_000 }, async () => {
  prepareDevHome()
  const conn = loadDevHost(hostName)
  const rules = async () =>
    ((await raw(conn, 'settings.get')) as { settings: { workspaceCleanupPolicy?: unknown } }).settings
      .workspaceCleanupPolicy
  const before = await rules()
  const started = Date.now()
  const found = await mergedWorktrees(conn)
  console.log(`후보 ${found.length}개, ${Date.now() - started}ms`)
  for (const w of found) expect(w.worktreeId && w.branch).toBeTruthy()
  expect(await rules()).toEqual(before)
})
