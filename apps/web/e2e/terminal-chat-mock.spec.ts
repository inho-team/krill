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
  await expect(page.locator('.terminal-compose').getByRole('button', { name: 'Send', exact: true })).toBeEnabled()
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

test('터미널에서 이전 200행을 붙이고 갱신과 전환 뒤에도 읽던 질문을 유지한다', async ({ page }) => {
  await page.goto('/?mock=1&lang=en&chat=paged')
  await page.locator('[data-kind="terminal"]').first().click()
  const open = page.getByRole('button', { name: 'Switch to chat' })
  await expect(open).toBeVisible()
  await page.evaluate(() => Object.defineProperty(window, 'IntersectionObserver', { value: undefined }))
  await open.click()
  const scroll = page.getByRole('log').locator('..')
  await expect(page.locator('[data-prompt-id=u999]')).toBeInViewport()
  await scroll.evaluate((el) => el.scrollTo(0, 0))
  const first = page.locator('[data-prompt-id=u900]')
  await expect(first).toBeInViewport()
  const y = (await first.boundingBox())!.y
  await page.getByRole('button', { name: 'Load earlier messages' }).click()
  await expect(page.locator('[data-tick="199"]')).toHaveCount(1)
  await expect.poll(async () => Math.abs((await first.boundingBox())!.y - y)).toBeLessThanOrEqual(1)
  await scroll.evaluate((el) => el.scrollTo(0, 0))
  const earlier = page.locator('[data-prompt-id=u800]')
  await expect(earlier).toBeInViewport()
  await page.getByRole('button', { name: 'Switch to terminal' }).click()
  await open.click()
  await expect(earlier).toBeInViewport()
  await page.getByRole('button', { name: 'Jump to latest' }).click()
  await expect(page.locator('[data-prompt-id=u999]')).toBeInViewport()
})

test('터미널 채팅의 위쪽으로 스크롤하면 이전 페이지를 자동으로 읽는다', async ({ page }) => {
  await page.goto('/?mock=1&lang=en&chat=paged')
  await page.locator('[data-kind="terminal"]').first().click()
  await page.getByRole('button', { name: 'Switch to chat' }).click()
  await expect(page.locator('[data-prompt-id=u999]')).toBeInViewport()
  await page
    .getByRole('log')
    .locator('..')
    .evaluate((el) => el.scrollTo(0, 300))
  await expect(page.locator('[data-tick="199"]')).toHaveCount(1)
  await expect(page.locator('[data-prompt-id=u902]')).toBeInViewport()
})

test('터미널 채팅의 실시간 답변이 같은 행에서 갱신되고 작성 중인 초안을 유지한다', async ({ page }) => {
  await page.goto('/?mock=1&lang=en&chat=live')
  await page.locator('[data-kind="terminal"]').first().click()
  await page.getByRole('button', { name: 'Switch to chat' }).click()
  const log = page.getByRole('log')
  const input = page.locator('.terminal-compose textarea')
  await input.fill('답변을 기다리는 중')
  await expect(log).toContainText('Reading…')
  await expect(log).toContainText('Read complete')
  await expect(log).toContainText('Show me')
  await expect(log).not.toContainText('Reading…')
  await expect(log.locator('[data-message-id=live]')).toHaveCount(1)
  await expect(input).toHaveValue('답변을 기다리는 중')
})

test('실시간 구독이 끊기면 전송 없이 최신 기록을 다시 읽는다', async ({ page }) => {
  await page.goto('/?mock=1&lang=en&chat=live-end')
  await page.locator('[data-kind="terminal"]').first().click()
  await page.getByRole('button', { name: 'Switch to chat' }).click()
  const log = page.getByRole('log')
  await expect(log).toContainText('Reading…')
  await expect(log).toContainText('Read after disconnect')
  await expect(log.locator('[data-item=user]')).toHaveCount(1)
  await expect(log.locator('[data-message-id=live]')).toHaveCount(1)
})

