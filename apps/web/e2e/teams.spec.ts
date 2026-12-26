import { expect, test, type Page } from '@playwright/test'
import { E2E_URL } from './real-env.js'

// A real server and the orca on a conformance test device. Teams and members are written only to the test server's temporary store,
// and member sessions are created only in the test worktree and closed at the end (PITTER_E2E_AGENT=1).
test.skip(!process.env.PITTER_E2E_HOST || process.env.PITTER_E2E_AGENT !== '1', 'Skipped without PITTER_E2E_AGENT=1')
test.describe.configure({ mode: 'serial' })

let page: Page
const NAME = 'E2E bot'
const memberRow = () => page.locator('[data-member]', { hasText: NAME })

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
})

test.afterAll(async () => {
  // Closes the session tab and deletes the member and team.
  const tab = page.locator('[data-tab]').first()
  if (await tab.count()) {
    await tab.click({ button: 'right' }).catch(() => undefined)
    await page
      .getByRole('menuitem', { name: 'Close session' })
      .click({ timeout: 3_000 })
      .catch(() => undefined)
  }
  if (await memberRow().count()) {
    await memberRow().getByRole('button', { name: 'Bot settings' }).click()
    const dlg = page.getByRole('dialog')
    await dlg.getByRole('button', { name: 'Delete bot' }).click()
    await dlg.getByRole('button', { name: `Delete ${NAME}?` }).click()
    await expect(memberRow()).toHaveCount(0)
  }
  const team = page.getByRole('group', { name: 'E2E team' })
  if (await team.count()) {
    await team.getByRole('button', { name: 'E2E team · Team settings' }).click()
    const dlg = page.getByRole('dialog')
    await dlg.getByRole('button', { name: 'Delete team' }).click()
    await dlg.getByRole('button', { name: 'Delete E2E team?' }).click()
    await expect(team).toHaveCount(0)
  }
  await page.close()
})

test('create a member and a team', async () => {
  await page.goto(E2E_URL)
  const wt = page.locator('[data-kind="worktree"]', { hasText: 'krill-conf-' }).first()
  await expect(wt).toBeVisible({ timeout: 20_000 })
  await wt.click()
  await page.getByRole('button', { name: 'Bots', exact: true }).click()

  await page.getByRole('button', { name: 'Add bot' }).click()
  const dlg = page.getByRole('dialog', { name: 'New bot' })
  await dlg.getByLabel('Name').fill(NAME)
  await dlg.getByLabel('Role').fill('Tester')
  await dlg.getByRole('button', { name: 'Save' }).click()
  await expect(memberRow()).toBeVisible()

  await page.getByRole('button', { name: 'New team' }).click()
  const team = page.getByRole('dialog', { name: 'New team' })
  await team.getByLabel('Team name').fill('E2E team')
  await team
    .getByRole('button', { name: new RegExp(NAME) })
    .first()
    .click()
  await team.getByRole('button', { name: 'Create team' }).click()
  await expect(page.getByRole('group', { name: 'E2E team' }).locator('[data-member]')).toHaveCount(1)
})

test('member starts in the scratch worktree and finishes', async () => {
  test.setTimeout(300_000)
  await memberRow().getByRole('button').first().click()
  const composer = page.getByRole('textbox', { name: /anything/ })
  await expect(composer).toBeVisible()
  await composer.fill('Reply with exactly the word PONG and nothing else.')
  await composer.press('Enter')
  // The member row follows the session state: working → finished.
  await expect(memberRow()).toContainText(/In progress|Done/, { timeout: 120_000 })
  await expect(page.locator('[data-item="answer"]').filter({ hasText: 'PONG' }).first()).toBeVisible({
    timeout: 240_000,
  })
  await expect(memberRow()).toContainText('Done', { timeout: 60_000 })
  await expect(page.getByRole('tab', { name: new RegExp(NAME) })).toBeVisible()
  await page.screenshot({ path: '/tmp/krill-b4-teams-e2e.png' })
})
