import { execFileSync } from 'node:child_process'
import { expect, test, type Page } from '@playwright/test'
import { loadDevHost, prepareDevHome } from '../../../packages/orca-client/conformance/dev-hosts.js'
import { raw } from '../../../packages/orca-client/conformance/raw.js'
import { listWorktrees, orcaFiles, type OrcaConnection } from '../../../packages/orca-client/src/index.js'
import { E2E_SCRATCH, E2E_URL } from './real-env.js'

// Goes from notes → fix → PR → handing over a failed check on screen, with real orca, GitHub and Claude.
// PRs are created only in a private repository for tests, and at the end the PR is closed and the branch and worktree deleted.
const REPO = 'pitter-conformance'
const REMOTE = `inho-team/${REPO}`
const hostName = process.env.PITTER_E2E_HOST
test.skip(!hostName || process.env.PITTER_E2E_REPO !== REPO, `Needs PITTER_E2E_HOST and PITTER_E2E_REPO=${REPO}`)
test.setTimeout(600_000)
test.use({ actionTimeout: 30_000 })

const name = `${E2E_SCRATCH}r${Date.now().toString(36)}`
let conn: OrcaConnection
const found = async () =>
  (await listWorktrees(conn)).worktrees.find((w) => w.path.replace(/\\/g, '/').endsWith(`/${name}`))
const gh = (...args: string[]) => execFileSync('gh', [...args, '--repo', REMOTE], { encoding: 'utf8' })
const shot = async (page: Page, label: string) => {
  if (process.env.PITTER_E2E_SHOTS) await page.screenshot({ path: `${process.env.PITTER_E2E_SHOTS}/real-${label}.png` })
}

test.beforeAll(() => {
  prepareDevHome()
  conn = loadDevHost(hostName!)
})
test.afterAll(async () => {
  const w = await found()
  if (!w || w.isMain) return
  const branch = w.branch?.replace(/^refs\/heads\//, '')
  const prs = JSON.parse(gh('pr', 'list', '--head', branch ?? name, '--json', 'number')) as { number: number }[]
  for (const { number } of prs) {
    console.log(`Closing test PR: ${REMOTE}#${number}`)
    gh('pr', 'close', String(number), '--delete-branch')
  }
  console.log(`Deleting test worktree: ${name}`)
  await raw(conn, 'worktree.rm', { worktree: `id:${w.id}`, force: true, deleteBranch: true })
})

test('opens a PR with changes made from notes, and an agent fixes the failed check', async ({ page }) => {
  await page.goto(E2E_URL)
  await page.getByRole('button', { name: `New worktree in ${REPO}` }).click({ timeout: 20_000 })
  const made = page.getByRole('dialog', { name: 'New worktree' })
  await expect(made.getByRole('textbox', { name: 'Base branch' })).toHaveValue(/main$/, { timeout: 20_000 })
  await made.getByLabel('Name', { exact: true }).fill(name)
  await made.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(page.getByText('Start agent')).toBeVisible({ timeout: 60_000 })
  const { id } = (await found())!
  const greeting = () => orcaFiles.read(conn, id, 'greeting.txt').then((f) => f.content.trim(), String)

  await page.getByRole('menuitem', { name: /Claude Code/ }).click()
  const box = page.locator('[data-composer] textarea')
  await box.fill(
    'Replace the content of greeting.txt with the one word goodbye. Do not commit. Then reply with only: DONE-1',
  )
  await box.press('Enter')
  await expect.poll(greeting, { timeout: 120_000 }).toBe('goodbye')

  // Reviews the change, adds a note and sends it to the same chat.
  await page.getByRole('tab', { name: /^Git/ }).click()
  const panel = page.locator('[data-panel="git"]')
  const bar = panel.locator('[data-review-bar]')
  await expect(bar.getByRole('button', { name: 'Commit first' })).toBeVisible({ timeout: 30_000 })
  await panel.getByRole('button', { name: 'greeting.txt', exact: true }).click()
  await page.getByRole('button', { name: 'Add a note on line 1' }).last().click()
  await page.getByRole('textbox', { name: /^Note on/ }).fill('Use the one word bonjour instead. Do not commit.')
  await page.getByRole('button', { name: 'Add note' }).click()
  await panel.getByRole('button', { name: 'Send to agent' }).click()
  const send = page.getByRole('dialog', { name: 'Send notes' })
  await shot(page, 'note')
  await send.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(send.getByRole('status')).toBeVisible({ timeout: 60_000 })
  await send.getByRole('button', { name: 'Close', exact: true }).last().click()
  await expect.poll(greeting, { timeout: 120_000 }).toBe('bonjour')

  // Commits and creates a PR.
  await panel.getByRole('button', { name: 'Stage all' }).click()
  await panel.locator('#git-commit-message').fill('feat: say bonjour')
  await panel.getByRole('button', { name: 'Commit', exact: true }).click()
  await bar.getByRole('button', { name: 'Push and create PR' }).click({ timeout: 30_000 })
  const create = page.getByRole('dialog', { name: 'Create PR' })
  await expect(create.getByText(REMOTE)).toBeVisible()
  await expect(create.getByRole('textbox', { name: 'Title' })).toHaveValue('feat: say bonjour', { timeout: 20_000 })
  await expect(create.getByRole('combobox', { name: 'Base branch' })).toHaveValue('main')
  await create.getByRole('checkbox', { name: 'Create as draft' }).check()
  await shot(page, 'create')
  await create.getByRole('button', { name: 'Push and create PR' }).click()
  await expect(create).toBeHidden({ timeout: 90_000 })
  await expect(bar.getByRole('link', { name: /#\d+/ })).toBeVisible({ timeout: 30_000 })
  await expect(bar.getByText('Draft')).toBeVisible()

  // Reads every minute and shows the failure without a manual refresh.
  await bar.getByRole('button', { name: /Checks failed: 1 of 2/ }).click({ timeout: 240_000 })
  await bar.getByRole('button', { name: /greeting/ }).click()
  await expect(bar.locator('pre')).toContainText('hello', { timeout: 60_000 })
  await shot(page, 'failed')
  await bar.getByRole('button', { name: 'Hand to agent' }).click()
  const hand = page.getByRole('dialog', { name: 'Hand over a failed check' })
  const message = hand.getByRole('textbox', { name: 'Message' })
  await message.fill(`${await message.inputValue()}\n\nThen commit and push to this branch.`)
  await hand.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(hand.getByRole('status')).toBeVisible({ timeout: 60_000 })
  await hand.getByRole('button', { name: 'Close', exact: true }).last().click()
  await expect.poll(greeting, { timeout: 180_000 }).toBe('hello')
  await expect(bar.getByRole('button', { name: /Checks passed: 2/ })).toBeVisible({ timeout: 300_000 })
  await shot(page, 'passed')
})