test('터미널 채팅의 스킬과 파일 선택은 전송하지 않고 초안에 남긴다', async ({ page }) => {
  await page.goto('/?mock=1&lang=en&chat=markdown')
  await page.locator('[data-kind="terminal"]').first().click()
  const chat = page.getByRole('button', { name: 'Switch to chat' })
  await chat.click()
  const box = page.locator('.terminal-compose textarea')
  await expect(page.getByRole('log')).toContainText('서울(본사)')
  const messages = page.locator('[data-item="user"]')
  const before = await messages.count()
  await box.fill('$review')
  const option = page.getByRole('option', { name: /review-ui/ })
  await expect(option).toBeVisible()
  await box.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
  await expect(box).toHaveValue('$review')
  await box.press('Enter')
  await expect(box).toHaveValue('$review-ui ')
  await box.pressSequentially('@mac-mini')
  await expect(page.getByRole('listbox', { name: 'Files and folders' }).getByRole('option')).toHaveCount(1)
  await box.press('Tab')
  await expect(box).toHaveValue('$review-ui @docs/install/mac-mini.md ')
  await expect(messages).toHaveCount(before)
  await page.getByRole('button', { name: 'Switch to terminal' }).click()
  await chat.click()
  await expect(box).toHaveValue('$review-ui @docs/install/mac-mini.md ')
  await expect(page.getByRole('listbox')).toHaveCount(0)
})

test('터미널에서 열리는 명령은 선택한 뒤 직접 전송해야 원래 칸으로 돌아간다', async ({ page }) => {
  await page.goto('/?mock=1&lang=en&chat=markdown')
  await page.locator('[data-kind="terminal"]').first().click()
  const chat = page.getByRole('button', { name: 'Switch to chat' })
  await chat.click()
  const box = page.locator('.terminal-compose textarea')
  await box.fill('/sta')
  await page.getByRole('option', { name: '/status' }).click()
  await expect(box).toHaveValue('/status ')
  await box.press('Enter')
  await expect(page.locator('[data-terminal] textarea')).toBeFocused()
  await chat.click()
  await expect(page.locator('[data-item=user]').filter({ hasText: '/status' })).toHaveCount(1)
  await box.fill('/status details')
  await box.press('Enter')
  await expect(box).toHaveValue('')
  await expect(box).toBeVisible()
})

