import { expect, test } from '@playwright/test'
import { openMember } from './open-member.js'

export function registerAgentInteractionsTests() {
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
      [290, 'label', -1],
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
      if (modelX === 'label') {
        // The label uses the system font, so its width and the left edge of the button differ by device. The right
        // edge does not: it always ends 6px before the microphone, which starts at 207px.
        const right = () =>
          model.evaluate(
            (n) => n.getBoundingClientRect().right - n.closest('[data-composer]')!.getBoundingClientRect().left,
          )
        await expect.poll(right).toBe(201)
        await expect(model.locator('[data-model-icon]')).toBeHidden()
        // The button fits its label, with 6px on each side.
        const sides = await model.evaluate((n) => {
          const outer = n.getBoundingClientRect()
          const inner = n.querySelector('[data-model-label]')!.getBoundingClientRect()
          return [inner.left - outer.left, outer.right - inner.right]
        })
        expect(sides).toEqual([6, 6])
        for (const text of ['Opus 5.5', 'Med']) {
          const part = model.locator('[data-model-label]').getByText(text, { exact: true })
          await expect(part).toBeVisible()
          // Nothing is cut off with an ellipsis.
          expect(await part.evaluate((n) => n.scrollWidth - n.clientWidth)).toBe(0)
        }
      } else await expect.poll(() => offset(model)).toBe(modelX)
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
}
