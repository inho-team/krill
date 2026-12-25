import { expect, test, type Page } from '@playwright/test'

/** 화면 폭에 맞는 길로 팀원의 채팅을 연다. */
async function openMember(page: Page, width: number) {
  if (width === 390) {
    await page.getByRole('button', { name: /Bots/ }).click()
    const member = page.locator('[data-member="m1"]')
    await expect(member).toHaveCount(1)
    await member.click()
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
  expect(await style('[data-composer]')).toEqual({ radius: '14px', padding: '6px' })
  expect(c.height).toBe(96)
  const box = (await page.locator('[data-composer] textarea').boundingBox())!
  expect([box.x - c.x, box.y - c.y, box.height]).toEqual([7, 7, 48])
  const attach = (await page.locator('[data-composer] button').first().boundingBox())!
  expect([attach.x - c.x, attach.y - c.y, attach.width, attach.height]).toEqual([7, 57, 32, 32])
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
    const next = card.nth(2).getByRole('button', { name: '다음', exact: true })
    await expect(next).toBeDisabled()
    await card.nth(2).getByText('화면 시험').click()
    await next.click()
    const send = card.nth(2).getByRole('button', { name: '답 보내기' })
    await expect(send).toBeDisabled()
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
    // 데스크톱 목록은 작성창보다 양옆으로 6px씩 들어가고, 폰은 작성창과 폭이 같다.
    const box = async (sel: string) => (await page.locator(sel).first().boundingBox())!
    const [card, input] = [await box('[data-queued]'), await box('[data-composer]')]
    expect(card.y + card.height).toBeLessThan(input.y)
    const inset = width === 390 ? 0 : 6
    expect([card.x, card.width]).toEqual([input.x + inset, input.width - 2 * inset])
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)

    const act = async (id: string, name: string) => {
      const c = page.locator(`[data-queued="${id}"]`)
      if (width !== 390) await c.hover()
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
  const last = page.locator('[data-queued="m3"]')
  // WebKit은 대상 행에 진입한 뒤 그 안에서 한 번 더 움직여야 drop을 보낸다.
  await grip('m1').hover()
  const box = (await last.boundingBox())!
  await page.mouse.down()
  const y = box.y + box.height - 10
  await page.mouse.move(box.x + 50, y, { steps: 8 })
  await page.mouse.move(box.x + 51, y)
  await page.mouse.move(box.x + 52, y)
  await page.mouse.up()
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

test('작성창은 두 줄에서 시작해 채팅 칸의 높이와 첨부 유무에 맞춰 커진다', async ({ page }) => {
  await page.goto('/?mock=1&lang=ko&chat=work')
  await openMember(page, 1440)
  const box = page.locator('[data-composer] textarea')
  const height = () => box.evaluate((el) => (el as HTMLElement).offsetHeight)
  expect(await height()).toBe(48)
  expect(await page.locator('[data-composer]').evaluate((el) => el.getBoundingClientRect().height)).toBe(96)
  // 빈 마지막 줄도 센다.
  await box.fill('하나\n둘\n셋\n')
  expect(await height()).toBe(88)
  await expect(page.getByRole('log').locator('[data-item]').last()).toBeInViewport({ ratio: 1 })
  await box.fill('줄\n'.repeat(80))
  const pane = page.locator('[data-agent-pane]').first()
  const chromeHeight = await pane.evaluate((el) => innerHeight - el.clientHeight)
  const resize = async (h: number) => {
    await page.setViewportSize({ width: 1440, height: chromeHeight + h })
    await expect(pane).toHaveCSS('height', h + 'px')
  }
  await resize(800)
  expect(await height()).toBe(300)
  await resize(400)
  expect(await height()).toBe(140)
  await page
    .locator('[data-attach-input]')
    .setInputFiles({ name: 'notes.pdf', mimeType: 'application/pdf', buffer: Buffer.from('sample') })
  await expect(box).toHaveCSS('height', '70px')
  await expect(page.locator('.transcript-viewport')).toHaveCSS('height', '188px')
  await resize(320)
  expect(await height()).toBe(48)
  await page.locator('.draft-remove').click()
  await expect(box).toHaveCSS('height', '92px')
  await resize(800)
  await expect(box).toHaveValue('줄\n'.repeat(80))
  await box.press('Enter')
  await expect(box).toHaveValue('')
  expect(await height()).toBe(48)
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
    for (const name of ['파일 · 이미지 첨부', /^권한/, '음성 입력', /정지$/, '보내기']) {
      const b = (await box.getByRole('button', { name, exact: true }).boundingBox())!
      expect(b.width).toBeGreaterThanOrEqual(36)
      expect(b.x + b.width).toBeLessThanOrEqual(outer.x + outer.width)
    }
    if (process.env.PITTER_E2E_SHOTS)
      await page.screenshot({ path: `${process.env.PITTER_E2E_SHOTS}/narrow-${width}.png` })
  })

test('최신 메시지로 돌아갈 때 입력 중인 글과 포커스를 유지한다', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 540 })
  await page.goto('/?mock=1&lang=en&chat=markdown')
  await openMember(page, 1440)
  const input = page.locator('[data-composer] textarea')
  await input.fill('아직 쓰는 중')
  const scroll = page.getByRole('log').locator('..')
  await expect.poll(() => scroll.evaluate((el) => el.scrollTop)).toBeGreaterThan(48)
  await scroll.evaluate((el) => (el.scrollTop = 0))
  const jump = page.getByRole('button', { name: 'Jump to latest' })
  await expect(jump).toBeVisible()
  await jump.click()
  await expect(input).toBeFocused()
  await expect(input).toHaveValue('아직 쓰는 중')
  await expect(jump).toHaveCount(0)
  expect(await scroll.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop)).toBeLessThanOrEqual(1)
})

