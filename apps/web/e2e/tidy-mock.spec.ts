import { expect, test } from '@playwright/test'

for (const width of [820, 1440])
  test(`알림과 겹치지 않는 카드에서 고른 것만 정리한다 (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/?mock=1&lang=ko&tidy=1')
    const view = page.getByRole('button', { name: '살펴보기' })
    await expect(view).toBeVisible()
    const card = (await page.locator('.tidy-card').boundingBox())!
    expect(card.x).toBeGreaterThanOrEqual(0)
    // 알림은 오른쪽에서 16만큼 떨어져 폭 360으로 뜬다.
    expect(card.x + card.width).toBeLessThanOrEqual(width - 16 - 360)

    await view.click()
    const dialog = page.getByRole('dialog', { name: '병합된 작업 정리' })
    const dirty = dialog.getByRole('checkbox', { name: /feat\/pitter-desktop-workspace/ })
    await expect(dirty).toBeDisabled()
    await dialog.getByRole('button', { name: /^\d+개 정리$/ }).click()
    await expect(dialog.getByRole('status').first()).toHaveText('정리했어요')
    await expect(dialog.getByRole('button', { name: '닫기' }).last()).toBeVisible()
    await dialog.getByRole('button', { name: '닫기' }).last().click()
    await expect(dialog).toBeHidden()
    await expect(page.locator('.tidy-card')).toHaveCount(0)
  })
