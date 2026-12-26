import { expect, test, type Page } from '@playwright/test'
import { E2E_URL } from './real-env.js'

// A real server and the orca on a conformance test device. Teams, members and workflows are written only to the test server's temporary store,
// and member sessions are created only in the test worktree (the team's default space) and closed at the end (PITTER_E2E_AGENT=1).
test.skip(!process.env.PITTER_E2E_HOST || process.env.PITTER_E2E_AGENT !== '1', 'Skipped without PITTER_E2E_AGENT=1')
test.describe.configure({ mode: 'serial' })

let page: Page
const NAME = 'E2E flow bot'
const TEAM = 'E2E flow team'
const PROMPT = 'Reply with exactly the word PONG and nothing else.'
const DONE = 'E2E workflow done'

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
})

test.afterAll(async () => {
  // An open editor with changes asks about discarding on the first Esc and closes on the second.
  for (let i = 0; i < 2 && (await page.getByRole('dialog').count()); i++) await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Bots', exact: true }).click()
  const row = page.locator('[data-member]', { hasText: NAME })
  // Opens and closes the member session created by the workflow.
  if (await row.count()) {
    await row.locator('button').first().click()
    const tab = page.locator('[data-tab]', { hasText: NAME }).first()
    if (await tab.count()) {
      await tab.click({ button: 'right' }).catch(() => undefined)
      await page
        .getByRole('menuitem', { name: 'Close session' })
        .click({ timeout: 3_000 })
        .catch(() => undefined)
    }
  }
  const team = page.getByRole('group', { name: TEAM })
  if (await team.count()) {
    await team.getByRole('button', { name: `${TEAM} · Team settings` }).click()
    const dlg = page.getByRole('dialog')
    await dlg.getByRole('button', { name: 'Delete team' }).click()
    await dlg.getByRole('button', { name: `Delete ${TEAM}?` }).click()
    await expect(team).toHaveCount(0)
  }
  if (await row.count()) {
    await row.getByRole('button', { name: 'Bot settings' }).click()
    const dlg = page.getByRole('dialog')
    await dlg.getByRole('button', { name: 'Delete bot' }).click()
    await dlg.getByRole('button', { name: `Delete ${NAME}?` }).click()
    await expect(row).toHaveCount(0)
  }
  await page.close()
})

test('create a member and a team whose default space is the test worktree, then its workflow', async () => {
  await page.goto(E2E_URL)
  await expect(page.locator('[data-kind="worktree"]', { hasText: 'krill-conf-' }).first()).toBeVisible({
    timeout: 20_000,
  })
  await page.getByRole('button', { name: 'Bots', exact: true }).click()
  await page.getByRole('button', { name: 'Add bot' }).click()
  const m = page.getByRole('dialog', { name: 'New bot' })
  await m.getByLabel('Name').fill(NAME)
  await m.getByRole('button', { name: 'Save' }).click()
  await expect(m).toBeHidden()

  await page.getByRole('button', { name: 'New team' }).click()
  const t = page.getByRole('dialog', { name: 'New team' })
  await t.getByLabel('Team name').fill(TEAM)
  await t.getByRole('button', { name: NAME }).click()
  const space = t.getByLabel('Default space')
  const value = await space.locator('option', { hasText: 'krill-conf-' }).first().getAttribute('value')
  await space.selectOption(value!)
  await t.getByRole('button', { name: 'More settings' }).click()
  await t.getByRole('button', { name: /Blank workflow/ }).click()
  await t.getByRole('button', { name: 'Create and edit workflow' }).click()
  const dlg = page.getByRole('dialog', { name: 'New workflow' })
  await expect(dlg.locator('[data-node]')).toHaveCount(1)

  // Manual run → hand to a member (PONG) → phone notification.
  await dlg.getByRole('button', { name: 'Add Assign to bot' }).click()
  const props = dlg.getByRole('complementary', { name: 'Properties' })
  await props.getByLabel('Bot', { exact: true }).selectOption({ label: NAME })
  await props.getByLabel('Instructions').fill(PROMPT)
  await props.getByLabel('Timeout (min)').fill('4')
  await dlg.getByRole('button', { name: 'Add Phone alert' }).click()
  await props.getByLabel('Message').fill(DONE)
  await dlg.getByRole('button', { name: 'Manual run', exact: true }).click()
  await props.getByLabel('Connect to').selectOption({ label: 'Assign to bot' })
  await dlg.getByRole('button', { name: 'Assign to bot', exact: true }).click()
  await props.getByLabel('Connect to').selectOption({ label: 'Phone alert' })
  await dlg.getByRole('button', { name: 'Save' }).click()
  await expect(dlg.getByRole('button', { name: 'Save' })).toBeDisabled()
})

test('test run asks the member, waits for it to finish and then alerts', async () => {
  test.setTimeout(300_000)
  const dlg = page.getByRole('dialog', { name: 'New workflow' })
  await dlg.getByRole('button', { name: 'Test run' }).click()
  const runs = dlg.getByRole('region', { name: 'Recent runs' })
  await expect(runs).toContainText('#1')
  await expect(runs).toContainText('In progress')
  await expect(page.getByText(DONE)).toBeVisible({ timeout: 240_000 })
  await expect(runs).toContainText('Done')
  await page.screenshot({ path: '/tmp/krill-b7-workflows-e2e.png' })
  await dlg.getByRole('button', { name: 'Close' }).click()
  // The member session created by the workflow has the real answer (PONG).
  await page.getByRole('button', { name: 'Bots', exact: true }).click()
  await page.locator('[data-member]', { hasText: NAME }).locator('button').first().click()
  await expect(page.locator('[data-item="answer"]').filter({ hasText: 'PONG' }).first()).toBeVisible({
    timeout: 30_000,
  })
})