test('질문 눈금에서 휠을 돌리면 같은 자리에 인접한 질문이 표시된다', async ({ page }) => {
  await page.goto('/?mock=1&lang=en&chat=rail')
  await openMember(page, 1440)
  const rail = page.locator('.message-rail')
  const last = rail.locator('[data-tick="39"]')
  await last.hover()
  await expect(rail.locator('.rail-before')).toHaveText('39')
  const position = await last.boundingBox()
  await last.dispatchEvent('wheel', { deltaMode: 1, deltaY: -3 })
  const lit = rail.locator('[data-lit=true]')
  await expect(lit).toHaveAttribute('data-tick', '38')
  expect(await lit.boundingBox()).toEqual(position)
  await expect(rail.locator('.rail-after')).toHaveText('1')
  await lit.dispatchEvent('wheel', { deltaMode: 2, deltaY: -1 })
  await expect(lit).toHaveAttribute('data-tick', '18')
  await lit.dispatchEvent('wheel', { deltaY: 1 })
  await expect(lit).toHaveAttribute('data-tick', '19')
  await lit.click()
  await expect(page.locator('[data-prompt-id="u19"]')).toBeInViewport()
})

test('눈금에서 키보드로 처음과 끝을 오가고 검색을 닫으면 포커스가 돌아온다', async ({ page }) => {
  await page.goto('/?mock=1&lang=en&chat=rail')
  await openMember(page, 1440)
  const last = page.locator('[data-tick="39"]')
  await last.focus()
  await page.locator('[data-tick="0"]').hover()
  await expect(last).toBeFocused()
  await expect(page.locator('[data-tick="0"]')).toHaveAttribute('data-lit', 'true')
  await page.keyboard.press('Home')
  await expect(page.locator('[data-tick="0"]')).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(page.locator('[data-tick="1"]')).toBeFocused()
  await page.keyboard.press('End')
  await expect(last).toBeFocused()
  await page.keyboard.press('Alt+ArrowDown')
  const input = page.getByRole('combobox', { name: 'Filter your messages' })
  await input.fill('Question 12')
  await input.press('Escape')
  await expect(input).toHaveValue('')
  await expect(input).toBeFocused()
  await input.press('Escape')
  await expect(last).toBeFocused()
  await expect(page.locator('.rail-preview')).toHaveCount(0)
})

test('긴 대화에서 내 메시지를 검색하고 해당 질문으로 이동한다', async ({ page }) => {
  await page.goto('/?mock=1&lang=en&chat=rail')
  await openMember(page, 1440)
  const rail = page.getByRole('group', { name: 'Your messages' })
  await expect(rail.locator('[data-tick]')).toHaveCount(20)
  const last = rail.locator('[data-tick="39"]')
  await last.hover()
  await expect(page.locator('.rail-preview')).toContainText('Answer 40')
  await page.getByRole('button', { name: 'Search your messages' }).click()
  const input = page.getByRole('combobox', { name: 'Filter your messages' })
  await input.fill('Question 12')
  await input.press('Enter')
  await expect(page.locator('[data-prompt-id="u11"]')).toBeInViewport()
  await expect(rail.locator('[aria-current=true]')).toHaveAttribute('data-tick', '11')
  await expect(page.getByRole('button', { name: 'Jump to latest' })).toBeVisible()
  const view = page.locator('.transcript-viewport')
  await view.evaluate((el) => {
    el.style.width = '511px'
  })
  await expect(rail).toHaveCount(0)
  await view.evaluate((el) => {
    el.style.width = '512px'
  })
  await expect(rail).toBeVisible()
})

test('사용자 메시지의 간격을 유지하고 원문을 복사한다', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (text: string) => {
          document.body.dataset.copied = text
        },
      },
    })
  })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?mock=1&lang=en&chat=rail')
  await openMember(page, 1440)
  const row = page.locator('[data-item=user]').last()
  await row.hover()
  expect((await row.boundingBox())!.height).toBe(70)
  expect((await row.locator('div').first().boundingBox())!.height).toBe(42)
  await row.getByRole('button', { name: 'Copy message' }).click()
  await expect(page.locator('body')).toHaveAttribute('data-copied', 'Question 40')
  await expect(row.getByRole('button', { name: 'Copied' })).toBeVisible()
})

test('1,000턴에서 앞선 행이 늦게 커져도 읽던 질문이 1px 이내에 머문다', async ({ page }) => {
  await page.goto('/?mock=1&lang=en&chat=history')
  await openMember(page, 1440)
  const row = page.locator('[data-prompt-id="u720"]')
  const mounted = page.locator('[data-virtual-rows] > [data-index]')
  await expect(page.locator('[data-prompt-id="u999"]')).toBeInViewport()
  await expect(row).toHaveCount(0)
  expect(await mounted.count()).toBeLessThan(60)
  await page.evaluate(() => document.fonts.ready)
  await page.locator('[data-tick="999"]').hover()
  await page.getByRole('button', { name: 'Search your messages' }).click()
  const search = page.getByRole('combobox', { name: 'Filter your messages' })
  await search.fill('Question 721')
  await search.press('Enter')
  await expect(row).toBeInViewport()
  await expect(page.locator('[data-tick="720"]')).toHaveAttribute('aria-current', 'true')
  await expect(page.getByRole('button', { name: 'Jump to latest' })).toBeVisible()
  const before = (await row.boundingBox())!.y
  await page.locator('[data-prompt-id="u718"]').evaluate(async (el) => {
    el.style.paddingTop = '315px'
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  })
  expect(Math.abs((await row.boundingBox())!.y - before)).toBeLessThanOrEqual(1)
  await page.getByRole('button', { name: 'Jump to latest' }).click()
  await expect(page.locator('[data-prompt-id="u999"]')).toBeInViewport()
  await expect(row).toHaveCount(0)
  expect(await mounted.count()).toBeLessThan(60)
})

test('이전 대화를 이어 붙이고 같은 질문의 위치와 최신 답변을 유지한다', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'IntersectionObserver', { value: undefined })
  })
  await page.goto('/?mock=1&lang=en&chat=paged')
  await openMember(page, 1440)
  const view = page.getByRole('log').locator('..')
  const first = page.locator('[data-prompt-id=u900]')
  await expect(page.locator('[data-prompt-id=u999]')).toBeInViewport()
  await view.evaluate((el) => el.scrollTo(0, 0))
  await expect(first).toBeInViewport()
  const y = (await first.boundingBox())!.y
  const load = page.getByRole('button', { name: 'Load earlier messages' })
  await load.click()
  await expect(page.locator('[data-tick="199"]')).toHaveCount(1)
  await expect(first).toBeInViewport()
  await expect.poll(async () => Math.abs((await first.boundingBox())!.y - y)).toBeLessThanOrEqual(1)
  await view.evaluate((el) => el.scrollTo(0, 0))
  await expect(page.locator('[data-prompt-id=u800]')).toBeInViewport()
  await page.getByRole('button', { name: 'Jump to latest' }).click()
  await expect(page.locator('[data-prompt-id=u999]')).toBeInViewport()
})

