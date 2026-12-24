import { expect, test } from '@playwright/test'

for (const [width, height] of [
  [820, 1180],
  [1440, 900],
] as const)
  test(`로그 탭에서 출처를 바꾸고 거른다 (${width}px)`, async ({ page }) => {
    const shot = async (name: string) => {
      if (process.env.PITTER_E2E_SHOTS)
        await page.screenshot({ path: `${process.env.PITTER_E2E_SHOTS}/${name}-${width}.png` })
    }
    await page.setViewportSize({ width, height })
    await page.goto('/?mock=1&lang=ko')
    await page.getByRole('button', { name: '새 탭', exact: true }).click()
    await page.getByRole('menuitem', { name: '로그' }).click()
    const log = page.getByRole('log')
    await expect(log).toContainText('기기에 연결했다')
    await shot('logs-app')

    const source = page.getByLabel('로그 출처')
    const phone = source.locator('option', { hasText: 'iOS' }).first()
    await source.selectOption((await phone.getAttribute('value'))!)
    await expect(log).toContainText('Loading bundle')
    await expect(page.getByLabel('시스템 로그 포함')).toBeVisible()
    await shot('logs-ios')
    await page.getByLabel('수준').selectOption('error')
    await expect(log.locator('.log-line')).toHaveCount(1)
    // 도구 줄이 화면 밖으로 나가지 않는다.
    const bar = (await page.locator('.log-bar').boundingBox())!
    expect(bar.x + bar.width).toBeLessThanOrEqual(width)
  })
