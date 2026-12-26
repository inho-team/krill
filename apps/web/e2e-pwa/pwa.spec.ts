import { expect, test, type Page } from '@playwright/test'

/** Waits until the service worker controls this page (the first visit is uncontrolled, so it reloads once). */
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
  // Offline, only the app shell comes from the cache. If /api responses had been cached, the pairing screen would have appeared.
  await page.unroute('**/api/**')
  await context.setOffline(true)
  await page.reload()
  await expect(page.getByText("Can't reach Pitter on your Mac")).toBeVisible()
  await context.setOffline(false)
})

test('only one cache remains', async ({ page }) => {
  await page.route('**/api/**', (r) => r.fulfill({ status: 401, body: '{}' }))
  await page.goto('/?lang=en')
  await controlled(page)
  const keys = await page.evaluate(() => caches.keys())
  expect(keys.filter((k) => /^(pitter|krill)-/.test(k))).toHaveLength(1)
})