test('짧은 페이지가 이어지면 창을 채울 때까지 이전 기록을 읽는다', async ({ page }) => {
  await page.goto('/?mock=1&lang=en&chat=shortPages')
  await openMember(page, 1440)
  await expect(page.locator('[data-prompt-id=u0]')).toBeInViewport()
  await expect(page.locator('[data-prompt-id=u3]')).toBeInViewport()
  await expect(page.locator('.history-load')).toHaveCount(0)
})

test('목록 위에서 600px 안으로 들어오면 이전 대화를 한 번만 불러온다', async ({ page }) => {
  await page.goto('/?mock=1&lang=en&chat=paged')
  await openMember(page, 1440)
  await expect(page.locator('[data-prompt-id=u999]')).toBeInViewport()
  const view = page.getByRole('log').locator('..')
  await view.evaluate((el) => el.scrollTo(0, 900))
  await expect(page.locator('[data-prompt-id=u906]')).toBeInViewport()
  await expect(page.locator('[data-tick="99"]')).toHaveCount(1)
  await view.evaluate((el) => el.scrollTo(0, 500))
  await expect(page.locator('[data-tick="199"]')).toHaveCount(1)
  await expect(page.locator('[data-prompt-id=u903]')).toBeInViewport()
  await expect.poll(() => view.evaluate((el) => el.scrollTop)).toBe(500 + 100 * (70 + 16 + 50 + 16))
})

test('중단과 실패를 구분하고 요청할 때만 잘린 도구 출력을 다시 읽는다', async ({ page }) => {
  await page.goto('/?mock=1&lang=en&chat=outputs')
  await openMember(page, 1440)
  const run = page.locator('[data-item=tool-run]')
  await expect(run).toContainText('1 interrupted')
  await expect(run).toContainText('1 failed')
  await run.getByRole('button').click()
  await expect(run.locator('[data-item=tool][data-state=interrupted]')).toHaveCount(1)
  await run.getByRole('button', { name: /report.txt/ }).click()
  await expect(run.locator('[data-tool-output]')).toHaveText('Ready…')
  await run.getByRole('button', { name: 'Show full output' }).click()
  await expect(run.locator('[data-tool-output]')).toHaveText(/^Ready[a]+END$/)
  await expect(run.getByRole('button', { name: 'Show full output' })).toHaveCount(0)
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

test('작성창에서 명령과 스킬을 찾아 전송 없이 초안에 넣는다', async ({ page }) => {
  await page.goto('/?mock=1&lang=en&chat=work')
  await openMember(page, 1440)
  const box = page.locator('[data-composer] textarea')
  const list = page.getByRole('listbox', { name: 'Commands and skills' })
  await box.fill('/')
  await expect(list.getByRole('option')).toHaveCount(4)
  await box.press('ArrowDown')
  await box.press('Enter')
  await expect(box).toHaveValue('/review ')
  await expect(list).toHaveCount(0)
  await box.fill('/검토')
  await expect(list.getByRole('option')).toHaveCount(1)
  await box.press('Tab')
  await expect(box).toHaveValue('/review-ui ')
  await box.fill('Please /rev')
  await list.getByRole('option').click()
  await expect(box).toHaveValue('Please /review-ui ')
  await expect(box).toBeFocused()
  await box.fill('/issue')
  await expect(list.getByRole('option')).toBeDisabled()
  await box.press('Enter')
  await expect(box).toHaveValue('/issue')
  await box.press('Escape')
  await expect(list).toHaveCount(0)
  await box.fill('/compact')
  await expect(list).toBeVisible()
  await box.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
  await expect(box).toHaveValue('/compact')
})

test('추천은 빈 작성창에서만 보이고 Tab으로 넣어도 전송하지 않는다', async ({ page }) => {
  await page.goto('/?mock=1&lang=en&chat=suggestion')
  await openMember(page, 1440)
  const box = page.locator('[data-composer] textarea')
  const accept = page.getByRole('button', { name: 'Accept suggestion' })
  await expect(accept).toBeVisible()
  await expect(box).toHaveAttribute('placeholder', 'Review the changes')
  await expect(box).toHaveValue('')
  await box.press('Enter')
  await expect(box).toHaveValue('')
  await box.fill('draft')
  await expect(accept).toHaveCount(0)
  await box.fill('')
  await box.press('Tab')
  await expect(box).toHaveValue('Review the changes')
  await expect(box).toBeFocused()
  await expect(page.locator('[data-item=user]')).toHaveCount(1)
  await box.fill('')
  await expect(accept).toHaveCount(0)
})
test('설정에서 다음 메시지 추천을 끄고 켤 수 있다', async ({ page }) => {
  await page.goto('/?mock=1&lang=en&chat=suggestion')
  await openMember(page, 1440)
  const accept = page.getByRole('button', { name: 'Accept suggestion' })
  await expect(accept).toBeVisible()
  for (const on of [false, true]) {
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Settings' })
    await dialog.getByRole('checkbox', { name: 'Suggest next messages' }).setChecked(on)
    await dialog.getByRole('button', { name: 'Close' }).click()
    await expect(accept).toHaveCount(on ? 1 : 0)
  }
  await accept.click()
  await expect(page.locator('[data-composer] textarea')).toHaveValue('Review the changes')
})
test('작업 시작 시간을 기준으로 경과 시간을 갱신한다', async ({ page }) => {
  await page.goto('/?mock=1&lang=en&chat=elapsed')
  await openMember(page, 1440)
  const activity = page.locator('.turn-activity')
  await expect(activity).toHaveText(/Waiting for (Codex|Claude)…/)
  await expect(activity).toHaveCSS('min-height', '24px')
  await expect(activity.locator('span > svg')).toBeVisible()
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(activity.locator('span > svg')).toBeHidden()
  await expect(activity.locator(':scope > svg')).toBeVisible()
  const clock = page.getByRole('timer')
  await expect(clock).toHaveText(/Working for 1m \d+s/)
  const first = await clock.innerText()
  await expect(clock).not.toHaveText(first)
})
test('다시 들어오면 읽던 곳 뒤의 새 메시지를 표시하고 작성하면 지운다', async ({ page }) => {
  await page.goto('/?mock=1&lang=en&chat=elapsed')
  await openMember(page, 1440)
  await expect(page.getByRole('timer')).toBeVisible()
  await page.goto('/?mock=1&lang=en&chat=rail')
  await openMember(page, 1440)
  const line = page.getByRole('separator', { name: 'New', exact: true })
  await expect(line).toHaveCount(1)
  await expect(line.locator('..')).toContainText('Answer 2')
  await page.locator('[data-composer] textarea').fill('new draft')
  await expect(line).toHaveCount(0)
})

test('대기열을 접고 긴 메시지를 펼쳐도 편집과 전송은 실행되지 않는다', async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 900 })
  await page.goto('/?mock=1&lang=en&chat=queue')
  await openMember(page, 820)
  const row = page.locator('[data-queued=m2]')
  const toggle = page.locator('.queue-fold')
  await toggle.click()
  await expect(row).toBeHidden()
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await toggle.click()
  await expect(row).toBeVisible()
  await page.locator('[data-queue]').evaluate((el) => {
    el.style.width = '410px'
  })
  const height = (await row.boundingBox())!.height
  await row.getByRole('button', { name: 'Show full message' }).click()
  await expect.poll(async () => (await row.boundingBox())!.height).toBeGreaterThan(height)
  await row.getByRole('button', { name: 'Collapse message' }).click()
  await expect.poll(async () => (await row.boundingBox())!.height).toBe(height)
  await expect(row.getByRole('textbox')).toHaveCount(0)
  await expect(page.locator('[data-queued]')).toHaveCount(3)
})

