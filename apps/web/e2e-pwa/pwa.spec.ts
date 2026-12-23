import { expect, test, type Page } from '@playwright/test'

/** 서비스 워커가 이 화면을 제어할 때까지 기다린다(첫 방문은 제어 전이라 한 번 다시 읽는다). */
async function controlled(page: Page) {
  await page.evaluate(() => navigator.serviceWorker.ready)
  if (!(await page.evaluate(() => !!navigator.serviceWorker.controller))) await page.reload()
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true)
}

test('installable shell', async ({ page, request }) => {
  const m = await (await request.get('/manifest.webmanifest')).json()
  expect(m.display).toBe('standalone')
  await page.route('**/api/**', (r) => r.fulfill({ status: 401, body: '{}' }))
  await page.goto('/?lang=en')
  await controlled(page)
})

test('unreachable shows offline screen, retry reaches pairing', async ({ page }) => {
  let down = true
  await page.route('**/api/**', (r) => (down ? r.abort() : r.fulfill({ status: 401, body: '{}' })))
  await page.goto('/?lang=en')
  await expect(page.getByText("Can't reach Pitter on your Mac")).toBeVisible()
  down = false
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByRole('button', { name: 'Add this phone' })).toBeVisible()
})

test('offline reload serves cached shell and never caches api', async ({ page, context }) => {
  await page.route('**/api/**', (r) => r.fulfill({ status: 401, body: '{}' }))
  await page.goto('/?lang=en')
  await controlled(page)
  // 오프라인에서는 화면 껍데기만 캐시에서 나온다. /api 응답이 캐시에 있었다면 등록 화면이 떴을 것이다.
  await page.unroute('**/api/**')
  await context.setOffline(true)
  await page.reload()
  await expect(page.getByText("Can't reach Pitter on your Mac")).toBeVisible()
  await context.setOffline(false)
})

test('only one krill cache remains', async ({ page }) => {
  await page.route('**/api/**', (r) => r.fulfill({ status: 401, body: '{}' }))
  await page.goto('/?lang=en')
  await controlled(page)
  const keys = await page.evaluate(() => caches.keys())
  expect(keys.filter((k) => k.startsWith('krill-'))).toHaveLength(1)
})
