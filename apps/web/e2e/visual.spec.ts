import { expect, test, type Page } from '@playwright/test'
import { E2E_EXT_URL, E2E_PORT, E2E_SCRATCH, E2E_TOKEN, E2E_URL } from './real-env.js'

// 실제 에이전트가 그린 차트가 채팅에 뜨는지 본다. 시험 워크트리에서만 세션을 만들고 끝에 닫는다.
test.skip(!process.env.PITTER_E2E_HOST || process.env.PITTER_E2E_AGENT !== '1', 'PITTER_E2E_AGENT=1이 없으면 건너뛴다')
test.describe.configure({ mode: 'serial' })
test.setTimeout(420_000)

let page: Page
const figure = (p: Page) => p.locator('[data-item="visual"]')
const chart = (p: Page, n = 0) => figure(p).nth(n).frameLocator('iframe').locator('body')
const idle = () => expect(page.getByRole('button', { name: 'Send' })).toBeVisible({ timeout: 300_000 })

async function say(text: string) {
  const box = page.getByRole('textbox', { name: /anything/ })
  await box.fill(text)
  await box.press('Enter')
  await expect(page.getByRole('button', { name: /^Stop/ })).toBeVisible({ timeout: 30_000 })
  await idle()
}

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
})
test.afterAll(async () => {
  await page
    .locator('[data-tab]')
    .filter({ has: page.getByRole('tab') })
    .first()
    .click({ button: 'right' })
    .catch(() => undefined)
  await page
    .getByRole('menuitem', { name: 'Close session' })
    .click({ timeout: 3_000 })
    .catch(() => undefined)
  await page.close()
})

test('차트로 보여 달라고만 하면 그 자리에 뜬다', async () => {
  await page.goto(E2E_URL)
  await page.locator('[data-kind="worktree"]', { hasText: E2E_SCRATCH }).first().click({ timeout: 20_000 })
  await page.getByRole('button', { name: 'New tab', exact: true }).click()
  await page.getByRole('menuitem', { name: /Claude Code/ }).click({ timeout: 20_000 })
  await say('지역별 지연 시간이 서울 31ms, 도쿄 82ms, 싱가포르 64ms야. 차트로 보여 줘')
  await expect(figure(page).first()).toBeVisible()
  await expect(chart(page)).toContainText('도쿄')
  expect(
    await figure(page)
      .first()
      .locator('iframe')
      .evaluate((f) => (f as HTMLElement).offsetHeight),
  ).toBeGreaterThan(80)
  expect(await page.getByText('::orca-visual').count()).toBe(0)
})

test('테마, 크게 보기, 새로 고침', async () => {
  const bg = () =>
    chart(page).evaluate((b) => getComputedStyle(b.ownerDocument.documentElement).getPropertyValue('--background'))
  const dark = await bg()
  await page.evaluate(() => document.documentElement.classList.add('light'))
  await expect.poll(bg).not.toBe(dark)
  await page.evaluate(() => document.documentElement.classList.remove('light'))
  await figure(page).first().getByRole('button', { name: 'Expand' }).click()
  await expect(page.getByRole('dialog').frameLocator('iframe').locator('body')).toContainText('도쿄')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)

  await say(
    '방금 만든 그 HTML 파일을 직접 고쳐서 "도쿄"를 "오사카"로 바꿔 줘. 새 그림 줄은 쓰지 말고 "고침"이라고만 답해.',
  )
  await figure(page).first().getByRole('button', { name: 'Reload' }).click()
  await expect(chart(page)).toContainText('오사카')
})

test('로컬 이미지가 든 그림과 마크다운', async () => {
  await say(
    '작은 PNG 파일을 python3로 하나 만들어 그림 폴더에 두고, 그 이미지를 <img>로 넣은 HTML 그림을 새로 보여 줘. 그림 줄 다음에는 ' +
      '마크다운 표(2행), 두 단계 목록, ```ts 코드 블록, 그리고 "**서울(본사)**은 빠르다" 문장을 그대로 써 줘.',
  )
  const img = figure(page).last().frameLocator('iframe').locator('img').first()
  await expect.poll(() => img.evaluate((i) => (i as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
  const last = page.locator('.md').last()
  await expect(page.locator('.md table').last()).toBeVisible()
  await expect(page.locator('.md ul ul').last()).toBeVisible()
  await expect(page.locator('.md-code').last()).toBeVisible()
  await expect(page.locator('.md strong', { hasText: /^서울\(본사\)$/ }).last()).toBeVisible()
  await expect(last).toBeVisible()
})

test('폰에서도 같은 차트가 뜨고 옆으로 밀리지 않는다', async ({ browser }) => {
  const auth = { authorization: `Bearer ${E2E_TOKEN}` }
  const made = await fetch(`http://127.0.0.1:${E2E_PORT}/api/v1/remote/code`, { method: 'POST', headers: auth })
  const { code } = (await made.json()) as { code: string }
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  const phone = await context.newPage()
  await phone.goto(`${E2E_EXT_URL}/pair?code=${code}`)
  await phone.getByLabel('Name of this phone').fill('E2E phone')
  await phone.getByRole('button', { name: 'Add this phone' }).click()
  await expect(phone.getByRole('heading', { name: 'Bots' })).toBeVisible({ timeout: 20_000 })
  await phone.goto(`${E2E_EXT_URL}/?lang=en`)
  await phone.getByRole('button', { name: 'Spaces' }).click()
  // 시험 워크트리의 세션은 하나뿐이고, 줄은 터미널 다음에 온다.
  const wt = phone.locator('[data-kind="worktree"]', { hasText: E2E_SCRATCH }).first()
  await wt.getByRole('button').last().click({ timeout: 20_000 })
  await expect(figure(phone).first()).toBeVisible({ timeout: 30_000 })
  await figure(phone).first().scrollIntoViewIfNeeded()
  await expect(chart(phone)).toContainText('오사카')
  const over = await phone
    .getByRole('log')
    .evaluate((el) => el.parentElement!.scrollWidth - el.parentElement!.clientWidth)
  expect(over).toBe(0)
  await context.close()
})