test('터미널 채팅에서 첨부를 미리 보고 전환 후 글 없이 파일만 보낸다', async ({ page }) => {
  await page.goto('/?mock=1&lang=en&chat=markdown')
  await page.locator('[data-kind="terminal"]').first().click()
  const chat = page.getByRole('button', { name: 'Switch to chat' })
  await chat.click()
  const composer = page.locator('.terminal-compose')
  const send = composer.getByRole('button', { name: 'Send', exact: true })
  await expect(send).toBeDisabled()
  await composer.locator('[data-attach-input]').evaluate((el) => {
    const data = new DataTransfer()
    data.items.add(new File([new Uint8Array(18 * 1024 * 1024 + 1)], 'large.pdf'))
    const input = el as HTMLInputElement
    input.files = data.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await expect(composer).toContainText('18MB')
  await expect(send).toBeDisabled()
  await composer.locator('[data-attach-input]').setInputFiles([
    {
      name: 'sample.png',
      mimeType: 'image/png',
      buffer: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFAAH/VscvDQAAAABJRU5ErkJggg==',
        'base64',
      ),
    },
    { name: 'notes.pdf', mimeType: 'application/pdf', buffer: Buffer.from('sample') },
  ])
  const image = composer.getByRole('button', { name: 'Open sample.png' })
  await image.click()
  await expect(page.getByRole('dialog', { name: 'sample.png' })).toBeVisible()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Switch to terminal' }).click()
  await chat.click()
  await expect(image).toBeVisible()
  await composer.getByRole('button', { name: 'Remove sample.png' }).click()
  await expect(send).toBeEnabled()
  await send.click()
  await expect(composer.locator('.draft-files')).toHaveCount(0)
  await expect(page.locator('[data-item=user]').last()).toContainText('notes.pdf')
  await expect(page.locator('[data-item=user]').last()).not.toContainText('sample.png')
})

test('모델과 권한 선택기는 확인한 명령만 보내고 채팅 초안과 첨부를 유지한다', async ({ page }) => {
  await page.goto('/?mock=1&lang=en&chat=markdown')
  await page.locator('[data-kind="terminal"]').first().click()
  const chat = page.getByRole('button', { name: 'Switch to chat' })
  await chat.click()
  const composer = page.locator('.terminal-compose')
  const box = composer.locator('textarea')
  await expect(composer.getByRole('button', { name: 'Model example-model high' })).toBeVisible()
  await box.fill('남겨 둘 글')
  await composer
    .locator('[data-attach-input]')
    .setInputFiles({ name: 'keep.pdf', mimeType: 'application/pdf', buffer: Buffer.from('sample') })
  for (const key of ['model', 'permissions']) {
    const trigger = composer.getByRole('button', { name: key === 'model' ? /^Model / : 'Permissions' })
    await trigger.click()
    const confirm = composer.getByRole('button', { name: 'Open /' + key + ' in terminal' })
    await expect(confirm).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(confirm).toHaveCount(0)
    await expect(box).toHaveValue('남겨 둘 글')
    await trigger.click()
    await confirm.click()
    await expect(page.locator('[data-terminal] textarea')).toBeFocused()
    await chat.click()
    await expect(box).toHaveValue('남겨 둘 글')
    await expect(composer).toContainText('keep.pdf')
    await expect(page.locator('[data-item=user]').last()).toHaveText('/' + key)
  }
})

test('Claude 모델과 추론 강도를 채팅에서 고르고 캐시 경고만 터미널에서 확인한다', async ({ page }) => {
  await page.goto('/?mock=1&lang=en&chat=claude-terminal')
  await page.locator('[data-kind="terminal"]').first().click()
  const chat = page.getByRole('button', { name: 'Switch to chat' })
  await chat.click()
  const composer = page.locator('.terminal-compose')
  const box = composer.locator('textarea')
  await box.fill('기존 초안')
  const model = composer.getByRole('button', { name: /^Model / })
  await model.click()
  await expect(composer.getByRole('menuitemradio', { name: /Opus/ })).toHaveAttribute('aria-checked', 'true')
  await composer.getByRole('menuitemradio', { name: 'High' }).click()
  await expect(model).toHaveAccessibleName(/high$/)
  await expect(box).toHaveValue('기존 초안')
  await expect(page.locator('[data-item=user]').last()).toHaveText('/effort high')
  await model.click()
  await composer.getByRole('menuitemradio', { name: /Sonnet/ }).click()
  await expect(page.locator('[data-terminal] textarea')).toBeFocused()
  await chat.click()
  await expect(box).toHaveValue('기존 초안')
  await expect(page.locator('[data-item=user]').last()).toHaveText('/model sonnet')
  await expect(model).toHaveAccessibleName(/Opus/)
  await model.click()
  await composer.getByRole('menuitemradio', { name: 'Haiku' }).click()
  await expect(model).toHaveAccessibleName(/Haiku/)
  await expect(model).toBeEnabled()
  await expect(box).toHaveValue('기존 초안')
  await expect(page.locator('[data-item=user]').last()).toHaveText('/model haiku')
})

test('아래로 분할한 터미널의 긴 초안은 자기 칸 안에서 스크롤한다', async ({ page }) => {
  await page.goto('/?mock=1&lang=en&chat=markdown')
  await page.locator('[data-kind="terminal"]').first().click()
  await page.locator('[data-tab][data-active="true"]').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Split down' }).click()
  const first = page.locator('[data-pane]').first()
  await first.getByRole('button', { name: 'Switch to chat' }).click()
  const input = first.locator('.terminal-compose textarea')
  const draft = '한글 입력 확인\n'.repeat(80)
  await input.fill(draft)
  for (const height of [900, 720, 1200]) {
    await page.setViewportSize({ width: 1440, height })
    const pane = (await first.locator('.terminal-chat').boundingBox())!
    const field = (await input.boundingBox())!
    expect(field.height).toBeCloseTo(Math.min(Math.max(168, pane.height / 2 - 100), pane.height * 0.6 - 100), 0)
    expect(field.y + field.height).toBeLessThan(pane.y + pane.height)
    expect((await first.locator('.transcript-viewport').boundingBox())!.height).toBeGreaterThan(100)
    expect(await input.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true)
    await expect(input).toHaveValue(draft)
  }
  await page.setViewportSize({ width: 1440, height: 720 })
  await first.locator('[data-attach-input]').setInputFiles(
    Array.from({ length: 16 }, (_, i) => ({
      name: 'file-' + i + '.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('sample'),
    })),
  )
  const files = first.locator('.draft-files')
  await expect(files.locator('li')).toHaveCount(16)
  expect(await files.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true)
  await files.locator('.draft-remove').last().click()
  await expect(files.locator('li')).toHaveCount(15)
  expect((await first.locator('.transcript-viewport').boundingBox())!.height).toBeGreaterThan(72)
  await expect(input).toHaveValue(draft)
})

test('탭 메뉴로 바꾼 보기는 같은 실행에서만 복원하고 초안과 첨부는 저장하지 않는다', async ({ page }) => {
  // 앱은 열어 본 chat 매개변수를 지우므로 새 문서에도 같은 시험 대화를 지정한다.
  const url = '/?mock=1&lang=en&chat=markdown&restore=1'
  await page.goto(url)
  await page.locator('[data-kind="terminal"]').first().click()
  const tab = page.locator('[data-tab][data-active="true"]')
  const chat = page.getByRole('button', { name: 'Switch to chat' })
  await expect(chat).toBeVisible()
  await tab.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Switch to chat' }).click()
  const input = page.locator('.terminal-compose textarea')
  await input.fill('비공개 초안')
  await page
    .locator('.terminal-compose [data-attach-input]')
    .setInputFiles({ name: 'private.pdf', mimeType: 'application/pdf', buffer: Buffer.from('sample') })
  await expect(page.locator('.draft-files li')).toHaveCount(1)
  const key = 'pitter.spaces.layout.v1'
  const saved = await page.evaluate((k) => sessionStorage.getItem(k)!, key)
  expect(saved).toContain('incarnation')
  expect(saved).not.toMatch(/비공개 초안|private.pdf|서울/)
  await page.goto(url)
  await expect(input).toHaveValue('')
  await expect(page.locator('.draft-files li')).toHaveCount(0)
  await tab.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Switch to terminal' }).click()
  await expect(chat).toBeVisible()
  await page.evaluate(
    ([k, value]) => {
      const layout = JSON.parse(value!)
      layout.tabs[0].chats[0].incarnation = 'stale'
      sessionStorage.setItem(k!, JSON.stringify(layout))
    },
    [key, saved],
  )
  await page.goto(url)
  await expect(chat).toBeVisible()
  await expect(input).toHaveCount(0)
  await expect.poll(() => page.evaluate((k) => sessionStorage.getItem(k), key)).not.toContain('stale')
})

test('폰에서 분할 칸을 오가도 각 실행의 초안과 첨부가 섞이지 않는다', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/?mock=1&lang=en&chat=markdown')
  await page.getByRole('button', { name: 'Spaces' }).click()
  await page.locator('[data-terminal-id]').first().click()
  const chat = page.getByRole('button', { name: 'Switch to chat' })
  await chat.click()
  const input = page.locator('.terminal-compose textarea')
  await input.fill('원래 초안')
  await page
    .locator('.terminal-compose [data-attach-input]')
    .setInputFiles({ name: 'private.pdf', mimeType: 'application/pdf', buffer: Buffer.from('sample') })
  await page.getByRole('button', { name: 'More', exact: true }).click()
  await page.getByText('Split right', { exact: true }).click()
  const panes = page.locator('[data-pane-strip] button')
  await panes.last().click()
  await chat.click()
  await expect(input).toHaveValue('')
  await expect(page.locator('.draft-files li')).toHaveCount(0)
  await input.fill('새 초안')
  await panes.first().click()
  await expect(input).toHaveValue('원래 초안')
  await expect(page.locator('.draft-files li')).toHaveCount(1)
  await panes.last().click()
  await expect(input).toHaveValue('새 초안')
})

