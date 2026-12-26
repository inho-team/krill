import { expect, test, type Page } from '@playwright/test'

// 가짜 API에서 워크트리 대화상자가 폭마다 화면 안에 들어오는지 본다.
const shot = async (page: Page, name: string) => {
  const dir = process.env.PITTER_E2E_SHOTS
  if (dir) await page.screenshot({ path: `${dir}/${name}.png` })
}
const openTree = async (page: Page, width: number, lang = 'ko') => {
  await page.setViewportSize({ width, height: width < 700 ? 844 : 900 })
  await page.goto(`/?mock=1&device=1&lang=${lang}`)
  if (width < 700) await page.getByRole('button', { name: '스페이스' }).click()
  // 좁은 태블릿에서는 왼쪽 패널이 서랍이다.
  else if (!(await page.getByText('feat/desktop-tabs').first().isVisible()))
    await page.getByRole('navigation').getByRole('button', { name: '채널' }).click()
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
    await page.getByRole('button', { name: 'pitter에 새 워크트리' }).click()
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

for (const width of [390, 820, 1440]) {
  test(`${width}: 잃을 것을 보고 워크트리를 지운다. 폰은 잠금을 푼다`, async ({ page }) => {
    await openTree(page, width)
    const row = page.locator('[data-kind="worktree"]').filter({ hasText: 'feat/pitter-desktop-workspace' })
    // 손가락의 길게 누르기도 같은 곳으로 모인다(long-press 시험).
    await row.getByText('feat/pitter-desktop-workspace').click({ button: 'right' })
    if (width > 640) {
      await page.getByRole('menuitem', { name: '워크트리 지우기' }).click()
    }
    const dialog = page.getByRole('dialog', { name: '워크트리 지우기' })
    await expect(dialog.getByText('커밋하지 않은 파일 3개가 사라져요')).toBeVisible()
    await expect(dialog.getByRole('button', { name: '취소' })).toBeFocused()
    await dialog.getByRole('checkbox').check()
    await expect(dialog.getByText('원격에 올린 적이 없는 브랜치예요')).toBeVisible()
    await fits(page, width)
    await shot(page, `wt-remove-${width}`)
    const remove = dialog.getByRole('button', { name: '지우기', exact: true })
    await expect(remove).toBeDisabled()
    await dialog.getByRole('textbox').fill('feat/pitter-desktop-workspace')
    await remove.click()
    // 등록한 기기로 열었으므로 잠금 창이 대화상자 위에 뜬다.
    const lock = page.getByRole('dialog', { name: '원격 관리 잠금' })
    await lock.getByLabel('PIN').fill('123456')
    await shot(page, `wt-remove-lock-${width}`)
    await lock.getByRole('button', { name: '잠금 풀기' }).click()
    await expect(dialog).toBeHidden()
    await expect(
      page.locator('[data-kind="worktree"]').filter({ hasText: 'feat/pitter-desktop-workspace' }),
    ).toHaveCount(0)
  })
}

test('390: 길게 눌러 연 창은 손을 뗄 때 닫히거나 눌리지 않는다', async ({ browser, browserName }) => {
  test.skip(browserName !== 'chromium', '손가락 입력을 흉내 내는 CDP는 Chromium에만 있다')
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  const page = await context.newPage()
  await page.goto('/?mock=1&device=1&lang=ko')
  await page.getByRole('button', { name: '스페이스' }).tap()
  const cdp = await context.newCDPSession(page)
  // 줄이 시트보다 위에 오게 올려, 손을 떼는 자리가 가림막이 되게 한다.
  const row = page.getByText('docs/release-0.3.1-result', { exact: true }).first()
  await row.evaluate((el) => el.scrollIntoView({ block: 'start' }))
  const b = (await row.boundingBox())!
  const touchPoints = [{ x: b.x + 20, y: b.y + b.height / 2 }]
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints })
  const dialog = page.getByRole('dialog', { name: '워크트리 지우기' })
  await expect(dialog.getByRole('button', { name: '지우기', exact: true })).toBeEnabled()
  expect((await dialog.boundingBox())!.y).toBeGreaterThan(touchPoints[0]!.y)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await page.waitForTimeout(300)
  await expect(dialog).toBeVisible()
  // 다음 누르기는 막지 않는다.
  await dialog.getByRole('button', { name: '취소' }).tap()
  await expect(dialog).toBeHidden()
  await context.close()
})
