import { expect, test, type Locator, type Page } from '@playwright/test'

const shot = async (page: Page, name: string) => {
  if (process.env.PITTER_E2E_SHOTS) await page.screenshot({ path: `${process.env.PITTER_E2E_SHOTS}/${name}.png` })
}

test.beforeEach(async ({ page }) => {
  await page.goto('/?mock=1&lang=en')
  for (const id of ['t1', 't2']) await page.locator(`[data-terminal-id="${id}"]`).click()
})

test('활성 탭, 가리킨 탭과 키보드로 고른 탭에 닫기 단추를 표시한다', async ({ page }) => {
  const tabs = page.locator('[data-tab]')
  const first = tabs.first()
  const close = first.locator('.tab-close')
  await expect(first).toHaveCSS('height', '26px')
  await expect(first).toHaveCSS('border-radius', '8px')
  await expect(close).toHaveCSS('opacity', '0')
  await expect(tabs.last().locator('.tab-close')).toHaveCSS('opacity', '1')
  await first.hover()
  await expect(close).toHaveCSS('opacity', '1')
  await page.mouse.move(100, 400)
  await close.focus()
  await expect(close).toHaveCSS('opacity', '1')
  await first.getByRole('tab').press('End')
  await expect(tabs.last().getByRole('tab')).toHaveAttribute('aria-selected', 'true')
  await tabs.last().getByRole('tab').press('ArrowRight')
  await expect(first.getByRole('tab')).toHaveAttribute('aria-selected', 'true')
  await tabs.last().click({ button: 'middle' })
  await expect(tabs).toHaveCount(1)
  await expect(first).toHaveText('zsh · st')
})

test('탭 순서를 바꿔도 선택과 터미널을 유지한다', async ({ page }) => {
  const tabs = page.locator('[data-tab]')
  const terminal = await page.locator('.xterm:visible').elementHandle()
  await tabs.last().dragTo(tabs.first(), { targetPosition: { x: 8, y: 12 } })
  await expect(tabs.first()).toHaveText('cargo build')
  await expect(tabs.first().getByRole('tab')).toHaveAttribute('aria-selected', 'true')
  await tabs.first().getByRole('tab').press('Shift+ArrowRight')
  await expect(tabs.last()).toHaveText('cargo build')
  expect(await terminal?.evaluate((el) => el.isConnected)).toBe(true)
})

test('넘친 탭을 가로로 스크롤하고 선택한 탭과 새 탭 메뉴를 보여 준다', async ({ page }) => {
  await page.setViewportSize({ width: 1160, height: 820 })
  const add = page.getByRole('button', { name: 'New tab', exact: true })
  const tabs = page.locator('[data-tab]')
  for (let i = 0; i < 6; i++) {
    await add.click()
    await page
      .getByRole('menuitem', { name: /Terminal/ })
      .first()
      .click()
    await expect(tabs).toHaveCount(i + 3)
  }
  await expect(tabs.last()).toBeInViewport({ ratio: 0.99 })
  const left = page.getByRole('button', { name: 'Scroll tabs left' })
  await left.click()
  await expect(page.getByRole('button', { name: 'Scroll tabs right' })).toBeEnabled()
  await page.getByRole('button', { name: 'More tabs' }).click()
  await page.getByRole('menuitem', { name: 'zsh · st' }).click()
  await expect(tabs.first()).toBeInViewport({ ratio: 0.99 })
  await expect(tabs.first()).toHaveCSS('width', '88px')
  await add.click()
  await expect(page.getByRole('menu')).toBeInViewport({ ratio: 0.99 })
  const menu = (await page.getByRole('menu').boundingBox())!
  const center = (await page.locator('main').boundingBox())!
  expect(menu.x + menu.width).toBeLessThanOrEqual(center.x + center.width)
  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 1510, height: 820 })
  await expect(left).toHaveCount(0)
  // 모든 탭이 보이면 탭 목록 단추도 없다. 분할은 탭의 오른쪽 클릭 메뉴에 있다.
  await expect(page.getByRole('button', { name: 'More tabs' })).toHaveCount(0)
  await tabs.first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Split right' }).click()
  await expect(page.locator('[data-pane]:visible')).toHaveCount(2)
})

const boxOf = async (l: Locator) => (await l.boundingBox())!

test('탭을 끌어 화면을 나누고, 선을 옮기고, 다시 합쳐도 터미널이 이어진다', async ({ page }) => {
  const strips = page.locator('.tab-area-strip')
  const panels = page.locator('[data-tab-panel]:visible')
  const terminal = await page.locator('.xterm:visible').elementHandle()
  const whole = await boxOf(panels.first())
  await page
    .locator('[data-tab]')
    .last()
    .dragTo(panels.first(), { targetPosition: { x: whole.width - 40, y: whole.height / 2 } })
  await expect(strips).toHaveCount(2)
  await expect(panels).toHaveCount(2)
  await expect(page.locator('.tab-area-drop')).toHaveCount(0)
  const right = panels.filter({ has: page.locator('.xterm') }).last()
  await expect.poll(async () => Math.round((await boxOf(right)).width / whole.width / 0.1) / 10).toBe(0.5)
  expect(await terminal?.evaluate((el) => el.isConnected)).toBe(true)
  await expect(strips.last()).toHaveAttribute('data-focused', 'true')
  await shot(page, 'tab-groups')

  // 다른 그룹을 누르면 초점이 옮겨 간다. 새 탭은 그 그룹에 열린다.
  await page.locator('.xterm:visible').first().click()
  await expect(strips.first()).toHaveAttribute('data-focused', 'true')

  const line = page.locator('.tab-area-divider')
  const at = await boxOf(line)
  await page.mouse.move(at.x, at.y + 200)
  await page.mouse.down()
  await page.mouse.move(at.x - 100, at.y + 200, { steps: 4 })
  await page.mouse.up()
  expect(Math.round((await boxOf(line)).x)).toBe(Math.round(at.x - 100))
  await line.dblclick()
  expect(Math.round((await boxOf(line)).x)).toBe(Math.round(at.x))

  await strips.last().locator('[data-tab]').dragTo(panels.first())
  await expect(strips).toHaveCount(1)
  await expect(page.locator('[data-tab]')).toHaveCount(2)
  expect(await terminal?.evaluate((el) => el.isConnected)).toBe(true)
})

test('탭 메뉴로 아래에 나누고, 그 분할을 닫는다', async ({ page }) => {
  const tabs = page.locator('[data-tab]')
  await tabs.last().click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Move to a new split below' }).click()
  const strips = page.locator('.tab-area-strip')
  await expect(strips).toHaveCount(2)
  expect((await boxOf(strips.last())).y).toBeGreaterThan((await boxOf(strips.first())).y + 200)
  await shot(page, 'tab-groups-below')
  await strips.last().locator('[data-tab]').click({ button: 'right' })
  await expect(page.getByRole('menuitem', { name: 'Move to a new split below' })).toHaveCount(0)
  await page.getByRole('menuitem', { name: 'Close split pane' }).click()
  await expect(strips).toHaveCount(1)
  await expect(tabs).toHaveCount(1)
})