test('칸의 긴 방향을 따라 분할 단추가 바뀌고 클릭한 칸만 나뉜다', async ({ page }) => {
  await page.setViewportSize({ width: 1800, height: 670 })
  await page.goto('/?mock=1&lang=en&chat=markdown')
  await page.locator('[data-kind=terminal]').first().click()
  const panes = page.locator('[data-pane]')
  const button = panes.first().locator('.terminal-split')
  await expect(button).toHaveAccessibleName('Split right')
  const toggle = panes.first().locator('.terminal-switch')
  await expect(toggle).toBeVisible()
  const icon = (await button.boundingBox())!
  const chat = (await toggle.boundingBox())!
  expect(icon.width).toBe(18)
  expect(icon.height).toBe(24)
  expect(chat.x + chat.width).toBeCloseTo(icon.x, 0)
  await button.click()
  await expect(panes).toHaveCount(2)
  await page.setViewportSize({ width: 1280, height: 900 })
  await expect(button).toHaveAccessibleName('Split down')
  await expect(panes.nth(1)).toHaveAttribute('data-selected', 'true')
  await button.hover()
  await expect(button).toHaveCSS('opacity', '1')
  await button.click()
  await expect(panes).toHaveCount(3)
  const box = async (i: number) => (await panes.nth(i).boundingBox())!
  const a = await box(0),
    b = await box(1),
    c = await box(2)
  expect(a.x).toBe(c.x)
  expect(c.y - a.y - a.height).toBeCloseTo(3, 0)
  expect(b.height).toBeCloseTo(a.height + c.height + 3, 0)
  await expect(panes.nth(2).locator('[data-terminal] textarea')).toBeFocused()
})

