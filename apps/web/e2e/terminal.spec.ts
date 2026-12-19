import { expect, test, type Page } from '@playwright/test'
import { E2E_URL } from './real-env.js'

// 실제 서버 + 적합성 시험 기기의 orca. 시험 워크트리에서만 터미널을 만든다.
test.skip(!process.env.KRILL_E2E_HOST, 'KRILL_E2E_HOST가 없으면 건너뛴다')
test.describe.configure({ mode: 'serial' })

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
  await run(page, 'clear; stty size')
  await expect(screenText(page)).toContainText(/\d+ \d+/, { timeout: 15_000 })
  const before = (await screenText(page).innerText()).match(/(\d+) (\d+)/)![0]
  await page.setViewportSize({ width: 1200, height: 700 })
  await page.waitForTimeout(800)
  await run(page, 'clear; stty size')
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
