import { expect, test, type Page } from '@playwright/test'

/** 화면 폭에 맞는 길로 팀원의 채팅을 연다. */
async function openMember(page: Page, width: number) {
  if (width === 390) {
    await page.getByRole('button', { name: /Bots/ }).click()
    await page.locator('[data-member="m1"]').click()
    return
  }
  // 좁은 창의 왼쪽 패널은 서랍이라 레일에서 연다.
  if (width === 820) await page.getByRole('navigation').getByRole('button', { name: 'Bots' }).click()
  else await page.getByRole('button', { name: 'Bots', exact: true }).click()
  await page.locator('[data-member="m1"] button').first().click()
}

// 에이전트 탭 시안 수치(01-design-mockup 4.2절). 가짜 API의 견본 세션을 연다.
test('에이전트 탭이 시안 수치와 같다', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 })
  await page.goto('/?mock=1&lang=en')
  await page.getByRole('button', { name: 'Bots', exact: true }).click()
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
  await page.getByRole('button', { name: 'Bots', exact: true }).click()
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
  await page.getByRole('button', { name: 'Bots', exact: true }).click()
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

for (const width of [390, 820, 1440])
  test(`질문에 답한다(${width})`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/?mock=1&lang=ko&chat=questions')
    await openMember(page, width)
    const card = page.locator('[data-item="question"]')
    await expect(card).toHaveCount(3)
    await expect(card.nth(0)).toContainText('응답함: 맥 미니')
    if (width === 390)
      for (const o of await card.locator('.question-option').all())
        expect((await o.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    const log = await page
      .getByRole('log')
      .evaluate((el) => el.parentElement!.scrollWidth - el.parentElement!.clientWidth)
    expect(log).toBe(0)
    if (process.env.PITTER_E2E_SHOTS) await page.screenshot({ path: `${process.env.PITTER_E2E_SHOTS}/q-${width}.png` })

    await card.nth(1).getByText('지금 배포', { exact: true }).click()
    await expect(card.nth(1)).toContainText('응답함: 지금 배포')
    const send = card.nth(2).getByRole('button', { name: '답 보내기' })
    await expect(send).toBeDisabled()
    await card.nth(2).getByText('화면 시험').click()
    await card.nth(2).getByLabel('직접 쓰기').fill('겨울')
    await send.click()
    await expect(card.nth(2)).toContainText('응답함: 겨울')
  })

for (const width of [390, 820, 1440])
  test(`대기 중인 메시지를 고치고 뺀다(${width})`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/?mock=1&lang=ko&chat=queue')
    await openMember(page, width)
    const cards = page.locator('[data-queued]')
    await expect(cards).toHaveCount(3)
    const shot = async (name: string) => {
      if (process.env.PITTER_E2E_SHOTS)
        await page.screenshot({ path: `${process.env.PITTER_E2E_SHOTS}/${name}-${width}.png` })
    }
    await shot('queue')
    // 카드는 입력창 바로 위에 같은 폭으로 서고, 옆으로 넘치지 않는다.
    const box = async (sel: string) => (await page.locator(sel).first().boundingBox())!
    const [card, input] = [await box('[data-queued]'), await box('[data-composer]')]
    expect(card.y + card.height).toBeLessThan(input.y)
    expect([card.x, card.width]).toEqual([input.x, input.width])
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)

    const act = async (id: string, name: string) => {
      const c = page.locator(`[data-queued="${id}"]`)
      if (width === 390) {
        await c.getByRole('button', { name: '메시지 동작' }).click()
        expect((await c.getByRole('button', { name }).boundingBox())!.height).toBeGreaterThanOrEqual(44)
      }
      await shot('queue-menu')
      await c.getByRole('button', { name }).click()
      return c
    }
    const first = await act('m1', '고치기')
    await first.getByRole('textbox').fill('끝나면 화면 시험만 돌려 줘')
    // 카드가 커져도 대화는 바닥에 머문다.
    await expect(page.getByRole('log').locator('[data-item]').last()).toBeInViewport({ ratio: 1 })
    await shot('queue-edit')
    await first.getByRole('button', { name: '저장' }).click()
    await expect(first).toContainText('끝나면 화면 시험만 돌려 줘')
    await act('m2', '빼기')
    await expect(page.locator('[data-queued="m2"]')).toHaveCount(0)
    await expect(cards).toHaveCount(3)

    await page.locator('[data-composer] textarea').fill('하나 더')
    await expect(page.getByRole('button', { name: '보내기', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: /정지$/ })).toBeVisible()
    await shot('queue-typing')
  })

