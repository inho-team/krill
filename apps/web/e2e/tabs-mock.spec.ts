import { pickValue, select } from './pick.js'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { closeChannelTab } from './channel-tab.js'

const shot = async (page: Page, name: string) => {
  if (process.env.PITTER_E2E_SHOTS) await page.screenshot({ path: `${process.env.PITTER_E2E_SHOTS}/${name}.png` })
}

test.beforeEach(async ({ page }) => {
  await page.goto('/?mock=1&lang=en')
  await closeChannelTab(page)
  for (const id of ['t1', 't2']) await page.locator(`[data-terminal-id="${id}"]`).click()
})

test('shows the close button on the active tab, the hovered tab and the tab selected by keyboard', async ({ page }) => {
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

test('reordering tabs keeps the selection and terminal', async ({ page }) => {
  const tabs = page.locator('[data-tab]')
  const terminal = await page.locator('.xterm:visible').elementHandle()
  await tabs.last().dragTo(tabs.first(), { targetPosition: { x: 8, y: 12 } })
  await expect(tabs.first()).toHaveText('cargo build')
  await expect(tabs.first().getByRole('tab')).toHaveAttribute('aria-selected', 'true')
  await tabs.first().getByRole('tab').press('Shift+ArrowRight')
  await expect(tabs.last()).toHaveText('cargo build')
  expect(await terminal?.evaluate((el) => el.isConnected)).toBe(true)
})

test('overflowing tabs scroll sideways and keep the selected tab and new tab menu visible', async ({ page }) => {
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
  await page.setViewportSize({ width: 1530, height: 820 })
  await expect(left).toHaveCount(0)
  // When every tab is visible, there is no tab list button either. Splitting is in the tab's right-click menu.
  await expect(page.getByRole('button', { name: 'More tabs' })).toHaveCount(0)
  await tabs.first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Split right' }).click()
  await expect(page.locator('[data-pane]:visible')).toHaveCount(2)
})

test('keeps the whole new tab menu inside short windows, by wheel and by keyboard', async ({ page }) => {
  const add = page.getByRole('button', { name: 'New tab', exact: true })
  const menu = page.getByRole('menu')
  const last = menu.getByRole('menuitem').last()
  const gap = (height: number) => menu.evaluate((el, h) => h - el.getBoundingClientRect().bottom, height)
  await add.click()
  // Resize while the menu stays open, both shorter and taller. The width stays the same.
  for (const height of [820, 600, 420, 700]) {
    await page.setViewportSize({ width: 1440, height })
    await expect.poll(() => gap(height)).toBe(8)
    await expect(menu).toBeInViewport({ ratio: 1 })
  }
  await page.setViewportSize({ width: 1440, height: 1200 })
  await expect.poll(() => menu.evaluate((el) => el.scrollHeight - el.clientHeight)).toBe(0)
  await page.setViewportSize({ width: 1440, height: 420 })
  await expect.poll(() => gap(420)).toBe(8)
  await expect(last).not.toBeInViewport()
  await menu.hover()
  await page.mouse.wheel(0, 2000)
  await expect(last).toBeInViewport({ ratio: 1 })
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)

  // Tab reaches every row, and each focused row scrolls fully into view.
  await add.focus()
  await page.keyboard.press('Enter')
  await expect(last).not.toBeInViewport()
  const stops = await menu.locator('button:enabled, select, input').count()
  const focused = menu.locator(':focus')
  for (let i = 0; i < stops; i++) {
    await page.keyboard.press('Tab')
    // Scrolling stops at whole pixels, so a fraction of a pixel of the row may stay hidden.
    await expect(focused).toBeInViewport({ ratio: 0.99 })
  }
  await expect(last).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
})

test('keeps the new tab menu of a lower tab group inside the window', async ({ page }) => {
  await page.setViewportSize({ width: 1160, height: 700 })
  await page
    .locator('[data-tab]')
    .last()
    .dragTo(page.locator('.tab-area-panel:visible').first(), { targetPosition: { x: 300, y: 480 } })
  await expect(page.locator('.tab-area-strip')).toHaveCount(2)
  await page.getByRole('button', { name: 'New tab', exact: true }).last().click()
  const menu = page.getByRole('menu')
  await expect(menu).toBeInViewport({ ratio: 1 })
  await menu.getByRole('menuitem').last().scrollIntoViewIfNeeded()
  await expect(menu.getByRole('menuitem').last()).toBeInViewport({ ratio: 1 })
})

test('keeps the list of many tabs inside short windows and lower tab groups', async ({ page }) => {
  await page.setViewportSize({ width: 1160, height: 820 })
  const add = page.getByRole('button', { name: 'New tab', exact: true })
  const tabs = page.locator('[data-tab]')
  for (let i = 0; i < 26; i++) {
    await add.click()
    await page
      .getByRole('menuitem', { name: /Terminal/ })
      .first()
      .click()
    await expect(tabs).toHaveCount(i + 3)
  }
  const more = page.getByRole('button', { name: 'More tabs' })
  const menu = page.getByRole('menu')
  const rows = menu.getByRole('menuitem')
  const gap = (height: number) => menu.evaluate((el, h) => h - el.getBoundingClientRect().bottom, height)
  await more.click()
  await expect(rows).toHaveCount(28)
  // Resize while the list stays open. The width stays the same.
  for (const height of [820, 600, 420, 700]) {
    await page.setViewportSize({ width: 1160, height })
    await expect.poll(() => gap(height)).toBe(8)
    await expect(menu).toBeInViewport({ ratio: 1 })
  }
  await expect(rows.last()).not.toBeInViewport()
  await menu.hover()
  await page.mouse.wheel(0, 2000)
  await expect(rows.last()).toBeInViewport({ ratio: 1 })
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)

  // Tab reaches every row, and Enter on the last one selects its tab.
  await more.focus()
  await page.keyboard.press('Enter')
  for (let i = 0; i < 28; i++) {
    await page.keyboard.press('Tab')
    await expect(rows.nth(i)).toBeFocused()
    await expect(rows.nth(i)).toBeInViewport({ ratio: 0.99 })
  }
  await page.keyboard.press('Enter')
  await expect(menu).toHaveCount(0)
  await expect(tabs.last().getByRole('tab')).toHaveAttribute('aria-selected', 'true')

  // Move the last tab to a group above, so that the long list opens from the lower group.
  await tabs.last().dragTo(page.locator('.tab-area-panel:visible').first(), { targetPosition: { x: 300, y: 20 } })
  await expect(page.locator('.tab-area-strip')).toHaveCount(2)
  await more.click()
  await expect(rows).toHaveCount(27)
  expect((await menu.boundingBox())!.y).toBeGreaterThan(350)
  await expect.poll(() => gap(700)).toBe(8)
  await rows.last().focus()
  await expect(rows.last()).toBeInViewport({ ratio: 0.99 })
})

