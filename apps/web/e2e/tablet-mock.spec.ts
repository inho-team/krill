import { expect, test, type Page } from '@playwright/test'
import { closeChannelTab } from './channel-tab.js'

// 태블릿과 폰 배치(원격 동등화 설계 5·6절). 가짜 API에 등록한 기기처럼 붙고, 손가락으로만 누른다.
test.use({ hasTouch: true })

const open = async (page: Page, width: number, height: number) => {
  await page.setViewportSize({ width, height })
  await page.goto('/?mock=1&device=1&lang=en')
}
const width = async (page: Page, sel: string) => (await page.locator(sel).boundingBox())!.width
const noOverflow = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)

test('820: 가운데가 레일을 뺀 전체 폭이고, 서랍에서 터미널을 열면 닫힌다', async ({ page }) => {
  await open(page, 820, 1180)
  expect(await width(page, '[data-region="center"]')).toBe(772)
  await page.getByRole('button', { name: 'Open left panel' }).tap()
  const drawer = page.getByRole('dialog', { name: 'Left panel' })
  await expect(drawer).toBeVisible()
  await drawer.getByRole('button', { name: /zsh · st/ }).tap()
  await expect(drawer).toHaveCount(0)
  await expect(page.locator('.xterm')).toBeVisible()
  // 등록한 기기의 터치 화면에는 단축키 줄이 있고, 자기 폰 크기 띠는 없다.
  await expect(page.locator('[data-shortcut-keys]')).toBeVisible()
  await expect(page.locator('[data-phone-fit]')).toHaveCount(0)
  await noOverflow(page)
})

test('820: 오른쪽 서랍에서 Git을 쓰고, 돌려서 넓어지면 제자리에 고정된다', async ({ page }) => {
  await open(page, 820, 1180)
  await page.getByRole('button', { name: 'Open right panel' }).tap()
  await page.getByRole('tab', { name: /^Git/ }).tap()
  await expect(page.getByRole('dialog', { name: 'Right panel' })).toBeVisible()
  await page.setViewportSize({ width: 1180, height: 820 })
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.locator('[data-drawer-backdrop]')).toHaveCount(0)
  expect(await width(page, '[data-region="right"]')).toBe(291)
})

test('1024: 왼쪽은 고정이고 오른쪽만 서랍이다', async ({ page }) => {
  await open(page, 1024, 1366)
  expect(await width(page, '[data-region="left"]')).toBe(281)
  expect(await width(page, '[data-region="center"]')).toBeGreaterThanOrEqual(690)
  await expect(page.locator('[data-region="right"]')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Open right panel' })).toBeVisible()
  await noOverflow(page)
})

test('1180: 양쪽 고정', async ({ page }) => {
  await open(page, 1180, 820)
  expect(await width(page, '[data-region="left"]')).toBe(281)
  expect(await width(page, '[data-region="right"]')).toBe(291)
  expect(await width(page, '[data-region="center"]')).toBeGreaterThanOrEqual(560)
  await noOverflow(page)
})

test('1180: 패널 경계를 손가락으로 끌어 폭을 바꾸고, 다시 열어도 그대로다', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'CDP 터치는 Chromium에만 있다')
  await open(page, 1180, 820)
  const s = (await page.getByRole('separator', { name: 'Resize left panel' }).boundingBox())!
  const cdp = await page.context().newCDPSession(page)
  const at = (dx: number) => ({ touchPoints: [{ x: s.x + s.width / 2 + dx, y: 400 }] })
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', ...at(0) })
  for (const dx of [-15, -30, -40]) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', ...at(dx) })
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  expect(await width(page, '[data-region="left"]')).toBe(241)
  await page.reload()
  expect(await width(page, '[data-region="left"]')).toBe(241)
  await noOverflow(page)
})

test('탭을 길게 누르면 메뉴가 열려 남아 있다', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'CDP 터치는 Chromium에만 있다')
  await open(page, 1180, 820)
  await closeChannelTab(page)
  await page
    .getByRole('button', { name: /zsh · st/ })
    .first()
    .tap()
  const b = (await page.locator('[data-tab]').first().boundingBox())!
  const cdp = await page.context().newCDPSession(page)
  const touchPoints = [{ x: b.x + 30, y: b.y + 20 }]
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints })
  await page.waitForTimeout(700)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await page.waitForTimeout(300)
  const item = page.getByRole('menuitem', { name: 'Close terminal' })
  await expect(item).toBeVisible()
  expect((await item.boundingBox())!.height).toBeGreaterThanOrEqual(44)
})

test('분할 선을 손가락으로 끈다', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'CDP 터치는 Chromium에만 있다')
  await open(page, 1180, 820)
  await closeChannelTab(page)
  await page
    .getByRole('button', { name: /zsh · st/ })
    .first()
    .tap()
  await page.locator('[data-tab]').first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Split right' }).tap()
  await expect(page.locator('[data-pane]')).toHaveCount(2)
  const s = (await page.locator('main').getByRole('separator').boundingBox())!
  const before = (await page.locator('[data-pane]').first().boundingBox())!.width
  const cdp = await page.context().newCDPSession(page)
  const y = s.y + s.height / 2
  // 선에서 8px 벗어나 잡아도 된다.
  const at = (dx: number) => ({ touchPoints: [{ x: s.x + 8 + dx, y }] })
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', ...at(0) })
  for (const dx of [-10, -25, -40]) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', ...at(dx) })
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  const after = (await page.locator('[data-pane]').first().boundingBox())!.width
  expect(before - after).toBeGreaterThan(20)
})

test('390: 파일과 모든 Git 기능을 연다', async ({ page }) => {
  await open(page, 390, 844)
  await page.getByRole('button', { name: 'Spaces' }).tap()
  await page.getByRole('button', { name: 'Files', exact: true }).tap()
  await page
    .getByRole('button', { name: /\/ main$/ })
    .first()
    .tap()
  const row = page.locator('[data-file-row]').first()
  await expect(row).toBeVisible()
  expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await noOverflow(page)
  await page.getByRole('button', { name: 'Back' }).tap()
  await page.getByRole('button', { name: /^Git/ }).tap()
  await page.getByRole('button', { name: 'All Git actions' }).tap()
  await page.getByRole('button', { name: /^Check out branch/ }).tap()
  const menu = page.getByRole('menu', { name: 'Check out branch' })
  await expect(menu).toBeVisible()
  const button = (await page.getByRole('button', { name: /^Check out branch/ }).boundingBox())!
  expect((await menu.boundingBox())!.y).toBeGreaterThanOrEqual(button.y + button.height)
  await noOverflow(page)
})

test('390: 터미널을 나누면 칸을 골라 본다', async ({ page }) => {
  await open(page, 390, 844)
  await page.getByRole('button', { name: 'Spaces' }).tap()
  await page.getByRole('button', { name: /zsh · st/ }).tap()
  await page.getByRole('button', { name: 'More' }).tap()
  await page.getByRole('menuitem', { name: 'Split right' }).tap()
  await expect(page.locator('[data-pane-strip] button')).toHaveCount(2)
  await expect(page.locator('[data-terminal]')).toHaveCount(1)
  const second = await page.locator('[data-terminal]').getAttribute('data-terminal')
  await page.getByRole('button', { name: /^Pane 1/ }).tap()
  await expect(page.locator('[data-terminal]')).toHaveCount(1)
  expect(await page.locator('[data-terminal]').getAttribute('data-terminal')).not.toBe(second)
  await noOverflow(page)
})