test('대기 메시지를 끌거나 화살표 키로 옮긴다', async ({ page }) => {
  await page.goto('/?mock=1&lang=ko&chat=queue')
  await openMember(page, 1440)
  const order = () =>
    page.locator('[data-queued]').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.queued))
  const grip = (id: string) => page.locator(`[data-queued="${id}"]`).getByRole('button', { name: '순서 바꾸기' })
  await grip('m1').dragTo(page.locator('[data-queued="m3"]'))
  await expect.poll(order).toEqual(['m2', 'm3', 'm1'])
  // 화면 순서는 응답보다 먼저 바뀐다. 다음 입력은 이동이 끝나고 받는다.
  await expect(grip('m3')).toBeEnabled()
  await grip('m3').focus()
  await page.keyboard.press('ArrowUp')
  await expect.poll(order).toEqual(['m3', 'm2', 'm1'])
  // 자리가 바뀌어도 포커스가 남아 이어서 옮길 수 있다.
  await expect(grip('m3')).toBeEnabled()
  await expect(grip('m3')).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect.poll(order).toEqual(['m2', 'm3', 'm1'])
})

test('작성창은 두 줄에서 시작해 글만큼 커지고 창의 40%에서 멈춘다', async ({ page }) => {
  await page.goto('/?mock=1&lang=ko&chat=work')
  await openMember(page, 1440)
  const box = page.locator('[data-composer] textarea')
  const height = () => box.evaluate((el) => (el as HTMLElement).offsetHeight)
  expect(await height()).toBe(42)
  // 빈 마지막 줄도 센다.
  await box.fill('하나\n둘\n셋\n')
  expect(await height()).toBe(84)
  await expect(page.getByRole('log').locator('[data-item]').last()).toBeInViewport({ ratio: 1 })
  await box.fill('줄\n'.repeat(80))
  expect(await height()).toBe(360)
  await box.press('Enter')
  await expect(box).toHaveValue('')
  expect(await height()).toBe(42)
})

test('채팅이 길어도 앱 화면이 밀리지 않는다', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 420 })
  await page.goto('/?mock=1&lang=ko&chat=work')
  await openMember(page, 1440)
  await expect(page.locator('[role="log"] .sr-only').first()).toBeAttached()
  expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBe(0)
})

test('멈춘 대기열을 이어 보낸다', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 })
  await page.goto('/?mock=1&lang=ko&chat=paused')
  await openMember(page, 390)
  const resume = page.getByRole('button', { name: '이어 보내기' })
  if (process.env.PITTER_E2E_SHOTS) await page.screenshot({ path: `${process.env.PITTER_E2E_SHOTS}/queue-paused.png` })
  await resume.click()
  await expect(resume).toHaveCount(0)
})

for (const width of [320, 360, 390])
  test(`좁은 폭에서도 입력창 단추가 눌리거나 넘치지 않는다(${width})`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 900 })
    await page.goto('/?mock=1&lang=ko&chat=queue')
    await openMember(page, 390)
    await page.setViewportSize({ width, height: 640 })
    const box = page.locator('[data-composer]')
    await box.locator('textarea').fill('하나 더')
    const outer = (await box.boundingBox())!
    for (const name of ['파일 · 이미지 첨부', '권한', '음성 입력', /정지$/, '보내기']) {
      const b = (await box.getByRole('button', { name, exact: true }).boundingBox())!
      expect(b.width).toBeGreaterThanOrEqual(36)
      expect(b.x + b.width).toBeLessThanOrEqual(outer.x + outer.width)
    }
    if (process.env.PITTER_E2E_SHOTS)
      await page.screenshot({ path: `${process.env.PITTER_E2E_SHOTS}/narrow-${width}.png` })
  })

