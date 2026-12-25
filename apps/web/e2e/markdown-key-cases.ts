import { test, expect } from '@playwright/test'
import { openMember } from './open-member.js'

export function registerMarkdownKeys() {
  for (const terminal of [false, true]) {
    test(
      (terminal ? '터미널 채팅' : '에이전트 채팅') + '에서 코드 블록을 닫기 전까지 Enter는 전송하지 않는다',
      async ({ page }) => {
        await page.goto('/?mock=1&lang=en&chat=markdown')
        if (terminal) {
          await page.locator('[data-kind="terminal"]').first().click()
          await page.getByRole('button', { name: 'Switch to chat' }).click()
        } else await openMember(page, 1440)
        const input = page.locator(terminal ? '.terminal-compose textarea' : '[data-composer] textarea')
        const first = '~~~ts\n  한글'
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
  test('목록을 나누고 번호를 다시 매긴 뒤 한 번에 실행 취소한다', async ({ page }) => {
    await page.goto('/?mock=1&lang=en&chat=work')
    await openMember(page, 1440)
    const input = page.locator('[data-composer] textarea')
    const original = '1. 첫 글\n2. 다음 글'
    await input.fill(original)
    await input.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(6, 6))
    await input.press('Shift+Enter')
    await expect(input).toHaveValue('1. 첫 글\n2. \n3. 다음 글')
    expect(await input.evaluate((el: HTMLTextAreaElement) => el.selectionStart)).toBe(10)
    await input.press('ControlOrMeta+z')
    await expect(input).toHaveValue(original)
    await input.fill('- 첫째\n- 둘째')
    await input.press('Tab')
    await expect(input).toHaveValue('- 첫째\n  - 둘째')
    await input.press('Shift+Tab')
    await expect(input).toHaveValue('- 첫째\n- 둘째')
  })
  test('목록 안에서 @ 메뉴가 열려 있으면 고르기가 먼저이고, 닫히면 목록 편집으로 돌아온다', async ({ page }) => {
    await page.goto('/?mock=1&lang=en&chat=work')
    await openMember(page, 1440)
    const input = page.locator('[data-composer] textarea')
    const options = page.getByRole('listbox', { name: 'Teams, agents and files' }).getByRole('option')
    const picked = '- 첫째\n- @docs/install/mac-mini.md '
    for (const key of ['Enter', 'Tab']) {
      await input.fill('- 첫째\n- @mac-mini')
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
  test('여러 코드 줄을 들여쓴 뒤 선택 영역을 유지하고 지정한 전송 키를 우선한다', async ({ page }) => {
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
  test('화면 키보드 줄바꿈만 들어와도 체크 목록을 이어 쓴다', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/?mock=1&lang=en&chat=work')
    await openMember(page, 390)
    const input = page.locator('[data-composer] textarea')
    await input.fill('- [x] 검토')
    await input.evaluate((el: HTMLTextAreaElement) => {
      el.setRangeText('\n', el.value.length, el.value.length, 'end')
      el.dispatchEvent(new InputEvent('input', { inputType: 'insertLineBreak', bubbles: true }))
    })
    await expect(input).toHaveValue('- [x] 검토\n- [ ] ')
    expect(await input.evaluate((e: HTMLTextAreaElement) => e.selectionStart === e.value.length)).toBe(true)
  })

  for (const native of [false, true]) {
    for (const tail of ['', '뒤']) {
      test(
        '번호가 바뀌는 목록에서 그림 참조를 유지한다 ' +
          (native ? '화면 키보드' : '외장 키보드') +
          (tail ? ' 중간' : ' 끝'),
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
          await box.fill('1. 첫 글' + tail + '\n2. 첨부\n3. 다음 글')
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
          await expect(box).toHaveValue(/^1\. 첫 글\n2\. 뒤?\n3\. 첨부 .*#1.*\n4\. 다음 글$/)
          await expect(mark).toHaveText('Image #1')
          expect(await box.evaluate((el: HTMLTextAreaElement) => el.selectionStart)).toBe(10)
          await composer.getByRole('button', { name: 'Remove same.png' }).click()
          await expect(box).toHaveValue('1. 첫 글\n2. ' + tail + '\n3. 첨부 \n4. 다음 글')
        },
      )
    }
  }
}
