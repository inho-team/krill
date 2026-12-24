import { expect, test } from '@playwright/test'
import { loadDevHost, prepareDevHome } from '../../../packages/orca-client/conformance/dev-hosts.js'
import { raw } from '../../../packages/orca-client/conformance/raw.js'
import { listWorktrees, orcaFiles, type OrcaConnection } from '../../../packages/orca-client/src/index.js'
import { E2E_SCRATCH, E2E_URL } from './real-env.js'

// 실제 서버와 orca로 M4(편집)를 확인한다. 시험 워크트리의 파일만 바꾼다.
const hostName = process.env.KRILL_E2E_HOST
test.skip(!hostName, 'KRILL_E2E_HOST가 없으면 건너뛴다')
test.setTimeout(120_000)
test.use({ actionTimeout: 30_000 })

let conn: OrcaConnection
let wt: string
test.beforeAll(async () => {
  prepareDevHome()
  conn = loadDevHost(hostName!)
  const found = (await listWorktrees(conn)).worktrees.find(
    (w) => !w.isMain && w.path.replace(/\\/g, '/').split('/').at(-1)!.startsWith(E2E_SCRATCH),
  )
  if (!found) throw new Error('시험 워크트리가 없다')
  wt = found.id
})
const at = (relativePath: string) => ({ worktree: `id:${wt}`, expectedExecutionHostId: 'local', relativePath })
/** 에이전트가 고친 것처럼 밖에서 쓴다. */
const put = async (path: string, text: string) => {
  await raw(conn, 'files.delete', at(path))
  await raw(conn, 'files.writeBase64', { ...at(path), contentBase64: Buffer.from(text).toString('base64') })
}
const disk = async (path: string) => (await orcaFiles.read(conn, wt, path)).content

test('에이전트가 동시에 고친 파일을 덮어쓰지 않고 저장한다', async ({ page }) => {
  await put('note.txt', 'first\r\n')
  await page.goto(E2E_URL)
  await page.locator('[data-kind="worktree"]', { hasText: E2E_SCRATCH }).first().click({ timeout: 20_000 })
  await page.getByRole('tab', { name: 'Files' }).click()
  await page.locator('[data-file-row="note.txt"]').click()
  await page.getByRole('button', { name: 'Edit', exact: true }).click()
  const editor = page.getByRole('textbox', { name: 'note.txt editor' })
  await expect(editor).toBeFocused()
  const save = async (text: string) => {
    await editor.click()
    await page.keyboard.press('ControlOrMeta+End')
    await page.keyboard.type(text)
    await page.keyboard.press('ControlOrMeta+s')
  }
  await save('mine')
  await expect.poll(() => disk('note.txt')).toBe('first\r\nmine')

  await put('note.txt', 'agent\r\n')
  await save(' again')
  const problem = page.getByRole('alert').filter({ hasText: 'Something else changed this file' })
  await expect(problem).toBeVisible()
  expect(await disk('note.txt')).toBe('agent\r\n')
  await problem.getByRole('button', { name: 'Save my text' }).click()
  await expect(problem).toBeHidden()
  expect(await disk('note.txt')).toBe('first\r\nmine again')
})
