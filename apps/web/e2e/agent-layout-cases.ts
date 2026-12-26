import { expect, test } from '@playwright/test'
import { openMember } from './open-member.js'

export function registerAgentLayoutTests() {
  // Measurements from the agent tab mockup (01-design-mockup section 4.2). Opens a sample session from the mock API.
  test('the agent tab matches the mockup measurements', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.goto('/?mock=1&lang=en')
    await page.getByRole('button', { name: 'Bots', exact: true }).click()
    // Sample session a1 is linked to the member Seoha.
    await page.locator('[data-member="m1"] button').first().click()
    await expect(page.locator('[data-item="tool"]')).toBeVisible()
    // The body and composer grow up to 1100. In a 1600 window they fill the middle left between the side panels.
    const c = (await page.locator('[data-composer]').boundingBox())!
    expect(c.width).toBe(878)
    const status = (await page.locator('footer').boundingBox())!
    expect(status.y - (c.y + c.height)).toBe(16)
    // Text sits 5px inside the composer so both line up.
    const answer = (await page.locator('[data-item="answer"]').first().boundingBox())!
    expect(answer.x - c.x).toBe(5)
    expect(answer.width).toBe(848)
    const style = (sel: string) =>
      page
        .locator(sel)
        .first()
        .evaluate((el) => {
          const s = getComputedStyle(el)
          return { radius: s.borderRadius, padding: s.padding }
        })
    expect(await style('[data-item="user"] > .ch-by + div')).toEqual({ radius: '14px', padding: '0px' })
    expect(await style('[data-composer]')).toEqual({ radius: '14px', padding: '6px' })
    expect(c.height).toBe(96)
    const box = (await page.locator('[data-composer] textarea').boundingBox())!
    expect([box.x - c.x, box.y - c.y, box.height]).toEqual([7, 7, 48])
    const attach = (await page.locator('[data-composer] button').first().boundingBox())!
    expect([attach.x - c.x, attach.y - c.y, attach.width, attach.height]).toEqual([7, 57, 32, 32])
  })

  for (const width of [390, 1440]) {
    test(`chat tables and inline code keep the text size and spacing of Orca (${width})`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      await page.goto('/?mock=1&lang=ko&chat=work')
      await openMember(page, width)
      const table = page.locator('.md table').first()
      const cell = table.locator('td').first()
      await expect(cell).toHaveCSS('padding', '6px 8px')
      await expect(cell).toHaveCSS('line-height', '20px')
      expect(await cell.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeCloseTo(
        ((width === 390 ? 13 : 15) * 13) / 14,
        3,
      )
      const code = page.locator('.md li code').first()
      await expect(code).toHaveCSS('padding', '1px 4px')
      await expect(code).toHaveCSS('border-radius', '4px')
      await expect(code).toHaveCSS('line-height', width === 390 ? '11.7px' : '13.5px')
      await expect(code).toHaveCSS('border-top-width', '0px')
    })
  }

  test('wide tables and code scroll inside, and the chat does not shift sideways', async ({ page }) => {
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
    const block = page.locator('.md-code').first()
    const pre = block.locator('pre')
    const original = await pre.textContent()
    await expect(pre.locator('[data-token="keyword"]').first()).toHaveText('const')
    await block.getByRole('button', { name: '줄바꿈 켜기' }).click()
    await expect(pre).toHaveCSS('white-space', 'pre-wrap')
    await expect(pre).toHaveCSS('line-height', '16px')
    const wrapped = await size('.md pre')
    expect(wrapped.scroll).toBe(wrapped.client)
    expect(await pre.textContent()).toBe(original)
    await block.getByRole('button', { name: '줄바꿈 끄기' }).press('Enter')
    await expect(pre).toHaveCSS('white-space', 'pre')
    expect(await size('.md pre')).toEqual(code)
  })

  test('tools collapse to one line, tables with long text fill the body width, and code uses a monospace font', async ({
    page,
  }) => {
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
    // The 46px on the left is the place for the sender's avatar.
    expect((await box('.md-table')).width).toBe((await box('[data-item="answer"]')).width - 46)
    expect(await page.locator('.md-table').evaluate((e) => e.scrollWidth - e.clientWidth)).toBe(0)
    const font = await page
      .locator('.md pre code')
      .first()
      .evaluate((e) => getComputedStyle(e).fontFamily)
    expect(font).toContain('SF Mono')
  })

  for (const width of [390, 820, 1440])
    test(`answers a question (${width})`, async ({ page }) => {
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
      if (process.env.PITTER_E2E_SHOTS)
        await page.screenshot({ path: `${process.env.PITTER_E2E_SHOTS}/q-${width}.png` })

      await card.nth(1).getByText('지금 배포', { exact: true }).click()
      await expect(card.nth(1)).toContainText('응답함: 지금 배포')
      const next = card.nth(2).getByRole('button', { name: '다음', exact: true })
      await expect(next).toBeDisabled()
      await card.nth(2).getByText('화면 시험').click()
      await next.click()
      const send = card.nth(2).getByRole('button', { name: '답 보내기' })
      await expect(send).toBeDisabled()
      await card.nth(2).getByLabel('직접 쓰기').fill('Winter')
      await send.click()
      await expect(card.nth(2)).toContainText('응답함: Winter')
    })

  for (const width of [390, 820, 1440])
    test(`edits and removes queued messages (${width})`, async ({ page }) => {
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
      // On desktop, a row has 8px of inner padding, a 1px border and 6px of list margin inside the composer; on a phone it is as wide as the composer.
      const box = async (sel: string) => (await page.locator(sel).first().boundingBox())!
      const [card, input] = [await box('[data-queued]'), await box('[data-composer]')]
      expect(card.y + card.height).toBeLessThan(input.y)
      const inset = width === 390 ? 0 : 15
      expect([card.x, card.width]).toEqual([input.x + inset, input.width - 2 * inset])
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)

      if (width !== 390) {
        const frame = await box('.queue-frame')
        expect(frame.x - input.x).toBe(8)
        expect(frame.y + frame.height - input.y).toBe(8)
        const extras = cards.first().locator('.queue-extra')
        const preview = cards.first().locator('.queue-text')
        await page.mouse.move(0, 0)
        await expect(extras).toHaveCSS('opacity', '0')
        const before = await preview.boundingBox()
        await cards.first().hover()
        await expect(extras).toHaveCSS('opacity', '1')
        expect(await preview.boundingBox()).toEqual(before)
        await page.mouse.move(0, 0)
        await cards.first().getByRole('button', { name: '고치기' }).focus()
        await expect(extras).toHaveCSS('opacity', '1')
        await page.getByRole('textbox').last().focus()
        await expect(extras).toHaveCSS('opacity', '0')
      }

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
      await first.getByRole('textbox').fill('Run only the screen tests when done')
      // The chat stays at the bottom even when the card grows.
      await expect(page.getByRole('log').locator('[data-item]').last()).toBeInViewport({ ratio: 1 })
      await shot('queue-edit')
      await first.getByRole('button', { name: '저장' }).click()
      await expect(first).toContainText('Run only the screen tests when done')
      await act('m2', '빼기')
      await expect(page.locator('[data-queued="m2"]')).toHaveCount(0)
      await expect(cards).toHaveCount(3)

      const stop = page.getByRole('button', { name: /정지$/ })
      await expect(stop).toBeVisible()
      await page.locator('[data-composer] textarea').fill('one more')
      await expect(page.getByRole('button', { name: '보내기', exact: true })).toBeVisible()
      await expect(stop).toHaveCount(0)
      await shot('queue-typing')
    })

  test('moves queued messages by dragging or with arrow keys', async ({ page }) => {
    await page.goto('/?mock=1&lang=ko&chat=queue')
    await openMember(page, 1440)
    const order = () =>
      page.locator('[data-queued]').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.queued))
    const grip = (id: string) => page.locator(`[data-queued="${id}"]`).getByRole('button', { name: '순서 바꾸기' })
    const last = page.locator('[data-queued="m3"]')
    // WebKit sends drop only after one more move inside the target row once it has been entered.
    await grip('m1').hover()
    const box = (await last.boundingBox())!
    await page.mouse.down()
    const y = box.y + box.height - 10
    await page.mouse.move(box.x + 50, y, { steps: 8 })
    await page.mouse.move(box.x + 51, y)
    await page.mouse.move(box.x + 52, y)
    await page.mouse.up()
    await expect.poll(order).toEqual(['m2', 'm3', 'm1'])
    // The order on screen changes before the response. The next input is accepted after the move finishes.
    await expect(grip('m3')).toBeEnabled()
    await grip('m3').focus()
    await page.keyboard.press('ArrowUp')
    await expect.poll(order).toEqual(['m3', 'm2', 'm1'])
    // Focus stays after the position changes, so it can be moved again.
    await expect(grip('m3')).toBeEnabled()
    await expect(grip('m3')).toBeFocused()
    await page.keyboard.press('ArrowDown')
    await expect.poll(order).toEqual(['m2', 'm3', 'm1'])
  })

  test('the composer starts at two lines and grows with the chat pane height and attachments', async ({ page }) => {
    await page.goto('/?mock=1&lang=ko&chat=work')
    await openMember(page, 1440)
    const box = page.locator('[data-composer] textarea')
    const height = () => box.evaluate((el) => (el as HTMLElement).offsetHeight)
    expect(await height()).toBe(48)
    expect(await page.locator('[data-composer]').evaluate((el) => el.getBoundingClientRect().height)).toBe(96)
    // A last empty line counts too.
    await box.fill('one\ntwo\nthree\n')
    expect(await height()).toBe(88)
    await expect(page.getByRole('log').locator('[data-item]').last()).toBeInViewport({ ratio: 1 })
    await box.fill('line\n'.repeat(80))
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
    await expect(box).toHaveValue('line\n'.repeat(80))
    await box.press('Enter')
    await expect(box).toHaveValue('')
    expect(await height()).toBe(48)
  })

  test('a long chat does not shift the app screen', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 420 })
    await page.goto('/?mock=1&lang=ko&chat=work')
    await openMember(page, 1440)
    await expect(page.locator('[role="log"] .sr-only').first()).toBeAttached()
    expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBe(0)
  })

  test('resumes a paused queue', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 900 })
    await page.goto('/?mock=1&lang=ko&chat=paused')
    await openMember(page, 390)
    const resume = page.getByRole('button', { name: '이어 보내기' })
    if (process.env.PITTER_E2E_SHOTS)
      await page.screenshot({ path: `${process.env.PITTER_E2E_SHOTS}/queue-paused.png` })
    await resume.click()
    await expect(resume).toHaveCount(0)
  })

  for (const width of [320, 360, 390])
    test(`composer buttons are not squeezed and do not overflow at narrow widths (${width})`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 900 })
      await page.goto('/?mock=1&lang=ko&chat=queue')
      await openMember(page, 390)
      await page.setViewportSize({ width, height: 640 })
      const box = page.locator('[data-composer]')
      for (const draft of ['', 'one more']) {
        await box.locator('textarea').fill(draft)
        const outer = (await box.boundingBox())!
        for (const name of ['파일 · 이미지 첨부', /^권한/, '음성 입력', draft ? '보내기' : /정지$/]) {
          const b = (await box.getByRole('button', { name, exact: true }).boundingBox())!
          expect(b.width).toBeGreaterThanOrEqual(36)
          expect(b.x + b.width).toBeLessThanOrEqual(outer.x + outer.width)
        }
      }
      if (process.env.PITTER_E2E_SHOTS)
        await page.screenshot({ path: `${process.env.PITTER_E2E_SHOTS}/narrow-${width}.png` })
    })

  test('keeps the text being typed and focus when jumping to the latest message', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 540 })
    await page.goto('/?mock=1&lang=en&chat=markdown')
    await openMember(page, 1440)
    const input = page.locator('[data-composer] textarea')
    await input.fill('Still typing')
    const scroll = page.getByRole('log').locator('..')
    await expect.poll(() => scroll.evaluate((el) => el.scrollTop)).toBeGreaterThan(48)
    await scroll.evaluate((el) => (el.scrollTop = 0))
    const jump = page.getByRole('button', { name: 'Jump to latest' })
    await expect(jump).toBeVisible()
    await jump.click()
    await expect(input).toBeFocused()
    await expect(input).toHaveValue('Still typing')
    await expect(jump).toHaveCount(0)
    expect(await scroll.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop)).toBeLessThanOrEqual(1)
  })

  test('scrolling the wheel on the question rail shows adjacent questions in the same place', async ({ page }) => {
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

  test('moves between the first and last rail marks by keyboard, and focus returns after search closes', async ({
    page,
  }) => {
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

  test('searches my messages in a long chat and goes to that question', async ({ page }) => {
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

  test('keeps the spacing of user messages and copies the original text', async ({ page }) => {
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
    expect((await row.locator('.ch-by + div').boundingBox())!.height).toBe(20)
    await row.getByRole('button', { name: 'Copy message' }).click()
    await expect(page.locator('body')).toHaveAttribute('data-copied', 'Question 40')
    await expect(row.getByRole('button', { name: 'Copied' })).toBeVisible()
  })

  for (const [kind, last] of [
    ['rail', 39],
    ['history', 999],
  ] as const) {
    test('shows only the buttons of the latest answer before the mouse hovers ' + kind, async ({ page }) => {
      await page.goto('/?mock=1&lang=en&chat=' + kind)
      await openMember(page, 1440)
      await page.mouse.move(0, 0)
      const actions = (index: number) => page.locator('[data-message-id="a' + index + '"] .message-actions')
      await expect(actions(last)).toBeInViewport()
      await expect(actions(last)).toHaveCSS('opacity', '1')
      const previous = actions(last - 1)
      await expect(previous).toHaveCSS('opacity', '0')
      await previous.locator('..').hover()
      await expect(previous).toHaveCSS('opacity', '1')
      await page.mouse.move(0, 0)
      await expect(previous).toHaveCSS('opacity', '0')
      await previous.locator('button').first().focus()
      await expect(previous).toHaveCSS('opacity', '1')
    })
  }

  test('in 1,000 turns, the question being read stays within 1px when earlier rows grow late', async ({ page }) => {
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
}
