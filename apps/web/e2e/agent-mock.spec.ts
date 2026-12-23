import { expect, test } from '@playwright/test'

// 에이전트 탭 시안 수치(01-design-mockup 4.2절). 가짜 API의 견본 세션을 연다.
test('에이전트 탭이 시안 수치와 같다', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 })
  await page.goto('/?mock=1&lang=en')
  await page.getByRole('tab', { name: /^Bots/ }).click()
  // 견본 세션 a1은 팀원 서하에 묶여 있다.
  await page.locator('[data-member="m1"] button').first().click()
  await expect(page.locator('[data-item="tool"]')).toBeVisible()
  // 본문과 컴포저는 가운데 736(orca와 같다). 1600 창이면 양옆 패널을 두고도 다 들어간다.
  const c = (await page.locator('[data-composer]').boundingBox())!
  expect(c.width).toBe(736)
  const status = (await page.locator('footer').boundingBox())!
  expect(status.y - (c.y + c.height)).toBe(16)
  // 글은 컴포저 안쪽으로 5px 들어와 나란히 선다.
  const answer = (await page.locator('[data-item="answer"]').first().boundingBox())!
  expect(answer.x - c.x).toBe(5)
  expect(answer.width).toBe(726)
  const style = (sel: string) =>
    page
      .locator(sel)
      .first()
      .evaluate((el) => {
        const s = getComputedStyle(el)
        return { radius: s.borderRadius, padding: s.padding }
      })
  expect(await style('[data-item="user"] > div')).toEqual({ radius: '14px', padding: '10px 14px' })
  expect(await style('[data-composer]')).toEqual({ radius: '14px', padding: '12px 10px 10px 16px' })
})

test('넓은 표와 코드는 안에서 스크롤하고 채팅은 옆으로 밀리지 않는다', async ({ page }) => {
  await page.goto('/?mock=1&lang=ko&chat=markdown')
  await page.getByRole('tab').filter({ hasText: /Bots/ }).first().click()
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

test('도구는 한 줄로 접히고, 긴 문장 표는 본문 폭을 채우며, 코드는 고정폭 글꼴이다', async ({ page }) => {
  await page.goto('/?mock=1&lang=ko&chat=work')
  await page.getByRole('tab', { name: /^Bots/ }).click()
  await page.locator('[data-member="m1"] button').first().click()
  const run = page.locator('[data-item="tool-run"]')
  await expect(run).toHaveCount(1)
  await expect(run).toContainText('도구 3개 사용')
  await expect(run).toContainText('1개 실패')
  await expect(page.getByText('gh run list --limit 5')).toHaveCount(0)
  await run.getByRole('button').first().click()
  await expect(run.locator('[data-item="tool"]')).toHaveCount(3)
  await run.getByRole('button', { name: /gh run list/ }).click()
  await expect(run.getByText('Bash 결과')).toBeVisible()

  const box = async (sel: string) => (await page.locator(sel).first().boundingBox())!
  expect((await box('.md-table')).width).toBe((await box('[data-item="answer"]')).width)
  expect(await page.locator('.md-table').evaluate((e) => e.scrollWidth - e.clientWidth)).toBe(0)
  const font = await page
    .locator('.md pre code')
    .first()
    .evaluate((e) => getComputedStyle(e).fontFamily)
  expect(font).toContain('JetBrains Mono')
})
