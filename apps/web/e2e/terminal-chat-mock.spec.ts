import { expect, test } from '@playwright/test'

test('같은 터미널에서 20번 전환하고 초안과 입력 대상을 유지한다', async ({ page }) => {
  await page.goto('/?mock=1&lang=en&chat=markdown')
  await page.locator('[data-kind="terminal"]').first().click()
  const terminal = page.locator('[data-terminal]').first()
  const original = await terminal.elementHandle()
  const chat = page.getByRole('button', { name: 'Switch to chat' })
  const back = page.getByRole('button', { name: 'Switch to terminal' })
  const input = page.locator('.terminal-compose textarea')
  for (let i = 0; i < 20; i++) {
    await chat.click()
    await expect(page.getByRole('log')).toContainText('서울(본사)')
    await expect(input).toBeFocused()
    await expect(terminal).toBeHidden()
    if (i === 0) await input.fill('초안')
    await expect(input).toHaveValue('초안')
    await back.click()
    await expect(terminal.locator('textarea')).toBeFocused()
    expect(await terminal.evaluate((el, old) => el === old, original)).toBe(true)
  }
  await chat.click()
  await expect(page.locator('.terminal-compose button')).toBeEnabled()
  await input.press('Shift+Enter')
  await input.pressSequentially('send once')
  await input.press('Enter')
  await expect(input).toHaveValue('')
  await expect(page.locator('[data-item="user"]').filter({ hasText: 'send once' })).toHaveCount(1)
  await back.click()
  await expect(terminal).toHaveCount(1)
  await expect(terminal).not.toContainText('send once')
})
test('연결 근거가 없는 셸에서는 채팅으로 전환할 수 없다', async ({ page }) => {
  await page.goto('/?mock=1&lang=en')
  await page.locator('[data-kind="terminal"]').first().click()
  await expect(page.locator('.xterm-rows').first()).toBeVisible()
  await expect(page.getByRole('button', { name: 'Switch to chat' })).toHaveCount(0)
})

test('터미널에서 찾고 대소문자와 정규식을 바꾼 뒤 입력으로 돌아간다', async ({ page }) => {
  await page.goto('/?mock=1&lang=en')
  await page.locator('[data-kind="terminal"]').first().click()
  const terminal = page.locator('[data-terminal]').first()
  await expect(terminal).toContainText('user@host')
  await terminal.locator('textarea').focus()
  const mac = await page.evaluate(() => navigator.platform.startsWith('Mac'))
  await page.keyboard.press(mac ? 'Meta+f' : 'Control+Shift+f')
  const panel = page.locator('[data-terminal-search]')
  const input = panel.getByRole('textbox')
  await expect(input).toBeFocused()
  await input.fill('USER')
  await expect(panel.getByRole('status')).toHaveText('1/1')
  await panel.getByRole('button', { name: 'Case sensitive' }).click()
  await expect(panel.getByRole('status')).toHaveText('No results')
  await panel.getByRole('button', { name: 'Regex' }).click()
  await input.fill('(')
  await expect(panel.getByRole('status')).toContainText('valid')
  await input.fill('user|host')
  await expect(panel.getByRole('status')).toHaveText('1/2')
  await input.press('Enter')
  await expect(panel.getByRole('status')).toHaveText('2/2')
  await input.press('Shift+Enter')
  await expect(panel.getByRole('status')).toHaveText('1/2')
  const mod = mac ? 'Meta' : 'Control'
  await input.press(mod + '+g')
  await expect(panel.getByRole('status')).toHaveText('2/2')
  await input.press(mod + '+Shift+g')
  await expect(panel.getByRole('status')).toHaveText('1/2')
  await input.fill('한'.repeat(683))
  await expect(panel.getByRole('status')).toHaveText('Shorten search')
  await expect(input).toHaveAttribute('aria-invalid', 'true')
  await expect(panel.getByRole('button', { name: 'Next match' })).toBeDisabled()
  await input.fill('user|host')
  await expect(panel.getByRole('status')).toHaveText('1/2')
  await input.press('Escape')
  await expect(panel).toHaveCount(0)
  await expect(terminal.locator('textarea')).toBeFocused()
  await expect(terminal.locator('.xterm-decoration')).toHaveCount(0)
  await page.keyboard.press(mac ? 'Meta+f' : 'Control+Shift+f')
  await expect(input).toHaveValue('user|host')
  await expect(panel.getByRole('button', { name: 'Regex' })).toHaveAttribute('aria-pressed', 'true')
})

test('선택한 칸을 아래로 나누고 확대와 복원 후에도 원래 터미널을 유지한다', async ({ page }) => {
  await page.goto('/?mock=1&lang=en')
  await page.locator('[data-kind="terminal"]').first().click()
  const panes = page.locator('[data-pane]')
  const first = await panes.first().locator('[data-terminal]').elementHandle()
  await page.locator('[data-tab][data-active="true"]').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Split right' }).click()
  await expect(panes).toHaveCount(2)
  await panes.first().locator('textarea').focus()
  await page.locator('[data-tab][data-active="true"]').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Split down' }).click()
  await expect(panes).toHaveCount(3)
  const box = async (i: number) => (await panes.nth(i).boundingBox())!
  const a = await box(0),
    b = await box(1),
    c = await box(2)
  expect(a.x).toBe(c.x)
  expect(c.y - a.y - a.height).toBeCloseTo(3, 0)
  expect(b.x - a.x - a.width).toBeCloseTo(3, 0)
  expect(b.height).toBeCloseTo(a.height + c.height + 3, 0)
  await page.locator('[data-tab][data-active="true"]').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Zoom pane' }).click()
  await expect(panes.nth(0)).toBeHidden()
  await expect(panes.nth(2)).toBeVisible()
  await page.locator('[data-tab][data-active="true"]').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Restore panes' }).click()
  await expect(panes.nth(0)).toBeVisible()
  expect(
    await panes
      .first()
      .locator('[data-terminal]')
      .evaluate((el, old) => el === old, first),
  ).toBe(true)
  expect(await box(0)).toEqual(a)
})

