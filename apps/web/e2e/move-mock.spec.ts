import { expect, test } from '@playwright/test'

for (const [width, height] of [
  [820, 1180],
  [1440, 900],
] as const)
  test(`goes to a worktree and chat on another device without a mouse (${width}px)`, async ({ page }) => {
    const shot = async (name: string) => {
      if (process.env.PITTER_E2E_SHOTS)
        await page.screenshot({ path: `${process.env.PITTER_E2E_SHOTS}/${name}-${width}.png` })
    }
    const mac = process.platform === 'darwin'
    const keys = mac ? 'Meta+KeyK' : 'Control+Shift+KeyK'
    await page.setViewportSize({ width, height })
    await page.goto('/?mock=1&lang=ko')
    // Once usage has been read, shortcuts are ready too.
    await expect(page.getByRole('button', { name: /^Claude Code · / })).toBeVisible()
    const box = page.getByRole('dialog', { name: '빠른 이동' })

    await page.keyboard.press(keys)
    await expect(page.getByRole('combobox', { name: '빠른 이동' })).toBeFocused()
    await shot('move')
    // A chat on another device (Mac mini). It belongs to a Bot, so it is found by the Bot name, and the tab is named after the Bot.
    await page.keyboard.type('flaky 도윤')
    await expect(box.getByRole('option')).toHaveCount(1)
    await page.keyboard.press('Enter')
    await expect(box).toHaveCount(0)
    await expect(page.locator('[data-tab]').filter({ hasText: '도윤' })).toBeVisible()

    // A worktree on another device. Up and down select it even when mixed with tickets and actions.
    await page.keyboard.press(keys)
    await page.keyboard.type('mini master')
    await expect(box.getByRole('option')).toContainText(['master'])
    await shot('move-find')
    await page.keyboard.press('Enter')

    // Actions.
    await page.getByRole('button', { name: '빠른 이동' }).click()
    await page.keyboard.type('설정')
    await page.keyboard.press('Enter')
    await expect(page.getByRole('dialog', { name: '설정' })).toBeVisible()
    // Does not stack on top of a window that is already open.
    await page.keyboard.press(keys)
    await expect(box).toHaveCount(0)
  })

test('closing returns focus to where it was', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?mock=1&lang=ko')
  const search = page
    .getByRole('textbox', { name: '작업 공간 검색' })
    .or(page.getByPlaceholder('작업 공간 검색'))
    .first()
  await search.click()
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+KeyK' : 'Control+Shift+KeyK')
  await expect(page.getByRole('combobox', { name: '빠른 이동' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(search).toBeFocused()
})
