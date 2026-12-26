import { expect, test } from '@playwright/test'
import { closeChannelTab } from './channel-tab.js'

export function registerTerminalPanesTests() {
  test('a long draft in a terminal split below scrolls inside its own pane', async ({ page }) => {
    await page.goto('/?mock=1&lang=en&chat=markdown')
    await page.locator('[data-kind="terminal"]').first().click()
    await page.locator('[data-tab][data-active="true"]').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Split down' }).click()
    const first = page.locator('[data-pane]').first()
    await first.getByRole('button', { name: 'Switch to chat' }).click()
    const input = first.locator('.terminal-compose textarea')
    const draft = 'Check long input\n'.repeat(80)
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
    await page.setViewportSize({ width: 1440, height: 820 })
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

  test('a view changed from the tab menu is restored only within the same run, and drafts and attachments are not saved', async ({
    page,
  }) => {
    // The app clears the chat parameter it has opened, so set the same test chat for the new document too.
    const url = '/?mock=1&lang=en&chat=markdown&restore=1'
    await page.goto(url)
    await closeChannelTab(page)
    await page.locator('[data-kind="terminal"]').first().click()
    const tab = page.locator('[data-tab][data-active="true"]')
    const chat = page.getByRole('button', { name: 'Switch to chat' })
    await expect(chat).toBeVisible()
    await tab.click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Switch to chat' }).click()
    const input = page.locator('.terminal-compose textarea')
    await input.fill('Private draft')
    await page
      .locator('.terminal-compose [data-attach-input]')
      .setInputFiles({ name: 'private.pdf', mimeType: 'application/pdf', buffer: Buffer.from('sample') })
    await expect(page.locator('.draft-files li')).toHaveCount(1)
    const key = 'pitter.spaces.layout.v1'
    const saved = await page.evaluate((k) => sessionStorage.getItem(k)!, key)
    expect(saved).toContain('incarnation')
    expect(saved).not.toMatch(/Private draft|private.pdf|서울/)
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

  test("moving between split panes on a phone does not mix each run's draft and attachments", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/?mock=1&lang=en&chat=markdown')
    await page.getByRole('button', { name: 'Spaces' }).click()
    await page.locator('[data-terminal-id]').first().click()
    const chat = page.getByRole('button', { name: 'Switch to chat' })
    await chat.click()
    const input = page.locator('.terminal-compose textarea')
    await input.fill('Original draft')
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
    await input.fill('New draft')
    await panes.first().click()
    await expect(input).toHaveValue('Original draft')
    await expect(page.locator('.draft-files li')).toHaveCount(1)
    await panes.last().click()
    await expect(input).toHaveValue('New draft')
  })

  test('the split button follows the longer side of the pane, and only the clicked pane splits', async ({ page }) => {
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
    expect(icon.width).toBe(24)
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

  test('Orca shortcuts switch between chat and terminal, split, zoom, cycle and equalize sizes', async ({ page }) => {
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
    await input.fill('Keyboard switch')
    await page.keyboard.press(right)
    await expect(terminal(1)).toBeFocused()
    await page.keyboard.press(right)
    await expect(terminal(2)).toBeFocused()
    await page.keyboard.press(mod + '+Shift+Enter')
    await expect(panes.first()).toBeHidden()
    await page.keyboard.press(mod + '+BracketRight')
    await expect(input).toBeFocused()
    await expect(input).toHaveValue('Keyboard switch')
    await page.keyboard.press(toggle)
    await expect(terminal(0)).toBeFocused()
    await page.keyboard.press(mod + '+BracketLeft')
    // Checks that the pane whose chat was closed does not take focus back on the next frame.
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
    await expect(input).toHaveValue('Keyboard switch')
  })

  test('tells images with the same name in a terminal draft apart and skips broken attachments', async ({ page }) => {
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
  test('steps from images in terminal history to ones added live, and annotates them', async ({ page }) => {
    await page.addInitScript(() => {
      window.addEventListener('error', (event) => {
        if (event.message.includes('ResizeObserver loop')) document.documentElement.dataset.resizeLoop = 'true'
      })
    })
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
    await dialog.locator('textarea').fill('Check')
    await dialog.locator('textarea').press('Enter')
    await dialog.getByRole('button', { name: 'Done', exact: true }).click()
    await expect(area.locator('.terminal-compose textarea')).toHaveValue(/Notes on second.png/)
    await expect(area.getByRole('button', { name: 'Open second-notes.png' })).toBeVisible()
    await expect(page.locator('html')).not.toHaveAttribute('data-resize-loop', 'true')
  })

  test('adds output selected in the terminal body menu to the existing draft without sending', async ({ page }) => {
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
    await input.fill('Draft')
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
    await expect(input).toHaveValue(/^Draft\n\n> .+\n> ```\n> user@host st %\n> ```\n\n$/)
    await expect(input).toBeFocused()
  })
  test('keeps the terminal body menu inside the window and zooms or splits an inactive pane', async ({ page }) => {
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
    await expect(menu).toHaveCSS('background-color', 'rgb(13, 19, 32)')
    await expect(item('Select All').locator('svg')).toHaveCSS('color', 'rgb(163, 171, 186)')
    await page.evaluate(() => document.documentElement.classList.add('light'))
    await expect(menu).toHaveCSS('background-color', 'rgb(255, 255, 255)')
    await expect(item('Select All').locator('svg')).toHaveCSS('color', 'rgb(92, 99, 114)')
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
  test('the terminal body menu does not send a delayed paste to another pane or chat', async ({ page }) => {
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

  test('opens a new chat from the terminal quote menu and adds once each to the existing draft of the same chat', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 820 })
    await page.goto('/?mock=1&lang=en&chat=markdown&restore=1')
    await closeChannelTab(page)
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
    await editor.fill('Existing draft  ')
    await page.locator('[data-tab]').first().getByRole('tab').click()
    await open()
    await trigger.hover()
    const existing = sub.getByRole('menuitem', { name: /codex.*Idle/i }).last()
    await expect(existing).toBeVisible()
    const end = (await existing.boundingBox())!
    await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2, { steps: 12 })
    await existing.click()
    await expect(editor).toBeFocused()
    await expect(editor).toHaveValue('Existing draft\n\n' + quote)
    await expect(page.locator('[data-tab]')).toHaveCount(2)
    expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toMatch(/Existing draft|user@host st %/)
  })

  test('adds a quote only to the second chat of a split terminal', async ({ page }) => {
    await page.goto('/?mock=1&lang=en&chat=markdown')
    await page.locator('[data-kind=terminal]').first().click()
    const panes = page.locator('[data-pane]')
    const first = panes.first()
    const second = panes.nth(1)
    await first.locator('.terminal-split').click()
    await second.locator('.terminal-switch').click()
    await second.locator('.terminal-compose textarea').fill('second')
    const term = first.locator('[data-terminal]')
    const open = () => term.click({ button: 'right' })
    const menu = page.getByRole('menu', { name: 'Terminal actions' })
    await open()
    await menu.getByRole('menuitem', { name: 'Select All' }).click()
    await open()
    await menu.getByRole('menuitem', { name: 'Add to chat' }).click()
    await menu.getByRole('menuitem', { name: /zsh.* · 2/ }).click()
    await expect(second.locator('.terminal-compose textarea')).toHaveValue(/^second\n\n> .+\n> ```\n> user@host st %/)
    await expect(second.locator('.terminal-compose textarea')).toBeFocused()
    await first.locator('.terminal-switch').click()
    await expect(first.locator('.terminal-compose textarea')).toHaveValue('')
  })
}