test('붙인 그림을 채팅에서 보고 크게 연다', async ({ page }) => {
  await page.goto('/?mock=1&lang=ko&chat=images')
  await openMember(page, 1440)
  const open = page.getByRole('button', { name: 'design.png 크게 보기' })
  const box = (await open.boundingBox())!
  expect(box.height).toBe(200)
  // 지워진 그림과 그림이 아닌 파일은 이름으로 남는다.
  await expect(page.locator('[data-attached]')).toHaveText(['deleted.png', 'notes.pdf'])
  if (process.env.PITTER_E2E_SHOTS) await page.screenshot({ path: `${process.env.PITTER_E2E_SHOTS}/images.png` })
  await open.click()
  await expect(page.getByRole('dialog', { name: 'design.png' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('새 탭 메뉴에서 워크트리를 고르고 열린 채팅을 본다', async ({ page }) => {
  await page.goto('/?mock=1&lang=ko')
  await page.getByRole('button', { name: '새 탭', exact: true }).click()
  const menu = page.getByRole('menu')
  await menu.getByLabel('에이전트를 시작할 워크트리').selectOption({ index: 1 })
  await expect(menu.getByRole('menuitem', { name: /Claude Code/ })).toBeVisible()
  if (process.env.PITTER_E2E_SHOTS) await page.screenshot({ path: `${process.env.PITTER_E2E_SHOTS}/new-tab.png` })
  await menu.getByRole('menuitem', { name: /Claude Code/ }).click()
  await expect(page.locator('[data-composer]')).toBeVisible()
})

test('답변별 활동을 펼치고 변경 파일과 PR을 독립적으로 숨기고 복원한다', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?mock=1&lang=ko&chat=activity')
  await openMember(page, 1440)
  const card = page.locator('.turn-activity')
  await expect(card.getByText('변경 파일 1개')).toBeVisible()
  await expect(card.locator('summary')).toContainText('+1 −1')
  await card.locator('summary').click()
  await expect(card.locator('pre')).toContainText('+after')
  await expect(card.getByRole('link')).toHaveAttribute('href', 'https://github.com/example/krill/pull/42')
  await card.screenshot({ path: 'test-results/settings-ko-turnActivity.png' })
  await card.getByText('변경 파일 요약 숨기기').click()
  await expect(card.locator('summary')).toHaveCount(0)
  await card.getByText('PR 및 MR 요약 숨기기').click()
  await expect(card).toHaveCount(0)
  await page.getByRole('button', { name: '설정', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '설정' })
  await dialog.getByRole('button', { name: '채팅', exact: true }).click()
  await dialog.getByLabel('답변 아래에 변경 파일과 줄 수 표시').check()
  await dialog.getByLabel('새로 만든 GitHub PR과 GitLab MR 표시').check()
  await page.keyboard.press('Escape')
  await expect(card.locator('summary')).toBeVisible()
  await expect(card.getByRole('link')).toBeVisible()
})

test('일반 대화의 사본을 새 터미널 탭에서 연다', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/?mock=1&device=1&lang=ko&soloChat')
  await page.getByRole('button', { name: '스페이스' }).click()
  await page.getByRole('button', { name: /zsh · st/ }).click()
  await page.getByRole('button', { name: '새 탭' }).click()
  await page.getByRole('menuitem', { name: /Summarize the 0.3.1/ }).click()
  const fork = page.getByRole('button', { name: '터미널에서 사본 열기' })
  await expect(fork).toBeVisible()
  await page.screenshot({ path: 'test-results/settings-ko-terminalFork.png' })
  await fork.click()
  await expect(page.locator('[data-shortcut-keys]:visible')).toBeVisible()
  await expect(page.getByRole('tab')).toHaveCount(3)
})
