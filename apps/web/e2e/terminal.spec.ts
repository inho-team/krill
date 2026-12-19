import { expect, test, type Page } from '@playwright/test'
import { E2E_URL } from './real-env.js'

// 실제 서버 + 적합성 시험 기기의 orca. 시험 워크트리에서만 터미널을 만든다.
test.skip(!process.env.KRILL_E2E_HOST, 'KRILL_E2E_HOST가 없으면 건너뛴다')
test.describe.configure({ mode: 'serial' })

// Windows 기기는 PowerShell이라 stty·seq가 없다.
const windows = process.env.KRILL_E2E_WINDOWS === '1'
const sizeCmd = windows
  ? 'Clear-Host; "$($Host.UI.RawUI.WindowSize.Height) $($Host.UI.RawUI.WindowSize.Width)"'
  : 'clear; stty size'
const screenText = (page: Page) => page.locator('.xterm-rows').last()

async function run(page: Page, cmd: string) {
  await page.locator('.xterm').last().click()
  await page.keyboard.type(cmd)
  await page.keyboard.press('Enter')
}

async function openScratchTerminal(page: Page) {
  await page.goto(E2E_URL)
  const wt = page.locator('[data-kind="worktree"]', { hasText: 'krill-conf-' }).first()
  await expect(wt).toBeVisible({ timeout: 20_000 })
  await wt.click()
  await page.getByRole('button', { name: 'New tab', exact: true }).click()
  await page.getByRole('menuitem', { name: /Terminal/ }).click()
  await expect(page.locator('.xterm')).toHaveCount(1, { timeout: 15_000 })
}

test('typed command output appears', async ({ page }) => {
  await openScratchTerminal(page)
  await run(page, 'echo krill-$((20+22))')
  await expect(screenText(page)).toContainText('krill-42', { timeout: 15_000 })
})

test('resizing window resizes pty', async ({ page }) => {
  await openScratchTerminal(page)
  await run(page, sizeCmd)
  await expect(screenText(page)).toContainText(/\d+ \d+/, { timeout: 15_000 })
  const before = (await screenText(page).innerText()).match(/(\d+) (\d+)/)![0]
  await page.setViewportSize({ width: 1200, height: 700 })
  await page.waitForTimeout(800)
  await run(page, sizeCmd)
  await expect
    .poll(async () => (await screenText(page).innerText()).match(/(\d+) (\d+)/)?.[0], { timeout: 15_000 })
    .not.toBe(before)
})

test('snapshot restores after reload', async ({ page }) => {
  await openScratchTerminal(page)
  await run(page, 'echo restore-$((40+2))')
  await expect(screenText(page)).toContainText('restore-42', { timeout: 15_000 })
  const id = await page.locator('[data-terminal]').last().getAttribute('data-terminal')
  await page.reload()
  // 탭은 화면 상태라 새로 고치면 없어진다. 트리의 같은 터미널을 다시 열면 스냅샷이 그려져야 한다.
  const term = page.locator(`[data-kind="terminal"][data-terminal-id="${id}"]`)
  await expect(term).toBeVisible({ timeout: 20_000 })
  await term.click()
  await expect(screenText(page)).toContainText('restore-42', { timeout: 15_000 })
})

test('large output does not freeze the screen', async ({ page }) => {
  test.setTimeout(120_000)
  await openScratchTerminal(page)
  await run(page, windows ? '1..200000' : 'seq 1 300000')
  // 출력이 끝난 뒤에 친다. 출력 중에 미리 친 입력은 셸 설정에 따라 버려질 수 있다(B1a 결과 문서 남은 위험).
  await expect(screenText(page)).toContainText(windows ? '200000' : '300000', { timeout: 60_000 })
  await run(page, 'echo after-$((40+2))')
  await expect(screenText(page)).toContainText('after-42', { timeout: 90_000 })
  // 화면이 멈추지 않았는지: 탭 행 버튼이 바로 반응한다.
  await page.getByRole('button', { name: 'More tabs' }).click({ timeout: 2_000 })
})

test('korean text round-trips', async ({ page }) => {
  await openScratchTerminal(page)
  await page.locator('.xterm').last().click()
  // 실제 IME 조합은 수동 확인. 여기서는 확정된 한글이 한 번만 가는지 본다.
  // 셸이 계산한 값(한글-2)으로 본다. 입력 줄·자동 제안에는 $((1+1))가 그대로 보이므로 세지 않는다.
  await page.keyboard.insertText('echo 한글-$((1+1))')
  await page.keyboard.press('Enter')
  await expect(screenText(page)).toContainText('한글-2', { timeout: 15_000 })
  const text = await screenText(page).innerText()
  expect(text.split('한글-2').length - 1).toBe(1)
})