test('긴 대화를 닫았다가 열면 읽던 위치로 돌아간다', async ({ page }) => {
  await page.goto('/?mock=1&lang=en&chat=rail')
  await page.locator('[data-kind="terminal"]').first().click()
  const open = page.getByRole('button', { name: 'Switch to chat' })
  await open.click()
  const log = page.getByRole('log')
  await expect(log).toContainText('Answer 40')
  const scroll = log.locator('..')
  await expect.poll(() => scroll.evaluate((el) => el.scrollTop)).toBeGreaterThan(700)
  await scroll.evaluate((el) => el.scrollTo(0, 520))
  await expect(page.locator('.chat-jump')).toHaveAttribute('aria-hidden', 'false')
  await page.getByRole('button', { name: 'Switch to terminal' }).click()
  await open.click()
  await expect(log).toContainText('Answer 40')
  await expect.poll(() => scroll.evaluate((el) => el.scrollTop)).toBe(520)
  await page.locator('.chat-jump').click()
  await expect
    .poll(() => scroll.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop))
    .toBeLessThanOrEqual(1)
})

test('터미널 파일 경로를 보조키로 눌러 해당 줄을 열고 원래 셸을 유지한다', async ({ page }) => {
  await page.goto('/?mock=1&lang=en&chat=paths')
  await page.locator('[data-kind="terminal"]').first().click()
  const terminal = page.locator('[data-terminal]').first()
  const original = await terminal.elementHandle()
  await expect(terminal).toContainText('mac-mini.md:2:4')
  const screen = terminal.locator('.xterm-screen')
  const row = terminal.locator('.xterm-rows > div').first()
  const pos = { x: 215, y: (await row.boundingBox())!.height / 2 }
  await screen.hover({ position: pos })
  await screen.click({ position: pos })
  const file = page.locator('[data-file-view="docs/install/mac-mini.md"]')
  await expect(file).toHaveCount(0)
  await screen.click({
    position: pos,
    modifiers: [(await page.evaluate(() => navigator.platform.startsWith('Mac'))) ? 'Meta' : 'Control'],
  })
  await expect(file.locator('[data-line="2"]')).toHaveCount(1)
  await page.locator('[data-kind="terminal"]').first().click()
  await expect(terminal).toBeVisible()
  expect(await terminal.evaluate((el, old) => el === old, original)).toBe(true)
})

test('터미널과 채팅 사이를 오갈 때 인용을 유지하고 전송 뒤에는 비운다', async ({ page }) => {
  await page.goto('/?mock=1&lang=en&chat=compare')
  await page.locator('[data-kind="terminal"]').first().click()
  const chat = page.getByRole('button', { name: 'Switch to chat' })
  await chat.click()
  const pane = page.locator('.terminal-chat')
  await pane.getByRole('button', { name: 'Reply', exact: true }).last().click()
  const box = pane.locator('textarea')
  await box.fill('다시 확인해 주세요.')
  await page.getByRole('button', { name: 'Switch to terminal' }).click()
  await chat.click()
  await expect(pane.locator('.chat-reply')).toContainText('한글을 조합')
  await expect(box).toHaveValue('다시 확인해 주세요.')
  await pane.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(pane.locator('.chat-reply')).toHaveCount(0)
  await expect(pane.locator('.chat-quoted')).toContainText('한글을 조합')
  await expect(box).toHaveValue('')
})

test('터미널 본문과 검색창이 Orca의 폭을 유지하고 좁아지면 두 줄로 바뀐다', async ({ page }) => {
  await page.goto('/?mock=1&lang=en&chat=terminal-compare')
  await page.locator('[data-kind="terminal"]').first().click()
  const terminal = page.locator('[data-terminal]').first()
  await expect(terminal).toContainText('준비 완료')
  const pane = terminal.locator('../../..')
  await pane.evaluate(
    (el) => (el.style.cssText += ';position:fixed;inset:0 auto auto 0;width:800px;height:440px;z-index:99999;'),
  )
  const rows = terminal.locator('.xterm-rows')
  const mac = await page.evaluate(() => navigator.platform.startsWith('Mac'))
  if (mac) {
    await expect(rows.locator(':scope > div')).toHaveCount(27)
    await expect
      .poll(async () => {
        const b = (await rows.boundingBox())!
        return [b.width, b.height]
      })
      .toEqual([784, 432])
  } else {
    // 기본 글꼴마다 셀의 너비와 높이가 다르다.
    await expect
      .poll(async () => {
        const b = (await rows.boundingBox())!
        return b.width > 770 && b.width <= 785 && b.height > 408 && b.height <= 432
      })
      .toBe(true)
  }
  await terminal.locator('textarea').focus()
  await page.keyboard.press(mac ? 'Meta+f' : 'Control+Shift+f')
  const panel = pane.getByRole('search')
  const card = panel.locator(':scope > div')
  await panel.getByRole('textbox').fill('Ready')
  await expect(panel.getByRole('status')).toHaveText('1/2')
  const box = (await card.boundingBox())!
  expect([box.width, box.height]).toEqual([372, 34])
  await pane.evaluate((el) => (el.style.width = '300px'))
  await expect(card).toHaveCSS('height', '62px')
  const next = panel.getByRole('button', { name: 'Next match' })
  await next.click()
  await expect(panel.getByRole('status')).toHaveText('2/2')
  await panel.getByRole('button', { name: 'Close' }).click()
  await expect(terminal.locator('textarea')).toBeFocused()
})
