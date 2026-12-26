import { expect, test, type Page } from '@playwright/test'

const shot = async (page: Page, name: string) => {
  if (process.env.PITTER_E2E_SHOTS) await page.screenshot({ path: `${process.env.PITTER_E2E_SHOTS}/${name}.png` })
}
/** 열린 창이 화면 안에 있다. */
const fits = async (page: Page, width: number, height: number) => {
  const b = (await page.locator('.status-pop').boundingBox())!
  expect(b.x).toBeGreaterThanOrEqual(0)
  expect(b.y).toBeGreaterThanOrEqual(0)
  expect(b.x + b.width).toBeLessThanOrEqual(width)
  expect(b.y + b.height).toBeLessThanOrEqual(height)
}

for (const [width, height] of [
  [820, 1180],
  [1440, 900],
] as const)
  test(`상태 줄에서 리소스, 포트, 업데이트를 본다 (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await page.goto('/?mock=1&lang=ko')
    const bar = page.getByRole('contentinfo')

    await bar.getByRole('button', { name: '리소스' }).click()
    await expect(page.getByRole('dialog', { name: '리소스' })).toContainText('메모리 12.4GB / 16.0GB · 78%')
    await fits(page, width, height)
    await shot(page, `status-resources-${width}`)

    // 다른 메뉴를 누르면 앞의 것은 닫힌다.
    await bar.getByRole('button', { name: '워크트리에서 연 포트 3개' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(1)
    const ports = page.getByRole('dialog', { name: '포트' })
    await expect(ports).toContainText('pitter / docs/release-0.3.1-result')
    await fits(page, width, height)
    await ports.getByRole('button', { name: '5173 끝내기' }).click()
    await shot(page, `status-ports-${width}`)
    await expect(ports.getByRole('button', { name: '취소' })).toBeFocused()
    await ports.getByRole('alertdialog').getByRole('button', { name: '끝내기' }).click()
    await expect(bar.getByRole('button', { name: '워크트리에서 연 포트 2개' })).toBeVisible()
    await page.keyboard.press('Escape')

    await bar.getByRole('button', { name: '에이전트 업데이트 3개' }).click()
    await fits(page, width, height)
    await shot(page, `status-updates-${width}`)
    await page.getByRole('button', { name: '모두 업데이트' }).click()
    // 직접 해야 하는 것은 남는다.
    await expect(bar.getByRole('button', { name: '에이전트 업데이트 1개' })).toBeVisible()
  })