test('Orca 단축키로 채팅과 터미널을 오가며 분할, 확대, 순환 이동과 크기 맞추기를 한다', async ({ page }) => {
  await page.setViewportSize({ width: 1800, height: 800 })
  await page.goto('/?mock=1&lang=en&chat=markdown')
  await page.locator('[data-kind=terminal]').first().click()
  const panes = page.locator('[data-pane]')
  const terminal = (i: number) => panes.nth(i).locator('[data-terminal] textarea')
  const mac = await page.evaluate(() => navigator.platform.startsWith('Mac'))
  const mod = mac ? 'Meta' : 'Control'
  const right = mac ? 'Meta+d' : 'Control+Shift+d'
  const toggle = mod + '+Shift+j'
  await expect(panes.first().locator('.terminal-switch')).toBeVisible()
  await terminal(0).focus()
  await page.keyboard.press(toggle)
  const input = panes.first().locator('.terminal-compose textarea')
  await expect(input).toBeFocused()
  await input.fill('키보드 전환')
  await page.keyboard.press(right)
  await expect(terminal(1)).toBeFocused()
  await page.keyboard.press(right)
  await expect(terminal(2)).toBeFocused()
  await page.keyboard.press(mod + '+Shift+Enter')
  await expect(panes.first()).toBeHidden()
  await page.keyboard.press(mod + '+BracketRight')
  await expect(input).toBeFocused()
  await expect(input).toHaveValue('키보드 전환')
  await page.keyboard.press(toggle)
  await expect(terminal(0)).toBeFocused()
  await page.keyboard.press(mod + '+BracketLeft')
  // 채팅을 닫은 칸이 다음 프레임에 다시 포커스를 가져가지 않는지 확인한다.
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())))
  await expect(terminal(2)).toBeFocused()
  await page.locator('[data-tab][data-active=true]').click({ button: 'right' })
  await expect(page.getByRole('menuitem', { name: 'Split right', exact: true })).toContainText(
    mac ? '⌘D' : 'Ctrl+Shift+D',
  )
  await expect(page.getByRole('menuitem', { name: 'Switch to chat', exact: true })).toContainText(
    mac ? '⌘⇧J' : 'Ctrl+Shift+F11',
  )
  await page.getByRole('menuitem', { name: 'Equalize pane sizes' }).click()
  const widths = await panes.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().width))
  expect(Math.max(...widths) - Math.min(...widths)).toBeLessThan(3)
  await terminal(2).focus()
  await page.keyboard.press(mac ? 'Meta+Shift+d' : 'Alt+Shift+d')
  await expect(terminal(3)).toBeFocused()
  expect((await panes.nth(2).boundingBox())!.x).toBe((await panes.nth(3).boundingBox())!.x)
  await panes.first().locator('.terminal-switch').click()
  await expect(panes.first()).toHaveAttribute('data-selected', 'true')
  await expect(input).toBeFocused()
  await expect(input).toHaveValue('키보드 전환')
})

