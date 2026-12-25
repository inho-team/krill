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
}