test('파일 멘션으로 현재 워크트리의 경로만 초안에 넣는다', async ({ page }) => {
  await page.goto('/?mock=1&lang=en&chat=work')
  await openMember(page, 1440)
  const box = page.locator('[data-composer] textarea')
  const list = page.getByRole('listbox', { name: 'Teams, agents and files' })
  await box.fill('@')
  await list.getByRole('option', { name: 'docs/' }).click()
  await expect(box).toHaveValue('@docs/ ')
  await box.fill('확인@mac-mini')
  await expect(list.getByRole('option')).toHaveCount(1)
  await box.press('Enter')
  await expect(box).toHaveValue('확인 @docs/install/mac-mini.md ')
  await expect(list).toHaveCount(0)
  await box.fill('name@example.org')
  await expect(list).toHaveCount(0)
})

for (const width of [1600, 820, 390]) {
  test('승인 카드와 첨부 미리보기를 작성창에서 조작한다 ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/?mock=1&lang=en&chat=approval')
    await openMember(page, width)
    const card = page.locator('[data-item="approval"]')
    const composer = page.locator('[data-composer]')
    await expect(card).toBeVisible()
    const before = (await card.boundingBox())!
    const c = (await composer.boundingBox())!
    expect(Math.abs(before.width - c.width)).toBeLessThanOrEqual(1)
    expect(Math.abs(before.x - c.x)).toBeLessThanOrEqual(1)
    expect(before.y + before.height).toBeLessThan(c.y)
    const allow = card.getByRole('button', { name: 'Allow', exact: true })
    expect((await allow.boundingBox())!.height).toBe(width === 390 ? 44 : 24)
    if (width === 1600) expect(before.height).toBe(108)
    await card.getByRole('button', { name: 'Collapse approval' }).click()
    await expect(allow).toHaveCount(0)
    await card.getByRole('button', { name: 'Expand approval' }).click()
    await expect(allow).toBeVisible()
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
    await expect(image).toBeVisible()
    expect(await image.boundingBox()).toMatchObject({ width: 56, height: 56 })
    expect(await composer.locator('.draft-file').boundingBox()).toMatchObject({ width: 160, height: 56 })
    await image.click()
    await expect(page.getByRole('dialog', { name: 'sample.png' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(image).toBeFocused()
    await composer.getByRole('button', { name: 'Remove sample.png' }).click()
    await expect(image).toHaveCount(0)
    await expect(composer.getByText('notes.pdf')).toBeVisible()
    await card.getByRole('button', { name: 'Deny' }).click()
    await expect(page.locator('.approval-dock')).toHaveCount(0)
    await expect(card).toContainText('Answered: Deny')
    await expect(allow).toHaveCount(0)
  })
}

for (const width of [1440, 390]) {
  test('그림의 핀과 사각형을 번호가 붙은 PNG와 메모로 초안에 추가한다 ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 })
    await page.goto('/?mock=1&lang=en&chat=images')
    await openMember(page, width)
    const composer = page.locator('[data-composer]')
    const draft = composer.locator('textarea')
    await draft.fill('Review')
    await page.getByRole('button', { name: 'Open design.png' }).click()
    const viewer = page.getByRole('dialog')
    await viewer.getByRole('button', { name: 'Annotate' }).click()
    const picture = viewer.locator('.media-image')
    await picture.click({ position: { x: 50, y: 40 } })
    const editor = viewer.locator('textarea')
    await editor.fill('첫째')
    await editor.press('Enter')
    const box = (await picture.boundingBox())!
    await page.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.3)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width * 0.8, box.y + box.height * 0.7, { steps: 5 })
    await page.mouse.up()
    await editor.fill('second')
    await editor.press('Enter')
    await expect(viewer.locator('[data-kind=box]')).toHaveCount(1)
    await viewer.getByRole('button', { name: 'Done', exact: true }).click()
    await expect(viewer).toHaveCount(0)
    await expect(draft).toHaveValue(
      'Review\n\nNotes on design.png (numbered marks in the attached image):\n1. 첫째\n2. second',
    )
    const copy = composer.getByRole('button', { name: 'Open design-notes.png' })
    await expect(copy).toBeVisible()
    expect(
      await copy.locator('img').evaluate((img: HTMLImageElement) => {
        const canvas = document.createElement('canvas')
        canvas.width = img.naturalWidth
        canvas.height = img.naturalHeight
        const ctx = canvas.getContext('2d')!
        ctx.drawImage(img, 0, 0)
        const pixel = ctx.getImageData(256, 180, 1, 1).data
        return [canvas.width, canvas.height, ...pixel]
      }),
    ).toEqual([640, 400, 47, 91, 211, 255])
    await copy.click()
    await viewer.getByRole('button', { name: 'Annotate' }).click()
    await picture.click({ position: { x: 75, y: 60 } })
    await editor.fill('third')
    await editor.press('Enter')
    await expect(viewer.locator('[data-mark]')).toHaveText('3')
    await viewer.getByRole('button', { name: 'Done', exact: true }).click()
    await expect(composer.locator('.draft-thumbnail')).toHaveCount(2)
    await expect(composer.getByRole('button', { name: 'Open design-notes-2.png' })).toBeVisible()
    await expect(draft).toHaveValue(/3\. third$/)
  })
}

