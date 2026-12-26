import { expect, test } from '@playwright/test'
import { loadDevHost, prepareDevHome } from '../../../packages/orca-client/conformance/dev-hosts.js'
import { raw } from '../../../packages/orca-client/conformance/raw.js'
import {
  closeTerminal,
  listWorktrees,
  orcaFiles,
  orcaGit,
  sendInput,
  type OrcaConnection,
} from '../../../packages/orca-client/src/index.js'
import { E2E_SCRATCH, E2E_URL } from './real-env.js'

// Resolves a rebase conflict with a real server and orca and continues. Commits only in the test worktree.
const hostName = process.env.PITTER_E2E_HOST
test.skip(!hostName, 'Skipped without PITTER_E2E_HOST')
test.setTimeout(150_000)
test.use({ actionTimeout: 30_000 })

let conn: OrcaConnection
let wt: string
let terminal: string | undefined
test.beforeAll(async () => {
  prepareDevHome()
  conn = loadDevHost(hostName!)
  const found = (await listWorktrees(conn)).worktrees.find(
    (w) => !w.isMain && w.path.replace(/\\/g, '/').split('/').at(-1)!.startsWith(E2E_SCRATCH),
  )
  if (!found) throw new Error('No test worktree')
  wt = found.id
  const made = (await raw(conn, 'terminal.create', { worktree: `id:${wt}`, title: 'krill-conflict' })) as {
    terminal: { handle: string }
  }
  terminal = made.terminal.handle
})
test.afterAll(async () => {
  if (terminal) await closeTerminal(conn, terminal).catch(() => undefined)
})
const status = () => orcaGit.status(conn, wt)
const type = (command: string) => sendInput(conn, terminal!, `${command}\r`, { id: 'krill-e2e', type: 'desktop' })
const commit = async (text: string) => {
  const at = { worktree: `id:${wt}`, expectedExecutionHostId: 'local', relativePath: 'fight.txt' }
  await raw(conn, 'files.delete', at)
  await raw(conn, 'files.writeBase64', { ...at, contentBase64: Buffer.from(text).toString('base64') })
  await orcaGit.act(conn, wt, { op: 'stage', paths: ['fight.txt'] })
  await orcaGit.act(conn, wt, { op: 'commit', message: `krill: ${text.trim()}` })
  return (await status()).head!
}

test('resolves a rebase conflict and continues', async ({ page }) => {
  const { branch } = await status()
  const base = await commit('base\n')
  await orcaGit.act(conn, wt, { op: 'checkout', commitId: base })
  const side = await commit('side\n')
  await type(`git switch ${branch}`)
  await expect.poll(async () => (await status()).branch, { timeout: 20_000 }).toBe(branch)
  const mine = await commit('mine\n')
  await type(`git rebase ${side}`)
  await expect.poll(async () => (await status()).operation, { timeout: 20_000 }).toBe('rebase')

  await page.goto(E2E_URL)
  await page.locator('[data-kind="worktree"]', { hasText: E2E_SCRATCH }).first().click({ timeout: 20_000 })
  await page.getByRole('tab', { name: /^Git/ }).click()
  const bar = page.getByRole('region', { name: 'Rebase stopped' })
  const file = bar.locator('[data-conflict="fight.txt"]')
  await file.getByRole('button', { name: 'Mark resolved', exact: true }).click()
  await expect(file.getByText(/still has conflict markers/)).toBeVisible()
  expect((await status()).changes.some((c) => c.conflict)).toBe(true)

  await file.getByRole('button', { name: 'Open file' }).click()
  const editor = page.getByRole('textbox', { name: 'fight.txt editor' })
  await expect(editor).toBeFocused()
  await expect(page.locator('.cm-activeLine')).toHaveText(/^<<<<<<< /)
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('both')
  await page.keyboard.press('ControlOrMeta+s')
  await expect(page.getByText('fight.txt · Editing')).toBeVisible()
  await file.getByRole('button', { name: 'Mark resolved', exact: true }).click()
  await expect(file).toHaveCount(0)
  await bar.getByRole('button', { name: 'Continue' }).click()
  await expect(page.getByText('✓ Finished')).toBeVisible()
  await expect(bar).toHaveCount(0)

  const done = await status()
  expect(done).toMatchObject({ operation: 'unknown', branch, changes: [] })
  expect(done.head).not.toBe(mine)
  const [last] = (await orcaGit.history(conn, wt, { limit: 1, all: false })).commits
  expect(last!.parents).toEqual([side])
  expect((await orcaFiles.read(conn, wt, 'fight.txt')).content).toBe('both')
})