test('터미널 초안의 같은 이름을 가진 그림도 구분하고 깨진 첨부는 건너뛴다', async ({ page }) => {
  await page.goto('/?mock=1&lang=en&chat=markdown')
  await page.locator('[data-kind=terminal]').first().click()
  await page.getByRole('button', { name: 'Switch to chat' }).click()
  const composer = page.locator('.terminal-compose')
  const png = {
    name: 'same.png',
    mimeType: 'image/png',
    buffer: Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFAAH/VscvDQAAAABJRU5ErkJggg==',
      'base64',
    ),
  }
  await composer
    .locator('[data-attach-input]')
    .setInputFiles([
      png,
      { ...png, name: 'broken.png', buffer: Buffer.from('broken') },
      { name: 'notes.pdf', mimeType: 'application/pdf', buffer: Buffer.from('sample') },
      png,
    ])
  await expect(composer.locator('.draft-thumbnail')).toHaveCount(2)
  const imgs = composer.locator('.draft-thumbnail img')
  await imgs.evaluateAll((els) => Promise.all(els.map((img) => (img as HTMLImageElement).decode())))
  const second = composer.getByRole('button', { name: 'Open same.png' }).last()
  await second.click()
  const viewer = page.getByRole('dialog')
  const photo = viewer.locator('.media-image img')
  await expect(viewer.locator('.media-count')).toHaveText('2 / 2')
  await expect(photo).toHaveAttribute('src', (await imgs.last().getAttribute('src'))!)
  await page.keyboard.press('ArrowLeft')
  await expect(photo).toHaveAttribute('src', (await imgs.first().getAttribute('src'))!)
  await page.keyboard.press('Escape')
  await expect(second).toBeFocused()
  await expect(composer.locator('.draft-files li')).toHaveCount(4)
})
test('터미널 기록의 그림에서 실시간으로 추가된 그림까지 넘겨 메모한다', async ({ page }) => {
  await page.goto('/?mock=1&lang=en&chat=terminal-images')
  await page.locator('[data-kind=terminal]').first().click()
  await page.getByRole('button', { name: 'Switch to chat' }).click()
  const area = page.locator('.terminal-chat')
  await expect(area.getByRole('log')).toContainText('Read complete')
  await expect(area.locator('[data-attached]')).toHaveText(['deleted.png', 'notes.pdf'])
  const imgs = area.locator('[data-sent-image] img')
  await expect(imgs).toHaveCount(2)
  await imgs.evaluateAll((els) => Promise.all(els.map((e) => (e as HTMLImageElement).decode())))
  await area.getByRole('button', { name: 'Open design.png' }).click()
  const dialog = page.getByRole('dialog')
  await page.keyboard.press('ArrowRight')
  await expect(dialog).toHaveAccessibleName('second.png')
  await dialog.getByRole('button', { name: 'Annotate' }).click()
  await dialog.locator('.media-stage').focus()
  await page.keyboard.press('Enter')
  await dialog.locator('textarea').fill('확인')
  await dialog.locator('textarea').press('Enter')
  await dialog.getByRole('button', { name: 'Done', exact: true }).click()
  await expect(area.locator('.terminal-compose textarea')).toHaveValue(/Notes on second.png/)
  await expect(area.getByRole('button', { name: 'Open second-notes.png' })).toBeVisible()
})

