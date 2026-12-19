import { expect, test } from '@playwright/test'

// 시안 크기(1440×900)에서 영역 크기와 글꼴을 확인한다(01-design-mockup 4.0절).
// 시안은 content-box라 테두리 1px가 높이·너비 바깥에 붙는다(시안 실측 49/261/341/41/31).
test('크롬 영역이 시안 크기와 같다', async ({ page }) => {
  await page.goto('/?mock=1&lang=en')
  await expect(page.getByText('Mac mini')).toBeVisible()
  const box = async (sel: string) => (await page.locator(sel).first().boundingBox())!
  expect((await box('header')).height).toBe(49)
  expect((await box('[data-region="left"]')).width).toBe(261)
  expect((await box('[data-region="right"]')).width).toBe(341)
  expect((await box('[data-region="center"] > div')).height).toBe(41)
  expect((await box('[data-region="left"] > div')).height).toBe(41)
  expect((await box('footer')).height).toBe(31)
  const rootFont = await page.locator('.kr').evaluate((el) => getComputedStyle(el).fontSize)
  expect(rootFont).toBe('13px')
  const fonts = await page.evaluate(async () => {
    await document.fonts.ready
    await Promise.all([
      document.fonts.load('600 13px Inter'),
      document.fonts.load('400 12px "JetBrains Mono"'),
      document.fonts.load('600 13px "Noto Sans KR"', '한'),
    ])
    return {
      inter: document.fonts.check('600 13px Inter'),
      mono: document.fonts.check('400 12px "JetBrains Mono"'),
      kr: document.fonts.check('600 13px "Noto Sans KR"', '한'),
    }
  })
  expect(fonts).toEqual({ inter: true, mono: true, kr: true })
})

test('한국어로 바꾸면 문구가 한국어다', async ({ page }) => {
  await page.goto('/?mock=1&lang=ko')
  await expect(page.getByText('열린 탭이 없어요')).toBeVisible()
  await expect(page.getByRole('tab', { name: /스페이스/ })).toBeVisible()
})
