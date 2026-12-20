import { expect, test } from '@playwright/test'

// 에이전트 탭 시안 수치(01-design-mockup 4.2절). 가짜 API의 견본 세션을 연다.
test('에이전트 탭이 시안 수치와 같다', async ({ page }) => {
  await page.goto('/?mock=1&lang=en')
  await page.getByRole('tab', { name: /^Agents/ }).click()
  // 견본 세션 a1은 팀원 서하에 묶여 있다.
  await page.locator('[data-member="m1"] button').first().click()
  await expect(page.locator('[data-item="tool"]')).toBeVisible()
  // 컴포저 상자: x 324–1035, y 740–848(시안 캡처 실측, ±4).
  const c = (await page.locator('[data-composer]').boundingBox())!
  expect(Math.abs(c.x - 324)).toBeLessThanOrEqual(4)
  expect(Math.abs(c.x + c.width - 1035)).toBeLessThanOrEqual(4)
  expect(Math.abs(c.y - 740)).toBeLessThanOrEqual(4)
  expect(Math.abs(c.y + c.height - 848)).toBeLessThanOrEqual(4)
  const style = (sel: string) =>
    page
      .locator(sel)
      .first()
      .evaluate((el) => {
        const s = getComputedStyle(el)
        return { radius: s.borderRadius, padding: s.padding }
      })
  expect(await style('[data-item="user"] > div')).toEqual({ radius: '12px', padding: '10px 14px' })
  expect(await style('[data-item="tool"]')).toEqual({ radius: '8px', padding: '10px 12px' })
  expect(await style('[data-composer]')).toEqual({ radius: '18px', padding: '12px 10px 10px 16px' })
  // 대화 폭은 최대 760.
  expect((await page.getByRole('log').boundingBox())!.width).toBeLessThanOrEqual(760)
})

test('넓은 표와 코드는 안에서 스크롤하고 채팅은 옆으로 밀리지 않는다', async ({ page }) => {
  await page.goto('/?mock=1&lang=ko&chat=markdown')
  await page
    .getByRole('tab')
    .filter({ hasText: /에이전트|Agents/ })
    .first()
    .click()
  await page.locator('[data-member="m1"] button').first().click()
  await expect(page.locator('.md strong')).toHaveText('서울(본사)')
  const size = (sel: string) =>
    page
      .locator(sel)
      .first()
      .evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }))
  const chat = await page.getByRole('log').evaluate((el) => {
    const p = el.parentElement!
    return { scroll: p.scrollWidth, client: p.clientWidth }
  })
  expect(chat.scroll).toBe(chat.client)
  const code = await size('.md pre')
  expect(code.scroll).toBeGreaterThan(code.client)
})
