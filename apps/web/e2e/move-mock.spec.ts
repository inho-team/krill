import { expect, test } from '@playwright/test'

for (const [width, height] of [
  [820, 1180],
  [1440, 900],
] as const)
  test(`마우스 없이 다른 기기의 워크트리와 채팅으로 간다 (${width}px)`, async ({ page }) => {
    const shot = async (name: string) => {
      if (process.env.PITTER_E2E_SHOTS)
        await page.screenshot({ path: `${process.env.PITTER_E2E_SHOTS}/${name}-${width}.png` })
    }
    const mac = process.platform === 'darwin'
    const keys = mac ? 'Meta+KeyK' : 'Control+Shift+KeyK'
    await page.setViewportSize({ width, height })
    await page.goto('/?mock=1&lang=ko')
    // 사용량까지 읽은 뒤면 단축키도 준비돼 있다.
    await expect(page.getByRole('button', { name: /^Claude Code · / })).toBeVisible()
    const box = page.getByRole('dialog', { name: '빠른 이동' })

    await page.keyboard.press(keys)
    await expect(page.getByRole('combobox', { name: '빠른 이동' })).toBeFocused()
    await shot('move')
    // 다른 기기(Mac mini)의 채팅. Bot의 채팅이라 Bot 이름으로도 찾고, 탭 이름도 Bot 이름이다.
    await page.keyboard.type('flaky 도윤')
    await expect(box.getByRole('option')).toHaveCount(1)
    await page.keyboard.press('Enter')
    await expect(box).toHaveCount(0)
    await expect(page.locator('[data-tab]').filter({ hasText: '도윤' })).toBeVisible()

    // 다른 기기의 워크트리. 티켓이나 동작과 섞여도 위아래로 고른다.
    await page.keyboard.press(keys)
    await page.keyboard.type('mini master')
    await expect(box.getByRole('option')).toContainText(['master'])
    await shot('move-find')
    await page.keyboard.press('Enter')

    // 동작.
    await page.getByRole('button', { name: '빠른 이동' }).click()
    await page.keyboard.type('설정')
    await page.keyboard.press('Enter')
    await expect(page.getByRole('dialog', { name: '설정' })).toBeVisible()
    // 창이 떠 있으면 그 위에 겹치지 않는다.
    await page.keyboard.press(keys)
    await expect(box).toHaveCount(0)
  })

test('닫으면 있던 자리로 초점이 돌아간다', async ({ page }) => {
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
