import { expect, test } from '@playwright/test'

// 시안 비교(01-design-mockup 5절, 390×844). 가짜 API에 등록한 폰처럼 붙는다.
test.use({ viewport: { width: 390, height: 844 } })

const box = async (loc: import('@playwright/test').Locator) => (await loc.boundingBox())!

test('bottom tabs float at mockup position', async ({ page }) => {
  await page.goto('/?mock=1&device=1&lang=en')
  const tabs = page.locator('[data-bottom-tabs]')
  await expect(tabs).toBeVisible()
  const b = await box(tabs)
  expect(Math.round(b.y)).toBe(762)
  expect(Math.round(b.y + b.height)).toBe(828)
  expect(Math.round(b.x)).toBe(16)
})

test('session header, shortcut keys and bubble match mockup', async ({ page }) => {
  await page.goto('/?mock=1&device=1&lang=en')
  // 첫 화면은 Teams(시안 5.1절)라 Spaces 탭으로 간다.
  await page.getByRole('button', { name: 'Spaces' }).click()
  await page.getByRole('button', { name: /zsh · st/ }).click()
  const keys = page.locator('[data-shortcut-keys]')
  await expect(keys).toBeVisible()
  const k = await box(keys)
  // padding 6/12 + 키 h44 + 위 경계선 1.
  expect(Math.round(k.height)).toBe(63)
  expect(Math.round(k.y + k.height)).toBe(844)
  const back = await box(page.getByRole('button', { name: 'Back' }))
  expect([Math.round(back.width), Math.round(back.height), Math.round(back.y)]).toEqual([44, 44, 12])
  const tab = await box(page.getByRole('tab').first())
  expect(Math.round(tab.height)).toBe(44)
  await expect(page.getByText('Phone size · restores 5 min after you leave')).toBeVisible()

  await page.getByRole('button', { name: 'New tab' }).click()
  await page.getByRole('menuitem', { name: /Summarize the 0.3.1/ }).click()
  const bubble = page.locator('[data-item="user"] > div').first()
  await expect(bubble).toBeVisible()
  expect(await bubble.evaluate((el) => getComputedStyle(el).borderRadius)).toBe('14px')
  expect(await page.locator('[data-item="answer"] [aria-hidden="true"]').count()).toBe(0)
})

test('폰에서도 표와 코드만 옆으로 스크롤한다', async ({ page }) => {
  await page.goto('/?mock=1&device=1&lang=en&chat=markdown')
  await page.getByRole('button', { name: 'Spaces' }).click()
  await page.getByRole('button', { name: /zsh · st/ }).click()
  await page.getByRole('button', { name: 'New tab' }).click()
  await page.getByRole('menuitem', { name: /Summarize the 0.3.1/ }).click()
  await expect(page.locator('.md table')).toBeVisible()
  const over = (sel: string) =>
    page
      .locator(sel)
      .first()
      .evaluate((el) => el.scrollWidth - el.clientWidth)
  expect(
    await page.getByRole('log').evaluate((el) => el.parentElement!.scrollWidth - el.parentElement!.clientWidth),
  ).toBe(0)
  expect(await over('.md [data-scroll-x]')).toBeGreaterThan(0)
  expect(await over('.md pre')).toBeGreaterThan(0)
  // 표는 옆으로 스크롤되므로 짧은 값이 글자 중간에서 쪼개지지 않는다.
  const lines = (text: string) =>
    page.getByRole('cell', { name: text, exact: true }).evaluate((td) => {
      const r = document.createRange()
      r.selectNodeContents(td)
      return new Set([...r.getClientRects()].map((x) => Math.round(x.top))).size
    })
  expect(await lines('120,000')).toBe(1)
  expect(await lines('190ms')).toBe(1)
})
