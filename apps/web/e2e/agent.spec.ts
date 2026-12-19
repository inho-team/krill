import { expect, test, type Page } from '@playwright/test'
import { E2E_URL } from './real-env.js'

// 실제 서버 + 적합성 시험 기기의 orca. 시험 워크트리에서만 에이전트 세션을 만들고 끝에 닫는다.
// 에이전트가 로그인된 기기에서만 돈다(KRILL_E2E_AGENT=1).
test.skip(!process.env.KRILL_E2E_HOST || process.env.KRILL_E2E_AGENT !== '1', 'KRILL_E2E_AGENT=1이 없으면 건너뛴다')
test.describe.configure({ mode: 'serial' })

let page: Page
const answers = () => page.locator('[data-item="answer"]')
const composer = () => page.getByRole('textbox', { name: /anything/ })

async function say(text: string) {
  await composer().fill(text)
  await composer().press('Enter')
}

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
})

test.afterAll(async () => {
  // 세션을 닫는다(탭이 남아 있으면 문맥 메뉴로).
  const tab = page
    .locator('[data-tab]')
    .filter({ has: page.getByRole('tab') })
    .first()
  if (await tab.count()) {
    await tab.click({ button: 'right' }).catch(() => undefined)
    await page
      .getByRole('menuitem', { name: 'Close session' })
      .click({ timeout: 3_000 })
      .catch(() => undefined)
  }
  await page.close()
})

test('starts claude and shows answer', async () => {
  test.setTimeout(300_000)
  await page.goto(E2E_URL)
  const wt = page.locator('[data-kind="worktree"]', { hasText: 'krill-conf-' }).first()
  await expect(wt).toBeVisible({ timeout: 20_000 })
  await wt.click()
  await page.getByRole('button', { name: 'New tab', exact: true }).click()
  await page.getByRole('menuitem', { name: /Claude Code/ }).click({ timeout: 20_000 })
  await expect(composer()).toBeVisible()
  await say('Reply with exactly the word PONG and nothing else.')
  await expect(answers().filter({ hasText: 'PONG' }).first()).toBeVisible({ timeout: 240_000 })
})

test('follow-up appears', async () => {
  test.setTimeout(300_000)
  await expect(page.getByRole('button', { name: 'Send' })).toBeVisible({ timeout: 120_000 })
  await say('Now reply with exactly the word PING and nothing else.')
  await expect(answers().filter({ hasText: 'PING' }).first()).toBeVisible({ timeout: 240_000 })
})

test('stop button stops', async () => {
  test.setTimeout(300_000)
  await expect(page.getByRole('button', { name: 'Send' })).toBeVisible({ timeout: 120_000 })
  await say('Count slowly from 1 to 300, one number per line, with a short sentence after each number.')
  const stop = page.getByRole('button', { name: 'Stop Claude Code' })
  await expect(stop).toBeVisible({ timeout: 120_000 })
  await stop.click()
  await expect(page.getByRole('button', { name: 'Send' })).toBeVisible({ timeout: 120_000 })
})

test('agents panel lists the session', async () => {
  await page.getByRole('tab', { name: /^Agents/ }).click()
  await expect(page.getByRole('group').first()).toBeVisible({ timeout: 30_000 })
  await expect(page.getByRole('group').first().locator('button.row')).toHaveCount(1)
  await page.screenshot({ path: '/tmp/krill-b1b-agent-e2e.png' })
})

test('open in terminal opens a terminal tab', async () => {
  test.setTimeout(120_000)
  const agentTab = page.locator('[data-tab]').first()
  await agentTab.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Open in terminal' }).click()
  await expect(page.locator('.xterm')).toHaveCount(1, { timeout: 30_000 })
  await expect(page.locator('[data-tab]')).toHaveCount(2)
  // 터미널 탭을 닫고 에이전트 탭으로 돌아간다(afterAll이 세션을 닫는다).
  await page
    .locator('[data-tab]')
    .nth(1)
    .getByRole('button', { name: /^Close/ })
    .click()
})
