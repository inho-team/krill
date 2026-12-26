import { expect, test } from '@playwright/test'
import { openView } from './open-view.js'

// 시안 크기(1440×900)에서 영역 크기와 글꼴을 확인한다(01-design-mockup 4.0절).
// 시안은 content-box라 테두리 1px가 높이·너비 바깥에 붙는다(281/361/41/35). 여백은 시안보다 넓혔다.
// 창 맨 위의 검색 줄(44) 아래에서 세 영역이 시작한다. 가운데는 제목 줄(56) 다음이 탭 줄이다.
test('크롬 영역이 시안 크기와 같다', async ({ page }) => {
  await page.goto('/?mock=1&lang=en')
  await expect(page.getByText('Mac mini', { exact: true })).toBeVisible()
  await page.locator('[data-session]').first().click()
  const box = async (sel: string) => (await page.locator(sel).first().boundingBox())!
  for (const side of ['left', 'center', 'right']) expect((await box(`[data-region="${side}"]`)).y).toBe(44)
  expect((await box('[data-region="left"]')).width).toBe(281)
  expect((await box('[data-region="right"]')).width).toBe(361)
  expect((await box('[data-region="center"] .tab-area-strip')).height).toBe(41)
  expect((await box('[data-region="left"] > div')).height).toBe(56)
  expect((await box('.ch-head')).height).toBe(56)
  expect((await box('footer')).height).toBe(35)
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

test('레일에는 여섯 개만 두고, 작업 화면은 탭으로 연다', async ({ page }) => {
  await page.goto('/?mock=1&lang=ko')
  const rail = page.getByRole('navigation', { name: '앱 레일' })
  expect((await rail.boundingBox())!).toMatchObject({ x: 0, y: 44, width: 48 })
  await expect(rail.getByRole('button', { name: '채널' })).toHaveAttribute('aria-pressed', 'true')
  await rail.getByRole('button', { name: 'Bots' }).click()
  await expect(page.getByRole('heading', { name: /^Bots/ })).toBeVisible()
  await expect(rail.getByRole('button', { name: '확인 필요 1' })).toBeVisible()
  await expect(rail.getByRole('button')).toHaveCount(6)
  await expect(rail.locator('[aria-pressed=true]')).toHaveCount(1)
  for (const [where, button] of [
    [page.locator('footer'), '폰 접속'],
    [rail, '설정'],
  ] as const) {
    await where.getByRole('button', { name: button, exact: true }).click()
    const d = page.getByRole('dialog', { name: button, exact: true })
    await expect(d).toBeVisible()
    await d.getByRole('button', { name: '닫기' }).first().click()
    await expect(d).toHaveCount(0)
  }
  const names = ['작업 현장', '칸반 보드', '일정', '영상', '지식']
  for (const name of names) {
    await openView(page, name)
    await expect(page.getByRole('tab', { name, exact: true })).toHaveAttribute('aria-selected', 'true')
    await expect(page.locator('main').getByRole('region', { name, exact: true })).toBeVisible()
  }
  // 이미 연 화면은 그 탭으로 간다.
  await openView(page, '칸반 보드')
  await expect(page.getByRole('tab', { name: '칸반 보드', exact: true })).toHaveCount(1)
  await expect(page.getByRole('tab', { name: '칸반 보드', exact: true })).toHaveAttribute('aria-selected', 'true')
})

test('서랍일 때도 레일이 보이고, 누르면 그 패널이 열린다', async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 1180 })
  await page.goto('/?mock=1&lang=ko')
  const rail = page.getByRole('navigation', { name: '앱 레일' })
  await rail.getByRole('button', { name: 'Bots' }).click()
  const drawer = page.getByRole('dialog', { name: '왼쪽 패널' })
  expect((await drawer.boundingBox())!.x).toBe(48)
  await rail.getByRole('button', { name: '채널' }).click()
  await expect(drawer.getByRole('heading', { name: '공유 워크트리' })).toBeVisible()
})

test('한국어로 바꾸면 문구가 한국어다', async ({ page }) => {
  await page.goto('/?mock=1&lang=ko')
  await expect(page.getByPlaceholder('채널, 세션, 팀원 검색')).toBeVisible()
  await expect(page.getByRole('heading', { name: '공유 워크트리' })).toBeVisible()
})

// 같은 터미널에 스냅샷이 두 번 오면(StrictMode 이중 attach·재접속) 앞 내용을 지우고 한 번만 그려야 한다.
test('스냅샷을 다시 받으면 화면을 지우고 한 번만 그린다', async ({ page }) => {
  await page.goto('/?mock=1&lang=en')
  await page.locator('[data-kind="terminal"]').first().click()
  const rows = page.locator('.xterm-rows')
  await expect(rows).toContainText('user@host st %')
  await page.waitForTimeout(300)
  const text = await rows.innerText()
  expect(text.split('user@host st %').length - 1).toBe(1)
})
