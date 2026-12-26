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

test('폰 설정에서 새 탭 메뉴를 편집하고 세션 안에서 같은 순서와 숨김 상태를 확인한다', async ({ page }) => {
  await page.goto('/?mock=1&device=1&lang=en')
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const editor = page.locator('[data-setting=newTabMenuLayout]')
  await editor.getByRole('button', { name: 'Move Browser up' }).click()
  await editor.getByLabel('New simulator', { exact: true }).uncheck()
  await expect(editor.locator('li').first()).toContainText('Browser')
  expect(await editor.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  await page.getByRole('button', { name: 'Back', exact: true }).click()
  await page.getByRole('button', { name: 'Spaces' }).click()
  await page.getByRole('button', { name: /zsh · st/ }).click()
  await page.getByRole('button', { name: 'New tab', exact: true }).click()
  await expect(page.getByRole('menuitem').first()).toContainText('Browser')
  await expect(page.getByRole('menuitem', { name: /New simulator/ })).toHaveCount(0)
})
test('휴대폰에서 공유 설정과 알림을 바꾸고 그룹을 복원하며 로컬 관리 항목을 숨긴다', async ({ page }) => {
  await page.goto('/?mock=1&device=1&lang=ko')
  const open = () => page.getByRole('button', { name: '설정', exact: true }).click()
  await open()
  const alerts = page.locator('.mobile-prefs').first()
  await alerts.locator('summary').click()
  await alerts.getByLabel('일이 끝나면 알림').uncheck()
  await alerts.getByLabel(/주간 한도/).check()
  const chat = page.locator('[data-page=conversation]')
  await chat.locator('summary').click()
  const mark = chat.getByLabel('새 메시지 시작 위치 표시', { exact: true })
  const initial = await mark.isChecked()
  await mark.click()
  await expect(mark).toBeChecked({ checked: !initial })
  await page.getByRole('button', { name: '뒤로', exact: true }).click()
  await open()
  await alerts.locator('summary').click()
  await expect(alerts.getByLabel('일이 끝나면 알림')).not.toBeChecked()
  await expect(alerts.getByLabel(/주간 한도/)).toBeChecked()
  await chat.locator('summary').click()
  await expect(mark).toBeChecked({ checked: !initial })
  await chat
    .locator('.prefs-group')
    .filter({ has: page.getByLabel('새 메시지 시작 위치 표시', { exact: true }) })
    .locator('.prefs-title button')
    .click()
  await expect(mark).toBeChecked({ checked: initial })
  await chat.locator('summary').click()
  for (const key of ['terminal', 'editor', 'review', 'linkRouting', 'launch', 'general']) {
    const panel = page.locator('.mobile-prefs[data-page=' + key + ']')
    await panel.locator(':scope > summary').click()
    await expect(panel.locator('.prefs-group').first()).toBeVisible()
    if (key === 'general') {
      await expect(panel.locator('[data-setting=showTasksButton]')).toBeVisible()
      await expect(
        panel.locator(
          '[data-setting=showPluginsButton],[data-setting=showAutomationsButton],[data-setting=showMobileButton]',
        ),
      ).toHaveCount(0)
    }
    if (key === 'terminal') {
      await panel.getByLabel('입력하면 맨 아래로 이동', { exact: true }).click()
      await panel.locator(':scope > summary').evaluate((el) => el.scrollIntoView({ block: 'start' }))
      await page.screenshot({ path: 'test-results/settings-ko-mobileTerminal.png' })
    }
    await page.setViewportSize({ width: 320, height: 700 })
    expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth), key + ' 320').toBe(true)
    await page.setViewportSize({ width: 390, height: 844 })
    expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth), key).toBe(true)
    await panel.locator(':scope > summary').click()
  }
})

test('팀에 넣은 기본 비서는 맨 위에 한 번만 보이고 팀 인원에 포함된다', async ({ page }) => {
  await page.goto('/?mock=1&device=1&lang=ko')
  await page.getByRole('button', { name: '+ 새 팀', exact: true }).click()
  const sheet = page.getByRole('dialog', { name: '새 팀' })
  await sheet.getByLabel('팀 이름').fill('콘텐츠팀')
  await sheet.getByRole('button', { name: 'Pitter', exact: true }).click()
  await sheet.getByRole('button', { name: '팀 만들기' }).click()
  const group = page.getByRole('group', { name: '콘텐츠팀' })
  await expect(group.getByText('1', { exact: true })).toBeVisible()
  await expect(group.locator('[data-member="assistant"]')).toHaveCount(0)
})