test('터미널 본문 메뉴에서 선택한 출력을 기존 초안에 추가하고 전송하지 않는다', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (text: string) => {
          document.documentElement.dataset.copied = text
        },
      },
    })
  })
  await page.goto('/?mock=1&lang=en&chat=markdown')
  await page.locator('[data-kind=terminal]').first().click()
  const term = page.locator('[data-terminal]').first()
  const menu = page.getByRole('menu', { name: 'Terminal actions' })
  const open = () => term.click({ button: 'right' })
  const item = (name: string) => menu.getByRole('menuitem', { name, exact: true })
  await page.getByRole('button', { name: 'Switch to chat' }).click()
  const input = page.locator('.terminal-compose textarea')
  await input.fill('초안')
  await page.getByRole('button', { name: 'Switch to terminal' }).click()
  await open()
  await expect(item('Add to chat')).toBeDisabled()
  await page.keyboard.press('ArrowDown')
  await expect(item('Select All')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(term.locator('textarea')).toBeFocused()
  await open()
  await item('Copy').click()
  await expect(page.locator('html')).toHaveAttribute('data-copied', /user@host st %/)
  await open()
  await item('Add to chat').click()
  await menu.getByRole('menuitem', { name: /zsh/ }).click()
  await expect(input).toHaveValue(/^초안\n\n> .+\n> ```\n> user@host st %\n> ```\n\n$/)
  await expect(input).toBeFocused()
})
test('터미널 본문 메뉴를 창 안에 놓고 비활성 칸을 확대하거나 분할한다', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto('/?mock=1&lang=en&chat=markdown')
  await page.locator('[data-kind=terminal]').first().click()
  const panes = page.locator('[data-pane]')
  const term = panes.first().locator('[data-terminal]')
  const menu = page.getByRole('menu', { name: 'Terminal actions' })
  const open = () => term.click({ button: 'right' })
  const item = (name: string) => menu.getByRole('menuitem', { name, exact: true })
  await expect(panes.first().locator('.terminal-switch')).toBeVisible()
  const bounds = (await term.boundingBox())!
  await page.mouse.click(bounds.x + bounds.width - 12, bounds.y + bounds.height - 10, { button: 'right' })
  await expect(menu).toBeInViewport({ ratio: 1 })
  expect((await menu.boundingBox())!.width).toBeGreaterThanOrEqual(240)
  expect((await item('Select All').boundingBox())!.height).toBe(26)
  await page.evaluate(() => document.documentElement.classList.remove('light'))
  await expect(menu).toHaveCSS('background-color', 'rgb(23, 23, 23)')
  await expect(item('Select All').locator('svg')).toHaveCSS('color', 'rgb(172, 172, 172)')
  await page.evaluate(() => document.documentElement.classList.add('light'))
  await expect(menu).toHaveCSS('background-color', 'rgb(255, 255, 255)')
  await expect(item('Select All').locator('svg')).toHaveCSS('color', 'rgb(105, 105, 105)')
  await page.keyboard.press('Escape')
  await expect(term.locator('textarea')).toBeFocused()
  await open()
  await item('Split Terminal Right').click()
  await expect(panes).toHaveCount(2)
  await expect(panes.last()).toHaveAttribute('data-selected', 'true')
  await open()
  await item('Expand Pane').click()
  await expect(panes.last()).toBeHidden()
  await open()
  await item('Collapse Pane').click()
  await expect(panes.last()).toBeVisible()
  await open()
  await item('Split Terminal Down').click()
  await expect(panes).toHaveCount(3)
  const first = (await panes.first().boundingBox())!
  const last = (await panes.last().boundingBox())!
  expect(last.x).toBe(first.x)
  expect(last.y - first.y - first.height).toBeCloseTo(3, 0)
})
test('터미널 본문 메뉴는 지연된 붙여넣기를 다른 칸이나 채팅으로 보내지 않는다', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        readText: () =>
          new Promise<string>((resolve) => {
            document.documentElement.dataset.pending = '1'
            window.addEventListener(
              'mock-clipboard',
              () => {
                delete document.documentElement.dataset.pending
                resolve('PASTE_CHECK')
              },
              { once: true },
            )
          }),
      },
    })
  })
  await page.goto('/?mock=1&lang=en&chat=terminal-echo')
  await page.locator('[data-kind=terminal]').first().click()
  const panes = page.locator('[data-pane]')
  const term = panes.first().locator('[data-terminal]')
  await expect(panes.first().locator('.terminal-switch')).toBeVisible()
  const paste = async () => {
    await term.locator('textarea').focus()
    await page.keyboard.press('Shift+F10')
    await page.getByRole('menuitem', { name: 'Paste', exact: true }).click()
    await expect(page.locator('html')).toHaveAttribute('data-pending', '1')
  }
  const finish = () => page.evaluate(() => window.dispatchEvent(new Event('mock-clipboard')))
  await paste()
  await finish()
  await expect(term.locator('.xterm-rows')).toContainText('PASTE_CHECK')
  await paste()
  await panes.first().locator('.terminal-split').click()
  await expect(panes).toHaveCount(2)
  await expect(panes.last().locator('textarea').first()).toBeFocused()
  await term.click()
  await finish()
  await page.keyboard.type('END_CHECK')
  await expect(term.locator('.xterm-rows')).toContainText('PASTE_CHECKEND_CHECK')
  await expect(panes.last().locator('.xterm-rows')).not.toContainText('PASTE_CHECK')
  await paste()
  await panes.first().locator('.terminal-switch').click()
  await expect(panes.first().locator('.terminal-compose textarea')).toBeFocused()
  await finish()
  await expect(panes.first().locator('.terminal-compose textarea')).toHaveValue('')
  await panes.first().locator('.terminal-switch').click()
  await page.keyboard.type('DONE')
  await expect(term.locator('.xterm-rows')).toContainText('END_CHECKDONE')
})

