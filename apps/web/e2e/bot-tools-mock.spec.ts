import { test, expect } from '@playwright/test'

// 봇 프로필의 만든 도구: 파일을 읽고 승인한다(가짜 API).
for (const width of [1440, 390])
  test(`봇이 만든 도구의 대기 판을 읽고 승인한다(${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 850 })
    await page.goto('/?mock=1&lang=ko')
    test.skip(
      width === 390 && !(await page.getByRole('button', { name: '채널 보기' }).isVisible()),
      '폰 화면은 다음 단계',
    )
    await page.getByRole('button', { name: '채널 보기' }).click()
    await page.getByRole('searchbox').fill('서하')
    await page.locator('.ch-row').filter({ hasText: '서하' }).last().click()
    await page.locator('.ch-title').click()
    const tools = page.locator('.bot-tools')
    await expect(tools.getByText('만든 도구 · 1')).toBeVisible()
    await tools.getByRole('button', { name: /pr-summary/ }).click()
    await expect(tools.locator('summary', { hasText: 'lib/args.mjs' }).getByText('새 파일')).toBeVisible()
    await expect(tools.locator('summary', { hasText: /^main\.mjs/ }).getByText('바뀜')).toBeVisible()
    // 긴 줄이 대화 상자를 옆으로 밀지 않는다.
    const dialog = page.getByRole('dialog')
    expect(await dialog.evaluate((d) => d.scrollWidth <= d.clientWidth)).toBe(true)
    if (process.env.PITTER_SHOT) await dialog.screenshot({ path: `${process.env.PITTER_SHOT}-${width}.png` })
    await tools.getByRole('button', { name: '2판 승인' }).click()
    await expect(tools.getByRole('button', { name: '2판 · 실행 중인 판' })).toBeVisible()
    await expect(tools.getByRole('button', { name: /판 승인/ })).toHaveCount(0)
  })