test('메모를 키보드로 편집하고 실행을 취소하며 저장하지 않은 글을 보호한다', async ({ page }) => {
  await page.goto('/?mock=1&lang=en&chat=images')
  await openMember(page, 1440)
  await page.getByRole('button', { name: 'Open design.png' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('button', { name: 'Annotate' })).toBeEnabled()
  await page.keyboard.press('c')
  await page.keyboard.press('Enter')
  const edit = dialog.locator('textarea')
  await edit.fill('수정 중')
  await page.keyboard.press('Escape')
  await expect(dialog.getByRole('alert')).toBeVisible()
  await expect(edit).toHaveValue('수정 중')
  await edit.press('Enter')
  const marks = dialog.locator('[data-mark]')
  await expect(marks).toHaveCount(1)
  await page.keyboard.press('Control+z')
  await expect(marks).toHaveCount(0)
  await page.keyboard.press('Control+Shift+z')
  await expect(marks).toHaveCount(1)
  await dialog.getByRole('button', { name: '수정 중' }).click()
  await edit.fill('수정 완료')
  await edit.press('Enter')
  await expect(dialog.getByText('수정 완료')).toBeVisible()
  await dialog.getByRole('button', { name: 'Remove note 1' }).click()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(page.locator('[data-composer] textarea')).toHaveValue('')
  await expect(page.locator('.draft-thumbnail')).toHaveCount(0)
})

test('Orca와 같은 간격으로 도구 묶음을 배치하고 초안을 유지한 채 답장을 취소한다', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 960 })
  await page.goto('/?mock=1&lang=en&chat=compare')
  await openMember(page, 1600)
  const pane = page.locator('[data-agent-pane]').first()
  const run = pane.getByRole('button', { name: 'Read 1 file and searched 1 time' })
  await expect(run).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  const rows = pane.locator('[data-message-id], [data-item="tool-run"]')
  const positions = await rows.evaluateAll((nodes) =>
    nodes.map(
      (n) => n.getBoundingClientRect().top - nodes[0]!.closest('[data-agent-pane]')!.getBoundingClientRect().top,
    ),
  )
  expect(positions).toHaveLength(6)
  ;[40, 126, 154, 195.125, 314.125, 400.125].forEach((y, i) => expect(Math.abs(positions[i]! - y)).toBeLessThan(1))
  await expect(rows.nth(1).locator('.message-actions')).toHaveCount(0)
  await expect(rows.last().locator('time')).toHaveAttribute('datetime', '2026-12-04T15:17:00.000Z')
  const card = pane.locator('[data-composer]')
  const perm = card.getByRole('button', { name: 'Permissions Always ask' })
  const model = card.getByRole('button', { name: 'Model Opus 5.5 Medium' })
  await expect(perm.locator('svg.lucide-hand')).toHaveCount(1)
  await expect(perm).toHaveText('')
  await expect(perm).toHaveAttribute('title', 'Permissions Always ask')
  await expect(model).toHaveText('Opus 5.5Med')
  const c = (await card.boundingBox())!
  const p = (await perm.boundingBox())!
  const m = (await model.boundingBox())!
  expect([p.x - c.x, p.y - c.y, p.width, p.height]).toEqual([41, 59, 28, 28])
  expect([m.y - c.y, m.height, c.x + c.width - m.x - m.width]).toEqual([61, 24, 89])
  await run.click()
  await expect(pane.getByText('src/parser/tokens.ts')).toBeVisible()
  await run.click()
  const box = pane.locator('textarea').first()
  await box.fill('Keep this draft')
  await rows.last().getByRole('button', { name: 'Reply', exact: true }).click()
  await expect(box).toBeFocused()
  await expect(pane.getByRole('button', { name: 'Show the original message' })).toContainText('한글을 조합')
  await pane.getByRole('button', { name: 'Cancel reply' }).click()
  await expect(box).toHaveValue('Keep this draft')
  await expect(pane.locator('.chat-reply')).toHaveCount(0)
})

test('첫 메시지를 보내기 전에도 Claude 플러그인 스킬을 선택한다', async ({ page }) => {
  await page.goto('/?mock=1&lang=ko')
  await page.getByRole('button', { name: '새 탭', exact: true }).click()
  const menu = page.getByRole('menu')
  await menu.getByLabel('에이전트를 시작할 워크트리').selectOption({ index: 1 })
  await menu.getByRole('menuitem', { name: /Claude Code/ }).click()
  const box = page.locator('[data-composer] textarea')
  await box.fill('/review')
  await page.getByRole('option', { name: /studio:review-ui/ }).click()
  await expect(box).toHaveValue('/studio:review-ui ')
  await expect(page.locator('[data-item=user]')).toHaveCount(0)
})

test('질문 검색은 열었던 위치에서 시작하며 일치한 낱말과 전체 대화의 순서를 표시한다', async ({ page }) => {
  await page.goto('/?mock=1&lang=en&chat=rail')
  await openMember(page, 1440)
  await page.locator('[data-tick]').nth(10).hover()
  await page.getByRole('button', { name: 'Search your messages' }).click()
  const panel = page.getByRole('dialog', { name: 'Your messages' })
  const input = panel.getByRole('combobox')
  const selected = panel.getByRole('option', { selected: true })
  const prev = panel.getByRole('button', { name: 'Previous match' })
  const next = panel.getByRole('button', { name: 'Next match' })
  await expect(panel.getByRole('option')).toHaveCount(13)
  const top = (await input.boundingBox())!.y
  await input.fill('QUESTION 2')
  await expect(panel.getByRole('status')).toContainText('11 of 40')
  await expect(selected.locator('mark')).toHaveText('Question 2')
  await expect(selected.locator('small')).toHaveText('22/40')
  await prev.click()
  await expect(selected.locator('small')).toHaveText('21/40')
  await next.click()
  await expect(input).toBeFocused()
  await expect(input).toHaveAttribute('aria-activedescendant', (await selected.getAttribute('id'))!)
  await input.fill('xyz')
  await expect(panel).toContainText('No messages match')
  await expect(prev).toBeDisabled()
  await expect(next).toBeDisabled()
  await expect(input).not.toHaveAttribute('aria-activedescendant')
  expect((await input.boundingBox())!.y).toBeCloseTo(top, 0)
  await input.fill('Question 12')
  await expect(selected.locator('small')).toHaveText('12/40')
  await panel.getByRole('button', { name: 'Close' }).click()
  await expect(page.locator('[data-tick="21"]')).toBeFocused()
  await expect(panel).toHaveCount(0)
})

