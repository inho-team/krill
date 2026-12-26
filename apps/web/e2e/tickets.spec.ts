import { expect, test, type Page } from '@playwright/test'
import { E2E_URL } from './real-env.js'
import { pick } from './pick.js'

// 실제 서버 + 적합성 시험 기기의 orca. 티켓·팀원은 시험 서버의 임시 저장소에만 쓰고,
// 팀원 세션은 시험 워크트리에서만 만들고 끝에 닫는다(PITTER_E2E_AGENT=1).
test.skip(!process.env.PITTER_E2E_HOST || process.env.PITTER_E2E_AGENT !== '1', 'PITTER_E2E_AGENT=1이 없으면 건너뛴다')
test.describe.configure({ mode: 'serial' })

let page: Page
const NAME = 'E2E티켓봇'
const TITLE = 'Reply with exactly the word PONG and nothing else.'
const ticketRow = () => page.locator('aside [data-ticket]', { hasText: TITLE })

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
})

test.afterAll(async () => {
  const tab = page.locator('[data-tab]').first()
  if (await tab.count()) {
    await tab.click({ button: 'right' }).catch(() => undefined)
    await page
      .getByRole('menuitem', { name: 'Close session' })
      .click({ timeout: 3_000 })
      .catch(() => undefined)
  }
  if (await ticketRow().count()) {
    await ticketRow().click()
    const dlg = page.getByRole('dialog')
    await dlg.getByRole('button', { name: 'Delete ticket' }).click()
    await dlg.getByRole('button', { name: /^Delete PIT-/ }).click()
    await expect(ticketRow()).toHaveCount(0)
  }
  await page.getByRole('button', { name: 'Bots', exact: true }).click()
  const row = page.locator('[data-member]', { hasText: NAME })
  if (await row.count()) {
    await row.getByRole('button', { name: 'Bot settings' }).click()
    const dlg = page.getByRole('dialog')
    await dlg.getByRole('button', { name: 'Delete bot' }).click()
    await dlg.getByRole('button', { name: `Delete ${NAME}?` }).click()
    await expect(row).toHaveCount(0)
  }
  await page.close()
})

test('create a member and a ticket assigned to it', async () => {
  await page.goto(E2E_URL)
  const wt = page.locator('[data-kind="worktree"]', { hasText: 'krill-conf-' }).first()
  await expect(wt).toBeVisible({ timeout: 20_000 })
  await wt.click()
  await page.getByRole('button', { name: 'Bots', exact: true }).click()
  await page.getByRole('button', { name: 'Add bot' }).click()
  const m = page.getByRole('dialog', { name: 'New bot' })
  await m.getByLabel('Name').fill(NAME)
  await m.getByRole('button', { name: 'Save' }).click()
  await expect(m).toBeHidden()

  await page.getByRole('button', { name: 'New ticket' }).click()
  const dlg = page.getByRole('dialog', { name: 'New ticket' })
  await dlg.getByLabel('Title').fill(TITLE)
  await pick(dlg.getByRole('button', { name: /Assignee$/ }), NAME)
  await dlg.getByRole('button', { name: 'Create ticket' }).click()
  await expect(ticketRow()).toContainText(NAME)
})

test('start with the member sends the ticket and moves it to In progress', async () => {
  test.setTimeout(300_000)
  await ticketRow().click()
  await page.getByRole('button', { name: `Start with ${NAME}` }).click()
  await expect(page.locator('[data-item="answer"]').filter({ hasText: 'PONG' }).first()).toBeVisible({
    timeout: 240_000,
  })
  await expect(page.getByRole('tab', { name: new RegExp(NAME) })).toBeVisible()
  await expect(page.locator('aside section', { hasText: 'In progress' }).locator('[data-ticket]')).toContainText(TITLE)
  await page.screenshot({ path: '/tmp/krill-b6-tickets-e2e.png' })
})
