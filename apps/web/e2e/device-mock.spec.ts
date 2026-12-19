import { expect, test } from '@playwright/test'

// 가짜 API로 기기 탭(설계 §5.4·§9 가짜 API e2e): 고르기 → 탭 → 가짜 JPEG 그리기 → 화면 비율 맞춤 → 클릭.
test('pick a simulator, draw fake frames and fit the device in the pane', async ({ page }) => {
  await page.goto('/?mock=1&lang=en')
  await page.getByRole('button', { name: 'New tab', exact: true }).click()
  await page.getByRole('menuitem', { name: /New simulator/ }).click()
  const picker = page.getByRole('dialog', { name: 'Choose a device' })
  await expect(picker.getByRole('group', { name: 'iOS' })).toContainText('Booted')
  await picker.getByRole('button', { name: /iPhone 17 Pro/ }).click()
  await expect(picker).toBeHidden()
  await expect(page.getByRole('tab', { name: /iPhone 17 Pro/ })).toHaveAttribute('aria-selected', 'true')
  const pane = page.locator('[data-device-pane]')
  await expect(pane.locator('[data-device-state="live"]')).toBeVisible()
  const canvas = pane.locator('canvas')
  // 가짜 프레임(390×844)을 그리면 캔버스 그림 크기가 그 크기가 된다.
  await expect.poll(() => canvas.evaluate((c: HTMLCanvasElement) => `${c.width}x${c.height}`)).toBe('390x844')
  // 화면 비율 그대로 칸 안에 맞춘다(contain).
  const c = (await canvas.boundingBox())!
  const center = (await page.locator('[data-region="center"]').boundingBox())!
  expect(Math.abs(c.width / c.height - 390 / 844)).toBeLessThan(0.01)
  expect(c.height).toBeLessThanOrEqual(center.height)
  expect(c.y + c.height).toBeLessThanOrEqual(center.y + center.height)
  // 누르는 동안 가짜 기기가 누른 자리에 점을 그린다.
  await page.mouse.move(c.x + c.width / 2, c.y + c.height / 2)
  await page.mouse.down()
  await expect
    .poll(() =>
      canvas.evaluate((el: HTMLCanvasElement) => {
        const d = el.getContext('2d')!.getImageData(195, 422, 1, 1).data
        return d[0]! > 180 && d[1]! > 140
      }),
    )
    .toBe(true)
  await page.mouse.up()
  await page.screenshot({ path: 'test-results/device-mock.png' })
})
