import { expect, test } from '@playwright/test'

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
  await page.setViewportSize({ width: 1800, height: 820 })
  await expect(left).toHaveCount(0)
  // 모든 탭이 보이면 탭 목록 단추도 없다. 분할은 탭의 오른쪽 클릭 메뉴에 있다.
  await expect(page.getByRole('button', { name: 'More tabs' })).toHaveCount(0)
  await tabs.first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Split right' }).click()
  await expect(page.locator('[data-pane]:visible')).toHaveCount(2)
})
