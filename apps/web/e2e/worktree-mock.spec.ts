import { expect, test, type Page } from '@playwright/test'

// 가짜 API에서 워크트리 대화상자가 폭마다 화면 안에 들어오는지 본다.
const shot = async (page: Page, name: string) => {
  const dir = process.env.KRILL_E2E_SHOTS
  if (dir) await page.screenshot({ path: `${dir}/${name}.png` })
}
const openTree = async (page: Page, width: number, lang = 'ko') => {
  await page.setViewportSize({ width, height: width < 700 ? 844 : 900 })
  await page.goto(`/?mock=1&device=1&lang=${lang}`)
  if (width < 700) await page.getByRole('button', { name: '스페이스' }).click()
  // 좁은 태블릿에서는 왼쪽 패널이 서랍이다.
  else if (!(await page.getByText('feat/desktop-tabs').first().isVisible()))
    await page.getByRole('button', { name: '스페이스', exact: false }).first().click()
}
/** 대화상자와 그 안의 단추가 모두 화면 안에 있고 옆으로 넘치지 않는다. */
const fits = async (page: Page, width: number) => {
  const dialog = page.getByRole('dialog').last()
  const height = page.viewportSize()!.height
  for (const el of [dialog, ...(await dialog.getByRole('button').all())]) {
    const b = (await el.boundingBox())!
    expect(b.x).toBeGreaterThanOrEqual(0)
    expect(b.x + b.width).toBeLessThanOrEqual(width)
    expect(b.y + b.height).toBeLessThanOrEqual(height)
  }
  expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
}

for (const width of [390, 820, 1440]) {
  test(`${width}: 워크트리를 만든다`, async ({ page }) => {
    await openTree(page, width)
    await page.getByRole('button', { name: 'krill에 새 워크트리' }).click()
    await expect(page.getByRole('textbox', { name: '기준 브랜치' })).toHaveValue('main')
    await fits(page, width)
    await page.getByLabel('이름', { exact: true }).fill('fix-login')
    await shot(page, `wt-new-${width}`)
    await page.getByRole('textbox', { name: '기준 브랜치' }).fill('origin')
    await expect(page.getByRole('option')).toHaveCount(2)
    await fits(page, width)
    await shot(page, `wt-new-base-${width}`)
    await page.getByRole('option', { name: 'origin/main' }).click()
    await page.getByRole('button', { name: '만들기', exact: true }).click()
    await expect(page.getByText('에이전트 시작')).toBeVisible()
    await shot(page, `wt-new-made-${width}`)
  })
}
