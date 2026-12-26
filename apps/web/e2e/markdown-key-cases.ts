import { test, expect } from '@playwright/test'
import { openMember } from './open-member.js'

export function registerMarkdownKeys() {
  for (const terminal of [false, true]) {
    test(
      (terminal ? 'terminal chat' : 'agent chat') + ': Enter does not send until the code block is closed',
      async ({ page }) => {
        await page.goto('/?mock=1&lang=en&chat=markdown')
        if (terminal) {
          await page.locator('[data-kind="terminal"]').first().click()
          await page.getByRole('button', { name: 'Switch to chat' }).click()
        } else await openMember(page, 1440)
        const input = page.locator(terminal ? '.terminal-compose textarea' : '[data-composer] textarea')
        const first = '~~~ts\n  text'
        await input.fill(first)
        await input.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
        await expect(input).toHaveValue(first)
        await input.press('Enter')
        await expect(input).toHaveValue(first + '\n  ')
        await input.press('Enter')
        await input.press('Enter')
        await expect(input).toHaveValue(first + '\n~~~\n')
        await input.press('Backspace')
        await input.press('ArrowRight')
        await expect(input).toHaveValue(first + '\n~~~\n')
        await input.press('Enter')
        await expect(input).toHaveValue('')
      },
    )
  }
  test('splits a list, renumbers it and undoes it in one step', async ({ page }) => {
    await page.goto('/?mock=1&lang=en&chat=work')
    await openMember(page, 1440)
    const input = page.locator('[data-composer] textarea')
    const original = '1. one\n2. next'
    await input.fill(original)
    await input.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(6, 6))
    await input.press('Shift+Enter')
    await expect(input).toHaveValue('1. one\n2. \n3. next')
    expect(await input.evaluate((el: HTMLTextAreaElement) => el.selectionStart)).toBe(10)
    await input.press('ControlOrMeta+z')
    await expect(input).toHaveValue(original)
    await input.fill('- first\n- second')
    await input.press('Tab')
    await expect(input).toHaveValue('- first\n  - second')
    await input.press('Shift+Tab')
    await expect(input).toHaveValue('- first\n- second')
  })
  test('when the @ menu is open in a list, picking comes first, and list editing returns once it closes', async ({
    page,
  }) => {
    await page.goto('/?mock=1&lang=en&chat=work')
    await openMember(page, 1440)
    const input = page.locator('[data-composer] textarea')
    const options = page.getByRole('listbox', { name: 'Teams, agents and files' }).getByRole('option')
    const picked = '- first\n- @docs/install/mac-mini.md '
    for (const key of ['Enter', 'Tab']) {
      await input.fill('- first\n- @mac-mini')
      await expect(options).toHaveCount(1)
      await input.press(key)
      await expect(input).toHaveValue(picked)
      await expect(options).toHaveCount(0)
      await input.press('Shift+Enter')
      await expect(input).toHaveValue(picked + '\n- ')
      await input.press('Tab')
      await expect(input).toHaveValue(picked + '\n  - ')
    }
  })
  test('keeps the selection after indenting several code lines, and the chosen send key takes priority', async ({
    page,
  }) => {
    await page.goto('/?mock=1&lang=en&chat=work')
    await openMember(page, 1440)
    const input = page.locator('[data-composer] textarea')
    await input.fill('~~~\na\nb\n~~~')
    await input.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(4, 7))
    await input.press('Tab')
    await expect(input).toHaveValue('~~~\n  a\n  b\n~~~')
    expect(await input.evaluate((el: HTMLTextAreaElement) => [el.selectionStart, el.selectionEnd])).toEqual([6, 11])
    await input.press('Shift+Tab')
    await expect(input).toHaveValue('~~~\na\nb\n~~~')
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Settings' })
    await dialog.getByRole('button', { name: /^(Shift\+|⇧ )Enter$/ }).click()
    await dialog.getByRole('button', { name: 'Close' }).click()
    await input.fill('~~~\nhello')
    await input.press('Shift+Enter')
    await expect(input).toHaveValue('')
  })
  test('continues a checklist even when only an on-screen keyboard line break arrives', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/?mock=1&lang=en&chat=work')
    await openMember(page, 390)
    const input = page.locator('[data-composer] textarea')
    await input.fill('- [x] review')
    await input.evaluate((el: HTMLTextAreaElement) => {
      el.setRangeText('\n', el.value.length, el.value.length, 'end')
      el.dispatchEvent(new InputEvent('input', { inputType: 'insertLineBreak', bubbles: true }))
    })
    await expect(input).toHaveValue('- [x] review\n- [ ] ')
    expect(await input.evaluate((e: HTMLTextAreaElement) => e.selectionStart === e.value.length)).toBe(true)
  })

  for (const native of [false, true]) {
    for (const tail of ['', 'z']) {
      test(
        'keeps an image reference in a list whose numbers change ' +
          (native ? 'on-screen keyboard' : 'external keyboard') +
          (tail ? ' middle' : ' end'),
        async ({ page }) => {
          await page.setViewportSize({ width: 390, height: 844 })
          await page.goto('/?mock=1&lang=en&chat=compare')
          await openMember(page, 390)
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
          await box.fill('1. one' + tail + '\n2. file\n3. next')
          await box.evaluate((el: HTMLTextAreaElement) => {
            const pos = el.value.indexOf('\n3.')
            el.setSelectionRange(pos, pos)
          })
          await composer.locator('[data-attach-input]').setInputFiles(img)
          const mark = composer.locator('[data-image-reference]')
          await expect(mark).toHaveText('Image #1')
          await box.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(6, 6))
          if (native)
            await box.evaluate((el: HTMLTextAreaElement, beforeInput) => {
              if (beforeInput)
                el.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertLineBreak', bubbles: true }))
              el.setRangeText('\n', 6, 6, 'end')
              el.dispatchEvent(new InputEvent('input', { inputType: 'insertLineBreak', bubbles: true }))
            }, Boolean(tail))
          else await box.press('Shift+Enter')
          await expect(box).toHaveValue(/^1\. one\n2\. z?\n3\. file .*#1.*\n4\. next$/)
          await expect(mark).toHaveText('Image #1')
          expect(await box.evaluate((el: HTMLTextAreaElement) => el.selectionStart)).toBe(10)
          await composer.getByRole('button', { name: 'Remove same.png' }).click()
          await expect(box).toHaveValue('1. one\n2. ' + tail + '\n3. file \n4. next')
        },
      )
    }
  }
}
