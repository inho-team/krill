import { expect, test } from '@playwright/test'
import { loadDevHost, prepareDevHome } from '../../../packages/orca-client/conformance/dev-hosts.js'
import { raw } from '../../../packages/orca-client/conformance/raw.js'
import { listWorktrees, orcaFiles, type OrcaConnection } from '../../../packages/orca-client/src/index.js'
import { E2E_SCRATCH, E2E_URL } from './real-env.js'

// 실제 서버와 orca로 M4(편집)를 확인한다. 시험 워크트리의 파일만 바꾼다.
const hostName = process.env.PITTER_E2E_HOST
test.skip(!hostName, 'PITTER_E2E_HOST가 없으면 건너뛴다')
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

test('만든 파일을 내용으로 찾아 그 줄로 가고, 옮기고 지운다', async ({ page }) => {
  await raw(conn, 'files.delete', { ...at('made'), recursive: true })
  await page.goto(E2E_URL)
  await page.locator('[data-kind="worktree"]', { hasText: E2E_SCRATCH }).first().click({ timeout: 20_000 })
  await page.getByRole('tab', { name: 'Files' }).click()
  await page.getByRole('button', { name: 'New file' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('textbox').fill('made/here/one.txt')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('textbox', { name: 'one.txt editor' })).toBeFocused()
  await page.keyboard.type('a\nb\npitter-needle')
  await page.keyboard.press('ControlOrMeta+s')
  await expect.poll(() => disk('made/here/one.txt')).toBe('a\nb\npitter-needle')
  await page.getByRole('button', { name: 'Stop editing' }).click()

  const mod = process.platform === 'darwin' ? 'Meta' : 'Control'
  await page.keyboard.press(`${mod}+Shift+f`)
  await page.getByRole('combobox').fill('pitter-needle')
  await page.getByRole('option', { name: 'made/here/one.txt:3' }).click()
  await expect(page.locator('[data-line="3"]')).toBeVisible()
  await page.keyboard.press(`${mod}+p`)
  await page.getByRole('combobox').fill('one.txt')
  await expect(page.getByRole('option', { name: 'made/here/one.txt' })).toBeVisible()
  await page.keyboard.press('Escape')

  const row = (path: string) => page.locator(`[data-file-row="${path}"]`)
  const pick = async (path: string, item: string) => {
    await row(path).click({ button: 'right' })
    await page.getByRole('menuitem', { name: item }).click()
  }
  await pick('made', 'Rename…')
  await dialog.getByRole('textbox').fill('moved')
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-file-view="moved/here/one.txt"]')).toBeVisible()
  expect(await disk('moved/here/one.txt')).toContain('pitter-needle')
  await pick('moved', 'Delete…')
  await dialog.getByRole('textbox').fill('moved')
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(row('moved')).toHaveCount(0)
  await expect(disk('moved/here/one.txt')).rejects.toThrow()
})
