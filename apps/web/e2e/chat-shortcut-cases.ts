import { expect, test, type Page } from '@playwright/test'
import { openMember } from './open-member.js'

async function choose(page: Page, label: string) {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Settings' })
  const button = dialog.getByRole('button', { name: label, exact: true })
  await button.click()
  await expect(button).toHaveAttribute('aria-pressed', 'true')
  await dialog.getByRole('button', { name: 'Close' }).click()
}

export function registerChatShortcuts() {
  test('when the first queued message comes back, the shortcut does not send the next one, and it can be resent by hand', async ({
    page,
  }) => {
    await page.goto('/?mock=1&lang=en&chat=queue-held')
    await openMember(page, 1440)
    const modifier = await page.evaluate(() => (navigator.platform.startsWith('Mac') ? 'Meta' : 'Control'))
    const card = page.locator('[data-composer]')
    const first = page.locator('[data-queued="m4"]')
    await expect(first).toBeVisible()
    await card.locator('textarea').focus()
    await page.keyboard.down(modifier)
    await expect(card.locator('[data-composer-action]')).toHaveAccessibleName(/^Stop /)
    await page.keyboard.press('Enter')
    await page.keyboard.up(modifier)
    await expect(first).toBeVisible()
    await first.getByRole('button', { name: 'Send now' }).click()
    await expect(first).toHaveCount(0)
    await expect(page.locator('[data-queued="m1"]')).toBeVisible()
  })

  test('holding the modifier previews send now and send first in queue', async ({ page }) => {
    await page.goto('/?mock=1&lang=en&chat=queue')
    await openMember(page, 1440)
    const modifier = await page.evaluate(() => (navigator.platform.startsWith('Mac') ? 'Meta' : 'Control'))
    const card = page.locator('[data-composer]')
    const input = card.locator('textarea')
    const action = card.locator('[data-composer-action]')
    await input.fill('draft')
    await page.keyboard.down(modifier)
    await expect(action).toHaveAccessibleName('Send now')
    await page.keyboard.up(modifier)
    await expect(action).toHaveAccessibleName('Send')
    await input.fill('')
    await page.keyboard.down(modifier)
    await expect(action).toHaveAccessibleName('Send first queued message')
    await action.click()
    await page.keyboard.up(modifier)
    await expect(page.locator('[data-queued="m1"]')).toHaveCount(0)
    await expect(page.locator('[data-queued="m2"]')).toHaveCount(1)
    await expect(action).toHaveAccessibleName(/^Stop /)
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Settings' })
    await dialog.getByRole('checkbox', { name: 'Queue follow-ups while working' }).uncheck()
    await dialog.getByRole('button', { name: 'Close' }).click()
    await input.fill('later')
    await page.keyboard.down(modifier)
    await expect(action).toHaveAccessibleName('Queue')
    await page.keyboard.up(modifier)
    await expect(input).toHaveValue('later')
  })

  test('saves with the chosen send key when editing the queue too', async ({ page }) => {
    await page.goto('/?mock=1&lang=en&chat=queue')
    await openMember(page, 1440)
    const mac = await page.evaluate(() => navigator.platform.startsWith('Mac'))
    await choose(page, mac ? '⇧ Enter' : 'Shift+Enter')
    const first = page.locator('[data-queued="m1"]')
    await first.hover()
    await first.getByRole('button', { name: 'Edit' }).click()
    const input = first.getByRole('textbox')
    await input.fill('line one')
    await input.press('Enter')
    await expect(input).toHaveValue('line one\n')
    await input.pressSequentially('line two')
    await input.press('Shift+Enter')
    await expect(input).toHaveCount(0)
    await expect(first).toContainText('line two')
  })

  for (const mac of [true, false]) {
    test(`after changing the send key, Enter breaks the line, and Hangul composition and repeats are ignored (${mac ? 'Mac' : 'Windows'})`, async ({
      page,
    }) => {
      await page.addInitScript(
        (platform) => Object.defineProperty(navigator, 'platform', { value: platform }),
        mac ? 'MacIntel' : 'Win32',
      )
      await page.goto('/?mock=1&lang=en&chat=work')
      await openMember(page, 1440)
      const box = page.locator('[data-composer] textarea')
      await box.fill('Draft')
      await choose(page, mac ? '⌘ Enter' : 'Ctrl+Enter')
      await box.press('End')
      await box.press('Enter')
      await expect(box).toHaveValue('Draft\n')
      const key = { key: 'Enter', metaKey: mac, ctrlKey: !mac }
      await box.dispatchEvent('keydown', { ...key, isComposing: true })
      await box.dispatchEvent('keydown', { ...key, repeat: true })
      await expect(box).toHaveValue('Draft\n')
      await box.press(mac ? 'Meta+Enter' : 'Control+Enter')
      await expect(box).toHaveValue('')
      await box.fill('/')
      const list = page.getByRole('listbox', { name: 'Commands and skills' })
      await expect(list.getByRole('option')).toHaveCount(4)
      await box.press('ArrowDown')
      await box.press('Enter')
      await expect(box).toHaveValue('/review ')
    })
  }

  test('terminal chat also sends the draft once, only with the configured Shift+Enter', async ({ page }) => {
    await page.goto('/?mock=1&lang=en&chat=markdown')
    await page.locator('[data-kind="terminal"]').first().click()
    await page.getByRole('button', { name: 'Switch to chat' }).click()
    const box = page.locator('.terminal-compose textarea')
    await expect(box).toBeVisible()
    const mac = await page.evaluate(() => navigator.platform.startsWith('Mac'))
    await choose(page, mac ? '⇧ Enter' : 'Shift+Enter')
    await box.fill('first line')
    await box.press('Enter')
    await expect(box).toHaveValue('first line\n')
    await box.pressSequentially('second line')
    await box.press('Shift+Enter')
    await expect(box).toHaveValue('')
    await expect(page.locator('[data-item="user"]').filter({ hasText: 'second line' })).toHaveCount(1)
  })
}