test('터미널 인용 메뉴에서 새 채팅을 열고 같은 대화의 기존 초안에 한 번씩만 추가한다', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 })
  await page.goto('/?mock=1&lang=en&chat=markdown&restore=1')
  await page.locator('[data-kind=terminal]').first().click()
  const term = page.locator('[data-terminal]').first()
  const open = () => term.click({ button: 'right' })
  const menu = page.getByRole('menu', { name: 'Terminal actions' })
  const trigger = menu.getByRole('menuitem', { name: 'Add to chat', exact: true })
  const sub = page.getByRole('menu', { name: 'Add to chat', exact: true })
  await expect(page.locator('.terminal-switch').first()).toBeVisible()
  await open()
  await menu.getByRole('menuitem', { name: 'Select All' }).click()
  await open()
  await trigger.focus()
  await page.keyboard.press('ArrowRight')
  await expect(sub).toBeInViewport({ ratio: 1 })
  await expect(sub.getByRole('menuitem').first()).toBeFocused()
  await page.keyboard.press('ArrowLeft')
  await expect(trigger).toBeFocused()
  await expect(sub).toHaveCount(0)
  await page.keyboard.press('Enter')
  await expect(sub.getByRole('heading', { name: 'New agent' })).toBeVisible()
  await sub.getByRole('menuitem', { name: 'Codex', exact: true }).click()
  const editor = page.locator('[data-agent-pane] [data-composer] textarea')
  await expect(editor).toBeFocused()
  await expect(editor).toHaveValue(/^> .+\n> ```\n> user@host st %\n> ```\n\n$/)
  const quote = await editor.inputValue()
  await editor.fill('기존 초안  ')
  await page.locator('[data-tab]').first().getByRole('tab').click()
  await open()
  await trigger.hover()
  const existing = sub.getByRole('menuitem', { name: /codex.*Idle/i }).last()
  await expect(existing).toBeVisible()
  const end = (await existing.boundingBox())!
  await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2, { steps: 12 })
  await existing.click()
  await expect(editor).toBeFocused()
  await expect(editor).toHaveValue('기존 초안\n\n' + quote)
  await expect(page.locator('[data-tab]')).toHaveCount(2)
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toMatch(/기존 초안|user@host st %/)
})

test('분할한 터미널의 두 번째 대화에만 인용을 추가한다', async ({ page }) => {
  await page.goto('/?mock=1&lang=en&chat=markdown')
  await page.locator('[data-kind=terminal]').first().click()
  const panes = page.locator('[data-pane]')
  const first = panes.first()
  const second = panes.nth(1)
  await first.locator('.terminal-split').click()
  await second.locator('.terminal-switch').click()
  await second.locator('.terminal-compose textarea').fill('두 번째')
  const term = first.locator('[data-terminal]')
  const open = () => term.click({ button: 'right' })
  const menu = page.getByRole('menu', { name: 'Terminal actions' })
  await open()
  await menu.getByRole('menuitem', { name: 'Select All' }).click()
  await open()
  await menu.getByRole('menuitem', { name: 'Add to chat' }).click()
  await menu.getByRole('menuitem', { name: /zsh.* · 2/ }).click()
  await expect(second.locator('.terminal-compose textarea')).toHaveValue(/^두 번째\n\n> .+\n> ```\n> user@host st %/)
  await expect(second.locator('.terminal-compose textarea')).toBeFocused()
  await first.locator('.terminal-switch').click()
  await expect(first.locator('.terminal-compose textarea')).toHaveValue('')
})