test('여러 승인 요청에서 긴 명령만 펼치고 거절해도 다른 요청과 초안을 유지한다', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 })
  await page.goto('/?mock=1&lang=en&chat=approval-stack')
  await openMember(page, 1600)
  const dock = page.locator('.approval-dock')
  const first = dock.getByRole('group', { name: 'Allow report?' })
  const second = dock.getByRole('group', { name: 'Allow Bash?' })
  const draft = page.locator('[data-composer] textarea')
  await draft.fill('waiting')
  await expect(first).toContainText('Generate the report')
  await expect(first).toContainText('Reason: Outside workspace')
  await expect(first).toContainText('Needs access to: /example/out')
  const toggle = first.getByRole('button', { name: 'Details' })
  await expect(first.locator('pre')).toHaveCSS('height', '48px')
  await toggle.click()
  await expect(first.locator('pre')).toHaveCSS('height', '80px')
  await expect(first.locator('pre')).toContainText('cat report.txt')
  await second.getByRole('button', { name: 'Collapse approval' }).click()
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await toggle.click()
  await expect(first.locator('pre')).toHaveCSS('height', '48px')
  await first.getByRole('button', { name: 'Deny' }).click()
  await expect(first).toHaveCount(0)
  await second.getByRole('button', { name: 'Expand approval' }).click()
  await expect(second.getByRole('button', { name: 'Allow', exact: true })).toBeEnabled()
  await expect(draft).toHaveValue('waiting')
})

test('질문이 오면 대기열부터 접고 직접 연 대기열과 작성 중인 두 답을 보존한다', async ({ page }) => {
  await page.goto('/?mock=1&lang=en&chat=question-queue')
  await openMember(page, 1440)
  const pane = page.locator('[data-agent-pane]').first()
  const dock = pane.locator('.chat-dock')
  const card = dock.locator('.question-surface')
  const draft = dock.locator('[data-composer] textarea')
  const fold = dock.locator('.queue-fold')
  const text = '계속 쓰는 글\n'.repeat(40)
  await expect(card).toContainText('무엇을 확인할까요?')
  await expect(fold).toHaveAttribute('aria-expanded', 'true')
  await draft.fill(text)
  await page.setViewportSize({ width: 1440, height: 570 })
  await expect(fold).toHaveAttribute('aria-expanded', 'false')
  await expect(draft).toHaveCSS('height', '68px')
  await expect(page.getByRole('log').locator('[data-item="question"]')).toHaveCount(0)
  await card.getByText('화면 시험', { exact: true }).click()
  await card.getByRole('button', { name: 'Next', exact: true }).click()
  await card.getByLabel('Type your own').fill('서울2')
  await card.getByLabel('Type your own').press('Escape')
  await card.getByRole('button', { name: 'Expand question' }).click()
  await expect(card.getByLabel('Type your own')).toHaveValue('서울2')
  await card.getByRole('button', { name: 'Previous question' }).click()
  await expect(card.getByRole('checkbox', { name: /화면 시험/ })).toBeChecked()
  await page.setViewportSize({ width: 1440, height: 1240 })
  await expect(fold).toHaveAttribute('aria-expanded', 'true')
  await page.setViewportSize({ width: 1440, height: 570 })
  await expect(fold).toHaveAttribute('aria-expanded', 'false')
  await fold.click()
  await expect(dock.locator('[data-queued]').first()).toBeVisible()
  await card.getByRole('button', { name: 'Next question' }).click()
  await expect(card.getByLabel('Type your own')).toHaveValue('서울2')
  await expect(fold).toHaveAttribute('aria-expanded', 'true')
  await card.getByRole('button', { name: 'Send answer' }).click()
  await expect(card).toHaveCount(0)
  await expect(page.getByRole('log')).toContainText('Answered: 서울2')
  await expect(draft).toHaveValue(text)
})

test('숫자 키는 질문 안에서만 선택하며 글을 쓰는 중에는 입력으로 남는다', async ({ page }) => {
  await page.goto('/?mock=1&lang=en&chat=question-fit')
  await openMember(page, 1440)
  const card = page.locator('.question-surface')
  await expect(card).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  expect((await card.boundingBox())!.height).toBeCloseTo(279.1875, 0)
  const remote = card.getByRole('checkbox', { name: /Remote/ })
  await card.getByRole('button', { name: 'Collapse question' }).press('2')
  await expect(remote).toBeChecked()
  await card.getByRole('textbox').pressSequentially('12')
  await expect(card.getByRole('textbox')).toHaveValue('12')
  await expect(remote).toBeChecked()
  await expect(card.getByRole('checkbox', { name: /Local/ })).not.toBeChecked()
})