test('Ctrl+Tab holds the selection and tells recently visited order from display order', async ({ page }) => {
  await page.getByRole('button', { name: 'New tab', exact: true }).click()
  await page
    .getByRole('menuitem', { name: /Terminal/ })
    .first()
    .click()
  const tabs = page.locator('[data-tab] [role=tab]')
  await expect(tabs).toHaveCount(3)
  await tabs.first().click()
  const choose = page.locator('[data-recent-tabs]')
  const current = choose.locator('[aria-current=true]')
  const third = await tabs.nth(2).innerText()
  await page.keyboard.down('Control')
  await page.keyboard.press('Tab')
  await expect(current).toHaveText(third)
  await expect(tabs.first()).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Tab')
  await expect(current).toHaveText('cargo build')
  await page.keyboard.press('Shift+Tab')
  await expect(current).toHaveText(third)
  await page.keyboard.press('Escape')
  await page.keyboard.up('Control')
  await expect(choose).toHaveCount(0)
  await expect(tabs.first()).toHaveAttribute('aria-selected', 'true')
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const d = page.getByRole('dialog', { name: 'Settings' })
  await pickValue(select(d, 'Ctrl+Tab order'), 'sequential')
  await page.keyboard.press('Control+Tab')
  await expect(choose).toHaveCount(0)
  await d.getByRole('button', { name: 'Close', exact: true }).click()
  await page.keyboard.press('Control+Tab')
  await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Control+Shift+Tab')
  await expect(tabs.first()).toHaveAttribute('aria-selected', 'true')
})

const boxOf = async (l: Locator) => (await l.boundingBox())!

test('the terminal carries on through dragging a tab to split, moving the line and merging again', async ({ page }) => {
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

  // Pressing another group moves focus. A new tab opens in that group.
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

test('splits down from the tab menu and closes that split', async ({ page }) => {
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