for (const width of [1440, 390]) {
  test('여러 메시지의 그림을 순서대로 넘기고 선택한 그림에만 메모를 붙인다 ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 })
    await page.goto('/?mock=1&lang=en&chat=gallery')
    await openMember(page, width)
    const open = page.getByRole('button', { name: 'Open design.png' })
    const thumbnails = page.locator('[data-sent-image] img')
    await expect(thumbnails).toHaveCount(2)
    await thumbnails.evaluateAll((imgs) => Promise.all(imgs.map((img) => (img as HTMLImageElement).decode())))
    await open.click()
    const viewer = page.getByRole('dialog')
    const previous = viewer.getByRole('button', { name: 'Previous image' })
    const next = viewer.getByRole('button', { name: 'Next image' })
    const count = viewer.locator('.media-count')
    await expect(previous).toBeDisabled()
    await expect(count).toHaveText('1 / 2')
    await expect(viewer.locator('.media-tools')).toBeInViewport({ ratio: 0.99 })
    await page.keyboard.press('ArrowLeft')
    await expect(viewer).toHaveAccessibleName('design.png')
    await page.keyboard.press('ArrowRight')
    await expect(viewer).toHaveAccessibleName('second.png')
    await expect(count).toHaveText('2 / 2')
    await expect(next).toBeDisabled()
    await previous.click()
    const zoom = viewer.getByRole('button', { name: 'Change zoom' })
    await zoom.click()
    await page.keyboard.press('ArrowRight')
    await expect(viewer).toHaveAccessibleName('design.png')
    await next.click()
    await expect(zoom).toHaveText('Fit')
    await viewer.getByRole('button', { name: 'Annotate' }).click()
    await viewer.locator('.media-stage').focus()
    await page.keyboard.press('Enter')
    const editor = viewer.locator('textarea')
    await editor.fill('두 번째')
    await editor.press('ArrowLeft')
    await expect(previous).toBeDisabled()
    await editor.press('Enter')
    await expect(previous).toBeDisabled()
    await page.keyboard.press('ArrowLeft')
    await expect(viewer).toHaveAccessibleName('second.png')
    const mark = viewer.locator('[data-mark]')
    const before = (await mark.boundingBox())!.x
    const imageWidth = (await viewer.locator('.media-image').boundingBox())!.width
    await mark.press('Shift+ArrowRight')
    expect(Math.abs((await mark.boundingBox())!.x - before - imageWidth / 10)).toBeLessThan(1)
    await page.keyboard.press('Control+z')
    expect((await mark.boundingBox())!.x).toBeCloseTo(before, 0)
    await viewer.getByRole('button', { name: 'Done', exact: true }).click()
    await expect(viewer).toHaveCount(0)
    await expect(page.locator('[data-composer] textarea')).toHaveValue(/^Notes on second.png .*\n1\. 두 번째$/)
    await expect(page.getByRole('button', { name: 'Open second-notes.png' })).toBeVisible()
    await open.click()
    await expect(count).toHaveText('1 / 2')
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('Escape')
    await expect(open).toBeFocused()
  })
}

test('그림을 누르거나 휠로 확대해도 포인터 아래 지점이 유지되고 드래그는 화면만 옮긴다', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 })
  await page.goto('/?mock=1&lang=en&chat=images')
  await openMember(page, 390)
  await page.getByRole('button', { name: 'Open design.png' }).click()
  const viewer = page.getByRole('dialog')
  const picture = viewer.locator('.media-image')
  const zoom = viewer.getByRole('button', { name: 'Change zoom' })
  const stage = viewer.locator('.media-stage')
  await expect(viewer.getByRole('button', { name: 'Annotate' })).toBeEnabled()
  await expect(viewer.locator('.media-count')).toHaveCount(0)
  const box = (await picture.boundingBox())!
  const x = box.x + box.width * 0.6,
    y = box.y + box.height / 2
  const offset = async () => {
    const b = (await picture.boundingBox())!
    return Math.abs(b.x + b.width * 0.6 - x)
  }
  await page.mouse.click(x, y)
  await expect(zoom).toHaveText('100%')
  expect(await offset()).toBeLessThan(1.5)
  await stage.dispatchEvent('wheel', { clientX: x, clientY: y, deltaY: -100, ctrlKey: true, cancelable: true })
  await expect(zoom).toHaveText('195%')
  expect(await offset()).toBeLessThan(2)
  const start = await stage.evaluate((el) => el.scrollLeft)
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x - 35, y, { steps: 4 })
  await page.mouse.up()
  await expect(zoom).toHaveText('195%')
  expect(await stage.evaluate((el) => el.scrollLeft)).toBeCloseTo(start + 35, 0)
  await page.keyboard.press('ArrowRight')
  expect(await stage.evaluate((el) => el.scrollLeft)).toBeCloseTo(start + 95, 0)
  await page.keyboard.press('0')
  await expect(zoom).toHaveText('Fit')
  await zoom.hover()
  const top = (await zoom.boundingBox())!.y
  await zoom.click()
  await expect(zoom).toHaveText('100%')
  expect(Math.abs((await zoom.boundingBox())!.y - top)).toBeLessThan(1)
  await page.mouse.move(2, 2)
  await expect.poll(async () => (await zoom.boundingBox())!.y).toBeGreaterThan(top + 20)
  await page.mouse.click(x, y)
  await expect(zoom).toHaveText('Fit')
  await stage.click({ position: { x: 8, y: 8 } })
  await expect(viewer).toHaveCount(0)
})

for (const surface of ['agent', 'terminal']) {
  test('채팅 파일 링크에서 경로를 복사하고 지정한 줄과 열로 이동한다 ' + surface, async ({ page }) => {
    await page.addInitScript(() =>
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: async (text: string) => {
            document.documentElement.dataset.copied = text
          },
        },
      }),
    )
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/?mock=1&lang=en&chat=file-links')
    if (surface === 'terminal') {
      await page.locator('[data-kind=terminal]').first().click()
      await page.getByRole('button', { name: 'Switch to chat' }).click()
    } else await openMember(page, 1440)
    const log = page.getByRole('log')
    await expect(log.getByRole('link')).toHaveCount(4)
    await expect(log.locator('a[href], pre [role=link]')).toHaveCount(0)
    await log.getByRole('link', { name: 'missing' }).click({ modifiers: ['ControlOrMeta'] })
    await expect(page.getByText(/Could not open this file/)).toBeVisible()
    const notes = log.getByRole('link', { name: 'Open notes' })
    await notes.click()
    const menu = page.getByRole('dialog', { name: 'docs/install/mac-mini.md:1:4' })
    const open = menu.getByRole('button', { name: 'Open file' })
    await expect(open).toBeFocused()
    await menu.getByRole('button', { name: 'Copy file path' }).click()
    await expect(page.locator('html')).toHaveAttribute('data-copied', 'docs/install/mac-mini.md')
    await page.keyboard.press('Escape')
    await expect(notes).toBeFocused()
    await notes.press('Enter')
    await open.click()
    await expect(page.locator('[data-file-view="docs/install/mac-mini.md"] [data-column="4"]')).toBeVisible()
  })
}

test('채팅 칸이 좁아지면 모델을 아이콘으로 바꾸고 덜 쓰는 단추를 더보기에 모은다', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?mock=1&lang=en&chat=compare')
  await openMember(page, 1440)
  const box = page.locator('[data-composer]')
  const input = box.locator('textarea')
  const model = box.getByRole('button', { name: /^Model/ })
  const more = box.getByRole('button', { name: 'More chat controls' })
  const menu = box.getByRole('dialog', { name: 'More chat controls' })
  const resize = async (width: number) => box.evaluate((el, w) => (el.style.width = w + 'px'), width)
  await resize(180)
  await expect(box).toHaveCSS('height', '96px')
  await input.fill('첫 줄\n둘째 줄\n셋째 줄')
  await expect(box).toHaveCSS('height', '116px')
  await input.fill('그대로 둘 초안')
  await page.evaluate(() => document.fonts.ready)
  for (const [width, modelX, moreX] of [
    [290, 92, -1],
    [270, 155, -1],
    [195, 80, -1],
    [180, 103, 71],
    [165, 88, 41],
    [145, 68, 7],
    [110, 77, 45],
  ] as const) {
    await resize(width)
    const offset = async (el: typeof model) =>
      el.evaluate((n) =>
        Math.round(n.getBoundingClientRect().left - n.closest('[data-composer]')!.getBoundingClientRect().left),
      )
    await expect.poll(() => offset(model)).toBe(modelX)
    if (moreX === -1) await expect(more).toHaveCount(0)
    else await expect.poll(() => offset(more)).toBe(moreX)
    expect(await offset(box.getByRole('button', { name: 'Send', exact: true }))).toBe(width - 39)
  }
  await resize(145)
  await more.click()
  await expect(menu.getByRole('button', { name: /Attach/ })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(more).toBeFocused()
  await more.press('Enter')
  await resize(656)
  await expect(menu.getByRole('button', { name: 'Voice input' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(more).toHaveCount(0)
  await expect(input).toBeFocused()
  await resize(165)
  await more.click()
  await menu.getByRole('button', { name: /Permissions/ }).click()
  await expect(box.getByRole('menu', { name: 'Permissions' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(input).toHaveValue('그대로 둘 초안')
})

test('채팅 웹 링크 메뉴에서 브라우저로 열기 전에는 외부로 이동하지 않는다', async ({ page }) => {
  await page.goto('/?mock=1&lang=en&chat=markdown')
  await page.evaluate(() => {
    window.open = (url) => {
      document.body.dataset.opened = String(url)
      return null
    }
  })
  await openMember(page, 1440)
  await page.getByRole('log').locator('a[href="https://example.com/report"]').first().click()
  const menu = page.getByRole('dialog', { name: 'https://example.com/report' })
  await expect(menu).toBeVisible()
  await expect(page.locator('body')).not.toHaveAttribute('data-opened', /.+/)
  await menu.getByRole('button', { name: 'Open in browser' }).click()
  await expect(page.locator('body')).toHaveAttribute('data-opened', 'https://example.com/report')
})

for (const width of [1440, 390]) {
  test('그림 순번을 커서에 넣고 앞쪽 그림이나 본문 참조만 따로 지운다 ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/?mock=1&lang=en&chat=compare')
    await openMember(page, width)
    const composer = page.locator('[data-composer]')
    const box = composer.locator('textarea')
    const img = {
      name: 'same.png',
      mimeType: 'image/png',
      buffer: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFAAH/VscvDQAAAABJRU5ErkJggg==',
        'base64',
      ),
    }
    await box.fill('앞 교체 뒤')
    await box.evaluate((e: HTMLTextAreaElement) => e.setSelectionRange(2, 4))
    await composer
      .locator('[data-attach-input]')
      .setInputFiles([img, { name: 'note.pdf', mimeType: 'application/pdf', buffer: Buffer.from('doc') }, img])
    const marks = composer.locator('[data-image-reference]')
    await expect(marks).toHaveText(['Image #1', 'Image #2'])
    await expect(composer.locator('.draft-number')).toHaveText(['#1', '#2'])
    await expect(box).toBeFocused()
    await page.keyboard.insertText('추가')
    await expect(box).toHaveValue(/^앞 .*#2.*추가 뒤$/)
    await composer.getByRole('button', { name: 'Remove same.png' }).first().click()
    await expect(marks).toHaveText(['Image #1'])
    await expect(box).toHaveValue(/^앞 .*#1.*추가 뒤$/)
    await composer.getByRole('button', { name: 'Remove note.pdf' }).click()
    await box.focus()
    await box.evaluate((e: HTMLTextAreaElement) => {
      const at = e.value.indexOf(']') + 1
      e.setSelectionRange(at, at)
    })
    await box.press('Backspace')
    await expect(marks).toHaveCount(0)
    await expect(composer.locator('.draft-number')).toHaveText('#1')
    await expect(box).toHaveValue('앞 추가 뒤')
  })
}

test('보낸 글은 빈 작성창과 불러온 글의 첫 줄이나 끝 줄에서만 탐색한다', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?mock=1&lang=en&chat=recall')
  await openMember(page, 1440)
  const box = page.locator('[data-composer] textarea')
  await box.press('Shift+ArrowUp')
  await box.dispatchEvent('keydown', { key: 'ArrowUp', isComposing: true })
  await expect(box).toHaveValue('')
  await box.press('ArrowUp')
  await expect(box).toHaveValue('one\ntwo')
  await box.press('ArrowUp')
  await expect(box).toHaveValue('one\ntwo')
  await box.press('ArrowUp')
  await expect(box).toHaveValue('/compact')
  await expect(page.getByRole('listbox')).toHaveCount(0)
  await box.press('ArrowUp')
  await expect(box).toHaveValue(/^Compare/)
  await box.press('ArrowUp')
  await expect(box).toHaveValue(/^Compare/)
  await box.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(0, 0))
  await box.press('ArrowDown')
  await expect(box).toHaveValue(/^Compare/)
  await box.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(0, 0))
  await box.press('ArrowUp')
  await expect(box).toHaveValue('Show me')
  await box.press('ArrowDown')
  await expect(box).toHaveValue(/^Compare/)
  await box.press('ArrowDown')
  await expect(box).toHaveValue('/compact')
  await box.press('ArrowDown')
  await expect(box).toHaveValue('one\ntwo')
  await box.press('ArrowDown')
  await expect(box).toHaveValue('')
  await box.press('ArrowUp')
  await box.press('x')
  await box.press('Backspace')
  await box.press('ArrowDown')
  await expect(box).toHaveValue('one\ntwo')
})
